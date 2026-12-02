-- ============================================================================
-- Migration 012: Non-Destructive v1 Archive Data Migration (Post-011)
-- THALOS — Yugantar Growth Agentic AI Business OS
-- Execution Order: Run AFTER 001 through 011 if 000_v1_to_v2_reconcile.sql
-- created leads_v1_archive, clients_v1_archive, or audit_log_v1_archive.
-- Safe & Idempotent: Copies archived v1 rows into canonical v2 tables while
-- preserving archive tables untouched for audit/rollback safety.
-- ============================================================================

DO $$
DECLARE
  v_has_status BOOLEAN;
  v_has_company BOOLEAN;
  v_has_contact_name BOOLEAN;
  v_has_email BOOLEAN;
  v_has_phone BOOLEAN;
  v_has_notes BOOLEAN;
  v_has_name BOOLEAN;
  v_sql TEXT;
BEGIN
  -- 1. Migrate leads_v1_archive -> leads
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'leads_v1_archive'
  ) THEN
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='status') INTO v_has_status;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='company') INTO v_has_company;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='contact_name') INTO v_has_contact_name;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='email') INTO v_has_email;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='phone') INTO v_has_phone;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='notes') INTO v_has_notes;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads_v1_archive' AND column_name='name') INTO v_has_name;

    v_sql := format(
      'INSERT INTO public.leads (name, contact_name, phone, email, stage, notes, source)
       SELECT
         COALESCE(NULLIF(TRIM(%s), ''''), ''Migrated v1 Lead''),
         %s,
         COALESCE(NULLIF(TRIM(%s), ''''), ''+910000'' || LPAD((ROW_NUMBER() OVER ())::TEXT, 6, ''0'')),
         %s,
         CASE WHEN LOWER(COALESCE(%s, ''new'')) IN (
           ''new'',''researching'',''outreach_drafted'',''contacted'',''interested'',
           ''follow_up'',''qualified'',''demo_scheduled'',''proposal_sent'',
           ''negotiating'',''won'',''lost'',''unqualified''
         ) THEN LOWER(%s) ELSE ''new'' END,
         %s,
         ''v1_migration''
       FROM public.leads_v1_archive
       ON CONFLICT (phone) DO NOTHING',
      CASE WHEN v_has_company THEN 'company::TEXT' WHEN v_has_name THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_contact_name THEN 'contact_name::TEXT' WHEN v_has_name AND v_has_company THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_phone THEN 'phone::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_email THEN 'email::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''new''::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''new''::TEXT' END,
      CASE WHEN v_has_notes THEN 'notes::TEXT' ELSE 'NULL::TEXT' END
    );
    EXECUTE v_sql;
  END IF;

  -- 2. Migrate clients_v1_archive -> clients
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'clients_v1_archive'
  ) THEN
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='name') INTO v_has_name;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='company') INTO v_has_company;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='contact_name') INTO v_has_contact_name;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='phone') INTO v_has_phone;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='email') INTO v_has_email;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='status') INTO v_has_status;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='clients_v1_archive' AND column_name='notes') INTO v_has_notes;

    v_sql := format(
      'INSERT INTO public.clients (business_name, contact_name, phone, email, start_date, status, notes)
       SELECT
         COALESCE(NULLIF(TRIM(%s), ''''), ''Migrated v1 Client''),
         COALESCE(NULLIF(TRIM(%s), ''''), ''Primary Contact''),
         COALESCE(NULLIF(TRIM(%s), ''''), ''+919000'' || LPAD((ROW_NUMBER() OVER ())::TEXT, 6, ''0'')),
         %s,
         CURRENT_DATE,
         CASE WHEN LOWER(COALESCE(%s, ''active'')) IN (''active'',''paused'',''churned'',''onboarding'')
           THEN LOWER(%s) ELSE ''active'' END,
         %s
       FROM public.clients_v1_archive
       ON CONFLICT (phone) DO NOTHING',
      CASE WHEN v_has_company THEN 'company::TEXT' WHEN v_has_name THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_contact_name THEN 'contact_name::TEXT' WHEN v_has_name THEN 'name::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_phone THEN 'phone::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_email THEN 'email::TEXT' ELSE 'NULL::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''active''::TEXT' END,
      CASE WHEN v_has_status THEN 'status::TEXT' ELSE '''active''::TEXT' END,
      CASE WHEN v_has_notes THEN 'notes::TEXT' ELSE 'NULL::TEXT' END
    );
    EXECUTE v_sql;
  END IF;
END $$;

INSERT INTO _schema_migrations (version, file_name, checksum)
VALUES ('012', '012_restore_v1_archive_data.sql', 'manual_sql_editor_012')
ON CONFLICT (version) DO NOTHING;
