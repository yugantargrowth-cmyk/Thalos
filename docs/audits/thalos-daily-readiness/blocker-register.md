# THALOS Daily-Readiness Blocker Register

**Classification Legend:**
- `P0 BLOCKER`: Prevents daily operation, causes total feature failure, silent data loss, or critical security violation.
- `P1 CRITICAL`: Major feature broken, schema mismatch on Postgres, or core workflow dead end.
- `P2 MAJOR`: Incomplete/mocked workspace, degraded UX, or missing observability/spec.
- `P3 MINOR`: Polish, dead files, or minor UX friction.

---

## P0 — Blockers (Must Fix Before Any Daily Use)

| ID | Area | Finding & Exact Location | Smallest Safe Remediation |
| :--- | :--- | :--- | :--- |
| **BLK-001** | Database | **`src/lib/supabase.ts:1-22`** ignores `config.supabase` (`settings.json` / UI settings) and reads `process.env.SUPABASE_URL \|\| 'https://placeholder.supabase.co'` at import time; singleton never resets. | Import `config` from `./config.js`, instantiate with `config.supabase.url` & `config.supabase.serviceRoleKey`, and export `resetSupabase()` called by `updateSettingsFile()`. |
| **BLK-002** | Infra / Config | **Missing live Supabase & LLM credentials:** `.env` missing; `settings.json` has `https://your-project.supabase.co` (`ENOTFOUND`), invalid Groq key (`401`), empty Gemini/Tavily/Resend; `/health/ready` returns `503`. | Create a free Supabase project, apply migrations `001`–`009`, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, custom `OWNER_PIN_HASH`, `JWT_SECRET`, `CREDENTIAL_MASTER_KEY`, and valid Groq + Gemini keys. Also skip `your-project` in `app.ts:108`. |
| **BLK-003** | Startup / Routing | **`'Offline: HTTP 405'` & split-host routing failure:** `frontend/lib/api.ts` uses relative `/api/*` with no `NEXT_PUBLIC_API_URL`; `frontend/next.config.mjs` has `output: 'export'` with no `rewrites()`; no `api/` routes exist on this branch. Vercel static / `next dev` hits `405` or `500`. | Serve frontend from Express (`npm run dev` / `start`) as canonical single origin, add `NEXT_PUBLIC_API_BASE_URL` support in `api.ts`, and add dev `rewrites` (or unified launcher script) for `next dev`. |
| **BLK-004** | Integrations UI | **`workspace-content.tsx:1206` vs `integrations.ts:386`:** Backend returns `{ result: { success, latencyMs, error } }`; UI checks `data.success` (`undefined`), always showing `"Failed: Check key"`. | Update `testConnection()` to read `data.result?.success ?? data.success` and display `data.result?.detail \|\| data.result?.error`. |
| **BLK-005** | Security | **Plaintext API key storage (`integrations.ts:95-153,237-244`):** `POST /api/integrations/settings` writes Groq/Gemini keys in plaintext to `settings.json` and never encrypts them to Supabase `integrations`. | Encrypt via `encryptCredential()` and upsert into Supabase `integrations` table; stop writing raw API keys into `settings.json`. |
| **BLK-006** | Build / Prod | **`package.json:14`** sets `"build": "echo 'build skipped' && mkdir -p dist"`, leaving `dist/` stale (`2026-11-20`). `npm start` / `start:worker` run obsolete code. | Set `"build": "tsc -p tsconfig.build.json && npm run build:frontend"` and verify `dist/api/server.js` + `dist/worker/worker.js` compile cleanly. |
| **BLK-007** | RevOps E2E | **Non-UUID IDs & double CSV import (`revenue-operations-workspaces.tsx:385-437`, `thalos-app.tsx:1638-1658`):** CSV import creates client `lead-import-...` IDs, fires 25 `POST /api/leads` calls discarding returned UUIDs, *and* calls `POST /api/leads/import`. Subsequent outreach/follow-up APIs fail `isUUID()` / Postgres UUID cast and swallow errors. | Route CSV import exclusively through `POST /api/leads/import` (preview + execute), store the returned DB UUIDs in state, and surface API errors instead of swallowing them. |
| **BLK-008** | AI Companion | **Local keyword hijacking (`thalos-app.tsx:550-642`):** `Companion.handleSpeechOrQuery` intercepts `"crm"`, `"pipeline"`, `"outreach"`, `"tasks"`, `"proposals"`, `"invoices"`, `"models"`, `"groq"`, `"gemini"`, etc., never calling `/api/intelligence/chat`. | Restrict fast client-side navigation to explicit navigation prefixes (`"open "`, `"go to "`, `"show screen "`), and forward all natural queries to `/api/intelligence/chat`. |

