/**
 * Local-only audit log of every network activity the app performs.
 *
 * Records user-visible ACTIVITIES (a Drive sync run, an import batch, a case
 * refresh, a commission lookup, a case deletion) plus every individual API
 * call inside them — Drive sync calls (GET/PATCH/POST/DELETE) and e-jagriti
 * case/commission calls — in localStorage on THIS device. Nothing here is
 * ever uploaded; the log exists so the user can see exactly what the app
 * called, when, under which activity, and why it failed.
 *
 * The log is capped at MAX_ENTRIES (newest kept). Works without
 * localStorage (in-memory only) so it is safe in non-browser contexts.
 */

export type SyncTrigger = "app-load" | "auto" | "manual";

export type ActivityCategory = "sync" | "import" | "refresh" | "commissions" | "delete";

export type ActivityOutcome = "completed" | "partial" | "error" | "auth-required";

export interface ActivityEntry {
  id: string;
  kind: "activity";
  /** ISO timestamp — when the activity started */
  at: string;
  category: ActivityCategory;
  /** Human-readable label, e.g. "Sync on app start", "Import 3 cases" */
  label: string;
  /** Sync runs only */
  trigger?: SyncTrigger;
  /** null while the activity is still running */
  outcome: ActivityOutcome | null;
  endedAt?: string;
  durationMs?: number;
  /** Short result line, e.g. "2 pulled · 1 pushed" */
  summary?: string;
  /** Error detail when the outcome is error / auth-required / partial */
  message?: string;
}

export interface ApiCallEntry {
  id: string;
  kind: "api";
  /** ISO timestamp */
  at: string;
  /** Parent activity group; absent for legacy/unlinked calls */
  activityId?: string;
  method: string;
  /** API path only — never includes the host query or any token */
  endpoint: string;
  /** HTTP status; 0 = network failure (request never completed) */
  status: number;
  durationMs: number;
  error?: string;
}

export type SyncLogEntry = ActivityEntry | ApiCallEntry;

/** Shape written by older app versions — converted in memory on load. */
interface LegacyRunEntry {
  id: string;
  kind: "run";
  at: string;
  profile: string;
  trigger: SyncTrigger;
  outcome: "completed" | "error" | "auth-required";
  durationMs: number;
  pulled: number;
  pushed: number;
  message?: string;
}

const LOG_KEY = "casetracker:sync-log";
const MAX_ENTRIES = 400;

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== "undefined";
  } catch {
    return false;
  }
}

/** Label for a sync activity, based on what triggered it. */
export function syncActivityLabel(trigger: SyncTrigger): string {
  if (trigger === "app-load") return "Sync on app start";
  if (trigger === "manual") return "Manual sync";
  return "Automatic sync";
}

/** Convert an old "run" entry into the current activity model. */
function migrateLegacy(entry: unknown): SyncLogEntry | null {
  if (!entry || typeof entry !== "object") return null;
  const e = entry as { kind?: string };
  if (e.kind === "run") {
    const r = entry as LegacyRunEntry;
    return {
      id: r.id,
      kind: "activity",
      at: r.at,
      category: "sync",
      label: syncActivityLabel(r.trigger),
      trigger: r.trigger,
      outcome: r.outcome,
      endedAt: r.at,
      durationMs: r.durationMs,
      summary: `${r.pulled} pulled · ${r.pushed} pushed`,
      message: r.message,
    };
  }
  return entry as SyncLogEntry;
}

let entries: SyncLogEntry[] = [];
try {
  if (hasLocalStorage()) {
    const raw = localStorage.getItem(LOG_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      entries = parsed
        .map((e: unknown) => migrateLegacy(e))
        .filter((e): e is SyncLogEntry => e !== null);
    }
  }
} catch {
  entries = [];
}

let version = 0;
const listeners = new Set<() => void>();
let seq = 0;

function nextId(kind: string): string {
  seq += 1;
  return `${kind}-${Date.now().toString(36)}-${seq}`;
}

function commit(): void {
  version += 1;
  try {
    if (hasLocalStorage()) localStorage.setItem(LOG_KEY, JSON.stringify(entries));
  } catch {
    // storage full/blocked — the in-memory log still works for this session
  }
  listeners.forEach((fn) => fn());
}

function push(entry: SyncLogEntry): void {
  entries.unshift(entry);
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
  commit();
}

/** All logged entries, newest first. */
export function listSyncLog(): readonly SyncLogEntry[] {
  return entries;
}

/** Incremented on every log change — use with useSyncExternalStore. */
export function getSyncLogVersion(): number {
  return version;
}

export function subscribeSyncLog(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Start a logged activity and return its id. API calls can be linked to it
 * explicitly (Drive calls take it as a parameter) or automatically via
 * `runWithActivity` (case-API calls pick it up from `getCurrentActivityId`).
 */
export function startActivity(
  category: ActivityCategory,
  label: string,
  trigger?: SyncTrigger,
): string {
  const entry: ActivityEntry = {
    id: nextId("act"),
    kind: "activity",
    at: new Date().toISOString(),
    category,
    label,
    trigger,
    outcome: null,
  };
  push(entry);
  return entry.id;
}

/** Finish an activity: sets outcome, end time, duration and summary. */
export function endActivity(
  id: string,
  outcome: ActivityOutcome,
  summary?: string,
  message?: string,
): void {
  const entry = entries.find((e) => e.id === id);
  if (!entry || entry.kind !== "activity") return;
  entry.outcome = outcome;
  entry.endedAt = new Date().toISOString();
  entry.durationMs = new Date(entry.endedAt).getTime() - new Date(entry.at).getTime();
  if (summary !== undefined) entry.summary = summary;
  if (message !== undefined) entry.message = message;
  commit();
}

export function recordApiCall(entry: Omit<ApiCallEntry, "id" | "kind" | "at">): void {
  push({ ...entry, id: nextId("api"), kind: "api", at: new Date().toISOString() });
}

export function clearSyncLog(): void {
  entries = [];
  commit();
  try {
    if (hasLocalStorage()) localStorage.removeItem(LOG_KEY);
  } catch {
    // non-fatal
  }
}

/* ------------------ current-activity context (case API calls) ------------------ */

let currentActivityId: string | null = null;

/** Id of the activity whose case-API calls are being recorded right now. */
export function getCurrentActivityId(): string | null {
  return currentActivityId;
}

/**
 * Run `fn` as a logged activity: the entry appears immediately (in progress),
 * every case-API call made inside it is tagged with it (see api.ts), and the
 * entry is finished with `summarize(result)` — or "completed" when omitted.
 * A thrown error finishes the activity with outcome "error". Nesting is safe:
 * the previous activity is restored afterwards.
 */
export async function runWithActivity<T>(
  category: ActivityCategory,
  label: string,
  fn: () => Promise<T>,
  summarize?: (result: T) => {
    outcome: ActivityOutcome;
    summary?: string;
    message?: string;
  },
): Promise<T> {
  const id = startActivity(category, label);
  const previous = currentActivityId;
  currentActivityId = id;
  let result: T;
  try {
    result = await fn();
  } catch (err) {
    endActivity(id, "error", undefined, err instanceof Error ? err.message : String(err));
    currentActivityId = previous;
    throw err;
  }
  currentActivityId = previous;
  const info = summarize ? summarize(result) : { outcome: "completed" as ActivityOutcome };
  endActivity(id, info.outcome, info.summary, info.message);
  return result;
}