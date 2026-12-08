-- =============================================================================
-- Rollback: 014_marketing_posts_optional.down.sql
-- Safe only if marketing_posts has 0 rows (preserves data otherwise).
-- =============================================================================

BEGIN;

DO $$
DECLARE
  row_cnt BIGINT := 0;
BEGIN
  IF to_regclass('public.marketing_posts') IS NOT NULL THEN
    SELECT COUNT(*) INTO row_cnt FROM public.marketing_posts;
    IF row_cnt > 0 THEN
      RAISE EXCEPTION 'Refusing to drop public.marketing_posts: % existing row(s) present', row_cnt;
    END IF;
    DROP TABLE public.marketing_posts;
  END IF;
END $$;

DELETE FROM public._schema_migrations WHERE version = '014';

COMMIT;
