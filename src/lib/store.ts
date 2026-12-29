/**
 * Reactive client-side store for tracked cases.
 *
 * Two layers, per the spec:
 *   - `user-cases` (localStorage, key `casetracker:user-cases:<profile>`):
 *     the user's tracked list of case numbers, in import order.
 *   - IndexedDB `cases` store: full CaseRecords (payloads + merge clock).
 *
 * Deletes are SOFT: the case number leaves `user-cases` and the record keeps
 * only its tombstone (payloads cleared). That is what lets deletions sync to
 * Drive instead of being resurrected by another device. Tombstones older than
 * TOMBSTONE_TTL_MS are purged by the sync engine.
 *
 * All mutations bump `updatedAt` and notify subscribers (React re-renders via
 * useSyncExternalStore) and schedule a Drive push when signed in.
 */
import { idbDelete, idbGetAll, idbPut } from "./idb";
import { recordKey } from "./caseNumber";
import { endActivity, startActivity } from "./syncLog";
import type { CaseRecord } from "./types";

const USER_CASES_PREFIX = "casetracker:user-cases:";

let profile: string | null = null;
let caseNumbers: string[] = [];
const records = new Map<string, CaseRecord>();

let version = 0;
const listeners = new Set<() => void>();

/** Incremented on every mutation — use with useSyncExternalStore. */
export function getStoreVersion(): number {
  return version;
}

export function subscribeStore(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(): void {
  version += 1;
  listeners.forEach((fn) => fn());
}

/** Hook injected by sync.ts to schedule a Drive push after mutations. */
let onMutated: (() => void) | null = null;
export function setMutationHook(fn: (() => void) | null): void {
  onMutated = fn;
}

function afterMutation(silent = false): void {
  notify();
  if (!silent) onMutated?.();
}

function userCasesKey(p: string): string {
  return `${USER_CASES_PREFIX}${p}`;
}

function loadUserCases(p: string): string[] {
  try {
    const raw = localStorage.getItem(userCasesKey(p));
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === "string");
    }
  } catch {
    // corrupt entry — start fresh
  }
  return [];
}

function saveUserCases(p: string, list: string[]): void {
  try {
    localStorage.setItem(userCasesKey(p), JSON.stringify(list));
  } catch {
    // storage full/blocked — IndexedDB still holds the data
  }
}

/** (Re)load the store for a profile. Call on app start and on sign-in/out. */
export async function initStore(p: string): Promise<void> {
  profile = p;
  caseNumbers = loadUserCases(p);
  records.clear();
  const all = await idbGetAll<CaseRecord>("cases");
  for (const rec of all) {
    if (rec.profile === p) records.set(rec.key, rec);
  }
  // Self-heal: a case number in user-cases without a record gets a bare one;
  // records that exist but were never listed are added to the list.
  let healed = false;
  for (const n of caseNumbers) {
    if (!records.has(recordKey(p, n))) {
      records.set(recordKey(p, n), emptyRecord(p, n));
      healed = true;
    }
  }
  for (const rec of records.values()) {
    if (!caseNumbers.includes(rec.caseNumber) && !rec.deletedAt) {
      caseNumbers.push(rec.caseNumber);
      healed = true;
    }
  }
  if (healed) saveUserCases(p, caseNumbers);
  notify();
}

export function currentProfile(): string | null {
  return profile;
}

function emptyRecord(p: string, caseNumber: string): CaseRecord {
  const now = new Date().toISOString();
  return {
    key: recordKey(p, caseNumber),
    profile: p,
    caseNumber,
    addedAt: now,
    updatedAt: now,
    deletedAt: null,
    status: null,
    history: null,
    details: null,
    importError: null,
  };
}

/** All live (non-deleted) records of the current profile, in user-cases order. */
export function listRecords(): CaseRecord[] {
  if (!profile) return [];
  const out: CaseRecord[] = [];
  for (const n of caseNumbers) {
    const rec = records.get(recordKey(profile, n));
    if (rec && !rec.deletedAt) out.push(rec);
  }
  return out;
}

