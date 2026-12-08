# Operator Runbook & Verification Checklist

## 1. Operator Workflow Script

The consolidated Windows PowerShell workflow is located at:
- [supabase-phase1-deploy.ps1](file:///D:/thalos-backend-v2/scripts/supabase-phase1-deploy.ps1)

It executes 10 sequential stages and stops immediately on any unexpected error (`$ErrorActionPreference = 'Stop'` + `$LASTEXITCODE` checks):
1. **Preflight checks:** Verifies active Git branch (`feature/revenue-operations-outreach`), Supabase CLI binary, and authenticated session (`supabase whoami`).
2. **Project identity verification:** Confirms `bsrwfaltzhrqyjatojgc` (`Thalos`, `ACTIVE_HEALTHY`, `ap-southeast-2`) and Postgres connection via `--read-only`.
3. **Migration status inspection:** Queries `migration list`, `public` tables, `_schema_migrations`, and `storage.buckets`.
4. **Backup verification:** Checks `supabase backups list`, `-SchemaBackupPath`, `-DataBackupPath`, `-RolesBackupPath`, and Docker availability. In `-Mode Apply`, stops immediately unless `pitr_enabled=true` or **both** schema and data backup artifacts exist and are non-empty.
5. **Migration validation:** Computes SHA-256 hash and fails if known SQL defects (`*_pkey` collision in `000`, missing `approval_queue.updated_at`, active `CREATE INDEX CONCURRENTLY`, or missing `BEGIN;...COMMIT;` wrapper) are present.
6. **Deployment preview:** Prints target SQL path, SHA-256 checksum, and current remote tables.
7. **Explicit production approval:** Halts in `-Mode DryRun`. In `-Mode Apply`, requires interactive input matching `APPLY TO PRODUCTION bsrwfaltzhrqyjatojgc`.
8. **Migration deployment:** Executes the validated SQL via `supabase db query --remote bsrwfaltzhrqyjatojgc --file ... --yes` (never hides errors or repairs migration history automatically).
9. **Post-deployment verification:** Runs read-only assertions across tables, seeded counts, `outreach-attachments` bucket, `match_document_chunks`, and `approval_queue.updated_at`.
10. **Execution report generation:** Saves a secret-free timestamped markdown report under `docs/audits/supabase-phase-1/runs/`.

---

## 2. Step-by-Step Runbook

1. **Start Docker Desktop** and capture a **complete** pre-deployment logical backup (schema + data + roles):
   ```powershell
   $ts = Get-Date -Format "yyyyMMdd-HHmmss"
   New-Item -ItemType Directory -Path "backups\$ts" -Force | Out-Null
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --file "backups\$ts\schema.sql"
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --data-only --file "backups\$ts\data.sql"
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --role-only --file "backups\$ts\roles.sql"
   ```
2. **Run Dry-Run Validation (with backup verification):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1 -Mode DryRun -SchemaBackupPath "backups\$ts\schema.sql" -DataBackupPath "backups\$ts\data.sql" -RolesBackupPath "backups\$ts\roles.sql"
   ```
   Verify exit code `0` and `DRY_RUN_PASSED` in the generated report under `docs/audits/supabase-phase-1/runs/`.
3. **Run Approved Production Deployment:**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1 -Mode Apply -SchemaBackupPath "backups\$ts\schema.sql" -DataBackupPath "backups\$ts\data.sql" -RolesBackupPath "backups\$ts\roles.sql"
   ```
   Type `APPLY TO PRODUCTION bsrwfaltzhrqyjatojgc` when prompted.
4. **Run Post-Deployment Supabase Advisor Check:**
   ```powershell
   npx -y supabase issues --remote=bsrwfaltzhrqyjatojgc --output-format json
   ```

---

## 3. Phase 1 Verification Checklist

| # | Verification Item | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| 1 | Git branch is `feature/revenue-operations-outreach` | **PASS** | `git status -sb` |
| 2 | Supabase CLI authenticated (`yugantargrowth@gmail.com`) | **PASS** | `supabase whoami` |
| 3 | Target project `bsrwfaltzhrqyjatojgc` (`Thalos`) verified | **PASS** | `supabase projects list` + `SELECT current_database()` |
| 4 | Remote DB actual schema & row counts audited read-only | **PASS** | 9 v1 tables; 5 rows in `system_settings`; 0 in others |
| 5 | Pre-deployment complete SQL backup captured (`schema.sql` + `data.sql`) | **BLOCKED** | Docker Desktop daemon not running; `pitr_enabled=false`, `backups=[]` |
| 6 | Fix `000_v1_to_v2_reconcile.sql`, rollback & `MASTER_SUPABASE_MIGRATION.sql` (`*_pkey` renames) | **PASS** | Verified in `tests/unit/migrations.test.ts` + `DryRun` Step 5 |
| 7 | Fix `approval_queue.updated_at` for `expire_approvals()` & idempotency (`001`–`006`, `009`, `010`) | **PASS** | Verified in `tests/unit/migrations.test.ts` (`423/423` Vitest PASS) |
| 8 | Dry-run validation passes on corrected `MASTER_SUPABASE_MIGRATION.sql` | **PASS** | `phase1-run-20261205-022200.md` (`DRY_RUN_PASSED_BACKUP_REQUIRED_FOR_APPLY`) |
| 9 | Local Docker Postgres container reconciliation & rollback tests | **BLOCKED** | Docker Desktop daemon not running |
| 10 | Production migrations applied & verified on `bsrwfaltzhrqyjatojgc` | **NOT VERIFIED (Not Executed)** | Waiting for backup + explicit founder approval |
