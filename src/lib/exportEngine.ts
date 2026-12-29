/**
 * Export report engine: builds exportable rows from tracked cases, applies
 * query-builder filters (dynamic conditions with AND/OR logic), presets,
 * sorting and column selection.
 *
 * Two row shapes:
 *   - DETAIL rows: one per tracked case — every field of the status and
 *     details payloads (missing/null values stay null and render as "-").
 *   - HEARING rows: one per hearing entry (status.caseHearingDetails),
 *     joined with ALL of the related case-detail fields.
 *
 * Row values are MACHINE values, not display strings:
 *   - dates are ISO date keys (YYYY-MM-DD) so filtering/sorting is exact;
 *     `formatCell` turns them into DD-MM-YYYY for preview and files;
 *   - amounts stay numeric (Excel keeps them as numbers);
 *   - null / "" means "no value" and every renderer shows "-".
 */
import { dateKey, toDateKey } from "./dates";
import { displayDate } from "./caseModel";
import type { CaseRecord } from "./types";

/* --------------------------------- types --------------------------------- */

export type ExportRowValue = string | number | boolean | null;
export type ExportRow = Record<string, ExportRowValue>;

export type ColumnType = "text" | "number" | "date" | "bool";

export interface ColumnDef {
  id: string;
  label: string;
  type: ColumnType;
  /** Picker grouping, e.g. "Case", "Parties", "Amounts", "Dates". */
  group: string;
}

export type ExportTab = "details" | "hearings";

export type ExportFormat = "pdf" | "word" | "excel";

/* --------------------------- dynamic query builder ------------------------ */

export type FilterOp =
  | "contains"
  | "notContains"
  | "equals"
  | "notEquals"
  | "startsWith"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "on"
  | "before"
  | "after"
  | "between"
  | "is"
  | "isNot"
  | "isEmpty"
  | "isNotEmpty";

export interface FilterCondition {
  id: string;
  /** Column id this condition applies to. */
  columnId: string;
  op: FilterOp;
  value: string;
  /** Second bound for "between". */
  value2: string;
}

/** A nested group of conditions with its own AND/OR combinator. */
export interface FilterGroup {
  id: string;
  combinator: "and" | "or";
  rules: FilterNode[];
}

/** Anything that can sit in the filter tree: a plain condition or a group. */
export type FilterNode = FilterCondition | FilterGroup;

export function isGroup(node: FilterNode): node is FilterGroup {
  return Array.isArray((node as FilterGroup).rules);
}

export interface ExportFilterState {
  logic: "and" | "or";
  conditions: FilterNode[];
}

export interface ExportSettings {
  tab: ExportTab;
  title: string;
  format: ExportFormat;
  filters: ExportFilterState;
  orderBy: string;
  orderDir: "asc" | "desc";
  /** Selected column ids, in display order, per tab. */
  columns: Record<ExportTab, string[]>;
}

export const OP_LABELS: Record<FilterOp, string> = {
  contains: "contains",
  notContains: "does not contain",
  equals: "equals",
  notEquals: "does not equal",
  startsWith: "starts with",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  on: "is on",
  before: "is before",
  after: "is after",
  between: "is between",
  is: "is",
  isNot: "is not",
  isEmpty: "is empty",
  isNotEmpty: "is not empty",
};

/** Operators offered per column type (drives the dynamic value editor). */
export const OPS_FOR_TYPE: Record<ColumnType, FilterOp[]> = {
  text: ["contains", "notContains", "equals", "notEquals", "startsWith", "isEmpty", "isNotEmpty"],
  number: ["equals", "notEquals", "gt", "gte", "lt", "lte", "isEmpty", "isNotEmpty"],
  date: ["on", "before", "after", "between", "isEmpty", "isNotEmpty"],
  bool: ["is", "isNot"],
};

/** Ops that need no value input at all. */
export function opNeedsValue(op: FilterOp): boolean {
  return op !== "isEmpty" && op !== "isNotEmpty";
}

let condSeq = 0;
function condId(): string {
  return `c${Date.now().toString(36)}-${(condSeq++).toString(36)}`;
}

