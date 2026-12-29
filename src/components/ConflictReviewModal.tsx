/**
 * Blocking review for deletion conflicts.
 *
 * Shown when the sync engine quarantined a case: it was deleted on another
 * device WHILE edited on this device. The user must choose "keep" or
 * "delete" for every conflicted case (individually or all at once) before
 * the app can be used again — there is deliberately no way to dismiss the
 * modal without resolving the queue.
 *
 *   Keep   → the case survives; the next push overwrites the remote
 *            tombstone, so it stays alive on every device.
 *   Delete → a normal soft-delete; the tombstone propagates to every device.
 */
import { useSyncExternalStore } from "react";
import * as store from "../lib/store";

function fmt(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export default function ConflictReviewModal() {
  // Re-render on every store mutation (resolution changes the queue).
  useSyncExternalStore(store.subscribeStore, store.getStoreVersion);

  const conflicts = store.listDeletionConflicts();
  if (conflicts.length === 0) return null;

  const keepAll = () => {
    for (const rec of conflicts) store.resolveKeepDeletion(rec.caseNumber);
  };
  const deleteAll = () => {
    for (const rec of conflicts) store.resolveDeleteCase(rec.caseNumber);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-review-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-xl">
        <h2 id="conflict-review-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Deletion conflict — action required
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          These cases were deleted on another device, but were edited on this device
          after that deletion. Choose <strong>Keep</strong> (restore the case everywhere)
          or <strong>Delete</strong> (remove it everywhere) for each one. You must
          resolve all of them before continuing.
        </p>

        <ul className="mt-4 max-h-72 space-y-2 overflow-y-auto">
          {conflicts.map((rec) => (
            <li
              key={rec.key}
              className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-sm font-medium text-slate-900 dark:text-slate-100">
                  {rec.caseNumber}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Edited here {fmt(rec.updatedAt)} · deleted elsewhere{" "}
                  {fmt(rec.deletionConflict?.deletedAt ?? "")}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => store.resolveKeepDeletion(rec.caseNumber)}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Keep
                </button>
                <button
                  type="button"
                  onClick={() => store.resolveDeleteCase(rec.caseNumber)}
                  className="rounded-lg border border-red-300 dark:border-red-500/40 px-3 py-1.5 text-sm font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/10"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 pt-4">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {conflicts.length} case{conflicts.length === 1 ? "" : "s"} awaiting your decision
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={keepAll}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
            >
              Keep all
            </button>
            <button
              type="button"
              onClick={deleteAll}
              className="rounded-lg border border-red-300 dark:border-red-500/40 px-3 py-1.5 text-sm font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/10"
            >
              Delete all
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}