/** All records including tombstones (used by the sync engine). */
export function listAllRecords(): CaseRecord[] {
  if (!profile) return [];
  return Array.from(records.values()).filter((r) => r.profile === profile);
}

export function getRecord(caseNumber: string): CaseRecord | undefined {
  if (!profile) return undefined;
  return records.get(recordKey(profile, caseNumber));
}

export function isTracked(caseNumber: string): boolean {
  if (!profile) return false;
  const rec = records.get(recordKey(profile, caseNumber));
  return !!rec && !rec.deletedAt;
}

async function persist(rec: CaseRecord): Promise<void> {
  records.set(rec.key, rec);
  await idbPut("cases", rec);
}

function touch(rec: CaseRecord): CaseRecord {
  const next = { ...rec, updatedAt: new Date().toISOString() };
  void persist(next);
  return next;
}

/** Add a case to the tracked list (no-op when already tracked). */
export function addCase(caseNumber: string): CaseRecord | undefined {
  if (!profile) return undefined;
  const key = recordKey(profile, caseNumber);
  let rec = records.get(key);
  if (!rec) {
    rec = emptyRecord(profile, caseNumber);
    records.set(key, rec);
    void persist(rec);
  } else if (rec.deletedAt) {
    // Re-importing a previously deleted case resurrects it.
    rec = touch({ ...rec, deletedAt: null, importError: null });
    records.set(key, rec);
  }
  if (!caseNumbers.includes(caseNumber)) {
    caseNumbers.push(caseNumber);
    saveUserCases(profile, caseNumbers);
  }
  afterMutation();
  return records.get(key);
}

/** Replace parts of a record (payload writes from fetches / sync). */
export function updateRecord(
  caseNumber: string,
  patch: Partial<Omit<CaseRecord, "key" | "profile" | "caseNumber" | "addedAt">>,
  opts: { bumpUpdatedAt?: boolean; silent?: boolean } = {},
): CaseRecord | undefined {
  if (!profile) return undefined;
  const rec = records.get(recordKey(profile, caseNumber));
  if (!rec) return undefined;
  const next: CaseRecord = { ...rec, ...patch };
  if (opts.bumpUpdatedAt !== false) next.updatedAt = new Date().toISOString();
  records.set(next.key, next);
  void persist(next);
  // `silent` skips the sync hook (used by the sync engine's own pull phase so
  // downloaded data doesn't schedule another push).
  afterMutation(opts.silent === true);
  return next;
}

/**
 * Insert or replace a FULL record received from Drive sync (created or edited
 * on another device). Unlike updateRecord this can create the record and adds
 * the case to the user's list, so pulled cases actually show up. Always runs
 * silently — the sync engine already handles propagation.
 */
export function applySyncedRecord(remote: CaseRecord): CaseRecord {
  const p = profile ?? remote.profile;
  const rec: CaseRecord = { ...remote, key: recordKey(p, remote.caseNumber), profile: p };
  records.set(rec.key, rec);
  if (profile) {
    void persist(rec);
    if (!caseNumbers.includes(rec.caseNumber) && !rec.deletedAt) {
      caseNumbers.push(rec.caseNumber);
      saveUserCases(profile, caseNumbers);
    }
  }
  afterMutation(true);
  return rec;
}

/**
 * Copy the guest profile's live cases into the signed-in account profile.
 *
 * Guest data never syncs on its own (it is device-local by design), so cases
 * imported BEFORE signing in would be invisible on other devices. This runs
 * on every account sign-in / app start: each guest case that the account
 * profile does not already have is copied over, after which the sync engine's
 * push phase uploads it to Drive.
 *
 * A per-account list of already-migrated guest case numbers prevents a case
 * the user later deleted on the account from being resurrected by a reload.
 */
const MIGRATED_PREFIX = "casetracker:migrated-guest:";

