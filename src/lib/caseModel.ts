/**
 * Case model helpers: bucketing for the dashboard tabs, summaries for cards,
 * and date-grouping for the list view.
 */
import { toIstDateKey, toDateKey, todayKey } from "./dates";
import type { CaseBucket, CaseRecord, CaseSummary, HearingEntry } from "./types";

/**
 * A case is closed when its stage is disposed. The spec says the stage is
 * exactly "DISPOSED OFF"; upstream has also been observed using "DISPOSED",
 * so a case-insensitive prefix match covers both spellings.
 */
export function isDisposed(stage: string | null | undefined): boolean {
  return !!stage && /^DISPOSED/i.test(stage.trim());
}

/**
 * The most recent hearing from the case-status API: the entry with the
 * highest hearingSequenceNumber in caseHearingDetails. This is the source
 * of truth for bucketing — its caseStage decides "closed", and its
 * dateOfNextHearing decides upcoming vs overdue. Null when the status data
 * has no hearings (yet).
 */
export function latestHearing(rec: CaseRecord): HearingEntry | null {
  const hearings = rec.status?.data?.caseHearingDetails;
  if (!hearings || hearings.length === 0) return null;
  let latest = hearings[0];
  for (const h of hearings) {
    if (h.hearingSequenceNumber > latest.hearingSequenceNumber) latest = h;
  }
  return latest;
}

/** Derive the compact summary used by cards, calendar chips and grouping. */
export function summarize(rec: CaseRecord): CaseSummary {
  const status = rec.status?.data;
  return {
    caseNumber: rec.caseNumber,
    stage: status?.caseStage ?? rec.details?.data?.[0]?.caseStageNameEn ?? null,
    nextHearingKey:
      // Latest hearing's dateOfNextHearing (plain IST date) first; the
      // status-level and details fields are older fallbacks.
      toIstDateKey(latestHearing(rec)?.dateOfNextHearing) ??
      toDateKey(status?.dateOfNextearing) ??
      toDateKey(rec.details?.data?.[0]?.dtofnexthearing) ??
      null,
    filingDate: status?.caseFilingDate ?? null,
    commissionName:
      status?.filedInComissionName ?? rec.details?.data?.[0]?.commissionname ?? null,
    complainant: status?.complainant ?? rec.details?.data?.[0]?.complainantName ?? null,
    respondent: status?.respondent ?? rec.details?.data?.[0]?.respondentName ?? null,
    hasData: !!rec.status,
    importError: rec.importError?.message ?? null,
  };
}

/**
 * Dashboard bucket, driven by the latest hearing in the case-status array:
 *  - closed:  that hearing's caseStage is disposed ("DISPOSED OFF");
 *  - overdue: its dateOfNextHearing is before today — OR there is no next
 *    hearing date at all (null/empty): a case with nothing scheduled has no
 *    upcoming date to wait for and needs attention;
 *  - upcoming: the next hearing date is today or later.
 * When the status API has no hearings yet, the status-level caseStage and
 * dateOfNextearing act as fallbacks so pre-hearing records still bucket.
 */
export function bucketOf(rec: CaseRecord, today: string = todayKey()): CaseBucket {
  const latest = latestHearing(rec);
  const stage = latest?.caseStage ?? rec.status?.data?.caseStage;
  if (isDisposed(stage)) return "closed";
  const nextKey = summarize(rec).nextHearingKey;
  // Null/empty NextHearing → overdue (nothing scheduled = needs attention).
  if (!nextKey) return "overdue";
  return nextKey < today ? "overdue" : "upcoming";
}

export interface DateGroup {
  /** "YYYY-MM-DD" date key, or "__nodate" for cases without a next hearing. */
  key: string;
  records: CaseRecord[];
}

/**
 * Group records by next-hearing date, groups sorted ascending by date;
 * date-less cases go into a final "__nodate" group.
 */
export function groupByNextHearing(records: CaseRecord[]): DateGroup[] {
  const map = new Map<string, CaseRecord[]>();
  for (const rec of records) {
    const key = summarize(rec).nextHearingKey ?? "__nodate";
    const list = map.get(key);
    if (list) list.push(rec);
    else map.set(key, [rec]);
  }
  const dated = Array.from(map.entries())
    .filter(([k]) => k !== "__nodate")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const groups: DateGroup[] = dated.map(([key, recs]) => ({ key, records: recs }));
  const nodate = map.get("__nodate");
  if (nodate) groups.push({ key: "__nodate", records: nodate });
  return groups;
}

/** Format a DD-MM-YYYY (details report) or YYYY-MM-DD (status) date for display. */
export function displayDate(value: string | null | undefined): string {
  const key = toDateKey(value);
  if (!key) return "—";
  const [y, m, d] = key.split("-");
  return `${d}-${m}-${y}`;
}

/** Format INR amounts from the details report. */
export function formatAmount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `₹${value.toLocaleString("en-IN")}`;
}