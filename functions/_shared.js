/**
 * CaseTracker — shared helpers for Pages Functions.
 *
 * Every route proxies a public e-jagriti.gov.in API and answers with the
 * standard envelope:
 *
 *   { "message": "<string>", "status": <number>, "data": <object>, "error": "false" | "true" }
 *
 * Note: "error" is the STRING "false" or "true" (same convention as upstream).
 *
 * Files whose names start with "_" are never routed — they exist only to be
 * imported by the route files under functions/api/.
 */

export const UPSTREAM_BASE = "https://e-jagriti.gov.in";

/** Timeout for upstream calls, in milliseconds. (e-jagriti can be slow — some
 *  responses have been observed taking well over 60 seconds.) */
export const UPSTREAM_TIMEOUT_MS = 60000;

/** Cache TTL per endpoint, in milliseconds — the FALLBACK expiry policy for
 *  api_cache.expires_at, used by each route's `getExpiresAt` lambda when the
 *  upstream response carries no usable future datetime. */
export const CACHE_TTL = {
  case_status: 24 * 60 * 60 * 1000,             // 12 hours
  case_history: 24 * 60 * 60 * 1000,            // 24 hours
  case_details: 24 * 60 * 60 * 1000,            // 24 hours
  commission_all: 30 * 24 * 60 * 60 * 1000,     // 30 days
  commission_details: 30 * 24 * 60 * 60 * 1000, // 30 days
};

/** Thrown by request-body extractors; converted into a 400 envelope response. */
export class ValidationError extends Error {}

/**
 * Read a required non-empty string field from a parsed body.
 * Numbers are coerced to strings (e.g. stateId: 27 -> "27").
 */
export function requiredString(body, field) {
  const value = body[field];
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  throw new ValidationError(`Field '${field}' is required and must be a non-empty string.`);
}

