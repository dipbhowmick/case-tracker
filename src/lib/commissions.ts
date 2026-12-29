/**
 * Commission master-data cache (spec: "Add / Import Cases" page).
 *
 * - `casetracker:commission-meta` (localStorage) records when the "All
 *   Commission" data was last updated; if it is more than 3 months old (or
 *   missing) the Import page re-fetches it with a SINGLE call to
 *   GET /api/commission/all.
 * - Per-state commission details are fetched on demand and cached in
 *   IndexedDB for 30 days (matching the backend's cache TTL).
 *
 * State names: /api/commission/all returns only numeric stateIds, but the
 * entry whose commissionId === 11000000 + stateId*10000 carries the state's
 * name in commissionNameEn (verified for all 37 stateIds; stateId 0 is NCDRC
 * itself and is excluded from the State dropdown).
 */
import { api } from "./api";
import { idbGet, idbPut } from "./idb";
import { COMMISSION_STALE_MS } from "./config";
import { runWithActivity } from "./syncLog";
import type { CommissionAllEntry, CommissionDetailEntry } from "./types";

const META_KEY = "casetracker:commission-meta";
const DETAILS_STALE_MS = 30 * 24 * 60 * 60 * 1000;

interface CachedAll {
  key: "all";
  fetchedAt: string;
  data: CommissionAllEntry[];
}

interface CachedState {
  key: `state:${string}`;
  fetchedAt: string;
  data: CommissionDetailEntry[];
}

interface CommissionMeta {
  updatedAt: string; // ISO — when "all" was last refreshed
}

function readMeta(): CommissionMeta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    return raw ? (JSON.parse(raw) as CommissionMeta) : null;
  } catch {
    return null;
  }
}

function isStale(fetchedAt: string, maxAgeMs: number): boolean {
  const t = new Date(fetchedAt).getTime();
  return !Number.isFinite(t) || Date.now() - t > maxAgeMs;
}

/**
 * Return the All-Commission master list, re-fetching with a single API call
 * when the cached copy is missing or older than 3 months.
 */
export async function ensureCommissionAll(force = false): Promise<CommissionAllEntry[]> {
  const meta = readMeta();
  const cached = await idbGet<CachedAll>("commissions", "all");
  if (!force && meta && cached && !isStale(meta.updatedAt, COMMISSION_STALE_MS)) {
    return cached.data;
  }
  // Audited as its own activity in the sync-history log (API call included).
  const data = await runWithActivity(
    "commissions",
    "Load commission master list",
    () => api.commissionAll(force),
    (list) => ({ outcome: "completed", summary: `${list.length} entries` }),
  );
  const now = new Date().toISOString();
  await idbPut<CachedAll>("commissions", { key: "all", fetchedAt: now, data });
  try {
    localStorage.setItem(META_KEY, JSON.stringify({ updatedAt: now } satisfies CommissionMeta));
  } catch {
    // non-fatal
  }
  return data;
}

/** Commission details (benches + districts) for one state, cached 30 days. */
export async function getStateCommissionDetails(stateId: number): Promise<CommissionDetailEntry[]> {
  const key = `state:${stateId}` as const;
  const cached = await idbGet<CachedState>("commissions", key);
  if (cached && !isStale(cached.fetchedAt, DETAILS_STALE_MS)) {
    return cached.data;
  }
  const data = await runWithActivity(
    "commissions",
    `Load commissions for state ${stateId}`,
    () => api.commissionDetails(stateId),
    (list) => ({ outcome: "completed", summary: `${list.length} entries` }),
  );
  await idbPut<CachedState>("commissions", {
    key,
    fetchedAt: new Date().toISOString(),
    data,
  });
  return data;
}

export interface StateOption {
  stateId: number;
  name: string;
}

/**
 * Derive the State dropdown options from the All-Commission data:
 * one entry per stateId (excluding stateId 0 = NCDRC), named from the
 * 11-prefixed main state-commission entry, sorted alphabetically.
 */
export function deriveStates(all: CommissionAllEntry[]): StateOption[] {
  const byState = new Map<number, CommissionAllEntry[]>();
  for (const e of all) {
    const list = byState.get(e.stateId);
    if (list) list.push(e);
    else byState.set(e.stateId, [e]);
  }
  const out: StateOption[] = [];
  for (const [stateId, entries] of byState) {
    if (stateId === 0) continue; // NCDRC (national), not a state
    const mainId = 11000000 + stateId * 10000;
    const main = entries.find((e) => e.commissionId === mainId);
    const fallback = [...entries].sort((a, b) => a.commissionId - b.commissionId)[0];
    out.push({ stateId, name: (main ?? fallback).commissionNameEn });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}