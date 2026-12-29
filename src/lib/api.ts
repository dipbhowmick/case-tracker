/**
 * Typed client for the CaseTracker backend (Cloudflare Pages Functions).
 * The backend is same-origin (served from the same Pages deployment) and
 * always answers with the envelope { message, status, data, error } where
 * `error` is the STRING "false" | "true".
 */
import { getCurrentActivityId, recordApiCall } from "./syncLog";
import type {
  CaseDetailsRow,
  CaseStatusData,
  CommissionAllEntry,
  CommissionDetailEntry,
  HistoryEntry,
} from "./types";

export class ApiError extends Error {
  /** HTTP status, or undefined for network failures / non-JSON responses. */
  httpStatus?: number;
  constructor(message: string, httpStatus?: number) {
    super(message);
    this.name = "ApiError";
    this.httpStatus = httpStatus;
  }
}

interface Envelope<T> {
  message: string;
  status: number;
  data: T | null;
  error: string;
}

async function call<T>(
  path: string,
  opts: { method?: "GET" | "POST"; body?: unknown; refresh?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = "GET", body, refresh, signal } = opts;
  const url = refresh ? `${path}?refresh=true` : path;
  // Audit-log tag: case-API calls are grouped under the activity that caused
  // them (import batch / case refresh / commission lookup), see syncLog.ts.
  const activityId = getCurrentActivityId() ?? undefined;
  const t0 = Date.now();
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
    recordApiCall({
      method,
      endpoint: path.split("?")[0],
      status: res.status,
      durationMs: Date.now() - t0,
      activityId,
    });
  } catch (err) {
    recordApiCall({
      method,
      endpoint: path.split("?")[0],
      status: 0,
      durationMs: Date.now() - t0,
      error: err instanceof Error ? err.message : String(err),
      activityId,
    });
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Network error — could not reach the CaseTracker API.");
  }

  let env: Envelope<T>;
  try {
    env = (await res.json()) as Envelope<T>;
  } catch {
    throw new ApiError(`Server returned a non-JSON response (HTTP ${res.status}).`, res.status);
  }

  if (env.error === "true" || !res.ok) {
    throw new ApiError(env.message || `Request failed (HTTP ${res.status}).`, res.status);
  }
  if (env.data === null || env.data === undefined) {
    throw new ApiError(env.message || "Empty response from the API.");
  }
  return env.data;
}

export const api = {
  /** Current status of a case (also contains the full hearing history). */
  caseStatus(caseNumber: string, refresh = false): Promise<CaseStatusData> {
    return call<CaseStatusData>("/api/case/status", {
      method: "POST",
      body: { caseNumber },
      refresh,
    });
  },

  /** Compact action/hearing history dashboard rows. */
  caseHistory(caseNumber: string, refresh = false): Promise<HistoryEntry[]> {
    return call<HistoryEntry[]>("/api/case/history", {
      method: "POST",
      body: { caseNumber },
      refresh,
    });
  },

  /** Full case-details report (parties, amounts, admission info, …). */
  caseDetails(caseOrReferenceNumber: string, refresh = false): Promise<CaseDetailsRow[]> {
    return call<CaseDetailsRow[]>("/api/case/details", {
      method: "POST",
      body: { caseOrReferenceNumber },
      refresh,
    });
  },

  /** Master list of all commissions (one call — used by the 3-month rule). */
  commissionAll(refresh = false): Promise<CommissionAllEntry[]> {
    return call<CommissionAllEntry[]>("/api/commission/all", { refresh });
  },

  /** Commissions (state/circuit benches + districts) for one state. */
  commissionDetails(stateId: string | number, refresh = false): Promise<CommissionDetailEntry[]> {
    return call<CommissionDetailEntry[]>("/api/commission/details", {
      method: "POST",
      body: { stateId: String(stateId) },
      refresh,
    });
  },
};

/** Short, UI-friendly error message for import failure lists. */
export function shortErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const msg = err.message.length > 90 ? `${err.message.slice(0, 90)}…` : err.message;
    return err.httpStatus ? `${msg} (HTTP ${err.httpStatus})` : msg;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > 90 ? `${msg.slice(0, 90)}…` : msg;
}