export async function migrateGuestRecordsToAccount(): Promise<number> {
  if (!profile || profile === "guest") return 0;
  let done: string[] = [];
  try {
    const raw = localStorage.getItem(`${MIGRATED_PREFIX}${profile}`);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) done = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    // corrupt entry — start fresh
  }
  const all = await idbGetAll<CaseRecord>("cases");
  let copied = 0;
  for (const g of all) {
    if (g.profile !== "guest" || g.deletedAt) continue;
    if (done.includes(g.caseNumber)) continue;
    done.push(g.caseNumber);
    if (!records.has(recordKey(profile, g.caseNumber))) {
      const rec: CaseRecord = { ...g, key: recordKey(profile, g.caseNumber), profile };
      records.set(rec.key, rec);
      void persist(rec);
      if (!caseNumbers.includes(g.caseNumber)) caseNumbers.push(g.caseNumber);
      copied += 1;
    }
  }
  try {
    localStorage.setItem(`${MIGRATED_PREFIX}${profile}`, JSON.stringify(done));
  } catch {
    // non-fatal
  }
  if (copied > 0) {
    saveUserCases(profile, caseNumbers);
    afterMutation(true); // silent — the caller's sync run pushes immediately
  }
  return copied;
}

/** Mark the last import/fetch attempt as failed (case stays tracked). */
export function markImportError(caseNumber: string, message: string): CaseRecord | undefined {
  return updateRecord(caseNumber, {
    importError: { message, at: new Date().toISOString() },
  });
}

/** Soft-delete: leaves user-cases, keeps a tombstone for sync. */
export function softDelete(caseNumber: string): void {
  if (!profile) return;
  const key = recordKey(profile, caseNumber);
  const rec = records.get(key);
  if (!rec) return;
  const now = new Date().toISOString();
  const tombstone: CaseRecord = {
    ...rec,
    deletedAt: now,
    updatedAt: now,
    status: null,
    history: null,
    details: null,
    importError: null,
    deletionConflict: null,
  };
  records.set(key, tombstone);
  void persist(tombstone);
  caseNumbers = caseNumbers.filter((n) => n !== caseNumber);
  saveUserCases(profile, caseNumbers);
  afterMutation();
  // Audit entry (sync-history page): the Drive calls that propagate this
  // deletion run in the following automatic sync and are grouped there.
  const activityId = startActivity("delete", `Delete case ${caseNumber}`);
  endActivity(activityId, "completed", "Removed locally — Drive sync propagates the deletion");
}

/* --------------------- deletion-conflict review --------------------- */

/**
 * Live records quarantined by the sync engine: deleted on another device
 * while edited here. The user must resolve each one (keep or delete) before
 * the case can sync again.
 */
export function listDeletionConflicts(): CaseRecord[] {
  if (!profile) return [];
  return Array.from(records.values()).filter(
    (r) => r.profile === profile && !!r.deletionConflict && !r.deletedAt,
  );
}

/**
 * User chose KEEP: clear the quarantine and stamp `keepAfterDeletion`, so
 * remote tombstones at or before this moment are ignored and the next push
 * re-lives the case on every device.
 */
export function resolveKeepDeletion(caseNumber: string): void {
  updateRecord(caseNumber, {
    deletionConflict: null,
    keepAfterDeletion: new Date().toISOString(),
  });
}

/** User chose DELETE: a normal soft-delete (also clears the quarantine). */
export function resolveDeleteCase(caseNumber: string): void {
  softDelete(caseNumber);
}

/** Remove a record entirely (used for purging expired tombstones). */
export async function purgeRecord(caseNumber: string): Promise<void> {
  if (!profile) return;
  const key = recordKey(profile, caseNumber);
  records.delete(key);
  await idbDelete("cases", key);
  caseNumbers = caseNumbers.filter((n) => n !== caseNumber);
  if (profile) saveUserCases(profile, caseNumbers);
  notify();
}