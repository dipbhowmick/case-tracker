import { createUpstreamRoute, requiredString, CACHE_TTL } from "../../_shared.js";

/**
 * POST /api/case/history
 *
 * Case history (for the history dashboard view).
 * Proxies: POST https://e-jagriti.gov.in/services/case/caseFilingService/v2/getCaseDetailForHistoryDashBoard
 *
 * Request body: { "caseNumber": "DC/AB1/303/CC/441/2023" }
 * Cache: case_history:<CASE_NUMBER>. Append ?refresh=true to bypass.
 * Expiry: the latest future data[].dateOfNextHearing across all history rows,
 *         otherwise fetched_at + 24 h (CACHE_TTL.case_history).
 */
export const onRequest = createUpstreamRoute({
  method: "POST",
  path: "/services/case/caseFilingService/v2/getCaseDetailForHistoryDashBoard",
  extract: (body) => ({ caseNumber: requiredString(body, "caseNumber") }),
  cache: {
    getKey: (payload) => `case_history:${payload.caseNumber.toUpperCase()}`,
    getExpiresAt: (data, now) => {
      let max = -Infinity;
      for (const row of Array.isArray(data) ? data : []) {
        const t = row?.dateOfNextHearing ? new Date(row.dateOfNextHearing).getTime() : NaN;
        if (Number.isFinite(t) && t > max) max = t;
      }
      return Number.isFinite(max) && max > now ? max : now + CACHE_TTL.case_history;
    },
  },
});