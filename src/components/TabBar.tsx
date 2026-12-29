import type { CaseBucket } from "../lib/types";

interface TabBarProps {
  tab: CaseBucket;
  counts: Record<CaseBucket, number>;
  onChange: (tab: CaseBucket) => void;
}

const TABS: Array<{ id: CaseBucket; label: string }> = [
  { id: "upcoming", label: "Upcoming" },
  { id: "overdue", label: "Overdue" },
  { id: "closed", label: "Closed" },
];

/** The three dashboard tabs with live counts. */
export default function TabBar({ tab, counts, onChange }: TabBarProps) {
  return (
    <div className="flex gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 p-1" role="tablist">
      {TABS.map(({ id, label }) => {
        const active = id === tab;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            className={`flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-sm font-medium transition-colors sm:gap-1.5 sm:px-3 ${
              active ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            }`}
          >
            {label}
            <span
              className={`rounded-full px-1.5 py-0.5 text-xs ${
                id === "overdue" && counts.overdue > 0
                  ? "bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300"
                  : active
                    ? "bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300"
                    : "bg-slate-300/70 dark:bg-slate-700 text-slate-600 dark:text-slate-400"
              }`}
            >
              {counts[id]}
            </span>
          </button>
        );
      })}
    </div>
  );
}