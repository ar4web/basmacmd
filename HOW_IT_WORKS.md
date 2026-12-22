# How Basmat Works

Basmat is a full-stack workforce, payroll, attendance, compliance, and expense command center for Saudi operations. It uses a single React + TypeScript frontend (`src/`) talking to serverless REST endpoints (`api/`), and runs either **offline locally** against a JSON-file Supabase emulator (`dev/`) or **in production** on Vercel + Supabase.

---

## 1. High-Level Architecture

```text
Browser (React 19 + Vite + Tailwind 4)
  │
  │  fetch('/api/...')  +  automatic latency sampling → POST /api/perf
  ▼
API Layer (api/*.js — Express/Vercel handler signature)
  ├── Local Dev:  Vite proxies /api → http://127.0.0.1:8787 (dev/server.mjs)
  │               dev/hooks.mjs swaps @supabase/supabase-js → dev/supabase-local.mjs
  │               Data persisted in .data/db.json (auto-seeded from scripts/seed-data.json)
  │
  └── Production: Vercel serves dist/ + SPA rewrites (vercel.json)
                  api/*.js runs as serverless functions
                  api/db-client.js connects to real Supabase via env vars
```

### Why the same API code works in both modes
- Every endpoint in `api/` uses the same handler signature: `export default async function handler(req, res)`.
- `dev/register.mjs` installs a Node module-resolve hook (`dev/hooks.mjs`) that transparently redirects imports of `@supabase/supabase-js` to `dev/supabase-local.mjs`.
- `dev/server.mjs` auto-discovers every `api/*.js` file (excluding `_`-prefixed helpers, `db-client.js`, and `db-wake.js`) and mounts it at `/api/<name>` — plus a `/api/health` route.
- `vite.config.ts` proxies `/api` to `VITE_DEMO_API_URL` (`http://127.0.0.1:8787`) when `VITE_DEMO_MODE=1` in `.env`.

---

## 2. Running the App

```bash
npm install        # install dependencies
npm run dev:local  # starts local API emulator (8787) + Vite (5173)
```

Open `http://localhost:5173`. On first start, `.data/db.json` is automatically seeded with demo data from `scripts/seed-data.json` (5 worksites, 120 employees, 1,411 timesheets, 211 expenses, 5 settings).

| Script | What it does |
|---|---|
| `npm run dev:local` | Starts both `dev/server.mjs` (port `8787`) and Vite (port `5173`) |
| `npm run dev:api` | Runs only the local API emulator on port `8787` |
| `npm run dev` | Runs only Vite (note: `/api/*` fails without `dev:api`) |
| `npm run build` | Runs `tsc -b && vite build` into `dist/` |
| `npm run lint` | Runs ESLint across `**/*.{ts,tsx}` |
| `npm run smoke` | Spins up an isolated API check across all endpoints + CRUD round-trip |
| `npm run db:seed` | Resets and reseeds `.data/db.json` (`--reset`) |
| `npm run db:reset` | Deletes `.data/` (auto-reseeded on next start) |
| `npm run templates` | Regenerates blank Excel templates in `data/templates/` |

---

## 3. Data Model (5 Core Tables + 2 Operational Tables)

| Table | Purpose |
|---|---|
| `worksites` | Site definitions & payroll rules (`pay_period_days`, `hours_per_day`, `timesheet_format`, `absent_treatment`, `pay_method`, `overtime_multiplier`, `status`) |
| `employees` | Master registry (`emp_no`, `name`, `iqama`, `iqama_expiry`, `worksite_id`, `work_status`, `nationality`, `bank`, `iban`, `base_salary`, `insurance_policy`, `insurance_expiry`, etc.) |
| `timesheets` | One row per employee per month (`year`, `month`, `days[]`, computed totals/pay, `deductions`, `status`: `Draft` / `Approved` / `Paid`) |
| `expenses` | Expense ledger (`expense_date`, `category`, `vendor`, `amount`, `worksite_id`, `payment_method`, `reference`, `status`) |
| `settings` | Key/value config (`company_name`, `currency`, `reporting_year`, `reporting_month`, `monthly_expense_budget`) |
| `sync_files` | Fingerprint log for imported Excel files (`Synced`, `Updated`, `No changes`, `Failed`) |
| `perf_logs` | API latency & status samples powering the health score on `/sync` |

