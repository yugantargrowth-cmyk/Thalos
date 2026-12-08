# Migration Dependency Map & Exact Error Diagnosis

## 1. Migration Dependency Map

```mermaid
flowchart TD
  R["Remote v1 DB (9 tables, 0 business rows, *_pkey indexes)"] --> M000["000_v1_to_v2_reconcile.sql (Fix required: rename *_pkey!)"]
  M000 --> M001["001_extensions_and_config.sql (system_config, tax_rates, set_updated_at)"]
  M001 --> M002["002_agents_and_workflows.sql (agents, tools, workflow_definitions, workflow_runs, jobs)"]
  M001 --> M003["003_business_layer.sql (leads, lead_activities, follow_ups, clients, projects, tasks)"]
  M001 --> M004["004_finance.sql (proposals, invoices, payments, approval_queue, expire_approvals)"]
  M002 --> M004
  M003 --> M004
  M001 --> M005["005_knowledge_integrations_audit.sql (documents, document_chunks, knowledge_nodes, integrations, tool_executions, audit_log)"]
  M002 --> M005
  M005 --> M007["007_memory_provenance_and_supersession.sql (knowledge_nodes columns)"]
  M002 --> M008["008_refresh_agent_definitions.sql (refresh 9 agents)"]
  M001 --> M009["009_revenue_operations_outreach.sql (leads/follow_ups ext + outreach_* tables)"]
  M003 --> M009
  M004 --> M009
  M005 --> M010["010_operational_schema_fixes.sql (missing cols, supabase/openai seeds, _schema_migrations)"]
  M007 --> M010
  M008 --> M010
  M009 --> M010
  M010 --> M011["011_storage_and_worker_schedule.sql (outreach-attachments bucket + worker_schedules)"]
  M005 --> M006RPC["006_vector_index.sql lines 16-54 ONLY (match_document_chunks RPC)"]
  M011 --> M012["012_restore_v1_archive_data.sql (optional archive restore)"]
  M000 --> M012
```

### Key Foreign-Key Dependencies

- `finance_entries.client_id` (existing v1) -> `clients(id)` -> automatically rebinds to `clients_v1_archive(id)` when `000` renames `clients`
- `workflow_runs.workflow_id` -> `workflow_definitions(workflow_id)`
- `jobs.workflow_run_id` -> `workflow_runs(id)`
- `lead_activities.lead_id` -> `leads(id)` (`ON DELETE CASCADE`)
- `clients.converted_from_lead_id` -> `leads(id)`
- `projects.client_id` -> `clients(id)`
- `tasks.project_id` -> `projects(id)`, `tasks.parent_task_id` -> `tasks(id)`, `tasks.client_id` (added in `010`) -> `clients(id)`
- `proposals.lead_id` -> `leads(id)`, `proposals.client_id` -> `clients(id)`, `proposals.tax_rate_id` -> `tax_rates(id)`
- `invoices.client_id` -> `clients(id)`, `invoices.proposal_id` -> `proposals(id)`, `invoices.tax_rate_id` -> `tax_rates(id)`
- `payments.invoice_id` -> `invoices(id)`
- `approval_queue.workflow_run_id` -> `workflow_runs(id)`
- `document_chunks.document_id` -> `documents(id)` (`ON DELETE CASCADE`)
- `integration_health_tests.integration_id` -> `integrations(integration_id)` (why `010` seeds `supabase` & `openai`)
- `tool_executions.job_id` -> `jobs(id)`, `tool_executions.workflow_run_id` -> `workflow_runs(id)`
- `follow_ups.task_id` (added in `009`) -> `tasks(id)`
- `outreach_campaigns.template_id` -> `message_templates(id)`, `outreach_campaigns.attachment_id` -> `outreach_attachments(id)`
- `outreach_messages.campaign_id` -> `outreach_campaigns(id)`, `lead_id` -> `leads(id)`, `template_id` -> `message_templates(id)`, `attachment_id` -> `outreach_attachments(id)`, `approval_id` -> `approval_queue(id)`

---

## 2. Exact Error Diagnosis

### Error 1 (CRITICAL — Deployment Blocker): Primary Key Index Name Collisions (`leads_pkey`, `clients_pkey`, `audit_log_pkey`)

