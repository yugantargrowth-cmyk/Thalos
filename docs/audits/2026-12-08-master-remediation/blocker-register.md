# THALOS — Prioritized Blocker & Finding Register

**Date:** 2026-12-08 (IST)  
**Scope:** Complete source-code audit of `src/`, `scripts/`, `database/migrations/`, `frontend/lib/api.ts`, and `tests/`.

---

## Priority Legend
- **P0 (Critical):** Data-integrity risk, false-success execution, broken approval/security boundary, or runtime crash on core path.
- **P1 (High):** Contract mismatch, silent error swallowing, missing route validation, or broken workflow/tool/RAG edge case.
- **P2 (Medium):** Incomplete observability, pagination/filtering gaps, or documentation/spec drift.
- **P3 (Low):** Minor cleanup, legacy unmounted files, or non-critical enhancements.

---

## 1. Explicitly Tracked Findings (F-01 through F-05)

| ID | Sev | Area | Exact File & Function | Root Cause | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **F-01** | **P0** | Approval Queue False Success | `src/execution/toolDispatcher.ts` (`executeTool` L377–406), `src/execution/approvalExecutor.ts` (`executeApprovedAction` L71), `src/api/routes/approvals.ts` (L74–130) | `toolDispatcher.ts` ignores `error` from `approval_queue.insert()`, returns `{ success: true, queued_for_approval: true, approval_id: undefined }` on failure, and does not deduplicate pending approvals; `approvalExecutor.ts` omits `idempotency_key`; `approvals.ts` leaves status `'approved'` if `executeApprovedAction` throws. | **Open -> Fixing in Phase 2** |
| **F-02** | **P1** | Migration Runner Inconsistency | `scripts/migrate.js` (`getCanonicalDeploymentPlan`, `runMigrations` L148–178) | `getCanonicalDeploymentPlan()` discovers `database/migrations/new/`, but `runMigrations()` only selects `version` (never verifies `checksum` against `_schema_migrations`), `--up-to` only applies to `getMigrationPlan()`, and `marketing_posts` (used by dormant `marketingService.ts`) has no migration. | **Open -> Fixing in Phase 2** |
| **F-03** | **P1** | Auth & PIN Inconsistency | `src/api/routes/auth.ts`, `src/api/auth.ts` (legacy), `docs/production/THALOS_LAUNCH_REPORT.md` L192 | Mounted `src/api/routes/auth.ts` uses `OWNER_PIN_HASH` (bcrypt), but legacy `src/api/auth.ts` uses `THALOS_PIN` and `THALOS_LAUNCH_REPORT.md` L192 references `THALOS_PIN`. Need full edge-case test coverage (missing hash, malformed hash, wrong PIN, default PIN blocked in prod). | **Open -> Fixing in Phase 2** |
| **F-04** | **P1** | AI Provider & Orchestrator Reliability | `src/intelligence/llmClient.ts` (`getAvailableProviders` L161–204, `llmCall` L515–569, `generateEmbedding` L572–592), `src/intelligence/orchestrator.ts` | `getAvailableProviders()` omits `openai` despite `callOpenAI` being implemented; `llmCall()` sends `options.model` across fallback providers and allows `cloudflare` when `requiresTools=true`; `generateEmbedding` lacks timeout; `classifyIntent` / `decomposeAndPlanTask` silently mask provider errors. | **Open -> Fixing in Phase 2** |
| **F-05** | **P1** | Frontend Token-Storage Security | `frontend/lib/api.ts` (`setStoredToken` L30–38) | Stores JWT in `localStorage` and non-`HttpOnly` `document.cookie` (`SameSite=Lax`, no `Secure`), exposing token to XSS. Complete remediation requires frontend + backend `HttpOnly` cookie auth changes. | **Documented (Awaiting Explicit Frontend Approval)** |

---

## 2. Additional Source-Verified Findings (Phase 1 Audit)

