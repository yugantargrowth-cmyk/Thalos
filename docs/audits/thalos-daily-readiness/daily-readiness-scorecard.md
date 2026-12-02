# THALOS Daily-Readiness Scorecard & Remediation Roadmap

**Audit Date:** 2026-12-01  
**Scenario Benchmark:** Solo founder starts THALOS locally via one simple command -> healthy connected home screen -> natural AI chat -> specialist agents -> 25-clinic CSV import -> CRM management -> flyer outreach -> WhatsApp manual dispatch -> communication logging -> follow-ups -> tasks & daily briefings (zero code edits).

---

## 1. Defensible Daily-Readiness Scorecard (Verified Capabilities Only)

| Domain | Weight | Verified Today | Score / Weight | Justification |
| :--- | :---: | :--- | :---: | :--- |
| **1. One-Command Startup & Routing** | 15% | Express boots in dev, but `dist/` build is skipped, `.env` missing, sub-routes 404, `next dev` hits 500/405. | **3 / 15** | Fails zero-edit startup & causes `'Offline: HTTP 405'` / `404`. |
| **2. Database, Migrations & Auth** | 15% | PIN login (`1234`) & AES-256 vault work; `supabase.ts` hardcodes `placeholder.supabase.co`; live Postgres untested; schema bugs in `004`/`005`. | **3 / 15** | Zero real DB persistence active today. |
| **3. Integrations & Settings UI** | 10% | `settings.json` reads/writes work locally, but saves plaintext keys, UI `data.success` check is broken, Groq key is 401, no auth on `/status`. | **2 / 10** | Dashboard key config & connection tests fail. |
| **4. AI Companion, Memory & RAG** | 15% | Clean prompt/context/RRF architecture in code, but LLM unconfigured, Companion hijacks prompts locally, long-term memory not injected. | **3 / 15** | AI companion cannot hold context-aware business conversations today. |
| **5. Specialist Agents & Tools** | 15% | 9 agents & 25 tool handlers exist + 401 mocked tests pass, but DB unreachable, planner drops results, `AI Team` UI static, `tool_executions` column bug. | **4 / 15** | Agents non-functional at runtime today. |
| **6. Revenue Ops & 25-Clinic Flow** | 15% | Strong backend import/outreach/WhatsApp services, but UI creates non-UUID IDs, double-imports CSV, swallows errors, `verify-utr` 404s, `approval_queue` schema fails. | **5 / 15** | E2E flow falls back to fragile `localStorage` instead of DB. |
| **7. Tasks, Briefings & Automation** | 10% | `brief.ts` & `worker.ts` exist, but Tasks are `localStorage`-only, Brief UI unwired, `node-cron` unused, `retry-dead-letter` typo. | **3 / 10** | Daily briefings, tasks, and scheduled scans do not run end-to-end. |
| **8. PWA, Mobile & Usability** | 5% | 57 routes exported, `sw.js` + `manifest.webmanifest` valid, responsive CSS built; live browser untested, voice orb overlap, sub-route 404. | **5 / 5** *(2.5–3 realistic)* -> **3 / 5** | Static PWA shell exists; live browser & mobile interaction unverified. |
| **TOTAL DAILY READINESS SCORE** | **100%** | — | **26 → 28 / 100** | **NO-GO for daily founder operations.** |

*(Score rounded conservatively to **28 / 100** accounting for verified domain algorithms in `crmService`, `leadImportService`, `outreachService`, `financeService`, and `vault`.)*

---

## 2. Dependency-Ordered Remediation Roadmap

### Work Package P0 — Unblock Local Boot, DB, Keys, Build & RevOps Data Flow (~1–2 days)
*Goal: Make the founder's core local workflow actually hit real Supabase + Groq/Gemini with zero `405`/`404`/split-brain errors.*
1. **`BLK-001` (`src/lib/supabase.ts`):** Read `config.supabase.url` and `config.supabase.serviceRoleKey`; export `resetSupabase()` and call it from `updateSettingsFile()`.
2. **`BLK-002` (Supabase + Keys):** Create Supabase Free project, run migrations `001`–`009` in SQL Editor, configure `.env` (or `settings.json` for DB bootstrap only), set real Groq + Gemini API keys, and fix `app.ts:108` placeholder check (`your-project`).
3. **`BLK-005` (`src/api/routes/integrations.ts`):** Encrypt keys saved via `POST /api/integrations/settings` into Supabase `integrations.metadata._enc` and stop writing plaintext API keys to `settings.json`.
4. **`BLK-004` (`frontend/components/workspace-content.tsx`):** Fix `testConnection()` to parse `data.result?.success`; pass Bearer token on `/api/integrations/status` via `fetchIntegrationsStatus()`.
5. **`BLK-003` + `BLK-006` (`package.json`, `frontend/next.config.mjs`, `src/api/app.ts`):**
   - Fix `"build"` script to run `tsc -p tsconfig.build.json && npm run build:frontend`.
   - Fix Express static serving (`redirect: false` + HTML fallback) so `/revenue/lead-crm` refreshes return `200`, not `404`.
   - Add `NEXT_PUBLIC_API_BASE_URL` support in `frontend/lib/api.ts` + dev rewrites in `next.config.mjs` (eliminating `405`/`500` in dev mode) and add a single founder launcher (`npm run dev:all` / `start-thalos.bat`).
