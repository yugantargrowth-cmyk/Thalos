# Railway AI Assistant — Master Setup Prompt

Copy and paste the prompt inside the block below directly into **Railway AI Assistant** (inside your Railway project connected to `yugantargrowth-cmyk/Thalos`, branch `feature/revenue-operations-outreach`).

---

```text
Configure and verify a 24x7 production Railway project for this repository (`yugantargrowth-cmyk/Thalos`, branch `feature/revenue-operations-outreach`, Node >= 20).

Architecture required: TWO separate services sharing the same repository & branch (do NOT combine them, and do NOT expose the worker publicly):

1) Service A: `thalos-api` (Public Web API)
- Root Directory: `/`
- Build Command: `npm install && npm run build:backend`
- Start Command: `npm run start`
- Networking: Generate a public HTTPS domain. App binds `0.0.0.0:$PORT` automatically.
- Healthcheck Path: `/health/ready` (must return HTTP 200 `{ "status": "ready" }`)
- Restart Policy: `ON_FAILURE` (max retries: 5)

2) Service B: `thalos-worker` (Dedicated 24x7 Queue + Cron Scheduler)
- Root Directory: `/`
- Build Command: `npm install && npm run build:backend`
- Start Command: `npm run start:worker`
- Networking: Internal/private only (no public domain needed).
- Healthcheck Path: `/ready` (listens on `0.0.0.0` using `PORT` or `WORKER_PORT`)
- Restart Policy: `ON_FAILURE`

Required Environment Variables on BOTH services (keep secrets masked/prompted — NEVER hardcode or commit secrets):
- `NODE_ENV=production`
- `EXPECTED_SUPABASE_PROJECT_REF=bsrwfaltzhrqyjatojgc`
- `SUPABASE_URL=https://bsrwfaltzhrqyjatojgc.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY=<ask me or leave empty placeholder>`
- `CREDENTIAL_MASTER_KEY=<64-char hex AES-256 key — ask me>`
- `JWT_SECRET=<random >=32-char secret — ask me>`
- `OWNER_PIN_HASH=<bcrypt hash of custom founder PIN, NOT 1234 — ask me>`
- `GROQ_API_KEY=<my Groq API key — ask me>`

Extra variables on `thalos-api` ONLY:
- `ENABLE_EMBEDDED_WORKER=false`  (CRITICAL: prevents duplicate cron execution alongside `thalos-worker`)
- `FRONTEND_URL=<my Vercel HTTPS URL, e.g. https://thalos.vercel.app>`
- `CORS_ORIGIN=<same Vercel HTTPS URL>`
- Optional provider fallback keys (can also be saved encrypted via THALOS Integrations UI once running): `GEMINI_API_KEY`, `OPENAI_API_KEY`, `TAVILY_API_KEY`, `RESEND_API_KEY`

Extra variables on `thalos-worker` ONLY:
- `WORKER_PORT=3001`
- `WORKER_POLL_INTERVAL_MS=5000`
- `WORKER_MAX_CONCURRENCY=3`
- `WORKER_LEASE_SECONDS=300`

After configuring both services:
1. Check build logs and startup logs for both services (`validateConfig()` will fail intentionally if any placeholder secret remains).
2. Confirm `thalos-api` `GET /health/ready` returns 200 and `thalos-worker` logs show cron jobs scheduled (`scan_follow_ups`, `mark_overdue_invoices`, `monitor_pipeline`, `expire_approvals`).
3. Give me the final `thalos-api` public HTTPS URL so I can set `NEXT_PUBLIC_API_BASE_URL` on Vercel (`Root Directory = frontend`) and finish connecting the frontend.
```
