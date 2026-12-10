-- Rollback for 015_lead_contact_channels_and_schema_integrity.sql
-- Non-destructive: drops indexes and check constraint; restores NOT NULL only if no NULL phones exist.

BEGIN;

DROP INDEX IF EXISTS leads_website_lower_idx;
DROP INDEX IF EXISTS leads_email_lower_idx;
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_contact_channel_required;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM leads WHERE phone IS NULL) THEN
    ALTER TABLE leads ALTER COLUMN phone SET NOT NULL;
  END IF;
END $$;

DELETE FROM public._schema_migrations WHERE version = '015';

COMMIT;
