/**
 * Local-date helpers. All "date keys" are local-time YYYY-MM-DD strings,
 * which sort lexicographically — that is what grouping and tab bucketing use.
 */

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Local date key (YYYY-MM-DD) for a Date. */
export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Today's local date key. */
export function todayKey(): string {
  return dateKey(new Date());
}

/**
 * Date key for an arbitrary upstream datetime string. Handles ISO 8601
 * ("2027-04-09T00:00:00.000Z"), plain dates ("2027-04-09") and DD-MM-YYYY
 * ("09-04-2027"). Returns null when unparseable.
 */
export function toDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;

  // DD-MM-YYYY
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
  if (dmy) {
    const d = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return isNaN(d.getTime()) ? null : dateKey(d);
  }

  const d = new Date(s);
  if (isNaN(d.getTime())) return null;

  // Upstream ISO datetimes are UTC instants of "midnight IST"-ish values; use
  // the UTC calendar date so a hearing on 2027-04-09T00:00:00Z is 09 Apr for
  // users in any timezone offset from UTC-12..UTC+12 that matters here.
  if (/Z|[+-]\d{2}:?\d{2}$/.test(s)) {
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  return dateKey(d);
}

/**
 * IST date key (YYYY-MM-DD) for an upstream date string.
 *
 * The case APIs disagree on date formats:
 *  - case-history sends full ISO 8601 UTC instants, e.g.
 *    "2026-12-07T18:30:00.000Z" — which is midnight IST on 08 Dec 2026.
 *  - case-status sends plain date-only strings in IST, e.g. "2026-12-08".
 *
 * Normalising both through this helper yields the same IST calendar date,
 * which is what the hearing/action-history merge correlates on. Plain
 * YYYY-MM-DD values are already IST and pass through untouched.
 */
export function toIstDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;

  // Plain YYYY-MM-DD — already an IST calendar date.
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (plain) return plain[0];

  // DD-MM-YYYY — treat as an IST calendar date.
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;

  const d = new Date(s);
  if (isNaN(d.getTime())) return null;

  // Shift the instant into IST (UTC+05:30), then read the UTC calendar
  // fields of the shifted date — that is the IST calendar date.
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}`;
}

/** Local midnight Date for a date key. */
export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(d: Date, days: number): Date {
  const n = new Date(d);
  n.setDate(n.getDate() + days);
  return n;
}

export function addMonths(d: Date, months: number): Date {
  const n = new Date(d);
  const day = n.getDate();
  n.setDate(1);
  n.setMonth(n.getMonth() + months);
  // Clamp (e.g. Jan 31 + 1 month → Feb 28/29, not Mar 3).
  const maxDay = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate();
  n.setDate(Math.min(day, maxDay));
  return n;
}

/** Sunday-based start of the week containing d. */
export function startOfWeek(d: Date): Date {
  return addDays(d, -d.getDay());
}

/** 42-cell (6 weeks) Sunday-start grid covering the month of d. */
export function monthGrid(d: Date): Date[] {
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const start = startOfWeek(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function weekDays(d: Date): Date[] {
  const start = startOfWeek(d);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function isToday(d: Date): boolean {
  return isSameDay(d, new Date());
}

/** "Fri, 09 Apr 2027" */
export function formatDisplay(key: string): string {
  const d = fromDateKey(key);
  return `${WEEKDAYS_SHORT[d.getDay()]}, ${pad2(d.getDate())} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

/** "Apr 2027" for a month cursor. */
export function formatMonth(d: Date): string {
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

export function weekdayShort(d: Date): string {
  return WEEKDAYS_SHORT[d.getDay()];
}

/** "09 Apr" (day + month only) for calendar chips/headers. */
export function formatDayMonth(d: Date): string {
  return `${pad2(d.getDate())} ${MONTHS_SHORT[d.getMonth()]}`;
}

/** ISO week-ish label for a week cursor: "05 Apr – 11 Apr 2027". */
export function formatWeekRange(days: Date[]): string {
  const a = days[0];
  const b = days[6];
  const sameMonth = a.getMonth() === b.getMonth();
  const left = `${pad2(a.getDate())} ${MONTHS_SHORT[a.getMonth()]}`;
  const right = sameMonth
    ? `${pad2(b.getDate())}`
    : `${pad2(b.getDate())} ${MONTHS_SHORT[b.getMonth()]}`;
  return `${left} – ${right} ${b.getFullYear()}`;
}