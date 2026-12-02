-- ============================================================
-- Rollback for Migration 009: Revenue Operations & Outreach Engine
-- ============================================================

DROP TABLE IF EXISTS outreach_messages CASCADE;
DROP TABLE IF EXISTS outreach_campaigns CASCADE;
DROP TABLE IF EXISTS outreach_attachments CASCADE;
DROP TABLE IF EXISTS message_templates CASCADE;
DROP TABLE IF EXISTS lead_imports CASCADE;

ALTER TABLE follow_ups
  DROP CONSTRAINT IF EXISTS follow_up_priority_valid,
  DROP COLUMN IF EXISTS priority,
  DROP COLUMN IF EXISTS reason,
  DROP COLUMN IF EXISTS previous_communication_id,
  DROP COLUMN IF EXISTS next_action,
  DROP COLUMN IF EXISTS task_id,
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id;

ALTER TABLE leads
  DROP CONSTRAINT IF EXISTS lead_priority_valid,
  DROP CONSTRAINT IF EXISTS lead_tier_valid,
  DROP COLUMN IF EXISTS whatsapp_number,
  DROP COLUMN IF EXISTS priority,
  DROP COLUMN IF EXISTS owner_id,
  DROP COLUMN IF EXISTS workspace_id,
  DROP COLUMN IF EXISTS tier,
  DROP COLUMN IF EXISTS triage_reasons,
  DROP COLUMN IF EXISTS last_outreach_status,
  DROP COLUMN IF EXISTS last_response_status;

ALTER TABLE leads DROP CONSTRAINT IF EXISTS lead_stage_valid;
ALTER TABLE leads ADD CONSTRAINT lead_stage_valid CHECK (stage IN (
  'new', 'researching', 'outreach_drafted', 'contacted', 'follow_up',
  'qualified', 'proposal_sent', 'negotiating', 'won', 'lost', 'unqualified'
));
