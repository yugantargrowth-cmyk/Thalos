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
