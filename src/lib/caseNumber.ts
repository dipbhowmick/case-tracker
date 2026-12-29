/**
 * Case-number format, parsing and normalization.
 *
 * Validated against every `casePrefixText` in the captured commission data
 * (SC/27/, SC/CB1..CB6/27/, DC/466..500/, DC/665/, DC/AB1/482..497/) plus the
 * real case
 * DC/AB1/303/CC/441/2023 and the NCDRC form NC/<TYPE>/<num>/<year>.
 *
 * Structure:
 *   NC / <TYPE> / <number> / <year>                     (NCDRC, national)
 *   SC / [<CBn>/] <stateId> / <TYPE> / <number> / <year> (state + circuit benches)
 *   DC / [<ABn>/] <districtNo> / <TYPE> / <number> / <year> (district + AB benches)
 * where <TYPE> is a 2–5 letter case-type code (CC, RC, FA, …).
 */
export const CASE_NUMBER_REGEX =
  /^(?:NC\/[A-Z]{2,5}\/\d+\/\d{4}|SC\/(?:CB\d{1,2}\/)?\d{1,4}\/[A-Z]{2,5}\/\d+\/\d{4}|DC\/(?:AB\d{1,2}\/)?\d{1,4}\/[A-Z]{2,5}\/\d+\/\d{4})$/;

/** Normalize a raw entry: trim + uppercase (backend cache keys do the same). */
export function normalizeCaseNumber(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Split multiline input into case-number tokens on spaces, commas, newlines. */
export function splitCaseNumbers(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/** Validate an already-normalized case number. */
export function isValidCaseNumber(normalized: string): boolean {
  return CASE_NUMBER_REGEX.test(normalized);
}

/** IndexedDB / localStorage key for a case within a profile. */
export function recordKey(profile: string, caseNumber: string): string {
  return `${profile}|${caseNumber}`;
}

/**
 * Drive-file-safe name for a case record. "/" is the only character that
 * cannot appear in a case number besides letters/digits, so replacing it with
 * "_" is collision-free.
 */
export function driveCaseFileName(caseNumber: string): string {
  return `casetracker-case-${caseNumber.replace(/\//g, "_")}.json`;
}