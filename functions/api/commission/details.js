import { createUpstreamRoute, requiredString, CACHE_TTL } from "../../_shared.js";

/**
 * POST /api/commission/details
 *
 * Commission details for a given state.
 * Proxies: POST https://e-jagriti.gov.in/services/master/master/v2/getCommissionDetailsByStateId
 *
 * Request body: { "stateId": "27" }
 * (Numbers are accepted and coerced to strings, e.g. 27 -> "27".)
 * Cache: commission_details:<STATE_ID>. Append ?refresh=true to bypass.
 * Expiry: master data carries no response datetime — fixed fetched_at + 30 d.
 */
export const onRequest = createUpstreamRoute({
  method: "POST",
  path: "/services/master/master/v2/getCommissionDetailsByStateId",
  extract: (body) => ({ stateId: requiredString(body, "stateId") }),
  cache: {
    getKey: (payload) => `commission_details:${payload.stateId}`,
    getExpiresAt: (_data, now) => now + CACHE_TTL.commission_details,
  },
});