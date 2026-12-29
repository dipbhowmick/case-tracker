import { useState, useSyncExternalStore } from "react";
import BackButton from "../components/BackButton";
import { useAuth } from "../lib/auth";
import { getSyncState, runSync, subscribeSync } from "../lib/sync";
import {
  clearSyncLog,
  getSyncLogVersion,
  listSyncLog,
  subscribeSyncLog,
  type ActivityCategory,
  type ActivityEntry,
  type ApiCallEntry,
} from "../lib/syncLog";

type Filter = "all" | "sync" | "import" | "other";

const GROUP_CAP = 100;
const UNLINKED_CAP = 200;

const CATEGORY_STYLE: Record<ActivityCategory, string> = {
  sync: "bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300",
  import: "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300",
  refresh: "bg-sky-100 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300",
  commissions: "bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300",
  delete: "bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300",
};

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
}

function statusLabel(status: string, phase: string | null): string {
  switch (status) {
    case "syncing":
      return phase === "push" ? "Syncing (upload)…" : "Syncing (download)…";
    case "idle":
      return "Idle — up to date";
    case "error":
      return "Error";
    case "auth-required":
      return "Re-sign-in needed";
    default:
      return "Disabled (not signed in)";
  }
}

function OutcomeBadge({ outcome }: { outcome: ActivityEntry["outcome"] }) {
  if (outcome === null) {
    return (
      <span className="animate-pulse rounded-md border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-1.5 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
        In progress…
      </span>
    );
  }
  const style =
    outcome === "completed"
      ? "border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : outcome === "error"
        ? "border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300"
        : "border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300";
  const text =
    outcome === "completed"
      ? "✓ Completed"
      : outcome === "partial"
        ? "! Partial"
        : outcome === "auth-required"
          ? "! Re-sign-in needed"
          : "✗ Error";
  return (
    <span className={`rounded-md border px-1.5 py-0.5 text-xs font-semibold ${style}`}>{text}</span>
  );
}

function ApiRow({ entry }: { entry: ApiCallEntry }) {
  const ok = entry.status >= 200 && entry.status < 400;
  return (
    <li className="flex flex-wrap items-center gap-2 border-b border-slate-100 dark:border-slate-800 px-3 py-1.5 font-mono text-xs last:border-b-0">
      <span
        className={`w-14 shrink-0 rounded px-1 py-0.5 text-center font-sans font-semibold ${
          entry.status === 0 ? "bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300" : ok ? "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300" : "bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300"
        }`}
      >
        {entry.status === 0 ? "ERR" : entry.status}
      </span>
      <span className="w-14 shrink-0 font-sans font-semibold text-slate-700 dark:text-slate-300">{entry.method}</span>
      <span className="min-w-0 flex-1 break-all text-slate-600 dark:text-slate-400">{entry.endpoint}</span>
      <span className="shrink-0 font-sans text-slate-400 dark:text-slate-500">{entry.durationMs} ms</span>
      <span className="w-full shrink-0 font-sans text-slate-400 dark:text-slate-500">{fmtTime(entry.at)}</span>
      {entry.error && <p className="w-full break-words font-sans text-red-600 dark:text-red-400">{entry.error}</p>}
    </li>
  );
}

