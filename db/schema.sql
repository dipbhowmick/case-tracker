-- CaseTracker — D1 schema
-- Apply locally with:
--   npx wrangler d1 execute case-tracker-db --local --file=db/schema.sql

-- Generic cache of upstream e-jagriti responses.
-- cache_key format: '<endpoint>' or '<endpoint>:<identifier>'
--   e.g. 'commission_all', 'case_status:DC/AB1/303/CC/441/2023'
CREATE TABLE IF NOT EXISTS api_cache (
  cache_key     TEXT PRIMARY KEY,   -- PRIMARY KEY doubles as the lookup index
  response_json TEXT NOT NULL,      -- full upstream envelope, verbatim
  fetched_at    TEXT NOT NULL,      -- ISO timestamp of the fetch
  expires_at    TEXT NOT NULL       -- absolute expiry: a future response datetime
                                    -- (e.g. next hearing) when the payload has one,
                                    -- otherwise fetched_at + endpoint TTL
);

-- Fast expiry scans (freshness checks / cache cleanup)
CREATE INDEX IF NOT EXISTS idx_cache_expiry ON api_cache(expires_at);