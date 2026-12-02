-- ============================================================================
-- Safe Rollback for Migration 011: Durable Storage & Worker Schedule
-- Note: Does NOT delete existing files in storage.objects or bucket if non-empty.
-- ============================================================================

DELETE FROM _schema_migrations WHERE version = '011';

DROP TABLE IF EXISTS worker_schedules;

DROP POLICY IF EXISTS "service_role_outreach_attachments" ON storage.objects;

ALTER TABLE outreach_attachments DROP CONSTRAINT IF EXISTS outreach_attachment_storage_provider_valid;
ALTER TABLE outreach_attachments
  DROP COLUMN IF EXISTS storage_provider,
  DROP COLUMN IF EXISTS storage_bucket;
