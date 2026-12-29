/**
 * Export Report page — compact layout.
 *
 * Row 1: report title, format dropdown, Columns popup, Export button.
 * Row 2: the query as ONE English sentence ("Case number contains X and …")
 * that expands on click into a plain condition-row editor, plus Order By.
 * Below: live preview. Every payload field is covered; missing values show "-".
 */
import { Fragment, useMemo, useState, useSyncExternalStore } from "react";
import BackButton from "../components/BackButton";
import * as store from "../lib/store";
import {
  OPS_FOR_TYPE,
  OP_LABELS,
  PRESETS,
  buildRows,
  columnsById,
  columnsFor,
  defaultColumnIds,
  defaultSettings,
  filterRows,
  fileNameFor,
  formatCell,
  isGroup,
  loadSettings,
  newCondition,
  newGroup,
  opNeedsValue,
  saveSettings,
  sortRows,
  type ColumnDef,
  type ExportFormat,
  type ExportRow,
  type ExportSettings,
  type ExportTab,
  type FilterCondition,
  type FilterGroup,
  type FilterNode,
  type FilterOp,
} from "../lib/exportEngine";
import { exportReport } from "../lib/exporters";

const PREVIEW_LIMIT = 50;

const FORMAT_LABELS: Record<ExportFormat, string> = {
  pdf: "PDF",
  word: "Word",
  excel: "Excel",
};

const inputCls =
  "rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none";

/** One-line text for a condition: "Case number contains CC/123/2024". */
function chipText(cond: FilterCondition, col: ColumnDef | undefined): string {
  if (!col) return "Unknown field";
  if (!opNeedsValue(cond.op)) return `${col.label} ${OP_LABELS[cond.op]}`;
  const a = cond.value.trim() || "…";
  if (cond.op === "between")
    return `${col.label} ${OP_LABELS[cond.op]} ${a} and ${cond.value2.trim() || "…"}`;
  return `${col.label} ${OP_LABELS[cond.op]} ${a}`;
}

/** One node as readable text; groups get parentheses. */
function nodeSentence(node: FilterNode, colsById: Map<string, ColumnDef>): string {
  if (isGroup(node)) {
    const inner = node.rules.map((r) => nodeSentence(r, colsById)).filter(Boolean);
    if (inner.length === 0) return "";
    if (inner.length === 1) return inner[0];
    return `(${inner.join(` ${node.combinator} `)})`;
  }
  return chipText(node, colsById.get(node.columnId));
}

/** The whole query as one readable English sentence. */
function querySentence(
  conditions: FilterNode[],
  logic: "and" | "or",
  colsById: Map<string, ColumnDef>,
): string {
  if (conditions.length === 0) return "All rows (no filter)";
  const parts = conditions.map((c) => nodeSentence(c, colsById)).filter(Boolean);
  if (parts.length === 0) return "All rows (no filter)";
  return parts.join(` ${logic} `);
}

/** Apply `fn` to every node in the tree (depth-first). */
function mapTree(nodes: FilterNode[], fn: (n: FilterNode) => FilterNode): FilterNode[] {
  return nodes.map((n) => {
    const m = fn(n);
    return isGroup(m) ? { ...m, rules: mapTree(m.rules, fn) } : m;
  });
}

/** Remove a node (condition or group) anywhere in the tree. */
function removeNodeById(nodes: FilterNode[], id: string): FilterNode[] {
  return nodes
    .filter((n) => n.id !== id)
    .map((n) => (isGroup(n) ? { ...n, rules: removeNodeById(n.rules, id) } : n));
}

/** Keep only nodes whose column exists in `cols` (recursively); drop empty groups. */
function keepNodesFor(nodes: FilterNode[], cols: ColumnDef[]): FilterNode[] {
  const out: FilterNode[] = [];
  for (const n of nodes) {
    if (isGroup(n)) {
      const rules = keepNodesFor(n.rules, cols);
      if (rules.length > 0) out.push({ ...n, rules });
    } else if (cols.some((col) => col.id === n.columnId)) {
      out.push(n);
    }
  }
  return out;
}

