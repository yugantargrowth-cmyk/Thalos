# Test & Verification Results

**Audit Execution Date:** 2026-12-01 (19:43–19:57 IST)  
**Environment:** Windows, Node.js `v24.15.0`, Git branch `feature/revenue-operations-outreach` @ `3c3392e`

---

## 1. Static & Automated Test Suites Executed

| Check | Command | Exit Code | Observed Result | Scope & Honesty Caveat |
| :--- | :--- | :---: | :--- | :--- |
| **Backend Typecheck** | `npm run typecheck` (`tsc --noEmit`) | `0` | **PASS** (0 errors) | Covers `src/`, `tests/`, `scripts/`. |
| **Frontend Typecheck** | `node frontend/node_modules/typescript/bin/tsc -p frontend/tsconfig.json --noEmit` | `1` | **FAIL** (**2 errors**) | Hidden during `next build` by `ignoreBuildErrors: true` (`frontend/next.config.mjs:5`). Errors in `thalos-app.tsx:733` and `Workspace-context.tsx:390`. |
| **ESLint** | `npm run lint` (`eslint src tests`) | `0` | **PASS (74 warnings, 0 errors)** | Warnings are `@typescript-eslint/no-explicit-any` and `consistent-type-imports`. |
| **OpenAPI Validation** | `npm run openapi:validate` | `0` | **SKIPPED WITH WARNING** | Outputs `OpenAPI spec not found at openapi/openapi.yaml` (`TH-013`). |
| **Vitest Suite** | `npm test` (`vitest run`) | `0` | **51/51 files, 401/401 tests passed** (79.32s) | **CRITICAL CAVEAT:** `tests/setup.ts` sets dummy env vars and test suites mock `src/lib/supabase.ts` and external LLM/HTTP providers. **Does NOT test real PostgreSQL, real RLS, real Groq/Gemini, or live browser DOM.** |

---

## 2. Live Runtime & HTTP Diagnostic Probes Executed

### A. External Dependency Reachability (`settings.json`)
- **Supabase (`settings.json` URL `https://your-project.supabase.co`):** `fetch` failed -> **`ENOTFOUND`** (placeholder URL).
- **Groq (`https://api.groq.com/openai/v1/models` with `settings.json` key `gsk_...mple`):** HTTP **`401 Unauthorized`** (`Invalid API Key`).

### B. Next.js Dev Server Probe (`127.0.0.1:3098`, `next dev`)
- `GET /` -> `200 OK` (`text/html`, 43,883 bytes)
- `GET /api/integrations/status` -> **`500 Internal Server Error`**
- `POST /api/integrations/groq/test` -> **`500 Internal Server Error`**  
  Server log: `Error: Page "/[...segments]/page" is missing param "/[...segments]" in "generateStaticParams()", which is required with "output: export" config.`
- `POST /api/auth/login` -> **`500 Internal Server Error`**
- `POST /api/intelligence/chat` -> **`500 Internal Server Error`**
- `GET /health/ready` -> **`500 Internal Server Error`**
- *(Note: On static CDN/Vercel static hosting or Next.js App Router without `output: 'export'`, `POST` to a static/GET-only route returns `405 Method Not Allowed`, producing `Offline: HTTP 405` in `workspace-content.tsx:1213`.)*

### C. Express API Server Probe (`127.0.0.1:3095` & `:3094`, `tsx src/api/app.ts`)
- `GET /` -> `200 OK` (`text/html`)
- `GET /revenue/lead-crm` -> `301` -> **`404 {"error":"Route not found: GET /revenue/lead-crm/"}`**
- `GET /execution-and-settings/integrations` -> `301` -> **`404 {"error":"Route not found: GET /execution-and-settings/integrations/"}`**
- `GET /sw.js` -> `200 OK` (`application/javascript`)
- `GET /manifest.webmanifest` -> `200 OK` (`application/manifest+json`)
- `GET /health` -> `200 OK` (`{"status":"ok","service":"thalos-api",...}`)
- `GET /health/ready` -> **`503 Service Unavailable`** (`{"status":"not_ready","checks":{"vault":"ok","database":"failed: Database ping timeout (3000ms)"}}`)
- `POST /api/auth/login` (`{"pin":"1234"}`) -> `200 OK` + JWT (logged `error: audit_log insert failed: TypeError: fetch failed`)
- `GET /api/integrations/status` (unauthenticated, as called by `workspace-content.tsx:1168`) -> **`401 Unauthorized`**
- `GET /api/integrations/status` (with Bearer) -> `200 OK` (`supabase.connected: false`, `groq.configured: true, hint: "gsk_...mple"`)
- `POST /api/integrations/groq/test` -> `200 OK` (`{"result":{"success":false,"latencyMs":465,"error":"Groq API returned 401"}}`) (timed out in 4s probe run, succeeded in 465ms in full run)
- `GET /api/integrations/models` -> `200 OK` (14 models returned)
- `GET /api/knowledge` (called by `frontend/lib/api.ts:475`) -> **`404 {"error":"Route not found: GET /api/knowledge"}`**
- `POST /api/finance/invoices/:id/verify-utr` (called by `frontend/lib/api.ts:462`) -> **`404 Route not found`**
- `POST /api/leads/:id/triage` (called by `frontend/lib/api.ts:390`) -> **`404 Route not found`**
- `GET /api/leads/:id/enrich` (called by `frontend/lib/api.ts:396`) -> **`404 Route not found`**
- `GET /api/system/agents`, `GET /api/leads`, `GET /api/knowledge/documents`, `POST /api/intelligence/chat` -> **Timed out (>4000ms)** attempting to connect to `placeholder.supabase.co` (`chat` also logged Groq `401 Invalid API Key`).

---

## 3. Untested Items (Explicitly Disclosed)

1. Live PostgreSQL/Supabase migration execution (`001`–`009`) and RLS policy enforcement.
2. Live LLM tool calling (Groq / Gemini / OpenAI) and `text-embedding-004` vector indexing.
3. Live external integrations (Tavily, SearXNG, Resend, ElevenLabs TTS).
4. Live interactive browser E2E (Playwright/Chromium), mobile viewport touch/layout, and Web Speech API microphone testing.
