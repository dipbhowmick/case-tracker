import { useMemo, useState } from "react";
import { summarize } from "../lib/caseModel";
import {
  addDays,
  addMonths,
  dateKey,
  formatDayMonth,
  formatDisplay,
  formatMonth,
  formatWeekRange,
  fromDateKey,
  isSameDay,
  isToday,
  monthGrid,
  todayKey,
  weekDays,
  weekdayShort,
} from "../lib/dates";
import type { CaseRecord, CaseSummary } from "../lib/types";

type Mode = "day" | "week" | "month";

interface CalendarViewProps {
  records: CaseRecord[];
  onOpen: (caseNumber: string) => void;
}

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MODES: Array<{ id: Mode; label: string }> = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
];

/**
 * Calendar view for upcoming hearings: Day/Week/Month toggle, prev/next
 * arrows stepping by the current unit, jump-to-date, and a Today button
 * shown only when Today is not already visible. Cells show ONLY the case
 * number, which opens the case details page.
 */
export default function CalendarView({ records, onOpen }: CalendarViewProps) {
  const [mode, setMode] = useState<Mode>("month");
  const [cursor, setCursor] = useState<Date>(() => new Date());
  const [jump, setJump] = useState("");

  const byDay = useMemo(() => {
    const map = new Map<string, CaseSummary[]>();
    for (const rec of records) {
      const s = summarize(rec);
      if (!s.nextHearingKey) continue; // date-less cases only appear in the list view
      const list = map.get(s.nextHearingKey);
      if (list) list.push(s);
      else map.set(s.nextHearingKey, [s]);
    }
    return map;
  }, [records]);

  const step = (dir: 1 | -1) => {
    setCursor((c) =>
      mode === "day" ? addDays(c, dir) : mode === "week" ? addDays(c, 7 * dir) : addMonths(c, dir),
    );
  };

  const todayVisible =
    mode === "day"
      ? isSameDay(cursor, new Date())
      : mode === "week"
        ? weekDays(cursor).some(isToday)
        : cursor.getFullYear() === new Date().getFullYear() &&
          cursor.getMonth() === new Date().getMonth();

  const label =
    mode === "day"
      ? formatDisplay(dateKey(cursor))
      : mode === "week"
        ? formatWeekRange(weekDays(cursor))
        : formatMonth(cursor);

  const chip = (s: CaseSummary) => (
    <button
      key={s.caseNumber}
      type="button"
      onClick={() => onOpen(s.caseNumber)}
      title={s.caseNumber}
      className="block w-full truncate rounded bg-indigo-100 dark:bg-indigo-500/20 px-1 py-0.5 text-left text-[10px] font-semibold text-indigo-800 dark:text-indigo-200 hover:bg-indigo-200 dark:hover:bg-indigo-500/30 sm:px-1.5"
    >
      {s.caseNumber}
    </button>
  );

  const onJump = () => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(jump)) {
      setCursor(fromDateKey(jump));
      setJump("");
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 shadow-sm sm:p-3">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label="Previous"
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            aria-label="Next"
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            ›
          </button>
        </div>
        <div className="min-w-0 flex-1 truncate text-center text-sm font-semibold text-slate-800 dark:text-slate-200">
          {label}
        </div>
        {!todayVisible && (
          <button
            type="button"
            onClick={() => setCursor(new Date())}
            className="rounded-lg border border-indigo-300 dark:border-indigo-500/40 px-2.5 py-1 text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
          >
            Today
          </button>
        )}
        <div className="flex items-center gap-1">
          <input
            type="date"
            value={jump}
            onChange={(e) => setJump(e.target.value)}
            className="w-36 rounded-lg border border-slate-300 dark:border-slate-700 px-1.5 py-1 text-sm sm:w-auto sm:px-2"
            aria-label="Jump to date"
          />
          <button
            type="button"
            onClick={onJump}
            disabled={!jump}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            Go
          </button>
        </div>
        <div className="flex gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5">
          {MODES.map(({ id, label: l }) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                mode === id ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm" : "text-slate-600 dark:text-slate-400"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {/* body */}
      {mode === "day" && (
        <div className="mt-3 space-y-1.5">
          {(byDay.get(dateKey(cursor)) ?? []).length === 0 && (
            <p className="py-8 text-center text-sm text-slate-400 dark:text-slate-500">No hearings on this day.</p>
          )}
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {(byDay.get(dateKey(cursor)) ?? []).map(chip)}
          </div>
        </div>
      )}

      {mode === "week" && (
        <div className="mt-3 grid grid-cols-7 gap-0.5 sm:gap-1">
          {weekDays(cursor).map((d) => {
            const key = dateKey(d);
            const list = byDay.get(key) ?? [];
            return (
              <div
                key={key}
                className={`min-h-24 rounded-lg border p-0.5 sm:min-h-28 sm:p-1 ${
                  isToday(d) ? "border-indigo-400 dark:border-indigo-500/60 bg-indigo-50/50 dark:bg-indigo-500/10" : "border-slate-200 dark:border-slate-800"
                }`}
              >
                <div className="mb-1 text-center text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  {weekdayShort(d)} {formatDayMonth(d)}
                </div>
                <div className="space-y-1">{list.map(chip)}</div>
              </div>
            );
          })}
        </div>
      )}

      {mode === "month" && (
        <div className="mt-3">
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAY_LABELS.map((w) => (
              <div key={w} className="pb-1 text-center text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                {w}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
            {monthGrid(cursor).map((d) => {
              const key = dateKey(d);
              const inMonth = d.getMonth() === cursor.getMonth();
              const list = byDay.get(key) ?? [];
              const shown = list.slice(0, 3);
              const extra = list.length - shown.length;
              return (
                <div
                  key={key}
                  className={`min-h-16 rounded-lg border p-0.5 sm:min-h-20 sm:p-1 ${
                    isToday(d)
                      ? "border-indigo-400 dark:border-indigo-500/60 bg-indigo-50/50 dark:bg-indigo-500/10"
                      : inMonth
                        ? "border-slate-200 dark:border-slate-800"
                        : "border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40"
                  }`}
                >
                  <div
                    className={`mb-0.5 text-right text-[10px] font-medium ${
                      inMonth ? "text-slate-500 dark:text-slate-400" : "text-slate-300 dark:text-slate-600"
                    }`}
                  >
                    {d.getDate()}
                  </div>
                  <div className="space-y-1">
                    {shown.map(chip)}
                    {extra > 0 && (
                      <div className="px-0.5 text-[9px] font-medium text-slate-400 dark:text-slate-500 sm:px-1">
                        +{extra} more
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <p className="mt-2 text-right text-[10px] text-slate-400 dark:text-slate-500">
        Today: {formatDisplay(todayKey())}
      </p>
    </div>
  );
}