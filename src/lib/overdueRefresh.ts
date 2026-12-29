/**
 * App-load refresh for overdue cases.
 *
 * On every app start, re-fetch ALL THREE backend parts — case status, case
 * history and case details — for every record currently bucketed as
 * "overdue", so the dashboard and case pages reflect the backend's current
 * view:
 *  - a case disposed since the last fetch moves to Closed;
 *  - a case that got a new (future) hearing date moves to Upcoming;
 *  - a case that is still overdue gets its updated dates;
 *  - the hearing timeline / details blocks are fresh when the case is opened.
 *
 * Uses the backend's cached responses (refresh=false): the backend cache
 * entry for a case expires at its dateOfNextearing (or 12 h after the fetch,
 * for past dates), so this never hammers the e-jagriti upstream on every
 * load — the backend decides when a real upstream re-fetch is due.
 *
 * Per-case semantics mirror the case page's Sync button: whichever parts
 * succeed are written to the store; if the status part failed, an import
 * error is stamped (and cleared again on the next success); if NOTHING can
 * be fetched, the record is left untouched.
 *
 * Runs in the background: the store updates as each fetch lands, and the
 * debounced Drive sync propagates the fresher records to other devices.
 */
import { api, shortErrorMessage } from "./api";
import { bucketOf } from "./caseModel";
import * as store from "./store";
import { runWithActivity } from "./syncLog";
import type { CaseRecord } from "./types";

type RecordPatch = Partial<Omit<CaseRecord, "key" | "profile" | "caseNumber" | "addedAt">>;

/** Parallel case refreshes during the app-load sweep (3 APIs each). */
const REFRESH_CONCURRENCY = 3;

type RefreshResult = "ok" | "partial" | "failed";

/**
 * Fetch status + history + details for one case and write whichever parts
 * succeed into the store. Returns "ok" when all three landed, "partial" when
 * at least one did, "failed" when the record could not be updated at all.
 */
async function refreshCase(rec: CaseRecord): Promise<RefreshResult> {
  const now = new Date().toISOString();
  const [sr, hr, dr] = await Promise.allSettled([
    api.caseStatus(rec.caseNumber),
    api.caseHistory(rec.caseNumber),
    api.caseDetails(rec.caseNumber),
  ]);

  const patch: RecordPatch = {};
  const errors: string[] = [];
  if (sr.status === "fulfilled") patch.status = { fetchedAt: now, data: sr.value };
  else errors.push(shortErrorMessage(sr.reason));
  if (hr.status === "fulfilled") patch.history = { fetchedAt: now, data: hr.value };
  else errors.push(shortErrorMessage(hr.reason));
  if (dr.status === "fulfilled") patch.details = { fetchedAt: now, data: dr.value };
  else errors.push(shortErrorMessage(dr.reason));

  if (Object.keys(patch).length === 0) return "failed";

  // Same rule as the case page: a failed status fetch stamps the import
  // error; a successful one clears any previous error.
  patch.importError = errors.length > 0 && !patch.status ? { message: errors[0], at: now } : null;
  store.updateRecord(rec.caseNumber, patch);
  return errors.length === 0 ? "ok" : "partial";
}

/**
 * Re-fetch all three API parts for every currently-overdue case. No-op when
 * there are no overdue cases.
 */
export async function refreshOverdueCases(): Promise<void> {
  const overdue = store.listRecords().filter((rec) => bucketOf(rec) === "overdue");
  if (overdue.length === 0) return;
  const total = overdue.length;

  await runWithActivity(
    "refresh",
    `Refresh ${total} overdue case${total === 1 ? "" : "s"} on app start`,
    async () => {
      let ok = 0;
      let partial = 0;
      let failed = 0;
      let i = 0;
      const workers = Array.from(
        { length: Math.min(REFRESH_CONCURRENCY, total) },
        async () => {
          while (i < overdue.length) {
            const rec = overdue[i++];
            const result = await refreshCase(rec);
            if (result === "ok") ok += 1;
            else if (result === "partial") partial += 1;
            else failed += 1;
          }
        },
      );
      await Promise.all(workers);
      return { ok, partial, failed };
    },
    (r) => ({
      outcome:
        r.failed === 0 ? "completed" : r.ok + r.partial === 0 ? "error" : "partial",
      summary: `${r.ok + r.partial} of ${total} case${total === 1 ? "" : "s"} refreshed`,
      message:
        r.partial + r.failed > 0
          ? `${r.partial} partial · ${r.failed} failed — cached data kept where fetches failed`
          : undefined,
    }),
  );
}