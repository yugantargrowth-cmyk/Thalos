# Supabase SQL Editor Migration Guide (`database/migrations/new/`)

**Target Supabase Project:** `bsrwfaltzhrqyjatojgc`  
**Dashboard SQL Editor:** `https://supabase.com/dashboard/project/bsrwfaltzhrqyjatojgc/sql/new`

> [!IMPORTANT]
> Do **not** edit `database/migrations/001` through `009`.  
> **Fastest option (Single Run):** Run **`database/migrations/new/000_preflight_inspect.sql`** first (read-only), then run **`database/migrations/new/MASTER_SUPABASE_MIGRATION.sql`** in one click inside Supabase SQL Editor (it bundles Step 0 + Step 1 + Step 2 + Step 3 verification safely with zero data loss). Or follow the step-by-step order below.

---

## Step 0: Read-Only Inspection & Zero-Data-Loss v1 Reconciliation

If your live database has v1 tables (`approvals`, `audit_log`, `chat_messages`, `clients`, `finance_entries`, `knowledge_chunks`, `leads`, `system_settings`, `thalos_sessions`) and lacks v2 tables (`agents`, `approval_queue`, `integrations`, `projects`, `tasks`, etc.):

1. Run **`database/migrations/new/000_preflight_inspect.sql`** (read-only) to inspect existing columns, triggers, policies, and row counts.
2. Run **`database/migrations/new/000_v1_to_v2_reconcile.sql`** (non-destructive):
   - Enables `uuid-ossp`, `pgcrypto`, and `vector`.
   - Safely renames incompatible v1 `leads`, `clients`, and `audit_log` tables to `leads_v1_archive`, `clients_v1_archive`, and `audit_log_v1_archive` (only if they lack v2 columns) so `003` and `005` never collide or lose data.

---

## Step 1: Apply Base Migrations (`001`–`005`, `007`–`009`)

Copy and run each file from `database/migrations/` in exact order:

1. `database/migrations/001_extensions_and_config.sql`
2. `database/migrations/002_agents_and_workflows.sql`
3. `database/migrations/003_business_layer.sql`
4. `database/migrations/004_finance.sql`
5. `database/migrations/005_knowledge_integrations_audit.sql`
6. `database/migrations/007_memory_provenance_and_supersession.sql`
7. `database/migrations/008_refresh_agent_definitions.sql`
8. `database/migrations/009_revenue_operations_outreach.sql`

---

## Step 2: Apply New Operational Migrations (`database/migrations/new/`)

Run these files in exact order after Step 1:

1. **`database/migrations/new/010_operational_schema_fixes.sql`**
   - Adds `leads.estimated_value`, `projects.progress_percent`, `tasks.client_id`, workspace scoping columns, `approval_queue.reason`/`risk_level`, `tool_executions.idempotency_key`
   - Seeds `supabase` and `openai` in `integrations`
   - Creates `_schema_migrations` and records `010`
2. **`database/migrations/new/011_storage_and_worker_schedule.sql`**
   - Adds `outreach_attachments.storage_provider` and `storage_bucket`
   - Provisions private Supabase Storage bucket `outreach-attachments` (10 MB limit; JPG, PNG, WebP, PDF) + `service_role` policy
   - Creates `worker_schedules` table (`cron_expression`, `interval_seconds`, `run_count`, RLS) and seeds `scan_follow_ups`, `mark_overdue_invoices`, `monitor_pipeline`, and `expire_approvals`
   - Records `011` in `_schema_migrations`
3. **Vector RAG RPC (`006_vector_index.sql` lines 16–54 only):**
   - Run **only** the `CREATE OR REPLACE FUNCTION match_document_chunks(...)` block from `database/migrations/006_vector_index.sql`.
   - Do **not** run `CREATE INDEX CONCURRENTLY ... ivfflat` until `document_chunks.embedding` has fixed dimensions (e.g., `vector(768)`) and >=100 chunks exist.
4. **Optional v1 Archive Restore (if `*_v1_archive` tables were created in Step 0):**
   - Run **`database/migrations/new/012_restore_v1_archive_data.sql`** to copy any archived v1 `leads` and `clients` rows into the canonical v2 tables cleanly.
5. **`database/migrations/new/013_invoice_seq_and_tool_approval_alignment.sql`**
   - Sequence-backed `next_invoice_number()` and `build_invoice` `requires_approval = TRUE`.
6. **`database/migrations/new/015_lead_contact_channels_and_schema_integrity.sql`**
   - Allows email-only and website-only leads (`leads.phone` nullable) while enforcing `leads_contact_channel_required`, plus `lower(email)` and `lower(website)` indexes.

---

## Step 3: Verify Applied Schema

```sql
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;
SELECT version, file_name, applied_at FROM _schema_migrations ORDER BY version;
SELECT integration_id, status FROM integrations ORDER BY priority;
SELECT job_type, enabled, cron_expression, interval_seconds FROM worker_schedules ORDER BY job_type;
SELECT id, name, public, file_size_limit FROM storage.buckets WHERE id = 'outreach-attachments';
```

---

## Rollback Files (Only If Needed)

Non-destructive rollback scripts are stored in `database/migrations/new/rollbacks/` in reverse order:
1. `database/migrations/new/rollbacks/011_storage_and_worker_schedule.down.sql`
2. `database/migrations/new/rollbacks/010_operational_schema_fixes.down.sql`
3. `database/migrations/new/rollbacks/000_v1_to_v2_reconcile.down.sql`