---

## 4. API Endpoints (`api/`)

| Endpoint | Methods | Responsibility |
|---|---|---|
| `/api/dashboard` | `GET` | Filter-aware KPIs, 12-month trend, worksite rankings, nationality mix, compliance buckets, attendance heatmap, waterfall, watchlist, top absentees, and expense breakdown |
| `/api/employees` | `GET`, `POST`, `PUT`, `DELETE` | Employee registry CRUD; auto-generates `ALM-####` IDs, validates 10-digit IQAMA, creates a zeroed `Draft` timesheet row for the active reporting period on `POST`, and deletes matching timesheets on `DELETE` |
| `/api/timesheets` | `GET`, `POST`, `PUT`, `DELETE` | Monthly register CRUD; recomputes payroll totals on day-grid or deduction edits, and supports bulk status transitions (`Draft` → `Approved` → `Paid`) via `{ ids, status }` |
| `/api/expenses` | `GET`, `POST`, `PUT`, `DELETE` | Expense ledger CRUD with auto-generated references (`EXP-YYYYMM-####`) |
| `/api/worksites` | `GET`, `POST`, `PUT`, `DELETE` | Worksite payroll-rule CRUD |
| `/api/import` | `POST` | Batch upsert engine (up to 1,500 rows/call) for `employees`, `timesheets`, and `expenses` |
| `/api/sync-files` | `GET`, `POST`, `DELETE` | Tracks file fingerprints and row counts to detect updates across re-imports |
| `/api/perf` | `GET`, `POST` | Fire-and-forget latency logging (`POST`) and 24h endpoint metrics / health score (`GET`) |
| `/api/notifications` | `GET` | Returns IQAMA & insurance expiry alerts due within 30 days (excluding `Terminated`) |
| `/api/footer-stats` | `GET` | Lightweight count-only aggregates for the fixed app-shell footer |
| `/api/settings` | `GET`, `PUT` | Reads and updates key/value app settings |

> In local mode, `GET /api/health` is also exposed by `dev/server.mjs` and lists all discovered routes.

---

## 5. Payroll Calculation Engine (`api/_calc.js`)

Every timesheet edit and Excel import runs through `computeTimesheet(days, emp, ws, deductions)`:

1. **Rates**
   - `daily = base_salary / pay_period_days` (default `26`)
   - `hourly = daily / hours_per_day` (default `8`)
   - `expected = min(pay_period_days, daysInMonth)`
   - `absenceFactor = { Unpaid: 0, "Half Pay": 0.5, "Full Pay": 1 }[absent_treatment]`
2. **Scanning the `days[]` array** (blank / `null` / `'A'` are skipped)
   - `'P'` or `timesheet_format === 'Direct Days'` → `+1` present day, `+hours_per_day` hours
   - Numeric hours `h > 0` → `+1` present day, `+h` hours, and `max(0, h - hours_per_day)` overtime hours
3. **Totals & Pay**
   - `absent = max(0, expected - present)`
   - `paidDays = present + absenceFactor * absent`
   - If `pay_method === 'Hourly Rate'`: `gross = (totalHours - otHours + absenceFactor * absent * std) * hourly`
   - Otherwise (`Daily Rate`): `gross = paidDays * daily`
   - `otPay = otHours * hourly * overtime_multiplier` (default `1.5`)
   - `netPay = gross + otPay - deductions`

All values are rounded cleanly (1 decimal for hours/paid days, 2 decimals for currency).

---

## 6. Frontend Structure & Pages (`src/`)

### App Shell & Shared State
- **`src/context/AppContext.tsx` & `src/context/appContextStore.ts`** — Global state (`AppProvider` / `useApp`): active reporting period (`year`, `month`), filters (`worksite`, `nationality`, `status`), company `settings`, `sidebarOpen` / `sidebarCollapsed`, toast notifications, and user-configurable `rules`.
  - Persisted browser keys (kept under `almanar.*` for compatibility):
    - `almanar.theme` — dark/light mode (`'dark'` / `'light'`)
    - `almanar.period` — active `{ year, month }`
    - `almanar.sidebar` — collapsed rail state (`'1'` / `'0'`)
    - `almanar.rules` — Rule Setup toggles & thresholds
    - `almanar.marks.<year>-<month>-<wsId>` — cell/name highlighter marks on Timesheet