export function newCondition(columnId: string, op: FilterOp = "contains"): FilterCondition {
  return { id: condId(), columnId, op, value: "", value2: "" };
}

let groupSeq = 0;
export function newGroup(combinator: "and" | "or" = "and"): FilterGroup {
  return { id: `g${Date.now().toString(36)}-${(groupSeq++).toString(36)}`, combinator, rules: [] };
}

/* -------------------------------- columns -------------------------------- */

/**
 * Every exportable case field, assembled from the status payload, the details
 * payload and derived hearing facts. Fields absent upstream simply stay null
 * and render as "-" in previews and exported files.
 */
export const DETAIL_COLUMNS: ColumnDef[] = [
  // Case
  { id: "caseNumber", label: "Case Number", type: "text", group: "Case" },
  { id: "fillingReferenceNumber", label: "Filing Reference No.", type: "number", group: "Case" },
  { id: "commission", label: "Commission", type: "text", group: "Case" },
  { id: "state", label: "State", type: "text", group: "Case" },
  { id: "stage", label: "Stage", type: "text", group: "Case" },
  { id: "caseStageId", label: "Stage ID", type: "number", group: "Case" },
  { id: "caseTypeId", label: "Case Type ID", type: "number", group: "Case" },
  { id: "caseCategory", label: "Case Category", type: "text", group: "Case" },
  { id: "purpose", label: "Purpose", type: "text", group: "Case" },
  { id: "filedBy", label: "Filed By", type: "text", group: "Case" },
  { id: "updateBy", label: "Updated By", type: "text", group: "Case" },
  { id: "userName", label: "User Name", type: "text", group: "Case" },
  { id: "remarks", label: "Remarks", type: "text", group: "Case" },
  { id: "hearingsCount", label: "Hearings Held", type: "number", group: "Case" },
  { id: "dataFetchedAt", label: "Case Data Fetched", type: "date", group: "Case" },
  // Parties
  { id: "complainant", label: "Complainant", type: "text", group: "Parties" },
  { id: "complainantAdvocates", label: "Complainant Advocates", type: "text", group: "Parties" },
  { id: "respondent", label: "Respondent", type: "text", group: "Parties" },
  { id: "respondentAdvocates", label: "Respondent Advocates", type: "text", group: "Parties" },
  // Amounts
  { id: "claimAmount", label: "Claim Amount (₹)", type: "number", group: "Amounts" },
  { id: "compensationAmount", label: "Compensation (₹)", type: "number", group: "Amounts" },
  { id: "paidAmount", label: "Paid Amount (₹)", type: "number", group: "Amounts" },
  // Dates
  { id: "filingDate", label: "Filing Date", type: "date", group: "Dates" },
  { id: "nextHearing", label: "Next Hearing", type: "date", group: "Dates" },
  { id: "firstHearingDate", label: "First Hearing Date", type: "date", group: "Dates" },
  { id: "lastHearingDate", label: "Last Hearing Date", type: "date", group: "Dates" },
  { id: "admissionDate", label: "Admission Date", type: "date", group: "Dates" },
  { id: "dateOfCause", label: "Date Of Cause", type: "date", group: "Dates" },
  { id: "dateOfInterim", label: "Date Of Interim", type: "date", group: "Dates" },
  { id: "dateOfOrderReceipt", label: "Date Of Order Receipt", type: "date", group: "Dates" },
  { id: "impungedOrderDate", label: "Impunged Order Date", type: "date", group: "Dates" },
  { id: "detailsUpdatedAt", label: "Details Updated On", type: "date", group: "Dates" },
  // Related cases
  { id: "masterCase", label: "Master Case", type: "text", group: "Related Cases" },
  { id: "slaveCase", label: "Slave Case", type: "text", group: "Related Cases" },
  { id: "previousCaseNumber", label: "Previous Case Number", type: "text", group: "Related Cases" },
  { id: "firstOriginalCaseNumber", label: "First Original Case No.", type: "text", group: "Related Cases" },
  { id: "applicationCaseNumber", label: "Application Case No.", type: "text", group: "Related Cases" },
  { id: "previousStateCommissionName", label: "Previous State Commission", type: "text", group: "Related Cases" },
  { id: "previousDistrictCommissionName", label: "Previous District Commission", type: "text", group: "Related Cases" },
  // Other
  { id: "admissionStatus", label: "Admission Status", type: "text", group: "Other" },
  { id: "bunchCaseDetails", label: "Bunch Case (Case)", type: "number", group: "Other" },
  { id: "dailyOrderAvailability", label: "Daily Order Availability (Case)", type: "number", group: "Other" },
  { id: "applicationsFiledCount", label: "Applications Filed", type: "number", group: "Other" },
  { id: "attachedLowerCourtCount", label: "Attached Lower Court", type: "number", group: "Other" },
  { id: "iaApplicationsAttached", label: "IA Applications Attached", type: "text", group: "Other" },
  { id: "sourceApplicationTypeid", label: "Source Application Type ID", type: "number", group: "Other" },
  { id: "caseReasonTypeId", label: "Case Reason Type ID", type: "number", group: "Other" },
];

