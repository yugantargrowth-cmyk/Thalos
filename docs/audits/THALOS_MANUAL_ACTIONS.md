# THALOS — Consolidated Human Actions Required

**Date:** 2026-12-08 (IST)

---

## 1. Production Credentials & Integrations (Critical for Live AI)
1. **Supply a Valid `GROQ_API_KEY` (and optional Gemini / Tavily / Resend / OpenAI keys):**
   - Log in at `https://thalos-eosin.vercel.app` using your founder PIN (verified against `OWNER_PIN_HASH` in Railway), open **Execution & Settings → Integrations**, and save + test a valid **Groq** key (plus **Gemini** for vector embeddings, **Tavily** for web search, **Resend** for outbound email).
   - Alternatively, update `GROQ_API_KEY` in Railway (`Thalos` and `thalos-worker` services).

## 2. Manual Database Migrations (Prepared, NOT Executed)
Review and execute in Supabase SQL Editor (`https://supabase.com/dashboard/project/bsrwfaltzhrqyjatojgc/sql/new`):
1. **Required (`B-10` & `build_invoice` approval alignment):**
   - [013_invoice_seq_and_tool_approval_alignment.sql](file:///D:/thalos-backend-v2/database/migrations/new/013_invoice_seq_and_tool_approval_alignment.sql)
   - Rollback available: [013_invoice_seq_and_tool_approval_alignment.down.sql](file:///D:/thalos-backend-v2/database/migrations/new/rollbacks/013_invoice_seq_and_tool_approval_alignment.down.sql)
2. **Optional (`B-12` dormant `MarketingService`):**
   - [014_marketing_posts_optional.sql](file:///D:/thalos-backend-v2/database/migrations/new/014_marketing_posts_optional.sql) (only needed if you mount `MarketingService`).

## 3. Frontend Security Approval (`F-05` — Awaiting Explicit Approval)
- **Issue:** `frontend/lib/api.ts` stores the JWT in `localStorage` and a non-`HttpOnly` `document.cookie`, exposing it to XSS if any script injection occurs.
- **Proposed Remediation:** Switch `/api/auth/login` and `/api/auth/refresh` to set an `HttpOnly; Secure; SameSite=None` cookie for cross-origin Vercel→Railway auth and remove `localStorage` token persistence in `frontend/lib/api.ts`.
- **Action:** Approve if you want us to implement this coordinated backend + frontend change in a follow-up step.

## 4. Deployment & Git Sync (When Ready)
1. Review `git status` and commit/push the remediation changes on `feature/revenue-operations-outreach` to trigger Railway & Vercel redeployments.
2. Enable Supabase PITR (or continue scheduled `supabase db dump` backups per [BACKUP_AND_RESTORE.md](file:///D:/thalos-backend-v2/docs/runbooks/BACKUP_AND_RESTORE.md)).
