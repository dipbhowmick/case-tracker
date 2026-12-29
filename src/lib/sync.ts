/**
 * Two-way sync engine between the local store (IndexedDB) and the user's
 * Google Drive appdata folder.
 *
 * Cloud layout (per Google account, inside the app's private appdata folder):
 *   casetracker-index.json            { v, updatedAt, entries: { <caseNumber>: { updatedAt, deletedAt } } }
 *   casetracker-case-<n>.json         full CaseRecord per case ( "/" → "_" )
 *
 * Algorithm (always pull → push; runs on app load, after mutations, and on
 * 'online'):
 *
 *  PULL  For every remote index entry:
 *        - remote tombstone and the case is alive locally:
 *            · already quarantined (deletionConflict) → leave untouched;
 *            · user chose "keep" after that deletion (keepAfterDeletion)
 *              → ignore the tombstone, let the push re-live the case;
 *            · edited locally AFTER the deletion → CONFLICT: quarantine the
 *              record (deletionConflict) for the review modal;
 *            · otherwise → apply the tombstone (the delete simply wins);
 *        - case missing locally and NOT a remote tombstone → download and
 *          insert (another device added it);
 *        - remote updatedAt newer than local updatedAt → download, replace
 *          local payload (last-write-wins per case);
 *        - remote index entry whose case file is gone (404) → marked stale so
 *          the rewritten index drops it.
 *
 *  PUSH  For every local record (including tombstones):
 *        - quarantined deletion conflicts are skipped entirely;
 *        - missing remotely, or local updatedAt newer → upload the case file;
 *          ONLY successfully uploaded files are recorded in the new index
 *          (the index is written last, so it never references a missing file).
 *
 *  PRUNE Tombstones older than TOMBSTONE_TTL_MS leave the index, their Drive
 *        files are deleted, and local tombstones are purged. Orphan case
 *        files (not referenced by the new index) are deleted best-effort.
 *
 * Known limitations (accepted): last-write-wins per case (no field merge);
 * updatedAt uses the device clock (clock skew can reorder edits made on two
 * devices within seconds of each other); a single index file suits hundreds
 * of cases, not thousands.
 */
import {
  DRIVE_CASE_FILE_PREFIX,
  DRIVE_INDEX_FILE,
  SYNC_CONCURRENCY,
  SYNC_DEBOUNCE_MS,
  TOMBSTONE_TTL_MS,
} from "./config";
import { DriveError, deleteFile, getFileJson, listAppDataFiles, putFile } from "./drive";
import { driveCaseFileName } from "./caseNumber";
import * as store from "./store";
import {
  endActivity,
  startActivity,
  syncActivityLabel,
  type ActivityOutcome,
  type SyncTrigger,
} from "./syncLog";
import type { CaseRecord } from "./types";

/* ------------------------------ public state ------------------------------ */

export type SyncStatus = "disabled" | "idle" | "syncing" | "error" | "auth-required";

export interface SyncState {
  status: SyncStatus;
  phase: "pull" | "push" | null;
  lastSyncAt: string | null;
  message: string | null;
}

let state: SyncState = { status: "disabled", phase: null, lastSyncAt: null, message: null };
const listeners = new Set<() => void>();

export function getSyncState(): SyncState {
  return state;
}