/** Hearing-entry-specific columns; the hearings tab also offers every detail column. */
const HEARING_SPECIFIC_COLUMNS: ColumnDef[] = [
  { id: "hearingSeq", label: "Hearing #", type: "number", group: "Hearing" },
  { id: "dateOfHearing", label: "Hearing Date", type: "date", group: "Hearing" },
  { id: "nextHearingDate", label: "Next Hearing Date", type: "date", group: "Hearing" },
  { id: "hearingStage", label: "Stage At Hearing", type: "text", group: "Hearing" },
  { id: "proceeding", label: "Proceeding", type: "text", group: "Hearing" },
  { id: "dailyOrder", label: "Daily Order", type: "bool", group: "Hearing" },
  { id: "courtRoomHearingId", label: "Court Room Hearing ID", type: "text", group: "Hearing" },
  { id: "orderTypeId", label: "Order Type ID", type: "number", group: "Hearing" },
  { id: "bunchCaseDetailsHearing", label: "Bunch Case (Hearing)", type: "number", group: "Hearing" },
  { id: "dailyOrderAvailabilityHearing", label: "Daily Order Availability (Hearing)", type: "number", group: "Hearing" },
];

export const HEARING_COLUMNS: ColumnDef[] = [...HEARING_SPECIFIC_COLUMNS, ...DETAIL_COLUMNS];

export function columnsFor(tab: ExportTab): ColumnDef[] {
  return tab === "details" ? DETAIL_COLUMNS : HEARING_COLUMNS;
}

/** Lookup map of a tab's columns by id (used by the filter engine). */
export function columnsById(tab: ExportTab): Map<string, ColumnDef> {
  return new Map(columnsFor(tab).map((c) => [c.id, c]));
}

/* ------------------------------ row builders ----------------------------- */

