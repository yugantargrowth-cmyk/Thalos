-- =============================================================================
-- Migration: 015_lead_contact_channels_and_schema_integrity.sql
-- Version: 015
-- Purpose:
--   1. Allow email-only or website-only leads by making leads.phone nullable,
--      while enforcing at least one usable contact channel (phone, email, or website).
--   2. Add lookup indexes on lower(email) and lower(website) for fast deduplication.
-- Dependencies: 003_business_layer.sql, 010_operational_schema_fixes.sql
-- =============================================================================

BEGIN;

-- 1. Allow nullable phone for valid email-only / website-only leads
ALTER TABLE leads
  ALTER COLUMN phone DROP NOT NULL;

-- 2. Enforce at least one usable contact channel at the database layer
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'leads_contact_channel_required'
  ) THEN
    ALTER TABLE leads
      ADD CONSTRAINT leads_contact_channel_required
      CHECK (
        NULLIF(BTRIM(phone), '') IS NOT NULL
        OR NULLIF(BTRIM(email), '') IS NOT NULL
        OR NULLIF(BTRIM(website), '') IS NOT NULL
      );
  END IF;
END $$;

-- 3. Indexes for email & website deduplication/search
CREATE INDEX IF NOT EXISTS leads_email_lower_idx
  ON leads (lower(email))
  WHERE email IS NOT NULL AND BTRIM(email) <> '';

CREATE INDEX IF NOT EXISTS leads_website_lower_idx
  ON leads (lower(website))
  WHERE website IS NOT NULL AND BTRIM(website) <> '';

-- 4. Record migration in _schema_migrations if present
DO $$
BEGIN
  IF to_regclass('public._schema_migrations') IS NOT NULL THEN
    INSERT INTO public._schema_migrations (version, file_name, checksum, applied_at)
    VALUES ('015', '015_lead_contact_channels_and_schema_integrity.sql', 'manual_015', now())
    ON CONFLICT (version) DO UPDATE
      SET file_name = EXCLUDED.file_name,
          applied_at = now();
  END IF;
END $$;

COMMIT;
