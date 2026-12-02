# THALOS Daily-Readiness Audit — Executive Summary

**Audit Date:** 2026-12-01 (IST)  
**Repository:** `D:\thalos-backend-v2`  
**Git Branch:** `feature/revenue-operations-outreach` @ `3c3392e` (uncommitted modification: `.gitignore`; untracked local artifacts: `.env.local`, `.vercel/`, `settings.json`, `uploads/`)  
**Overall Verdict:** **NOT READY FOR DAILY USE (NO-GO)**  
**Verified Daily-Readiness Score:** **28 / 100** (see [`daily-readiness-scorecard.md`](daily-readiness-scorecard.md))

---

## 1. Executive Verdict

THALOS is **not yet ready for the founder's daily operations**. Although the repository contains extensive domain logic and **401/401 mocked Vitest tests pass**, live runtime inspection and end-to-end verification prove that the application currently fails on core startup, database connectivity, AI orchestration, agent execution, frontend-backend contract alignment, and production build integrity.

Specifically, **none of the founder's daily operating scenario** (one-command start -> healthy home screen -> natural AI chat -> specialist agents -> 25-clinic CSV import in CRM -> flyer outreach -> WhatsApp manual dispatch -> follow-up & briefing) works end-to-end against real persistence today without code fixes and environment configuration.

---

## 2. Why THALOS Is Not Yet Ready for Daily Use (Top P0 Blockers)

1. **`P0` — `src/lib/supabase.ts` Ignores `settings.json` and Connects to `placeholder.supabase.co`:**  
   `src/lib/supabase.ts:3-15` reads `process.env.SUPABASE_URL` directly (falling back to `https://placeholder.supabase.co`) instead of `config.supabase` (`src/lib/config.ts`). Because `.env` does not exist on disk and credentials live in `settings.json` (or dashboard settings), **every single backend DB operation** fails or hangs against `placeholder.supabase.co`.
2. **`P0` — Real Infrastructure & Provider Credentials Are Missing / Invalid:**  
   - `.env` is missing; `.env.local` only holds `VERCEL_OIDC_TOKEN`.
   - `settings.json` contains placeholder `https://your-project.supabase.co` (`ENOTFOUND`) and an invalid Groq key (`gsk_...mple` -> HTTP `401 Invalid API Key`).
   - Gemini, OpenAI, Cloudflare, Tavily, Resend, and SearXNG keys are all empty `""`.
   - `GET /health/ready` returns **`503 Service Unavailable`** (`Database ping timeout (3000ms)`).
3. **`P0` — `'Offline: HTTP 405'` & Frontend/Backend Routing Split-Brain:**  
   `frontend/lib/api.ts` sends relative `/api/*` requests with no `NEXT_PUBLIC_API_URL` and no `next.config.mjs` rewrites. `frontend/next.config.mjs` uses `output: 'export'`, and this branch removed `vercel.json` and `api/` serverless routes. Serving the frontend via Vercel static hosting (`.vercel/`), a static server, or Next.js without Express causes `POST /api/*` to hit GET/HEAD-only static/page routes (**HTTP 405 Method Not Allowed** -> UI renders `Offline: HTTP 405` in `workspace-content.tsx:1213`), while `next dev` with `output: 'export'` throws **HTTP 500**. Even when Express *does* serve `public/`, `POST /api/integrations/:id/test` returns `{ result: { success } }` while the UI checks `data.success` (`undefined` -> always shows `"Failed: Check key"`), and refreshing any workspace sub-route on Express (e.g. `/revenue/lead-crm`) returns **404 JSON** due to directory-vs-`.html` collision in `express.static`.
4. **`P0` — `npm run build` Is a No-Op (`echo 'build skipped'`) Leaving Stale `dist/`:**  
   `package.json:14` defines `"build": "echo 'build skipped' && mkdir -p dist"`. `dist/` is frozen at `2026-11-20` (missing Revenue Operations, Outreach, and all fixes from the last 11 days). `npm start` and `npm run start:worker` execute outdated compiled code.
5. **`P0` — RevOps Split-Brain Between Client Non-UUID IDs and Postgres UUIDs:**  
   `LeadCrmWorkspace` (`frontend/components/revenue-operations-workspaces.tsx:384-437`) generates client-side IDs (`lead-import-${Date.now()}-${idx}`), triggers 25 individual `POST /api/leads` calls without capturing the returned UUIDs, *and* simultaneously calls `POST /api/leads/import` (double import). Subsequent outreach composition, WhatsApp tracking, and follow-up APIs fail Postgres `UUID` validation (`param('id').isUUID()`) and silently fall back to `localStorage`.