| ID | Sev | Area | Exact File & Function | Root Cause | Planned Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **B-01** | **P0** | Workflow Approval Integrity Mismatch | `src/execution/workflowRuntime.ts` (L550–568) vs `src/execution/approvalExecutor.ts` (L33–47) | `workflowRuntime` hashes `{ workflow_run_id, step, workflow_id, inputs }` but inserts `payload` without `workflow_id`, causing every workflow approval gate to fail `Integrity check failed`. | Fix in Phase 2/3 |
| **B-02** | **P0** | Missing Integration Treated as Ready | `src/execution/toolDispatcher.ts` (L254) | `if (!integ || readyStatuses.includes(integ.status))` marks missing `integrations` row (`!integ`) as ready. | Fix in Phase 2 |
| **B-03** | **P1** | `social_lookup` Schema Mismatch | `src/intelligence/toolRegistry.ts` (`TOOL_PARAMS.social_lookup` L34–40) vs `src/execution/tools/socialLookup.ts` | `TOOL_PARAMS` requires `url` and omits `platform`/`handle`, blocking `{ platform, handle }` calls. | Fix in Phase 3 |
| **B-04** | **P1** | `ingest_knowledge_file` Tool Broken | `src/execution/tools/reportingTools.ts` (L140–149) | Queues `ingest_document` without `content_b64`, `filename`, `mime_type`, causing `processIngestionJob` to always fail. | Fix in Phase 3/4 |
| **B-05** | **P1** | Silent Embedding Failure Misreporting | `src/persistence/ingestionQueue.ts` (L139–160) | Catches `generateEmbedding` failure, stores `embedding: null`, yet marks doc `indexed` with `embedding_model: 'text-embedding-004'`. | Fix in Phase 4 |
| **B-06** | **P1** | Missing `validationResult(req)` in 5 Routes | `clients.ts` (L27,75), `knowledge.ts` (L131), `outreach.ts` (L352–425), `integrations.ts` (L580) | Route validators defined (`param('id').isUUID()`, `body('primaryModel')`) but `validationResult(req)` never checked. | Fix in Phase 5 |
| **B-07** | **P1** | Multer Errors Return HTTP 500 | `src/api/middleware/errorHandler.ts` (L16–72) | `MulterError` (`LIMIT_FILE_SIZE`) and `fileFilter` errors fall through to `500` instead of `400`/`413`. | Fix in Phase 5 |
| **B-08** | **P1** | Swallowed DB Errors in Services & Worker | `reportingService.ts` (L73–81), `portfolioService.ts` (L88–98), `worker.ts` (L393–445, 577–589), `queueMetrics.ts` (L56–107), `leads.ts` (L108–121) | Supabase `{ error }` ignored in reporting, portfolio, worker job updates, queue metrics, and non-advanced `GET /leads` missing `workspace_id` filter. | Fix in Phase 5/6 |
| **B-09** | **P1** | `entities.ts` vs DB Enum Mismatches | `src/business/entities.ts` (L82, 98, 172) vs `003_business_layer.sql` & `004_finance.sql` | `ProjectStatus` has `'in_progress'`/`'blocked'` (DB has `'planning'`/`'on_hold'`); `TaskStatus` omits `'review'`/`'cancelled'`; `ProposalStatus` omits `'invoiced'`. | Fix in Phase 5 |
| **B-10** | **P1** | `next_invoice_number()` Race & Double Balance Update | `004_finance.sql` (L64–78), `src/business/financeService.ts` (L185–191, 350–361) | `COUNT(*)+1` without sequence/lock; JS second `UPDATE invoices` ignores `{ error }` after DB trigger already updated balance. | Fix SQL (separate migration file) + Service |
| **B-11** | **P2** | OpenAPI Spec Missing (`TH-013`) | `scripts/validate-openapi.js`, `openapi/openapi.yaml` | `openapi/openapi.yaml` does not exist; `npm run openapi:validate` skips validation. | Fix in Phase 8/10 |
| **B-12** | **P2** | Dormant `marketingService.ts` Missing Table | `src/business/marketingService.ts` | Queries `marketing_posts`, which has no migration (service is unmounted in `app.ts`). | Document & prepare optional migration SQL |
| **B-13** | **P2** | External Secrets & Production Config | Live Railway/Vercel env (`GROQ_API_KEY` 401, optional Gemini/Tavily/Resend unconfigured, PITR disabled) | External credential rotation/entry required by founder. | Document in `THALOS_MANUAL_ACTIONS.md` |
