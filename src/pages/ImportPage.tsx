import { useEffect, useMemo, useState } from "react";
import BackButton from "../components/BackButton";
import { api, shortErrorMessage } from "../lib/api";
import {
  isValidCaseNumber,
  normalizeCaseNumber,
  splitCaseNumbers,
} from "../lib/caseNumber";
import { deriveStates, ensureCommissionAll, getStateCommissionDetails } from "../lib/commissions";
import * as store from "../lib/store";
import { runWithActivity } from "../lib/syncLog";
import type { CommissionAllEntry, CommissionDetailEntry } from "../lib/types";

type Kind = "NC" | "SC" | "DC";
type Tab = "commission" | "numbers";
type ItemState = "pending" | "success" | "failed";

interface ImportItem {
  caseNumber: string;
  status: ItemState;
  note?: string;
}

/**
 * Add / Import Cases page.
 *
 * Tab 1 builds full case numbers from a commission selection + fragments
 * (TYPE/NUMBER/YEAR). Tab 2 takes full case numbers directly. Everything is
 * regex-validated with a live preview; import runs one case per second with
 * live Pending/Success/Failed status and retry for failures. A case is only
 * registered (locally + Drive sync) when all three API calls — status,
 * history, details — succeed; any failure leaves nothing behind.
 */
