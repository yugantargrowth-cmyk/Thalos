# Mission C: Remote Database Audit (`bsrwfaltzhrqyjatojgc`)

**Audit Date:** 2026-12-05 (IST)  
**Inspection Method:** Read-only Supabase CLI (`supabase db query --remote=bsrwfaltzhrqyjatojgc --read-only`, `supabase projects list`, `supabase migration list`, `supabase backups list`, `supabase storage ls`, `supabase issues`, `supabase db advisors`)  

---

## 1. Confirmed Remote Project Identity

- **Project Ref / ID:** `bsrwfaltzhrqyjatojgc`
- **Project Name:** `Thalos`
- **Region:** `ap-southeast-2`
- **Status:** `ACTIVE_HEALTHY`
- **Database Host:** `db.bsrwfaltzhrqyjatojgc.supabase.co`
- **Postgres Version:** `PostgreSQL 17.12 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit`
- **Read-Only Inspection Role:** `supabase_read_only_user` on database `postgres`

## 2. Remote Migration & Backup State

- **`supabase migration list --remote=bsrwfaltzhrqyjatojgc`:** `{"migrations":[],"message":"Migrations listed"}`
- **`information_schema.schemata`:** `supabase_migrations` schema does **not** exist (`auth`, `extensions`, `graphql`, `graphql_public`, `information_schema`, `pg_catalog`, `pg_toast`, `pgbouncer`, `public`, `realtime`, `storage`, `vault`).
- **`public._schema_migrations`:** Does **not** exist.
- **Physical Backups / PITR (`supabase backups list`):**
  - `walg_enabled`: `true`
  - `pitr_enabled`: `false`
  - `backups`: `[]` (no physical backups available)

## 3. Extensions Installed

| Extension | Version | Schema | Notes |
| :--- | :--- | :--- | :--- |
| `pg_stat_statements` | `1.11` | `extensions` | Platform default |
| `pgcrypto` | `1.3` | `extensions` | Required by `001` |
| `plpgsql` | `1.0` | `pg_catalog` | Built-in |
| `supabase_vault` | `0.3.2` | `vault` | Platform default |
| `uuid-ossp` | `1.1` | `extensions` | Required by `001` |
| `vector` | `0.8.2` | `public` | Triggers `extension_in_public` security advisor warning |

## 4. Actual `public` Schema Tables & Exact Row Counts

| Table | Exact Row Count (`COUNT(*)`) | RLS Enabled | RLS Policies | Indexes | Constraints |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `approvals` | `0` | `true` | None (`0`) | `approvals_pkey` | `approvals_pkey`, `approvals_status_check` |
| `audit_log` | `0` | `true` | None (`0`) | `audit_log_pkey` | `audit_log_pkey` |
| `chat_messages` | `0` | `true` | None (`0`) | `chat_messages_pkey` | `chat_messages_pkey`, `chat_messages_role_check` |
| `clients` | `0` | `true` | None (`0`) | `clients_pkey` | `clients_pkey`, `clients_status_check` |
| `finance_entries` | `0` | `true` | None (`0`) | `finance_entries_pkey` | `finance_entries_pkey`, `finance_entries_type_check`, **`finance_entries_client_id_fkey`** (`REFERENCES clients(id) ON DELETE SET NULL`) |
| `knowledge_chunks` | `0` | `true` | None (`0`) | `knowledge_chunks_pkey`, `knowledge_embedding_idx` (ivfflat), `knowledge_fts_idx` (gin) | `knowledge_chunks_pkey` |
| `leads` | `0` | `true` | None (`0`) | `leads_pkey` | `leads_pkey`, `leads_status_check` |
| `system_settings` | **`5`** | `true` | None (`0`) | `system_settings_pkey` | `system_settings_pkey` |
| `thalos_sessions` | `0` | `true` | None (`0`) | `thalos_sessions_pkey`, `thalos_sessions_token_key` | `thalos_sessions_pkey`, `thalos_sessions_token_key` |

### Contents of `public.system_settings` (5 Non-Secret Rows)

