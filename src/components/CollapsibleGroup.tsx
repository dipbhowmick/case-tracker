import type { ReactNode } from "react";

interface CollapsibleGroupProps {
  title: ReactNode;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/** Collapsible date group header for the dashboard list view. */
export default function CollapsibleGroup({
  title,
  count,
  open,
  onToggle,
  children,
}: CollapsibleGroupProps) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60"
      >
        <span
          className={`text-xs text-slate-400 dark:text-slate-500 transition-transform ${open ? "rotate-90" : ""}`}
          aria-hidden="true"
        >
          ▶
        </span>
        <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">{title}</span>
        <span className="ml-auto rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-400">
          {count}
        </span>
      </button>
      {open && <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 p-3">{children}</div>}
    </section>
  );
}