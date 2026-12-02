# THALOS — Master Blockers, Compatibility Plan & Actions

**Date:** 2026-12-03 (IST)  
**Target Supabase Project:** `bsrwfaltzhrqyjatojgc`  
**Rule:** Do not execute destructive SQL (`DROP`/`TRUNCATE`) or expose any keys/secrets.

---

## 1. Code-Level Blockers Resolved in This Session

All code, build, and schema-compatibility bugs identified in our audit have been **fixed and verified** (`55/55` test files, `419/419` tests, `tsc` x2 exit `0`, `eslint` `0` errors, `npm run build` exit `0`, compiled API+Worker smoke test `10/10` PASS):

| Previous Blocker | Resolution Implemented | Verification |
| :--- | :--- | :--- |
| **`BLK-LIVE-02` (`attachmentService` vs `011` CHECK)** | [attachmentService.ts](file:///D:/thalos-backend-v2/src/business/attachmentService.ts) now writes `'supabase'`/`'local'`, and [011](file:///D:/thalos-backend-v2/database/migrations/new/011_storage_and_worker_schedule.sql) allows `('local','supabase','local_disk','supabase_storage')`. | `productionContracts.test.ts` PASS |
| **`BLK-HASH-01` (Approval `payload_hash` JSONB mismatch)** | Added canonical sorted-key [hash.ts](file:///D:/thalos-backend-v2/src/lib/hash.ts) and fixed [toolDispatcher.ts](file:///D:/thalos-backend-v2/src/execution/toolDispatcher.ts) to hash `{ tool_id, inputs }` matching stored `payload`. | `productionContracts.test.ts` + `approvalConcurrency.test.ts` PASS |
| **`BLK-FUNC-01` (`leads/:id/enrich` `'complete'` + `GET`)** | Fixed [leads.ts](file:///D:/thalos-backend-v2/src/api/routes/leads.ts#L608) to write `'completed'` and [api.ts](file:///D:/thalos-backend-v2/frontend/lib/api.ts#L456) to call `POST`. | `productionContracts.test.ts` PASS |
| **`BLK-FUNC-02` (Task priority `'urgent'` vs `'critical'`)** | Normalized `'urgent'` -> `'critical'` in [tasks.ts](file:///D:/thalos-backend-v2/src/api/routes/tasks.ts) & [crmService.ts](file:///D:/thalos-backend-v2/src/business/crmService.ts). | `productionContracts.test.ts` PASS |
| **`BLK-FUNC-03` (`worker_schedules` `total_runs` vs `run_count`)** | Aligned [worker.ts](file:///D:/thalos-backend-v2/src/worker/worker.ts) (`run_count`) and [011](file:///D:/thalos-backend-v2/database/migrations/new/011_storage_and_worker_schedule.sql) (`cron_expression` + `run_count`). | `productionContracts.test.ts` PASS |
| **`BLK-SEARCH-01` (`web_search` readiness w/ Tavily/SearXNG)** | Fixed `resolveProviderCredentialInfo('searxng')`, `toolDispatcher.ts` candidate fallback (`['searxng','tavily']`), and `integrations.ts` tool sync. | `toolContracts.test.ts` + `toolRegistry.test.ts` PASS |
| **`BLK-UX-01` (Mount `1234` auto-login, missing hydration, dead details)** | Fixed [thalos-app.tsx](file:///D:/thalos-backend-v2/frontend/components/thalos-app.tsx) (`GET /api/auth/status` check, `documents`/`approvalHistory` hydration, honest approval/UTR errors), [workspace-content.tsx](file:///D:/thalos-backend-v2/frontend/components/workspace-content.tsx) (`Digital World` detail views, Knowledge refresh), and [app.ts](file:///D:/thalos-backend-v2/src/api/app.ts) (`/digital-world`, `/ai-team`). | Frontend `tsc` + `next build` (`57/57`) + smoke test PASS |

---

## 2. Remaining External Blockers (User / Cloud Console Actions Only)

1. **`EXT-01` (Critical): Live Supabase Schema Is Still v1 (9 Tables)**
   - **Status:** `BLOCKED` (SQL scripts ready; awaiting user execution in Supabase SQL Editor)
   - **Evidence:** Only `approvals`, `audit_log`, `chat_messages`, `clients`, `finance_entries`, `knowledge_chunks`, `leads`, `system_settings`, `thalos_sessions` exist.
   - **Exact Action:** Follow Section 3 below in Supabase SQL Editor for `bsrwfaltzhrqyjatojgc`.

2. **`EXT-02` (High): Local Remediation Commits Pushed to GitHub (`RESOLVED`)**
   - **Status:** `PASS` (`5952ac4` pushed to `origin/feature/revenue-operations-outreach`)
   - **Evidence:** `git push origin feature/revenue-operations-outreach` exited `0` (`e40a4ba..5952ac4`).
   - **Exact Action:** Done — Railway & Vercel now see the latest code.

3. **`EXT-03` (Critical): Railway Production Secrets & Service Deployment**
   - **Status:** `BLOCKED` (Externally gated on `EXT-01` and Railway env config)
   - **Evidence:** `validateConfig()` intentionally halts production boot if dev defaults remain for `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `OWNER_PIN_HASH`, or `CREDENTIAL_MASTER_KEY`.
   - **Exact Action:** Paste [RAILWAY_AI_ASSISTANT_PROMPT.md](file:///D:/thalos-backend-v2/docs/deployment/RAILWAY_AI_ASSISTANT_PROMPT.md) into Railway AI Assistant and configure both `thalos-api` and `thalos-worker` per [RAILWAY_AND_VERCEL_SETUP.md](file:///D:/thalos-backend-v2/docs/deployment/RAILWAY_AND_VERCEL_SETUP.md).

4. **`EXT-04` (Critical): Vercel Root Directory (`frontend`) & `NEXT_PUBLIC_API_BASE_URL`**
   - **Status:** `BLOCKED` (Externally gated on Vercel Dashboard + `EXT-03` API URL)
   - **Evidence:** [.vercel/repo.json](file:///D:/thalos-backend-v2/.vercel/repo.json) shows `"directory": "."`.
   - **Exact Action:** Set **Root Directory = `frontend`** in Vercel Project Settings, add `NEXT_PUBLIC_API_BASE_URL=https://<railway-api-domain>`, and redeploy.

5. **`EXT-05` (Medium Advisory): Next.js `16.4.3` Security Upgrade Notice**
   - **Status:** `PENDING` (Optional user decision)
   - **Evidence:** `next build` succeeded (`57/57` pages, exit `0`) after emitting a security upgrade advisory for Next.js `16.4.3`.

---

## 3. Exact Ordered Supabase Compatibility Plan (`bsrwfaltzhrqyjatojgc`)

Open Supabase SQL Editor (`https://supabase.com/dashboard/project/bsrwfaltzhrqyjatojgc/sql/new`):
- **Single-Run Option (Fastest):** Run [000_preflight_inspect.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_preflight_inspect.sql) first (read-only), then run [MASTER_SUPABASE_MIGRATION.sql](file:///D:/thalos-backend-v2/database/migrations/new/MASTER_SUPABASE_MIGRATION.sql) in **one query** (combines `000_v1_to_v2_reconcile`, `001`–`005`, `007`–`009`, `010`, `011`, `006` lines 16–54 RPC only, `012`, plus final verification summary row).
- **Or Step-by-Step Order:**
  1. **Read-Only Preflight:** Run [000_preflight_inspect.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_preflight_inspect.sql) and verify existing columns/row counts.
  2. **Zero-Data-Loss Reconciliation:** Run [000_v1_to_v2_reconcile.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_v1_to_v2_reconcile.sql) (enables extensions + safely renames incompatible v1 `leads`, `clients`, `audit_log` + their colliding index names to `*_v1_archive` without deleting any row).
  3. **Foundational Migrations (`001`–`005`, `007`–`009`):** Run in exact order from `database/migrations/`.
  4. **Operational Migrations (`010` & `011`):** Run [010_operational_schema_fixes.sql](file:///D:/thalos-backend-v2/database/migrations/new/010_operational_schema_fixes.sql), then [011_storage_and_worker_schedule.sql](file:///D:/thalos-backend-v2/database/migrations/new/011_storage_and_worker_schedule.sql).
  5. **Vector RAG RPC (`006` lines 16–54 ONLY):** Run ONLY `CREATE OR REPLACE FUNCTION match_document_chunks(...)` from `database/migrations/006_vector_index.sql` (skip `CREATE INDEX CONCURRENTLY ... ivfflat` until dimensioned vectors exist).
  6. **Restore Any Archived v1 Rows:** Run [012_restore_v1_archive_data.sql](file:///D:/thalos-backend-v2/database/migrations/new/012_restore_v1_archive_data.sql) to copy any existing rows from `leads_v1_archive` / `clients_v1_archive` into canonical v2 tables.
  7. **Post-Migration Verification:** Run the read-only queries in Step 3 of [database/migrations/new/README.md](file:///D:/thalos-backend-v2/database/migrations/new/README.md).

### Rollback Safety
- Reverse-order non-destructive rollback scripts live in `database/migrations/new/rollbacks/`:
  1. `011_storage_and_worker_schedule.down.sql`
  2. `010_operational_schema_fixes.down.sql`
  3. `000_v1_to_v2_reconcile.down.sql`