---

## P1 — Critical (Breaks Core Daily Workflows or Postgres Execution)

| ID | Area | Finding & Exact Location | Smallest Safe Remediation |
| :--- | :--- | :--- | :--- |
| **CRT-001** | DB Schema | **`outreachService.ts:449-457` vs `004_finance.sql:189`:** `createApprovalRecordForMessage` omits `target_name` (`NOT NULL`) and inserts nonexistent `reason` and `risk_level` columns. | Include `target_name: String(lead.name \|\| 'Lead')`, move `reason`/`risk_level` inside `payload`, and align `thalos-app.tsx:1219` approval field mapping. |
| **CRT-002** | DB Schema | **`toolDispatcher.ts:248-255` vs `005_knowledge_integrations_audit.sql:191`:** Inserts `idempotency_key` into `tool_executions`, which has no `idempotency_key` column. | Add `010_tool_executions_idempotency.sql` (`ALTER TABLE tool_executions ADD COLUMN IF NOT EXISTS idempotency_key TEXT`). |
| **CRT-003** | DB Schema | **`system.ts:23` vs `002_agents_and_workflows.sql:299`:** `POST /api/system/queue/retry-dead-letter` updates `attempts: 0` instead of `attempt: 0`. | Change `attempts: 0` to `attempt: 0`. |
| **CRT-004** | Routing | **Express sub-route 404 (`app.ts:76`):** `GET /revenue/lead-crm` returns `301` -> `404` because `public/revenue/lead-crm/` directory collides with `lead-crm.html`. | Set `express.static(publicDir, { extensions: ['html'], redirect: false })` (or `trailingSlash: true` in `next.config.mjs`) + HTML fallback for non-`/api` GET routes. |
| **CRT-005** | API Mismatch | **4 missing / mismatched endpoints (`frontend/lib/api.ts` vs `src/api/routes/`):** `GET /api/knowledge` (`404`, backend is `/api/knowledge/documents`); `POST /api/finance/invoices/:id/verify-utr` (`404`); `POST /api/leads/:id/triage` (`404`); `GET /api/leads/:id/enrich` (`404`). | Align `fetchBackendDocuments` to `/api/knowledge/documents`, wire UTR verification to `/api/finance/invoices/:id/payments` (or add `/verify-utr`), and implement/remove triage & enrich endpoints. |
| **CRT-006** | Auth / UI | **Unauthenticated status fetch (`workspace-content.tsx:1168`)** calls `/api/integrations/status` without Bearer token (`401`), and missing UI inputs for OpenAI/Tavily/Resend/Supabase/ElevenLabs. | Use `fetchIntegrationsStatus()` from `api.ts` and render all supported provider fields. |
| **CRT-007** | AI & Memory | **Memory disconnected & model override dropped (`orchestrator.ts:648,740`, `intelligence.ts:97`):** `thalosOrchestrate` ignores `model`/`provider` and never calls `memoryService.retrieveRelevantMemory()`. | Pass `model`/`provider` into `thalosOrchestrate()` -> `llmCall()`, and fetch `memoryService.retrieveRelevantMemory(message)` into `assembleContext()`. |
| **CRT-008** | Agents | **Multi-step planner drops specialist outputs (`orchestrator.ts:704-713`)** and `AI Team` UI ignores `/api/system/agents` (`workspace-content.tsx:1443`). | Include `subtask.result` / synthesized summary in `executeTaskPlan`, and wire `AI Team` tabs to `fetchBackendAgents()`, `PATCH /api/system/agents/:id`, and `delegate`. |
| **CRT-009** | Daily Brief & Tasks | **Daily Brief never rendered (`api.ts:147`), Tasks & Projects are `localStorage`-only (`thalos-app.tsx:1621-1637`),** and `brief.ts` caches failed briefs in `daily_briefs`. | Add `/api/tasks` & `/api/projects` routes backed by `crmService`, render `getDailyBrief()` in `My Day -> Overview`, and avoid persisting `model_used === 'none'` briefs. |
| **CRT-010** | Automation | **Recurring worker jobs never scheduled:** `scan_follow_ups`, `mark_overdue_invoices`, `monitor_pipeline` exist in `worker.ts` with no `node-cron` or timer producer. | Add `node-cron` (or `worker.ts` interval) to enqueue daily/hourly `scan_follow_ups`, `mark_overdue_invoices`, and `monitor_pipeline` jobs idempotently. |
| **CRT-011** | Storage / Hosting | **Attachments stored on local `uploads/` disk + base64 in `localStorage` (`attachmentService.ts:30`, `revenue-operations-workspaces.tsx:1985`):** Fails on ephemeral containers and exceeds 5MB `localStorage` quota. | Store `previewUrl` using `/api/outreach/attachments/:id/file` (not base64 in `localStorage`) and add Supabase Storage backend for cloud deployments. |