export function subscribeSync(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

/* ------------------------------ token provider ---------------------------- */

interface SyncDeps {
  /** Called on app start / sign-in to wire the auth token provider. */
  ensureAccessToken: (() => Promise<string | null>) | null;
  isSignedIn: () => boolean;
}

let deps: SyncDeps = { ensureAccessToken: null, isSignedIn: () => false };

export function initSync(d: SyncDeps): void {
  deps = d;
  if (!d.isSignedIn()) {
    setState({ status: "disabled", phase: null, message: null });
    return;
  }
  if (state.status === "disabled") setState({ status: "idle" });
}

/* --------------------------------- helpers -------------------------------- */

interface IndexEntry {
  updatedAt: string;
  deletedAt: string | null;
}
interface SyncIndex {
  v: number;
  updatedAt: string;
  entries: Record<string, IndexEntry>;
}

function parseIndex(raw: unknown): SyncIndex | null {
  if (!raw || typeof raw !== "object") return null;
  const idx = raw as SyncIndex;
  if (idx.v !== 1 || typeof idx.entries !== "object" || idx.entries === null) return null;
  return idx;
}

/** Run async tasks with a simple concurrency pool; rejects with the first error. */
async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

function isAuthError(err: unknown): boolean {
  return err instanceof DriveError && err.authRequired;
}

/* --------------------------------- engine --------------------------------- */

let running = false;
let pendingRerun = false;

/** Run a full pull+push sync. Re-entrant calls set a pending rerun instead. */
export async function runSync(trigger: SyncTrigger = "manual"): Promise<void> {
  if (!deps.isSignedIn() || !deps.ensureAccessToken) {
    setState({ status: "disabled", phase: null, message: null });
    return;
  }
  if (running) {
    pendingRerun = true;
    return;
  }
  running = true;
  try {
    do {
      pendingRerun = false;
      await runSyncOnce(trigger);
    } while (pendingRerun);
  } finally {
    running = false;
  }
}

async function runSyncOnce(trigger: SyncTrigger): Promise<void> {
  const ensure = deps.ensureAccessToken!;
  // The run is one collapsible group in the audit log; every Drive call below
  // is linked to it via `activityId` (see the /sync-history page).
  const activityId = startActivity("sync", syncActivityLabel(trigger), trigger);
  let pulled = 0;
  let pushed = 0;
  /** Record this run in the local audit log (see /sync-history page). */
  const finish = (outcome: ActivityOutcome, message?: string): void => {
    endActivity(activityId, outcome, `${pulled} pulled · ${pushed} pushed`, message);
  };
  let token: string | null = null;
  try {
    token = await ensure();
    if (!token) {
      const message = "Sign-in required for Drive sync.";
      finish("auth-required", message);
      setState({ status: "auth-required", phase: null, message });
      return;
    }

    setState({ status: "syncing", phase: "pull", message: null });
    const files = await listAppDataFiles(token, activityId);

    /* ---- read the remote index ---- */
    const indexId = files.get(DRIVE_INDEX_FILE);
    let remoteIndex: SyncIndex = { v: 1, updatedAt: new Date(0).toISOString(), entries: {} };
    if (indexId) {
      const parsed = parseIndex(await getFileJson<unknown>(token, indexId, activityId));
      if (parsed) remoteIndex = parsed;
    }

    const staleEntries = new Set<string>();
    let indexDirty = false;

    /* ---- PULL ---- */
    const entries = Object.entries(remoteIndex.entries);
    const downloads: Array<{ caseNumber: string; fileId: string }> = [];
    const applyRemoteTombstone = (caseNumber: string, e: IndexEntry): void => {
      store.updateRecord(
        caseNumber,
        { deletedAt: e.deletedAt, updatedAt: e.updatedAt },
        { bumpUpdatedAt: false, silent: true },
      );
    };
    for (const [caseNumber, e] of entries) {
      const local = store.getRecord(caseNumber);
      const remoteDeletedAt = e.deletedAt ?? null;

      if (remoteDeletedAt) {
        if (!local) continue; // tombstone for a case we never had — nothing to do
        if (local.deletedAt) {
          // We already know this case is deleted; a strictly newer remote
          // deletion just refreshes the tombstone.
          if (remoteDeletedAt > local.deletedAt) applyRemoteTombstone(caseNumber, e);
          continue;
        }
        // Local copy is ALIVE but the case was deleted on another device.
        if (local.deletionConflict) continue; // awaiting user review — don't touch
        if (local.keepAfterDeletion && local.keepAfterDeletion >= remoteDeletedAt) {
          // The user already chose "keep" after this deletion — ignore the
          // tombstone; the push phase below re-lives the case everywhere.
          continue;
        }
        if (local.updatedAt > remoteDeletedAt) {
          // TRUE CONFLICT: edited here AFTER the deletion elsewhere. Quarantine
          // it for the review modal instead of silently losing the local edit
          // (applying the tombstone) or silently resurrecting it (pushing).
          store.updateRecord(
            caseNumber,
            {
              deletionConflict: {
                deletedAt: remoteDeletedAt,
                detectedAt: new Date().toISOString(),
              },
            },
            { bumpUpdatedAt: false, silent: true },
          );
          continue;
        }
        // No local edit after the deletion → the delete simply wins.
        applyRemoteTombstone(caseNumber, e);
        continue;
      }

      if (!local) {
        const fileId = files.get(driveCaseFileName(caseNumber));
        if (fileId) downloads.push({ caseNumber, fileId });
        else staleEntries.add(caseNumber); // index points at a missing file
        continue;
      }
      if (e.updatedAt > local.updatedAt) {
        const fileId = files.get(driveCaseFileName(caseNumber));
        if (fileId) downloads.push({ caseNumber, fileId });
        else staleEntries.add(caseNumber);
      }
    }

    await pool(downloads, SYNC_CONCURRENCY, async ({ caseNumber, fileId }) => {
      const remote = await getFileJson<CaseRecord>(token!, fileId, activityId);
      if (!remote || remote.caseNumber !== caseNumber) {
        staleEntries.add(caseNumber);
        return;
      }
      // applySyncedRecord inserts OR replaces — the record may not exist
      // locally yet (case created on another device), and updateRecord is a
      // no-op for missing records.
      store.applySyncedRecord(remote);
      pulled += 1;
    });

    /* ---- PUSH ---- */
    setState({ status: "syncing", phase: "push", message: null });
    const newEntries: Record<string, IndexEntry> = { ...remoteIndex.entries };
    for (const n of staleEntries) delete newEntries[n];

    const uploads = store.listAllRecords().filter((r) => {
      // Quarantined deletion conflicts are NEVER pushed: uploading would
      // overwrite the remote tombstone (resurrecting the case) before the
      // user has decided.
      if (r.deletionConflict) return false;
      const e = remoteIndex.entries[r.caseNumber];
      if (staleEntries.has(r.caseNumber)) return true;
      if (!e) return true;
      return r.updatedAt > e.updatedAt;
    });

    const uploadErrors: string[] = [];
    await pool(uploads, SYNC_CONCURRENCY, async (r) => {
      const fileName = driveCaseFileName(r.caseNumber);
      try {
        await putFile(token!, fileName, JSON.stringify(r), files.get(fileName), activityId);
        newEntries[r.caseNumber] = { updatedAt: r.updatedAt, deletedAt: r.deletedAt };
        staleEntries.delete(r.caseNumber);
        indexDirty = true;
        pushed += 1;
      } catch (err) {
        if (isAuthError(err)) throw err;
        uploadErrors.push(`${r.caseNumber}: ${err instanceof Error ? err.message : err}`);
      }
    });

    /* ---- PRUNE old tombstones ---- */
    const now = Date.now();
    for (const [n, e] of Object.entries(newEntries)) {
      if (e.deletedAt && now - new Date(e.deletedAt).getTime() > TOMBSTONE_TTL_MS) {
        delete newEntries[n];
        indexDirty = true;
      }
    }
    for (const r of store.listAllRecords()) {
      if (r.deletedAt && now - new Date(r.deletedAt).getTime() > TOMBSTONE_TTL_MS) {
        await store.purgeRecord(r.caseNumber);
      }
    }

    /* ---- write the merged index (last, so it never references missing files) ---- */
    const changed =
      indexDirty ||
      staleEntries.size > 0 ||
      Object.keys(newEntries).length !== Object.keys(remoteIndex.entries).length;
    if (changed) {
      const json = JSON.stringify({
        v: 1,
        updatedAt: new Date().toISOString(),
        entries: newEntries,
      } satisfies SyncIndex);
      await putFile(token, DRIVE_INDEX_FILE, json, files.get(DRIVE_INDEX_FILE), activityId);
    }

    /* ---- orphan cleanup: case files not referenced by the new index ---- */
    const referenced = new Set(
      Object.keys(newEntries).map((n) => driveCaseFileName(n)),
    );
    await pool(
      Array.from(files.entries()).filter(
        ([name, id]) =>
          name.startsWith(DRIVE_CASE_FILE_PREFIX) && !referenced.has(name) && id !== DRIVE_INDEX_FILE,
      ),
      SYNC_CONCURRENCY,
      async ([, id]) => {
        try {
          await deleteFile(token!, id, activityId);
        } catch {
          // best effort
        }
      },
    );

    const lastSyncAt = new Date().toISOString();
    if (uploadErrors.length > 0) {
      const message = `Some cases failed to upload: ${uploadErrors.slice(0, 2).join("; ")}${uploadErrors.length > 2 ? ` (+${uploadErrors.length - 2} more)` : ""}`;
      finish("error", message);
      setState({ status: "error", phase: null, lastSyncAt, message });
    } else {
      finish("completed");
      setState({ status: "idle", phase: null, lastSyncAt, message: null });
    }
  } catch (err) {
    if (isAuthError(err)) {
      const detail = err instanceof Error ? err.message : "";
      const message = `Google sign-in expired or Drive access denied — reconnect from the Sync history page to re-authenticate. ${detail}`;
      finish("auth-required", message);
      setState({ status: "auth-required", phase: null, message });
    } else {
      const message = err instanceof Error ? err.message : "Sync failed.";
      finish("error", message);
      setState({ status: "error", phase: null, message });
    }
  }
}

/* ------------------------------ scheduling -------------------------------- */

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Schedule a debounced sync (used after local mutations and 'online' events). */
export function scheduleSync(): void {
  if (!deps.isSignedIn()) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runSync("auto");
  }, SYNC_DEBOUNCE_MS);
}

/** Wire store mutations → debounced sync push (call once at app start). */
export function connectStoreToSync(): void {
  store.setMutationHook(() => scheduleSync());
}