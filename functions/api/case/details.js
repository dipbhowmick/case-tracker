import { createUpstreamRoute, requiredString, CACHE_TTL } from "../../_shared.js";

/**
 * POST /api/case/details
 *
 * Full case details report.
 * Proxies: POST https://e-jagriti.gov.in/services/report/report/case-details
 *
 * Request body: { "caseOrReferenceNumber": "DC/AB1/303/CC/441/2023" }
 * Cache: case_details:<CASE_OR_REF_NUMBER>. Append ?refresh=true to bypass.
 * Expiry: data[0].dtofnexthearing (DD-MM-YYYY) when it is a valid future date,
 *         otherwise fetched_at + 24 h (CACHE_TTL.case_details).
 */

/** Parse a DD-MM-YYYY date string into epoch ms. Returns NaN when unparseable. */
function parseDdMmYyyy(value) {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(value ?? "").trim());
  if (!match) return NaN;
  const [, dd, mm, yyyy] = match;
  const day = Number(dd);
  const month = Number(mm);
  const year = Number(yyyy);
  const t = Date.UTC(year, month - 1, day);
  // Reject impossible dates (Date.UTC would roll them over, e.g. 31-02 -> March).
  const d = new Date(t);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return NaN;
  return t;
}

export const onRequest = createUpstreamRoute({
  method: "POST",
  path: "/services/report/report/case-details",
  extract: (body) => ({ caseOrReferenceNumber: requiredString(body, "caseOrReferenceNumber") }),
  cache: {
    getKey: (payload) => `case_details:${payload.caseOrReferenceNumber.toUpperCase()}`,
    getExpiresAt: (data, now) => {
      const t = Array.isArray(data) && data[0] ? parseDdMmYyyy(data[0].dtofnexthearing) : NaN;
      return Number.isFinite(t) && t > now ? t : now + CACHE_TTL.case_details;
    },
  },
});