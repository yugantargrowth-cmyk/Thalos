-- ============================================================================
-- Safe Rollback for Migration 010: Operational Schema Fixes
-- Note: Only drops columns/indexes/seed rows introduced by 010.
-- Run ONLY if rolling back 010_operational_schema_fixes.sql.
-- ============================================================================

DELETE FROM _schema_migrations WHERE version = '010';

DELETE FROM integration_health_tests WHERE integration_id IN ('supabase', 'openai');
DELETE FROM integrations WHERE integration_id IN ('supabase', 'openai');

DROP INDEX IF EXISTS tool_executions_idempotency_idx;
ALTER TABLE tool_executions DROP COLUMN IF EXISTS idempotency_key;

CREATE OR REPLACE FUNCTION expire_approvals()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  WITH expired AS (
    UPDATE approval_queue SET status = 'expired'
    WHERE status = 'pending' AND expires_at < now()
    RETURNING id
  )
  SELECT count(*) INTO v_count FROM expired;
  RETURN v_count;
END;
$$;

DROP TRIGGER IF EXISTS approval_queue_updated_at ON approval_queue;
DROP INDEX IF EXISTS approval_queue_workspace_idx;
ALTER TABLE approval_queue DROP CONSTRAINT IF EXISTS approval_risk_level_valid;
ALTER TABLE approval_queue
  DROP COLUMN IF EXISTS reason,
  DROP COLUMN IF EXISTS risk_level,
  DROP COLUMN IF EXISTS workspace_id,
  DROP COLUMN IF EXISTS updated_at;

DROP INDEX IF EXISTS documents_workspace_idx;
ALTER TABLE documents
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id;

DROP INDEX IF EXISTS invoices_workspace_idx;
ALTER TABLE invoices
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id;

DROP INDEX IF EXISTS proposals_workspace_idx;
ALTER TABLE proposals
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id;

DROP INDEX IF EXISTS clients_workspace_idx;
ALTER TABLE clients
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id;

DROP INDEX IF EXISTS tasks_workspace_idx;
DROP INDEX IF EXISTS tasks_client_idx;
ALTER TABLE tasks
  DROP COLUMN IF EXISTS client_id,
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id;

DROP INDEX IF EXISTS projects_workspace_idx;
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_progress_percent_range;
ALTER TABLE projects
  DROP COLUMN IF EXISTS progress_percent,
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id;

ALTER TABLE leads
  DROP COLUMN IF EXISTS estimated_value;