/** Type-aware value inputs for a condition row. */
function ConditionValues({
  col,
  op,
  value,
  value2,
  onChange,
}: {
  col: ColumnDef;
  op: FilterOp;
  value: string;
  value2: string;
  onChange: (value: string, value2: string) => void;
}) {
  if (!opNeedsValue(op)) return null;
  const type = col.type === "date" ? "date" : col.type === "number" ? "number" : "text";

  if (op === "between") {
    return (
      <>
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value, value2)}
          className={`${inputCls} bg-white dark:bg-slate-800`}
          placeholder="From"
          aria-label="Value from"
        />
        <span className="text-xs text-slate-400 dark:text-slate-500">and</span>
        <input
          type={type}
          value={value2}
          onChange={(e) => onChange(value, e.target.value)}
          className={`${inputCls} bg-white dark:bg-slate-800`}
          placeholder="To"
          aria-label="Value to"
        />
      </>
    );
  }
  if (col.type === "bool") {
    return (
      <select
        value={value}
        onChange={(e) => onChange(e.target.value, value2)}
        className={`${inputCls} bg-white dark:bg-slate-800`}
        aria-label="Value"
      >
        <option value="">Choose…</option>
        <option value="Yes">Yes</option>
        <option value="No">No</option>
      </select>
    );
  }
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value, value2)}
      className={`${inputCls} min-w-0 flex-1 bg-white dark:bg-slate-800 sm:max-w-56`}
      placeholder={col.type === "text" ? "Value…" : undefined}
      aria-label="Value"
    />
  );
}

/** Everything the recursive node editor needs from the page. */
type NodeHandlers = {
  colsById: Map<string, ColumnDef>;
  colGroups: [string, ColumnDef[]][];
  onUpdateCondition: (id: string, p: Partial<Omit<FilterCondition, "id">>) => void;
  onUpdateGroupCombinator: (id: string, combinator: "and" | "or") => void;
  onAddCondition: (parentId: string | null) => void;
  onAddGroup: (parentId: string | null) => void;
  onRemove: (id: string) => void;
};

