# Mission D: Recovery Plan (`bsrwfaltzhrqyjatojgc`)

> **Status:** Prepared only. **No production SQL or schema modifications have been executed.**

---

## 1. Verified Backup Procedure (Mandatory Before Any Write)

Because `supabase backups list --remote=bsrwfaltzhrqyjatojgc` confirmed **`pitr_enabled: false`** and **`backups: []`**, there is no automated Supabase restore point.

### Option A — Full Logical SQL Dump (Recommended)
1. Start **Docker Desktop** on Windows (or install PostgreSQL client tools so `pg_dump` is on PATH).
2. Run a full schema + data dump via Supabase CLI before any schema change:
   ```powershell
   mkdir backups -Force
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --file backups\pre_phase1_schema.sql
   npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --data-only --file backups\pre_phase1_data.sql
   ```
3. Verify both `.sql` files are non-empty (`Get-Item backups\pre_phase1_*.sql | Select-Object Name, Length`) and contain `system_settings` (5 rows).

### Option B — Read-Only Logical Row-Count & Settings Export (Fallback if Docker is unavailable)
Given 8 of 9 tables currently have `0` rows and only `system_settings` has `5` non-secret rows, export `system_settings` and exact row counts via read-only CLI query:
```powershell
npx -y supabase db query --remote=bsrwfaltzhrqyjatojgc --read-only --output-format json "SELECT key, value, updated_at FROM public.system_settings ORDER BY key;" > backups\pre_phase1_system_settings.json
```

---

## 2. Required SQL Corrections (Before Deployment)

Do **not** run `MASTER_SUPABASE_MIGRATION.sql` or `000_v1_to_v2_reconcile.sql` until these exact SQL defects are fixed and approved:

### Fix 1 — Rename Primary Key Constraints/Indexes in `000_v1_to_v2_reconcile.sql` (and `MASTER_SUPABASE_MIGRATION.sql`)
Add PK constraint/index renames inside each of the 3 blocks of `000_v1_to_v2_reconcile.sql`:

```sql
-- Inside block 1 (leads):
ALTER INDEX IF EXISTS public.leads_pkey RENAME TO v1_archive_leads_pkey;
ALTER TABLE public.leads_v1_archive DROP CONSTRAINT IF EXISTS leads_status_check;

-- Inside block 2 (clients):
ALTER INDEX IF EXISTS public.clients_pkey RENAME TO v1_archive_clients_pkey;
ALTER TABLE public.clients_v1_archive DROP CONSTRAINT IF EXISTS clients_status_check;

-- Inside block 3 (audit_log):
ALTER INDEX IF EXISTS public.audit_log_pkey RENAME TO v1_archive_audit_log_pkey;
```
*(Note: `ALTER INDEX ... RENAME` on a PK index automatically renames the backing `PRIMARY KEY` constraint in PostgreSQL, freeing `leads_pkey`, `clients_pkey`, and `audit_log_pkey` for `003` and `005` while preserving `finance_entries_client_id_fkey` pointing to `clients_v1_archive`.)*

And update `database/migrations/new/rollbacks/000_v1_to_v2_reconcile.down.sql` to rename `v1_archive_*_pkey` back if restored.

### Fix 2 — Fix `approval_queue.updated_at` for `expire_approvals()`
In `010_operational_schema_fixes.sql` (and `MASTER_SUPABASE_MIGRATION.sql`), add `updated_at` to `approval_queue` (and a trigger using `set_updated_at()`):

```sql
ALTER TABLE approval_queue
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'approval_queue_updated_at'
  ) THEN
    CREATE TRIGGER approval_queue_updated_at
      BEFORE UPDATE ON approval_queue
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END $$;
```

### Fix 3 — Transaction & Failure Containment
- Wrap the deployment SQL in a transaction (`BEGIN; ... COMMIT;`) when executing via `supabase db query --remote=bsrwfaltzhrqyjatojgc --file ...` so any unexpected SQL error rolls back cleanly instead of leaving `000`–`002` half-applied.
- Keep `006_vector_index.sql` lines 1–14 (`CREATE INDEX CONCURRENTLY`) **excluded** until `document_chunks.embedding` has fixed dimensions and >= 100 chunks.
- Optionally record `001`–`009` + `000` in `_schema_migrations` alongside `010`, `011`, `012`, and add a follow-up migration for `marketing_posts` if `MarketingService` is enabled in future phases.

---

## 3. Supabase CLI Commands (Deployment & Verification)

> Run via `scripts\supabase-phase1-deploy.ps1` (uses `npx -y supabase` or cached `supabase.exe`).

1. **Link check / project identity (read-only):**
   ```powershell
   npx -y supabase whoami
   npx -y supabase projects list
   ```
2. **Dry-run preflight & SQL validation (no writes):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1 -Mode DryRun
   ```
3. **Apply approved corrected SQL bundle (only after Fix 1 + Fix 2 + Backup + Explicit Approval):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1 -Mode Apply -BackupPath .\backups\pre_phase1_schema.sql
   ```
   *(Internally runs `supabase db query --remote=bsrwfaltzhrqyjatojgc --file <approved_sql> --yes` after interactive confirmation.)*

---

## 4. Dry-Run Deployment Procedure

1. Run `.\scripts\supabase-phase1-deploy.ps1 -Mode DryRun`.
2. Confirm Steps `1`–`4` pass and Step `5` validates the corrected SQL bundle (`SHA-256` logged, zero known defect patterns).
3. Confirm Step `7` halts cleanly in `DryRun` mode with `DRY_RUN_PASSED` and zero remote writes.
4. Optionally validate the corrected SQL locally against an ephemeral Postgres/Supabase container if Docker Desktop is started (`supabase start` + `supabase db reset`).

---

## 5. Post-Deployment Verification Procedure

Execute read-only queries via `supabase db query --remote=bsrwfaltzhrqyjatojgc --read-only`:
1. Confirm all expected `public` tables exist (26 v2 tables + `_schema_migrations` + 3 `*_v1_archive` tables + 6 untouched v1 tables = 36 tables).
2. Confirm `agents` has `9` rows (`version = '1.1.0'`), `tools` has `25` rows, `workflow_definitions` has `7` rows, `integrations` has `10` rows (including `supabase` and `openai`), `message_templates` has `4` rows, `worker_schedules` has `4` enabled rows.
3. Confirm `storage.buckets` contains `outreach-attachments` (`public = false`, `file_size_limit = 10485760`) and `pg_policies` on `storage.objects` contains `service_role_outreach_attachments`.
4. Confirm `match_document_chunks` and `expire_approvals` exist, and `approval_queue.updated_at` column exists.
5. Confirm RLS (`relrowsecurity = true`) and policies exist on all v2 tables.
6. Run `supabase issues --remote=bsrwfaltzhrqyjatojgc` to confirm no new security errors.