| `key` | `value` | `updated_at` |
| :--- | :--- | :--- |
| `agency_name` | `Yugantar Growth` | `2026-11-20 04:51:15.055585+00` |
| `owner_name` | `Shlok` | `2026-11-20 04:51:15.055585+00` |
| `thalos_version` | `1.0.0` | `2026-11-20 04:51:15.055585+00` |
| `voice_enabled` | `true` | `2026-11-20 04:51:15.055585+00` |
| `voice_provider` | `elevenlabs` | `2026-11-20 04:51:15.055585+00` |

### Triggers, Functions & Storage Buckets

- **Triggers in `public`:** `[]` (none)
- **User Functions in `public`:** `search_knowledge(query_text text, match_count integer)` only
- **Storage Buckets (`storage.buckets`):** `[]` (`outreach-attachments` does **not** exist)

### Supabase CLI `issues` & `db advisors` Findings

- **WARN (`extension_in_public`):** `public.vector` installed in `public` schema.
- **WARN (`function_search_path_mutable`):** `public.search_knowledge` has mutable `search_path`.
- **INFO (`rls_enabled_no_policy`):** All 9 v1 tables have RLS enabled with zero policies (service role bypasses RLS; anon/authenticated blocked).
- **INFO (`unindexed_foreign_keys`):** `finance_entries.finance_entries_client_id_fkey` lacks covering index.
- **INFO (`unused_index`):** `knowledge_fts_idx`, `knowledge_embedding_idx` on `knowledge_chunks`.

---

## 5. Expected v2 vs Actual Remote Objects Comparison

- **Present on remote (v1 only):** `approvals`, `audit_log` (v1 schema: `action, entity, entity_id, details, created_at`), `chat_messages`, `clients` (v1 schema: `name, company, email, phone, status, monthly_value, services, notes`), `finance_entries`, `knowledge_chunks`, `leads` (v1 schema: `name, company, email, phone, source, status, value, notes, tags, assigned_agent`), `system_settings`, `thalos_sessions`.
- **Missing on remote (all 26 expected v2 tables + tracking table):**
  - `001`: `system_config`, `tax_rates`
  - `002`: `agents`, `tools`, `workflow_definitions`, `workflow_runs`, `jobs`
  - `003`: canonical v2 `leads`, `lead_activities`, `follow_ups`, canonical v2 `clients`, `projects`, `tasks`
  - `004`: `proposals`, `invoices`, `payments`, `approval_queue`
  - `005`: `documents`, `document_chunks`, `knowledge_nodes`, `integrations`, `integration_health_tests`, `tool_executions`, `conversations`, `daily_briefs`, canonical v2 `audit_log`
  - `009`: `lead_imports`, `message_templates`, `outreach_attachments`, `outreach_campaigns`, `outreach_messages`
  - `010`: `_schema_migrations`
  - `011`: `worker_schedules`, storage bucket `outreach-attachments`
- **Missing RPCs:** `set_updated_at()`, `claim_next_job()`, `reclaim_expired_leases()`, `move_to_dead_letter()`, `next_invoice_number()`, `update_invoice_balance()`, `expire_approvals()`, `prevent_audit_mutation()`, `match_document_chunks()`.
- **Partially Executed Migrations:** None detected; remote reflects an unmigrated v1 bootstrap from `2026-11-20`.

## 6. Data-Loss Risk Assessment

- **User/Business Data Risk:** **Very Low**, because 8 of 9 tables have **`0` rows** (`leads`, `clients`, `audit_log`, `approvals`, `chat_messages`, `finance_entries`, `knowledge_chunks`, `thalos_sessions`), and only `system_settings` has `5` non-secret configuration rows (`system_settings` is not overwritten or dropped by v2 migrations).
- **Backup Risk:** **High if unmitigated**, because `pitr_enabled = false` and `backups = []` in Supabase. A pre-deployment logical backup or snapshot must be verified before any schema mutation.
- **Partial Execution Risk:** **High** if `MASTER_SUPABASE_MIGRATION.sql` is run unmodified, because it will fail mid-script at `003` (`leads_pkey` already exists) after `000`, `001`, and `002` have already committed.
