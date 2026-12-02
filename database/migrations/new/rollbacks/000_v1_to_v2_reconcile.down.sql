-- ============================================================================
-- Rollback for Migration 000: Restore v1 Archive Tables (Only If Needed)
-- Safe: Only restores *_v1_archive tables if canonical tables are absent or empty.
-- ============================================================================

DO $$
DECLARE
  v_cnt BIGINT;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='leads_v1_archive') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='leads') THEN
      ALTER TABLE public.leads_v1_archive RENAME TO leads;
    ELSE
      SELECT count(*) INTO v_cnt FROM public.leads;
      IF v_cnt = 0 THEN
        DROP TABLE public.leads;
        ALTER TABLE public.leads_v1_archive RENAME TO leads;
      END IF;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='clients_v1_archive') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='clients') THEN
      ALTER TABLE public.clients_v1_archive RENAME TO clients;
    ELSE
      SELECT count(*) INTO v_cnt FROM public.clients;
      IF v_cnt = 0 THEN
        DROP TABLE public.clients;
        ALTER TABLE public.clients_v1_archive RENAME TO clients;
      END IF;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='audit_log_v1_archive') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='audit_log') THEN
      ALTER TABLE public.audit_log_v1_archive RENAME TO audit_log;
    ELSE
      SELECT count(*) INTO v_cnt FROM public.audit_log;
      IF v_cnt = 0 THEN
        DROP TABLE public.audit_log;
        ALTER TABLE public.audit_log_v1_archive RENAME TO audit_log;
      END IF;
    END IF;
  END IF;
END $$;