- **`src/components/layout/AppLayout.tsx`** — Renders the sidebar, topbar, routed page content, and the live **page-wise footer** (refreshes every 60s when `footerRefresh` is enabled).
- **`src/components/layout/Sidebar.tsx`** — Collapsible navigation rail + live IQAMA/insurance **Alert Panel** (polls `/api/notifications` every 60s).
- **`src/components/layout/Topbar.tsx`** — Current path display, debounced global employee search (navigates to `/employees?q=...`), sidebar collapse toggle, and theme switch.
- **`src/lib/api.ts`** — `apiGet`, `apiSend`, and `useApi` helpers. Every request (except `/api/perf`) automatically logs its duration and success status to `POST /api/perf`.

### Routes (`src/App.tsx`)
| Route | Page | What it does |
|---|---|---|
| `/` | `Dashboard` | Command Center KPIs, payroll trend, waterfall, worksite cost rankings, nationality mix, and watchlists |
| `/employees` | `Employees` | Search/filter registry, CSV export, profile drawer with pay history, and create/edit/delete modals |
| `/timesheet` | `Timesheet` | Editable day grid per worksite, rule-audit flags, hold/release frozen name column, and cell highlighter marks |
| `/attendance` | `Attendance` | Daily presence heatmap, absence cost, and per-site attendance discipline |
| `/compliance` | `Compliance` | IQAMA & insurance expiry boards bucketed by critical/warning windows with renewal actions |
| `/payroll` | `Payroll` | Salary register with `Draft` → `Approved` → `Paid` workflow, charts, and individual payslip drawer |
| `/expenses` | `Expenses` | Expense ledger, category breakdown, monthly trend, budget utilization, and approval workflow |
| `/worksites` | `Worksites` | Worksite cards showing pay rules, cost share, and ranked summary |
| `/import` | `ImportCenter` *(lazy-loaded)* | Client-side Excel parsing (`xlsx`), auto header mapping, row validation, chunked import (400 rows/batch), fingerprint logging, plus template & live-data exporters |
| `/sync` | `SyncMonitor` | File sync registry, staleness status, and 24h API latency/health score |
| `/rules` | `Rules` | Toggleable UI/audit behavior (audit panel, row flags, Friday highlight, hold rows, density, footer, sidebar alerts) and numeric thresholds (`otCap`, `absenceFlag`, `deductionCap`, `criticalDays`, `warningDays`) |

---

## 7. Excel Import & Export Flow (`/import`)

1. The browser reads the `.xlsx` file locally using `xlsx` (no raw file upload needed).
2. Headers are fuzzy-matched against canonical aliases for `employees`, `timesheets`, or `expenses`.
3. Users can adjust column mappings and review row-level validation errors before importing.
4. Validated records are sent to `POST /api/import` in chunks of **400 rows** (API accepts up to 1,500 rows/call):
   - **Employees:** upserts by `iqama` or `emp_no`
   - **Timesheets:** matches employee by `iqama` or name + `year` + `month`, recomputes pay via `_calc.js`, and upserts
   - **Expenses:** skips existing references, auto-generates `EXP-YYYYMM-####` for new entries
5. After import, a file fingerprint is posted to `POST /api/sync-files`, classifying the run as `Synced`, `Updated`, `No changes`, or `Failed`.
6. **Live-data export** outputs `.xlsx` files using the exact same headers so you can edit offline and re-import safely.

---

## 8. Key Files at a Glance

- **Backend:** `api/*.js`, `api/_calc.js`, `api/db-client.js`
- **Local emulator & seed:** `dev/run.mjs`, `dev/server.mjs`, `dev/supabase-local.mjs`, `dev/seed-local.mjs`, `dev/smoke-local.mjs`, `scripts/seed-data.json`
- **Frontend state & helpers:** `src/context/AppContext.tsx`, `src/context/appContextStore.ts`, `src/lib/api.ts`, `src/lib/format.ts`, `src/lib/constants.ts`, `src/lib/types.ts`
- **Charts & UI primitives:** `src/components/charts/ChartKit.tsx`, `src/components/charts/chartUtils.ts`, `src/components/ui/`
- **Pages:** `src/pages/*.tsx`
- **Deployment & config:** `vite.config.ts`, `vercel.json`, `package.json`, `eslint.config.js`
