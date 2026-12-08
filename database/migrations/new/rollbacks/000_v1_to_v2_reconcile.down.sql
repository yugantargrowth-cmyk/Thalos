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
      ALTER INDEX IF EXISTS public.v1_archive_leads_pkey RENAME TO leads_pkey;
      ALTER INDEX IF EXISTS public.v1_archive_leads_stage_idx RENAME TO leads_stage_idx;
      ALTER INDEX IF EXISTS public.v1_archive_leads_follow_up_idx RENAME TO leads_follow_up_idx;
      ALTER INDEX IF EXISTS public.v1_archive_leads_source_idx RENAME TO leads_source_idx;
      ALTER INDEX IF EXISTS public.v1_archive_leads_created_at_idx RENAME TO leads_created_at_idx;
      ALTER INDEX IF EXISTS public.v1_archive_leads_fts_idx RENAME TO leads_fts_idx;
    ELSE
      SELECT count(*) INTO v_cnt FROM public.leads;
      IF v_cnt = 0 THEN
        IF EXISTS (
          SELECT 1 FROM pg_constraint WHERE confrelid = 'public.leads'::regclass
        ) THEN
          RAISE EXCEPTION 'Cannot roll back leads: dependent v2 tables still reference public.leads. Roll back 009/004/003 first.';
        END IF;
        DROP TABLE public.leads;
        ALTER TABLE public.leads_v1_archive RENAME TO leads;
        ALTER INDEX IF EXISTS public.v1_archive_leads_pkey RENAME TO leads_pkey;
        ALTER INDEX IF EXISTS public.v1_archive_leads_stage_idx RENAME TO leads_stage_idx;
        ALTER INDEX IF EXISTS public.v1_archive_leads_follow_up_idx RENAME TO leads_follow_up_idx;
        ALTER INDEX IF EXISTS public.v1_archive_leads_source_idx RENAME TO leads_source_idx;
        ALTER INDEX IF EXISTS public.v1_archive_leads_created_at_idx RENAME TO leads_created_at_idx;
        ALTER INDEX IF EXISTS public.v1_archive_leads_fts_idx RENAME TO leads_fts_idx;
      END IF;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='clients_v1_archive') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='clients') THEN
      ALTER TABLE public.clients_v1_archive RENAME TO clients;
      ALTER INDEX IF EXISTS public.v1_archive_clients_pkey RENAME TO clients_pkey;
      ALTER INDEX IF EXISTS public.v1_archive_clients_status_idx RENAME TO clients_status_idx;
      ALTER INDEX IF EXISTS public.v1_archive_clients_fts_idx RENAME TO clients_fts_idx;
    ELSE
      SELECT count(*) INTO v_cnt FROM public.clients;
      IF v_cnt = 0 THEN
        IF EXISTS (
          SELECT 1 FROM pg_constraint WHERE confrelid = 'public.clients'::regclass
        ) THEN
          RAISE EXCEPTION 'Cannot roll back clients: dependent v2 tables still reference public.clients. Roll back 010/004/003 first.';
        END IF;
        DROP TABLE public.clients;
        ALTER TABLE public.clients_v1_archive RENAME TO clients;
        ALTER INDEX IF EXISTS public.v1_archive_clients_pkey RENAME TO clients_pkey;
        ALTER INDEX IF EXISTS public.v1_archive_clients_status_idx RENAME TO clients_status_idx;
        ALTER INDEX IF EXISTS public.v1_archive_clients_fts_idx RENAME TO clients_fts_idx;
      END IF;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='audit_log_v1_archive') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='audit_log') THEN
      ALTER TABLE public.audit_log_v1_archive RENAME TO audit_log;
      ALTER INDEX IF EXISTS public.v1_archive_audit_log_pkey RENAME TO audit_log_pkey;
      ALTER INDEX IF EXISTS public.v1_archive_audit_log_event_idx RENAME TO audit_log_event_idx;
      ALTER INDEX IF EXISTS public.v1_archive_audit_log_entity_idx RENAME TO audit_log_entity_idx;
      ALTER INDEX IF EXISTS public.v1_archive_audit_log_created_idx RENAME TO audit_log_created_idx;
    ELSE
      SELECT count(*) INTO v_cnt FROM public.audit_log;
      IF v_cnt = 0 THEN
        DROP TABLE public.audit_log;
        ALTER TABLE public.audit_log_v1_archive RENAME TO audit_log;
        ALTER INDEX IF EXISTS public.v1_archive_audit_log_pkey RENAME TO audit_log_pkey;
        ALTER INDEX IF EXISTS public.v1_archive_audit_log_event_idx RENAME TO audit_log_event_idx;
        ALTER INDEX IF EXISTS public.v1_archive_audit_log_entity_idx RENAME TO audit_log_entity_idx;
        ALTER INDEX IF EXISTS public.v1_archive_audit_log_created_idx RENAME TO audit_log_created_idx;
      END IF;
    END IF;
  END IF;
END $$;
