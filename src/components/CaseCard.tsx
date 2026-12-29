import { summarize } from "../lib/caseModel";
import { formatDisplay } from "../lib/dates";
import type { CaseRecord } from "../lib/types";

interface CaseCardProps {
  rec: CaseRecord;
  onOpen: (caseNumber: string) => void;
}

/** Compact case card for list views — click opens the case details page. */
export default function CaseCard({ rec, onOpen }: CaseCardProps) {
  const s = summarize(rec);
  return (
    <button
      type="button"
      onClick={() => onOpen(rec.caseNumber)}
      className="block w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-left shadow-sm transition-colors hover:border-indigo-300 dark:hover:border-indigo-400/60 hover:bg-indigo-50/40 dark:hover:bg-indigo-500/10"
    >
      <div className="flex items-center gap-2">
        <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{rec.caseNumber}</span>
        {s.stage && (
          <span className="ml-auto shrink-0 rounded-full bg-indigo-100 dark:bg-indigo-500/20 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
            {s.stage}
          </span>
        )}
      </div>
      <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        {s.nextHearingKey ? (
          <>
            Next hearing: <span className="font-medium">{formatDisplay(s.nextHearingKey)}</span>
          </>
        ) : s.hasData ? (
          "Next hearing: —"
        ) : (
          <span className="text-slate-400 dark:text-slate-500">Data not fetched yet</span>
        )}
      </div>
      {(s.complainant || s.respondent) && (
        <div className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
          {s.complainant ?? "—"} → {s.respondent ?? "—"}
        </div>
      )}
      {s.importError && (
        <div className="mt-1 truncate text-xs text-red-600 dark:text-red-400" title={s.importError}>
          ⚠ {s.importError}
        </div>
      )}
    </button>
  );
}