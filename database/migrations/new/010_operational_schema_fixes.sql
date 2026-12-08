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
