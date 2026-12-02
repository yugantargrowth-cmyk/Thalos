-- ============================================================================
-- Preflight Read-Only Inspection Query (Zero Risk — Read-Only)
-- THALOS — Supabase Project bsrwfaltzhrqyjatojgc
-- Run this FIRST in Supabase SQL Editor and verify extensions, columns, & rows.
-- ============================================================================

-- 1. Installed extensions
SELECT extname, extversion
FROM pg_extension
WHERE extname IN ('uuid-ossp', 'pgcrypto', 'vector')
ORDER BY extname;

-- 2. Existing public tables
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

-- 3. Columns & types on overlapping v1 tables (leads, clients, audit_log)
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('leads', 'clients', 'audit_log')
ORDER BY table_name, ordinal_position;

-- 4. Existing policies and triggers in public schema
SELECT tablename, policyname
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

SELECT event_object_table, trigger_name
FROM information_schema.triggers
WHERE trigger_schema = 'public'
ORDER BY event_object_table, trigger_name;

-- 5. Approximate row counts across existing public tables
SELECT relname AS table_name, n_live_tup AS approx_rows
FROM pg_stat_user_tables
WHERE schemaname = 'public'
ORDER BY relname;
