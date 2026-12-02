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
