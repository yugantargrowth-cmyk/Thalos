# THALOS — Production State & Configuration Requirements

**Date:** 2026-12-08 (IST)  
**Target Branch:** `feature/revenue-operations-outreach` (`e639744`)

---

## 1. Production Architecture & Endpoints

- **Frontend / PWA (Vercel):** `https://thalos-eosin.vercel.app` (static export from `frontend/`, `Next.js 16.4.6`, `pnpm@12.3.4`, `NEXT_PUBLIC_API_BASE_URL` pointing to Railway API)
- **Backend API (Railway):** `https://thalos-production-2ef5c893.up.railway.app` (`node dist/api/server.js`, healthcheck `/health/ready`)
- **Background Worker (Railway):** Internal service `thalos-worker` (`node dist/worker/worker.js`, healthcheck `/ready` on `WORKER_PORT=3001`, `ENABLE_EMBEDDED_WORKER=false` on API service)
- **Database & Storage (Supabase):** Project ref `bsrwfaltzhrqyjatojgc` (`ap-southeast-2`, Postgres `17.12.0.000`)

---

## 2. Production Configuration Requirements (Names Only — No Secrets Printed)

Enforced by `validateConfig()` in `src/lib/config.ts` when `NODE_ENV=production`:
- **Database:** `SUPABASE_URL` (non-placeholder), `SUPABASE_SERVICE_ROLE_KEY` (non-placeholder), `SUPABASE_ANON_KEY`, `EXPECTED_SUPABASE_PROJECT_REF` (`bsrwfaltzhrqyjatojgc`)
- **Authentication:** `JWT_SECRET` (minimum 32 chars, non-default), `OWNER_PIN_HASH` (bcrypt hash, non-default; **NOT** legacy `THALOS_PIN`)
- **Encryption:** `CREDENTIAL_MASTER_KEY` (64-char hex / 32-byte key, non-default)
- **Networking / CORS:** `FRONTEND_URL`, `ALLOWED_ORIGINS`
- **Worker / Runtime:** `NODE_ENV=production`, `PORT`, `WORKER_PORT`, `WORKER_POLL_INTERVAL_MS`, `WORKER_MAX_CONCURRENCY`, `ENABLE_EMBEDDED_WORKER=false` (on API), `SUPABASE_PITR_ENABLED`
- **Provider Credentials (Encrypted Vault / Integrations UI or Env):** `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `CLOUDFLARE_API_KEY`, `TAVILY_API_KEY`, `RESEND_API_KEY`, `SEARXNG_BASE_URL`, `SEARXNG_SECRET`

---

## 3. Known Production Status (Per `docs/production/THALOS_LAUNCH_REPORT.md`)

- Core API, Worker, Frontend PWA, Supabase v2 schema (42 tables), JWT PIN auth, CORS, and business CRUD were verified live on `2026-12-07`.
- **Documented Limitations:**
  - `GROQ_API_KEY` in production returned `HTTP 401 Invalid credentials`; optional AI/search/email providers (`GEMINI_API_KEY`, `TAVILY_API_KEY`, `RESEND_API_KEY`, `OPENAI_API_KEY`) unconfigured.
  - Supabase PITR is disabled (`pitr_enabled: false`).
  - `openapi/openapi.yaml` is missing (`TH-013`).
