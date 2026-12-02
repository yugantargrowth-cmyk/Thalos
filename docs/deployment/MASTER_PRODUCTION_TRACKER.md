# THALOS — Master Production Tracker

**Date:** 2026-12-02 (IST)  
**Target Repository:** `yugantargrowth-cmyk/Thalos`  
**Target Branch:** `feature/revenue-operations-outreach` (`e40a4ba` pushed base + verified local remediation changes awaiting user push approval)  
**Supabase Project:** `bsrwfaltzhrqyjatojgc` (`https://bsrwfaltzhrqyjatojgc.supabase.co`)  
**Hosting Split:** Vercel (Frontend PWA) + Railway (`thalos-api` + `thalos-worker`) + Supabase (Postgres + Storage)  
**Overall Deployment Completion:** **25% (6 / 24 verified tasks PASS)**  
**Code & Local Readiness:** **100% of safely achievable code, migration authoring, build & mocked/smoke verification COMPLETE (0 unresolved code-level blockers)**

> **Scoring Rule:** Only tasks verified with direct evidence in this session are marked `PASS`. Live Supabase SQL execution, Railway/Vercel provisioning, secret entry, git push, and live production E2E remain external user-gated steps.

---

## 1. Confirmed Facts vs Assumptions vs Unknowns

### Confirmed Facts (Verified in This Session)
1. **All Code-Level Blockers Remediated & Verified Locally:**
   - `npm run typecheck` -> **PASS** (exit `0`)
   - `node frontend/node_modules/typescript/bin/tsc -p frontend/tsconfig.json --noEmit` -> **PASS** (exit `0`)
   - `npm run lint` -> **PASS** (`0` errors, `61` pre-existing warnings)
   - `npm test` -> **PASS** (`55/55` test files, `419/419` tests including new [productionContracts.test.ts](file:///D:/thalos-backend-v2/tests/api/productionContracts.test.ts))
   - `npm run build` -> **PASS** (exit `0`; compiled `dist/` + Next.js `16.4.3` static export `57/57` pages synced to `public/` after clean `_next` reset)
   - **Compiled Runtime Smoke Test (`dist/api/server.js` + `dist/worker/worker.js`):** **PASS** (`API /health` `200`, `API /health/ready` `200`, `/api/auth/status` `200`, `/digital-world/projects` `200`, `/revenue/lead-crm` `200`, `/execution-and-settings/integrations` `200`, `/manifest.webmanifest` `200`, `/nonexistent-route` `404`, `Worker /health` `200`, `Worker /ready` `200`).
2. **Code Fixes Implemented in This Cycle:**
   - [hash.ts](file:///D:/thalos-backend-v2/src/lib/hash.ts), [approvals.ts](file:///D:/thalos-backend-v2/src/api/routes/approvals.ts), [approvalExecutor.ts](file:///D:/thalos-backend-v2/src/execution/approvalExecutor.ts), [outreachService.ts](file:///D:/thalos-backend-v2/src/business/outreachService.ts), [toolDispatcher.ts](file:///D:/thalos-backend-v2/src/execution/toolDispatcher.ts): Deterministic sorted-key `hashApprovalPayload()` surviving Postgres JSONB key reordering, plus fixing `toolDispatcher` hashing `{ tool_id, inputs }` to match stored `payload`.
   - [connectionTester.ts](file:///D:/thalos-backend-v2/src/integrations/connectionTester.ts), [toolDispatcher.ts](file:///D:/thalos-backend-v2/src/execution/toolDispatcher.ts), [integrations.ts](file:///D:/thalos-backend-v2/src/api/routes/integrations.ts): `web_search` readiness across both `searxng` and `tavily`.
   - [attachmentService.ts](file:///D:/thalos-backend-v2/src/business/attachmentService.ts) & [011_storage_and_worker_schedule.sql](file:///D:/thalos-backend-v2/database/migrations/new/011_storage_and_worker_schedule.sql): Aligned `storage_provider` (`'local'`/`'supabase'`) and `worker_schedules` (`run_count` + `cron_expression`).
   - [leads.ts](file:///D:/thalos-backend-v2/src/api/routes/leads.ts) & [api.ts](file:///D:/thalos-backend-v2/frontend/lib/api.ts): Fixed `research_status: 'completed'` and `enrichBackendLead` HTTP `POST`.
   - [tasks.ts](file:///D:/thalos-backend-v2/src/api/routes/tasks.ts) & [crmService.ts](file:///D:/thalos-backend-v2/src/business/crmService.ts): Normalized `'urgent'` -> `'critical'` to satisfy `task_priority_valid`.
   - [finance.ts](file:///D:/thalos-backend-v2/src/api/routes/finance.ts): Added UUID `validationResult` checks on proposal/invoice PDF endpoints.
   - [app.ts](file:///D:/thalos-backend-v2/src/api/app.ts): Added `'digital-world'` & `'ai-team'` to `knownFrontendPrefixes`.
   - [thalos-app.tsx](file:///D:/thalos-backend-v2/frontend/components/thalos-app.tsx) & [workspace-content.tsx](file:///D:/thalos-backend-v2/frontend/components/workspace-content.tsx): Auth status pre-check before `"1234"` auto-login, live hydration of `documents` & `approvalHistory`, honest error surfacing on approvals/UTR verification, `Digital World` client/project detail views, and post-upload Knowledge list refresh.
3. **Zero-Data-Loss SQL Reconciliation Prepared (Not Executed):**
   - [000_preflight_inspect.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_preflight_inspect.sql), [MASTER_SUPABASE_MIGRATION.sql](file:///D:/thalos-backend-v2/database/migrations/new/MASTER_SUPABASE_MIGRATION.sql) (single-run all-in-one script), individual migrations `000`–`012`, rollback scripts in `database/migrations/new/rollbacks/`, and [README.md](file:///D:/thalos-backend-v2/database/migrations/new/README.md).
   - Railway setup prompt prepared in [RAILWAY_AI_ASSISTANT_PROMPT.md](file:///D:/thalos-backend-v2/docs/deployment/RAILWAY_AI_ASSISTANT_PROMPT.md).
4. **Pending External Actions (Require User Approval/Access):**
   - Push updated local branch commits to GitHub.
   - Run preflight & reconciliation + migrations `001`–`012` in Supabase SQL Editor (`bsrwfaltzhrqyjatojgc`).
   - Provision Railway env secrets & deploy `thalos-api` + `thalos-worker`.
   - Set Vercel Root Directory = `frontend` + `NEXT_PUBLIC_API_BASE_URL` and redeploy.
   - Enter/verify live Groq & Supabase connections and run live E2E checks.

### Unknowns (Require External Inspection)
- Exact column schemas and row counts inside the 9 existing v1 tables in live Supabase (`bsrwfaltzhrqyjatojgc`).
- Current Vercel Dashboard Root Directory and Railway service/env state.

---

## 2. Master Completion Tracker (24 Tasks)

| ID | Track | Task | Status | Evidence | Exact Next Action | User Action? | Risk | Dependencies |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `REPO-01` | Repo | Base branch `e40a4ba` synced on GitHub | **PASS** | `git branch -vv` / `git ls-remote` confirmed `e40a4ba` on `origin/feature/revenue-operations-outreach` | None for base commit | No | Low | None |
| `REPO-02` | Repo | Typecheck, Lint, 419 Tests, Build & Compiled Runtime Smoke | **PASS** | `tsc` x2 exit `0`; `eslint` `0` errors; `vitest` `55/55` (`419/419`); `npm run build` exit `0` (`57/57` pages); `dist/api/server.js` + `dist/worker/worker.js` smoke `10/10` checks PASS | None | No | Low | None |
| `CODE-01` | Code Fixes | Fix all audit-discovered DB, API, Tool, Auth & UI contract mismatches | **PASS** | Verified by `productionContracts.test.ts` (`9/9`) + full `419/419` suite + frontend `tsc` + `next build` | None | No | Low | None |
| `RAIL-01` | Railway | API & Worker runtime/port/health/shutdown verified compiled | **PASS** | Verified in `dist/api/server.js` & `dist/worker/worker.js` smoke test (`0.0.0.0`, `/health`, `/health/ready`, `/ready`, `SIGTERM`) | None | No | Low | None |
| `VERC-01` | Vercel | Static export (`57/57` pages) & `NEXT_PUBLIC_API_BASE_URL` client | **PASS** | Verified via `npm run build` (`frontend/out` -> `public/`) & [api.ts](file:///D:/thalos-backend-v2/frontend/lib/api.ts) | None | No | Low | None |
| `INTG-01` | Integrations | Encrypted vault, masked status, live test & `web_search` readiness | **PASS** | Verified in `integrations.test.ts` + `toolDispatcher.ts` + `connectionTester.ts` | None | No | Low | None |
| `REPO-03` | Repo | Commit & push remediation changes to GitHub | **PENDING** | Working tree has verified local fixes + docs (`git status`) | Approve commit & `git push origin feature/revenue-operations-outreach` | **Yes** | Low | `CODE-01` |
| `SUPA-01` | Supabase | Run read-only inspection query on live 9 v1 tables | **PENDING** | [000_preflight_inspect.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_preflight_inspect.sql) ready | Execute `000_preflight_inspect.sql` in Supabase SQL Editor | **Yes** | High | None |
| `SUPA-02` | Supabase | Run zero-data-loss v1 -> v2 reconciliation SQL | **PENDING** | [000_v1_to_v2_reconcile.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_v1_to_v2_reconcile.sql) & rollback prepared | Execute `000_v1_to_v2_reconcile.sql` in Supabase SQL Editor | **Yes** | Critical | `SUPA-01` |
| `SUPA-03` | Supabase | Apply foundational migrations `001`–`005`, `007`–`009` | **BLOCKED** | 25+ v2 tables missing from live DB | Execute `001`–`005`, `007`–`009` in order | **Yes** | Critical | `SUPA-02` |
| `SUPA-04` | Supabase | Apply `010_operational_schema_fixes.sql` | **BLOCKED** | Targets v2 tables created in `SUPA-03` | Execute `010` after `009` | **Yes** | High | `SUPA-03` |
| `SUPA-05` | Supabase | Apply `011_storage_and_worker_schedule.sql` (+ optional `012`) | **BLOCKED** | Updated `011` aligned with `attachmentService.ts` & `worker.ts` | Execute `011`, then `012_restore_v1_archive_data.sql` if archives created | **Yes** | High | `SUPA-04` |
| `SUPA-06` | Supabase | Apply `match_document_chunks` RPC from `006_vector_index.sql` | **PENDING** | Lines 16–54 create RPC without untyped `ivfflat` failure | Execute lines 16–54 of `006` after `005` | **Yes** | Medium | `SUPA-03` |
| `RAIL-02` | Railway | Generate & set required production secrets on Railway | **PENDING** | `validateConfig()` enforces non-default secrets in `production` | Set `SUPABASE_*`, `CREDENTIAL_MASTER_KEY`, `JWT_SECRET`, `OWNER_PIN_HASH`, `GROQ_API_KEY` | **Yes** | Critical | None |
| `RAIL-03` | Railway | Deploy `thalos-api` service & verify `/health/ready` | **BLOCKED** | Build/start commands documented in `RAILWAY_AND_VERCEL_SETUP.md` | Deploy from pushed branch; verify `GET /health/ready` = `200` | **Yes** | Critical | `REPO-03`, `SUPA-04`, `RAIL-02` |
| `RAIL-04` | Railway | Deploy `thalos-worker` service & verify `/ready` | **BLOCKED** | Start command `npm run start:worker`, healthcheck `/ready` | Deploy from pushed branch; verify `GET /ready` = `200` | **Yes** | High | `REPO-03`, `SUPA-05`, `RAIL-02` |
| `VERC-02` | Vercel | Set Vercel Root Directory = `frontend` | **BLOCKED** | `.vercel/repo.json` shows `.`; Vercel needs `frontend` | Update Vercel Project Settings → Root Directory = `frontend` | **Yes** | High | None |
| `VERC-03` | Vercel | Set `NEXT_PUBLIC_API_BASE_URL` on Vercel & redeploy | **BLOCKED** | Build-time env var; must match `FRONTEND_URL` on Railway | Set `NEXT_PUBLIC_API_BASE_URL` and trigger redeploy | **Yes** | Critical | `REPO-03`, `RAIL-03`, `VERC-02` |
| `INTG-02` | Integrations | Verify live Supabase + Groq connections in production | **PENDING** | Offline tests pass; live cloud credentials not yet entered | Open Integrations UI → Save/Test Supabase & Groq | **Yes** | Critical | `VERC-03`, `SUPA-04` |
| `INTG-03` | Integrations | Configure optional providers (Gemini, Tavily, Resend, etc.) | **PENDING** | Gemini needed for vector embeddings; Tavily for web search; Resend for email | Add keys in Integrations UI or Railway env as needed | Optional | Medium | `INTG-02` |
| `E2E-01` | Live E2E | Live Auth, Groq Chat, Agents, Memory & Daily Brief | **PENDING** | Verified offline only | Login with custom PIN, send chat, check Daily Brief & AI Team | **Yes** | High | `VERC-03`, `INTG-02` |
| `E2E-02` | Live E2E | Live CRM, CSV Import, Dedup, Outreach, Storage & Approvals | **PENDING** | Verified offline only | Import CSV, upload flyer to Supabase Storage, compose & approve | **Yes** | High | `SUPA-05`, `VERC-03` |
| `E2E-03` | Live E2E | Live Clients, Projects, Tasks, Follow-ups, Finance PDF/UTR | **PENDING** | Verified offline only | Create client/project/task, verify UTR & PDF download | **Yes** | Medium | `SUPA-04`, `VERC-03` |
| `E2E-04` | Live E2E | Live Worker Cron, Knowledge/RAG & Mobile PWA install | **PENDING** | Verified offline only | Trigger worker job in Operations, upload doc, install mobile PWA | **Yes** | Medium | `RAIL-04`, `VERC-03` |