/** Strip HTML tags / entities from proceeding text for export. */
function plainText(html: string | null | undefined, max = 300): string {
  if (!html) return "";
  const t = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#\d+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function text(v: unknown): string | null {
  if (v == null) return null;
  const t = String(v).trim();
  return t ? t : null;
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function dkey(v: string | null | undefined): string | null {
  return toDateKey(v ?? null);
}

function joinList(v: string[] | string | null | undefined): string | null {
  if (!v) return null;
  const list = Array.isArray(v) ? v : [v];
  const joined = list.map((s) => String(s).trim()).filter(Boolean).join(", ");
  return joined || null;
}

/**
 * All case-level fields for one tracked case (the DETAIL row). Hearing rows
 * spread this and override the hearing-specific ids.
 */
function detailFields(rec: CaseRecord): ExportRow {
  const status = rec.status?.data;
  const det = rec.details?.data?.[0];
  const hearingDates = (status?.caseHearingDetails ?? [])
    .map((h) => toDateKey(h.dateOfHearing))
    .filter((k): k is string => !!k)
    .sort();
  const ia = status?.attachedIAApplicationsWithReason;
  return {
    caseNumber: rec.caseNumber,
    fillingReferenceNumber: num(status?.fillingReferenceNumber ?? det?.filingReferenceNumber),
    commission: text(status?.filedInComissionName ?? det?.commissionname),
    state: text(det?.statename),
    stage: text(status?.caseStage ?? det?.caseStageNameEn),
    caseStageId: num(status?.caseStageId),
    caseTypeId: num(status?.caseTypeId),
    caseCategory: text(det?.caseCategoryNameEn),
    purpose: text(status?.purpose),
    filedBy: text(det?.filedBy),
    updateBy: text(det?.updateBy),
    userName: text(status?.userName),
    remarks: text(det?.remarks),
    hearingsCount: (status?.caseHearingDetails ?? []).length,
    dataFetchedAt: rec.status ? toDateKey(rec.status.fetchedAt) : null,
    complainant: text(status?.complainant ?? det?.complainantName),
    complainantAdvocates: joinList(status?.complainantAdvocate ?? det?.complainantAdvocateName),
    respondent: text(status?.respondent ?? det?.respondentName),
    respondentAdvocates: joinList(status?.respondentAdvocate ?? det?.respondentAdvocateName),
    claimAmount: num(det?.claimAmount),
    compensationAmount: num(det?.compensationAmount),
    paidAmount: num(det?.paidAmount),
    filingDate: dkey(status?.caseFilingDate ?? det?.filingDate),
    nextHearing: dkey(status?.dateOfNextearing ?? det?.dtofnexthearing),
    firstHearingDate: hearingDates[0] ?? null,
    lastHearingDate: hearingDates[hearingDates.length - 1] ?? null,
    admissionDate: dkey(det?.admissionDate),
    dateOfCause: dkey(status?.dateOfCause ?? det?.dateOfCause),
    dateOfInterim: dkey(status?.dateOfInterim),
    dateOfOrderReceipt: dkey(status?.dateOfOrderReceipt ?? det?.dateOfOrderReceipt),
    impungedOrderDate: dkey(status?.impungedOrderDate ?? det?.impungedOrderdate),
    detailsUpdatedAt: dkey(det?.updatedAt),
    masterCase: text(det?.masterCase),
    slaveCase: text(det?.slaveCase),
    previousCaseNumber: text(det?.previousCaseNumber),
    firstOriginalCaseNumber: text(det?.firstOriginalCaseNumber),
    applicationCaseNumber: text(det?.applicationCaseNumber),
    previousStateCommissionName: text(det?.previousStateCommissionName),
    previousDistrictCommissionName: text(det?.previousDistrictCommissionName),
    admissionStatus: text(det?.admissionStatusNameEn),
    bunchCaseDetails: num(status?.bunchCaseDetails),
    dailyOrderAvailability: num(status?.dailyOrderAvailabilityStatus),
    applicationsFiledCount: Array.isArray(status?.applicationsFiled) ? status.applicationsFiled.length : null,
    attachedLowerCourtCount: Array.isArray(status?.attachedLowerCourt) ? status.attachedLowerCourt.length : null,
    iaApplicationsAttached:
      ia == null ? null : Array.isArray(ia) ? ia.length : text(ia),
    sourceApplicationTypeid: num(det?.sourceApplicationTypeid),
    caseReasonTypeId: num(det?.caseReasonTypeId),
  };
}

/** One row per tracked case. */
export function buildDetailRows(records: CaseRecord[]): ExportRow[] {
  return records.map(detailFields);
}

/** One row per hearing entry, joined with ALL of the case's fields. */
export function buildHearingRows(records: CaseRecord[]): ExportRow[] {
  const rows: ExportRow[] = [];
  for (const rec of records) {
    const base = detailFields(rec);
    for (const h of rec.status?.data?.caseHearingDetails ?? []) {
      rows.push({
        ...base,
        hearingSeq: num(h.hearingSequenceNumber),
        dateOfHearing: dkey(h.dateOfHearing),
        nextHearingDate: dkey(h.dateOfNextHearing),
        hearingStage: text(h.caseStage),
        proceeding: text(plainText(h.proceedingText)),
        dailyOrder: h.dailyOrderStatus ? "Yes" : "No",
        courtRoomHearingId: text(h.courtRoomHearingId),
        orderTypeId: num(h.orderTypeId),
        bunchCaseDetailsHearing: num(h.bunchCaseDetails),
        dailyOrderAvailabilityHearing: num(h.dailyOrderAvailabilityStatus),
      });
    }
  }
  return rows;
}

export function buildRows(tab: ExportTab, records: CaseRecord[]): ExportRow[] {
  return tab === "details" ? buildDetailRows(records) : buildHearingRows(records);
}

/* ------------------------------ cell formatting --------------------------- */

/** Placeholder shown wherever a value is null, empty or unparseable. */
export const EMPTY_CELL = "-";

/** Display-ready cell value: dates → DD-MM-YYYY, blanks → "-". */
export function formatCell(col: ColumnDef, value: ExportRowValue): string {
  if (value == null) return EMPTY_CELL;
  if (col.type === "bool") return value ? "Yes" : "No";
  const s = String(value).trim();
  if (!s) return EMPTY_CELL;
  if (col.type === "date") {
    const k = toDateKey(s);
    return k ? displayDate(k) : s;
  }
  return s;
}

/* -------------------------------- presets -------------------------------- */

/** Inclusive [from, to] date keys for the calendar month `offset` months away. */
export function monthRange(offset: number): { from: string; to: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { from: dateKey(first), to: dateKey(last) };
}

export interface Preset {
  id: string;
  label: string;
  /** Conditions the preset installs (replacing the current ones), per tab. */
  build: (tab: ExportTab) => FilterCondition[];
}

function mkCond(columnId: string, op: FilterOp, value = "", value2 = ""): FilterCondition {
  return { id: condId(), columnId, op, value, value2 };
}

export const PRESETS: Preset[] = [
  {
    id: "hearings-this-month",
    label: "Hearings: This Month",
    build: (tab) => {
      const { from, to } = monthRange(0);
      return tab === "hearings"
        ? [mkCond("dateOfHearing", "between", from, to)]
        : // a case "had hearings this month" when its hearing span overlaps it
          [mkCond("lastHearingDate", "gte", from), mkCond("firstHearingDate", "lte", to)];
    },
  },
  {
    id: "hearings-last-month",
    label: "Hearings: Last Month",
    build: (tab) => {
      const { from, to } = monthRange(-1);
      return tab === "hearings"
        ? [mkCond("dateOfHearing", "between", from, to)]
        : [mkCond("lastHearingDate", "gte", from), mkCond("firstHearingDate", "lte", to)];
    },
  },
  {
    id: "next-hearing-this-month",
    label: "Next Hearing: This Month",
    build: (tab) => {
      const { from, to } = monthRange(0);
      return [mkCond(tab === "hearings" ? "nextHearingDate" : "nextHearing", "between", from, to)];
    },
  },
  {
    id: "next-hearing-next-month",
    label: "Next Hearing: Next Month",
    build: (tab) => {
      const { from, to } = monthRange(1);
      return [mkCond(tab === "hearings" ? "nextHearingDate" : "nextHearing", "between", from, to)];
    },
  },
];

/* ---------------------------- filter & sort ------------------------------ */

function isBlank(v: ExportRowValue): boolean {
  return v == null || String(v).trim() === "";
}

function sv(v: ExportRowValue): string {
  return v == null ? "" : String(v).trim();
}

/**
 * Evaluate one condition against one row. Conditions whose (required) value
 * is still blank are treated as "pass" so half-typed filters don't wipe out
 * the preview while editing.
 */
export function matchCondition(
  row: ExportRow,
  cond: FilterCondition,
  col: ColumnDef | undefined,
): boolean {
  if (!col) return false; // column belongs to the other tab → never matches
  const v = row[col.id];
  const op = cond.op;

  if (op === "isEmpty") return isBlank(v);
  if (op === "isNotEmpty") return !isBlank(v);

  const val = cond.value.trim();
  const val2 = cond.value2.trim();
  if (op === "between" && !val && !val2) return true;
  if (op !== "between" && opNeedsValue(op) && !val) return true;

  switch (op) {
    case "contains":
      return !isBlank(v) && sv(v).toLowerCase().includes(val.toLowerCase());
    case "notContains":
      return isBlank(v) || !sv(v).toLowerCase().includes(val.toLowerCase());
    case "startsWith":
      return !isBlank(v) && sv(v).toLowerCase().startsWith(val.toLowerCase());
    case "equals": {
      if (typeof v === "number" && val && Number.isFinite(Number(val))) return v === Number(val);
      return sv(v).toLowerCase() === val.toLowerCase();
    }
    case "notEquals": {
      if (typeof v === "number" && val && Number.isFinite(Number(val))) return v !== Number(val);
      return sv(v).toLowerCase() !== val.toLowerCase();
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (isBlank(v) || !val || !Number.isFinite(Number(val))) return true;
      const a = Number(v);
      const b = Number(val);
      if (!Number.isFinite(a)) return true;
      return op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : a <= b;
    }
    case "on":
    case "before":
    case "after":
    case "between": {
      const k = isBlank(v) ? null : toDateKey(sv(v));
      if (op === "between") {
        if (!k) return false;
        if (val && k < val) return false;
        if (val2 && k > val2) return false;
        return true;
      }
      if (!k || !val) return true;
      if (op === "on") return k === val;
      return op === "before" ? k < val : k > val;
    }
    case "is":
    case "isNot": {
      const eq = sv(v).toLowerCase() === val.toLowerCase();
      return op === "is" ? eq : !eq;
    }
    default:
      return true;
  }
}

/** Evaluate one filter node (condition or nested group) against one row. */
export function matchNode(
  row: ExportRow,
  node: FilterNode,
  colsById: Map<string, ColumnDef>,
): boolean {
  if (!isGroup(node)) return matchCondition(row, node, colsById.get(node.columnId));
  if (node.rules.length === 0) return true; // empty group never filters anything out
  const results = node.rules.map((r) => matchNode(row, r, colsById));
  return node.combinator === "and" ? results.every(Boolean) : results.some(Boolean);
}

/** Apply the whole query-builder state (AND/OR over conditions and groups). */
export function filterRows(
  rows: ExportRow[],
  state: ExportFilterState,
  colsById: Map<string, ColumnDef>,
): ExportRow[] {
  if (state.conditions.length === 0) return rows;
  return rows.filter((row) => {
    const results = state.conditions.map((c) => matchNode(row, c, colsById));
    return state.logic === "and" ? results.every(Boolean) : results.some(Boolean);
  });
}

export function sortRows(rows: ExportRow[], orderBy: string, dir: "asc" | "desc"): ExportRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = a[orderBy];
    const bv = b[orderBy];
    if (av == null && bv == null) return 0;
    if (av == null) return 1; // nulls always last
    if (bv == null) return -1;
    if (typeof av === "number" && typeof bv === "number") return (av - bv) * sign;
    return String(av).localeCompare(String(bv), "en", { numeric: true }) * sign;
  });
}

