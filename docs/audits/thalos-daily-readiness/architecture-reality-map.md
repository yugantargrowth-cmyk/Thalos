# THALOS Architecture Reality Map

**Branch:** `feature/revenue-operations-outreach` @ `3c3392e`  
**Purpose:** Map the *actual* codebase, entrypoints, runtime processes, and dead/divergent artifacts vs documented claims in `README.md` and prior audit reports.

---

## 1. Runtime Architecture (Intended vs Actual)

### Intended Single-Origin Architecture (Current Feature Branch)
```
Browser / PWA
   │  http://localhost:3000  (or deployed host)
   ▼
Express Server (src/api/server.ts -> src/api/app.ts)
   ├── Static Next.js Export: public/ (copied from frontend/out/ via npm run build:frontend)
   ├── Public Health: GET /health, /api/health, /health/ready, /ready
   ├── Auth: POST /api/auth/login, POST /api/auth/refresh, GET /api/auth/me
   ├── Protected REST API: /api/intelligence, /api/leads, /api/outreach, /api/follow-ups,
   │                       /api/clients, /api/finance, /api/knowledge, /api/integrations,
   │                       /api/approvals, /api/system
   ├── Local Disk Storage: uploads/outreach_attachments/<workspace>/<uuid>.<ext>
   └── Local Config File: settings.json (mutable runtime overrides + plaintext keys)
          │
          ▼
Supabase PostgreSQL + pgvector  ◄── Background Worker (src/worker/worker.ts, PORT 3001)
```

### Actual Runtime State Observed During Audit
1. **No server processes were running locally** (`Get-NetTCPConnection` showed only Ollama on `11434`; ports `3000`/`3001` were closed).
2. **Backend DB client (`src/lib/supabase.ts`) is disconnected from `config.ts`:**  
   `src/lib/supabase.ts:3-4` reads `process.env.SUPABASE_URL` directly (falling back to `https://placeholder.supabase.co`), ignoring `settings.json` (`src/lib/config.ts`).
3. **Production build (`dist/`) is broken & stale:**  
   `package.json:14` sets `"build": "echo 'build skipped' && mkdir -p dist"`. `dist/` timestamps are `2026-11-20 03:30`, missing all Mission 3–5 and Revenue Operations changes.
4. **Dual-branch deployment schizophrenia (Vercel Serverless vs Express Static):**  
   On `main`, commits `e2da6d7`..`8712ccb` built Next.js App Router API routes (`frontend/app/api/intelligence/chat/route.ts` and root `api/intelligence/chat.ts`) for Vercel. On `feature/revenue-operations-outreach`, `vercel.json` and `api/` were removed and `frontend/next.config.mjs` was set back to `output: 'export'`, **yet** `.vercel/` and `.env.local` (`VERCEL_OIDC_TOKEN`) exist in the repo root (modified `2026-12-01 19:24`), and `package.json` still exposes `dev:frontend` (`next dev`) on the same default port `3000` as Express!

---

## 2. File & Directory Reality Inventory

| Path | Role | Status | Finding |
| :--- | :--- | :--- | :--- |
| `src/api/server.ts` | Canonical Express API bootstrap | **Active** | Works in `dev` (`tsx`), but `npm start` runs stale `dist/api/server.js`. |
| `src/api/app.ts` | Express middleware + router mounting | **Active (Partial)** | `express.static('public', { extensions: ['html'] })` 301-redirects Next.js export subdirs to `/` -> `404` on refresh. |
| `src/worker/worker.ts` | Durable job poller + health HTTP (`3001`) | **Active (Partial)** | Polls `jobs` every 5s; `isDirectRun` triggers if `!process.argv[1]` (e.g., `tsx -e`). No cron producer for recurring jobs. |
| `src/lib/config.ts` | Loads `.env` + `settings.json` + validation | **Active (Flawed)** | Stores plaintext API keys into `settings.json` via `updateSettingsFile()`. |
| `src/lib/supabase.ts` | Supabase client singleton | **BROKEN (`P0`)** | Ignores `config.supabase`; always uses `process.env.SUPABASE_URL || 'https://placeholder.supabase.co'`. |
| `src/api/auth.ts`, `chat.ts`, `client.ts`, `knowledge.ts`, `leads.ts`, `voice.ts` | Legacy Vercel v1 serverless handlers | **Dead Code** | Leftover files returning `405` on unsupported methods; never mounted in `app.ts`. |
| `frontend/components/thalos-app.tsx` | Main Next.js SPA shell + Companion + Auth | **Active (Flawed)** | TypeScript error on line 733; Companion intercepts keywords locally; tasks/projects/ops are `localStorage`-only. |
| `frontend/components/workspace-content.tsx` | All non-RevOps workspaces | **Active (Flawed)** | `Integrations` `data.success` bug; unauthenticated `fetch('/api/integrations/status')`; `AI Team` ignores backend agents; `Digital World` tabs collapse to projects list. |
| `frontend/components/revenue-operations-workspaces.tsx` | Lead CRM, Details, Pipeline, Outreach, Comms | **Active (Flawed)** | Client generates non-UUID IDs (`lead-import-...`), double-imports CSVs, and swallows API errors into `localStorage`. |
| `frontend/Workspace-context.tsx` | Legacy mobile UI prototype | **Dead Code** | Unused; has TS error (`JSX` namespace); references nonexistent `thalos-eosin.vercel.app`. |
| `Thalos-app.tsx` (repo root) | Stray root TSX file | **Dead Code** | Leftover 15KB file in root directory. |
| `frontend/out/` & `public/` | Next.js static export (`57` HTML routes) | **Synced (Flawed)** | Exported with `ignoreBuildErrors: true`; lacks `trailingSlash: true`, causing Express directory 404s. |
| `uploads/` | Local attachment storage | **Local-only** | Ephemeral on container platforms; incompatible with serverless or multi-instance hosting. |
| `settings.json` | Local runtime config | **Unconfigured/Insecure** | Contains `https://your-project.supabase.co`, invalid Groq key (`401`), and `pin: "1234"`. |
| `openapi/openapi.yaml` | OpenAPI specification | **Missing (`P2`)** | `npm run openapi:validate` warns `OpenAPI spec not found` (`TH-013`). |
| `dist/` | Compiled JS output | **Stale (`P0`)** | Dated `2026-11-20`; `npm run build` skips compilation. |

---

## 3. Architectural Contradictions Identified

1. **Split-Brain Persistence (`localStorage` vs Supabase):** Almost every RevOps mutation in `frontend/` wraps backend API calls in `try { ... } catch {}` and mutates `localStorage` unconditionally (`thalos_operating_system_state_v3`). The UI never tells the founder that backend persistence failed, leading to silent data divergence.
2. **Static Export + Catch-All Route vs Dynamic API Calls:** `frontend/next.config.mjs` sets `output: 'export'` while `frontend/lib/api.ts` assumes a same-origin `/api/*` server. Any standalone frontend execution (`next dev`, Vercel static, `serve public/`) breaks `/api/*`.
3. **Ephemeral Filesystem Assumptions vs Cloud Hosting:** Both `settings.json` (runtime key persistence) and `uploads/outreach_attachments/` (flyer images/PDFs) require writable, persistent local disk — incompatible with Vercel and ephemeral containers (Render/Fly/Railway without mounted volumes).
