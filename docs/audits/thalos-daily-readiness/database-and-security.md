# Database, Migrations, Workspace Isolation & Security Audit

**Scope:** `src/lib/supabase.ts`, `src/lib/vault.ts`, `src/lib/audit.ts`, `src/lib/safeFetch.ts`, `src/api/middleware/*`, `database/migrations/001`–`009`.

---

## 1. Critical Database Connectivity Bug (`P0 BLOCKER`)

**File:** `src/lib/supabase.ts:1-22`
```ts
const supabaseUrl = process.env.SUPABASE_URL || 'https://placeholder.supabase.co'
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || 'eyJ...placeholder'
```
- **Root Cause:** `src/lib/supabase.ts` was modified in commit `23911a6` and **does not import `config` from `./config.js`**.
- **Impact:** Any Supabase credentials placed in `settings.json` or saved via the UI (`/api/integrations/settings`) are completely ignored by `getSupabase()`. Furthermore, `instance` is cached as a module-level singleton with no `resetSupabase()` invalidation hook.
- **Verification:** Live HTTP probe against Express (`127.0.0.1:3095`) showed `/api/integrations/status` reading `config.supabase.url` (`https://your-project.supabase.co`), while `audit.ts` and `/health/ready` failed with `TypeError: fetch failed` / `Database ping timeout (3000ms)` against `placeholder.supabase.co`.

---

## 2. Migration & Schema Audit (`001`–`009`)

- **Migrations Present:** `001_extensions_and_config.sql` through `009_revenue_operations_outreach.sql`, plus `database/rollbacks/009_revenue_operations_outreach.down.sql`.
- **Execution Status:** **UNTESTED against a live PostgreSQL instance.** All 401 Vitest tests mock `src/lib/supabase.ts`. `scripts/migrate.js` relies on a custom `exec_sql` RPC that does not exist by default in Supabase Free Tier (requiring manual SQL Editor execution, as noted in `README.md` and `migrate.js:124`).
- **Schema Bugs & Mismatches Found:**
  1. **`jobs.attempt` vs `jobs.attempts` (`P1`):** `002_agents_and_workflows.sql:299` defines column `attempt INTEGER`. `src/api/routes/system.ts:23` executes `.update({ status: 'queued', attempts: 0, ... })`, which will fail on real Postgres when retrying dead-letter jobs.
  2. **`approval_queue` Column Mismatches (`P1`):**
     - `004_finance.sql:189-213` defines columns: `status`, `action`, `agent`, `target_name`, `payload`, `payload_hash`, `preview_html`, `workflow_run_id`, `rejection_reason`, `expires_at`, etc. Notice `target_name` is `NOT NULL` and there are **NO** `reason` or `risk_level` columns in `004_finance.sql`!
     - **CRITICAL BUG in `src/business/outreachService.ts:449-457`:** `createApprovalRecordForMessage` inserts `{ agent: 'hunter', action: ..., reason: ..., payload, payload_hash, status: 'pending', risk_level: 'medium', expires_at: ... }` — **omitting `target_name` (`NOT NULL`) and passing nonexistent columns `reason` and `risk_level`!** Against real Supabase Postgres, **every outreach approval insert will fail with a PostgreSQL error (`42703` / `23502`)**!
     - Also in `frontend/components/thalos-app.tsx:1219-1224`, the UI maps `a.description || a.action_type`, `a.agent_id`, `a.risk_level`, `a.reason`, `a.impact` — **none** of those match the actual `approval_queue` columns (`action`, `agent`, `target_name`)!
  3. **`follow_ups` & `outreach_messages` Foreign Key / ID Mismatch:** `outreach_messages.lead_id` is `UUID NOT NULL REFERENCES leads(id)`. Frontend non-UUID IDs (`lead-import-...`) cause Postgres `22P02` invalid UUID errors.
  4. **Vector Dimensions & Index Timing (`P2`):** `005` uses untyped `vector`; `006_vector_index.sql` creates an `ivfflat` index (`lists = 100`) and `match_document_chunks` RPC. `006` warns it must be run *only after* bulk ingestion; furthermore `generateEmbedding` uses `text-embedding-004` (768 dims). If `006` hasn't been run, `hybridSearch` vector RPC fails (`function match_document_chunks does not exist`) and degrades to FTS only.

---

## 3. Authentication, Workspace Isolation, RLS & Encryption Security

| Control | Implementation | Verdict & Findings |
| :--- | :--- | :--- |
| **Authentication (`auth.ts`)** | Single-owner PIN (`bcrypt.compare`) + HS256 JWT (`thalos_token` Bearer + cookie) | **PASS (with dev trap):** Dev default PIN `1234` + `DEFAULT_DEV_JWT_SECRET` work in dev; `validateConfig()` blocks defaults in `NODE_ENV=production`. **Gap:** `thalos-app.tsx:1045` automatically tries PIN `"1234"` on every unauthenticated mount (consumes `authLimiter` 10-attempt/15m budget if custom PIN is set!). |
| **Rate Limiting (`rateLimit.ts`)** | `apiLimiter` (120/m), `authLimiter` (10/15m), `approvalLimiter` (30/10m), `uploadLimiter` (20/h) | **PASS (Caveat):** In-memory store only; resets on restart; 25-lead `onImportLeads` loop burns 25/120 req/min. |
| **Row-Level Security (RLS)** | All 25 tables enable RLS with `USING (auth.role() = 'service_role')` | **UNTESTED LIVE / Single-Tenant Only:** Service role bypasses RLS completely. All workspace isolation depends on application-level `.eq('workspace_id', workspaceId)`. |
| **Workspace Isolation (`x-workspace-id`)** | Enforced in `leads.ts` (`crmService`), `outreach.ts`, `followUps.ts`, `attachmentService.ts` | **PARTIAL (`P2`):** `leads.ts:108` (`GET /api/leads` without advanced filters) does **not** filter by `workspace_id`; `clients.ts`, `finance.ts`, `knowledge.ts`, `approvals.ts`, `intelligence.ts` have **no** `workspace_id` isolation at all. `getWorkspaceId(req)` trusts an unauthenticated/arbitrary `x-workspace-id` header (safe only for single-founder OS). |
| **Credential Encryption (`vault.ts`)** | AES-256-GCM (`iv(12)+tag(16)+ciphertext`), `CREDENTIAL_MASTER_KEY` 32-byte hex | **PASS (Algorithm) / P0 VIOLATION (Usage):** `POST /api/integrations/:id/credential` encrypts into `integrations.metadata._enc`, **BUT** also saves plaintext `apiKey` in `settings.json` (`integrations.ts:237-244`), and `POST /api/integrations/settings` (the UI's save button!) saves API keys **ONLY in plaintext in `settings.json`**! |
| **SSRF Guard (`safeFetch.ts`)** | Blocks RFC1918, loopback, `169.254.169.254`, `.local/.internal`, unsafe protocols, redirect loops | **PASS (Code/Tests):** 26 SSRF unit tests pass. **Minor gap:** DNS rebinding (hostname resolving to `127.0.0.1`) is not resolved pre-connect. |
| **Audit Immutability (`005`, `audit.ts`)** | `prevent_audit_mutation()` trigger + `SENSITIVE_KEY_REGEX` redaction | **PASS (Design) / UNTESTED LIVE.** |
| **CORS & Helmet (`app.ts`)** | Strict origin allowlist + Helmet CSP | **P2 Issue:** `ALLOWED_ORIGINS` excludes `http://localhost:3001` (Next.js fallback port); CSP allows `'unsafe-inline'` and `'unsafe-eval'`. |
