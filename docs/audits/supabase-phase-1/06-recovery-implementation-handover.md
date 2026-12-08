# THALOS Phase 1 — Recovery Implementation Handover

**Date:** 2026-12-05 (IST)  
**Target Supabase Project:** `bsrwfaltzhrqyjatojgc` (`Thalos`, `ap-southeast-2`)  
**Production Deployment Executed:** **NO** (waiting for explicit approval & pre-deployment backup)

---

## 1. Every Code & Documentation Change

| File | Change Summary |
| :--- | :--- |
| [000_v1_to_v2_reconcile.sql](file:///D:/thalos-backend-v2/database/migrations/new/000_v1_to_v2_reconcile.sql) | Added idempotent PK index renames (`leads_pkey` -> `v1_archive_leads_pkey`, `clients_pkey` -> `v1_archive_clients_pkey`, `audit_log_pkey` -> `v1_archive_audit_log_pkey`) checking `pg_index` ownership on `*_v1_archive` |
| [000_v1_to_v2_reconcile.down.sql](file:///D:/thalos-backend-v2/database/migrations/new/rollbacks/000_v1_to_v2_reconcile.down.sql) | Restores `v1_archive_*_pkey` and secondary archive indexes back to original names; guards against dropping `leads`/`clients` while dependent v2 FKs exist |
| [010_operational_schema_fixes.sql](file:///D:/thalos-backend-v2/database/migrations/new/010_operational_schema_fixes.sql) | Ensures `set_updated_at()` exists (`CREATE OR REPLACE`), adds `approval_queue.updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`, creates `approval_queue_updated_at` trigger idempotently, and ensures `expire_approvals()` is valid |
| [010_operational_schema_fixes.down.sql](file:///D:/thalos-backend-v2/database/migrations/new/rollbacks/010_operational_schema_fixes.down.sql) | Restores `expire_approvals()` without `updated_at`, drops `approval_queue_updated_at` trigger and `approval_queue.updated_at` |
| [001_extensions_and_config.sql](file:///D:/thalos-backend-v2/database/migrations/001_extensions_and_config.sql) | Made `tax_rates` default seed conditional (`WHERE NOT EXISTS`) and guarded RLS policies with `DROP POLICY IF EXISTS` |
| [002_agents_and_workflows.sql](file:///D:/thalos-backend-v2/database/migrations/002_agents_and_workflows.sql) | Added `IF NOT EXISTS` to all indexes and `DROP TRIGGER IF EXISTS` / `DROP POLICY IF EXISTS` guards |
| [003_business_layer.sql](file:///D:/thalos-backend-v2/database/migrations/003_business_layer.sql) | Added `IF NOT EXISTS` to all indexes and `DROP TRIGGER IF EXISTS` / `DROP POLICY IF EXISTS` guards |
| [004_finance.sql](file:///D:/thalos-backend-v2/database/migrations/004_finance.sql) | Added `approval_queue.updated_at`, `approval_queue_updated_at` trigger, `IF NOT EXISTS` on indexes, and `DROP TRIGGER IF EXISTS` / `DROP POLICY IF EXISTS` guards |
| [005_knowledge_integrations_audit.sql](file:///D:/thalos-backend-v2/database/migrations/005_knowledge_integrations_audit.sql) | Added `IF NOT EXISTS` to all indexes and `DROP TRIGGER IF EXISTS` / `DROP POLICY IF EXISTS` guards |
| [006_vector_index.sql](file:///D:/thalos-backend-v2/database/migrations/006_vector_index.sql) | Commented out unconditional `CREATE INDEX CONCURRENTLY` (which fails in transactions and on untyped `vector`) while preserving `match_document_chunks(...)` RPC |
| [009_revenue_operations_outreach.sql](file:///D:/thalos-backend-v2/database/migrations/009_revenue_operations_outreach.sql) | Added `DROP TRIGGER IF EXISTS` and `DROP POLICY IF EXISTS` guards across all triggers and RLS policies |
| [MASTER_SUPABASE_MIGRATION.sql](file:///D:/thalos-backend-v2/database/migrations/new/MASTER_SUPABASE_MIGRATION.sql) | Rebuilt cleanly from fixed `000`–`012` scripts, wrapped in `BEGIN; ... COMMIT;` before the post-commit verification `SELECT` (includes `approval_queue_updated_at_ready` check) |
| [migrate.js](file:///D:/thalos-backend-v2/scripts/migrate.js) | Preserved `getMigrationPlan()`, added `getCanonicalDeploymentPlan()`, removed silent `.catch(() => null)` swallowing, and fails fast if `exec_sql` RPC is unavailable |
| [BACKUP_AND_RESTORE.md](file:///D:/thalos-backend-v2/docs/runbooks/BACKUP_AND_RESTORE.md) | Updated with verified Supabase CLI `3.5.0` `db dump` commands (`schema`, `--data-only`, `--role-only`), Docker dependency notice, SHA-256 verification, and restore steps |
| [supabase-phase1-deploy.ps1](file:///D:/thalos-backend-v2/scripts/supabase-phase1-deploy.ps1) | Hardened all 10 stages: isolates CLI `--workdir` in `$env:TEMP`, enforces both `-SchemaBackupPath` and `-DataBackupPath` (unless PITR), validates schema compatibility & partial states, validates SQL bundle checksum & defects, captures deployment logs, and verifies final remote schema |
| [migrations.test.ts](file:///D:/thalos-backend-v2/tests/unit/migrations.test.ts) | Added 4 regression tests verifying `*_pkey` rename/rollback, `approval_queue.updated_at` & `expire_approvals()`, `001`–`005`/`009` idempotency guards, `006` transaction safety, `MASTER_SUPABASE_MIGRATION.sql` `BEGIN/COMMIT`, and `getCanonicalDeploymentPlan()` |
| [.gitignore](file:///D:/thalos-backend-v2/.gitignore) | Added `backups/` and `*.sql.enc` to prevent accidental commits of database dumps |

---

## 2. Root Cause, Classification & Resolution Matrix

| Issue | Classification | Root Cause | Resolution |
| :--- | :--- | :--- | :--- |
| `000_v1_to_v2_reconcile.sql` missing `*_pkey` rename (`leads_pkey`, `clients_pkey`, `audit_log_pkey`) | **Production blocker** | `ALTER TABLE RENAME` leaves PK index names colliding with `003` & `005` `CREATE TABLE` | Fixed in `000`, `000.down.sql`, and `MASTER_SUPABASE_MIGRATION.sql` |
| `expire_approvals()` updates missing `approval_queue.updated_at` | **Production blocker** | `004_finance.sql` created `approval_queue` without `updated_at` | Added `updated_at` + `set_updated_at()` trigger in `004`, `010`, `MASTER_SUPABASE_MIGRATION.sql` (plus clean `010.down.sql`) |
| `006_vector_index.sql` `CREATE INDEX CONCURRENTLY` on untyped `vector` | **Production blocker** (if run in sequence) | `CONCURRENTLY` fails in transactions; `ivfflat` fails without fixed vector dimensions | Deferred `CREATE INDEX CONCURRENTLY` to manual post-embedding step; `match_document_chunks()` remains active |
| Non-idempotent `001`–`005` and `009` | **Potential blocker** | Bare `CREATE INDEX`/`TRIGGER`/`POLICY` & duplicate `tax_rates` inserts fail on re-run | Added `IF NOT EXISTS` / `DROP ... IF EXISTS` / `WHERE NOT EXISTS` guards + `BEGIN; ... COMMIT;` in `MASTER_SUPABASE_MIGRATION.sql` |
| Broken `scripts/migrate.js` (`exec_sql` RPC missing) | **Potential blocker** | PostgREST on Supabase does not expose `exec_sql` RPC; errors were previously swallowed | Updated `scripts/migrate.js` to fail fast with CLI guidance and expose `getCanonicalDeploymentPlan()` |
| Missing `marketing_posts` table (`src/business/marketingService.ts`) | **Dormant/unmounted functionality** (Safe to defer) | `MarketingService` is unit-tested only and not mounted in `src/api/app.ts` | Left untouched (no unnecessary schema objects added) |

---

## 3. Local Validation & Test Results

| Check | Status | Evidence / Exact Result |
| :--- | :--- | :--- |
| PowerShell AST syntax check (`scripts/supabase-phase1-deploy.ps1`) | **PASS** | `0` parse errors |
| `node scripts/migrate.js --dry-run` | **PASS** | Exit `0`; validated all 13 canonical migration files with SHA-256 checksums |
| `npm run typecheck` (`tsc --noEmit`) | **PASS** | Exit `0` |
| `npm run lint` (`eslint src tests`) | **PASS** | Exit `0` (`0` errors, `61` pre-existing warnings) |
| `npm test` (`vitest run`) | **PASS** | Exit `0`; **`55/55` test files passed, `423/423` tests passed** (including `10/10` in [migrations.test.ts](file:///D:/thalos-backend-v2/tests/unit/migrations.test.ts)) |
| `scripts/supabase-phase1-deploy.ps1 -Mode DryRun` (against `bsrwfaltzhrqyjatojgc` read-only) | **PASS (Validation) / BLOCKED (Backup)** | Exit `0` (`DRY_RUN_PASSED_BACKUP_REQUIRED_FOR_APPLY`): Steps 1, 2, 3, 5, 6 **PASS**; Step 4 **BLOCKED** (`PITR=false`, `PhysicalBackups=0`, `DockerRunning=False`); log: [phase1-run-20261205-022200.md](file:///D:/thalos-backend-v2/docs/audits/supabase-phase-1/runs/phase1-run-20261205-022200.md) |
| Local Supabase container (`supabase start`), live v1->v2 reconciliation test, rollback container test, `supabase db lint` | **BLOCKED** | Docker Desktop Linux engine pipe (`npipe:////./pipe/dockerDesktopLinuxEngine`) not running and `pg_dump`/`psql` not installed locally |

---

## 4. Backup Completeness & Remaining Production Risks

- **Backup Completeness:** **INCOMPLETE / NOT YET CAPTURED.** Supabase `pitr_enabled` is `false` and `backups` is `[]`, and Docker Desktop is not running locally. Therefore, **no complete schema + data dump has been taken yet**. `scripts/supabase-phase1-deploy.ps1 -Mode Apply` intentionally blocks execution until both `-SchemaBackupPath` and `-DataBackupPath` exist and are non-empty.
- **Remaining Production Risks:**
  1. **Local Docker container validation is `BLOCKED` until Docker Desktop is started.** While static SQL checks and mocked backend contracts (`423/423` tests) pass, live Postgres 17 execution of `MASTER_SUPABASE_MIGRATION.sql` and rollback scripts has not yet run against a local container.
  2. **`storage.objects` policy privilege in `011`:** `CREATE POLICY "service_role_outreach_attachments" ON storage.objects` requires storage-table ownership/SQL-Editor privileges; wrapping `MASTER_SUPABASE_MIGRATION.sql` in `BEGIN; ... COMMIT;` ensures any permission error rolls back cleanly with zero partial state.
  3. **Zero-row v1 footprint mitigates data loss:** Remote `leads`, `clients`, `audit_log`, `approvals`, `chat_messages`, `finance_entries`, `knowledge_chunks`, and `thalos_sessions` all have `0` rows (`system_settings` has `5` untouched rows).

---

## 5. Exact Commands for Shlok (Do Not Run `-Mode Apply` Until Ready)

1. **Start Docker Desktop**, wait until `docker info` succeeds, then capture a **complete** pre-deployment backup (schema + data + roles):
   ```powershell
   $ts = Get-Date -Format "yyyyMMdd-HHmmss"
   New-Item -ItemType Directory -Path "backups\$ts" -Force | Out-Null
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --file "backups\$ts\schema.sql"
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --data-only --file "backups\$ts\data.sql"
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --role-only --file "backups\$ts\roles.sql"
   ```
2. **Optional (Recommended) Local Container Verification** once Docker Desktop is running:
   ```powershell
   npx -y supabase start
   npx -y supabase db query --local --file database\migrations\new\MASTER_SUPABASE_MIGRATION.sql
   npx -y supabase stop
   ```
3. **Run Pre-Flight Dry-Run With Verified Backup Paths:**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1 -Mode DryRun -SchemaBackupPath "backups\$ts\schema.sql" -DataBackupPath "backups\$ts\data.sql" -RolesBackupPath "backups\$ts\roles.sql"
   ```
   Confirm final status is `DRY_RUN_PASSED` and Step 4 reports `PASS`.
4. **Execute Production Deployment (When Ready & Approved):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1 -Mode Apply -SchemaBackupPath "backups\$ts\schema.sql" -DataBackupPath "backups\$ts\data.sql" -RolesBackupPath "backups\$ts\roles.sql"
   ```
   Type `APPLY TO PRODUCTION bsrwfaltzhrqyjatojgc` when prompted.

---

## 6. Is Production Deployment Safe?

- **Right now (without Docker backup): NO — BLOCKED on pre-deployment backup (`pitr_enabled=false`, `backups=[]`) and live Postgres container validation.**
- **After capturing verified `schema.sql` + `data.sql` dumps (and optionally validating in `supabase start`) with the corrected `MASTER_SUPABASE_MIGRATION.sql`: YES — SAFE TO DEPLOY** (transactional `BEGIN; ... COMMIT;`, `*_pkey` collision fixed, `approval_queue.updated_at` fixed, and `0` business rows at risk in the v1 tables).