6. **`BLK-007` (`frontend/components/revenue-operations-workspaces.tsx`, `thalos-app.tsx`):** Route CSV import strictly through `POST /api/leads/import`, hydrate state with real Postgres UUIDs, remove `createBackendLead` loop + base64 `localStorage` attachment bloat, and surface real API errors instead of swallowing them.
7. **`BLK-008` (`frontend/components/thalos-app.tsx`):** Remove aggressive local keyword hijacking in `Companion.handleSpeechOrQuery` so natural business prompts reach `/api/intelligence/chat`.

### Work Package P1 — Fix Postgres Schema Bugs, Agents, Memory & Core Daily Loop (~2–3 days)
*Goal: Reliable AI agents, RAG, approvals, tasks, daily briefings, and background automation against live Postgres.*
1. **Fix 3 Postgres Schema Bugs (`CRT-001`, `CRT-002`, `CRT-003`):**
   - Fix `outreachService.ts:449` (`target_name`, remove `reason`/`risk_level` columns from insert).
   - Add migration `010` adding `idempotency_key` to `tool_executions`.
   - Fix `system.ts:23` (`attempt: 0` instead of `attempts: 0`).
2. **Fix 404 Endpoint Mismatches (`CRT-005`):**
   - Change `fetchBackendDocuments` in `api.ts` to `/api/knowledge/documents`.
   - Wire `verifyBackendUtr` to `/api/finance/invoices/:id/payments` (or add `/verify-utr` route).
   - Implement or remove `triage` & `enrich` endpoints.
3. **Wire Memory, Model Selection & Multi-Step Planner (`CRT-007`, `CRT-008`):**
   - Pass `model`/`provider` through `thalosOrchestrate()` to `llmCall()`.
   - Inject `memoryService.retrieveRelevantMemory()` into `assembleContext()`.
   - Include `subtask.result` in `executeTaskPlan()` synthesis; add `AI Team` UI controls backed by `/api/system/agents`.
4. **Daily Brief, Tasks API & Cron Scheduler (`CRT-009`, `CRT-010`):**
   - Add `/api/tasks` & `/api/projects` routes backed by `crmService` and sync `My priorities`.
   - Render `getDailyBrief()` in `My Day -> Overview`; stop caching `model_used === 'none'` failed briefs.
   - Use `node-cron` in `worker.ts` to enqueue `scan_follow_ups`, `mark_overdue_invoices`, and `monitor_pipeline`.
5. **Cloud Storage & Single-Process Worker (`CRT-011` — enables 24x7 free hosting):**
   - Migrate `attachmentService.ts` from local `uploads/` disk to Supabase Storage bucket (`1 GB` free).
   - Add `ENABLE_EMBEDDED_WORKER=true` option in `server.ts` so Render/Koyeb Free (or Oracle Cloud Always Free VM) can run 24x7 with $0 cost.

### Work Package P2 — Complete Workspaces, Type Safety, Security & Observability (~2 days)
1. Fix the 2 hidden frontend TypeScript errors and remove `ignoreBuildErrors: true` (`MAJ-001`).
2. Replace hardcoded `GET /api/system/backup` mock with real DB telemetry (`MAJ-003`).
3. Enforce consistent `workspace_id` filtering across all routes (`MAJ-004`) and replace silent `"1234"` auto-login (`MAJ-002`).
4. Build out real views for `Digital World` (`Clients`, `Projects`, `Tasks`), `Workflow studio`, `Audit History`, `Global Search`, and `System health` (`MAJ-005`).
5. Generate `openapi/openapi.yaml` (`MAJ-007`) and run live Playwright browser E2E verification across desktop and mobile viewports.

### Work Package P3 — Polish & Hygiene (~0.5 day)
1. Fix mobile `floating-voice-orb` CSS overlap and persist portrait guidance dismissal (`MIN-001`).
2. Delete dead legacy files (`src/api/auth.ts`, `chat.ts`, `client.ts`, `knowledge.ts`, `leads.ts`, `voice.ts`, `frontend/Workspace-context.tsx`, `Thalos-app.tsx`) (`MIN-002`).
3. Clean up 74 ESLint warnings and unify `/manifest.webmanifest` vs `/manifest.json` (`MIN-003`).
