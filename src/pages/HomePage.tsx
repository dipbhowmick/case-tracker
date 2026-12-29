import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import CaseCard from "../components/CaseCard";
import CalendarView from "../components/CalendarView";
import CollapsibleGroup from "../components/CollapsibleGroup";
import TabBar from "../components/TabBar";
import { formatDisplay } from "../lib/dates";
import { bucketOf, groupByNextHearing } from "../lib/caseModel";
import * as store from "../lib/store";
import type { CaseBucket, CaseRecord } from "../lib/types";

/** Dashboard: Upcoming / Overdue / Closed tabs, list + calendar views. */
export default function HomePage() {
  const version = useSyncExternalStore(store.subscribeStore, store.getStoreVersion);
  const navigate = useNavigate();

  const [tab, setTab] = useState<CaseBucket>("upcoming");
  const [view, setView] = useState<"list" | "calendar">("list");
  const [query, setQuery] = useState("");

  const records = useMemo(() => store.listRecords(), [version]);

  const counts = useMemo(() => {
    const c: Record<CaseBucket, number> = { upcoming: 0, overdue: 0, closed: 0 };
    for (const rec of records) c[bucketOf(rec)] += 1;
    return c;
  }, [records]);

  // Search filters by CASE NUMBER only (spec).
  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? records.filter((r) => r.caseNumber.toLowerCase().includes(q)) : records),
    [records, q],
  );

  const bucketRecords = useMemo(() => filtered.filter((r) => bucketOf(r) === tab), [filtered, tab]);

  const openCase = (caseNumber: string) =>
    navigate(`/case?number=${encodeURIComponent(caseNumber)}`);

  return (
    <div className="space-y-4">
      <TabBar tab={tab} counts={counts} onChange={setTab} />

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by case number…"
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm shadow-sm focus:border-indigo-400 focus:outline-none sm:max-w-xs"
          aria-label="Search by case number"
        />
        {tab === "upcoming" && (
          <div className="flex w-full gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5 sm:ml-auto sm:w-auto">
            {(["list", "calendar"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`flex-1 rounded-md px-3 py-1 text-sm font-medium capitalize sm:flex-none ${
                  view === v ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm" : "text-slate-600 dark:text-slate-400"
                }`}
              >
                {v}
              </button>
            ))}
          </div>
        )}
      </div>

      {bucketRecords.length === 0 ? (
        <EmptyState tab={tab} hasQuery={!!q} />
      ) : tab === "upcoming" && view === "calendar" ? (
        <CalendarView records={bucketRecords} onOpen={openCase} />
      ) : tab === "closed" ? (
        <div className="space-y-2">
          {[...bucketRecords]
            .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
            .map((rec) => (
              <CaseCard key={rec.caseNumber} rec={rec} onOpen={openCase} />
            ))}
        </div>
      ) : (
        <GroupedList records={bucketRecords} onOpen={openCase} />
      )}
    </div>
  );
}

/** Grouped, collapsible list — groups sorted by next hearing date, first open. */
function GroupedList({
  records,
  onOpen,
}: {
  records: CaseRecord[];
  onOpen: (caseNumber: string) => void;
}) {
  const groups = useMemo(() => groupByNextHearing(records), [records]);
  const signature = groups.map((g) => g.key).join("|");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  // Reset expansion whenever the grouped set changes; first group open by default.
  useEffect(() => {
    setExpanded(new Set(groups.length > 0 ? [groups[0].key] : []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="space-y-2">
      {groups.map((g) => (
        <CollapsibleGroup
          key={g.key}
          title={g.key === "__nodate" ? "No hearing date" : formatDisplay(g.key)}
          count={g.records.length}
          open={expanded.has(g.key)}
          onToggle={() => toggle(g.key)}
        >
          {g.records.map((rec) => (
            <CaseCard key={rec.caseNumber} rec={rec} onOpen={onOpen} />
          ))}
        </CollapsibleGroup>
      ))}
    </div>
  );
}

function EmptyState({ tab, hasQuery }: { tab: CaseBucket; hasQuery: boolean }) {
  const text = hasQuery
    ? "No cases match your search."
    : tab === "upcoming"
      ? "No upcoming hearings yet."
      : tab === "overdue"
        ? "Nothing overdue. 🎉"
        : "No closed cases yet.";
  return (
    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
      <p className="text-sm text-slate-500 dark:text-slate-400">{text}</p>
    </div>
  );
}