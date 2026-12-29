import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import BackButton from "../components/BackButton";
import ConfirmModal from "../components/ConfirmModal";
import { api, shortErrorMessage } from "../lib/api";
import { displayDate, formatAmount, summarize } from "../lib/caseModel";
import { formatDisplay, toIstDateKey } from "../lib/dates";
import { sanitizeHtml } from "../lib/sanitize";
import * as store from "../lib/store";
import { runWithActivity } from "../lib/syncLog";
import type { CaseRecord, HearingEntry, HistoryEntry } from "../lib/types";

type RecordPatch = Partial<Omit<CaseRecord, "key" | "profile" | "caseNumber" | "addedAt">>;

/** Collapsible block showing one raw backend JSON response, verbatim. */
function JsonBlock({
  label,
  fetchedAt,
  data,
}: {
  label: string;
  fetchedAt?: string;
  data: unknown;
}) {
  const has = data !== null && data !== undefined;
  return (
    <details className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
        {label}
        <span className="ml-2 text-xs font-normal text-slate-400 dark:text-slate-500">
          {has && fetchedAt ? `fetched ${new Date(fetchedAt).toLocaleString()}` : "not fetched yet"}
        </span>
      </summary>
      <pre className="max-h-96 overflow-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
        {has ? JSON.stringify(data, null, 2) : "—"}
      </pre>
    </details>
  );
}

