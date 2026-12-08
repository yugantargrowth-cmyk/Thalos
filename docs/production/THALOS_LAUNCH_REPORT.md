# THALOS — Production Launch Report

**Date:** 2026-12-07 (IST)  
**Branch:** `feature/revenue-operations-outreach`  
**Repository:** `yugantargrowth-cmyk/Thalos` (`D:\thalos-backend-v2`)  
**Final Classification:** **PRODUCTION READY WITH DOCUMENTED LIMITATIONS**

---

## 1. Initial State

- **Git & Repository:** Active branch `feature/revenue-operations-outreach` at `767c2f4`, with pre-existing uncommitted Phase 1 Supabase recovery hardening across `database/migrations/`, `scripts/migrate.js`, `scripts/supabase-phase1-deploy.ps1`, `docs/runbooks/BACKUP_AND_RESTORE.md`, `docs/audits/supabase-phase-1/`, `docs/production/`, `tests/unit/migrations.test.ts`, and `.gitignore`. All pre-existing uncommitted work was preserved.
- **Railway (`Thalos Deploy` / `production`):** Single service `Thalos` (`3aefa96c-dd73-4a9b-81d0-2cd48d446e3a`) connected to branch `main`, missing production env vars and worker service, failed deployment `4d7c3006-01f1-439b-8b8a-7309cec42302` (`sh: 1: next: not found`, exit code `127`).
- **Vercel (`thalos` / `prj_cPYKe1sB6CYlckUwqB4CqLd0vh3W`):** Errored builds on branch `main` with `Root Directory: .`, `Framework Preset: Other`, Node `26.x`, and missing `NEXT_PUBLIC_API_BASE_URL`.
- **Supabase (`bsrwfaltzhrqyjatojgc`):** Active Postgres `17.12.0.000` (`ap-southeast-2`) on v1 baseline (`9` public tables, `0` business rows, `5` `system_settings` rows, `0` storage buckets, `pitr_enabled: false`).

---

## 2. Problems Identified

1. **Missing Frontend Dependencies in Railway Build (`next: not found`):** Railpack detected root `package-lock.json`, ran `npm install` at root only, and executed `npm run build` → `npm --prefix frontend run build` without installing `frontend` dependencies via `pnpm@12.3.4` (`frontend/pnpm-lock.yaml`).
2. **Node.js Version Incompatibility:** `.nvmrc` (`20.18.0`), root `package.json` (`>=20.0.0`), and `.github/workflows/ci.yml` (`20.x`) conflicted with `@supabase/supabase-js@2.119.0` (`>=22.0.0`), `vitest@5.1.0` (`^22.12.0 || ^24.0.0 || >=26.0.0`), `vite@8.3.8`/`rolldown@1.2.19` (`^20.19.0 || >=22.12.0`), and `frontend` `@types/node` (`^24`).
3. **Next.js `16.4.3` Security Advisories:** Version `16.4.3` was affected by the November 2026 security release (`CVE-2026-119790`, `CVE-2026-119350`, `CVE-2026-119351`, `CVE-2026-119346`, `CVE-2026-119347`), patched in `16.4.5+`.
4. **Backup Telemetry Accuracy:** `GET /api/system/backup` (`src/api/routes/system.ts`) set `point_in_time_recovery_enabled: dbReachable`, which would report `true` even though Supabase `pitr_enabled=false`.
5. **Supabase CLI JSON Parser Drift:** `scripts/supabase-phase1-deploy.ps1` (`Invoke-RemoteSqlReadOnly`) expected a raw JSON array `[...]` whereas the updated Supabase CLI returns `{ "boundary": "...", "rows": [...], "warning": "..." }`.
6. **Vercel & Railway Branch/Framework Misconfiguration:** Both platforms pointed to `main` instead of `feature/revenue-operations-outreach`; Vercel used `Root Directory: .` and failed with `NEXT_NO_ROUTES_MANIFEST` when `outputDirectory` was forced to `out` instead of auto-detected with Next.js `output: 'export'`.
7. **Post-Migration `service_role` Privileges:** Tables created by `postgres` during `MASTER_SUPABASE_MIGRATION.sql` lacked `service_role` grants (`42501: permission denied for table audit_log`), causing `/health/ready` and `/ready` `503` until granted.
8. **PWA Service Worker Offline URL:** `frontend/public/sw.js` cached `/offline.html` (`404` on Vercel clean URLs) instead of `/offline` (`200 OK` on both Vercel and Railway).
9. **Invalid/Expired `GROQ_API_KEY`:** Both the Vercel production `GROQ_API_KEY` and local `.thalos.vault.json` / `settings.json` Groq key returned `HTTP 401 Invalid credentials` from Groq API.