/* --------------------------- settings persistence ------------------------ */

const SETTINGS_PREFIX = "casetracker:export-settings:";

export function emptyFilters(): ExportFilterState {
  return { logic: "and", conditions: [] };
}

/**
 * Curated first-run column picks — the fields a case report usually needs,
 * instead of every exportable column. Users can adjust via the Columns popup.
 */
const DEFAULT_DETAILS_COLUMNS = [
  "caseNumber",
  "commission",
  "state",
  "stage",
  "complainant",
  "respondent",
  "claimAmount",
  "filingDate",
  "nextHearing",
  "lastHearingDate",
];

const DEFAULT_HEARINGS_COLUMNS = [
  "caseNumber",
  "hearingSeq",
  "dateOfHearing",
  "hearingStage",
  "dailyOrder",
  "nextHearingDate",
  "proceeding",
];

/** The curated default column selection for a tab (the Columns popup's "Default" button). */
export function defaultColumnIds(tab: ExportTab): string[] {
  return tab === "hearings" ? [...DEFAULT_HEARINGS_COLUMNS] : [...DEFAULT_DETAILS_COLUMNS];
}

export function defaultSettings(): ExportSettings {
  return {
    tab: "details",
    title: `CaseTracker Report — ${new Date().toLocaleDateString("en-IN")}`,
    format: "pdf",
    filters: emptyFilters(),
    orderBy: "caseNumber",
    orderDir: "asc",
    columns: {
      details: DEFAULT_DETAILS_COLUMNS,
      hearings: DEFAULT_HEARINGS_COLUMNS,
    },
  };
}

