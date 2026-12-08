# Mission A & B: Environment & Repository Database Audit

**Audit Date:** 2026-12-05 (IST)  
**Repository:** `D:\thalos-backend-v2` (`yugantargrowth-cmyk/Thalos`)  
**Target Supabase Project:** `bsrwfaltzhrqyjatojgc`  

---

## 1. Mission A — Environment Audit

| Check | Observed Result | Status | Evidence |
| :--- | :--- | :--- | :--- |
| Git branch & remote | Branch `feature/revenue-operations-outreach` tracking `origin/feature/revenue-operations-outreach` at commit `767c2f4` (`https://github.com/yugantargrowth-cmyk/Thalos.git`), clean before Phase 1 audit artifacts | **PASS** | `git status -sb` / `git remote -v` / `git log -n 5 --oneline` |
| Supabase CLI installation | Not installed globally on PATH (`Get-Command supabase` fails), but runnable via `npx -y supabase` (v3.5.0 cached in `%LOCALAPPDATA%\npm-cache\_npx\...\@supabase\cli-windows-x64\bin\supabase.exe`) | **PASS (via npx/cache)** | `npx -y supabase --version` -> `3.5.0` |
| Supabase CLI authentication | Authenticated in Windows Credential Manager (`LegacyGeneric:target=Supabase CLI:supabase`) | **PASS** | `supabase whoami` -> `{"id":"0e1dbd83-b8df-4494-acd2-dba08c68a450","email":"yugantargrowth@gmail.com","username":"yugantargrowth-cmyk"}` |
| Supabase project linking | **NOT linked locally.** No `supabase/` or `.supabase/` directory exists in `D:\thalos-backend-v2`; `supabase projects list` reports `"linked":false` and `"Cannot find project ref. Have you run supabase link?"` | **FAIL (Actionable via `--remote` or `supabase link`)** | `Test-Path supabase` -> `False`; `supabase projects list` -> `"linked":false` |
| Local Supabase config & env vars | `.env.example` lists 15 backend vars (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `OWNER_PIN_HASH`, `CREDENTIAL_MASTER_KEY`, etc.). `.env` does not exist; `.env.local` has only `VERCEL_OIDC_TOKEN`. `settings.json` has placeholder `supabase.url=https://your-project.supabase.co` | **NOT CONFIGURED LOCALLY** | `Get-ChildItem .env*`, `settings.json` inspection, `src/lib/config.ts` |
| Backup tooling (`pg_dump` / Docker) | `pg_dump` and `psql` are not installed on PATH. `docker.exe` is installed (`C:\Program Files\Docker\Docker\resources\bin\docker.exe`), but Docker Desktop daemon is not running (`npipe:////./pipe/dockerDesktopLinuxEngine` unavailable) | **BLOCKED (Docker stopped / pg_dump missing)** | `Get-Command pg_dump, docker`, `docker info` |
| Existing deployment config | Vercel `.vercel/repo.json` points to `"directory": "."` (must be `frontend` in Vercel UI). Backend `src/lib/config.ts` defaults `EXPECTED_SUPABASE_PROJECT_REF` to `bsrwfaltzhrqyjatojgc` and validates production secrets on boot | **VERIFIED** | `.vercel/repo.json`, `.github/workflows/ci.yml`, `docs/deployment/RAILWAY_AND_VERCEL_SETUP.md` |

---

## 2. Mission B — Repository Database Audit

### 2.1 Complete SQL File Inventory (`database/`)