export default function ImportPage() {

  /* ---- commission master data (3-month staleness rule handled inside) ---- */
  const [allList, setAllList] = useState<CommissionAllEntry[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadErr(null);
    ensureCommissionAll()
      .then((list) => !cancelled && setAllList(list))
      .catch((err) => !cancelled && setLoadErr(shortErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const states = useMemo(() => (allList ? deriveStates(allList) : []), [allList]);

  /* ---- form state ---- */
  const [tab, setTab] = useState<Tab>("commission");
  const [kind, setKind] = useState<Kind>("NC");
  const [stateId, setStateId] = useState<number | null>(null);
  const [subEntries, setSubEntries] = useState<CommissionDetailEntry[] | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subErr, setSubErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<CommissionDetailEntry | null>(null);
  // Tab 1 holds case-number FRAGMENTS (TYPE/NUMBER/YEAR); the commission
  // prefix is added automatically. Tab 2 holds FULL case numbers as typed.
  const [fragmentInput, setFragmentInput] = useState("");
  const [fullNumberInput, setFullNumberInput] = useState("");
  const [items, setItems] = useState<ImportItem[]>([]);
  const [importing, setImporting] = useState(false);

  // Changing the commission kind resets the dependent dropdowns.
  useEffect(() => {
    setStateId(null);
    setSelected(null);
    setSubEntries(null);
  }, [kind]);

  // Load state commissions when a state is chosen (SC/DC tabs).
  useEffect(() => {
    if (kind === "NC" || stateId === null) return;
    let cancelled = false;
    setSubLoading(true);
    setSubErr(null);
    setSelected(null);
    getStateCommissionDetails(stateId)
      .then((list) => {
        if (!cancelled) setSubEntries(list);
      })
      .catch((err) => {
        if (!cancelled) setSubErr(shortErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setSubLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, stateId]);

  const subOptions = useMemo(() => {
    if (!subEntries) return [];
    const typeId = kind === "SC" ? 2 : 3; // 2 = state/circuit bench, 3 = district
    return subEntries
      .filter((e) => e.commissionTypeId === typeId)
      .sort((a, b) => a.commissionNameEn.localeCompare(b.commissionNameEn));
  }, [subEntries, kind]);

  /* ---- generation + validation ---- */
  const generated = useMemo(() => {
    const prefix = kind === "NC" ? "NC/" : (selected?.casePrefixText ?? null);
    const incomplete = tab === "commission" && kind !== "NC" && prefix === null;
    const raws = splitCaseNumbers(tab === "commission" ? fragmentInput : fullNumberInput);
    const seen = new Set<string>();
    const out: Array<{ full: string; valid: boolean }> = [];
    for (const raw of raws) {
      const norm = normalizeCaseNumber(raw);
      const full = normalizeCaseNumber(tab === "commission" && prefix ? `${prefix}${norm}` : norm);
      if (seen.has(full)) continue;
      seen.add(full);
      out.push({ full, valid: isValidCaseNumber(full) });
    }
    return { out, incomplete };
  }, [tab, kind, selected, fragmentInput, fullNumberInput]);

  const invalidCount = generated.out.filter((x) => !x.valid).length;
  const canImport =
    !importing &&
    !generated.incomplete &&
    generated.out.length > 0 &&
    invalidCount === 0;

  /* ---- import run (one case per second, live status, retry) ---- */
  const setItemStatus = (caseNumber: string, status: ItemState, note?: string) =>
    setItems((prev) =>
      prev.map((it) => (it.caseNumber === caseNumber ? { ...it, status, note } : it)),
    );

  async function runImport(caseNumbers: string[]) {
    if (caseNumbers.length === 0 || importing) return;
    setImporting(true);
    setFragmentInput("");
    setFullNumberInput("");
    setItems(caseNumbers.map((caseNumber) => ({ caseNumber, status: "pending" })));
    try {
      // The whole batch is ONE activity in the sync-history audit log; every
      // case-API call below is automatically grouped under it.
      await runWithActivity(
        "import",
        `Import ${caseNumbers.length} case${caseNumbers.length === 1 ? "" : "s"}`,
        async () => {
          let imported = 0;
          let failed = 0;
          let skipped = 0;
          for (let i = 0; i < caseNumbers.length; i++) {
            if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1000)); // 1-second interval
            const caseNumber = caseNumbers[i];
            try {
              if (store.isTracked(caseNumber)) {
                setItemStatus(caseNumber, "success", "Already tracked");
                skipped += 1;
                continue;
              }
              // Fetch ALL three payloads before registering anything. A case is only
              // added to local storage (and therefore to Drive sync) when every API
              // call succeeds — a partial import would leave a half-filled record
              // behind on this device and on Drive.
              const [sr, hr, dr] = await Promise.allSettled([
                api.caseStatus(caseNumber),
                api.caseHistory(caseNumber),
                api.caseDetails(caseNumber),
              ]);
              if (sr.status !== "fulfilled" || hr.status !== "fulfilled" || dr.status !== "fulfilled") {
                const firstFailure = [sr, hr, dr].find(
                  (r): r is PromiseRejectedResult => r.status === "rejected",
                );
                setItemStatus(
                  caseNumber,
                  "failed",
                  shortErrorMessage(firstFailure ? firstFailure.reason : "Import failed"),
                );
                failed += 1;
                continue;
              }
              const now = new Date().toISOString();
              store.addCase(caseNumber);
              store.updateRecord(caseNumber, {
                status: { fetchedAt: now, data: sr.value },
                history: { fetchedAt: now, data: hr.value },
                details: { fetchedAt: now, data: dr.value },
                importError: null,
              });
              setItemStatus(caseNumber, "success");
              imported += 1;
            } catch (err) {
              setItemStatus(caseNumber, "failed", shortErrorMessage(err));
              failed += 1;
            }
          }
          return { imported, failed, skipped };
        },
        (r) => ({
          outcome: r.failed === 0 ? "completed" : r.imported + r.skipped === 0 ? "error" : "partial",
          summary: `${r.imported} imported · ${r.failed} failed${r.skipped > 0 ? ` · ${r.skipped} already tracked` : ""}`,
        }),
      );
    } finally {
      setImporting(false);
    }
  }

  const failedCount = items.filter((it) => it.status === "failed").length;
  const doneCount = items.filter((it) => it.status !== "pending").length;

  /* ---- render ---- */
  return (
    <div className="space-y-4">
      <div>
        <BackButton />
      </div>
      <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Add / Import Cases</h1>

      {loadErr && (
        <div className="flex items-center gap-3 rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          <span className="min-w-0 flex-1">Could not load commission data: {loadErr}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="shrink-0 rounded border border-red-300 dark:border-red-500/40 px-2 py-1 text-xs font-medium hover:bg-red-100 dark:hover:bg-red-500/20"
          >
            Retry
          </button>
        </div>
      )}
      {!allList && !loadErr && (
        <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-400 dark:border-indigo-500/60 border-t-transparent" />
          Loading commission data…
        </p>
      )}

      {/* tabs */}
      <div className="flex gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 p-1">
        {(
          [
            ["commission", "Commission + Case Number"],
            ["numbers", "Case Numbers"],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === id ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* tab 1: commission-driven generation */}
      {tab === "commission" && (
        <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">Commission</span>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as Kind)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="NC">NCDRC (National)</option>
                <option value="SC">SCDRC (State)</option>
                <option value="DC">DCDRC (District)</option>
              </select>
            </label>

            {kind !== "NC" && (
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  State <span className="text-red-500 dark:text-red-400">*</span>
                </span>
                <select
                  value={stateId ?? ""}
                  onChange={(e) => setStateId(e.target.value === "" ? null : Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
                >
                  <option value="">Select state…</option>
                  {states.map((st) => (
                    <option key={st.stateId} value={st.stateId}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {kind === "SC" && stateId !== null && (
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  State Commission / Circuit Bench{" "}
                  <span className="text-red-500 dark:text-red-400">*</span>
                </span>
                <select
                  value={selected?.commissionId ?? ""}
                  onChange={(e) =>
                    setSelected(
                      subOptions.find((x) => x.commissionId === Number(e.target.value)) ?? null,
                    )
                  }
                  disabled={subLoading}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm disabled:opacity-50"
                >
                  <option value="">{subLoading ? "Loading…" : "Select commission…"}</option>
                  {subOptions.map((x) => (
                    <option key={x.commissionId} value={x.commissionId}>
                      {x.commissionNameEn}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {kind === "DC" && stateId !== null && (
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  District Commission <span className="text-red-500 dark:text-red-400">*</span>
                </span>
                <select
                  value={selected?.commissionId ?? ""}
                  onChange={(e) =>
                    setSelected(
                      subOptions.find((x) => x.commissionId === Number(e.target.value)) ?? null,
                    )
                  }
                  disabled={subLoading}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm disabled:opacity-50"
                >
                  <option value="">{subLoading ? "Loading…" : "Select district…"}</option>
                  {subOptions.map((x) => (
                    <option key={x.commissionId} value={x.commissionId}>
                      {x.commissionNameEn}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {subErr && (
            <p className="text-sm text-red-600 dark:text-red-400">Could not load commissions for this state: {subErr}</p>
          )}

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">Case numbers</span>
            <textarea
              value={fragmentInput}
              onChange={(e) => setFragmentInput(e.target.value)}
              rows={4}
              placeholder={"One per line (spaces/commas also work), e.g.:\nCC/441/2023\nRC/112/2024"}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 font-mono text-sm"
            />
            <span className="mt-1 block text-xs text-slate-400 dark:text-slate-500">
              Enter TYPE/NUMBER/YEAR — the commission prefix (
              {kind === "NC" ? "NC/" : selected ? selected.casePrefixText : "…"}) is added
              automatically.
            </span>
          </label>
        </div>
      )}

      {/* tab 2: full case numbers */}
      {tab === "numbers" && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">Full case numbers</span>
            <textarea
              value={fullNumberInput}
              onChange={(e) => setFullNumberInput(e.target.value)}
              rows={6}
              placeholder={"One per line (spaces/commas also work), e.g.:\nNC/CC/441/2023\nSC/27/CC/112/2024\nDC/AB1/303/CC/441/2023"}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 font-mono text-sm"
            />
          </label>
        </div>
      )}

      {/* preview + validation */}
      {(generated.out.length > 0 || generated.incomplete) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {generated.out.length} case number{generated.out.length === 1 ? "" : "s"}
            </span>
            {invalidCount > 0 && (
              <span className="rounded-full bg-red-100 dark:bg-red-500/20 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
                {invalidCount} invalid
              </span>
            )}
            {generated.incomplete && (
              <span className="text-xs text-amber-600 dark:text-amber-400">
                Select a state and commission to build the full case numbers.
              </span>
            )}
            <details className="ml-auto">
              <summary className="cursor-pointer text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
                Preview
              </summary>
              <ul className="mt-2 max-h-56 space-y-0.5 overflow-y-auto rounded-lg bg-slate-50 dark:bg-slate-800 p-2 font-mono text-xs">
                {generated.out.map((x) => (
                  <li key={x.full} className={x.valid ? "text-slate-700 dark:text-slate-300" : "text-red-600 dark:text-red-400 line-through"}>
                    {x.valid ? "✓ " : "✗ "}
                    {x.full}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </div>
      )}

      {/* import button */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!canImport}
          onClick={() => void runImport(generated.out.map((entry) => entry.full))}
          className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {importing
            ? `Importing ${doneCount}/${items.length}…`
            : `Import ${generated.out.length || ""} ${generated.out.length === 1 ? "case" : "cases"}`}
        </button>
        {!importing && failedCount > 0 && (
          <button
            type="button"
            onClick={() =>
              void runImport(items.filter((it) => it.status === "failed").map((it) => it.caseNumber))
            }
            className="rounded-lg border border-indigo-300 dark:border-indigo-500/40 px-4 py-2 text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
          >
            Retry {failedCount} failed
          </button>
        )}
      </div>

      {/* live import status list */}
      {items.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          {items.map((it) => (
            <li key={it.caseNumber} className="flex items-center gap-2 px-4 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-mono text-slate-800 dark:text-slate-200">{it.caseNumber}</span>
              {it.note && <span className="truncate text-xs text-slate-400 dark:text-slate-500">{it.note}</span>}
              {it.status === "pending" && (
                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-400 dark:border-slate-500 border-t-transparent" />
                  Pending
                </span>
              )}
              {it.status === "success" && (
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">✓ Success</span>
              )}
              {it.status === "failed" && (
                <span
                  className="max-w-40 truncate text-xs font-medium text-red-600 dark:text-red-400"
                  title={it.note}
                >
                  ✗ {it.note ?? "Failed"}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}