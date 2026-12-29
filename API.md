# CaseTracker API Documentation

Cloudflare Pages Functions that proxy the public [e-jagriti.gov.in](https://e-jagriti.gov.in)
APIs behind a clean JSON interface.

> **Status:** local development only — **nothing has been deployed**.
> All examples below were tested locally against the live upstream API on **2026-12-27**
> using case number `DC/AB1/303/CC/441/2023` and `stateId: "27"`.

---

## Table of contents

1. [Base URL & running locally](#1-base-url--running-locally)
2. [Response envelope](#2-response-envelope)
3. [Endpoints](#3-endpoints)
   - [3.1 Case Status](#31-case-status)
   - [3.2 Case History](#32-case-history)
   - [3.3 Case Details](#33-case-details)
   - [3.4 All Commissions](#34-all-commissions)
   - [3.5 Commission Details](#35-commission-details)
4. [Error responses](#4-error-responses)
5. [Caching (D1)](#5-caching-d1)
6. [Upstream mapping](#6-upstream-mapping)
7. [Test results](#7-test-results)

---

## 1. Base URL & running locally

| Environment | Base URL             |
|-------------|----------------------|
| Local dev   | `http://127.0.0.1:8788` |
| Production  | *not deployed yet*   |

Start the local server:

```bash
npm install
npx wrangler d1 execute case-tracker-db --local --file=db/schema.sql   # one-time: create the cache table
npm run dev        # wrangler pages dev -> http://127.0.0.1:8788
```

A browser test console is served at `http://127.0.0.1:8788/` (one card per endpoint,
pre-filled with the example case number, plus a **Force refresh** checkbox per card).
Every endpoint is cache-first — see [§5 Caching](#5-caching-d1).

No authentication is required. All request/response bodies are JSON
(`Content-Type: application/json`).

---

## 2. Response envelope

Every endpoint — success **and** error — answers with the same envelope used by the
upstream e-jagriti API:

```json
{
  "message": "<human-readable description>",
  "status": 200,
  "data": {},
  "error": "false"
}
```

| Field     | Type    | Description                                                                 |
|-----------|---------|-----------------------------------------------------------------------------|
| `message` | string  | Human-readable description of the outcome.                                   |
| `status`  | number  | Logical status (mirrors the HTTP status in practice).                        |
| `data`    | object / array / null | Payload on success; `null` on error.                            |
| `error`   | string  | **The string** `"false"` on success, `"true"` on error (upstream convention). |

On success, upstream JSON responses are **passed through unchanged**, so `message`/`status`/`data`/`error`
are exactly what e-jagriti returns. CaseTracker's own errors (400/405/502) use the same envelope shape.

---

## 3. Endpoints

### 3.1 Case Status

Current status of a case, including filing information, parties, and the full
hearing history with order text.

| | |
|---|---|
| **Method** | `POST` |
| **Path** | `/api/case/status` |
| **Proxies** | `POST https://e-jagriti.gov.in/services/case/caseFilingService/v2/getCaseStatus` |
| **Cache** | `case_status:<CASE_NUMBER>` · TTL **12 h** · [§5](#5-caching-d1) |

**Request schema**

| Field          | Type   | Required | Description                          |
|----------------|--------|----------|--------------------------------------|
| `caseNumber`   | string | ✅       | Case number, e.g. `DC/AB1/303/CC/441/2023` |

**Example request**

```bash
curl -X POST http://127.0.0.1:8788/api/case/status \
  -H "Content-Type: application/json" \
  -d '{"caseNumber": "DC/AB1/303/CC/441/2023"}'
```

**Example response** *(real record, captured 2026-12-27; `data.caseHearingDetails`
truncated to the first of 15 entries)*

```json
{
  "message": "Case status fetched successfully.",
  "status": 200,
  "data": {
    "caseNumber": "DC/AB1/303/CC/441/2023",
    "fillingReferenceNumber": 100001035444,
    "filedInComissionName": "Rajarhat",
    "caseStage": "ADMIT",
    "caseStageId": 2,
    "caseTypeId": 1,
    "caseFilingDate": "2023-12-19",
    "dateOfNextearing": "2027-04-09T00:00:00.000Z",
    "complainant": "Archana Ghosh, W/o- Subhashis Ghosh",
    "complainantAdvocate": ["Adv Ardhendu Das"],
    "respondent": "Simoco Systems and Infrastructure Solution Limited",
    "respondentAdvocate": [],
    "userName": null,
    "purpose": null,
    "bunchCaseDetails": 0,
    "applicationsFiled": [],
    "attachedIAApplicationsWithReason": null,
    "attachedLowerCourt": [],
    "dailyOrderAvailabilityStatus": null,
    "dateOfCause": null,
    "dateOfInterim": null,
    "dateOfOrderReceipt": null,
    "impungedOrderDate": null,
    "caseHearingDetails": [
      {
        "bunchCaseDetails": 0,
        "caseStage": "REGISTERED",
        "courtRoomHearingId": "26971687",
        "dailyOrderAvailabilityStatus": 2,
        "dailyOrderStatus": true,
        "dateOfHearing": "2024-01-04",
        "dateOfNextHearing": "2024-04-04",
        "hearingSequenceNumber": 1,
        "orderTypeId": 1,
        "proceedingText": "<p style=\"text-align: justify;\">…Order No. 02…</p>"
      }
      /* … 14 more hearing entries … */
    ]
  },
  "error": "false"
}
```

**`data` field reference**

| Field | Type | Description |
|-------|------|-------------|
| `caseNumber` | string | The case number queried. |
| `fillingReferenceNumber` | number | Internal filing reference number. |
| `filedInComissionName` | string | Commission where the case is filed (e.g. `Rajarhat`). |
| `caseStage` / `caseStageId` | string / number | Current case stage (e.g. `ADMIT`). |
| `caseTypeId` | number | Case type identifier. |
| `caseFilingDate` | string | Filing date (`YYYY-MM-DD`). |
| `dateOfNextearing` | string \| null | Next hearing date (ISO 8601). *Note: field name is spelled `dateOfNextearing` upstream.* |
| `complainant` | string | Complainant name(s). |
| `complainantAdvocate` | string[] | Complainant's advocates. |
| `respondent` | string | Respondent name(s). |
| `respondentAdvocate` | string[] | Respondent's advocates. |
| `caseHearingDetails` | object[] | Hearing history, oldest → newest. See below. |
| `applicationsFiled`, `attachedIAApplicationsWithReason`, `attachedLowerCourt` | array / null | Attached applications / lower-court records (often empty). |
| remaining fields | mixed | `purpose`, `userName`, `bunchCaseDetails`, `dateOfCause`, `dateOfInterim`, `dateOfOrderReceipt`, `dailyOrderAvailabilityStatus`, `impungedOrderDate` — mostly `null` for this case. |

**`caseHearingDetails[]` entry**

| Field | Type | Description |
|-------|------|-------------|
| `hearingSequenceNumber` | number | Hearing sequence number. |
| `caseStage` | string | Stage at that hearing (e.g. `REGISTERED`). |
| `courtRoomHearingId` | string | Court-room hearing identifier. |
| `dateOfHearing` | string | Hearing date (`YYYY-MM-DD`). |
| `dateOfNextHearing` | string | Next hearing date (`YYYY-MM-DD`). |
| `proceedingText` | string | Order/proceeding text as **HTML**. |
| `dailyOrderStatus` | boolean | Whether a daily order exists. |
| `dailyOrderAvailabilityStatus` | number | Daily-order availability code. |
| `orderTypeId` | number | Order type identifier. |
| `bunchCaseDetails` | number | Bunch-case flag (0 = no). |

> ⚠️ This endpoint can be slow upstream (responses of 30–60+ seconds have been
> observed). CaseTracker allows **60 s** for upstream calls.

---

### 3.2 Case History

Compact hearing/action history for the history-dashboard view.

| | |
|---|---|
| **Method** | `POST` |
| **Path** | `/api/case/history` |
| **Proxies** | `POST https://e-jagriti.gov.in/services/case/caseFilingService/v2/getCaseDetailForHistoryDashBoard` |
| **Cache** | `case_history:<CASE_NUMBER>` · TTL **24 h** · [§5](#5-caching-d1) |

**Request schema**

| Field          | Type   | Required | Description                         |
|----------------|--------|----------|-------------------------------------|
| `caseNumber`   | string | ✅       | Case number, e.g. `DC/AB1/303/CC/441/2023` |

**Example request**

```bash
curl -X POST http://127.0.0.1:8788/api/case/history \
  -H "Content-Type: application/json" \
  -d '{"caseNumber": "DC/AB1/303/CC/441/2023"}'
```

**Example response** *(real record, captured 2026-12-27; `data` truncated to the
first of 16 entries)*

```json
{
  "message": "History Dashboard Data fetch successfully.",
  "status": 200,
  "data": [
    {
      "slno": 16,
      "actionTaken": "Hearing - 15",
      "courtRoomName": "1",
      "dateOfAction": "2026-12-07T18:30:00.000Z",
      "dateOfNextHearing": "2027-04-08T18:30:00.000Z",
      "filingReferenceNumber": 100001035444,
      "hearingSequence": 215,
      "judgesName": "DHARANI ADHIKARY,MOUMITA CHAKRABORTY"
    }
    /* … 15 more entries … */
  ],
  "error": "false"
}
```

**`data[]` entry**

| Field | Type | Description |
|-------|------|-------------|
| `slno` | number | Serial number (ascending). |
| `actionTaken` | string | Action performed (e.g. `Hearing - 15`). |
| `courtRoomName` | string | Court room number/name. |
| `dateOfAction` | string | Date of the action (ISO 8601). |
| `dateOfNextHearing` | string \| null | Next hearing date (ISO 8601). |
| `filingReferenceNumber` | number | Filing reference number. |
| `hearingSequence` | number | Hearing sequence number. |
| `judgesName` | string | Presiding judge(s), comma-separated. |

---

### 3.3 Case Details

Full case-details report (parties, amounts, admission info, category, dates).

| | |
|---|---|
| **Method** | `POST` |
| **Path** | `/api/case/details` |
| **Proxies** | `POST https://e-jagriti.gov.in/services/report/report/case-details` |
| **Cache** | `case_details:<CASE_OR_REF_NUMBER>` · TTL **24 h** · [§5](#5-caching-d1) |

**Request schema**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `caseOrReferenceNumber` | string | ✅ | Case number **or** filing reference number. |

**Example request**

```bash
curl -X POST http://127.0.0.1:8788/api/case/details \
  -H "Content-Type: application/json" \
  -d '{"caseOrReferenceNumber": "DC/AB1/303/CC/441/2023"}'
```

**Example response** *(real record, captured 2026-12-27)*

```json
{
  "message": "Case details by filing reference number report fetched successfully.",
  "status": 200,
  "data": [
    {
      "filingReferenceNumber": 100001035444,
      "statename": "WEST BENGAL",
      "commissionname": "Rajarhat",
      "masterCase": "DC/AB1/303/CC/441/2023",
      "slaveCase": null,
      "claimAmount": 768094,
      "paidAmount": 0,
      "compensationAmount": 0,
      "previousStateCommissionName": null,
      "previousDistrictCommissionName": null,
      "previousCaseNumber": null,
      "firstOriginalCaseNumber": "",
      "applicationCaseNumber": null,
      "admissionStatusNameEn": "Already admitted",
      "admissionDate": "04-01-2024",
      "caseStageNameEn": "ADMIT",
      "filedBy": null,
      "filingDate": "19-12-2023",
      "dtofnexthearing": "09-04-2027",
      "updatedAt": "10-12-2026",
      "dateOfCause": null,
      "dateOfOrderReceipt": null,
      "impungedOrderdate": null,
      "caseCategoryNameEn": "HOUSING",
      "sourceApplicationTypeid": 1,
      "caseReasonTypeId": null,
      "updateBy": "DIPSHIKHA  KARAR",
      "remarks": "",
      "complainantName": "Archana Ghosh, W/o- Subhashis Ghosh",
      "respondentName": "Simoco Systems and Infrastructure Solution Limited",
      "respondentAdvocateName": null,
      "complainantAdvocateName": "Adv Ardhendu Das"
    }
  ],
  "error": "false"
}
```

**`data[]` entry** — one object per matched case. Key fields:

| Field | Type | Description |
|-------|------|-------------|
| `filingReferenceNumber` | number | Filing reference number. |
| `statename` | string | State (e.g. `WEST BENGAL`). |
| `commissionname` | string | Commission (e.g. `Rajarhat`). |
| `masterCase` | string | Master case number. |
| `slaveCase` | string \| null | Linked slave case, if any. |
| `claimAmount` | number | Claimed amount (INR). |
| `paidAmount` / `compensationAmount` | number | Amounts paid / awarded. |
| `admissionStatusNameEn` | string | Admission status (e.g. `Already admitted`). |
| `admissionDate` / `filingDate` / `dtofnexthearing` / `updatedAt` | string | Dates in `DD-MM-YYYY` format. |
| `caseStageNameEn` | string | Current stage (e.g. `ADMIT`). |
| `caseCategoryNameEn` | string | Case category (e.g. `HOUSING`). |
| `complainantName` / `respondentName` | string | Party names. |
| `complainantAdvocateName` / `respondentAdvocateName` | string \| null | Advocate names. |
| remaining fields | mixed | Transfer/previous-case references, `remarks`, `updateBy`, etc. |

---

### 3.4 All Commissions

Master list of all consumer commissions in India.

| | |
|---|---|
| **Method** | `GET` |
| **Path** | `/api/commission/all` |
| **Proxies** | `GET https://e-jagriti.gov.in/services/master/master/v2/getAllCommission` |
| **Cache** | `commission_all` · TTL **30 d** · [§5](#5-caching-d1) |

**Request schema** — none (no body, no query parameters).

**Example request**

```bash
curl http://127.0.0.1:8788/api/commission/all
```

**Example response** *(real record, captured 2026-12-27; `data` truncated to the
first 3 of 55 entries)*

```json
{
  "message": "Commisions fetched successfully",
  "status": 200,
  "data": [
    { "commissionId": 22270000, "commissionNameEn": "REGIONAL BENCH CHHATRAPATI SAMBHAJINAGAR", "stateId": 27 },
    { "commissionId": 11070000, "commissionNameEn": "DELHI", "stateId": 7 },
    { "commissionId": 11290000, "commissionNameEn": "KARNATAKA", "stateId": 29 }
    /* … 52 more entries … */
  ],
  "error": "false"
}
```

**`data[]` entry**

| Field | Type | Description |
|-------|------|-------------|
| `commissionId` | number | Commission identifier. |
| `commissionNameEn` | string | Commission name. |
| `stateId` | number | State identifier (use with [3.5](#35-commission-details)). |

> Note: the upstream `message` contains the typo `Commisions` — passed through unchanged.

---

### 3.5 Commission Details

Commissions (state bench + district commissions) belonging to one state.

| | |
|---|---|
| **Method** | `POST` |
| **Path** | `/api/commission/details` |
| **Proxies** | `POST https://e-jagriti.gov.in/services/master/master/v2/getCommissionDetailsByStateId` |
| **Cache** | `commission_details:<STATE_ID>` · TTL **30 d** · [§5](#5-caching-d1) |

**Request schema**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `stateId` | string \| number | ✅ | State identifier, e.g. `"27"` (Maharashtra). Numbers are coerced to strings (`27` → `"27"`). |

**Example request**

```bash
curl -X POST http://127.0.0.1:8788/api/commission/details \
  -H "Content-Type: application/json" \
  -d '{"stateId": "27"}'
```

**Example response** *(real record, captured 2026-12-27 for `stateId: "27"`; `data`
truncated to the first 3 of 48 entries)*

```json
{
  "message": "Commission Details fetched successfully",
  "status": 200,
  "data": [
    { "commissionId": 11270000, "commissionNameEn": "MAHARASHTRA", "commissionTypeId": 2, "circuitAdditionBenchStatus": 0, "districtId": 0, "casePrefixText": "SC/27/" },
    { "commissionId": 33270000, "commissionNameEn": "CIRCUIT BENCH NAGPUR", "commissionTypeId": 2, "circuitAdditionBenchStatus": 1, "districtId": 0, "casePrefixText": "SC/CB2/27/" },
    { "commissionId": 66270000, "commissionNameEn": "CIRCUIT BENCH KOHLAPUR", "commissionTypeId": 2, "circuitAdditionBenchStatus": 1, "districtId": 0, "casePrefixText": "SC/CB3/27/" }
    /* … 45 more entries … */
  ],
  "error": "false"
}
```

**`data[]` entry**

| Field | Type | Description |
|-------|------|-------------|
| `commissionId` | number | Commission identifier. |
| `commissionNameEn` | string | Commission name. |
| `commissionTypeId` | number | Commission type identifier. |
| `circuitAdditionBenchStatus` | number | 0 = state commission, 1 = circuit/additional bench. |
| `districtId` | number | District identifier (0 for state/circuit benches). |
| `casePrefixText` | string | Case-number prefix used by this commission (e.g. `SC/27/`). |

---

## 4. Error responses

CaseTracker validates input before calling upstream and normalizes its own failures
into the standard envelope.

| HTTP status | When | `error` |
|-------------|------|---------|
| `400` | Missing/invalid request body or required field | `"true"` |
| `405` | Wrong HTTP method (e.g. `GET` on a `POST` route) | `"true"` |
| `502` | Upstream unreachable, timed out (> 60 s), or returned non-JSON | `"true"` |
| upstream's own status | Upstream answered with JSON (even an error envelope) — passed through unchanged | as returned |

**Examples** *(captured from the local server)*

```jsonc
// 400 — missing required field (POST /api/case/status with {})
{ "message": "Field 'caseNumber' is required and must be a non-empty string.",
  "status": 400, "data": null, "error": "true" }

// 400 — malformed JSON body
{ "message": "Request body must be a valid JSON object.",
  "status": 400, "data": null, "error": "true" }

// 405 — wrong method (GET /api/case/status)
{ "message": "Method GET not allowed on this endpoint. Use POST.",
  "status": 405, "data": null, "error": "true" }

// 502 — upstream timeout / unreachable
{ "message": "Unable to reach the upstream API: timed out after 60s.",
  "status": 502, "data": null, "error": "true" }
```

---

## 5. Caching (D1)

Every endpoint is **cache-first**, backed by a Cloudflare **D1** database (local
simulation via `wrangler pages dev` — nothing is deployed). A cached response is
returned **verbatim**, so clients cannot tell a cache hit from a live upstream call.

**Behaviour**

- First call for a key → fetch upstream, store the response, return it.
- Later calls within the TTL → served from cache in milliseconds (matters most for
  `/api/case/status`, whose upstream can take 30–60 s).
- `?refresh=true` query parameter → skips the cache read, forces a fresh upstream
  fetch, and **overwrites** the stored row.
- Only **successful** responses are cached: upstream HTTP 200 **and** envelope
  `"error": "false"`. Errors (400 / 405 / 502 and upstream error envelopes) are
  never stored, so a failure never sticks.
- Case numbers are normalized in cache keys (trim + uppercase): a request for
  `dc/ab1/303/cc/441/2023` hits the same row as `DC/AB1/303/CC/441/2023`.

**Expiry policy (`expires_at`)**

Each route supplies its expiry via a `getExpiresAt(data, now)` lambda that returns
an **absolute** expiry timestamp:

| Route | Primary expiry | Fallback (when primary is empty / unparseable / in the past) |
|-------|----------------|--------------------------------------------------------------|
| `POST /api/case/status` | `data.dateOfNextearing` | `fetched_at` + 12 h |
| `POST /api/case/history` | latest future `data[].dateOfNextHearing` | `fetched_at` + 24 h |
| `POST /api/case/details` | `data[0].dtofnexthearing` (`DD-MM-YYYY`) | `fetched_at` + 24 h |
| `GET /api/commission/all` | — (master data, no dates) | `fetched_at` + 30 d |
| `POST /api/commission/details` | — (master data, no dates) | `fetched_at` + 30 d |

If the lambda ever returns something that is not a finite future timestamp, the
response is **not cached** (a bogus expiry is never stored). Note the practical
consequence: for cases whose next hearing is far in the future, the cache row
stays fresh until that date — `?refresh=true` remains the way to force a re-fetch.

**Cache keys & TTL**

| Route | `cache_key` | Fallback TTL |
|-------|-------------|--------------|
| `POST /api/case/status` | `case_status:<CASE_NUMBER>` | 12 h |
| `POST /api/case/history` | `case_history:<CASE_NUMBER>` | 24 h |
| `POST /api/case/details` | `case_details:<CASE_OR_REF_NUMBER>` | 24 h |
| `GET /api/commission/all` | `commission_all` | 30 d |
| `POST /api/commission/details` | `commission_details:<STATE_ID>` | 30 d |

Example key: `case_status:DC/AB1/303/CC/441/2023`

**Force refresh**

```bash
curl "http://127.0.0.1:8788/api/commission/all?refresh=true"
```

The test console has a **Force refresh** checkbox on every card that appends `?refresh=true`.

**Schema** ([`db/schema.sql`](./db/schema.sql))

```sql
CREATE TABLE IF NOT EXISTS api_cache (
  cache_key     TEXT PRIMARY KEY,   -- doubles as the lookup index
  response_json TEXT NOT NULL,      -- full upstream envelope, verbatim
  fetched_at    TEXT NOT NULL,      -- ISO timestamp of the fetch
  expires_at    TEXT NOT NULL       -- absolute expiry: a future response datetime
                                    -- (e.g. next hearing) when the payload has one,
                                    -- otherwise fetched_at + endpoint TTL
);

CREATE INDEX IF NOT EXISTS idx_cache_expiry ON api_cache(expires_at);
```

**Inspect the local cache**

```bash
npx wrangler d1 execute case-tracker-db --local \
  --command "SELECT cache_key, fetched_at, expires_at FROM api_cache"
```

---

## 6. Upstream mapping

| CaseTracker route | Method | Upstream endpoint | Request body sent upstream |
|-------------------|--------|-------------------|----------------------------|
| `/api/case/status` | POST | `…/caseFilingService/v2/getCaseStatus` | `{ "caseNumber" }` |
| `/api/case/history` | POST | `…/caseFilingService/v2/getCaseDetailForHistoryDashBoard` | `{ "caseNumber" }` |
| `/api/case/details` | POST | `…/report/report/case-details` | `{ "caseOrReferenceNumber" }` |
| `/api/commission/all` | GET | `…/master/master/v2/getAllCommission` | — |
| `/api/commission/details` | POST | `…/master/master/v2/getCommissionDetailsByStateId` | `{ "stateId" }` |

All upstream calls go to `https://e-jagriti.gov.in`. CaseTracker sends browser-like
headers (`User-Agent`, `Accept`, `Origin`, `Referer`) and a 60-second timeout.
Upstream JSON responses are passed through byte-for-byte.

---

## 7. Test results

Tested locally on **2026-12-27** with `wrangler pages dev` (wrangler 4.177.0),
using **only** case number `DC/AB1/303/CC/441/2023` and `stateId: "27"`.

| # | Test | Result |
|---|------|--------|
| 1 | `POST /api/case/status` — valid case number | ✅ 200, real data (15 hearings). *First attempt timed out at 30 s; timeout raised to 60 s, subsequent calls succeed.* |
| 2 | `POST /api/case/history` — valid case number | ✅ 200, 16 history entries |
| 3 | `POST /api/case/details` — `caseOrReferenceNumber` | ✅ 200, 1 case record |
| 4 | `GET /api/commission/all` | ✅ 200, 55 commissions |
| 5 | `POST /api/commission/details` — `stateId: "27"` | ✅ 200, 48 commissions |
| 6 | `POST /api/case/details` — lowercase `dc/ab1/303/cc/441/2023` | ✅ 200 — same cache row as uppercase (key normalization) |
| 7 | `POST /api/commission/details` — numeric `stateId: 27` | ✅ 200 (coerced to `"27"`) |
| 8 | `POST /api/case/status` — missing `caseNumber` | ✅ 400 envelope |
| 9 | `POST /api/case/status` — malformed JSON | ✅ 400 envelope |
| 10 | `POST /api/commission/details` — missing `stateId` | ✅ 400 envelope |
| 11 | `GET /api/case/status` (wrong method) | ✅ 405 envelope |
| 12 | `GET /` (static test console) | ✅ 200 |

**Cache tests** (same day, local D1):

| # | Test | Result |
|---|------|--------|
| 13 | `GET /api/commission/all` — miss → hit | ✅ first call 209 ms (upstream), second 15 ms — byte-identical envelope, `fetched_at` unchanged |
| 14 | `GET /api/commission/all?refresh=true` | ✅ 222 ms (re-fetched upstream), cache row overwritten with new `fetched_at`/`expires_at` |
| 15 | Expired row (`expires_at` manually set to the past) | ✅ endpoint re-fetched upstream and recomputed `expires_at` (+30 d) |
| 16 | `POST /api/case/status` with `{}` (400) | ✅ no `api_cache` row written — errors are never cached |
| 17 | `POST /api/case/status` — miss → hit | ✅ 232 ms then 8 ms — byte-identical |
| 18 | TTL correctness | ✅ `case_status` +12 h, `case_details` +24 h, `commission_all` +30 d |