6. **`P0` — Agents Are Non-Functional Today (Runtime + Structural Gaps):**  
   - **Runtime:** No valid Supabase (`agents`/`tools` tables unreachable) and no valid LLM key (`401` on Groq).
   - **Structural:** `Companion.handleSpeechOrQuery` (`thalos-app.tsx:557-642`) intercepts keywords (`crm`, `pipeline`, `outreach`, `tasks`, `proposals`, `invoices`, `approvals`, `models`, `groq`, `gemini`, `settings`) locally in the browser and never sends them to THALOS AI; `orchestrator.ts` never injects `memoryService.retrieveRelevantMemory()` into `assembleContext()`; `AI Team` UI uses static hardcoded arrays and ignores `/api/system/agents`.

---

## 3. Clear Classification Summary

| Category | What Exists Today |
| :--- | :--- |
| **Verified Working Today** | Express `GET /health` (`200`), `POST /api/auth/login` with PIN `1234` (`200` + JWT), AES-256-GCM vault round-trip (`validateVaultConfig`), static Next.js export (`57` routes in `public/`), backend TypeScript (`tsc --noEmit`), ESLint (`0` errors, `74` warnings), `401/401` mocked Vitest unit/API/security tests. |
| **Partially Implemented** | Revenue Operations & Outreach UI/backend (solid domain logic in `leadImportService.ts`, `outreachService.ts`, `attachmentService.ts`, `crmService.ts`, but broken UUID sync and `localStorage` fallback masks backend errors); `orchestrator.ts` & `agentService.ts` (well-structured contracts, but missing automatic long-term memory retrieval and UI controls); PWA & Service Worker (`sw.js` + `manifest.webmanifest`, but Express sub-route refresh 404s). |
| **Unconfigured** | Live Supabase project URL + service role key + applied SQL migrations (`001`–`009`); Groq / Gemini / OpenAI / Cloudflare LLM keys; Tavily / SearXNG search; Resend email; NPCI UPI VPA (client-only); ElevenLabs TTS key. |
| **Broken** | `src/lib/supabase.ts` ignoring `settings.json`; `npm run build` (`build skipped`); `GET /api/knowledge` (`404`); `POST /api/finance/invoices/:id/verify-utr` (`404`); `POST /api/leads/:id/triage` & `GET /api/leads/:id/enrich` (`404`); `POST /api/system/queue/retry-dead-letter` (`attempts` vs `attempt` column typo); `POST /api/integrations/:id/test` UI response parsing (`data.success` vs `data.result.success`); Express sub-route refresh (`404`); `frontend` `tsc --noEmit` (`2` errors hidden by `ignoreBuildErrors: true`); local `POST /api/integrations/settings` storing API keys in **plaintext** in `settings.json`. |
| **Mocked / Client-Only** | `GET /api/system/backup` (hardcoded `"healthy"` mock); `My priorities` tasks, `Digital World` projects/tasks, `Active operations` cards (pure `localStorage` state, no backend CRUD); UPI settings & Voice settings (`localStorage` only); all `401` Vitest tests (mock `src/lib/supabase.ts`); `n8n_trigger` (explicit disabled stub). |
| **Untested** | Live PostgreSQL/Supabase migration execution (`001`–`009`) and runtime RLS enforcement; live LLM tool-calling (`Groq` / `Gemini`) and embedding generation; live Resend/Tavily/SearXNG external calls; live browser/Playwright rendering, mobile touch & voice UX. |

---

## 4. Direct Answers to Key Audit Questions

### A. Are the Agents Working?
**No.** Today, agents do not work because:
1. `agents` and `tools` definitions live in Supabase PostgreSQL, and `src/lib/supabase.ts` points to `placeholder.supabase.co`.
2. Groq fails with `401 Invalid API Key` and no fallback LLM is configured.
3. Even after configuring DB + LLM keys, `Companion` hijacks business questions containing keywords like `"pipeline"`, `"outreach"`, or `"tasks"` locally; `orchestrator.ts` fails to pass retrieved long-term memories into context; `executeTaskPlan` drops specialist outputs from its summary; and the `AI Team` UI has no working delegation, instruction editor, model switcher, or workflow trigger connected to the backend.

