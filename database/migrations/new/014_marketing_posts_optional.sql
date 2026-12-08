-- =============================================================================
-- Migration: 014_marketing_posts_optional.sql
-- Version: 014
-- Purpose: Provision marketing_posts table for dormant MarketingService
--          (src/business/marketingService.ts) if/when mounted.
-- Dependencies: 001_extensions_and_config.sql, 004_finance.sql
-- Execution: Manual review & execution ONLY (optional, safe & idempotent).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.marketing_posts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'linkedin', 'twitter', 'youtube', 'blog')),
  content TEXT NOT NULL,
  media_urls TEXT[] DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'published', 'rejected', 'failed')),
  approval_id UUID REFERENCES public.approval_queue(id) ON DELETE SET NULL,
  published_url TEXT,
  published_at TIMESTAMPTZ,
  scheduled_at TIMESTAMPTZ,
  created_by TEXT DEFAULT 'spark',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marketing_posts_status ON public.marketing_posts(status);
CREATE INDEX IF NOT EXISTS idx_marketing_posts_platform ON public.marketing_posts(platform);

ALTER TABLE public.marketing_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all_marketing_posts" ON public.marketing_posts;
CREATE POLICY "service_role_all_marketing_posts" ON public.marketing_posts
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL PRIVILEGES ON TABLE public.marketing_posts TO service_role;

DO $$
BEGIN
  IF to_regclass('public._schema_migrations') IS NOT NULL THEN
    INSERT INTO public._schema_migrations (version, file_name, checksum, applied_at)
    VALUES ('014', '014_marketing_posts_optional.sql', 'manual_014', now())
    ON CONFLICT (version) DO UPDATE
      SET file_name = EXCLUDED.file_name,
          applied_at = now();
  END IF;
END $$;

COMMIT;
