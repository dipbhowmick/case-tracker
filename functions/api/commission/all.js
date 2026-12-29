import { createUpstreamRoute, CACHE_TTL } from "../../_shared.js";

/**
 * GET /api/commission/all
 *
 * Master list of all consumer commissions.
 * Proxies: GET https://e-jagriti.gov.in/services/master/master/v2/getAllCommission
 *
 * No request body.
 * Cache: commission_all. Append ?refresh=true to bypass.
 * Expiry: master data carries no response datetime — fixed fetched_at + 30 d.
 */
export const onRequest = createUpstreamRoute({
  method: "GET",
  path: "/services/master/master/v2/getAllCommission",
  cache: {
    getKey: () => "commission_all",
    getExpiresAt: (_data, now) => now + CACHE_TTL.commission_all,
  },
});