### B. How to Make THALOS Work 24x7 Free (Railway vs Alternatives)?
- **Why Vercel alone fails:** This branch uses Express (`src/api/server.ts`) + a persistent polling worker (`src/worker/worker.ts`) + local filesystem uploads (`uploads/`) + mutable `settings.json`. Vercel serverless functions cannot run a 24x7 polling daemon or keep local disk files.
- **Why Railway's free tier is constrained:** Railway's free trial ($5) expires/caps, and its free Hobby allowance ($1/month) is insufficient for running 2 always-on Node services (API + Worker) 24x7 without upgrading to the $5/month Hobby plan.
- **Best 24x7 Free Paths (Zero Subscription Cost):**
  1. **Oracle Cloud Always Free VM (Best True 24x7 Free, requires card verification):** 1 Always-Free ARM/AMD compute instance + persistent block storage running Express + Worker + optional SearXNG under PM2/systemd, connected to **Supabase Free** (500 MB DB + 1 GB Storage). Cost: **$0/month**, zero cold starts, zero sleep.
  2. **Render Free Web Service (or Koyeb Free) + Supabase Free + Consolidated Single-Process Mode (Zero credit card required):** Consolidate `worker.ts` inside `server.ts` behind an `ENABLE_EMBEDDED_WORKER=true` flag, move `uploads/outreach_attachments/` to **Supabase Storage** (free 1 GB), and remove runtime reliance on mutable `settings.json` writes (store encrypted keys in Supabase `integrations` table). Use a free external monitor (e.g., cron-job.org every 10 min hitting `/health`) to prevent Render's 15-min idle sleep (750 free hours/month covers 1 service 24x7).
  3. **Founder Laptop Mode (Immediate Daily Use):** Provide one unified launcher (`npm run dev:all` or `start-thalos.bat`) that runs Express (serving `public/` + `/api/*`) and Worker together against cloud **Supabase Free** so data persists even when the laptop shuts down.

---

## 5. Minimum Work Needed Before Daily Operations

1. Fix `src/lib/supabase.ts` to read `config.supabase` and support `resetSupabase()`.
2. Fix `package.json` `"build"` to run `tsc -p tsconfig.build.json` + build frontend into `public/`.
3. Fix Express static serving in `src/api/app.ts` (`redirect: false` / HTML fallback) so workspace URLs never 404.
4. Fix `POST /api/integrations/:id/test` response handling in `workspace-content.tsx:1206`, wire `Authorization` header on `status`, and encrypt keys saved via `/api/integrations/settings` into Supabase instead of plaintext `settings.json`.
5. Fix RevOps CSV import double-submission & non-UUID client IDs so backend UUIDs flow cleanly into Outreach Studio, WhatsApp tracking, and Follow-ups.
6. Remove local keyword hijacking in `Companion.handleSpeechOrQuery` (`thalos-app.tsx`) and wire `memoryService` into `orchestrator.ts`.
7. Provision a real **Supabase Free** project (apply migrations `001`–`009`) + valid **Groq** and **Gemini** free-tier API keys, and run an actual E2E smoke test with 25 clinic leads.

---

## 6. Audit Artifact Index

| Report | Focus Area |
| :--- | :--- |
| [`architecture-reality-map.md`](architecture-reality-map.md) | Actual vs claimed architecture, dead/duplicate files, runtime topology |
| [`local-startup-and-connectivity.md`](local-startup-and-connectivity.md) | Root cause of `'Offline: HTTP 405'`, startup scripts, port & build traps |
| [`frontend-backend-integration.md`](frontend-backend-integration.md) | Every frontend call vs Express route, 404/401/405/schema mismatches |
| [`database-and-security.md`](database-and-security.md) | Migrations `001`–`009`, `supabase.ts` bug, RLS, vault, SSRF, plaintext leak |
| [`ai-intelligence-and-memory.md`](ai-intelligence-and-memory.md) | LLM routing, Groq/Gemini/Embeddings, Companion hijacking, memory & RAG |
| [`agents-and-tools.md`](agents-and-tools.md) | All 9 agents, 25 tools, approval gates, workflows, why agents fail today |
| [`integrations-and-automation.md`](integrations-and-automation.md) | Dashboard API keys, worker queue, missing cron, 24x7 free hosting plan |
| [`revenue-operations-e2e.md`](revenue-operations-e2e.md) | 25-clinic CSV -> CRM -> Flyer -> Approval -> WhatsApp -> Follow-up audit |
| [`UX-and-daily-usability.md`](UX-and-daily-usability.md) | Navigation, every workspace & button, mobile/desktop UX, PWA, voice |
| [`test-and-verification-results.md`](test-and-verification-results.md) | Live commands, HTTP probes, Vitest/TSC/ESLint evidence & mock caveats |
| [`blocker-register.md`](blocker-register.md) | Master register of all P0/P1/P2/P3 findings with smallest safe fixes |
| [`daily-readiness-scorecard.md`](daily-readiness-scorecard.md) | Weighted capability scorecard (28/100) & dependency-ordered roadmap |