/** JSON response in the standard { message, status, data, error } envelope. */
export function jsonEnvelope({ message, status, data = null, error = "false" }, httpStatus = status) {
  return new Response(JSON.stringify({ message, status, data, error }), {
    status: httpStatus,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/** 400 response for invalid client input. */
export function badRequest(message) {
  return jsonEnvelope({ message, status: 400, error: "true" }, 400);
}

/** 5xx response when the upstream API cannot be reached or misbehaves. */
export function gatewayError(message, httpStatus = 502) {
  return jsonEnvelope({ message, status: httpStatus, error: "true" }, httpStatus);
}

/** 405 response when the HTTP method does not match the route. */
export function methodNotAllowed(method, allowed) {
  return jsonEnvelope(
    { message: `Method ${method} not allowed on this endpoint. Use ${allowed}.`, status: 405, error: "true" },
    405,
  );
}

/** Read a fresh (unexpired) cached response from D1. Returns the stored JSON string, or null. */
export async function getCached(env, cacheKey) {
  const row = await env.DB
    .prepare("SELECT response_json, expires_at FROM api_cache WHERE cache_key = ?")
    .bind(cacheKey)
    .first();
  if (!row || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return row.response_json;
}

/** Store (upsert) a response in the D1 cache. `expiresAtMs` is an ABSOLUTE
 *  expiry timestamp (epoch ms), computed by the route's getExpiresAt lambda. */
export async function setCache(env, cacheKey, responseJson, expiresAtMs) {
  const now = Date.now();
  await env.DB
    .prepare(
      "INSERT OR REPLACE INTO api_cache (cache_key, response_json, fetched_at, expires_at) VALUES (?, ?, ?, ?)",
    )
    .bind(cacheKey, responseJson, new Date(now).toISOString(), new Date(expiresAtMs).toISOString())
    .run();
}

/** Safely parse a JSON request body. Returns null when the body is missing/invalid/not an object. */
export async function readJsonBody(request) {
  try {
    const body = await request.json();
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    return body;
  } catch {
    return null;
  }
}

/**
 * Call the upstream e-jagriti API.
 * @returns {Promise<{status: number, text: string, isJSON: boolean}>}
 */
export async function callUpstream(path, { method = "POST", body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const headers = {
      Accept: "application/json, text/plain, */*",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Origin: UPSTREAM_BASE,
      Referer: `${UPSTREAM_BASE}/`,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await fetch(`${UPSTREAM_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const text = await response.text();
    let isJSON = false;
    try {
      JSON.parse(text);
      isJSON = true;
    } catch {
      // Upstream returned non-JSON (HTML error page, empty body, etc.)
    }
    return { status: response.status, text, isJSON };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build an `onRequest` handler that forwards to the upstream API and passes
 * the upstream JSON response through to the client.
 *
 * When `cache` is configured the route is cache-first (D1 `api_cache` table):
 *  - a fresh (unexpired) row is returned verbatim, indistinguishable from a live call;
 *  - otherwise the upstream is called and successful responses are stored;
 *  - `?refresh=true` skips the cache read and overwrites the row.
 * Only responses that are HTTP 200 AND envelope `error == "false"` are cached.
 *
 * @param {object} options
 * @param {"GET"|"POST"} options.method   HTTP method this route accepts.
 * @param {string} options.path           Upstream path, e.g. "/services/case/...".
 * @param {Function} [options.extract]    POST only: (parsedBody) => object sent upstream.
 *                                        Throw ValidationError for invalid input.
 * @param {object} [options.cache]        Cache config: { getKey, getExpiresAt }.
 *                                        getKey(payload)            -> full cache_key string
 *                                                                      e.g. "case_status:DC/AB1/...".
 *                                        getExpiresAt(data, nowMs)  -> ABSOLUTE expiry (epoch ms).
 *                                        Receives the envelope's `data` payload; the lambda
 *                                        returns a future response datetime (e.g. next hearing)
 *                                        when available, otherwise its own fallback such as
 *                                        `now + CACHE_TTL.<endpoint>`. If it returns a value
 *                                        that is not a finite future timestamp, the response
 *                                        is not cached (never cached with a bogus expiry).
 */
export function createUpstreamRoute({ method, path, extract, cache }) {
  return async function onRequest({ request, env }) {
    if (request.method !== method) return methodNotAllowed(request.method, method);

    let payload;
    if (method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return badRequest("Request body must be a valid JSON object.");
      try {
        payload = extract ? extract(body) : {};
      } catch (err) {
        if (err instanceof ValidationError) return badRequest(err.message);
        throw err;
      }
    }

    const d1 = env && env.DB; // binding missing -> cache silently disabled
    const refresh = new URL(request.url).searchParams.get("refresh") === "true";
    const cacheKey = cache ? cache.getKey(payload) : null;

    // Serve from cache when fresh (unless ?refresh=true).
    if (cacheKey && d1 && !refresh) {
      const cached = await getCached(env, cacheKey);
      if (cached) {
        return new Response(cached, {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
    }

    let upstreamResult;
    try {
      upstreamResult = await callUpstream(path, { method, body: payload });
    } catch (err) {
      const reason =
        err.name === "AbortError"
          ? `timed out after ${UPSTREAM_TIMEOUT_MS / 1000}s`
          : err.message || "unknown error";
      return gatewayError(`Unable to reach the upstream API: ${reason}.`);
    }

    if (!upstreamResult.isJSON) {
      const snippet = upstreamResult.text ? upstreamResult.text.slice(0, 200) : "empty response";
      return gatewayError(`Upstream returned a non-JSON response (HTTP ${upstreamResult.status}): ${snippet}`);
    }

    // Cache successful responses only (HTTP 200 + envelope error == "false").
    // Best-effort: a cache write failure must never fail the request.
    if (cacheKey && d1 && upstreamResult.status === 200) {
      try {
        const body = JSON.parse(upstreamResult.text);
        if (body.error === "false") {
          const expiresAt = cache.getExpiresAt(body.data, Date.now());
          // Guard: only cache when the route returned a valid future expiry.
          if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
            await setCache(env, cacheKey, upstreamResult.text, expiresAt);
          }
        }
      } catch {
        // ignore cache write errors
      }
    }

    // Upstream answered with JSON in the standard envelope — pass it through unchanged.
    return new Response(upstreamResult.text, {
      status: upstreamResult.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  };
}