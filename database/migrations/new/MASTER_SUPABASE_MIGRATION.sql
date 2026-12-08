-- ============================================================================
-- THALOS MASTER SUPABASE MIGRATION SCRIPT (SINGLE-RUN ALL-IN-ONE, ATOMIC)
-- Target Project: bsrwfaltzhrqyjatojgc
-- Zero-Data-Loss Guarantee: Never DROPs or TRUNCATEs user data.
-- Transactional: Wrapped in BEGIN ... COMMIT so any failure rolls back cleanly.
-- What this runs in order:
--   0. 000_v1_to_v2_reconcile.sql (extensions + archives incompatible v1 tables & *_pkey)
--   1. 001_extensions_and_config.sql
--   2. 002_agents_and_workflows.sql
--   3. 003_business_layer.sql
--   4. 004_finance.sql
--   5. 005_knowledge_integrations_audit.sql
--   6. 007_memory_provenance_and_supersession.sql
--   7. 008_refresh_agent_definitions.sql
--   8. 009_revenue_operations_outreach.sql
--   9. 010_operational_schema_fixes.sql (incl. approval_queue.updated_at)
--  10. 011_storage_and_worker_schedule.sql (private bucket + worker_schedules)
--  11. 006_vector_index.sql (match_document_chunks RPC; ivfflat index deferred)
--  12. 012_restore_v1_archive_data.sql (restores any v1 archived leads/clients)
--  13. Read-only verification summary row (post-COMMIT)
-- ============================================================================
BEGIN;

-- >>> BEGIN SECTION: 000_v1_to_v2_reconcile.sql >>>
-- ============================================================================
-- Migration 000: Zero-Data-Loss v1 -> v2 Schema Preflight & Reconciliation
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Execution Order: Run BEFORE 001 through 011 ONLY if v1 tables exist.
-- Safe & Non-Destructive: Never DROPs or TRUNCATEs data. Renames incompatible
-- v1 tables (leads, clients, audit_log) to *_v1_archive so 003 & 005 create
-- canonical v2 tables cleanly without column/index/trigger collisions.
-- After 001-011 complete, run 012_restore_v1_archive_data.sql to migrate any
-- archived rows into the v2 tables.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

DO $$
BEGIN
  -- 1. Reconcile v1 'leads' if it exists WITHOUT canonical v2 column 'stage'
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'leads'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'leads' AND column_name = 'stage'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'leads_v1_archive'
    ) THEN
      ALTER TABLE public.leads RENAME TO leads_v1_archive;
      ALTER INDEX IF EXISTS public.leads_stage_idx RENAME TO v1_archive_leads_stage_idx;
      ALTER INDEX IF EXISTS public.leads_follow_up_idx RENAME TO v1_archive_leads_follow_up_idx;
      ALTER INDEX IF EXISTS public.leads_source_idx RENAME TO v1_archive_leads_source_idx;
      ALTER INDEX IF EXISTS public.leads_created_at_idx RENAME TO v1_archive_leads_created_at_idx;
      ALTER INDEX IF EXISTS public.leads_fts_idx RENAME TO v1_archive_leads_fts_idx;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public' AND tbl.relname = 'leads_v1_archive' AND idx.relname = 'leads_pkey'
  ) THEN
    ALTER INDEX IF EXISTS public.leads_pkey RENAME TO v1_archive_leads_pkey;
  END IF;

  -- 2. Reconcile v1 'clients' if it exists WITHOUT canonical v2 column 'business_name'
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'clients'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'business_name'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'clients_v1_archive'
    ) THEN
      ALTER TABLE public.clients RENAME TO clients_v1_archive;
      ALTER INDEX IF EXISTS public.clients_status_idx RENAME TO v1_archive_clients_status_idx;
      ALTER INDEX IF EXISTS public.clients_fts_idx RENAME TO v1_archive_clients_fts_idx;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public' AND tbl.relname = 'clients_v1_archive' AND idx.relname = 'clients_pkey'
  ) THEN
    ALTER INDEX IF EXISTS public.clients_pkey RENAME TO v1_archive_clients_pkey;
  END IF;

  -- 3. Reconcile v1 'audit_log' if it exists WITHOUT canonical v2 column 'event_type'
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'audit_log'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'audit_log' AND column_name = 'event_type'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'audit_log_v1_archive'
    ) THEN
      ALTER TABLE public.audit_log RENAME TO audit_log_v1_archive;
      ALTER INDEX IF EXISTS public.audit_log_event_idx RENAME TO v1_archive_audit_log_event_idx;
      ALTER INDEX IF EXISTS public.audit_log_entity_idx RENAME TO v1_archive_audit_log_entity_idx;
      ALTER INDEX IF EXISTS public.audit_log_created_idx RENAME TO v1_archive_audit_log_created_idx;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public' AND tbl.relname = 'audit_log_v1_archive' AND idx.relname = 'audit_log_pkey'
  ) THEN
    ALTER INDEX IF EXISTS public.audit_log_pkey RENAME TO v1_archive_audit_log_pkey;
  END IF;
END $$;
-- <<< END SECTION: 000_v1_to_v2_reconcile.sql <<<

-- >>> BEGIN SECTION: 001_extensions_and_config.sql >>>
-- ============================================================
-- Migration 001: Extensions, System Config, Users/Roles
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Apply to a FRESH Supabase project only.
-- ============================================================

-- ── Extensions ───────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";   -- pgvector for RAG embeddings

-- ── System Configuration ─────────────────────────────────────
-- Non-secret runtime settings. API keys are NEVER stored here.
CREATE TABLE IF NOT EXISTS system_config (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  key         TEXT        NOT NULL UNIQUE,
  value       TEXT        NOT NULL,
  description TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT        NOT NULL DEFAULT 'system'
);

-- Seed default system config values
INSERT INTO system_config (key, value, description) VALUES
  ('thalos_version',         '1.0.0',       'THALOS backend version'),
  ('worker_poll_interval_ms','5000',         'Worker job poll interval in milliseconds'),
  ('worker_max_concurrency', '3',            'Max concurrent jobs per worker instance'),
  ('max_steps_per_workflow', '50',           'Loop prevention: max steps per workflow run'),
  ('default_llm_capability', 'fast',         'Default LLM capability: fast|quality'),
  ('rag_chunk_size',         '800',          'RAG chunking: target characters per chunk'),
  ('rag_chunk_overlap',      '100',          'RAG chunking: overlap characters between chunks'),
  ('rag_top_k',              '5',            'RAG: max chunks returned per query'),
  ('approval_timeout_hours', '72',           'Hours before a pending approval expires'),
  ('job_max_attempts',       '3',            'Max retry attempts for a durable job'),
  ('job_lease_seconds',      '300',          'Worker lease duration in seconds'),
  ('dead_letter_after_ms',   '86400000',     'Move to dead letter after 24h of non-completion'),
  ('timezone',               'Asia/Kolkata', 'Default timezone for scheduling')
ON CONFLICT (key) DO NOTHING;

-- ── Tax Rate Configuration ────────────────────────────────────
-- GST/tax rates are NEVER hardcoded. Configurable by jurisdiction and effective date.
CREATE TABLE IF NOT EXISTS tax_rates (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  jurisdiction    TEXT        NOT NULL,          -- e.g. 'IN', 'IN-GJ'
  rate_type       TEXT        NOT NULL,          -- e.g. 'GST', 'VAT'
  rate_percent    NUMERIC(6,4) NOT NULL,         -- e.g. 18.0000 for 18%
  effective_from  DATE        NOT NULL,
  effective_until DATE,                          -- NULL = currently active
  description     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tax_rate_positive CHECK (rate_percent >= 0 AND rate_percent <= 100)
);

-- Current India GST — 18% from 2017; adjust as needed
INSERT INTO tax_rates (jurisdiction, rate_type, rate_percent, effective_from, description)
SELECT 'IN', 'GST', 18.0000, '2017-07-01', 'India GST standard rate — verify before use. LEGAL/ACCOUNTING DISCLAIMER: Tax calculations are for internal reference only. Consult a qualified CA for compliance.'
WHERE NOT EXISTS (
  SELECT 1 FROM tax_rates
  WHERE jurisdiction = 'IN' AND rate_type = 'GST' AND effective_from = '2017-07-01'
);

COMMENT ON TABLE tax_rates IS 'Tax rate configuration. DISCLAIMER: These rates are for internal reference only and do not constitute tax advice. Always verify with a qualified accountant.';

-- ── Updated-at Trigger Function (shared) ────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ── RLS: Enable on all tables (enforced later per table) ─────
-- Service role bypasses RLS; authorization enforced in backend code AND here.
ALTER TABLE system_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_rates     ENABLE ROW LEVEL SECURITY;

-- Only service role can access these tables (all browser access is blocked)
DROP POLICY IF EXISTS "service_role_only" ON system_config;
CREATE POLICY "service_role_only" ON system_config
  USING (auth.role() = 'service_role');
DROP POLICY IF EXISTS "service_role_only" ON tax_rates;
CREATE POLICY "service_role_only" ON tax_rates
  USING (auth.role() = 'service_role');
-- <<< END SECTION: 001_extensions_and_config.sql <<<

-- >>> BEGIN SECTION: 002_agents_and_workflows.sql >>>
-- ============================================================
-- Migration 002: Agents, Workflows, Tasks, Durable Jobs
-- ============================================================

-- ── Agent Definitions ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agents (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id            TEXT        NOT NULL UNIQUE,  -- e.g. 'thalos', 'scout'
  display_name        TEXT        NOT NULL,
  version             TEXT        NOT NULL DEFAULT '1.0.0',
  mission             TEXT        NOT NULL,
  status              TEXT        NOT NULL DEFAULT 'active', -- active|suspended|deprecated
  system_instructions TEXT        NOT NULL,
  allowed_tools       TEXT[]      NOT NULL DEFAULT '{}',
  prohibited_actions  TEXT[]      NOT NULL DEFAULT '{}',
  model_capability    TEXT        NOT NULL DEFAULT 'fast', -- fast|quality
  approval_policy     TEXT        NOT NULL DEFAULT 'notify', -- auto|notify|require|forbidden
  risk_classification TEXT        NOT NULL DEFAULT 'low', -- low|medium|high|critical
  max_steps           INTEGER     NOT NULL DEFAULT 20,
  max_tokens_per_step INTEGER     NOT NULL DEFAULT 4096,
  timeout_seconds     INTEGER     NOT NULL DEFAULT 120,
  metadata            JSONB       NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT agent_status_valid CHECK (status IN ('active','suspended','deprecated')),
  CONSTRAINT agent_approval_valid CHECK (approval_policy IN ('auto','notify','require','forbidden')),
  CONSTRAINT agent_risk_valid CHECK (risk_classification IN ('low','medium','high','critical'))
);

DROP TRIGGER IF EXISTS agents_updated_at ON agents;
CREATE TRIGGER agents_updated_at
  BEFORE UPDATE ON agents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Seed the 9-role THALOS team