export function loadSettings(profile: string): ExportSettings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_PREFIX + profile);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ExportSettings>;
    if (!parsed || typeof parsed !== "object") return null;
    const base = defaultSettings();
    return {
      tab: parsed.tab === "hearings" ? "hearings" : "details",
      title: typeof parsed.title === "string" && parsed.title ? parsed.title : base.title,
      format:
        parsed.format === "word" || parsed.format === "excel" || parsed.format === "pdf"
          ? parsed.format
          : "pdf",
      filters: sanitizeFilters(parsed.filters),
      orderBy: typeof parsed.orderBy === "string" ? parsed.orderBy : base.orderBy,
      orderDir: parsed.orderDir === "desc" ? "desc" : "asc",
      columns: {
        details: sanitizeColumns(parsed.columns?.details, DETAIL_COLUMNS),
        hearings: sanitizeColumns(parsed.columns?.hearings, HEARING_COLUMNS),
      },
    };
  } catch {
    return null;
  }
}

/**
 * Saved filter conditions are validated against the union of both tabs'
 * columns. Settings saved by an older build (the fixed caseNumber/stage/date
 * shape) are discarded and reset to "no conditions".
 */
function sanitizeNode(x: unknown, known: Map<string, ColumnDef>): FilterNode | null {
  if (!x || typeof x !== "object") return null;
  const n = x as Record<string, unknown>;
  const id = typeof n.id === "string" && n.id ? n.id : null;
  if (Array.isArray(n.rules)) {
    const rules: FilterNode[] = [];
    for (const r of n.rules) {
      const san = sanitizeNode(r, known);
      if (san) rules.push(san);
    }
    return {
      id: id ?? `g${Date.now().toString(36)}-${(groupSeq++).toString(36)}`,
      combinator: n.combinator === "or" ? "or" : "and",
      rules,
    };
  }
  if (typeof n.columnId !== "string" || !known.has(n.columnId)) return null;
  if (typeof n.op !== "string" || !(n.op in OP_LABELS)) return null;
  return {
    id: id ?? condId(),
    columnId: n.columnId,
    op: n.op as FilterOp,
    value: typeof n.value === "string" ? n.value : "",
    value2: typeof n.value2 === "string" ? n.value2 : "",
  };
}