function ActivityGroup({
  entry,
  calls,
  expanded,
  onToggle,
}: {
  entry: ActivityEntry;
  calls: readonly ApiCallEntry[];
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center gap-2 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60"
      >
        <span
          className={`inline-block shrink-0 text-xs text-slate-400 dark:text-slate-500 transition-transform ${expanded ? "rotate-90" : ""}`}
          aria-hidden="true"
        >
          ▸
        </span>
        <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-xs font-semibold capitalize ${CATEGORY_STYLE[entry.category]}`}>
          {entry.category}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-700 dark:text-slate-300">{entry.label}</span>
        <OutcomeBadge outcome={entry.outcome} />
        <span className="shrink-0 text-xs text-slate-400 dark:text-slate-500">{fmtTime(entry.at)}</span>
      </button>
      <div className="flex flex-wrap gap-x-4 gap-y-0.5 px-3 pb-2 pl-9 text-xs text-slate-500 dark:text-slate-400">
        {entry.summary && <span className="text-slate-600 dark:text-slate-400">{entry.summary}</span>}
        <span>
          {calls.length} API call{calls.length === 1 ? "" : "s"}
        </span>
        {entry.durationMs !== undefined && <span>{entry.durationMs} ms</span>}
      </div>
      {expanded && (
        <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40">
          {entry.message && (
            <p className="break-words px-3 py-1.5 text-xs text-red-600 dark:text-red-400">{entry.message}</p>
          )}
          {calls.length === 0 ? (
            <p className="px-3 py-2 text-xs text-slate-400 dark:text-slate-500">No API calls recorded under this activity.</p>
          ) : (
            <ul>
              {calls.map((c) => (
                <ApiRow key={c.id} entry={c} />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** Audit page: every activity (sync, import, refresh, commissions, delete)
 *  with its API calls grouped underneath — stored on this device only. */
export default function SyncHistoryPage() {
  const auth = useAuth();
  useSyncExternalStore(subscribeSyncLog, getSyncLogVersion);
  const syncState = useSyncExternalStore(subscribeSync, getSyncState);
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [showUnlinked, setShowUnlinked] = useState(false);

  const all = listSyncLog();
  const activities: ActivityEntry[] = [];
  const callsByActivity = new Map<string, ApiCallEntry[]>();
  const unlinkedCalls: ApiCallEntry[] = [];
  for (const e of all) {
    if (e.kind === "activity") {
      activities.push(e);
    } else if (e.activityId) {
      const list = callsByActivity.get(e.activityId);
      if (list) list.push(e);
      else callsByActivity.set(e.activityId, [e]);
    } else {
      unlinkedCalls.push(e);
    }
  }

  const visibleActivities = activities
    .filter((a) =>
      filter === "all"
        ? true
        : filter === "other"
          ? a.category === "refresh" || a.category === "commissions" || a.category === "delete"
          : a.category === filter,
    )
    .slice(0, GROUP_CAP);

  const onToggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const onClear = () => {
    if (window.confirm("Clear the local sync history? This only affects this device.")) {
      clearSyncLog();
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <BackButton />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800 dark:text-slate-200">Sync history</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Every activity and API call — syncs, imports, refreshes, commission lookups and
            deletions — stored on this device only, never uploaded.
          </p>
        </div>
        <div className="ml-auto flex gap-2">
          {auth.kind === "account" && (
            <button
              type="button"
              onClick={() => void runSync("manual")}
              disabled={syncState.status === "syncing"}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              {syncState.status === "syncing" ? "Syncing…" : "Sync now"}
            </button>
          )}
          <button
            type="button"
            onClick={onClear}
            disabled={all.length === 0}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Clear log
          </button>
        </div>
      </div>

      {/* Current status */}
      <div className="mt-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              syncState.status === "idle"
                ? "bg-emerald-500"
                : syncState.status === "syncing"
                  ? "animate-pulse bg-indigo-500"
                  : syncState.status === "error"
                    ? "bg-red-500"
                    : syncState.status === "auth-required"
                      ? "bg-amber-500"
                      : "bg-slate-300 dark:bg-slate-600"
            }`}
          />
          <span className="font-medium text-slate-700 dark:text-slate-300">
            {statusLabel(syncState.status, syncState.phase)}
          </span>
          {syncState.lastSyncAt && (
            <span className="text-slate-400 dark:text-slate-500">· last sync {fmtTime(syncState.lastSyncAt)}</span>
          )}
        </div>
        {syncState.message && (
          <p className="mt-1 break-words text-sm text-red-600 dark:text-red-400">{syncState.message}</p>
        )}
        {auth.kind === "account" &&
          (auth.tokenExpired || syncState.status === "auth-required") && (
            <button
              type="button"
              onClick={() => {
                void auth.reconnect().then((ok) => {
                  if (ok) void runSync();
                });
              }}
              className="mt-2 rounded-lg border border-amber-400 dark:border-amber-500/60 bg-amber-50 dark:bg-amber-500/10 px-3 py-1.5 text-sm font-medium text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/20"
            >
              ⚠️ Reconnect Google account
            </button>
          )}
        {auth.kind !== "account" && (
          <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">
            You are not signed in — Drive sync (and its history) only runs while signed in with
            your Google account. Guest data stays on this device.
          </p>
        )}
      </div>

      {/* Filters */}
      <div className="mt-4 flex flex-wrap gap-1.5">
        {(
          [
            ["all", "All"],
            ["sync", "Sync"],
            ["import", "Import"],
            ["other", "Other"],
          ] as [Filter, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              filter === key
                ? "bg-indigo-600 text-white"
                : "border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Activity groups */}
      {visibleActivities.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {all.length === 0
            ? "No activity recorded yet. Sign in, import or refresh a case, and every API call will appear here grouped under its activity."
            : "No activities match this filter."}
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {visibleActivities.map((a) => (
            <ActivityGroup
              key={a.id}
              entry={a}
              calls={callsByActivity.get(a.id) ?? []}
              expanded={expanded.has(a.id)}
              onToggle={() => onToggle(a.id)}
            />
          ))}
        </ul>
      )}

      {/* Legacy/unlinked API calls (older versions recorded calls without a group) */}
      {filter === "all" && unlinkedCalls.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowUnlinked((v) => !v)}
            aria-expanded={showUnlinked}
            className="flex items-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300"
          >
            <span
              className={`inline-block text-xs transition-transform ${showUnlinked ? "rotate-90" : ""}`}
              aria-hidden="true"
            >
              ▸
            </span>
            Unlinked API calls ({Math.min(unlinkedCalls.length, UNLINKED_CAP)})
          </button>
          {showUnlinked && (
            <ul className="mt-2 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              {unlinkedCalls.slice(0, UNLINKED_CAP).map((c) => (
                <ApiRow key={c.id} entry={c} />
              ))}
            </ul>
          )}
        </div>
      )}

      {(activities.length > GROUP_CAP || unlinkedCalls.length > UNLINKED_CAP) && (
        <p className="mt-3 text-center text-xs text-slate-400 dark:text-slate-500">
          Showing the newest {Math.min(activities.length, GROUP_CAP)} activities (the log keeps the
          newest 400 entries).
        </p>
      )}
    </div>
  );
}