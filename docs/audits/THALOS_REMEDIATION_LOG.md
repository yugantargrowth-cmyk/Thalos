# THALOS — Remediation Log

**Date:** 2026-12-08 (IST)  
**Branch:** `feature/revenue-operations-outreach`

---

## 1. Code & Configuration Changes Applied

1. **`F-01` & `B-02` — Approval Queue Integrity & Integration Readiness:**
   - [src/execution/toolDispatcher.ts](file:///D:/thalos-backend-v2/src/execution/toolDispatcher.ts): Fixed `!integ` readiness bypass; added duplicate pending approval reuse by `payload_hash`; checked `{ data: approval, error: approvalError }` on `approval_queue.insert()` and returned `success: false` on failure.
   - [src/execution/approvalExecutor.ts](file:///D:/thalos-backend-v2/src/execution/approvalExecutor.ts): Passed `idempotency_key: approval_<id>` to `executeTool` for idempotent execution.
   - [src/api/routes/approvals.ts](file:///D:/thalos-backend-v2/src/api/routes/approvals.ts): Wrapped `executeApprovedAction` in `try/catch` and checked `{ error }` on final `approval_queue` status update.
2. **`B-01` — Workflow Approval Hash Alignment:**
   - [src/execution/workflowRuntime.ts](file:///D:/thalos-backend-v2/src/execution/workflowRuntime.ts): Used `hashApprovalPayload` over `{ workflow_run_id, step, workflow_id, inputs }` matching inserted `payload`, and failed workflow run cleanly if `approval_queue.insert()` fails.
3. **`F-02` — Migration Runner Checksum Verification:**
   - [scripts/migrate.js](file:///D:/thalos-backend-v2/scripts/migrate.js): Added `validateMigrationPlan()` (unique version check), `verifyAppliedChecksums()`, `--up-to` support in `getCanonicalDeploymentPlan()`, and drift refusal in `runMigrations()`.
4. **`F-03` — Auth PIN Validation Hardening:**
   - [src/api/routes/auth.ts](file:///D:/thalos-backend-v2/src/api/routes/auth.ts): Added `/^\$2[aby]\$\d{2}\$.{53}$/` validation before `bcrypt.compare`, returning `503` on malformed `OWNER_PIN_HASH`.
5. **`F-04` — LLM Provider Discovery & Fallback Safety:**
   - [src/intelligence/llmClient.ts](file:///D:/thalos-backend-v2/src/intelligence/llmClient.ts): Added `openai` to `getAvailableProviders()`, blocked `cloudflare` when `tools` are required, prevented cross-provider `options.model` leakage on fallback, and added `AbortController` timeout to `generateEmbedding`.
6. **`B-03`, `B-05`, `B-06`, `B-07`, `B-08`, `B-09` — Tool Schema, RAG Honesty, Routes, Error Handler, Services, Worker:**
   - [src/intelligence/toolRegistry.ts](file:///D:/thalos-backend-v2/src/intelligence/toolRegistry.ts): Updated `social_lookup` schema to support `platform` + `handle` or `url`.
   - [src/persistence/ingestionQueue.ts](file:///D:/thalos-backend-v2/src/persistence/ingestionQueue.ts): Recorded `embedding_model: 'fts_only'` when embeddings fail instead of `'text-embedding-004'`.
   - [src/api/middleware/errorHandler.ts](file:///D:/thalos-backend-v2/src/api/middleware/errorHandler.ts): Mapped `MulterError` (`LIMIT_FILE_SIZE` -> `413`, others -> `400`) and `Unsupported file/media type` -> `400`.
   - [src/api/routes/clients.ts](file:///D:/thalos-backend-v2/src/api/routes/clients.ts), [knowledge.ts](file:///D:/thalos-backend-v2/src/api/routes/knowledge.ts), [integrations.ts](file:///D:/thalos-backend-v2/src/api/routes/integrations.ts), [outreach.ts](file:///D:/thalos-backend-v2/src/api/routes/outreach.ts): Added missing `validationResult(req)` checks.
   - [src/business/entities.ts](file:///D:/thalos-backend-v2/src/business/entities.ts): Aligned `PROJECT_STATUSES`, `TASK_STATUSES`, `PROPOSAL_STATUSES` with Postgres `CHECK` constraints.
   - [src/business/reportingService.ts](file:///D:/thalos-backend-v2/src/business/reportingService.ts), [portfolioService.ts](file:///D:/thalos-backend-v2/src/business/portfolioService.ts): Checked Supabase `{ error }` returns instead of returning silent `0`s.
   - [src/worker/worker.ts](file:///D:/thalos-backend-v2/src/worker/worker.ts), [src/worker/queueMetrics.ts](file:///D:/thalos-backend-v2/src/worker/queueMetrics.ts), [src/api/routes/system.ts](file:///D:/thalos-backend-v2/src/api/routes/system.ts): Checked DB `{ error }` on job/schedule/metrics queries and reset `next_attempt_at` + `error` on dead-letter retry.
7. **`B-10`, `B-11`, `B-12` — Manual Migrations, OpenAPI & Documentation:**
   - Created [013_invoice_seq_and_tool_approval_alignment.sql](file:///D:/thalos-backend-v2/database/migrations/new/013_invoice_seq_and_tool_approval_alignment.sql) (+ `.down.sql`) and [014_marketing_posts_optional.sql](file:///D:/thalos-backend-v2/database/migrations/new/014_marketing_posts_optional.sql) (+ `.down.sql`) — **NOT executed**.
   - Created [openapi/openapi.yaml](file:///D:/thalos-backend-v2/openapi/openapi.yaml).
   - Updated [README.md](file:///D:/thalos-backend-v2/README.md) and [THALOS_LAUNCH_REPORT.md](file:///D:/thalos-backend-v2/docs/production/THALOS_LAUNCH_REPORT.md).
   - Added [tests/api/masterRemediationAcceptance.test.ts](file:///D:/thalos-backend-v2/tests/api/masterRemediationAcceptance.test.ts) (`16` acceptance tests).