---

## 3. Files Changed

### Build, Runtime, and Deployment Fixes (Committed on `feature/revenue-operations-outreach`)
- [package.json](file:///D:/thalos-backend-v2/package.json): Updated `engines.node` to `>=22.12.0` and `build:frontend` to `node scripts/build-frontend.js`.
- [.nvmrc](file:///D:/thalos-backend-v2/.nvmrc): Updated Node pin from `20.18.0` to `24.15.0`.
- [.github/workflows/ci.yml](file:///D:/thalos-backend-v2/.github/workflows/ci.yml): Updated CI Node matrix to `24.x`.
- [scripts/build-frontend.js](file:///D:/thalos-backend-v2/scripts/build-frontend.js): Added cross-platform frontend build runner that reads `packageManager` (`pnpm@12.3.4`), runs `pnpm --dir frontend install --frozen-lockfile` with devDependencies preserved, runs `pnpm --dir frontend run build`, verifies `frontend/out/index.html`, cleans stale `public/_next`, and syncs `frontend/out` to `public/`.
- [frontend/package.json](file:///D:/thalos-backend-v2/frontend/package.json) & [frontend/pnpm-lock.yaml](file:///D:/thalos-backend-v2/frontend/pnpm-lock.yaml): Upgraded `next` deliberately from `16.4.3` to `16.4.6` via `pnpm@12.3.4`.
- [src/api/routes/system.ts](file:///D:/thalos-backend-v2/src/api/routes/system.ts): Updated `point_in_time_recovery_enabled` to `process.env.SUPABASE_PITR_ENABLED === 'true'`.
- [frontend/public/sw.js](file:///D:/thalos-backend-v2/frontend/public/sw.js) & `public/`: Updated `OFFLINE_URL = '/offline'` and synced the rebuilt Next.js `16.4.6` static export (`57/57` pages).

### Operational Scripts & Launch Report
- [scripts/supabase-phase1-deploy.ps1](file:///D:/thalos-backend-v2/scripts/supabase-phase1-deploy.ps1): Updated `Invoke-RemoteSqlReadOnly` to parse both `{ rows: [...] }` and `[...]` JSON responses (pre-existing user recovery files preserved intact).
- [THALOS_LAUNCH_REPORT.md](file:///D:/thalos-backend-v2/docs/production/THALOS_LAUNCH_REPORT.md): This launch report.

---

## 4. Build Fixes

- **Root/Frontend Boundary:** `npm run build` compiles backend & worker (`tsc -p tsconfig.build.json` → `dist/`) and invokes `scripts/build-frontend.js`, which installs frontend dependencies via pinned `pnpm@12.3.4 --frozen-lockfile` (with `NODE_ENV=development` during install so Tailwind/PostCSS/TypeScript devDependencies are always present even on Railway) before running `next build`.
- **Node Version:** `.nvmrc` `24.15.0` aligns Railpack, CI, and local Node `v24.15.0` with all backend and frontend dependency `engines`.
- **Next.js Version:** Upgraded to `16.4.6` (exact patch on `16.4.x` addressing November 2026 advisories without minor-version churn).

---

## 5. Test Results (Verified After Final Code Edit)

| Check | Command | Result |
| :--- | :--- | :--- |
| Backend TypeScript | `npm run typecheck` | **PASS** (exit `0`) |
| Frontend TypeScript | `node frontend/node_modules/typescript/bin/tsc -p frontend/tsconfig.json --noEmit` | **PASS** (exit `0`) |
| ESLint | `npm run lint` | **PASS** (`0` errors, `61` pre-existing warnings) |
| Full Build | `npm run build` | **PASS** (`dist/` + `57/57` Next.js `16.4.6` static export pages synced to `public/`) |
| Full Test Suite | `npm test` (`vitest run`) | **PASS** (`55/55` test files, `423/423` tests including `productionContracts.test.ts` and `migrations.test.ts`) |
| OpenAPI Validation | `npm run openapi:validate` | **SKIPPED** (`openapi/openapi.yaml` not generated; known gap `TH-013`) |
| Compiled Runtime Smoke | `node dist/api/server.js` & `node dist/worker/worker.js` | **PASS** (API `/health` `200`, `/health/ready` `200`, `/api/auth/status` `200`, `/manifest.webmanifest` `200`, `/my-day` `200`, `/revenue/lead-crm` `200`, `/nonexistent-route` `404`; Worker `/ready` `200` + cron schedules initialized) |

---

## 6. Supabase Migration Status

- **Target Project:** `bsrwfaltzhrqyjatojgc` (`Thalos`, `ap-southeast-2`, Postgres `17.12.0.000`, `ACTIVE_HEALTHY`).
- **Execution Run:** [phase1-run-20261207-230833.md](file:///D:/thalos-backend-v2/docs/audits/supabase-phase-1/runs/phase1-run-20261207-230833.md) (`FINAL STATUS: APPLIED_AND_VERIFIED`).
- **Atomic Bundle Applied:** [MASTER_SUPABASE_MIGRATION.sql](file:///D:/thalos-backend-v2/database/migrations/new/MASTER_SUPABASE_MIGRATION.sql) (SHA-256 `6FC18EC484B61F3C282D3C0EE671381FA1B35E36EA1933BAD5D49412BF71F9B7`), executing `000`–`012` inside `BEGIN; ... COMMIT;`.
- **Post-Deployment Verification:**
  - `public_tables_count`: `42` (including `leads_v1_archive`, `clients_v1_archive`, `audit_log_v1_archive`, plus untouched `system_settings` with all `5` rows preserved).
  - `migrations_recorded`: `13` (`000`–`012` in `public._schema_migrations` with real file SHA-256 checksums).
  - `agents_count`: `9`, `tools_count`: `25`, `workflows_count`: `7`, `integrations_count`: `10`, `active_worker_schedules`: `4`.
  - `outreach_bucket_ready`: `true` (`outreach-attachments` private bucket).
  - `match_document_chunks_ready`: `true`, `approval_queue_updated_at_ready`: `true`.
- **Role Privileges Applied:** Executed transactional `GRANT USAGE ON SCHEMA public TO service_role`, `GRANT ALL PRIVILEGES ON ALL TABLES/SEQUENCES IN SCHEMA public TO service_role`, `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role`, and `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public ... TO service_role`. Verified `service_role` HTTP `200 OK` against `audit_log` and `jobs`.

---

## 7. Backup Verification

- **Supabase Managed Backups:** `supabase backups list --remote=bsrwfaltzhrqyjatojgc` confirmed `walg_enabled: true`, `pitr_enabled: false`, `backups: []`.
- **Pre-Migration Logical Backup Verified:** `backups\20261205-212735\`
  - `schema.sql`: `57,191` bytes, SHA-256 `9B8FFC7D25A4E2378909359DFBA2DD1D3701032D5EBF4D47A7CB333103C90C9E` (contains all 9 v1 `CREATE TABLE` definitions).
  - `data.sql`: `5,777` bytes, SHA-256 `74B34454E991CBF8809C1FECAF29F3D2CB9AD486AFE0B7749DE01AA23A6CB55D` (contains all 5 `system_settings` inserts; confirmed 0 rows in the remaining 8 tables).
  - `roles.sql`: `358` bytes, SHA-256 `4350A72B5EC109888E740C17F3EB4DA2FCD95AB73AF26499538ED0BF615DB543`.
- **Pre-Write Consistency Confirmed:** Live remote read-only query on `2026-12-07` prior to migration confirmed identical `9` tables, `0` business rows, and `5` `system_settings` rows matching the `2026-12-05` backup.

---

## 8. Railway Deployment Status

- **Project:** `Thalos Deploy` (`4787bb7b-5d6b-48e9-af42-72d2bc3f0475`), Environment: `production`, Branch: `feature/revenue-operations-outreach`.
- **Service 1 — `Thalos` (`3aefa96c-dd73-4a9b-81d0-2cd48d446e3a`):**
  - Build Command: `npm run build` (`Node 24.15.0` via `.nvmrc`, Railpack V3)
  - Start Command: `npm run start` (`node dist/api/server.js`)
  - Healthcheck: `/health/ready` (`200 OK`, `{"status":"ready","checks":{"vault":"ok","database":"ok"}}`)
  - Env Vars Set (names only): `NODE_ENV`, `EXPECTED_SUPABASE_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `CREDENTIAL_MASTER_KEY`, `JWT_SECRET`, `OWNER_PIN_HASH`, `GROQ_API_KEY`, `ENABLE_EMBEDDED_WORKER=false`, `FRONTEND_URL`, `ALLOWED_ORIGINS`.
  - Status: **SUCCESS** (`1/1` replica running).
- **Service 2 — `thalos-worker` (`6f298542-49b8-40a6-a992-20f6962d6b45`):**
  - Build Command: `npm run build:backend`
  - Start Command: `npm run start:worker` (`node dist/worker/worker.js`)
  - Healthcheck: `/ready` on `0.0.0.0:3001` (`replica 1: healthcheck succeeded`)
  - Networking: Private/internal only (no public domain).
  - Status: **SUCCESS** (`1/1` replica running).

---

## 9. Vercel Deployment Status

- **Project:** `thalos` (`prj_cPYKe1sB6CYlckUwqB4CqLd0vh3W`, Owner: `shlok-pandya-s-projects`).
- **Configuration Updated:**
  - Repository: `yugantargrowth-cmyk/Thalos`
  - Production Branch: `feature/revenue-operations-outreach`
  - Root Directory: `frontend`
  - Framework Preset: `Next.js` (`output: 'export'`, auto-detected output directory)
  - Install Command: `pnpm install --frozen-lockfile` (`pnpm@12.3.4` via `packageManager`)
  - Build Command: `pnpm run build`
  - Node.js Version: `24.x`
  - Environment Variable Added: `NEXT_PUBLIC_API_BASE_URL=https://thalos-production-2ef5c893.up.railway.app` (verified present in deployed JS chunk `/_next/static/immutable/chunks/3_7uav7qmufyz.js`).
- **Status:** **Ready** (`200 OK` on `/`, `/my-day`, `/revenue/lead-crm`, `/digital-world/projects`, `/knowledge/documents`, `/ai-team`, `/execution-and-settings/integrations`, `/manifest.webmanifest`, `/sw.js`, `/offline`, `/thalos-icon-192.png`, `/thalos-icon-512.png`).

---

## 10. Production URLs

- **Vercel Frontend (Public Alias):** `https://thalos-eosin.vercel.app`
- **Vercel Team Alias (SSO Protected):** `https://thalos-shlok-pandya-s-projects.vercel.app` (returns `302` to Vercel SSO unless logged into team)
- **Railway Backend API:** `https://thalos-production-2ef5c893.up.railway.app`
- **Railway Background Worker:** Internal (`thalos-worker`, no public URL)
- **Supabase Project:** `https://bsrwfaltzhrqyjatojgc.supabase.co`

---

## 11. Authentication Test Results

- `GET /api/auth/status`: **PASS** (`200 OK`, `configured: true`, `requiresAuth: true`, `usingDefaultPin: false`, `tokenExpirySeconds: 86400`).
- Unauthenticated `GET /api/leads`: **PASS** (`401 Unauthorized`).
- Wrong PIN `POST /api/auth/login`: **PASS** (`401 Unauthorized`).
- Valid Founder PIN `POST /api/auth/login`: **PASS** (`200 OK`, JWT Bearer token issued).
- Session Verification `GET /api/auth/me` & `POST /api/auth/refresh`: **PASS** (`200 OK`).
- Invalid Bearer Token `GET /api/auth/me`: **PASS** (`401 Unauthorized`).
- Cross-Origin Preflight `OPTIONS /api/auth/login` (`Origin: https://thalos-eosin.vercel.app`): **PASS** (`204 No Content`, `access-control-allow-origin: https://thalos-eosin.vercel.app`).

---

## 12. Integration Test Results

- `GET /api/integrations`: **PASS** (`200 OK`, `10` integrations returned; verified zero `_enc` or plaintext API keys exposed).
- `POST /api/integrations/supabase/test`: **PASS** (`200 OK`, `connected: true`, `detail: "Connected to project bsrwfaltzhrqyjatojgc (schema ready)"`).
- `POST /api/integrations/groq/test`: **FAIL (Credential Invalid)** (`HTTP 200` test response with `connected: false`, `errorCategory: "invalid_credentials"`, `error: "Invalid credentials (HTTP 401)"`).
- `POST /api/intelligence/chat`: **DEGRADED FALLBACK** (`200 OK`, conversation persisted and cleaned up; returned `model_used: "local/unconfigured"`, `intent: "configuration_needed"` because the existing `GROQ_API_KEY` failed with `401` and no secondary LLM key is configured).
- `GET /api/system/health`: `200 OK`, `status: "partial"` (`database: ok`, `job_queue: ok`, `approvals: ok`, `integrations: degraded — 1 configured, 7 need configuration`).
- `GET /api/system/backup`: `200 OK`, `status: "healthy"`, `point_in_time_recovery_enabled: false`.
- **Business CRUD Verified (with `[E2E-TEST]` records cleaned up afterwards):**
  - Leads (`POST` `201`, `PATCH` `200`, `DELETE` `200`) — **PASS**
  - Clients (`POST` `201`) — **PASS**
  - Projects (`POST` `201`, `GET` `200`) — **PASS**
  - Tasks (`POST` `201` with `urgent` → `critical` normalization, `DELETE` `200`) — **PASS**
  - Follow-ups (`POST` `201`, `GET` `200`) — **PASS**
  - Approvals (`GET` `200`), Finance Proposals/Invoices/Summary (`GET` `200`), Knowledge Documents/Search (`GET`/`POST` `200`), Audit Log (`GET` `200`) — **PASS**

---

## 13. Worker Status

- **Service:** `thalos-worker` (`4ca2f3cd-68da-401f-ab8f-e6ae2056729e`), `1/1` replica running, `/ready` healthcheck passing.
- **Cron Schedules Active (4):** `scan_follow_ups` (`*/15 * * * *`), `mark_overdue_invoices` (`0 * * * *`), `monitor_pipeline` (`0 */4 * * *`), `expire_approvals` (`*/10 * * * *`).
- **Live Job Execution Verified:** Enqueued two safe `system_health_check` jobs (`0aca9642-47fc-4b50-8a69-51d240184a66`, `1e1d53e7-8a98-48f7-8762-cf576e261965`); Railway worker logs confirmed `worker_db118527` claimed, executed, and marked both `Job completed attempt=1`, and test job rows were cleaned up.

---

## 14. Outstanding Blockers

1. **Invalid/Expired `GROQ_API_KEY` (Critical for Live AI Chat):** Both the existing Vercel `GROQ_API_KEY` and local `.thalos.vault.json`/`settings.json` Groq key return `401 Invalid credentials` from Groq API. Live LLM responses and agent reasoning fall back to `configuration_needed` until a valid key is supplied.
2. **Optional Integration Providers Unconfigured:** Gemini (required for vector embeddings), Tavily (web search), Resend (email sending), and OpenAI are currently `not_configured`.
3. **Supabase PITR Disabled:** `pitr_enabled=false` and `backups=[]` on `bsrwfaltzhrqyjatojgc`; logical `supabase db dump` backups must be taken periodically/before future migrations.
4. **Vercel Team Subdomain SSO:** `https://thalos-shlok-pandya-s-projects.vercel.app` enforces Vercel team SSO (`302`), whereas the public alias `https://thalos-eosin.vercel.app` is directly accessible (`200 OK`).

---

## 15. Required Human Actions

1. **Supply a Valid Groq API Key (and optional Gemini/Tavily/Resend keys):**
   - Log in at `https://thalos-eosin.vercel.app` using your founder PIN (verified against `OWNER_PIN_HASH`), open **Execution & Settings → Integrations**, save and test a valid **Groq** API key (and optionally **Gemini** for embeddings, **Tavily** for web search, **Resend** for outbound email), or update `GROQ_API_KEY` in Railway (`Thalos` + `thalos-worker`).
2. **Optional Vercel Team Domain Setting:**
   - Use `https://thalos-eosin.vercel.app` directly (already live and CORS-enabled), or disable Vercel Deployment Protection on `thalos` if you want `https://thalos-shlok-pandya-s-projects.vercel.app` publicly accessible without Vercel login.
3. **Commit/Sync Remaining Pre-Existing Recovery Docs (When Ready):**
   - Review the preserved pre-existing local Supabase recovery modifications (`database/migrations/`, `docs/audits/supabase-phase-1/`, `docs/runbooks/BACKUP_AND_RESTORE.md`, `scripts/migrate.js`, `scripts/supabase-phase1-deploy.ps1`, `tests/unit/migrations.test.ts`, `.gitignore`) and commit/discard `.bak` files as desired.

---

## 16. Final Production Readiness Assessment

**Classification: `PRODUCTION READY WITH DOCUMENTED LIMITATIONS`**

- **Verified Live:** Frontend PWA (`https://thalos-eosin.vercel.app`), Express API (`https://thalos-production-2ef5c893.up.railway.app`), dedicated Background Worker (`thalos-worker`), Supabase v2 Postgres + Storage (`bsrwfaltzhrqyjatojgc`), JWT PIN authentication, CORS, encrypted credential handling, worker job execution, and core business CRUD are all deployed, connected, and verified online.
- **Documented Limitation:** Live LLM chat/reasoning requires entering a valid `GROQ_API_KEY` (the pre-existing key in the account returned `401 Invalid credentials` from Groq), and optional provider keys (Gemini/Tavily/Resend) remain unconfigured.