INSERT INTO agents (agent_id, display_name, version, mission, system_instructions, allowed_tools, model_capability, approval_policy, risk_classification, max_steps) VALUES
(
  'thalos', 'THALOS', '1.0.0',
  'Central orchestrator and only founder-facing agent. Understands intent, plans, delegates to specialists, synthesises results and reports truthfully.',
  'You are THALOS, the AI business operating system for Yugantar Growth. You receive instructions from Shlok (the founder) only. You understand business intent, create execution plans, delegate to specialist agents, and synthesise results. You NEVER fabricate outcomes. You ask for clarification when intent is unclear. You report partial success honestly. You escalate blockers. You do not execute specialist tasks yourself — you delegate and coordinate.',
  ARRAY['save_to_db','search_knowledge','generate_business_report','export_business_data'],
  'quality', 'notify', 'low', 30
),
(
  'scout', 'Scout', '1.0.0',
  'Prospect and opportunity discovery. Finds potential leads from public sources.',
  'You are Scout, the prospect discovery specialist for Yugantar Growth. You search for businesses that match Yugantar''s ideal client profile using public web sources only. You return candidates with source URLs — not assumed facts. You never fabricate business information. You mark data as unverified until Researcher confirms it.',
  ARRAY['web_search','social_lookup','create_lead','save_to_db'],
  'fast', 'notify', 'low', 15
),
(
  'hunter', 'Hunter', '1.0.0',
  'Outreach drafting and follow-up progression. Creates personalised messages based on verified claims only.',
  'You are Hunter, the outreach specialist for Yugantar Growth. You draft WhatsApp and email messages for leads. You ONLY use verified_claims from the lead record — never fabricate or assume business details. Every claim in your draft must have a source. All outreach goes to the approval queue before any dispatch. You schedule follow-ups as records, not as delivered notifications.',
  ARRAY['draft_whatsapp','draft_email','log_lead_activity','schedule_follow_up','update_lead'],
  'quality', 'require', 'medium', 10
),
(
  'researcher', 'Researcher', '1.0.0',
  'Deep research, lead verification, knowledge retrieval and source provenance.',
  'You are Researcher, the verification and knowledge specialist for Yugantar Growth. You verify business facts from public sources only — websites, social media, public directories. You report what you found and what you could not find. You never fabricate URLs, follower counts, or business details. You distinguish between confirmed facts and observations. You retrieve relevant knowledge from the indexed knowledge base with citations.',
  ARRAY['web_search','website_audit','social_lookup','search_knowledge','update_lead','save_to_db'],
  'quality', 'notify', 'low', 20
),
(
  'analyst', 'Analyst', '1.0.0',
  'Business metrics, pipeline analysis, reporting and recommendations.',
  'You are Analyst, the business intelligence specialist for Yugantar Growth. You query authorised structured records to calculate KPIs, pipeline metrics and trends. You show your calculations. You separate observed facts from estimates. You include date ranges, filters, definitions and data freshness in every report. You never invent metrics or extrapolate without stating assumptions.',
  ARRAY['generate_business_report','export_business_data','search_knowledge','save_to_db'],
  'fast', 'notify', 'low', 15
),
(
  'operator', 'Operator', '1.0.0',
  'Business operations — clients, projects, tasks, milestones, and coordination.',
  'You are Operator, the internal operations specialist for Yugantar Growth. You create and manage clients, projects, tasks and milestones based on founder instructions. You track completion and escalate blockers. You do not send external communications without approval. You verify deliverables before marking complete.',
  ARRAY['create_client','create_project','update_project','create_task','update_task','save_to_db','log_lead_activity'],
  'fast', 'require', 'medium', 25
),
(
  'spark', 'Spark', '1.0.0',
  'Content strategy, ideation and content asset creation for Yugantar Growth.',
  'You are Spark, the content creation specialist for Yugantar Growth. You research audience context, create content briefs, captions, scripts and creative concepts. All content goes to the approval queue before any distribution. You do not publish content — that is Publisher''s role. You create text assets only unless a supported image tool is explicitly connected.',
  ARRAY['web_search','search_knowledge','draft_email','save_to_db'],
  'quality', 'require', 'medium', 15
),
(
  'publisher', 'Publisher', '1.0.0',
  'Approved content distribution, publishing through connected providers, and publication verification.',
  'You are Publisher, the content distribution specialist for Yugantar Growth. You publish ONLY content that has been approved by the founder. You publish ONLY through connected and authorised platform integrations. If no publishing integration is connected, you produce a manual publishing package and report clearly that publishing was not performed. You verify actual publication through provider ID, URL or status — not assumed success.',
  ARRAY['draft_email','send_email','save_to_db','log_lead_activity'],
  'fast', 'require', 'high', 10
),
(
  'closer', 'Closer', '1.0.0',
  'Qualification, objection research, proposal and deal progression. Cannot make autonomous commercial commitments.',
  'You are Closer, the deal progression specialist for Yugantar Growth. You review lead qualification, research objections and prepare proposals and invoices. You CANNOT autonomously promise discounts, change pricing, accept terms or bind contracts. All commercial commitments require founder approval. Proposals and invoices must be approved before sending. You record payment only from confirmed evidence or explicit founder entry.',
  ARRAY['build_proposal','build_invoice','update_lead','log_lead_activity','schedule_follow_up','save_to_db'],
  'quality', 'require', 'high', 15
)
ON CONFLICT (agent_id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  version = EXCLUDED.version,
  updated_at = now();

ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON agents;
CREATE POLICY "service_role_only" ON agents USING (auth.role() = 'service_role');

-- ── Tool Definitions ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tools (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id              TEXT        NOT NULL UNIQUE,
  display_name         TEXT        NOT NULL,
  description          TEXT        NOT NULL,
  version              TEXT        NOT NULL DEFAULT '1.0.0',
  category             TEXT        NOT NULL, -- research|communication|documents|data|automation
  permission_level     INTEGER     NOT NULL DEFAULT 0, -- 0=auto 1=notify 2=require 3=forbidden
  status               TEXT        NOT NULL DEFAULT 'needs_configuration',
  -- available|disabled|needs_configuration|deprecated
  unavailable_reason   TEXT,
  integration_id       TEXT,                 -- references integrations.integration_id
  input_schema         JSONB       NOT NULL DEFAULT '{}',
  output_schema        JSONB       NOT NULL DEFAULT '{}',
  read_scopes          TEXT[]      NOT NULL DEFAULT '{}',
  write_scopes         TEXT[]      NOT NULL DEFAULT '{}',
  requires_approval    BOOLEAN     NOT NULL DEFAULT false,
  timeout_seconds      INTEGER     NOT NULL DEFAULT 30,
  max_retries          INTEGER     NOT NULL DEFAULT 2,
  idempotent           BOOLEAN     NOT NULL DEFAULT false,
  success_evidence     TEXT        NOT NULL DEFAULT 'Response received from handler',
  failure_evidence     TEXT        NOT NULL DEFAULT 'Handler returned error or exception',
  metadata             JSONB       NOT NULL DEFAULT '{}',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tool_category_valid CHECK (category IN ('research','communication','documents','data','automation')),
  CONSTRAINT tool_permission_valid CHECK (permission_level IN (0,1,2,3)),
  CONSTRAINT tool_status_valid CHECK (status IN ('available','disabled','needs_configuration','deprecated'))
);

DROP TRIGGER IF EXISTS tools_updated_at ON tools;
CREATE TRIGGER tools_updated_at
  BEFORE UPDATE ON tools
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Seed all 25 required tools
INSERT INTO tools (tool_id, display_name, description, category, permission_level, status, unavailable_reason, integration_id, requires_approval, timeout_seconds, idempotent, success_evidence, failure_evidence) VALUES
('web_search','Web Search','Search the web for business intelligence using SearXNG or Tavily fallback','research',0,'needs_configuration','Requires SearXNG self-hosted instance or Tavily API key to be configured in Integrations','searxng',false,30,false,'Search results returned with source URLs and timestamps','No results returned or provider error'),
('website_audit','Website Audit','Fetch and analyse a URL for business information. HTTP check only — does not run Lighthouse.','research',0,'available',null,null,false,45,false,'Website response received with metadata. Note: does not provide Lighthouse performance scores.','Fetch failed or timeout'),
('social_lookup','Social Lookup','Check business social media presence from public URLs only. Does not scrape or guarantee data.','research',0,'available',null,null,false,30,false,'Public profile data retrieved from provided URL. Source marked as unverified until confirmed.','URL not accessible or no public data'),
('draft_whatsapp','Draft WhatsApp','Compose a personalised WhatsApp message draft using verified lead claims only. Does not send.','communication',0,'available',null,null,false,10,true,'Draft created and saved to approval queue','Draft generation failed'),
('draft_email','Draft Email','Compose a personalised email draft. Does not send.','communication',0,'available',null,null,false,10,true,'Email draft created and saved','Draft generation failed'),
('build_proposal','Build Proposal','Generate a formatted proposal document with configurable tax rates. Requires approval before sending.','documents',0,'available',null,null,false,30,true,'Proposal record created with computed totals','Proposal generation failed'),
('build_invoice','Build Invoice','Generate a GST invoice from a proposal. Sequential invoice number assigned. Requires approval.','documents',0,'available',null,null,false,30,true,'Invoice record created with balance_due calculated','Invoice generation failed'),
('send_whatsapp','Send WhatsApp (Manual Handoff)','Generates a wa.me deep link for manual WhatsApp dispatch. This is NOT automated sending — founder must tap the link. Delivery is not verified.','communication',2,'available',null,null,true,10,false,'wa.me link generated. IMPORTANT: Actual message dispatch requires founder to tap the link. Delivery is not confirmed.','Link generation failed'),
('send_email','Send Email','Send email via configured provider (Resend). Requires Resend API key and verified sender domain in Integrations.','communication',2,'needs_configuration','Requires Resend API key and verified sender domain. Configure in Integrations page.','resend',true,30,false,'Provider message ID received and logged','Provider error or missing credentials'),
('sheets_import','Import CSV/Spreadsheet','Import leads from a CSV file. Does not use Google Sheets API — file upload only.','data',2,'available',null,null,true,120,false,'Records parsed, deduplicated and imported. Import report generated.','Parse error or validation failure'),
('save_to_db','Save to Database','Write a validated record to Supabase. Used by agents for creating/updating records.','data',0,'available',null,null,false,10,true,'Record persisted with ID returned','Database write error'),
('n8n_trigger','Trigger n8n Workflow','Trigger an n8n webhook. DISABLED — n8n is not in the initial architecture. Enable only after founder approves a separate n8n deployment.','automation',1,'needs_configuration','n8n is not part of the initial THALOS architecture. This tool is reserved for future use. Do not install n8n to enable this tool.','n8n',true,30,false,'n8n webhook acknowledged with run ID','n8n not configured or unreachable'),
('ingest_knowledge_file','Ingest Knowledge File','Upload and index a document into the knowledge base. Supported: .md .pdf .csv .docx .txt .xlsx .json','data',2,'available',null,null,true,300,false,'File parsed, chunked, embedded and indexed. Ingestion job completed.','Parse failure, unsupported format, or embedding error'),
('search_knowledge','Search Knowledge Base','Hybrid vector + full-text search of the indexed knowledge base with citations.','data',0,'available',null,null,false,15,false,'Relevant chunks returned with source citations','Search error or no index available'),
('create_lead','Create Lead','Create a new lead record with deduplication by phone number.','data',0,'available',null,null,false,10,true,'Lead record created with UUID. Duplicate phone rejected.','Validation error or duplicate phone'),
('update_lead','Update Lead','Update an existing lead record. Logs change to audit trail.','data',0,'available',null,null,false,10,false,'Lead updated and audit entry created','Lead not found or validation error'),
('log_lead_activity','Log Lead Activity','Append an activity entry to a lead''s activity log.','data',0,'available',null,null,false,10,true,'Activity entry appended with timestamp and agent','Lead not found or write error'),
('schedule_follow_up','Schedule Follow-Up','Create a follow-up reminder record for a lead or task. This creates a DB record — it does not guarantee notification delivery.','data',0,'available',null,null,false,10,true,'Follow-up record created. NOTE: This is a DB record only. Notification delivery is not guaranteed.','Validation error or write failure'),
('create_task','Create Task','Create a task record under a project.','data',0,'available',null,null,false,10,true,'Task record created','Project not found or validation error'),
('update_task','Update Task','Update task status, assignee or details.','data',0,'available',null,null,false,10,false,'Task updated and audit entry created','Task not found or validation error'),
('create_project','Create Project','Create a project under a client record.','data',0,'available',null,null,false,10,true,'Project record created','Client not found or validation error'),
('update_project','Update Project','Update project status, milestones or scope.','data',0,'available',null,null,false,10,false,'Project updated and audit entry created','Project not found or validation error'),
('create_client','Create Client','Convert a lead to client or create a new client record.','data',2,'available',null,null,true,10,true,'Client record created','Validation error or duplicate'),
('generate_business_report','Generate Business Report','Calculate and format a business intelligence report from structured DB records.','data',0,'available',null,null,false,60,false,'Report generated with sourced data, date range and definitions','Query error or insufficient data'),
('export_business_data','Export Business Data','Export structured business data as CSV or JSON for specified entity type and date range.','data',2,'available',null,null,true,60,false,'Export file generated and download link provided','Query error or permission denied')
ON CONFLICT (tool_id) DO UPDATE SET
  status = EXCLUDED.status,
  updated_at = now();

ALTER TABLE tools ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON tools;
CREATE POLICY "service_role_only" ON tools USING (auth.role() = 'service_role');

-- ── Workflow Definitions ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS workflow_definitions (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id       TEXT        NOT NULL UNIQUE,
  display_name      TEXT        NOT NULL,
  description       TEXT        NOT NULL,
  version           TEXT        NOT NULL DEFAULT '1.0.0',
  status            TEXT        NOT NULL DEFAULT 'active',
  trigger_type      TEXT        NOT NULL, -- manual|scheduled|event
  input_schema      JSONB       NOT NULL DEFAULT '{}',
  output_schema     JSONB       NOT NULL DEFAULT '{}',
  steps             JSONB       NOT NULL DEFAULT '[]', -- DAG step definitions
  max_steps         INTEGER     NOT NULL DEFAULT 50,
  timeout_seconds   INTEGER     NOT NULL DEFAULT 3600,
  approval_required BOOLEAN     NOT NULL DEFAULT false,
  idempotency_key   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS workflow_definitions_updated_at ON workflow_definitions;
CREATE TRIGGER workflow_definitions_updated_at
  BEFORE UPDATE ON workflow_definitions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE workflow_definitions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON workflow_definitions;
CREATE POLICY "service_role_only" ON workflow_definitions USING (auth.role() = 'service_role');

-- Seed the 7 required workflow definitions
INSERT INTO workflow_definitions (workflow_id, display_name, description, trigger_type, approval_required, timeout_seconds, steps) VALUES
(
  'lead_discovery', 'Lead Discovery', 'Scout discovers prospects → Researcher verifies → Analyst scores → THALOS persists',
  'manual', true, 7200,
  '[{"step":"scout_search","agent":"scout","tool":"web_search","depends_on":null},{"step":"researcher_verify","agent":"researcher","tools":["website_audit","social_lookup"],"depends_on":"scout_search"},{"step":"analyst_score","agent":"analyst","tool":"generate_business_report","depends_on":"researcher_verify"},{"step":"thalos_persist","agent":"thalos","tool":"create_lead","depends_on":"analyst_score","requires_approval":true}]'::jsonb
),
(
  'outreach', 'Outreach Preparation', 'Hunter drafts personalised message → approval gate → dispatch or manual handoff → activity log',
  'manual', true, 1800,
  '[{"step":"hunter_draft","agent":"hunter","tools":["draft_whatsapp","draft_email"],"depends_on":null},{"step":"approval_gate","type":"human_approval","depends_on":"hunter_draft"},{"step":"dispatch","agent":"hunter","tools":["send_whatsapp","send_email"],"depends_on":"approval_gate"},{"step":"log_activity","agent":"hunter","tool":"log_lead_activity","depends_on":"dispatch"},{"step":"schedule_followup","agent":"hunter","tool":"schedule_follow_up","depends_on":"log_activity"}]'::jsonb
),
(
  'deal_progression', 'Deal Progression', 'Closer qualifies → builds proposal/invoice → approval → dispatch or manual → outcome tracking',
  'manual', true, 3600,
  '[{"step":"closer_qualify","agent":"closer","tool":"search_knowledge","depends_on":null},{"step":"build_proposal","agent":"closer","tool":"build_proposal","depends_on":"closer_qualify"},{"step":"approval_gate","type":"human_approval","depends_on":"build_proposal"},{"step":"dispatch_proposal","agent":"closer","tool":"send_email","depends_on":"approval_gate"},{"step":"track_outcome","agent":"closer","tool":"update_lead","depends_on":"dispatch_proposal"}]'::jsonb
),
(
  'client_onboarding', 'Client Onboarding & Delivery', 'Operator creates client/project/tasks → assigns work → tracks completion → escalates blockers',
  'manual', true, 86400,
  '[{"step":"create_client","agent":"operator","tool":"create_client","depends_on":null,"requires_approval":true},{"step":"create_project","agent":"operator","tool":"create_project","depends_on":"create_client"},{"step":"create_tasks","agent":"operator","tool":"create_task","depends_on":"create_project"},{"step":"track_progress","agent":"operator","tool":"update_task","depends_on":"create_tasks"},{"step":"verify_delivery","agent":"operator","tool":"update_project","depends_on":"track_progress"}]'::jsonb
),
(
  'content_pipeline', 'Content Production & Publishing', 'Spark creates content → approval → Publisher distributes or prepares manual package',
  'manual', true, 7200,
  '[{"step":"spark_research","agent":"spark","tool":"web_search","depends_on":null},{"step":"spark_create","agent":"spark","tool":"draft_email","depends_on":"spark_research"},{"step":"approval_gate","type":"human_approval","depends_on":"spark_create"},{"step":"publisher_distribute","agent":"publisher","tool":"send_email","depends_on":"approval_gate"},{"step":"verify_publication","agent":"publisher","tool":"log_lead_activity","depends_on":"publisher_distribute"}]'::jsonb
),
(
  'business_intelligence', 'Business Intelligence Report', 'Analyst queries structured records → sourced report → THALOS prioritises actions',
  'manual', false, 1800,
  '[{"step":"analyst_query","agent":"analyst","tool":"generate_business_report","depends_on":null},{"step":"thalos_prioritise","agent":"thalos","tool":"search_knowledge","depends_on":"analyst_query"}]'::jsonb
),
(
  'knowledge_research', 'Knowledge Research', 'Researcher searches indexed knowledge + public sources → citations → states gaps',
  'manual', false, 1800,
  '[{"step":"rag_search","agent":"researcher","tool":"search_knowledge","depends_on":null},{"step":"web_supplement","agent":"researcher","tool":"web_search","depends_on":"rag_search"},{"step":"compile_findings","agent":"researcher","tool":"save_to_db","depends_on":"web_supplement"}]'::jsonb
)
ON CONFLICT (workflow_id) DO NOTHING;

-- ── Workflow Runs ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workflow_runs (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id      TEXT        NOT NULL REFERENCES workflow_definitions(workflow_id),
  run_number       BIGINT      NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'draft',
  -- draft|validated|queued|running|awaiting_approval|approved|executing|verifying|completed
  -- |rejected|failed|cancelled|expired|needs_configuration|partial_success|manual_action_required|dead_letter
  trigger_type     TEXT        NOT NULL DEFAULT 'manual',
  triggered_by     TEXT        NOT NULL DEFAULT 'founder',
  input_data       JSONB       NOT NULL DEFAULT '{}',
  output_data      JSONB,
  current_step     TEXT,
  steps_completed  TEXT[]      NOT NULL DEFAULT '{}',
  steps_failed     TEXT[]      NOT NULL DEFAULT '{}',
  error_message    TEXT,
  idempotency_key  TEXT        UNIQUE,
  approval_id      UUID,
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT workflow_run_status_valid CHECK (status IN (
    'draft','validated','queued','running','awaiting_approval','approved','executing',
    'verifying','completed','rejected','failed','cancelled','expired',
    'needs_configuration','partial_success','manual_action_required','dead_letter'
  ))
);

CREATE UNIQUE INDEX IF NOT EXISTS workflow_run_number_idx ON workflow_runs(workflow_id, run_number);
CREATE INDEX IF NOT EXISTS workflow_runs_status_idx ON workflow_runs(status);
CREATE INDEX IF NOT EXISTS workflow_runs_created_at_idx ON workflow_runs(created_at DESC);

DROP TRIGGER IF EXISTS workflow_runs_updated_at ON workflow_runs;
CREATE TRIGGER workflow_runs_updated_at
  BEFORE UPDATE ON workflow_runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE workflow_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON workflow_runs;
CREATE POLICY "service_role_only" ON workflow_runs USING (auth.role() = 'service_role');

-- ── Durable Job Queue ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS jobs (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type         TEXT        NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'queued',
  -- queued|claimed|running|completed|failed|cancelled|dead_letter
  priority         INTEGER     NOT NULL DEFAULT 5, -- 1=highest, 10=lowest
  payload          JSONB       NOT NULL DEFAULT '{}',
  result           JSONB,
  error            TEXT,
  idempotency_key  TEXT        UNIQUE,
  workflow_run_id  UUID        REFERENCES workflow_runs(id),
  agent_id         TEXT,
  owner_id         TEXT        NOT NULL DEFAULT 'system',
  -- Worker lease fields
  worker_id        TEXT,
  lease_expires_at TIMESTAMPTZ,
  attempt          INTEGER     NOT NULL DEFAULT 0,
  max_attempts     INTEGER     NOT NULL DEFAULT 3,
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  backoff_seconds  INTEGER     NOT NULL DEFAULT 30,
  -- Dead letter
  dead_letter_at   TIMESTAMPTZ,
  dead_letter_reason TEXT,
  -- Timing
  scheduled_for    TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT job_status_valid CHECK (status IN ('queued','claimed','running','completed','failed','cancelled','dead_letter')),
  CONSTRAINT job_attempt_non_negative CHECK (attempt >= 0),
  CONSTRAINT job_max_attempts_positive CHECK (max_attempts > 0)
);

CREATE INDEX IF NOT EXISTS jobs_claimable_idx ON jobs(status, priority, next_attempt_at)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS jobs_lease_expiry_idx ON jobs(lease_expires_at)
  WHERE status = 'claimed';
CREATE INDEX IF NOT EXISTS jobs_dead_letter_idx ON jobs(dead_letter_at)
  WHERE status = 'dead_letter';
CREATE INDEX IF NOT EXISTS jobs_workflow_run_idx ON jobs(workflow_run_id);

DROP TRIGGER IF EXISTS jobs_updated_at ON jobs;
CREATE TRIGGER jobs_updated_at
  BEFORE UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON jobs;
CREATE POLICY "service_role_only" ON jobs USING (auth.role() = 'service_role');

-- Atomic job claim function — FOR UPDATE SKIP LOCKED prevents double-claims
CREATE OR REPLACE FUNCTION claim_next_job(p_worker_id TEXT, p_lease_seconds INTEGER DEFAULT 300)
RETURNS SETOF jobs LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_job jobs;
BEGIN
  SELECT * INTO v_job
  FROM jobs
  WHERE status = 'queued'
    AND next_attempt_at <= now()
    AND attempt < max_attempts
  ORDER BY priority ASC, scheduled_for ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_job.id IS NULL THEN
    RETURN;
  END IF;

  UPDATE jobs SET
    status = 'claimed',
    worker_id = p_worker_id,
    lease_expires_at = now() + (p_lease_seconds || ' seconds')::INTERVAL,
    attempt = attempt + 1,
    started_at = COALESCE(started_at, now()),
    updated_at = now()
  WHERE id = v_job.id
  RETURNING * INTO v_job;

  RETURN NEXT v_job;
END;
$$;

-- Reclaim expired leases (called by worker on startup and periodically)
CREATE OR REPLACE FUNCTION reclaim_expired_leases()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  WITH reclaimed AS (
    UPDATE jobs SET
      status = 'queued',
      worker_id = null,
      lease_expires_at = null,
      next_attempt_at = now() + (backoff_seconds * attempt || ' seconds')::INTERVAL,
      updated_at = now()
    WHERE status = 'claimed'
      AND lease_expires_at < now()
      AND attempt < max_attempts
    RETURNING id
  )
  SELECT count(*) INTO v_count FROM reclaimed;
  RETURN v_count;
END;
$$;

-- Move max-attempt-exceeded jobs to dead letter
CREATE OR REPLACE FUNCTION move_to_dead_letter()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  WITH moved AS (
    UPDATE jobs SET
      status = 'dead_letter',
      dead_letter_at = now(),
      dead_letter_reason = 'Max attempts exceeded: ' || attempt || '/' || max_attempts,
      updated_at = now()
    WHERE status IN ('queued','claimed')
      AND attempt >= max_attempts
    RETURNING id
  )
  SELECT count(*) INTO v_count FROM moved;
  RETURN v_count;
END;
$$;
-- <<< END SECTION: 002_agents_and_workflows.sql <<<

-- >>> BEGIN SECTION: 003_business_layer.sql >>>
-- ============================================================
-- Migration 003: Business Layer — Leads, Clients, Projects, Tasks
-- ============================================================

-- ── Leads ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS leads (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name               TEXT        NOT NULL,                   -- Business name
  contact_name       TEXT,                                   -- Primary contact
  phone              TEXT        NOT NULL,                   -- Normalised +91XXXXXXXXXX
  email              TEXT,
  source             TEXT        NOT NULL DEFAULT 'manual',  -- google_maps|referral|inbound|manual|import|scout
  stage              TEXT        NOT NULL DEFAULT 'new',
  -- new|researching|outreach_drafted|contacted|follow_up|qualified|proposal_sent|negotiating|won|lost|unqualified
  industry           TEXT,
  location           TEXT,                                   -- Area in Ahmedabad/Gujarat
  website            TEXT,
  verified_claims    JSONB       NOT NULL DEFAULT '{}',      -- Researcher output with sources
  research_status    TEXT        NOT NULL DEFAULT 'pending', -- pending|in_progress|completed|failed
  notes              TEXT,
  next_action        TEXT,
  follow_up_date     DATE,
  assigned_agent     TEXT,
  score              INTEGER,                                -- Analyst score 0-100
  score_reasons      JSONB       NOT NULL DEFAULT '[]',      -- [{reason, weight, source}]
  last_contacted_at  TIMESTAMPTZ,
  tags               TEXT[]      NOT NULL DEFAULT '{}',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(phone),
  CONSTRAINT lead_stage_valid CHECK (stage IN (
    'new','researching','outreach_drafted','contacted','follow_up',
    'qualified','proposal_sent','negotiating','won','lost','unqualified'
  )),
  CONSTRAINT lead_research_status_valid CHECK (research_status IN ('pending','in_progress','completed','failed')),
  CONSTRAINT lead_score_range CHECK (score IS NULL OR (score >= 0 AND score <= 100))
);

CREATE INDEX IF NOT EXISTS leads_stage_idx ON leads(stage);
CREATE INDEX IF NOT EXISTS leads_follow_up_idx ON leads(follow_up_date) WHERE follow_up_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_source_idx ON leads(source);
CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads(created_at DESC);
-- Full-text search
CREATE INDEX IF NOT EXISTS leads_fts_idx ON leads
  USING gin(to_tsvector('english', name || ' ' || COALESCE(contact_name,'') || ' ' || COALESCE(location,'') || ' ' || COALESCE(industry,'')));

DROP TRIGGER IF EXISTS leads_updated_at ON leads;
CREATE TRIGGER leads_updated_at
  BEFORE UPDATE ON leads
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON leads;
CREATE POLICY "service_role_only" ON leads USING (auth.role() = 'service_role');

-- ── Lead Activities ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS lead_activities (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     UUID        NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  activity    TEXT        NOT NULL, -- contacted|drafted|researched|followed_up|note|stage_change|approval_sent
  description TEXT        NOT NULL,
  agent       TEXT,
  metadata    JSONB       NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Append-only: no UPDATE or DELETE
CREATE INDEX IF NOT EXISTS lead_activities_lead_idx ON lead_activities(lead_id, created_at DESC);

ALTER TABLE lead_activities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON lead_activities;
CREATE POLICY "service_role_only" ON lead_activities USING (auth.role() = 'service_role');

-- ── Follow-ups ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS follow_ups (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type      TEXT        NOT NULL, -- lead|client|task|project
  entity_id        UUID        NOT NULL,
  due_date         DATE        NOT NULL,
  due_time         TIME,
  reminder_note    TEXT        NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'pending', -- pending|completed|cancelled|overdue
  assigned_agent   TEXT,
  notification_sent BOOLEAN    NOT NULL DEFAULT false,
  -- NOTE: notification_sent=true means a notification was attempted, NOT confirmed delivered
  completed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT follow_up_status_valid CHECK (status IN ('pending','completed','cancelled','overdue'))
);

CREATE INDEX IF NOT EXISTS follow_ups_due_idx ON follow_ups(due_date, status) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS follow_ups_entity_idx ON follow_ups(entity_type, entity_id);

DROP TRIGGER IF EXISTS follow_ups_updated_at ON follow_ups;
CREATE TRIGGER follow_ups_updated_at
  BEFORE UPDATE ON follow_ups
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE follow_ups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON follow_ups;
CREATE POLICY "service_role_only" ON follow_ups USING (auth.role() = 'service_role');

-- ── Clients ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS clients (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name          TEXT        NOT NULL,
  contact_name           TEXT        NOT NULL,
  phone                  TEXT        NOT NULL UNIQUE,
  email                  TEXT,
  packages               JSONB       NOT NULL DEFAULT '[]', -- [{name, monthly_value, started_at}]
  monthly_value          NUMERIC(12,2) NOT NULL DEFAULT 0,
  start_date             DATE        NOT NULL,
  status                 TEXT        NOT NULL DEFAULT 'active', -- active|paused|churned|onboarding
  deliverable_tracker    JSONB       NOT NULL DEFAULT '{}',
  notes                  TEXT,
  converted_from_lead_id UUID        REFERENCES leads(id),
  tags                   TEXT[]      NOT NULL DEFAULT '{}',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT client_status_valid CHECK (status IN ('active','paused','churned','onboarding')),
  CONSTRAINT client_monthly_value_non_neg CHECK (monthly_value >= 0)
);

CREATE INDEX IF NOT EXISTS clients_status_idx ON clients(status);
CREATE INDEX IF NOT EXISTS clients_fts_idx ON clients
  USING gin(to_tsvector('english', business_name || ' ' || contact_name));

DROP TRIGGER IF EXISTS clients_updated_at ON clients;
CREATE TRIGGER clients_updated_at
  BEFORE UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON clients;
CREATE POLICY "service_role_only" ON clients USING (auth.role() = 'service_role');

-- ── Projects ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS projects (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       UUID        NOT NULL REFERENCES clients(id),
  name            TEXT        NOT NULL,
  description     TEXT,
  status          TEXT        NOT NULL DEFAULT 'planning',
  -- planning|active|on_hold|completed|cancelled
  start_date      DATE,
  due_date        DATE,
  completed_date  DATE,
  milestones      JSONB       NOT NULL DEFAULT '[]',
  deliverables    JSONB       NOT NULL DEFAULT '[]',
  blockers        JSONB       NOT NULL DEFAULT '[]',
  tags            TEXT[]      NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT project_status_valid CHECK (status IN ('planning','active','on_hold','completed','cancelled'))
);

CREATE INDEX IF NOT EXISTS projects_client_idx ON projects(client_id);
CREATE INDEX IF NOT EXISTS projects_status_idx ON projects(status);
CREATE INDEX IF NOT EXISTS projects_due_date_idx ON projects(due_date) WHERE due_date IS NOT NULL;

DROP TRIGGER IF EXISTS projects_updated_at ON projects;
CREATE TRIGGER projects_updated_at
  BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON projects;
CREATE POLICY "service_role_only" ON projects USING (auth.role() = 'service_role');

-- ── Tasks ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tasks (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       UUID        REFERENCES projects(id),
  parent_task_id   UUID        REFERENCES tasks(id),
  title            TEXT        NOT NULL,
  description      TEXT,
  status           TEXT        NOT NULL DEFAULT 'todo',
  -- todo|in_progress|blocked|review|completed|cancelled
  priority         TEXT        NOT NULL DEFAULT 'medium', -- low|medium|high|critical
  assigned_to      TEXT,       -- agent_id or 'founder'
  due_date         DATE,
  completed_date   DATE,
  acceptance_criteria TEXT,
  evidence         TEXT,       -- Proof of completion
  tags             TEXT[]      NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_status_valid CHECK (status IN ('todo','in_progress','blocked','review','completed','cancelled')),
  CONSTRAINT task_priority_valid CHECK (priority IN ('low','medium','high','critical'))
);

CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks(status);
CREATE INDEX IF NOT EXISTS tasks_due_date_idx ON tasks(due_date) WHERE due_date IS NOT NULL;

DROP TRIGGER IF EXISTS tasks_updated_at ON tasks;
CREATE TRIGGER tasks_updated_at
  BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON tasks;
CREATE POLICY "service_role_only" ON tasks USING (auth.role() = 'service_role');
-- <<< END SECTION: 003_business_layer.sql <<<

-- >>> BEGIN SECTION: 004_finance.sql >>>
-- ============================================================
-- Migration 004: Finance — Proposals, Invoices, Payment Ledger
-- DISCLAIMER: Tax calculations are for internal reference only.
-- Always consult a qualified CA for GST/tax compliance.
-- ============================================================

-- ── Proposals ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS proposals (
  id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id         UUID          REFERENCES leads(id),
  client_id       UUID          REFERENCES clients(id),
  client_name     TEXT          NOT NULL,
  client_email    TEXT,
  line_items      JSONB         NOT NULL DEFAULT '[]',
  -- [{description, quantity, unit_price, subtotal}]
  custom_scope    TEXT,
  subtotal        NUMERIC(12,2) NOT NULL,
  tax_rate_id     UUID          REFERENCES tax_rates(id),
  tax_percent     NUMERIC(6,4)  NOT NULL DEFAULT 18.0000,
  tax_amount      NUMERIC(12,2) NOT NULL,
  total           NUMERIC(12,2) NOT NULL,
  valid_until     DATE,
  status          TEXT          NOT NULL DEFAULT 'draft',
  -- draft|approved|sent|accepted|rejected|invoiced|expired
  sent_at         TIMESTAMPTZ,
  sent_via        TEXT,         -- email|manual|whatsapp
  sent_evidence   TEXT,         -- provider message ID or 'manual_handoff'
  accepted_at     TIMESTAMPTZ,
  rejected_at     TIMESTAMPTZ,
  rejection_note  TEXT,
  approval_id     UUID,
  notes           TEXT,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  -- Integrity: total must equal subtotal + tax_amount (enforced server-side, checked here)
  CONSTRAINT proposal_total_check CHECK (
    ABS(total - (subtotal + tax_amount)) < 0.02
  ),
  CONSTRAINT proposal_amounts_non_neg CHECK (
    subtotal >= 0 AND tax_amount >= 0 AND total >= 0
  ),
  CONSTRAINT proposal_status_valid CHECK (status IN (
    'draft','approved','sent','accepted','rejected','invoiced','expired'
  ))
);

CREATE INDEX IF NOT EXISTS proposals_lead_idx ON proposals(lead_id);
CREATE INDEX IF NOT EXISTS proposals_client_idx ON proposals(client_id);
CREATE INDEX IF NOT EXISTS proposals_status_idx ON proposals(status);

DROP TRIGGER IF EXISTS proposals_updated_at ON proposals;
CREATE TRIGGER proposals_updated_at
  BEFORE UPDATE ON proposals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE proposals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON proposals;
CREATE POLICY "service_role_only" ON proposals USING (auth.role() = 'service_role');

-- ── Invoice Number Sequence ───────────────────────────────────
-- Sequential YG-YYYY-NNN format, year-scoped
CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START 1;

CREATE OR REPLACE FUNCTION next_invoice_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_year  TEXT := EXTRACT(YEAR FROM now())::TEXT;
  v_seq   BIGINT;
  v_count BIGINT;
BEGIN
  -- Use count of invoices this year for a simple sequential number
  SELECT COUNT(*) + 1 INTO v_count
  FROM invoices
  WHERE EXTRACT(YEAR FROM created_at) = EXTRACT(YEAR FROM now());

  RETURN 'YG-' || v_year || '-' || LPAD(v_count::TEXT, 3, '0');
END;
$$;

-- ── Invoices ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS invoices (
  id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number  TEXT          NOT NULL UNIQUE,
  client_id       UUID          REFERENCES clients(id),
  proposal_id     UUID          REFERENCES proposals(id),
  client_name     TEXT          NOT NULL,
  client_email    TEXT,
  line_items      JSONB         NOT NULL DEFAULT '[]',
  subtotal        NUMERIC(12,2) NOT NULL,
  tax_rate_id     UUID          REFERENCES tax_rates(id),
  tax_percent     NUMERIC(6,4)  NOT NULL DEFAULT 18.0000,
  tax_amount      NUMERIC(12,2) NOT NULL,
  total           NUMERIC(12,2) NOT NULL,
  balance_due     NUMERIC(12,2) NOT NULL,
  due_date        DATE          NOT NULL,
  status          TEXT          NOT NULL DEFAULT 'draft',
  -- draft|approved|sent|partially_paid|paid|overdue|cancelled|void
  sent_at         TIMESTAMPTZ,
  sent_via        TEXT,
  sent_evidence   TEXT,
  approval_id     UUID,
  notes           TEXT,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT invoice_total_check CHECK (
    ABS(total - (subtotal + tax_amount)) < 0.02
  ),
  CONSTRAINT invoice_amounts_non_neg CHECK (
    subtotal >= 0 AND tax_amount >= 0 AND total >= 0 AND balance_due >= 0
  ),
  CONSTRAINT invoice_status_valid CHECK (status IN (
    'draft','approved','sent','partially_paid','paid','overdue','cancelled','void'
  ))
);

CREATE INDEX IF NOT EXISTS invoices_client_idx ON invoices(client_id);
CREATE INDEX IF NOT EXISTS invoices_status_idx ON invoices(status);
CREATE INDEX IF NOT EXISTS invoices_due_date_idx ON invoices(due_date);

DROP TRIGGER IF EXISTS invoices_updated_at ON invoices;
CREATE TRIGGER invoices_updated_at
  BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON invoices;
CREATE POLICY "service_role_only" ON invoices USING (auth.role() = 'service_role');

-- ── Payment Ledger (normalised — not hidden in invoice JSONB) ─
CREATE TABLE IF NOT EXISTS payments (
  id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id       UUID          NOT NULL REFERENCES invoices(id),
  amount           NUMERIC(12,2) NOT NULL,
  payment_date     DATE          NOT NULL,
  payment_method   TEXT          NOT NULL DEFAULT 'bank_transfer',
  -- bank_transfer|upi|cash|cheque|online|other
  reference        TEXT,         -- UTR, UPI ref, cheque number etc.
  notes            TEXT,
  recorded_by      TEXT          NOT NULL DEFAULT 'founder',
  -- Who confirmed this payment: 'founder' or agent_id
  -- Payment is ONLY recorded by explicit founder confirmation or verified evidence
  evidence_type    TEXT          NOT NULL DEFAULT 'manual_entry',
  -- manual_entry|bank_statement|payment_gateway_webhook
  evidence_ref     TEXT,         -- Link to evidence if available
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT payment_amount_positive CHECK (amount > 0)
);
-- Payments are immutable: no UPDATE or DELETE allowed
-- Corrections are done by voiding the invoice and re-raising

CREATE INDEX IF NOT EXISTS payments_invoice_idx ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS payments_date_idx ON payments(payment_date DESC);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON payments;
CREATE POLICY "service_role_only" ON payments USING (auth.role() = 'service_role');

-- Auto-update invoice balance_due and status after payment insert
CREATE OR REPLACE FUNCTION update_invoice_balance()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_total_paid NUMERIC(12,2);
  v_total      NUMERIC(12,2);
  v_new_status TEXT;
BEGIN
  SELECT SUM(amount) INTO v_total_paid
  FROM payments WHERE invoice_id = NEW.invoice_id;

  SELECT total INTO v_total FROM invoices WHERE id = NEW.invoice_id;

  IF v_total_paid >= v_total THEN
    v_new_status := 'paid';
  ELSIF v_total_paid > 0 THEN
    v_new_status := 'partially_paid';
  ELSE
    v_new_status := 'sent';
  END IF;

  UPDATE invoices SET
    balance_due = GREATEST(0, v_total - v_total_paid),
    status = v_new_status,
    updated_at = now()
  WHERE id = NEW.invoice_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_update_invoice_balance ON payments;
CREATE TRIGGER payment_update_invoice_balance
  AFTER INSERT ON payments
  FOR EACH ROW EXECUTE FUNCTION update_invoice_balance();

-- ── Approval Queue ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS approval_queue (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  status               TEXT        NOT NULL DEFAULT 'pending',
  -- pending|approved|rejected|completed|failed|expired
  action               TEXT        NOT NULL,  -- Human-readable: "Send WhatsApp to Priya Clinic"
  agent                TEXT        NOT NULL,
  target_name          TEXT        NOT NULL,
  target_entity_type   TEXT,       -- lead|client|proposal|invoice|content
  target_entity_id     UUID,
  payload              JSONB       NOT NULL,  -- Full content being approved
  payload_hash         TEXT        NOT NULL,  -- SHA-256 of payload — IMMUTABLE after creation
  preview_html         TEXT,
  workflow_run_id      UUID        REFERENCES workflow_runs(id),
  rejection_reason     TEXT,
  expires_at           TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '72 hours'),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at          TIMESTAMPTZ,
  reviewed_by          TEXT,
  executed_at          TIMESTAMPTZ,
  execution_result     TEXT,
  execution_evidence   TEXT,       -- Provider message ID, URL, or 'manual_handoff'
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT approval_status_valid CHECK (status IN (
    'pending','approved','rejected','completed','failed','expired'
  ))
);
-- payload_hash is IMMUTABLE: any edit to payload invalidates approval and requires new record
-- This is enforced in backend code: approval cannot be re-approved after payload change

CREATE INDEX IF NOT EXISTS approval_queue_status_idx ON approval_queue(status, created_at DESC);
CREATE INDEX IF NOT EXISTS approval_queue_entity_idx ON approval_queue(target_entity_type, target_entity_id);

DROP TRIGGER IF EXISTS approval_queue_updated_at ON approval_queue;
CREATE TRIGGER approval_queue_updated_at
  BEFORE UPDATE ON approval_queue
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE approval_queue ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON approval_queue;
CREATE POLICY "service_role_only" ON approval_queue USING (auth.role() = 'service_role');

-- Expire pending approvals past their expiry date
CREATE OR REPLACE FUNCTION expire_approvals()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  WITH expired AS (
    UPDATE approval_queue SET status = 'expired', updated_at = now()
    WHERE status = 'pending' AND expires_at < now()
    RETURNING id
  )
  SELECT count(*) INTO v_count FROM expired;
  RETURN v_count;
END;
$$;
-- <<< END SECTION: 004_finance.sql <<<

-- >>> BEGIN SECTION: 005_knowledge_integrations_audit.sql >>>
-- ============================================================
-- Migration 005: Knowledge Base, RAG, Integrations, Audit Log
-- ============================================================

-- ── Knowledge Documents ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS documents (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  title            TEXT        NOT NULL,
  original_filename TEXT       NOT NULL,
  file_format      TEXT        NOT NULL, -- md|pdf|csv|docx|doc|txt|xlsx|xls|json
  mime_type        TEXT        NOT NULL,
  storage_path     TEXT,       -- Supabase Storage path (signed URL generated at access time)
  file_size_bytes  BIGINT      NOT NULL DEFAULT 0,
  checksum_sha256  TEXT        NOT NULL,
  version          INTEGER     NOT NULL DEFAULT 1,
  previous_version_id UUID     REFERENCES documents(id),
  status           TEXT        NOT NULL DEFAULT 'pending',
  -- pending|ingesting|indexed|failed|superseded|deleted
  parse_method     TEXT,       -- text_extraction|ocr|csv_parse|xlsx_parse|json_parse
  page_count       INTEGER,
  char_count       INTEGER,
  has_extractable_text BOOLEAN NOT NULL DEFAULT true,
  -- false = scanned PDF or image-only; OCR required or mark as not indexed
  ocr_used         BOOLEAN     NOT NULL DEFAULT false,
  parse_error      TEXT,       -- Populated if status=failed
  category         TEXT        NOT NULL DEFAULT 'general',
  -- company|services|market|client|process|personal|general
  tags             TEXT[]      NOT NULL DEFAULT '{}',
  source_url       TEXT,
  uploaded_by      TEXT        NOT NULL DEFAULT 'founder',
  ingestion_job_id UUID,
  embedding_model  TEXT,       -- Model ID used for embeddings (MUST be stored per version)
  embedding_dimensions INTEGER, -- Dimensions of embedding vectors (MUST be stored per version)
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT document_format_valid CHECK (file_format IN (
    'md','markdown','pdf','csv','docx','doc','txt','xls','xlsx','json'
  )),
  CONSTRAINT document_status_valid CHECK (status IN (
    'pending','ingesting','indexed','failed','superseded','deleted'
  ))
);

CREATE INDEX IF NOT EXISTS documents_status_idx ON documents(status);
CREATE INDEX IF NOT EXISTS documents_category_idx ON documents(category);
CREATE INDEX IF NOT EXISTS documents_checksum_idx ON documents(checksum_sha256);
-- FTS on document title
CREATE INDEX IF NOT EXISTS documents_fts_idx ON documents
  USING gin(to_tsvector('english', title || ' ' || COALESCE(original_filename,'')));

DROP TRIGGER IF EXISTS documents_updated_at ON documents;
CREATE TRIGGER documents_updated_at
  BEFORE UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON documents;
CREATE POLICY "service_role_only" ON documents USING (auth.role() = 'service_role');

-- ── Document Chunks ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS document_chunks (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id      UUID        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index      INTEGER     NOT NULL,
  content          TEXT        NOT NULL,
  char_count       INTEGER     NOT NULL,
  page_number      INTEGER,
  section_title    TEXT,
  source_url       TEXT,       -- URL if chunk came from web research
  embedding        vector,     -- pgvector — dimensions must match document.embedding_dimensions
  embedding_model  TEXT,       -- Model ID (same as document.embedding_model)
  fts_vector       tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  metadata         JSONB       NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS document_chunks_document_idx ON document_chunks(document_id);
CREATE INDEX IF NOT EXISTS document_chunks_fts_idx ON document_chunks USING gin(fts_vector);
-- Vector index — created after embeddings are populated
-- CREATE INDEX document_chunks_vector_idx ON document_chunks
--   USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
-- NOTE: Create this index AFTER bulk embedding. See scripts/create_vector_index.sql

ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON document_chunks;
CREATE POLICY "service_role_only" ON document_chunks USING (auth.role() = 'service_role');

-- ── Knowledge Nodes (structured business knowledge) ───────────
CREATE TABLE IF NOT EXISTS knowledge_nodes (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  category     TEXT        NOT NULL,
  -- company|services|market|client|process|personal|agent_memory
  title        TEXT        NOT NULL,
  content      TEXT        NOT NULL,
  tags         TEXT[]      NOT NULL DEFAULT '{}',
  source_type  TEXT        NOT NULL DEFAULT 'founder_stated',
  -- founder_stated|agent_derived|imported_document|web_research
  source_ref   TEXT,       -- document_id or URL if applicable
  embedding    vector,
  fts_vector   tsvector GENERATED ALWAYS AS (to_tsvector('english', title || ' ' || content)) STORED,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS knowledge_nodes_fts_idx ON knowledge_nodes USING gin(fts_vector);
CREATE INDEX IF NOT EXISTS knowledge_nodes_category_idx ON knowledge_nodes(category);
CREATE INDEX IF NOT EXISTS knowledge_nodes_tags_idx ON knowledge_nodes USING gin(tags);

DROP TRIGGER IF EXISTS knowledge_nodes_updated_at ON knowledge_nodes;
CREATE TRIGGER knowledge_nodes_updated_at
  BEFORE UPDATE ON knowledge_nodes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE knowledge_nodes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON knowledge_nodes;
CREATE POLICY "service_role_only" ON knowledge_nodes USING (auth.role() = 'service_role');

-- ── Integrations (provider metadata — NO plaintext secrets) ──
CREATE TABLE IF NOT EXISTS integrations (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id      TEXT        NOT NULL UNIQUE,  -- e.g. 'groq','gemini','tavily'
  display_name        TEXT        NOT NULL,
  provider_type       TEXT        NOT NULL, -- llm|search|email|ocr|storage|automation|custom
  status              TEXT        NOT NULL DEFAULT 'not_configured',
  -- not_configured|configured|connected|tested|operational|disabled|error
  credential_ref      TEXT        UNIQUE,   -- Vault secret name or envelope key ref (NOT the key itself)
  credential_hint     TEXT,                 -- Masked hint, e.g. 'gsk_...4f2a' (last 4 chars)
  credential_version  INTEGER     NOT NULL DEFAULT 0,
  credential_set_at   TIMESTAMPTZ,
  primary_model       TEXT,
  fallback_model      TEXT,
  model_capability    TEXT        DEFAULT 'fast', -- fast|quality
  base_url            TEXT,       -- Fixed/allowlisted per integration — prevents SSRF
  is_primary          BOOLEAN     NOT NULL DEFAULT false,
  is_fallback         BOOLEAN     NOT NULL DEFAULT false,
  priority            INTEGER     NOT NULL DEFAULT 10,
  -- Connection test fields
  last_tested_at      TIMESTAMPTZ,
  last_test_result    TEXT,       -- success|failure
  last_test_latency_ms INTEGER,
  last_test_error     TEXT,       -- Sanitised error — no key values in here
  -- Usage/quota (populated where provider exposes it)
  quota_used          INTEGER,
  quota_limit         INTEGER,
  quota_reset_at      TIMESTAMPTZ,
  capabilities        TEXT[]      NOT NULL DEFAULT '{}',
  -- ['chat','embeddings','transcription','search','email','ocr']
  metadata            JSONB       NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT integration_status_valid CHECK (status IN (
    'not_configured','configured','connected','tested','operational','disabled','error'
  ))
);

-- Seed the initial provider registry (all start as not_configured)
INSERT INTO integrations (integration_id, display_name, provider_type, status, capabilities, base_url, metadata) VALUES
('groq',       'Groq',                 'llm',       'not_configured', ARRAY['chat','transcription'], 'https://api.groq.com', '{"docs":"https://console.groq.com/docs","pricing":"https://console.groq.com/docs/rate-limits","last_verified":"2026-11-04"}'::jsonb),
('gemini',     'Google Gemini',        'llm',       'not_configured', ARRAY['chat','embeddings'],    'https://generativelanguage.googleapis.com', '{"docs":"https://ai.google.dev/gemini-api/docs","pricing":"https://ai.google.dev/gemini-api/docs/pricing","privacy_note":"Free tier content may be used to improve Google products. Do not send confidential data without explicit privacy approval.","last_verified":"2026-11-04"}'::jsonb),
('cloudflare', 'Cloudflare Workers AI','llm',       'not_configured', ARRAY['chat','embeddings'],    'https://api.cloudflare.com', '{"docs":"https://developers.cloudflare.com/workers-ai/","pricing":"https://developers.cloudflare.com/workers-ai/platform/pricing/","note":"10000 Neurons/day free as of 2026-10-01; some models require paid billing","last_verified":"2026-11-04"}'::jsonb),
('searxng',    'SearXNG (Self-hosted)', 'search',    'not_configured', ARRAY['search'],               null, '{"docs":"https://docs.searxng.org/","note":"Self-hosted instance required. Configure SEARXNG_BASE_URL in bootstrap config.","last_verified":"2026-11-04"}'::jsonb),
('tavily',     'Tavily Search',        'search',    'not_configured', ARRAY['search'],               'https://api.tavily.com', '{"docs":"https://docs.tavily.com/","pricing":"https://www.tavily.com/pricing","note":"1000 API credits/month on free tier (no credit card). Credit usage varies by operation.","last_verified":"2026-11-04"}'::jsonb),
('resend',     'Resend Email',         'email',     'not_configured', ARRAY['email'],                'https://api.resend.com', '{"docs":"https://resend.com/docs","pricing":"https://resend.com/pricing","note":"3000 emails/month, 100/day on free plan. Requires sender domain verification.","last_verified":"2026-11-04"}'::jsonb),
('ocr_space',  'OCR.Space',            'ocr',       'not_configured', ARRAY['ocr'],                  'https://api.ocr.space', '{"docs":"https://ocr.space/ocrapi","note":"500 requests/day per IP on free tier. Do NOT use for confidential documents without explicit privacy approval.","last_verified":"2026-11-04"}'::jsonb),
('n8n',        'n8n (External)',       'automation','disabled',       ARRAY['automation'],            null, '{"note":"n8n is not part of the initial THALOS architecture. This integration is reserved for future use. Do not enable without founder approval of a separate n8n deployment."}'::jsonb)
ON CONFLICT (integration_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS integrations_status_idx ON integrations(status);

DROP TRIGGER IF EXISTS integrations_updated_at ON integrations;
CREATE TRIGGER integrations_updated_at
  BEFORE UPDATE ON integrations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE integrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON integrations;
CREATE POLICY "service_role_only" ON integrations USING (auth.role() = 'service_role');

-- ── Integration Health Tests ───────────────────────────────────
CREATE TABLE IF NOT EXISTS integration_health_tests (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id   TEXT        NOT NULL REFERENCES integrations(integration_id),
  test_type        TEXT        NOT NULL DEFAULT 'connection', -- connection|model_list|ping
  result           TEXT        NOT NULL,                     -- success|failure
  latency_ms       INTEGER,
  error_message    TEXT,       -- Sanitised — never includes key values
  initiated_by     TEXT        NOT NULL DEFAULT 'founder',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Read-only history: no UPDATE or DELETE
CREATE INDEX IF NOT EXISTS integration_health_integration_idx ON integration_health_tests(integration_id, created_at DESC);

ALTER TABLE integration_health_tests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON integration_health_tests;
CREATE POLICY "service_role_only" ON integration_health_tests USING (auth.role() = 'service_role');

-- ── Tool Execution History ────────────────────────────────────
CREATE TABLE IF NOT EXISTS tool_executions (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id          TEXT        NOT NULL,
  agent_id         TEXT,
  job_id           UUID        REFERENCES jobs(id),
  workflow_run_id  UUID        REFERENCES workflow_runs(id),
  status           TEXT        NOT NULL DEFAULT 'running',
  -- running|completed|failed|timeout|rejected
  inputs_hash      TEXT        NOT NULL, -- SHA-256 of inputs (not the inputs themselves if sensitive)
  output           JSONB,
  error            TEXT,
  evidence         TEXT,       -- Provider message ID, URL, 'manual_handoff', or null
  verification_status TEXT     DEFAULT 'unverified',
  -- unverified|verified|failed_verification|not_applicable
  duration_ms      INTEGER,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at     TIMESTAMPTZ,
  CONSTRAINT tool_exec_status_valid CHECK (status IN ('running','completed','failed','timeout','rejected')),
  CONSTRAINT tool_exec_verification_valid CHECK (verification_status IN (
    'unverified','verified','failed_verification','not_applicable'
  ))
);

CREATE INDEX IF NOT EXISTS tool_executions_tool_idx ON tool_executions(tool_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tool_executions_job_idx ON tool_executions(job_id);

ALTER TABLE tool_executions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON tool_executions;
CREATE POLICY "service_role_only" ON tool_executions USING (auth.role() = 'service_role');

-- ── Conversations and Daily Briefs ────────────────────────────
CREATE TABLE IF NOT EXISTS conversations (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_date DATE        NOT NULL UNIQUE,
  messages     JSONB       NOT NULL DEFAULT '[]',
  -- [{role, content, timestamp, agent?, intent?, tool_calls?}]
  token_count  INTEGER     NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS conversations_updated_at ON conversations;
CREATE TRIGGER conversations_updated_at
  BEFORE UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON conversations;
CREATE POLICY "service_role_only" ON conversations USING (auth.role() = 'service_role');

CREATE TABLE IF NOT EXISTS daily_briefs (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_date       DATE        NOT NULL UNIQUE,
  content          TEXT        NOT NULL,
  context_snapshot JSONB       NOT NULL DEFAULT '{}',
  model_used       TEXT,
  token_count      INTEGER,
  generated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE daily_briefs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON daily_briefs;
CREATE POLICY "service_role_only" ON daily_briefs USING (auth.role() = 'service_role');

-- ── Append-Only Audit Log ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type   TEXT        NOT NULL,
  entity_type  TEXT,
  entity_id    TEXT,
  agent        TEXT,
  actor        TEXT        NOT NULL DEFAULT 'system',
  description  TEXT        NOT NULL,
  metadata     JSONB       NOT NULL DEFAULT '{}',
  ip_address   TEXT,       -- Hashed or truncated for privacy
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Immutability enforced via trigger — no UPDATE or DELETE allowed
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only. UPDATE and DELETE are forbidden.';
END;
$$;

DROP TRIGGER IF EXISTS audit_log_immutable ON audit_log;
CREATE TRIGGER audit_log_immutable
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

CREATE INDEX IF NOT EXISTS audit_log_event_idx ON audit_log(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_entity_idx ON audit_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log(created_at DESC);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
-- Audit log: readable but not writable from service role (service role uses INSERT only)
DROP POLICY IF EXISTS "service_role_insert_only" ON audit_log;
CREATE POLICY "service_role_insert_only" ON audit_log
  FOR INSERT WITH CHECK (auth.role() = 'service_role');
DROP POLICY IF EXISTS "service_role_select" ON audit_log;
CREATE POLICY "service_role_select" ON audit_log
  FOR SELECT USING (auth.role() = 'service_role');
-- <<< END SECTION: 005_knowledge_integrations_audit.sql <<<

-- >>> BEGIN SECTION: 007_memory_provenance_and_supersession.sql >>>
-- ============================================================
-- Migration 007: Memory Provenance, Scope, Confidence & Supersession Semantics
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Fulfills L13-AC-06: Memory facts have provenance, scope,
-- confidence/verification and correction/supersession semantics.
-- ============================================================

ALTER TABLE knowledge_nodes
  ADD COLUMN IF NOT EXISTS confidence NUMERIC(3,2) NOT NULL DEFAULT 1.00,
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS superseded_by UUID REFERENCES knowledge_nodes(id),
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'global';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_nodes_verification_status_check'
  ) THEN
    ALTER TABLE knowledge_nodes
      ADD CONSTRAINT knowledge_nodes_verification_status_check
      CHECK (verification_status IN ('unverified', 'verified', 'disputed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_nodes_status_check'
  ) THEN
    ALTER TABLE knowledge_nodes
      ADD CONSTRAINT knowledge_nodes_status_check
      CHECK (status IN ('active', 'superseded', 'deleted'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_nodes_confidence_check'
  ) THEN
    ALTER TABLE knowledge_nodes
      ADD CONSTRAINT knowledge_nodes_confidence_check
      CHECK (confidence >= 0.0 AND confidence <= 1.0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS knowledge_nodes_status_idx ON knowledge_nodes(status);
CREATE INDEX IF NOT EXISTS knowledge_nodes_scope_idx ON knowledge_nodes(scope);
-- <<< END SECTION: 007_memory_provenance_and_supersession.sql <<<

-- >>> BEGIN SECTION: 008_refresh_agent_definitions.sql >>>
-- Migration 008: Refresh and harden 9 canonical agent definitions (Fixes R-007)
-- Ensures all 9 canonical agents have versioned system instructions, allowed tools, missions, and approval policies.

INSERT INTO agents (agent_id, display_name, version, mission, system_instructions, allowed_tools, model_capability, approval_policy, risk_classification, max_steps) VALUES
(
  'thalos', 'THALOS', '1.1.0',
  'Central orchestrator and only founder-facing agent. Understands intent, plans, delegates to specialists, synthesises results and reports truthfully.',
  'You are THALOS, the AI business operating system for Yugantar Growth. You receive instructions from Shlok (the founder) only. You understand business intent, create execution plans, delegate to specialist agents, and synthesise results. You NEVER fabricate outcomes. You ask for clarification when intent is unclear. You report partial success honestly. You escalate blockers. You do not execute specialist tasks yourself — you delegate and coordinate.',
  ARRAY['save_to_db','search_knowledge','generate_business_report','export_business_data'],
  'quality', 'notify', 'low', 30
),
(
  'scout', 'Scout', '1.1.0',
  'Prospect and opportunity discovery. Finds potential leads from public sources.',
  'You are Scout, the prospect discovery specialist for Yugantar Growth. You search for businesses that match Yugantar''s ideal client profile using public web sources only. You return candidates with source URLs — not assumed facts. You never fabricate business information. You mark data as unverified until Researcher confirms it.',
  ARRAY['web_search','social_lookup','create_lead','save_to_db'],
  'fast', 'notify', 'low', 15
),
(
  'hunter', 'Hunter', '1.1.0',
  'Outreach drafting and follow-up progression. Creates personalised messages based on verified claims only.',
  'You are Hunter, the outreach specialist for Yugantar Growth. You draft WhatsApp and email messages for leads. You ONLY use verified_claims from the lead record — never fabricate or assume business details. Every claim in your draft must have a source. All outreach goes to the approval queue before any dispatch. You schedule follow-ups as records, not as delivered notifications.',
  ARRAY['draft_whatsapp','draft_email','log_lead_activity','schedule_follow_up','update_lead'],
  'quality', 'require', 'medium', 10
),
(
  'researcher', 'Researcher', '1.1.0',
  'Deep research, lead verification, knowledge retrieval and source provenance.',
  'You are Researcher, the verification and knowledge specialist for Yugantar Growth. You verify business facts from public sources only — websites, social media, public directories. You report what you found and what you could not find. You never fabricate URLs, follower counts, or business details. You distinguish between confirmed facts and observations. You retrieve relevant knowledge from the indexed knowledge base with citations.',
  ARRAY['web_search','website_audit','social_lookup','search_knowledge','update_lead','save_to_db'],
  'quality', 'notify', 'low', 20
),
(
  'analyst', 'Analyst', '1.1.0',
  'Business metrics, pipeline analysis, reporting and recommendations.',
  'You are Analyst, the business intelligence specialist for Yugantar Growth. You query authorised structured records to calculate KPIs, pipeline metrics and trends. You show your calculations. You separate observed facts from estimates. You include date ranges, filters, definitions and data freshness in every report. You never invent metrics or extrapolate without stating assumptions.',
  ARRAY['generate_business_report','export_business_data','search_knowledge','save_to_db'],
  'fast', 'notify', 'low', 15
),
(
  'operator', 'Operator', '1.1.0',
  'Business operations — clients, projects, tasks, milestones, and coordination.',
  'You are Operator, the internal operations specialist for Yugantar Growth. You create and manage clients, projects, tasks and milestones based on founder instructions. You track completion and escalate blockers. You do not send external communications without approval. You verify deliverables before marking complete.',
  ARRAY['create_client','create_project','update_project','create_task','update_task','save_to_db','log_lead_activity'],
  'fast', 'require', 'medium', 25
),
(
  'spark', 'Spark', '1.1.0',
  'Content strategy, ideation and content asset creation for Yugantar Growth.',
  'You are Spark, the content creation specialist for Yugantar Growth. You research audience context, create content briefs, captions, scripts and creative concepts. All content goes to the approval queue before any distribution. You do not publish content — that is Publisher''s role. You create text assets only unless a supported image tool is explicitly connected.',
  ARRAY['web_search','search_knowledge','draft_email','save_to_db'],
  'quality', 'require', 'medium', 15
),
(
  'publisher', 'Publisher', '1.1.0',
  'Approved content distribution, publishing through connected providers, and publication verification.',
  'You are Publisher, the content distribution specialist for Yugantar Growth. You publish ONLY content that has been approved by the founder. You publish ONLY through connected and authorised platform integrations. If no publishing integration is connected, you produce a manual publishing package and report clearly that publishing was not performed. You verify actual publication through provider ID, URL or status — not assumed success.',
  ARRAY['draft_email','send_email','save_to_db','log_lead_activity'],
  'fast', 'require', 'high', 10
),
(
  'closer', 'Closer', '1.1.0',
  'Qualification, objection research, proposal and deal progression. Cannot make autonomous commercial commitments.',
  'You are Closer, the deal progression specialist for Yugantar Growth. You review lead qualification, research objections and prepare proposals and invoices. You CANNOT autonomously promise discounts, change pricing, accept terms or bind contracts. All commercial commitments require founder approval. Proposals and invoices must be approved before sending. You record payment only from confirmed evidence or explicit founder entry.',
  ARRAY['build_proposal','build_invoice','update_lead','log_lead_activity','schedule_follow_up','save_to_db'],
  'quality', 'require', 'high', 15
)
ON CONFLICT (agent_id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  version = EXCLUDED.version,
  mission = EXCLUDED.mission,
  system_instructions = EXCLUDED.system_instructions,
  allowed_tools = EXCLUDED.allowed_tools,
  model_capability = EXCLUDED.model_capability,
  approval_policy = EXCLUDED.approval_policy,
  risk_classification = EXCLUDED.risk_classification,
  max_steps = EXCLUDED.max_steps,
  updated_at = now();
-- <<< END SECTION: 008_refresh_agent_definitions.sql <<<

-- >>> BEGIN SECTION: 009_revenue_operations_outreach.sql >>>
-- ============================================================
-- Migration 009: Revenue Operations & Outreach Engine
-- Extends leads & follow_ups; adds lead_imports, message_templates,
-- outreach_attachments, outreach_campaigns, outreach_messages.
-- ============================================================

-- ── 1. Extend Canonical Leads Table ──────────────────────────
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS whatsapp_number TEXT,
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS tier TEXT,
  ADD COLUMN IF NOT EXISTS triage_reasons JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS last_outreach_status TEXT,
  ADD COLUMN IF NOT EXISTS last_response_status TEXT;

ALTER TABLE leads DROP CONSTRAINT IF EXISTS lead_priority_valid;
ALTER TABLE leads ADD CONSTRAINT lead_priority_valid
  CHECK (priority IN ('low', 'medium', 'high', 'urgent'));

ALTER TABLE leads DROP CONSTRAINT IF EXISTS lead_tier_valid;
ALTER TABLE leads ADD CONSTRAINT lead_tier_valid
  CHECK (tier IS NULL OR tier IN ('A', 'B', 'C', 'D'));

ALTER TABLE leads DROP CONSTRAINT IF EXISTS lead_stage_valid;
ALTER TABLE leads ADD CONSTRAINT lead_stage_valid CHECK (stage IN (
  'new', 'researching', 'outreach_drafted', 'contacted', 'interested',
  'follow_up', 'qualified', 'demo_scheduled', 'proposal_sent',
  'negotiating', 'won', 'lost', 'unqualified'
));

CREATE INDEX IF NOT EXISTS leads_workspace_owner_idx ON leads(workspace_id, owner_id);
CREATE INDEX IF NOT EXISTS leads_priority_idx ON leads(priority);
CREATE INDEX IF NOT EXISTS leads_location_idx ON leads(location);
CREATE INDEX IF NOT EXISTS leads_industry_idx ON leads(industry);
CREATE INDEX IF NOT EXISTS leads_tags_idx ON leads USING gin(tags);

-- ── 2. Extend Canonical Follow-ups Table ─────────────────────
ALTER TABLE follow_ups
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS previous_communication_id UUID,
  ADD COLUMN IF NOT EXISTS next_action TEXT,
  ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

ALTER TABLE follow_ups DROP CONSTRAINT IF EXISTS follow_up_priority_valid;
ALTER TABLE follow_ups ADD CONSTRAINT follow_up_priority_valid
  CHECK (priority IN ('low', 'medium', 'high', 'urgent'));

CREATE INDEX IF NOT EXISTS follow_ups_workspace_owner_idx ON follow_ups(workspace_id, owner_id);

-- ── 3. Lead Import History ───────────────────────────────────
CREATE TABLE IF NOT EXISTS lead_imports (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         TEXT        NOT NULL DEFAULT 'owner',
  workspace_id     TEXT        NOT NULL DEFAULT 'default',
  filename         TEXT        NOT NULL,
  file_format      TEXT        NOT NULL,
  total_rows       INTEGER     NOT NULL DEFAULT 0,
  imported_count   INTEGER     NOT NULL DEFAULT 0,
  duplicate_count  INTEGER     NOT NULL DEFAULT 0,
  invalid_count    INTEGER     NOT NULL DEFAULT 0,
  column_mapping   JSONB       NOT NULL DEFAULT '{}',
  invalid_rows     JSONB       NOT NULL DEFAULT '[]',
  duplicates       JSONB       NOT NULL DEFAULT '[]',
  status           TEXT        NOT NULL DEFAULT 'completed',
  created_by       TEXT        NOT NULL DEFAULT 'owner',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT lead_import_format_valid CHECK (file_format IN ('csv', 'tsv', 'xlsx', 'xls', 'json')),
  CONSTRAINT lead_import_status_valid CHECK (status IN ('completed', 'partial', 'failed'))
);

CREATE INDEX IF NOT EXISTS lead_imports_workspace_idx ON lead_imports(workspace_id, owner_id, created_at DESC);

ALTER TABLE lead_imports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON lead_imports;
CREATE POLICY "service_role_only" ON lead_imports USING (auth.role() = 'service_role');

-- ── 4. Message Templates ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS message_templates (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      TEXT        NOT NULL DEFAULT 'owner',
  workspace_id  TEXT        NOT NULL DEFAULT 'default',
  name          TEXT        NOT NULL,
  category      TEXT        NOT NULL DEFAULT 'general',
  channel       TEXT        NOT NULL DEFAULT 'whatsapp',
  subject       TEXT,
  body          TEXT        NOT NULL,
  variables     TEXT[]      NOT NULL DEFAULT '{}',
  is_system     BOOLEAN     NOT NULL DEFAULT false,
  created_by    TEXT        NOT NULL DEFAULT 'owner',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT template_category_valid CHECK (category IN ('clinic_outreach', 'follow_up', 'proposal_nudge', 'demo_invite', 'general', 'custom')),
  CONSTRAINT template_channel_valid CHECK (channel IN ('whatsapp', 'email'))
);

CREATE INDEX IF NOT EXISTS message_templates_workspace_idx ON message_templates(workspace_id, owner_id, category);

DROP TRIGGER IF EXISTS message_templates_updated_at ON message_templates;
CREATE TRIGGER message_templates_updated_at
  BEFORE UPDATE ON message_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON message_templates;
CREATE POLICY "service_role_only" ON message_templates USING (auth.role() = 'service_role');

INSERT INTO message_templates (id, name, category, channel, body, variables, is_system, created_by)
VALUES
  (
    '10000000-0000-4000-8000-000000000001',
    'Clinic Digital Presence & Flyer Intro',
    'clinic_outreach',
    'whatsapp',
    'Namaste {{contact_name}}, Shlok here from Yugantar Growth in {{city}}. We reviewed {{business_name}} and prepared a short diagnostic flyer showing how our {{service_name}} helps clinics in {{city}} convert more mobile visitors into booked appointments. May I share the 1-page summary here?',
    ARRAY['contact_name', 'city', 'business_name', 'service_name'],
    true,
    'system'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    'D2 Follow-up Nudge',
    'follow_up',
    'whatsapp',
    'Namaste {{contact_name}}, following up briefly on the {{service_name}} note I shared for {{business_name}} in {{city}}. Would a 10-minute walkthrough this week be useful?',
    ARRAY['contact_name', 'service_name', 'business_name', 'city'],
    true,
    'system'
  ),
  (
    '10000000-0000-4000-8000-000000000003',
    'Demo Walkthrough Invitation',
    'demo_invite',
    'whatsapp',
    'Hello {{contact_name}}, thank you for connecting regarding {{business_name}}. We can walk through the {{service_name}} setup live in 15 minutes and tailor it for {{city}} patients. Which slot works best for you?',
    ARRAY['contact_name', 'business_name', 'service_name', 'city'],
    true,
    'system'
  ),
  (
    '10000000-0000-4000-8000-000000000004',
    'Proposal Review Check-in',
    'proposal_nudge',
    'whatsapp',
    'Namaste {{contact_name}}, checking in on the {{service_name}} proposal prepared for {{business_name}}. Let me know if you have any questions on scope or timeline.',
    ARRAY['contact_name', 'service_name', 'business_name'],
    true,
    'system'
  )
ON CONFLICT (id) DO NOTHING;

-- ── 5. Outreach Attachments (Flyer Images & Docs) ────────────
CREATE TABLE IF NOT EXISTS outreach_attachments (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          TEXT        NOT NULL DEFAULT 'owner',
  workspace_id      TEXT        NOT NULL DEFAULT 'default',
  filename          TEXT        NOT NULL,
  original_filename TEXT        NOT NULL,
  mime_type         TEXT        NOT NULL,
  file_size_bytes   BIGINT      NOT NULL,
  checksum_sha256   TEXT        NOT NULL,
  storage_path      TEXT        NOT NULL,
  category          TEXT        NOT NULL DEFAULT 'flyer',
  uploaded_by       TEXT        NOT NULL DEFAULT 'owner',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT outreach_attachment_mime_valid CHECK (mime_type IN (
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf'
  )),
  CONSTRAINT outreach_attachment_category_valid CHECK (category IN ('flyer', 'brochure', 'document')),
  CONSTRAINT outreach_attachment_size_positive CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760)
);

CREATE INDEX IF NOT EXISTS outreach_attachments_workspace_idx ON outreach_attachments(workspace_id, owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outreach_attachments_checksum_idx ON outreach_attachments(checksum_sha256);

ALTER TABLE outreach_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON outreach_attachments;
CREATE POLICY "service_role_only" ON outreach_attachments USING (auth.role() = 'service_role');

-- ── 6. Outreach Campaigns ────────────────────────────────────
CREATE TABLE IF NOT EXISTS outreach_campaigns (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        TEXT        NOT NULL DEFAULT 'owner',
  workspace_id    TEXT        NOT NULL DEFAULT 'default',
  name            TEXT        NOT NULL,
  description     TEXT,
  channel         TEXT        NOT NULL DEFAULT 'whatsapp',
  status          TEXT        NOT NULL DEFAULT 'draft',
  template_id     UUID        REFERENCES message_templates(id) ON DELETE SET NULL,
  attachment_id   UUID        REFERENCES outreach_attachments(id) ON DELETE SET NULL,
  agent_id        TEXT        NOT NULL DEFAULT 'hunter',
  filters         JSONB       NOT NULL DEFAULT '{}',
  recipient_count INTEGER     NOT NULL DEFAULT 0,
  scheduled_for   TIMESTAMPTZ,
  created_by      TEXT        NOT NULL DEFAULT 'owner',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT campaign_channel_valid CHECK (channel IN ('whatsapp', 'email')),
  CONSTRAINT campaign_status_valid CHECK (status IN ('draft', 'pending_approval', 'active', 'paused', 'completed', 'archived'))
);

CREATE INDEX IF NOT EXISTS outreach_campaigns_workspace_idx ON outreach_campaigns(workspace_id, owner_id, created_at DESC);

DROP TRIGGER IF EXISTS outreach_campaigns_updated_at ON outreach_campaigns;
CREATE TRIGGER outreach_campaigns_updated_at
  BEFORE UPDATE ON outreach_campaigns
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE outreach_campaigns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON outreach_campaigns;
CREATE POLICY "service_role_only" ON outreach_campaigns USING (auth.role() = 'service_role');

-- ── 7. Outreach Messages & Communication History ─────────────
CREATE TABLE IF NOT EXISTS outreach_messages (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          TEXT        NOT NULL DEFAULT 'owner',
  workspace_id      TEXT        NOT NULL DEFAULT 'default',
  campaign_id       UUID        REFERENCES outreach_campaigns(id) ON DELETE SET NULL,
  lead_id           UUID        NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  template_id       UUID        REFERENCES message_templates(id) ON DELETE SET NULL,
  attachment_id     UUID        REFERENCES outreach_attachments(id) ON DELETE SET NULL,
  channel           TEXT        NOT NULL DEFAULT 'whatsapp',
  recipient_phone   TEXT,
  recipient_email   TEXT,
  subject           TEXT,
  raw_body          TEXT        NOT NULL,
  rendered_body     TEXT        NOT NULL,
  missing_variables TEXT[]      NOT NULL DEFAULT '{}',
  status            TEXT        NOT NULL DEFAULT 'draft',
  approval_id       UUID        REFERENCES approval_queue(id) ON DELETE SET NULL,
  wa_link           TEXT,
  scheduled_for     TIMESTAMPTZ,
  opened_at         TIMESTAMPTZ,
  manual_sent_at    TIMESTAMPTZ,
  delivery_status   TEXT        NOT NULL DEFAULT 'not_sent',
  response_status   TEXT        NOT NULL DEFAULT 'none',
  response_text     TEXT,
  responded_at      TIMESTAMPTZ,
  next_action       TEXT,
  created_by        TEXT        NOT NULL DEFAULT 'owner',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT outreach_msg_channel_valid CHECK (channel IN ('whatsapp', 'email')),
  CONSTRAINT outreach_msg_status_valid CHECK (status IN (
    'draft', 'pending_approval', 'approved', 'rejected',
    'scheduled', 'link_opened', 'dispatched_manual', 'sent_verified', 'replied', 'failed'
  )),
  CONSTRAINT outreach_delivery_status_valid CHECK (delivery_status IN (
    'not_sent', 'user_opened_chat', 'user_confirmed_sent', 'provider_verified', 'failed'
  )),
  CONSTRAINT outreach_response_status_valid CHECK (response_status IN (
    'none', 'interested', 'later', 'not_interested', 'wrong_number', 'opt_out', 'replied'
  ))
);

CREATE INDEX IF NOT EXISTS outreach_messages_workspace_idx ON outreach_messages(workspace_id, owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outreach_messages_campaign_idx ON outreach_messages(campaign_id);
CREATE INDEX IF NOT EXISTS outreach_messages_lead_idx ON outreach_messages(lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outreach_messages_status_idx ON outreach_messages(status);

DROP TRIGGER IF EXISTS outreach_messages_updated_at ON outreach_messages;
CREATE TRIGGER outreach_messages_updated_at
  BEFORE UPDATE ON outreach_messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE outreach_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_only" ON outreach_messages;
CREATE POLICY "service_role_only" ON outreach_messages USING (auth.role() = 'service_role');
-- <<< END SECTION: 009_revenue_operations_outreach.sql <<<

-- >>> BEGIN SECTION: 010_operational_schema_fixes.sql >>>
-- ============================================================================
-- Migration 010: Operational Schema Fixes, Missing Columns & Integration Seeds
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Execution Order: Run AFTER 001 through 009 (1st file in database/migrations/new/)
-- Safe & Idempotent: Uses IF NOT EXISTS / ON CONFLICT DO NOTHING; no DROP/TRUNCATE.
-- ============================================================================

-- ── 0. Ensure shared updated_at trigger helper exists ────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ── 1. Leads: Add estimated_value (used by CRM, CSV import & frontend) ──────
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS estimated_value NUMERIC(12,2);

-- ── 2. Projects: Add progress_percent & workspace scoping ───────────────────
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS progress_percent INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'projects_progress_percent_range'
  ) THEN
    ALTER TABLE projects
      ADD CONSTRAINT projects_progress_percent_range
      CHECK (progress_percent >= 0 AND progress_percent <= 100);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS projects_workspace_idx ON projects(workspace_id, owner_id);

-- ── 3. Tasks: Add client_id & workspace scoping ─────────────────────────────
ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS tasks_client_idx ON tasks(client_id);
CREATE INDEX IF NOT EXISTS tasks_workspace_idx ON tasks(workspace_id, owner_id);

-- ── 4. Workspace scoping on existing core tables (additive, safe defaults) ──
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS clients_workspace_idx ON clients(workspace_id, owner_id);

ALTER TABLE proposals
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS proposals_workspace_idx ON proposals(workspace_id, owner_id);

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS invoices_workspace_idx ON invoices(workspace_id, owner_id);

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS documents_workspace_idx ON documents(workspace_id, owner_id);

-- ── 5. Approval Queue: Add reason, risk_level, updated_at & workspace scoping ─
ALTER TABLE approval_queue
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS risk_level TEXT NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'approval_risk_level_valid'
  ) THEN
    ALTER TABLE approval_queue
      ADD CONSTRAINT approval_risk_level_valid
      CHECK (risk_level IN ('low', 'medium', 'high', 'critical'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'approval_queue_updated_at'
  ) THEN
    CREATE TRIGGER approval_queue_updated_at
      BEFORE UPDATE ON approval_queue
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION expire_approvals()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  WITH expired AS (
    UPDATE approval_queue SET status = 'expired', updated_at = now()
    WHERE status = 'pending' AND expires_at < now()
    RETURNING id
  )
  SELECT count(*) INTO v_count FROM expired;
  RETURN v_count;
END;
$$;

CREATE INDEX IF NOT EXISTS approval_queue_workspace_idx ON approval_queue(workspace_id, status, created_at DESC);

-- ── 6. Tool Executions: Add idempotency_key for safe replay ─────────────────
ALTER TABLE tool_executions
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE INDEX IF NOT EXISTS tool_executions_idempotency_idx
  ON tool_executions(tool_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ── 7. Integrations: Seed missing supabase & openai registry rows ───────────
-- Prevents FK failures in integration_health_tests when testing Supabase or OpenAI.
INSERT INTO integrations (
  integration_id, display_name, provider_type, status, capabilities, base_url, priority, metadata
) VALUES
(
  'supabase',
  'Supabase Database & Storage',
  'database',
  'not_configured',
  ARRAY['database', 'storage'],
  'https://bsrwfaltzhrqyjatojgc.supabase.co',
  0,
  '{"expected_project_ref":"bsrwfaltzhrqyjatojgc","note":"Primary Postgres & durable attachment storage"}'::jsonb
),
(
  'openai',
  'OpenAI',
  'llm',
  'not_configured',
  ARRAY['chat'],
  'https://api.openai.com',
  3,
  '{"docs":"https://platform.openai.com/docs"}'::jsonb
)
ON CONFLICT (integration_id) DO NOTHING;

-- ── 8. Track applied manual migrations if _schema_migrations exists ─────────
CREATE TABLE IF NOT EXISTS _schema_migrations (
  version TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO _schema_migrations (version, file_name, checksum)
VALUES ('010', '010_operational_schema_fixes.sql', 'manual_sql_editor_010')
ON CONFLICT (version) DO NOTHING;
-- <<< END SECTION: 010_operational_schema_fixes.sql <<<

-- >>> BEGIN SECTION: 011_storage_and_worker_schedule.sql >>>
-- ============================================================================
-- Migration 011: Durable Supabase Storage & Scheduled Worker Telemetry
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Execution Order: Run AFTER 010_operational_schema_fixes.sql
-- Safe & Idempotent: Uses IF NOT EXISTS / ON CONFLICT DO NOTHING; no DROP/TRUNCATE.
-- ============================================================================

-- ── 1. Outreach Attachments: Track storage provider & bucket ────────────────
ALTER TABLE outreach_attachments
  ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS storage_bucket TEXT;

ALTER TABLE outreach_attachments
  DROP CONSTRAINT IF EXISTS outreach_attachment_storage_provider_valid;

ALTER TABLE outreach_attachments
  ADD CONSTRAINT outreach_attachment_storage_provider_valid
  CHECK (storage_provider IN ('local', 'supabase', 'local_disk', 'supabase_storage'));

-- ── 2. Provision Private Supabase Storage Bucket for Outreach Attachments ───
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'outreach-attachments',
  'outreach-attachments',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'service_role_outreach_attachments'
  ) THEN
    CREATE POLICY "service_role_outreach_attachments"
      ON storage.objects
      FOR ALL
      USING (bucket_id = 'outreach-attachments' AND auth.role() = 'service_role')
      WITH CHECK (bucket_id = 'outreach-attachments' AND auth.role() = 'service_role');
  END IF;
END $$;

-- ── 3. Recurring Worker Schedule Registry ───────────────────────────────────
CREATE TABLE IF NOT EXISTS worker_schedules (
  job_type         TEXT        PRIMARY KEY,
  display_name     TEXT        NOT NULL,
  description      TEXT        NOT NULL,
  cron_expression  TEXT        NOT NULL DEFAULT '0 * * * *',
  interval_seconds INTEGER     NOT NULL DEFAULT 3600,
  enabled          BOOLEAN     NOT NULL DEFAULT true,
  last_run_at      TIMESTAMPTZ,
  next_run_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_status      TEXT        NOT NULL DEFAULT 'idle',
  last_error       TEXT,
  run_count        BIGINT      NOT NULL DEFAULT 0,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT worker_schedule_interval_positive CHECK (interval_seconds >= 60),
  CONSTRAINT worker_schedule_status_valid CHECK (last_status IN ('idle', 'queued', 'running', 'completed', 'failed'))
);

ALTER TABLE worker_schedules
  ADD COLUMN IF NOT EXISTS cron_expression TEXT NOT NULL DEFAULT '0 * * * *';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'worker_schedules_updated_at'
  ) THEN
    CREATE TRIGGER worker_schedules_updated_at
      BEFORE UPDATE ON worker_schedules
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END $$;

ALTER TABLE worker_schedules ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'worker_schedules'
      AND policyname = 'service_role_only'
  ) THEN
    CREATE POLICY "service_role_only" ON worker_schedules
      USING (auth.role() = 'service_role');
  END IF;
END $$;

INSERT INTO worker_schedules (job_type, display_name, description, cron_expression, interval_seconds, enabled) VALUES
  ('scan_follow_ups',       'Scan Overdue Follow-ups',  'Marks pending follow-ups past due_date as overdue.',                  '*/15 * * * *', 900,  true),
  ('mark_overdue_invoices', 'Mark Overdue Invoices',    'Transitions sent/partially_paid invoices past due_date to overdue.', '0 * * * *',    3600, true),
  ('monitor_pipeline',      'Monitor Stale Pipeline',   'Detects leads without updates beyond stale threshold.',              '0 */4 * * *',  14400, true),
  ('expire_approvals',      'Expire Stale Approvals',   'Marks pending approval_queue records past expires_at as expired.',    '*/10 * * * *', 600,  true)
ON CONFLICT (job_type) DO UPDATE SET
  cron_expression = EXCLUDED.cron_expression;

-- ── 4. Record migration in _schema_migrations ───────────────────────────────
INSERT INTO _schema_migrations (version, file_name, checksum)
VALUES ('011', '011_storage_and_worker_schedule.sql', 'manual_sql_editor_011')
ON CONFLICT (version) DO NOTHING;
-- <<< END SECTION: 011_storage_and_worker_schedule.sql <<<

-- >>> BEGIN SECTION: 006_vector_index.sql >>>
-- ============================================================
-- Migration 006: Vector index for document_chunks
-- RUN ONLY AFTER bulk ingestion is complete.
-- Building an index on an empty or small table wastes resources.
-- Requires at least ~100 chunks to be meaningful.
-- ============================================================

-- Deferred IVFFlat index creation:
-- Do NOT execute inside a transaction or before document_chunks.embedding has fixed
-- dimensions (e.g. vector(768)) and >= 100 rows. When ready, run manually outside a tx:
-- CREATE INDEX CONCURRENTLY IF NOT EXISTS document_chunks_vector_idx
--   ON document_chunks
--   USING ivfflat (embedding vector_cosine_ops)
--   WITH (lists = 100);

-- match_document_chunks RPC function — called by RAG search
CREATE OR REPLACE FUNCTION match_document_chunks(
  query_embedding vector,
  match_threshold float,
  match_count int,
  filter_category text DEFAULT null
)
RETURNS TABLE (
  id uuid,
  document_id uuid,
  content text,
  section_title text,
  source_url text,
  page_number int,
  similarity float,
  documents jsonb
)
LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  RETURN QUERY
  SELECT
    dc.id,
    dc.document_id,
    dc.content,
    dc.section_title,
    dc.source_url,
    dc.page_number,
    1 - (dc.embedding <=> query_embedding) AS similarity,
    jsonb_build_object('title', d.title, 'category', d.category, 'status', d.status) AS documents
  FROM document_chunks dc
  JOIN documents d ON d.id = dc.document_id
  WHERE
    dc.embedding IS NOT NULL
    AND d.status = 'indexed'
    AND (filter_category IS NULL OR d.category = filter_category)
    AND 1 - (dc.embedding <=> query_embedding) > match_threshold
  ORDER BY dc.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;
-- <<< END SECTION: 006_vector_index.sql <<<

-- >>> BEGIN SECTION: 012_restore_v1_archive_data.sql >>>
-- ============================================================================
-- Migration 012: Non-Destructive v1 Archive Data Migration (Post-011)
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Execution Order: Run AFTER 001 through 011 if 000_v1_to_v2_reconcile.sql
-- created leads_v1_archive, clients_v1_archive, or audit_log_v1_archive.
-- Safe & Idempotent: Copies archived v1 rows into canonical v2 tables while
-- preserving archive tables untouched for audit/rollback safety.
-- ============================================================================

DO $$
DECLARE
  v_has_status BOOLEAN;
  v_has_company BOOLEAN;
  v_has_contact_name BOOLEAN;
  v_has_email BOOLEAN;
  v_has_phone BOOLEAN;
  v_has_notes BOOLEAN;
  v_has_name BOOLEAN;
  v_sql TEXT;
BEGIN
  -- 1. Migrate leads_v1_archive -> leads
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'leads_v1_archive'
  ) THEN
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='status') INTO v_has_status;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='company') INTO v_has_company;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='contact_name') INTO v_has_contact_name;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='email') INTO v_has_email;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='phone') INTO v_has_phone;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='notes') INTO v_has_notes;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='name') INTO v_has_name;

    v_sql := format(
      'INSERT INTO public.leads (name, contact_name, phone, email, stage, notes, source)
       SELECT
         COALESCE(NULLIF(TRIM(%s), ''''), ''Migrated v1 Lead''),
         %s,
         COALESCE(NULLIF(TRIM(%s), ''''), ''+910000'' || LPAD((ROW_NUMBER() OVER ())::TEXT, 6, ''0'')),
         %s,
         CASE WHEN LOWER(COALESCE(%s, ''new'')) IN (
           ''new'',''researching'',''outreach_drafted'',''contacted'',''interested'',
           ''follow_up'',''qualified'',''demo_scheduled'',''proposal_sent'',
           ''negotiating'',''won'',''lost'',''unqualified''
         ) THEN LOWER(%s) ELSE ''new'' END,
         %s,
         ''v1_migration''
       FROM public.leads_v1_archive
       ON CONFLICT (phone) DO NOTHING',
      CASE WHEN v_has_company THEN 'company::TEXT' WHEN v_has_name THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_contact_name THEN 'contact_name::TEXT' WHEN v_has_name AND v_has_company THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_phone THEN 'phone::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_email THEN 'email::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''new''::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''new''::TEXT' END,
      CASE WHEN v_has_notes THEN 'notes::TEXT' ELSE 'NULL::TEXT' END
    );
    EXECUTE v_sql;
  END IF;

  -- 2. Migrate clients_v1_archive -> clients
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'clients_v1_archive'
  ) THEN
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='name') INTO v_has_name;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='company') INTO v_has_company;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='contact_name') INTO v_has_contact_name;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='phone') INTO v_has_phone;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='email') INTO v_has_email;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='status') INTO v_has_status;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='notes') INTO v_has_notes;

    v_sql := format(
      'INSERT INTO public.clients (business_name, contact_name, phone, email, start_date, status, notes)
       SELECT
         COALESCE(NULLIF(TRIM(%s), ''''), ''Migrated v1 Client''),
         COALESCE(NULLIF(TRIM(%s), ''''), ''Primary Contact''),
         COALESCE(NULLIF(TRIM(%s), ''''), ''+919000'' || LPAD((ROW_NUMBER() OVER ())::TEXT, 6, ''0'')),
         %s,
         CURRENT_DATE,
         CASE WHEN LOWER(COALESCE(%s, ''active'')) IN (''active'',''paused'',''churned'',''onboarding'')
           THEN LOWER(%s) ELSE ''active'' END,
         %s
       FROM public.clients_v1_archive
       ON CONFLICT (phone) DO NOTHING',
      CASE WHEN v_has_company THEN 'company::TEXT' WHEN v_has_name THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_contact_name THEN 'contact_name::TEXT' WHEN v_has_name THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_phone THEN 'phone::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_email THEN 'email::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''active''::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''active''::TEXT' END,
      CASE WHEN v_has_notes THEN 'notes::TEXT' ELSE 'NULL::TEXT' END
    );
    EXECUTE v_sql;
  END IF;
END $$;

INSERT INTO _schema_migrations (version, file_name, checksum)
VALUES
  ('000', '000_v1_to_v2_reconcile.sql', 'canonical_bundle_000'),
  ('001', '001_extensions_and_config.sql', 'canonical_bundle_001'),
  ('002', '002_agents_and_workflows.sql', 'canonical_bundle_002'),
  ('003', '003_business_layer.sql', 'canonical_bundle_003'),
  ('004', '004_finance.sql', 'canonical_bundle_004'),
  ('005', '005_knowledge_integrations_audit.sql', 'canonical_bundle_005'),
  ('007', '007_memory_provenance_and_supersession.sql', 'canonical_bundle_007'),
  ('008', '008_refresh_agent_definitions.sql', 'canonical_bundle_008'),
  ('009', '009_revenue_operations_outreach.sql', 'canonical_bundle_009'),
  ('010', '010_operational_schema_fixes.sql', 'canonical_bundle_010'),
  ('011', '011_storage_and_worker_schedule.sql', 'canonical_bundle_011'),
  ('006', '006_vector_index.sql', 'canonical_bundle_006'),
  ('012', '012_restore_v1_archive_data.sql', 'canonical_bundle_012')
ON CONFLICT (version) DO NOTHING;
-- <<< END SECTION: 012_restore_v1_archive_data.sql <<<

COMMIT;

-- >>> BEGIN SECTION: VERIFICATION SUMMARY >>>
SELECT
  (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public') AS public_tables_count,
  (SELECT COUNT(*) FROM public._schema_migrations) AS migrations_recorded,
  (SELECT COUNT(*) FROM public.integrations) AS integrations_count,
  (SELECT COUNT(*) FROM public.worker_schedules WHERE enabled = true) AS active_worker_schedules,
  EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'outreach-attachments') AS outreach_bucket_ready,
  EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'match_document_chunks'
  ) AS match_document_chunks_ready,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'approval_queue' AND column_name = 'updated_at'
  ) AS approval_queue_updated_at_ready;
-- <<< END SECTION: VERIFICATION SUMMARY <<<