function sanitizeFilters(saved: unknown): ExportFilterState {
  if (!saved || typeof saved !== "object") return emptyFilters();
  const p = saved as Record<string, unknown>;
  if (!Array.isArray(p.conditions)) return emptyFilters();
  const known = new Map<string, ColumnDef>();
  for (const c of [...DETAIL_COLUMNS, ...HEARING_COLUMNS]) known.set(c.id, c);
  const conditions: FilterNode[] = [];
  for (const x of p.conditions) {
    const san = sanitizeNode(x, known);
    if (san) conditions.push(san);
  }
  return { logic: p.logic === "or" ? "or" : "and", conditions };
}

function sanitizeColumns(saved: unknown, defs: ColumnDef[]): string[] {
  const valid = new Set(defs.map((c) => c.id));
  if (Array.isArray(saved)) {
    const ids = saved.filter((x): x is string => typeof x === "string" && valid.has(x));
    if (ids.length > 0) return ids;
  }
  return defs.map((c) => c.id);
}

export function saveSettings(profile: string, settings: ExportSettings): void {
  try {
    localStorage.setItem(SETTINGS_PREFIX + profile, JSON.stringify(settings));
  } catch {
    // storage blocked — settings just won't persist
  }
}

/* -------------------------------- helpers -------------------------------- */

/** Filesystem-safe file name from the report title. */
export function fileNameFor(title: string, format: ExportFormat): string {
  const slug =
    title
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "report";
  const ext = format === "excel" ? "xlsx" : format === "word" ? "doc" : "pdf";
  return `${slug}.${ext}`;
}