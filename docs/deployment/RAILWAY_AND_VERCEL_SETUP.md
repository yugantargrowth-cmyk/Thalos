# THALOS Cloud Deployment Guide: Vercel Frontend + Railway Backend & Worker + Supabase

This guide explains how to deploy THALOS safely across your existing stack without modifying code or incurring unintended charges.

---

## 1. Architecture Overview

```
Laptop / Mobile PWA (Browser)
        │
        ▼
  Vercel (Frontend Static Export: /frontend)
  NEXT_PUBLIC_API_BASE_URL = https://<your-railway-api-domain>
        │  (HTTPS + JWT Bearer + CORS)
        ▼
  Railway Service 1: thalos-api (Express API on injected $PORT, 0.0.0.0)
  Railway Service 2: thalos-worker (Queue + node-cron scheduler)
        │
        ▼
  Supabase Project: bsrwfaltzhrqyjatojgc
  (Postgres + pgvector + RLS + Storage bucket: outreach-attachments)
        │
        ▼
  LLM & Search Providers (Groq primary, optional Gemini / OpenAI / Tavily / Resend)
```

---

## 2. Step 1 — Apply Database Migrations in Supabase First

Before starting cloud services, manually run the migrations in your Supabase SQL Editor for project **`bsrwfaltzhrqyjatojgc`** following [database/migrations/new/README.md](file:///D:/thalos-backend-v2/database/migrations/new/README.md):
- If migrating from an existing v1 schema (`approvals`, `chat_messages`, `leads`, `clients`, `audit_log`), run `000_preflight_inspect.sql` and `000_v1_to_v2_reconcile.sql` first, then `001`–`005`, `007`–`009`.
- Then execute:
  1. `database/migrations/new/010_operational_schema_fixes.sql`
  2. `database/migrations/new/011_storage_and_worker_schedule.sql`
  3. `match_document_chunks(...)` RPC from `006_vector_index.sql` (lines 16–54)
  4. Optional `database/migrations/new/012_restore_v1_archive_data.sql` if v1 rows were archived.

> Migration `011` also provisions the private Supabase Storage bucket **`outreach-attachments`** so outreach flyers and PDFs are stored durably outside Railway containers.

---

## 3. Step 2 — Railway Services Configuration

Create one Railway project connected to this repository with **two services** (recommended separation of API traffic from background queue/cron workloads).

### Service A: `thalos-api` (Web API Service)
- **Root Directory:** `/` (repo root)
- **Build Command:** `npm install && npm run build:backend`
- **Start Command:** `npm run start`
- **Networking / Port:** Railway injects `PORT` automatically; THALOS binds `0.0.0.0:$PORT`.
- **Healthcheck Path:** `/health/ready`
- **Restart Policy:** `ON_FAILURE` (max retries: `5`)
- **Storage:** Stateless (never rely on local Railway disk for uploads; Supabase Storage `outreach-attachments` handles persistent files, and DB stores encrypted provider credentials when configured).

### Service B: `thalos-worker` (Dedicated Background Worker & Cron Scheduler)
- **Root Directory:** `/` (repo root)
- **Build Command:** `npm install && npm run build:backend`
- **Start Command:** `npm run start:worker`
- **Healthcheck Path (optional HTTP port):** `/ready` (listens on `WORKER_PORT` or Railway injected `PORT`, bound to `0.0.0.0`) — or set `WORKER_PORT=0` if running without an HTTP endpoint.
- **Scheduled Jobs Automatically Activated:**
  - `scan_follow_ups` (`*/15 * * * *`)
  - `mark_overdue_invoices` (`0 * * * *`)
  - `monitor_pipeline` (`0 */4 * * *`)
  - `expire_approvals` (`*/10 * * * *`)

> **Optional Single-Service Fallback:** If you initially want to run both API and worker inside `thalos-api`, set `ENABLE_EMBEDDED_WORKER=true` on `thalos-api` and pause `thalos-worker` so schedules never run twice simultaneously. For reliable daily use, separate `thalos-api` + `thalos-worker` is recommended.

---

## 4. Required Environment Variables (By Name Only)

### Set on **both** `thalos-api` and `thalos-worker` on Railway:
- `NODE_ENV` = `production`
- `EXPECTED_SUPABASE_PROJECT_REF` = `bsrwfaltzhrqyjatojgc`
- `SUPABASE_URL` *(e.g. `https://bsrwfaltzhrqyjatojgc.supabase.co`)*
- `SUPABASE_SERVICE_ROLE_KEY`
- `CREDENTIAL_MASTER_KEY` *(64-character hex AES-256 key generated via `openssl rand -hex 32`; **never** use dev default)*
- `JWT_SECRET` *(random >= 32-character secret)*
- `OWNER_PIN_HASH` *(bcrypt hash of your chosen founder login PIN, not PIN `1234`)*
- `GROQ_API_KEY` *(can also be entered later securely through the Integrations UI once API is up)*

### Set additionally on `thalos-api`:
- `FRONTEND_URL` *(your Vercel production domain, e.g. `https://thalos.vercel.app`)*
- `CORS_ORIGIN` or `ALLOWED_ORIGINS` *(comma-separated list if you also use a custom domain or Vercel preview URL)*
- `ENABLE_EMBEDDED_WORKER` = `false` *(keep `false` when running dedicated Service B `thalos-worker`)*
- Optional provider fallback env vars (or enter encrypted via Integrations UI):
  - `GEMINI_API_KEY`
  - `OPENAI_API_KEY`
  - `TAVILY_API_KEY`
  - `RESEND_API_KEY`
  - `SUPABASE_ANON_KEY`

### Set additionally on `thalos-worker`:
- `WORKER_PORT` = `3001` *(or rely on Railway's `PORT`, or `0` to disable worker HTTP health listener)*
- `WORKER_POLL_INTERVAL_MS` = `5000`
- `WORKER_MAX_CONCURRENCY` = `3`
- `WORKER_LEASE_SECONDS` = `300`

---

## 5. Step 3 — Vercel Frontend Configuration

Preserve your Vercel deployment of `/frontend` as the frontend/PWA host:

- **Framework Preset:** Next.js (**Root Directory:** `frontend`, static `output: 'export'`) — *Important: check Vercel Project Settings → General → Root Directory is set to `frontend` (local `.vercel/repo.json` may show `.`).*
- **Required Environment Variable on Vercel:**
  - `NEXT_PUBLIC_API_BASE_URL` = `https://<your-railway-api-public-domain>` *(no trailing slash)*
- **Routing Behavior:**
  - Browser & PWA API requests go directly to `NEXT_PUBLIC_API_BASE_URL/api/...`.
  - Ensure `FRONTEND_URL` (matching your exact `https://...` Vercel URL) is included in Railway `thalos-api` environment variables so CORS preflight requests (`OPTIONS`) with `Authorization` and `x-workspace-id` succeed.

---

## 6. Recommended Deployment Sequence

1. Apply migrations `010` and `011` in Supabase SQL Editor (`bsrwfaltzhrqyjatojgc`).
2. Generate production secrets (`CREDENTIAL_MASTER_KEY`, `JWT_SECRET`, `OWNER_PIN_HASH` via bcrypt) locally — never paste secrets into source files or chat.
3. Configure Railway `thalos-api` env vars and deploy `thalos-api`; verify `GET https://<railway-api>/health/ready` returns `200 { "status": "ready" }`.
4. Configure Railway `thalos-worker` env vars and deploy `thalos-worker`; verify worker startup logs show cron schedules initialized.
5. Set `NEXT_PUBLIC_API_BASE_URL` on Vercel and redeploy frontend; verify `FRONTEND_URL` matches on `thalos-api`.
6. Open your Vercel URL (or local UI), log in with your founder PIN, open **Execution & Settings → Integrations**, verify live **Supabase** and **Groq** statuses show **Connected**, and install the PWA on mobile if desired.
