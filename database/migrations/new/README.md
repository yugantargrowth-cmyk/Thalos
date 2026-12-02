# Supabase SQL Editor Migration Guide (`database/migrations/new/`)

**Target Supabase Project:** `bsrwfaltzhrqyjatojgc`  
**Dashboard SQL Editor:** `https://supabase.com/dashboard/project/bsrwfaltzhrqyjatojgc/sql/new`

> [!IMPORTANT]
> Do **not** edit `database/migrations/001` through `009`.  
> Apply migrations strictly in order using the Supabase SQL Editor.

---

## Step 1: Apply Base Migrations (`001`–`009`) If Not Yet Applied

Check whether your Supabase project already has tables (`leads`, `agents`, `integrations`, `outreach_messages`).  
If the project is fresh/empty, copy and run each file from `database/migrations/` in exact numerical order:

1. `database/migrations/001_extensions_and_config.sql`
2. `database/migrations/002_agents_and_workflows.sql`
3. `database/migrations/003_business_layer.sql`
4. `database/migrations/004_finance.sql`
5. `database/migrations/005_knowledge_integrations_audit.sql`
6. `database/migrations/007_memory_provenance_and_supersession.sql`
7. `database/migrations/008_refresh_agent_definitions.sql`
8. `database/migrations/009_revenue_operations_outreach.sql`
9. *(Optional — run only after ingesting >=100 document chunks, or run now for `match_document_chunks` RPC)*: `database/migrations/006_vector_index.sql`  
   *(Note: `006` uses `CREATE INDEX CONCURRENTLY`, which in Supabase SQL Editor must be run in its own single-statement query outside a transaction block, or run `match_document_chunks` function separately.)*

---

## Step 2: Apply New Operational Migrations (`database/migrations/new/`)

Run these two files in exact order after `001`–`009`:

1. **`database/migrations/new/010_operational_schema_fixes.sql`**
   - Adds `leads.estimated_value`
   - Adds `projects.progress_percent` and workspace columns
   - Adds `tasks.client_id` and workspace columns
   - Adds `workspace_id` / `owner_id` to `clients`, `proposals`, `invoices`, `documents`, `approval_queue`
   - Adds `approval_queue.reason` and `approval_queue.risk_level`
   - Adds `tool_executions.idempotency_key` + partial index
   - Seeds `supabase` and `openai` in `integrations`
   - Creates `_schema_migrations` tracking table and records `010`

2. **`database/migrations/new/011_storage_and_worker_schedule.sql`**
   - Adds `outreach_attachments.storage_provider` and `storage_bucket`
   - Provisions private Supabase Storage bucket `outreach-attachments` (10 MB limit; JPG, PNG, WebP, PDF) + `service_role` policy
   - Creates `worker_schedules` table with RLS and seeds `scan_follow_ups`, `mark_overdue_invoices`, `monitor_pipeline`, and `expire_approvals`
   - Records `011` in `_schema_migrations`

---

## Step 3: Verify Applied Schema

Run this read-only verification query in Supabase SQL Editor after Step 2:

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

SELECT integration_id, status FROM integrations ORDER BY priority;
SELECT job_type, enabled, interval_seconds FROM worker_schedules ORDER BY job_type;
```

---

## Rollback Files (Only If Needed)

Non-destructive rollback scripts are stored in `database/migrations/new/rollbacks/` in reverse order:
1. `database/migrations/new/rollbacks/011_storage_and_worker_schedule.down.sql`
2. `database/migrations/new/rollbacks/010_operational_schema_fixes.down.sql`
