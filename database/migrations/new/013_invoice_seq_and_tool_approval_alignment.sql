-- =============================================================================
-- Migration: 013_invoice_seq_and_tool_approval_alignment.sql
-- Version: 013
-- Purpose:
--   1. Fix next_invoice_number() race condition by using a Postgres sequence
--      synced to existing invoice count (B-10).
--   2. Align build_invoice tool requires_approval=true with TOOL_CONTRACTS.
-- Dependencies: 002_agents_and_workflows.sql, 004_finance.sql, 010_operational_schema_fixes.sql
-- Execution: Manual review & execution ONLY (do NOT run automatically).
-- =============================================================================

BEGIN;

-- Preflight: verify required tables exist
DO $$
BEGIN
  IF to_regclass('public.invoices') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.invoices does not exist';
  END IF;
  IF to_regclass('public.tools') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.tools does not exist';
  END IF;
END $$;

-- 1. Sequence-backed concurrency-safe invoice numbering
CREATE SEQUENCE IF NOT EXISTS public.invoice_number_seq START WITH 1 INCREMENT BY 1;

DO $$
DECLARE
  current_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO current_count FROM public.invoices;
  IF current_count > 0 THEN
    PERFORM setval('public.invoice_number_seq', current_count, true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.next_invoice_number()
RETURNS TEXT AS $$
DECLARE
  yr TEXT := to_char(CURRENT_DATE, 'YYYY');
  seq_val BIGINT;
BEGIN
  seq_val := nextval('public.invoice_number_seq');
  RETURN 'YG-' || yr || '-' || lpad(seq_val::TEXT, 3, '0');
END;
$$ LANGUAGE plpgsql;

-- 2. Align build_invoice approval gate with TOOL_CONTRACTS
UPDATE public.tools
SET requires_approval = TRUE
WHERE tool_id = 'build_invoice';

-- 3. Record migration in _schema_migrations if present
DO $$
BEGIN
  IF to_regclass('public._schema_migrations') IS NOT NULL THEN
    INSERT INTO public._schema_migrations (version, file_name, checksum, applied_at)
    VALUES ('013', '013_invoice_seq_and_tool_approval_alignment.sql', 'manual_013', now())
    ON CONFLICT (version) DO UPDATE
      SET file_name = EXCLUDED.file_name,
          applied_at = now();
  END IF;
END $$;

COMMIT;
