-- =============================================================================
-- Migration: 016_bi_targets_and_revenue_types.sql
-- Version: 016
-- Purpose:
--   1. Distinguish recurring retainer clients from one-time project clients.
--   2. Capture lost_reason on leads for accurate win/loss sales intelligence.
-- Dependencies: 003_business_layer.sql, 010_operational_schema_fixes.sql
-- =============================================================================

BEGIN;

ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS billing_type TEXT NOT NULL DEFAULT 'retainer';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clients_billing_type_valid'
  ) THEN
    ALTER TABLE clients
      ADD CONSTRAINT clients_billing_type_valid
      CHECK (billing_type IN ('retainer', 'one_time'));
  END IF;
END $$;

ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS lost_reason TEXT;

DO $$
BEGIN
  IF to_regclass('public._schema_migrations') IS NOT NULL THEN
    INSERT INTO public._schema_migrations (version, file_name, checksum, applied_at)
    VALUES ('016', '016_bi_targets_and_revenue_types.sql', 'manual_016', now())
    ON CONFLICT (version) DO UPDATE
      SET file_name = EXCLUDED.file_name,
          applied_at = now();
  END IF;
END $$;

COMMIT;