/** Full case details + hearing timeline + Sync / Delete actions. */
export default function CaseDetailsPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const caseNumber = params.get("number") ?? "";

  const version = useSyncExternalStore(store.subscribeStore, store.getStoreVersion);
  const rec = useMemo(
    () => (caseNumber ? store.getRecord(caseNumber) : undefined),
    [caseNumber, version],
  );

  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const autoFetched = useRef(false);

  /** Refresh status + history + details; `force` also bypasses upstream caches. */
  const refresh = useCallback(
    async (force: boolean) => {
      if (!caseNumber || syncing) return;
      setSyncing(true);
      setSyncError(null);
      try {
        // One audited activity in the sync-history log; the three API calls
        // below are automatically grouped under it.
        await runWithActivity(
          "refresh",
          `Refresh case ${caseNumber}${force ? " (bypass cache)" : ""}`,
          async () => {
            const [sr, hr, dr] = await Promise.allSettled([
              api.caseStatus(caseNumber, force),
              api.caseHistory(caseNumber, force),
              api.caseDetails(caseNumber, force),
            ]);
            const now = new Date().toISOString();
            const patch: RecordPatch = {};
            const errors: string[] = [];
            if (sr.status === "fulfilled") patch.status = { fetchedAt: now, data: sr.value };
            else errors.push(shortErrorMessage(sr.reason));
            if (hr.status === "fulfilled") patch.history = { fetchedAt: now, data: hr.value };
            else errors.push(shortErrorMessage(hr.reason));
            if (dr.status === "fulfilled") patch.details = { fetchedAt: now, data: dr.value };
            else errors.push(shortErrorMessage(dr.reason));
            if (Object.keys(patch).length > 0) {
              patch.importError = errors.length > 0 && !patch.status
                ? { message: errors[0], at: now }
                : null;
              store.updateRecord(caseNumber, patch);
              if (errors.length > 0) setSyncError(`Some parts failed to refresh: ${errors.join(" · ")}`);
            } else {
              store.markImportError(caseNumber, errors[0] ?? "Sync failed.");
              setSyncError(errors[0] ?? "Sync failed.");
            }
            return { ok: errors.length === 0, failedParts: errors.length, errors };
          },
          (r) => ({
            outcome: r.ok ? "completed" : r.failedParts === 3 ? "error" : "partial",
            summary: r.ok ? "3 of 3 parts refreshed" : `${3 - r.failedParts} of 3 parts refreshed`,
            message: r.errors.length > 0 ? r.errors.join(" · ") : undefined,
          }),
        );
      } catch (err) {
        setSyncError(shortErrorMessage(err));
      } finally {
        setSyncing(false);
      }
    },
    [caseNumber, syncing],
  );

  // Auto-fetch once per opened case when ANY part (status / history / details)
  // is missing — e.g. a bare record self-healed by the store, or data pulled
  // from Drive before a part existed. Uses the non-forced backend cache
  // (force=false) and never touches Drive directly: the store.updateRecord
  // inside refresh() fires the mutation hook, so anything newly fetched is
  // propagated to Drive by the regular debounced sync.
  useEffect(() => {
    if (!rec || rec.deletedAt || autoFetched.current) return;
    if (!rec.status || !rec.history || !rec.details) {
      autoFetched.current = true;
      void refresh(false);
    }
  }, [rec, refresh]);

  if (!caseNumber || !rec || rec.deletedAt) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center shadow-sm">
        <p className="text-sm text-slate-500 dark:text-slate-400">Case not found{caseNumber ? `: ${caseNumber}` : ""}.</p>
        <button
          type="button"
          onClick={() => navigate("/", { replace: true })}
          className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          Back to dashboard
        </button>
      </div>
    );
  }

  const s = summarize(rec);
  const details = rec.details?.data?.[0];
  const status = rec.status?.data;

  /** Human-readable value, or null when the field is missing/invalid/empty. */
  const txt = (v: unknown): string | null => {
    if (v === null || v === undefined) return null;
    const str = typeof v === "object" ? JSON.stringify(v) : String(v);
    return str.trim() !== "" ? str : null;
  };
  /** First non-empty date rendered as DD-MM-YYYY, or null. */
  const dateOf = (...vals: Array<string | null | undefined>): string | null => {
    for (const v of vals) if (txt(v) !== null) return displayDate(v);
    return null;
  };
  const amt = (v: number | null | undefined): string | null =>
    v === null || v === undefined || !Number.isFinite(v) ? null : formatAmount(v);
  const joinList = (v: string[] | null | undefined): string | null =>
    Array.isArray(v) && v.length > 0 ? v.join(", ") : null;
  const len = (v: unknown[] | null | undefined): string | null =>
    Array.isArray(v) ? String(v.length) : null;

  // Every field from the status/details payloads is listed; missing, invalid
  // or empty values render as "-".
  const rows: Array<[string, string]> = [];
  const add = (label: string, value: string | null | undefined) =>
    rows.push([label, value ?? "-"]);

  add("Case number", rec.caseNumber);
  add("Filing reference no.", txt(status?.fillingReferenceNumber) ?? txt(details?.filingReferenceNumber));
  add("Commission", txt(status?.filedInComissionName) ?? txt(details?.commissionname) ?? s.commissionName);
  add("State", details?.statename);
  add("Case stage", txt(status?.caseStage) ?? txt(details?.caseStageNameEn) ?? s.stage);
  add("Case stage ID", txt(status?.caseStageId));
  add("Case type ID", txt(status?.caseTypeId));
  add("Filing date", dateOf(status?.caseFilingDate, details?.filingDate));
  add("Next hearing", dateOf(status?.dateOfNextearing, details?.dtofnexthearing));
  add("Admission status", details?.admissionStatusNameEn);
  add("Admission date", dateOf(details?.admissionDate));
  add("Case category", details?.caseCategoryNameEn);
  add("Purpose", status?.purpose);
  add("Filed by", details?.filedBy);
  add("Updated by", details?.updateBy);
  add("User name", status?.userName);
  add("Remarks", details?.remarks);
  add("Details last updated", dateOf(details?.updatedAt));
  add("Complainant", txt(status?.complainant) ?? txt(details?.complainantName) ?? s.complainant);
  add("Complainant advocate", joinList(status?.complainantAdvocate) ?? details?.complainantAdvocateName);
  add("Respondent", txt(status?.respondent) ?? txt(details?.respondentName) ?? s.respondent);
  add("Respondent advocate", joinList(status?.respondentAdvocate) ?? details?.respondentAdvocateName);
  add("Claim amount", amt(details?.claimAmount));
  add("Compensation amount", amt(details?.compensationAmount));
  add("Paid amount", amt(details?.paidAmount));
  add("Date of cause", dateOf(status?.dateOfCause, details?.dateOfCause));
  add("Date of interim", dateOf(status?.dateOfInterim));
  add("Date of order receipt", dateOf(status?.dateOfOrderReceipt, details?.dateOfOrderReceipt));
  add("Impunged order date", dateOf(status?.impungedOrderDate, details?.impungedOrderdate));
  add("Master case", details?.masterCase);
  add("Slave case", details?.slaveCase);
  add("Previous case no.", details?.previousCaseNumber);
  add("First original case no.", details?.firstOriginalCaseNumber);
  add("Application case no.", details?.applicationCaseNumber);
  add("Previous state commission", details?.previousStateCommissionName);
  add("Previous district commission", details?.previousDistrictCommissionName);
  add("Bunch case details", txt(status?.bunchCaseDetails));
  add("Daily order availability", txt(status?.dailyOrderAvailabilityStatus));
  add("Applications filed", len(status?.applicationsFiled));
  add("IA applications attached", txt(status?.attachedIAApplicationsWithReason));
  add("Lower court attachments", len(status?.attachedLowerCourt));
  add("Source application type ID", txt(details?.sourceApplicationTypeid));
  add("Case reason type ID", txt(details?.caseReasonTypeId));

  // The hearing timeline comes from the case-status API (the main feed for
  // this page); case history is merged onto it to enrich each hearing with
  // its judge(s). The two arrays are different sizes, and their date formats
  // disagree: history sends UTC ISO 8601 instants of "midnight IST"
  // ("2026-12-07T18:30:00.000Z" is 08 Dec 2026 in IST), while status sends
  // plain IST date strings ("2026-12-08"). toIstDateKey normalises both to
  // the same IST calendar date, which is the correlation key.
  const hearings = [...(status?.caseHearingDetails ?? [])].sort(
    (a, b) => a.hearingSequenceNumber - b.hearingSequenceNumber,
  );

  // History entries grouped by the IST date of the action, so a hearing can
  // find its action-log row(s) in one lookup. History rows with no hearing
  // (e.g. "Submitted") simply never get picked up.
  const historyByActionDate = new Map<string, HistoryEntry[]>();
  for (const h of rec.history?.data ?? []) {
    const key = toIstDateKey(h.dateOfAction);
    if (!key) continue;
    const list = historyByActionDate.get(key);
    if (list) list.push(h);
    else historyByActionDate.set(key, [h]);
  }

  /**
   * Correlate one hearing with its case-history entry:
   * dateOfHearing ↔ dateOfAction (required), and when several history rows
   * fall on that day, dateOfNextHearing ↔ dateOfNextHearing decides.
   */
  const historyForHearing = (h: HearingEntry): HistoryEntry | null => {
    const candidates = historyByActionDate.get(toIstDateKey(h.dateOfHearing) ?? "") ?? [];
    if (candidates.length === 0) return null;
    const nextKey = toIstDateKey(h.dateOfNextHearing);
    return (
      candidates.find((c) => toIstDateKey(c.dateOfNextHearing) === nextKey) ??
      candidates[0]
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <BackButton />
      </div>

      {/* header */}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">{rec.caseNumber}</h1>
        {s.stage && (
          <span className="rounded-full bg-indigo-100 dark:bg-indigo-500/20 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
            {s.stage}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={() => void refresh(true)}
            disabled={syncing}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {syncing && (
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
            )}
            {syncing ? "Syncing…" : "Sync"}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="rounded-lg border border-red-300 dark:border-red-500/40 px-3 py-1.5 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
          >
            Delete
          </button>
        </div>
      </div>

      <p className="text-xs text-slate-400 dark:text-slate-500">
        Last updated {new Date(rec.updatedAt).toLocaleString()}
        {rec.status ? ` · case data fetched ${new Date(rec.status.fetchedAt).toLocaleString()}` : ""}
      </p>

      {syncError && (
        <div className="rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          {syncError}
        </div>
      )}
      {rec.importError && !syncError && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          Last import/fetch failed: {rec.importError.message}
        </div>
      )}

      {!rec.status && !syncing && (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          No case data on this device — the automatic fetch did not succeed. Press{" "}
          <strong>Sync</strong> to try again.
        </div>
      )}

      {/* details */}
      {rows.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">Case details</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {rows.map(([label, value]) => (
              <div key={label} className="flex gap-2 text-sm">
                <dt className="w-32 shrink-0 text-slate-500 dark:text-slate-400 sm:w-40">{label}</dt>
                <dd className="min-w-0 break-words font-medium text-slate-800 dark:text-slate-200">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* hearing timeline */}
      {hearings.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
            Hearing history ({hearings.length})
          </h2>
          <ol className="relative space-y-4 border-l border-slate-200 dark:border-slate-800 pl-4">
            {hearings.map((h) => {
              const key = toIstDateKey(h.dateOfHearing);
              const match = historyForHearing(h);
              return (
                <li key={h.hearingSequenceNumber} className="relative">
                  <span
                    className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-indigo-400 ring-4 ring-white dark:ring-slate-900"
                    aria-hidden="true"
                  />
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    {key ? formatDisplay(key) : h.dateOfHearing || "—"}
                    {h.caseStage && (
                      <span className="ml-2 rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-normal text-slate-600 dark:text-slate-400">
                        {h.caseStage}
                      </span>
                    )}
                  </div>
                  <dl className="mt-1.5 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
                    {(
                      [
                        ["Sequence", txt(h.hearingSequenceNumber)],
                        ["Stage", txt(h.caseStage)],
                        ["Judge", txt(match?.judgesName)],
                        ["Date of hearing", dateOf(h.dateOfHearing)],
                        ["Next hearing", dateOf(h.dateOfNextHearing)],
                        [
                          "Daily order",
                          typeof h.dailyOrderStatus === "boolean"
                            ? h.dailyOrderStatus
                              ? "Yes"
                              : "No"
                            : null,
                        ],
                        ["Court room hearing ID", txt(h.courtRoomHearingId)],
                        ["Order type ID", txt(h.orderTypeId)],
                        ["Bunch case details", txt(h.bunchCaseDetails)],
                        ["Daily order availability", txt(h.dailyOrderAvailabilityStatus)],
                      ] as [string, string | null][]
                    ).map(([label, value]) => (
                      <div key={label} className="flex gap-1.5">
                        <dt className="shrink-0 text-slate-400 dark:text-slate-500">{label}:</dt>
                        <dd className="min-w-0 break-words font-medium text-slate-700 dark:text-slate-300">
                          {value ?? "-"}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {txt(h.proceedingText) ? (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
                        Order / proceedings
                      </summary>
                      <div
                        className="order-text mt-1 rounded-lg bg-slate-50 dark:bg-slate-800 p-2 text-xs text-slate-700 dark:text-slate-300"
                        dangerouslySetInnerHTML={{ __html: sanitizeHtml(h.proceedingText as string) }}
                      />
                    </details>
                  ) : (
                    <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Order / proceedings: -</p>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* raw backend responses — all three kept verbatim for inspection */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
        <h2 className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">Raw backend data</h2>
        <div className="space-y-2">
          <JsonBlock
            label="Case details (/api/case/details)"
            fetchedAt={rec.details?.fetchedAt}
            data={rec.details?.data}
          />
          <JsonBlock
            label="Case status (/api/case/status)"
            fetchedAt={rec.status?.fetchedAt}
            data={rec.status?.data}
          />
          <JsonBlock
            label="Case history (/api/case/history)"
            fetchedAt={rec.history?.fetchedAt}
            data={rec.history?.data}
          />
        </div>
      </section>

      <ConfirmModal
        open={confirmDelete}
        title={`Delete ${rec.caseNumber}?`}
        body="This removes the case from your list and from your synced Drive data. You can re-import it later."
        confirmLabel="Delete case"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          store.softDelete(rec.caseNumber);
          setConfirmDelete(false);
          navigate("/", { replace: true });
        }}
      />
    </div>
  );
}