- **Where:** `database/migrations/new/000_v1_to_v2_reconcile.sql` (lines 30–35, 51–53, 69–72) and `database/migrations/new/MASTER_SUPABASE_MIGRATION.sql` (lines 51–56, 72–74, 90–93).
- **Evidence from Remote DB:** `pg_indexes` on `bsrwfaltzhrqyjatojgc` confirms indexes `leads_pkey`, `clients_pkey`, and `audit_log_pkey` exist in schema `public`.
- **Root Cause:** In PostgreSQL, `ALTER TABLE public.leads RENAME TO leads_v1_archive;` does **not** rename the underlying primary key constraint or its index `leads_pkey`. `000_v1_to_v2_reconcile.sql` renames non-existent v2 secondary indexes (`leads_stage_idx`, etc.) but forgets `leads_pkey`, `clients_pkey`, and `audit_log_pkey`.
- **Exact Failure Mode:** When `003_business_layer.sql` runs `CREATE TABLE IF NOT EXISTS leads (id UUID PRIMARY KEY ...)`, PostgreSQL implicitly attempts to create index `leads_pkey` and aborts with:
  `ERROR: relation "leads_pkey" already exists`.
  Same collision occurs for `clients_pkey` in `003` and `audit_log_pkey` in `005`.

### Error 2 (CRITICAL — Runtime Blocker): `expire_approvals()` References Non-Existent `approval_queue.updated_at`

- **Where:** `database/migrations/004_finance.sql` (lines 189–213, 224–235) and `MASTER_SUPABASE_MIGRATION.sql`.
- **Root Cause:** `approval_queue` is created with `created_at`, `reviewed_at`, `executed_at` and **no `updated_at` column** (nor does `010` add it). Yet `expire_approvals()` executes:
  `UPDATE approval_queue SET status = 'expired', updated_at = now() WHERE status = 'pending' AND expires_at < now()`.
- **Exact Failure Mode:** `CREATE FUNCTION` succeeds without validating column names, but every runtime call to `supabase.rpc('expire_approvals')` (`GET /api/approvals` in `src/api/routes/approvals.ts:24` and `src/worker/worker.ts:493, 594`) fails with:
  `column "updated_at" of relation "approval_queue" does not exist`.

### Error 3 (HIGH — Partial Execution Hazard): `001`–`005` & `009` Are Not Idempotent

- **Where:** `001_extensions_and_config.sql`, `002_agents_and_workflows.sql`, `003_business_layer.sql`, `004_finance.sql`, `005_knowledge_integrations_audit.sql`, `009_revenue_operations_outreach.sql`, and `MASTER_SUPABASE_MIGRATION.sql`.
- **Root Cause:** Bare `CREATE TRIGGER ...`, `CREATE INDEX ...` (without `IF NOT EXISTS`), `CREATE POLICY "service_role_only" ...` (without `DROP POLICY IF EXISTS` / `DO $$`), and `INSERT INTO tax_rates ... ON CONFLICT DO NOTHING` (no unique constraint on `tax_rates`), with no outer transaction wrapper in `MASTER_SUPABASE_MIGRATION.sql`.
- **Exact Failure Mode:** If `MASTER_SUPABASE_MIGRATION.sql` fails midway (as it will at Error 1), `000`, `001`, and `002` remain committed and re-running fails immediately on `001` (`policy "service_role_only" for table "system_config" already exists`).

### Error 4 (HIGH — Migration Runner & Ordering Hazard): `006_vector_index.sql` & `scripts/migrate.js`

- **Where:** `database/migrations/006_vector_index.sql` and `scripts/migrate.js`.
- **Root Cause:** `006_vector_index.sql` attempts `CREATE INDEX CONCURRENTLY ... USING ivfflat (embedding vector_cosine_ops)`, which fails both inside any transaction block AND on untyped `vector` columns without fixed dimensions. Meanwhile `scripts/migrate.js` tries to call a non-existent `exec_sql` RPC and blindly runs `006` after `005`.

### Error 5 (MEDIUM — Code/Schema Gap): Missing `marketing_posts` Table

- **Where:** `src/business/marketingService.ts` vs `database/migrations/`.
- **Root Cause:** `MarketingService` reads/writes `marketing_posts`, which is absent from `001`–`012`. Safe at API startup today only because no route in `src/api/app.ts` mounts `MarketingService`, but fails if invoked.

### Error 6 (MEDIUM — Backup & Privilege Conditions)

- **No active physical backups or PITR** on `bsrwfaltzhrqyjatojgc` (`pitr_enabled: false`, `backups: []`), and Docker Desktop / `pg_dump` are not currently available in the shell session.
- **`storage.objects` policy creation (`011`):** Requires table ownership / Supabase SQL Editor `postgres` privileges; must be verified cleanly during execution.
