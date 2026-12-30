# CaseTracker

CaseTracker is a fast, installable **Progressive Web App** for tracking legal cases
filed before consumer commissions in India (data from [e-jagriti.gov.in](https://e-jagriti.gov.in)).
It is aimed at advocates, judges, litigants and anyone who needs hearing dates,
case status and commission details in one place.

The project ships with its own backend: Cloudflare **Pages Functions** that proxy
the public e-jagriti APIs (case status, case history, case details, consumer
commissions) behind a clean, cache-first JSON API.

## Features

- **Track cases** by full case number, or build them from a commission picker
  (NCDRC / SCDRC / DCDRC → state → commission/district). Live regex validation,
  one-case-per-second import with per-item status and retry.
- **Dashboard** with Upcoming / Overdue / Closed tabs, search, collapsible
  hearing-date groups, and a calendar view (Day / Week / Month).
- **Case details page** — every field from the upstream report, hearing-history
  timeline (sanitized HTML), action history, force-refresh **Sync** and
  confirmed **Delete**.
- **Export reports** as PDF, Word or Excel: query builder with nested AND/OR
  filter groups, date-range presets, order-by, drag-and-drop column selection
  and ordering, live preview. Settings persist per profile.
- **Optional Google sign-in** — tracked cases sync two-way with the user's
  private Google Drive *app-data* folder, so they follow you across devices.
  Guest cases are migrated into the account on sign-in.
- **Sync audit log** (`/sync-history`) — every sync run and Drive API call,
  recorded on-device only (never uploaded).
- **Installable PWA** — manifest, icons and a Workbox service worker
  (offline app shell; commission master list cached stale-while-revalidate).

## Tech stack

| Layer     | Technology |
|-----------|------------|
| Frontend  | React 19, Vite 6, TypeScript 5.7, Tailwind CSS v4, react-router-dom v6, vite-plugin-pwa (Workbox) |
| Export    | jsPDF + autoTable (PDF), SheetJS/xlsx (Excel), HTML `.doc` (Word) |
| Local DB  | IndexedDB (`casetracker` v1 — `cases`, `commissions` stores) + localStorage (profiles, sync log, settings) |
| Backend   | Cloudflare Pages Functions (plain JS in `functions/`) proxying e-jagriti.gov.in |
| Caching   | Cloudflare D1 (`api_cache` table) — cache-first responses with per-endpoint TTLs |
| Sync      | Google Identity Services (GIS) + Google Drive REST API (appDataFolder scope) |

## Project layout

```
CaseTracker/
├── functions/                  # backend — Cloudflare Pages Functions (proxy API)
│   ├── _shared.js              # shared helpers (not routed — "_" prefix)
│   └── api/
│       ├── case/
│       │   ├── status.js       # POST /api/case/status
│       │   ├── history.js      # POST /api/case/history
│       │   └── details.js      # POST /api/case/details
│       └── commission/
│           ├── all.js          # GET  /api/commission/all
│           └── details.js      # POST /api/commission/details
├── src/                        # frontend (React PWA)
│   ├── pages/                  # LoginPage, HomePage, CaseDetailsPage, ImportPage,
│   │                           #   ExportPage, SyncHistoryPage
│   ├── components/             # Header, TabBar, BackButton, CaseCard, CalendarView,
│   │                           #   ConflictReviewModal, CollapsibleGroup, ConfirmModal
│   └── lib/                    # api, auth (Google GIS), store (IndexedDB),
│                               #   sync (engine), drive (Drive REST client),
│                               #   syncLog (local audit log), exportEngine,
│                               #   exporters, commissions, caseModel, caseNumber,
│                               #   dates, idb, sanitize, config, types,
│                               #   theme, overdueRefresh
├── static/                     # assets copied verbatim into the build
│   ├── console.html            # API test console (served at /console.html)
│   └── icons/                  # PWA icons (⚖️, generated assets — keep in git)
├── public/                     # build output (generated — served by wrangler)
├── db/schema.sql               # D1 cache table (api_cache)
├── index.html  vite.config.ts  tsconfig*.json
├── wrangler.jsonc              # Pages config (name, compatibility date, output dir, D1 binding)
├── API.md                      # full API documentation (schemas, errors, examples)
└── package.json
```

---

## Run locally

### 0. Prerequisites

- **Node.js 18+** (tested on Node 20/26) and npm.
- Internet access — the backend calls the live e-jagriti.gov.in API (it can be
  slow; upstream timeouts are set to 60 s).

### 1. Install dependencies

```bash
npm install
```

### 2. Create the local D1 cache table (one-time)

The backend is cache-first and stores responses in a D1 database. Locally this
is simulated by wrangler; create the table once:

```bash
npx wrangler d1 execute case-tracker-db --local --file=db/schema.sql
```

### 3. Start the app — choose one option

#### Option A — development mode (recommended while coding)

Run **two terminals**:

```bash
npm run dev        # terminal 1: wrangler pages dev (backend API) -> http://127.0.0.1:8788
npm run web        # terminal 2: Vite dev server (frontend)        -> http://localhost:5173
```

Open **http://localhost:5173**. The Vite server proxies `/api/*` to the backend
on port 8788 automatically (hot reload included).

#### Option B — production build (single server)

```bash
npm run build      # compiles the frontend into ./public (tsc + vite + PWA assets)
npm run dev        # wrangler pages dev serves public/ + functions/ -> http://127.0.0.1:8788
```

Open **http://127.0.0.1:8788** — the built app plus the API on one origin.

### 4. (Optional) Test the API directly

A browser test console lives at **`/console.html`** — one card per endpoint,
pre-filled with the example case number `DC/AB1/303/CC/441/2023`, plus a
**Force refresh** checkbox per card:

- Option A: http://localhost:5173/console.html (proxied)
- Option B: http://127.0.0.1:8788/console.html

Or with curl:

```bash
curl -X POST http://127.0.0.1:8788/api/case/status \
  -H "Content-Type: application/json" \
  -d "{\"caseNumber\": \"DC/AB1/303/CC/441/2023\"}"
```

### Google sign-in (optional)

Without configuration the app runs in **guest mode only** (the login page shows a
notice). To enable Google sign-in with Drive sync:

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials) →
   APIs & Services → Credentials, create an **OAuth client ID** of type
   *Web application* with the **Google Identity Services** integration.
2. Add your dev/production origins (e.g. `http://localhost:5173`,
   `https://<your-pages-domain>.pages.dev`) as **authorized JavaScript origins**.
3. The client ID is hardcoded in `src/lib/config.ts` (`GOOGLE_CLIENT_ID`) —
   it is a public identifier, so no env file or secret is needed. Set it to
   your own client ID (or `""` for a guest-only build).
4. Restart the dev server (or rebuild) — the login page now shows the Google button.

Notes:

- The OAuth client needs the `https://www.googleapis.com/auth/drive.appdata`
  scope; synced data is stored in the user's Drive **app-data folder**
  (invisible to the user in Drive) as `casetracker-index.json` plus one JSON
  file per case. Created files explicitly target `parents: ["appDataFolder"]`
  — required by the API for this scope.
- If the OAuth consent screen is in **Testing**, access tokens expire after
  **7 days** and sync shows "Re-sign-in needed" weekly. Publish the app to
  remove this limit.
- The Drive app-data folder is scoped **per OAuth client ID**: switching client
  IDs starts from an empty folder — existing sync data under the old client is
  not visible to the new one.
- If sync shows *Google sign-in expired or Drive access denied*, use the
  **Reconnect** button in the navbar: it revokes the cached token and forces a
  fresh consent screen.

### How sync works

- **Triggers** — on app start (signed in), ~4 s after any local change
  (debounced), on the `online` event, or manually via **Sync now** (navbar
  chip / history page).
- **Algorithm** — always pull → push. Last-write-wins per case using
  `updatedAt`; deletions propagate as tombstones (kept 90 days, then pruned
  locally and in Drive).
- **Guest cases follow you** — cases imported as a guest are copied into the
  account profile on sign-in (once per case), then pushed to Drive.
- **Delete conflicts** — if a case is deleted on one device but edited on
  another afterwards, the local copy is quarantined for review (keep / delete)
  instead of being silently lost or resurrected.
- **Audit log** — every run and every Drive API call is recorded on-device only
  (localStorage, newest 400) and shown at `/sync-history`. No log data is
  uploaded.

---

## Pages

| Route        | Page            | What it does |
|--------------|-----------------|--------------|
| `/login`     | Login           | Google sign-in or continue as guest |
| `/`          | Home dashboard  | Upcoming / Overdue / Closed tabs; Upcoming has list **and** calendar views (Day/Week/Month), search by case number, collapsible date groups |
| `/case?number=…` | Case details | All case fields, hearing-history timeline, action history, **Sync** (force refresh) and **Delete** (with confirmation) |
| `/import`    | Add / Import    | Import cases by number, or by commission picker (NCDRC / SCDRC / DCDRC + state / sub-commission). Live regex validation, one-by-one import with per-item status and retry |
| `/export`    | Export Report   | Query builder (filters, date-range presets, order-by, drag-and-drop column selection & ordering, report title) with live preview; export tracked cases / hearings as **PDF**, **Word** or **Excel**. Settings persist per profile |
| `/sync-history` | Sync & API history | Local-only audit log of every Drive sync run (trigger, outcome, pulled/pushed/deleted counts, duration) and every Drive API call (method, endpoint, HTTP status). "Sync now" and "Clear log" buttons. Navbar: 🕘 History |

## API

Five endpoints proxy the public e-jagriti APIs:

| Method | Path                  | Proxied upstream                              | Request body                                  | Cache key · TTL |
|--------|-----------------------|-----------------------------------------------|-----------------------------------------------|-----------------|
| POST   | `/api/case/status`    | `caseFilingService/v2/getCaseStatus`          | `{ "caseNumber": "DC/AB1/303/CC/441/2023" }`  | `case_status:<CASE_NUMBER>` · 12 h |
| POST   | `/api/case/history`   | `caseFilingService/v2/getCaseDetailForHistoryDashBoard` | `{ "caseNumber": "DC/AB1/303/CC/441/2023" }` | `case_history:<CASE_NUMBER>` · 24 h |
| POST   | `/api/case/details`   | `report/report/case-details`                  | `{ "caseOrReferenceNumber": "DC/AB1/303/CC/441/2023" }` | `case_details:<CASE_OR_REF_NUMBER>` · 24 h |
| GET    | `/api/commission/all` | `master/master/v2/getAllCommission`           | —                                             | `commission_all` · 30 d |
| POST   | `/api/commission/details` | `master/master/v2/getCommissionDetailsByStateId` | `{ "stateId": "27" }`                    | `commission_details:<STATE_ID>` · 30 d |

Full request/response schemas, error handling, and example records:
**[API.md](./API.md)**.

### Response envelope

All endpoints answer with the same envelope used by the upstream API:

```json
{
  "message": "<human-readable description>",
  "status": 200,
  "data": {},
  "error": "false"
}
```

`"error"` is the **string** `"false"` or `"true"`. CaseTracker keeps that envelope
for upstream responses and also uses it for its own errors (400 / 405 / 502 …).

### Caching (D1)

Every endpoint is **cache-first**: successful upstream responses are stored in a
D1 `api_cache` table and served verbatim until they expire. Repeat calls return
in milliseconds instead of hitting the slow e-jagriti upstream. Append
`?refresh=true` (or tick **Force refresh** in the test console) to force a fresh
upstream fetch.

TTLs: case status **12 h**, case history / case details **24 h**, commission
master data **30 d**. Only successful responses (`error == "false"`) are cached.
For case endpoints the expiry is instead taken from a response datetime (e.g.
the next hearing date) when it is in the future, falling back to the TTL above
when it is empty or already passed. Cache keys, schema, and inspection
commands: **[API.md §5](./API.md#5-caching-d1)**.

---

## npm scripts

| Script            | What it does |
|-------------------|--------------|
| `npm run dev`     | `wrangler pages dev` — backend + built frontend on http://127.0.0.1:8788 |
| `npm run web`     | Vite dev server for the frontend (proxies `/api` → :8788) |
| `npm run build`   | `tsc -b && vite build` → outputs to `public/` (includes PWA manifest + service worker) |
| `npm run preview` | Serve the production build locally (Vite, no backend) |
| `npm run deploy`  | `wrangler pages deploy public` — publishes to Cloudflare Pages |

---

## Publish (deploy to Cloudflare Pages)

> **Status: live at https://case-tracker-bc1.pages.dev/ (production branch `main`).**
> To publish changes: `npm run build`, then `npm run deploy`.

Follow these steps when re-creating the setup from scratch (the live resources
below already exist — skip the one-time steps unless rebuilding elsewhere).

### 1. Prerequisites

- A [Cloudflare](https://dash.cloudflare.com) account and `wrangler`
  (already a dev dependency — use `npx wrangler …`).
- Sign in from the CLI once:

```bash
npx wrangler login
```

### 2. Create the production D1 database (one-time)

```bash
npx wrangler d1 create case-tracker-db
```

Copy the `database_id` (a UUID) from the output, then set it as `database_id`
in `wrangler.jsonc`. (The live database `case-tracker-db` is already wired in.)

### 3. Apply the schema to the production database (one-time)

```bash
npx wrangler d1 execute case-tracker-db --remote --file=db/schema.sql
```

### 4. Build

The Google client ID is hardcoded in `src/lib/config.ts` (`GOOGLE_CLIENT_ID`)
— it is a public identifier, so there is nothing to configure at build time.
Make sure your production origin (e.g.
`https://case-tracker-bc1.pages.dev` or your custom domain) is listed as an
**authorized JavaScript origin** on the OAuth client, then:

```bash
npm run build
```

(Set `GOOGLE_CLIENT_ID` to an empty string to publish a guest-only build — no
Google button is shown.)

### 5. Deploy

```bash
npm run deploy      # wrangler pages deploy public
```

wrangler uploads `public/` (the built frontend + service worker) and the
`functions/` directory (the API routes) as a new Pages deployment and prints the
live URL (e.g. `https://case-tracker-bc1.pages.dev`).

### 6. Verify

- Open the deployed URL — the app should load and be installable (PWA prompt).
- Import the example case `DC/AB1/303/CC/441/2023` and check the details page.
- Test the API: `https://<your-domain>/console.html`.
- If Google sign-in is enabled, sign in and confirm sync runs (navbar chip
  turns green / "Synced"; check `/sync-history`).

### Updating a deployment

Repeat step 4 (build) and step 5 (deploy) — each deploy creates a new
immutable version; rollback is possible from the Cloudflare dashboard
(**Workers & Pages → case-tracker → Deployments → Rollback**).

---

## Data & privacy notes

- Case data lives on-device (IndexedDB/localStorage) and, only when you sign in
  with Google, in **your own** Google Drive app-data folder. CaseTracker has no
  server-side user database — the Cloudflare backend only caches public
  e-jagriti responses.
- The sync audit log never leaves the device.
- The Google client ID is hardcoded in `src/lib/config.ts` — it is a public
  identifier. Never commit real secrets (the OAuth client secret is not used
  by this app and must not be added anywhere).