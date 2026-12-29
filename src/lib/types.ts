/**
 * Shared data types.
 *
 * Shapes mirror the real e-jagriti payloads documented in API.md. Field names
 * with upstream typos
 * (e.g. `dateOfNextearing`, `filedInComissionName`) are kept verbatim
 * because the backend passes upstream JSON through unchanged.
 */

/** One hearing entry from POST /api/case/status → data.caseHearingDetails[]. */
export interface HearingEntry {
  hearingSequenceNumber: number;
  caseStage: string;
  dateOfHearing: string; // YYYY-MM-DD
  dateOfNextHearing: string | null; // YYYY-MM-DD
  proceedingText: string | null; // HTML
  dailyOrderStatus: boolean;
  courtRoomHearingId?: string;
  orderTypeId?: number;
  bunchCaseDetails?: number;
  dailyOrderAvailabilityStatus?: number;
}

/** POST /api/case/status → data */
export interface CaseStatusData {
  caseNumber: string;
  fillingReferenceNumber?: number;
  filedInComissionName?: string | null;
  caseStage?: string | null;
  caseStageId?: number;
  caseTypeId?: number;
  caseFilingDate?: string | null; // YYYY-MM-DD
  dateOfNextearing?: string | null; // ISO 8601 datetime (upstream typo)
  complainant?: string | null;
  complainantAdvocate?: string[] | null;
  respondent?: string | null;
  respondentAdvocate?: string[] | null;
  caseHearingDetails?: HearingEntry[] | null;
  applicationsFiled?: unknown[] | null;
  attachedIAApplicationsWithReason?: unknown;
  attachedLowerCourt?: unknown[] | null;
  purpose?: string | null;
  userName?: string | null;
  bunchCaseDetails?: number;
  dailyOrderAvailabilityStatus?: unknown;
  dateOfCause?: string | null;
  dateOfInterim?: string | null;
  dateOfOrderReceipt?: string | null;
  impungedOrderDate?: string | null;
}

/** POST /api/case/history → data[] */
export interface HistoryEntry {
  slno: number;
  actionTaken: string;
  courtRoomName: string | null;
  dateOfAction: string | null; // ISO 8601
  dateOfNextHearing: string | null; // ISO 8601
  filingReferenceNumber: number;
  hearingSequence: number;
  judgesName: string | null;
}

/** POST /api/case/details → data[] (one row per matched case) */
export interface CaseDetailsRow {
  filingReferenceNumber: number;
  statename?: string | null;
  commissionname?: string | null;
  masterCase?: string | null;
  slaveCase?: string | null;
  claimAmount?: number | null;
  paidAmount?: number | null;
  compensationAmount?: number | null;
  previousStateCommissionName?: string | null;
  previousDistrictCommissionName?: string | null;
  previousCaseNumber?: string | null;
  firstOriginalCaseNumber?: string | null;
  applicationCaseNumber?: string | null;
  admissionStatusNameEn?: string | null;
  admissionDate?: string | null; // DD-MM-YYYY
  caseStageNameEn?: string | null;
  filedBy?: string | null;
  filingDate?: string | null; // DD-MM-YYYY
  dtofnexthearing?: string | null; // DD-MM-YYYY
  updatedAt?: string | null; // DD-MM-YYYY
  dateOfCause?: string | null;
  dateOfOrderReceipt?: string | null;
  impungedOrderdate?: string | null;
  caseCategoryNameEn?: string | null;
  sourceApplicationTypeid?: number | null;
  caseReasonTypeId?: number | null;
  updateBy?: string | null;
  remarks?: string | null;
  complainantName?: string | null;
  respondentName?: string | null;
  respondentAdvocateName?: string | null;
  complainantAdvocateName?: string | null;
}

/** GET /api/commission/all → data[] */
export interface CommissionAllEntry {
  commissionId: number;
  commissionNameEn: string;
  stateId: number;
}

/** POST /api/commission/details → data[] */
export interface CommissionDetailEntry {
  commissionId: number;
  commissionNameEn: string;
  commissionTypeId: number; // 2 = state/circuit bench, 3 = district
  circuitAdditionBenchStatus: number; // 0 = state commission, 1 = circuit bench
  districtId: number;
  casePrefixText: string; // e.g. "SC/27/", "DC/466/", "DC/AB1/482/"
}

/** A fetched payload part stored inside a CaseRecord. */
export interface FetchedPart<T> {
  fetchedAt: string; // ISO timestamp
  data: T;
}

/**
 * The full tracked-case record. Stored in IndexedDB (key = `${profile}|${caseNumber}`)
 * and synced to the user's Google Drive appdata folder when signed in.
 *
 * `updatedAt` is bumped on every local mutation and is the merge clock for
 * two-way sync (newest updatedAt wins per case). `deletedAt` is a tombstone so
 * deletions propagate instead of being resurrected by another device.
 */
export interface CaseRecord {
  key: string; // `${profile}|${CASE_NUMBER}`
  profile: string; // "guest" | google email
  caseNumber: string; // normalized: trimmed + UPPERCASE
  addedAt: string; // ISO
  updatedAt: string; // ISO — merge clock
  deletedAt: string | null; // ISO tombstone, or null
  status: FetchedPart<CaseStatusData> | null;
  history: FetchedPart<HistoryEntry[]> | null;
  details: FetchedPart<CaseDetailsRow[]> | null;
  importError: { message: string; at: string } | null;
  /**
   * Set by the sync engine when the case was deleted on another device WHILE
   * it was edited on this device. While set, the record is quarantined: it is
   * never uploaded (so it can't resurrect the deletion) and the remote
   * tombstone is never applied (so the local edit isn't silently lost) until
   * the user resolves it in the conflict-review modal.
   */
  deletionConflict?: { deletedAt: string; detectedAt: string } | null;
  /**
   * Set when the user chose "keep" after a remote deletion. Tombstones with
   * deletedAt <= this timestamp are ignored; the next push re-lives the case
   * on every device.
   */
  keepAfterDeletion?: string | null;
}

/** Which dashboard bucket a record falls into. */
export type CaseBucket = "upcoming" | "overdue" | "closed";

/** Dashboard summary derived from a CaseRecord. */
export interface CaseSummary {
  caseNumber: string;
  stage: string | null;
  nextHearingKey: string | null; // local YYYY-MM-DD, or null when unknown
  filingDate: string | null;
  commissionName: string | null;
  complainant: string | null;
  respondent: string | null;
  hasData: boolean;
  importError: string | null;
}