| File | Purpose | Dependencies | Idempotency / Safety Assessment |
| :--- | :--- | :--- | :--- |
| [000_preflight_inspect.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_preflight_inspect.sql) | Read-only inspection of extensions, tables, columns (`leads`, `clients`, `audit_log`), policies, triggers, `pg_stat_user_tables` | None | Read-only, but misses `pg_indexes` / `pg_constraint` and relies on approximate `n_live_tup` |
| [000_v1_to_v2_reconcile.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_v1_to_v2_reconcile.sql) | Archives incompatible v1 `leads`, `clients`, `audit_log` to `*_v1_archive` | None | **CRITICAL BUG:** Fails to rename `leads_pkey`, `clients_pkey`, `audit_log_pkey` indexes |
| [001_extensions_and_config.sql](file:///D:/thalos-backend-v2/database/migrations/001_extensions_and_config.sql) | Extensions (`uuid-ossp`, `pgcrypto`, `vector`), `system_config`, `tax_rates`, `set_updated_at()` | None | **Non-idempotent:** Duplicate `tax_rates` inserts; bare `CREATE POLICY` |
| [002_agents_and_workflows.sql](file:///D:/thalos-backend-v2/database/migrations/002_agents_and_workflows.sql) | `agents` (9 seeded), `tools` (25 seeded), `workflow_definitions` (7 seeded), `workflow_runs`, `jobs`, job RPCs (`claim_next_job`, `reclaim_expired_leases`, `move_to_dead_letter`) | `001` (`set_updated_at()`) | **Non-idempotent:** Bare `CREATE INDEX` (on `workflow_runs`, `jobs`), `CREATE TRIGGER` (x4), `CREATE POLICY` (x5) |
| [003_business_layer.sql](file:///D:/thalos-backend-v2/database/migrations/003_business_layer.sql) | `leads`, `lead_activities`, `follow_ups`, `clients`, `projects`, `tasks` | `000` (if v1 exists), `001` (`set_updated_at()`) | **Non-idempotent:** Bare `CREATE INDEX`, `CREATE TRIGGER`, `CREATE POLICY`; collides with v1 `leads`/`clients` and `*_pkey` |
| [004_finance.sql](file:///D:/thalos-backend-v2/database/migrations/004_finance.sql) | `proposals`, `invoice_number_seq`, `next_invoice_number()`, `invoices`, `payments`, `update_invoice_balance()`, `approval_queue`, `expire_approvals()` | `001`, `002` (`workflow_runs`), `003` (`leads`, `clients`) | **CRITICAL BUG:** `expire_approvals()` updates `approval_queue.updated_at`, which does not exist. Bare `CREATE INDEX`/`TRIGGER`/`POLICY` |
| [005_knowledge_integrations_audit.sql](file:///D:/thalos-backend-v2/database/migrations/005_knowledge_integrations_audit.sql) | `documents`, `document_chunks`, `knowledge_nodes`, `integrations` (8 seeded), `integration_health_tests`, `tool_executions`, `conversations`, `daily_briefs`, `audit_log`, `prevent_audit_mutation()` | `000` (if v1 `audit_log` exists), `001`, `002` (`jobs`, `workflow_runs`) | **Non-idempotent:** Bare `CREATE INDEX`, `CREATE TRIGGER`, `CREATE POLICY`; collides with v1 `audit_log` and `audit_log_pkey` |
| [006_vector_index.sql](file:///D:/thalos-backend-v2/database/migrations/006_vector_index.sql) | `CREATE INDEX CONCURRENTLY ... ivfflat` on `document_chunks` + `match_document_chunks(...)` RPC | `005` (`documents`, `document_chunks`) | **FAILS if run in full:** `CONCURRENTLY` fails inside transactions AND `ivfflat` fails on untyped `vector` column. RPC block (lines 16–54) is valid |
| [007_memory_provenance_and_supersession.sql](file:///D:/thalos-backend-v2/database/migrations/007_memory_provenance_and_supersession.sql) | Adds `confidence`, `verification_status`, `status`, `superseded_by`, `scope` to `knowledge_nodes` | `005` (`knowledge_nodes`) | Idempotent (`IF NOT EXISTS`, `DO $$`) |
| [008_refresh_agent_definitions.sql](file:///D:/thalos-backend-v2/database/migrations/008_refresh_agent_definitions.sql) | Upserts 9 canonical agents to `1.1.0` | `002` (`agents`) | Idempotent (`ON CONFLICT DO UPDATE`) |
| [009_revenue_operations_outreach.sql](file:///D:/thalos-backend-v2/database/migrations/009_revenue_operations_outreach.sql) | Extends `leads` & `follow_ups`; creates `lead_imports`, `message_templates` (4 seeded), `outreach_attachments`, `outreach_campaigns`, `outreach_messages` | `001`, `003` (`leads`, `follow_ups`, `tasks`), `004` (`approval_queue`) | **Non-idempotent:** Bare `CREATE TRIGGER` (x3), `CREATE POLICY` (x5) |
| [010_operational_schema_fixes.sql](file:///D:/thalos-backend-v2/database/migrations/new/010_operational_schema_fixes.sql) | Adds `leads.estimated_value`, `projects.progress_percent`, `tasks.client_id`, `owner_id`/`workspace_id`, `approval_queue.reason`/`risk_level`, `tool_executions.idempotency_key`; seeds `supabase` & `openai` in `integrations`; creates `_schema_migrations` | `001`–`009` | Idempotent (`IF NOT EXISTS`, `DO $$`, `ON CONFLICT DO NOTHING`) |
| [011_storage_and_worker_schedule.sql](file:///D:/thalos-backend-v2/database/migrations/new/011_storage_and_worker_schedule.sql) | Adds `storage_provider`/`storage_bucket` to `outreach_attachments`; creates bucket `outreach-attachments` + `storage.objects` policy; creates `worker_schedules` (4 jobs seeded) | `001`, `009`, `010`, Supabase `storage` schema | Idempotent; **Privilege Risk:** `CREATE POLICY ON storage.objects` requires storage table ownership/SQL Editor role |
| [012_restore_v1_archive_data.sql](file:///D:/thalos-backend-v2/database/migrations/new/012_restore_v1_archive_data.sql) | Copies rows from `leads_v1_archive` / `clients_v1_archive` to v2 tables | `000`, `003`, `010` | Idempotent (`ON CONFLICT (phone) DO NOTHING`, `ON CONFLICT (version) DO NOTHING`) |
| [MASTER_SUPABASE_MIGRATION.sql](file:///D:/thalos-backend-v2/database/migrations/new/MASTER_SUPABASE_MIGRATION.sql) | Single-run bundle combining `000`, `001`–`005`, `007`–`009`, `010`, `011`, `006` RPC only, `012`, verification SELECT | None (standalone bundle) | **FAILS ON CURRENT REMOTE DB:** Inherits `*_pkey` collision from `000`, `expire_approvals()` bug from `004`, and leaves DB half-migrated if aborted mid-run |
| Rollbacks (`009.down`, `000.down`, `010.down`, `011.down`) | Reverse-order rollback scripts | Reverse order `011` -> `010` -> `009` -> `000` | `000_v1_to_v2_reconcile.down.sql` runs `DROP TABLE public.clients/leads` without `CASCADE`, so it fails unless `003`/`004`/`009` dependent tables are dropped first |

### 2.2 Runner & Code-to-Schema Findings

1. **`scripts/migrate.js` cannot deploy to Supabase:**
   - Uses `supabase.rpc('exec_sql', { sql })`, which does not exist on the remote database or in migrations `001`–`012`.
   - Reads all `database/migrations/*.sql` in alphabetical order, which executes `006_vector_index.sql` (including `CREATE INDEX CONCURRENTLY` on untyped `vector`) immediately after `005` and fails.
   - Ignores `database/migrations/new/`.
2. **Missing table in migrations vs backend service (`marketing_posts`):**
   - `src/business/marketingService.ts` queries `marketing_posts` (`draftPost`, `submitForApproval`, `approvePost`, `publishPost`). No migration creates `marketing_posts`. Currently `MarketingService` is not mounted in `src/api/app.ts`, so API boot is unaffected, but calling `MarketingService` against Supabase will fail.
3. **Unmounted legacy v1 files:**
   - `src/api/auth.ts` (`thalos_sessions`), `src/api/chat.ts` (`chat_messages`), `src/api/knowledge.ts` (`knowledge_chunks`), and `src/lib/rag.ts` (`knowledge_chunks`) are unmounted v1 remnants not imported by `src/api/app.ts`.
