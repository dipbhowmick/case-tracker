import { createUpstreamRoute, requiredString, CACHE_TTL } from "../../_shared.js";

/**
 * POST /api/case/status
 *
 * Current status of a case.
 * Proxies: POST https://e-jagriti.gov.in/services/case/caseFilingService/v2/getCaseStatus
 *
 * Request body: { "caseNumber": "DC/AB1/303/CC/441/2023" }
 * Cache: case_status:<CASE_NUMBER>. Append ?refresh=true to bypass.
 * Expiry: data.dateOfNextearing when it is a valid future datetime,
 *         otherwise fetched_at + 12 h (CACHE_TTL.case_status).
 */
export const onRequest = createUpstreamRoute({
  method: "POST",
  path: "/services/case/caseFilingService/v2/getCaseStatus",
  extract: (body) => ({ caseNumber: requiredString(body, "caseNumber") }),
  cache: {
    getKey: (payload) => `case_status:${payload.caseNumber.toUpperCase()}`,
    getExpiresAt: (data, now) => {
      const t = data?.dateOfNextearing ? new Date(data.dateOfNextearing).getTime() : NaN;
      return Number.isFinite(t) && t > now ? t : now + CACHE_TTL.case_status;
    },
  },
});