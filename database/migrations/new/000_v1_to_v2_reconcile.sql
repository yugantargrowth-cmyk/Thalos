-- ============================================================================
-- Migration 000: Zero-Data-Loss v1 -> v2 Schema Preflight & Reconciliation
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Execution Order: Run BEFORE 001 through 011 ONLY if v1 tables exist.
-- Safe & Non-Destructive: Never DROPs or TRUNCATEs data. Renames incompatible
-- v1 tables (leads, clients, audit_log) to *_v1_archive so 003 & 005 create
-- canonical v2 tables cleanly without column/index/trigger collisions.
-- After 001-011 complete, run 012_restore_v1_archive_data.sql to migrate any
-- archived rows into the v2 tables.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

DO $$
BEGIN
  -- 1. Reconcile v1 'leads' if it exists WITHOUT canonical v2 column 'stage'
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'leads'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'leads' AND column_name = 'stage'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'leads_v1_archive'
    ) THEN
      ALTER TABLE public.leads RENAME TO leads_v1_archive;
      ALTER INDEX IF EXISTS public.leads_stage_idx RENAME TO v1_archive_leads_stage_idx;
      ALTER INDEX IF EXISTS public.leads_follow_up_idx RENAME TO v1_archive_leads_follow_up_idx;
      ALTER INDEX IF EXISTS public.leads_source_idx RENAME TO v1_archive_leads_source_idx;
      ALTER INDEX IF EXISTS public.leads_created_at_idx RENAME TO v1_archive_leads_created_at_idx;
      ALTER INDEX IF EXISTS public.leads_fts_idx RENAME TO v1_archive_leads_fts_idx;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public' AND tbl.relname = 'leads_v1_archive' AND idx.relname = 'leads_pkey'
  ) THEN
    ALTER INDEX IF EXISTS public.leads_pkey RENAME TO v1_archive_leads_pkey;
  END IF;

  -- 2. Reconcile v1 'clients' if it exists WITHOUT canonical v2 column 'business_name'
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'clients'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'business_name'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'clients_v1_archive'
    ) THEN
      ALTER TABLE public.clients RENAME TO clients_v1_archive;
      ALTER INDEX IF EXISTS public.clients_status_idx RENAME TO v1_archive_clients_status_idx;
      ALTER INDEX IF EXISTS public.clients_fts_idx RENAME TO v1_archive_clients_fts_idx;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public' AND tbl.relname = 'clients_v1_archive' AND idx.relname = 'clients_pkey'
  ) THEN
    ALTER INDEX IF EXISTS public.clients_pkey RENAME TO v1_archive_clients_pkey;
  END IF;

  -- 3. Reconcile v1 'audit_log' if it exists WITHOUT canonical v2 column 'event_type'
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'audit_log'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'audit_log' AND column_name = 'event_type'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'audit_log_v1_archive'
    ) THEN
      ALTER TABLE public.audit_log RENAME TO audit_log_v1_archive;
      ALTER INDEX IF EXISTS public.audit_log_event_idx RENAME TO v1_archive_audit_log_event_idx;
      ALTER INDEX IF EXISTS public.audit_log_entity_idx RENAME TO v1_archive_audit_log_entity_idx;
      ALTER INDEX IF EXISTS public.audit_log_created_idx RENAME TO v1_archive_audit_log_created_idx;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public' AND tbl.relname = 'audit_log_v1_archive' AND idx.relname = 'audit_log_pkey'
  ) THEN
    ALTER INDEX IF EXISTS public.audit_log_pkey RENAME TO v1_archive_audit_log_pkey;
  END IF;
END $$;