---

## P2 — Major

| ID | Area | Finding & Exact Location | Smallest Safe Remediation |
| :--- | :--- | :--- | :--- |
| **MAJ-001** | Frontend TS | `frontend` `tsc --noEmit` fails with 2 errors hidden by `ignoreBuildErrors: true` (`thalos-app.tsx:733`, `Workspace-context.tsx:390`). | Fix `ChatMessage.actions` type, remove `ignoreBuildErrors: true`, and delete dead `Workspace-context.tsx` + root `Thalos-app.tsx`. |
| **MAJ-002** | Auth UX | `thalos-app.tsx:1045` blindly tries PIN `"1234"` on every unauthenticated load, burning `authLimiter` attempts when a custom PIN is active. | Add `GET /api/auth/status` returning `{ default_pin_active: boolean }` or prompt PIN modal directly on `401`. |
| **MAJ-003** | Mock Endpoint | `GET /api/system/backup` (`system.ts:309-321`) returns hardcoded mock `"healthy"` status. | Query Supabase health/latest `audit_log` timestamp and report honest backup status (`unverified_external`). |
| **MAJ-004** | Security / Isolation | `leads.ts:108` (`GET /api/leads` without filters), `clients.ts`, `finance.ts`, `knowledge.ts`, `approvals.ts`, `intelligence.ts` lack `workspace_id` filtering; `ALLOWED_ORIGINS` omits `localhost:3001`. | Apply consistent `workspace_id` scoping (or document single-workspace mode) and include `http://localhost:3001` in dev CORS. |
| **MAJ-005** | Workspaces | `Digital World` (7/9 tabs), `AI Team` (11 tabs), `Execution & Settings` (`Workflow studio`, `History`, `Security`) collapse to static/duplicate views; `Global Search` only matches 7 keywords; `System health` hardcodes Vault `ACTIVE`. | Wire real views (`fetchBackendAudit()`, workflow runner, client/project details) and surface live `/health/ready` checks. |
| **MAJ-006** | Knowledge | `knowledge.ts:151` expects `top_k` while `api.ts:495` sends `limit`; `ragSearch` FTS fails gracefully but vector search requires Gemini `text-embedding-004` + `006_vector_index.sql`. | Accept `top_k ?? limit` in `knowledge.ts` and align `api.ts`. |
| **MAJ-007** | OpenAPI / CI | `openapi/openapi.yaml` missing (`TH-013`); `npm run build` in CI passes trivially because build is skipped. | Fix `npm run build` first; generate `openapi/openapi.yaml` in P2. |

---

## P3 — Minor

| ID | Area | Finding & Exact Location | Smallest Safe Remediation |
| :--- | :--- | :--- | :--- |
| **MIN-001** | Mobile UX | `floating-voice-orb` (`thalos-app.tsx:1881`) inline `right: 280` overlaps `.companion-tab` on `<720px` viewports; portrait modal (`pwa-runtime.tsx:113`) doesn't persist dismissal. | Move positioning to CSS media queries and persist dismissal in `sessionStorage`. |
| **MIN-002** | Dead Code | Legacy `src/api/auth.ts`, `chat.ts`, `client.ts`, `knowledge.ts`, `leads.ts`, `voice.ts`, `frontend/Workspace-context.tsx`, `Thalos-app.tsx`, and unused imports in `thalos-app.tsx` / `workspace-content.tsx`. | Archive or delete unused v1 handlers after verifying test imports. |
| **MIN-003** | Lint / Manifest | 74 ESLint warnings in `src/`; `layout.tsx:35` links `/manifest.json` while `manifest.ts` emits `/manifest.webmanifest`. | Clean up lint warnings and unify manifest link. |
