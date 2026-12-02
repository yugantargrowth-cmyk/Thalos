# Integrations, Automation, Background Worker & 24x7 Free Hosting Plan

**Scope:** `src/api/routes/integrations.ts`, `src/integrations/connectionTester.ts`, `src/worker/worker.ts`, `src/worker/queueMetrics.ts`, `src/execution/workflowRuntime.ts`, and deployment options.

---

## 1. Dashboard-Based API Key Configuration Audit

1. **Where Keys Are Configured in UI:** `Execution & Settings -> Integrations` (`workspace-content.tsx:1143-1394`) only renders inputs for:
   - NPCI UPI VPA & Payee Name (`localStorage` only — **not persisted to backend**)
   - Web Speech / ElevenLabs Voice (`localStorage` only — **not persisted to backend**; ElevenLabs key input is not even rendered in the current `IntegrationsWorkspace` JSX!)
   - **Groq API Key** & **Gemini API Key** -> `Save API Keys to Encrypted Vault` calls `POST /api/integrations/settings`.
   - **Missing UI Inputs:** Despite state variables existing in `workspace-content.tsx:1144-1153`, there are **NO inputs rendered** for Supabase URL/Key, OpenAI, Tavily, Resend, Cloudflare, or SearXNG.
2. **Security & Persistence Bugs on Save (`P0`):**
   - `POST /api/integrations/settings` (`integrations.ts:95-153`) writes `groqApiKey` and `geminiApiKey` in **plaintext** to `settings.json` (`updateSettingsFile`), **contradicting the button label ("Save API Keys to Encrypted Vault")** and never encrypting or storing them in Supabase `integrations`.
   - `POST /api/integrations/:id/credential` (`integrations.ts:220-285`) *does* encrypt with AES-256-GCM into Supabase `integrations.metadata._enc`, **but** also writes plaintext `apiKey` to `settings.json` AND is never called by the frontend!
3. **Connection Test Bugs (`P0`):**
   - Frontend `testConnection()` calls `POST /api/integrations/:provider/test`.
   - Hits HTTP `405` (Vercel/static) or `500` (`next dev`) when not served by Express.
   - Against Express, backend returns `{ result: { success, latencyMs, error } }` (`integrations.ts:386`), while frontend reads `data.success` (`undefined`) -> always displays `"Failed: Check key"`.

---

## 2. Background Worker, Queues & Automation Engine Audit

- **Durable Queue (`src/worker/worker.ts` & `002_agents_and_workflows.sql`):**
  - Uses Postgres `FOR UPDATE SKIP LOCKED` (`claim_next_job`), lease expiry reclamation (`reclaim_expired_leases`), exponential backoff, dead-letter handling (`move_to_dead_letter`), and HTTP health/metrics on `PORT 3001`.
  - **Dead-Letter Retry Bug (`P1`):** `POST /api/system/queue/retry-dead-letter` (`system.ts:23`) updates `attempts: 0` instead of `attempt: 0` -> fails on Postgres.
- **Missing Cron / Recurring Scheduler (`P1`):**
  - `node-cron` is listed in `package.json:52` but **never imported anywhere in `src/`**.
  - `worker.ts` implements handlers for `scan_follow_ups`, `mark_overdue_invoices`, and `monitor_pipeline`, **but nothing in the codebase ever enqueues these jobs!** Only `runMaintenanceTasks()` runs hourly (`expire_approvals` + `move_to_dead_letter`). Overdue follow-ups and overdue invoices are therefore never automatically marked in the background unless manually triggered.
- **Workflow Engine (`workflowRuntime.ts`):**
  - 7 workflows seeded in `002`; supports DAG dependency resolution, cycle detection, conditional steps, human approval pause/resume, and crash recovery (`resumeInterruptedRun`).
  - **Untested live** against real Postgres and **no UI** in `Execution & Settings -> Workflow studio` (`SettingsPage` only renders 3 static security cards!).

---

## 3. Making THALOS Work 24x7 for Free (Railway vs Alternatives)

| Platform / Option | True 24x7 Free? | Architectural Fit with Current THALOS | Verdict & Required Changes |
| :--- | :--- | :--- | :--- |
| **Vercel Alone** | Free Hobby (serverless) | **Incompatible.** No persistent worker daemon, no `uploads/` disk, no writable `settings.json`, `vercel.json` & `api/` deleted on this branch. | **Do not use alone.** Static frontend only if split from backend. |
| **Railway** | **No** ($5 trial / $1/mo free credit; Hobby is $5/mo) | Good container support for Express + Worker, **but** needs persistent volume for `uploads/` (or Supabase Storage) and costs ~$5/mo after trial. | **Good paid ($5/mo) option; NOT sustainably 24x7 free.** |
| **Oracle Cloud Always Free VM + Supabase Free** | **Yes ($0/mo forever)** (requires credit/debit card for identity check) | **Best fit.** Full Linux VM with PM2/systemd runs Express (`3000`), Worker (`3001`), persistent disk, and optional SearXNG 24x7 with zero sleep. | **Recommended #1 for true 24x7 free.** |
| **Render Free Web Service (or Koyeb Free) + Supabase Free + External Keepalive** | **Yes ($0/mo, no card)** (750 free hrs/mo; sleeps after 15m idle without ping) | Currently **incompatible** because THALOS needs 2 processes (Web + Worker) and local `uploads/` + `settings.json` disk is wiped on every restart/spin-down. | **Viable after 3 small fixes:** (1) embed worker loop in `server.ts` via `ENABLE_EMBEDDED_WORKER=true`, (2) move `uploads/` to **Supabase Storage**, (3) store encrypted keys in Supabase DB only + ping `/health` every 10 min via free `cron-job.org`. |
| **Hybrid: Vercel (Frontend) + Render/Koyeb (Backend) + Supabase** | **Yes ($0/mo)** | Currently **broken** because `frontend/lib/api.ts` has no `NEXT_PUBLIC_API_URL`, CORS blocks split origins, and `<img src="/api/outreach/attachments/:id/file">` relies on same-origin cookie auth. | **Only use after** adding `NEXT_PUBLIC_API_URL`, CORS origin config, and signed/token URLs for attachments. |

> **Note on Supabase Free Tier:** Supabase Free projects pause after **7 days of zero database activity**. Running an active worker poll or external keepalive query prevents pausing, keeping Supabase free 24x7.