/** Render filter nodes recursively: condition rows and nested groups. */
function NodeRows({
  nodes,
  logic,
  h,
}: {
  nodes: FilterNode[];
  logic: "and" | "or";
  h: NodeHandlers;
}) {
  return (
    <div className="space-y-1.5">
      {nodes.map((node, i) => (
        <div key={node.id} className="flex flex-wrap items-center gap-2">
          <span className="w-9 shrink-0 text-center text-[11px] font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
            {i === 0 ? "" : logic}
          </span>
          {isGroup(node) ? (
            <div className="min-w-0 flex-1 rounded-lg border border-indigo-200 bg-indigo-50/40 dark:border-indigo-500/30 dark:bg-indigo-500/10 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => h.onUpdateGroupCombinator(node.id, "and")}
                    className={`px-2 py-1 ${
                      node.combinator === "and"
                        ? "bg-indigo-600 text-white"
                        : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    ALL
                  </button>
                  <button
                    type="button"
                    onClick={() => h.onUpdateGroupCombinator(node.id, "or")}
                    className={`px-2 py-1 ${
                      node.combinator === "or"
                        ? "bg-indigo-600 text-white"
                        : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    ANY
                  </button>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">group</span>
                <button
                  type="button"
                  onClick={() => h.onRemove(node.id)}
                  aria-label="Remove group"
                  className="ml-auto rounded-lg px-2 py-1 text-xs font-medium text-slate-400 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-500"
                >
                  Remove group
                </button>
              </div>
              <div className="mt-2">
                <NodeRows nodes={node.rules} logic={node.combinator} h={h} />
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => h.onAddCondition(node.id)}
                  className="rounded-lg border border-dashed border-indigo-300 dark:border-indigo-500/40 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-white"
                >
                  ＋ Condition
                </button>
                <button
                  type="button"
                  onClick={() => h.onAddGroup(node.id)}
                  className="rounded-lg border border-dashed border-indigo-300 dark:border-indigo-500/40 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-white"
                >
                  ＋ Group
                </button>
              </div>
            </div>
          ) : (
            <>
              <select
                value={node.columnId}
                onChange={(e) => {
                  const next = h.colsById.get(e.target.value);
                  h.onUpdateCondition(node.id, {
                    columnId: e.target.value,
                    op: next ? OPS_FOR_TYPE[next.type][0] : "contains",
                    value: "",
                    value2: "",
                  });
                }}
                className={`${inputCls} max-w-52 bg-white dark:bg-slate-900`}
                aria-label="Filter field"
              >
                {h.colGroups.map(([group, cols]) => (
                  <optgroup key={group} label={group}>
                    {cols.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <select
                value={node.op}
                onChange={(e) => h.onUpdateCondition(node.id, { op: e.target.value as FilterOp })}
                className={`${inputCls} bg-white dark:bg-slate-800`}
                aria-label="Filter operator"
              >
                {OPS_FOR_TYPE[h.colsById.get(node.columnId)?.type ?? "text"].map((o) => (
                  <option key={o} value={o}>
                    {OP_LABELS[o]}
                  </option>
                ))}
              </select>
              {h.colsById.get(node.columnId) && (
                <ConditionValues
                  col={h.colsById.get(node.columnId)!}
                  op={node.op}
                  value={node.value}
                  value2={node.value2}
                  onChange={(value, value2) =>
                    h.onUpdateCondition(node.id, { value, value2 })
                  }
                />
              )}
              <button
                type="button"
                onClick={() => h.onRemove(node.id)}
                aria-label="Remove condition"
                className="ml-auto rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-500"
              >
                Remove
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

/* --------------------------------- page ----------------------------------- */

export default function ExportPage() {
  const [settings, setSettings] = useState<ExportSettings>(() => {
    const profile = store.currentProfile();
    return (profile && loadSettings(profile)) || defaultSettings();
  });
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  // Insertion index (0..n) shown as the drop line while dragging a column.
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const [queryOpen, setQueryOpen] = useState(false);
  const [colsOpen, setColsOpen] = useState(false);

  const { tab, title, format, filters, orderBy, orderDir, columns } = settings;
  const allCols = columnsFor(tab);
  const colsById = columnsById(tab);
  const selectedIds = columns[tab];
  const selectedCols = selectedIds
    .map((id) => allCols.find((c) => c.id === id))
    .filter((c): c is ColumnDef => !!c);
  const availableCols = allCols.filter((c) => !selectedIds.includes(c.id));

  // Columns grouped by section for the <optgroup> field picker.
  const colGroups = Object.entries(
    allCols.reduce<Record<string, ColumnDef[]>>((groups, c) => {
      (groups[c.group] ??= []).push(c);
      return groups;
    }, {}),
  );

  /* ------------------------------ data pipeline ----------------------------- */

  const storeVersion = useSyncExternalStore(store.subscribeStore, store.getStoreVersion);
  const records = useMemo(() => store.listRecords(), [storeVersion]);

  const totalRows = useMemo(() => buildRows(tab, records), [tab, records]);

  const rows = useMemo(() => {
    const filtered = filterRows(totalRows, filters, colsById);
    return sortRows(filtered, orderBy, orderDir);
  }, [totalRows, filters, colsById, orderBy, orderDir]);

  /* -------------------------------- mutations ------------------------------- */

  const patch = (p: Partial<ExportSettings>) => setSettings((s) => ({ ...s, ...p }));
  const setColumns = (ids: string[]) =>
    setSettings((s) => ({ ...s, columns: { ...s.columns, [s.tab]: ids } }));

  const setConditions = (conditions: FilterNode[], logic?: "and" | "or") =>
    setSettings((s) => ({
      ...s,
      filters: { logic: logic ?? s.filters.logic, conditions },
    }));

  const switchTab = (id: ExportTab) => {
    const cols = columnsFor(id);
    setSettings((s) => ({
      ...s,
      tab: id,
      orderBy: cols.some((c) => c.id === s.orderBy) ? s.orderBy : "caseNumber",
      filters: {
        ...s.filters,
        conditions: keepNodesFor(s.filters.conditions, cols),
      },
    }));
  };

  const moveCol = (from: number, to: number) => {
    if (to < 0 || to >= selectedIds.length || from === to) return;
    const next = [...selectedIds];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setColumns(next);
  };

  const updateCondition = (id: string, p: Partial<Omit<FilterCondition, "id">>) =>
    setConditions(
      mapTree(filters.conditions, (n) =>
        n.id === id && !isGroup(n) ? { ...n, ...p } : n,
      ),
    );

  const updateGroupCombinator = (id: string, combinator: "and" | "or") =>
    setConditions(
      mapTree(filters.conditions, (n) =>
        n.id === id && isGroup(n) ? { ...n, combinator } : n,
      ),
    );

  const firstCondition = (): FilterCondition => {
    const first = allCols[0];
    return newCondition(first.id, OPS_FOR_TYPE[first.type][0]);
  };

  /** Append a condition row — at the root, or inside the group `parentId`. */
  const addCondition = (parentId: string | null) => {
    const cond = firstCondition();
    if (parentId == null) {
      setConditions([...filters.conditions, cond]);
      return;
    }
    setConditions(
      mapTree(filters.conditions, (n) =>
        isGroup(n) && n.id === parentId ? { ...n, rules: [...n.rules, cond] } : n,
      ),
    );
  };

  /** Append a group (seeded with one condition row) — at the root or nested. */
  const addGroup = (parentId: string | null) => {
    const group: FilterGroup = { ...newGroup("and"), rules: [firstCondition()] };
    if (parentId == null) {
      setConditions([...filters.conditions, group]);
      return;
    }
    setConditions(
      mapTree(filters.conditions, (n) =>
        isGroup(n) && n.id === parentId ? { ...n, rules: [...n.rules, group] } : n,
      ),
    );
  };

  const removeNode = (id: string) => {
    setConditions(removeNodeById(filters.conditions, id));
  };

  const onExport = () => {
    if (selectedCols.length === 0) {
      setMessage({ kind: "err", text: "Select at least one column to export." });
      return;
    }
    if (rows.length === 0) {
      setMessage({ kind: "err", text: "No rows match the current query — nothing to export." });
      return;
    }
    try {
      exportReport(title.trim() || "CaseTracker Report", selectedCols, rows, format);
      const profile = store.currentProfile();
      if (profile) saveSettings(profile, settings);
      setMessage({
        kind: "ok",
        text: `Exported ${rows.length} row${rows.length === 1 ? "" : "s"} as ${FORMAT_LABELS[format]} (${fileNameFor(title, format)}). Settings saved.`,
      });
    } catch (err) {
      setMessage({
        kind: "err",
        text: `Export failed: ${err instanceof Error ? err.message : err}`,
      });
    }
  };

  /* ---------------------------------- view ---------------------------------- */

  return (
    <div className="space-y-3">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3">
        <BackButton />
        <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Export Report</h1>
      </div>

      {/* tabs */}
      <div className="flex gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
        {(
          [
            ["details", "Case Details"],
            ["hearings", "Case Hearings"],
          ] as [ExportTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => switchTab(id)}
            className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === id ? "bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-sm" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* one line: title · format · columns · export */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2">
        <input
          type="text"
          value={title}
          onChange={(e) => patch({ title: e.target.value })}
          aria-label="Report title"
          placeholder="Report title…"
          className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setColsOpen(true)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          title="Choose & order exported columns"
        >
          ⚙ Columns · {selectedCols.length}
        </button>
        <div
          className="flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium"
          role="group"
          aria-label="Export format"
        >
          {(Object.keys(FORMAT_LABELS) as ExportFormat[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => patch({ format: f })}
              aria-pressed={format === f}
              className={`px-3 py-1.5 ${
                format === f
                  ? "bg-indigo-600 text-white"
                  : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
              }`}
            >
              {FORMAT_LABELS[f]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onExport}
          className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
        >
          Export
        </button>
      </div>

      {message && (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${
            message.kind === "ok" ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300"
          }`}
        >
          {message.text}
        </p>
      )}

      {/* one line: query sentence + order by (click sentence to expand editor) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setQueryOpen((o) => !o)}
            aria-expanded={queryOpen}
            title={queryOpen ? "Collapse filter editor" : "Click to edit filters"}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800/60"
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {querySentence(filters.conditions, filters.logic, colsById)}
              </span>
              <span className="text-slate-400 dark:text-slate-500">
                {" "}
                · {rows.length}/{totalRows.length} match
              </span>
            </span>
            <span className="text-xs text-slate-400 dark:text-slate-500" aria-hidden="true">
              {queryOpen ? "▲" : "▼"}
            </span>
          </button>

          <div className="flex items-center gap-1">
            <select
              value={orderBy}
              onChange={(e) => patch({ orderBy: e.target.value })}
              aria-label="Order by"
              className={`${inputCls} max-w-44 bg-white dark:bg-slate-900`}
            >
              {allCols.map((c) => (
                <option key={c.id} value={c.id}>
                  Order: {c.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => patch({ orderDir: orderDir === "asc" ? "desc" : "asc" })}
              title="Toggle sort direction"
              aria-label="Toggle sort direction"
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {orderDir === "asc" ? "↑" : "↓"}
            </button>
          </div>
        </div>

        {/* expanded editor — plain condition rows, edited in place */}
        {queryOpen && (
          <div className="mt-2 border-t border-slate-100 dark:border-slate-800 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              {filters.conditions.length > 0 ? (
                <div className="flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setConditions(filters.conditions, "and")}
                    className={`px-2 py-1 ${
                      filters.logic === "and"
                        ? "bg-indigo-600 text-white"
                        : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    Match ALL
                  </button>
                  <button
                    type="button"
                    onClick={() => setConditions(filters.conditions, "or")}
                    className={`px-2 py-1 ${
                      filters.logic === "or"
                        ? "bg-indigo-600 text-white"
                        : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    Match ANY
                  </button>
                </div>
              ) : (
                <span className="text-xs text-slate-400 dark:text-slate-500">No filter — all rows match</span>
              )}
              <button
                type="button"
                onClick={() => addCondition(null)}
                className="rounded-lg border border-dashed border-indigo-300 dark:border-indigo-500/40 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
              >
                ＋ Add condition
              </button>
              <button
                type="button"
                onClick={() => addGroup(null)}
                className="rounded-lg border border-dashed border-indigo-300 dark:border-indigo-500/40 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
              >
                ＋ Add group
              </button>
              {filters.conditions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConditions([])}
                  className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Clear
                </button>
              )}
            </div>

            {filters.conditions.length > 0 && (
              <div className="mt-2">
                <NodeRows
                  nodes={filters.conditions}
                  logic={filters.logic}
                  h={{
                    colsById,
                    colGroups,
                    onUpdateCondition: updateCondition,
                    onUpdateGroupCombinator: updateGroupCombinator,
                    onAddCondition: addCondition,
                    onAddGroup: addGroup,
                    onRemove: removeNode,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* quick presets — hearing-specific conditions only */}
        {tab === "hearings" && (
          <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 dark:border-slate-800 pt-2">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setConditions(p.build(tab), "and")}
                className="rounded-full border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-indigo-300 dark:hover:border-indigo-400/60 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 hover:text-indigo-700 dark:hover:text-indigo-300"
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* preview */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Preview · {rows.length} row{rows.length === 1 ? "" : "s"}
          {rows.length > PREVIEW_LIMIT ? ` (first ${PREVIEW_LIMIT})` : ""} · {selectedCols.length}{" "}
          column{selectedCols.length === 1 ? "" : "s"}
        </p>

        <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          {rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
              No rows match the current query.
            </p>
          ) : (
            <table className="min-w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  {selectedCols.map((c) => (
                    <th key={c.id} className="whitespace-nowrap px-3 py-2 font-medium">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.slice(0, PREVIEW_LIMIT).map((row: ExportRow, i) => (
                  <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    {selectedCols.map((c) => {
                      const display = formatCell(c, row[c.id] ?? null);
                      return (
                        <td
                          key={c.id}
                          className={`max-w-56 truncate whitespace-nowrap px-3 py-1.5 ${
                            display === "-"
                              ? "text-slate-300 dark:text-slate-600"
                              : "text-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {display}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* columns popup */}
      {colsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 dark:bg-black/70 p-4"
          onClick={() => setColsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Choose exported columns"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-white dark:bg-slate-900 p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Columns{" "}
                <span className="font-normal text-slate-500 dark:text-slate-400">
                  (drag to reorder, left→right)
                </span>
              </h2>
              <button
                type="button"
                onClick={() => setColsOpen(false)}
                aria-label="Close"
                className="rounded-lg px-2 py-1 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                ✕
              </button>
            </div>
            <div className="mt-3 grid min-h-0 flex-1 gap-4 sm:grid-cols-2">
              <div className="flex min-h-0 flex-col">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Available ({availableCols.length})
                </p>
                <ul className="mt-1.5 min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                  {availableCols.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => setColumns([...selectedIds, c.id])}
                        className="flex w-full items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-left text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                      >
                        <span className="min-w-0 flex-1 truncate">{c.label}</span>
                        <span className="text-indigo-500 dark:text-indigo-400">＋</span>
                      </button>
                    </li>
                  ))}
                  {availableCols.length === 0 && (
                    <li className="px-2 py-3 text-center text-xs text-slate-400 dark:text-slate-500">
                      All columns included
                    </li>
                  )}
                </ul>
              </div>
              <div className="flex min-h-0 flex-col">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Selected ({selectedCols.length}) — export order
                </p>
                <ul
                  className="mt-1.5 min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 p-2"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIdx == null) return;
                    // Released over empty space (no item hovered) → append to end.
                    const to =
                      dropIdx == null
                        ? selectedCols.length - 1
                        : dropIdx > dragIdx
                          ? dropIdx - 1
                          : dropIdx;
                    moveCol(dragIdx, to);
                    setDragIdx(null);
                    setDropIdx(null);
                  }}
                >
                  {selectedCols.map((c, i) => (
                    <Fragment key={c.id}>
                      {dragIdx != null && dropIdx === i && (
                        <li
                          aria-hidden="true"
                          className="mx-1 h-0.5 rounded-full bg-indigo-500 dark:bg-indigo-400"
                        />
                      )}
                      <li
                        draggable
                        onDragStart={() => {
                          setDragIdx(i);
                          setDropIdx(i);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setDropIdx(e.clientY < rect.top + rect.height / 2 ? i : i + 1);
                        }}
                        onDragEnd={() => {
                          setDragIdx(null);
                          setDropIdx(null);
                        }}
                        className={`flex cursor-grab items-center gap-2 rounded-lg border px-2 py-1.5 text-sm ${
                          dragIdx === i
                            ? "border-indigo-400 dark:border-indigo-500/60 bg-indigo-50 dark:bg-indigo-500/15 opacity-60"
                            : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
                        }`}
                      >
                        <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
                          ⠿
                        </span>
                        <span className="min-w-0 flex-1 truncate">{c.label}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${c.label}`}
                          onClick={() => setColumns(selectedIds.filter((id) => id !== c.id))}
                          className="rounded px-1.5 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                        >
                          ✕
                        </button>
                      </li>
                    </Fragment>
                  ))}
                  {dragIdx != null && dropIdx === selectedCols.length && (
                    <li
                      aria-hidden="true"
                      className="mx-1 h-0.5 rounded-full bg-indigo-500 dark:bg-indigo-400"
                    />
                  )}
                  {selectedCols.length === 0 && (
                    <li className="px-2 py-3 text-center text-xs text-slate-400 dark:text-slate-500">
                      No columns selected
                    </li>
                  )}
                </ul>
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setColumns(defaultColumnIds(tab))}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
              >
                Default
              </button>
              <button
                type="button"
                onClick={() => setColumns(allCols.map((c) => c.id))}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={() => setColumns([])}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}