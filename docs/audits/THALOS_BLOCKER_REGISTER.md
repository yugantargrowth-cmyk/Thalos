# THALOS — Master Blocker & Finding Register

**Date:** 2026-12-08 (IST)

| ID | Sev | Area | Location | Root Cause | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **F-01** | **P0** | Approval Queue False Success | `src/execution/toolDispatcher.ts`, `approvalExecutor.ts`, `routes/approvals.ts` | Ignored `approval_queue.insert()` error, returned `queued_for_approval: true` with `undefined` ID, lacked pending duplicate check & `idempotency_key` on execution. | **FIXED & VERIFIED (Mocked)** |
| **F-02** | **P1** | Migration Runner Checksums | `scripts/migrate.js` | `runMigrations()` did not verify applied `_schema_migrations.checksum` against local SQL files; `--up-to` ignored in canonical plan. | **FIXED & VERIFIED (Unit)** |
| **F-03** | **P1** | Auth & PIN Inconsistency | `src/api/routes/auth.ts`, `THALOS_LAUNCH_REPORT.md` | Malformed `OWNER_PIN_HASH` returned `401` instead of `503`; launch report confused `THALOS_PIN` with `OWNER_PIN_HASH`. | **FIXED & VERIFIED (API)** |
| **F-04** | **P1** | AI Provider & Orchestrator Reliability | `src/intelligence/llmClient.ts` | `getAvailableProviders()` omitted `openai`; `llmCall()` forwarded provider-specific `model` across fallback providers & allowed `cloudflare` with tools; `generateEmbedding` lacked timeout. | **FIXED & VERIFIED (Mocked)** |
| **F-05** | **P1** | Frontend Token-Storage Security | `frontend/lib/api.ts` | JWT stored in `localStorage` and non-`HttpOnly` cookie (XSS exposure). Frontend unchanged per policy. | **OPEN (Awaiting Explicit Frontend Approval)** |
| **B-01** | **P0** | Workflow Approval Hash Mismatch | `src/execution/workflowRuntime.ts` | `payload_hash` included `workflow_id` omitted from inserted `payload`; ignored `approval_queue.insert()` error. | **FIXED & VERIFIED (Typecheck + Code)** |
| **B-02** | **P0** | Missing Integration Treated Ready | `src/execution/toolDispatcher.ts` | `!integ` branch marked missing DB integration row as ready without credential check. | **FIXED & VERIFIED (Mocked)** |
| **B-03** | **P1** | `social_lookup` Schema Mismatch | `src/intelligence/toolRegistry.ts` | Required `url` and omitted `platform`/`handle` supported by `socialLookup.ts`. | **FIXED & VERIFIED (Unit)** |
| **B-04** | **P1** | `ingest_knowledge_file` Tool Payload | `src/execution/tools/reportingTools.ts` | Queues `ingest_document` with `{ document_id }` only (missing `content_b64`/`mime_type` expected by `ingestionQueue.ts`). | **DOCUMENTED (P1 Open for Async File Ref)** |
| **B-05** | **P1** | Silent Embedding Failure Misreporting | `src/persistence/ingestionQueue.ts` | Marked doc `embedding_model: 'text-embedding-004'` even when all chunk embeddings failed. | **FIXED & VERIFIED (Mocked)** |
| **B-06** | **P1** | Missing `validationResult(req)` | `clients.ts`, `knowledge.ts`, `outreach.ts`, `integrations.ts` | Route validators defined but `validationResult(req)` never checked. | **FIXED & VERIFIED (API)** |
| **B-07** | **P1** | Multer Errors Returning 500 | `src/api/middleware/errorHandler.ts` | `MulterError` (`LIMIT_FILE_SIZE`) and `fileFilter` errors fell through to HTTP `500`. | **FIXED & VERIFIED (API)** |
| **B-08** | **P1** | Swallowed DB Errors in Services & Worker | `reportingService.ts`, `portfolioService.ts`, `worker.ts`, `queueMetrics.ts`, `system.ts` | Ignored Supabase `{ error }` returns; dead-letter retry did not reset `next_attempt_at`/`error`. | **FIXED & VERIFIED (Unit)** |
| **B-09** | **P1** | `entities.ts` vs DB Enum Mismatches | `src/business/entities.ts` | `PROJECT_STATUSES`, `TASK_STATUSES`, `PROPOSAL_STATUSES` diverged from `003`/`004` CHECK constraints. | **FIXED & VERIFIED (Unit)** |
| **B-10** | **P1** | `next_invoice_number()` Race | `database/migrations/new/013_*.sql` | `COUNT(*) + 1` in `004_finance.sql` risks duplicate `invoice_number` under concurrency. | **SQL PREPARED (Pending Manual Execution)** |
| **B-11** | **P2** | OpenAPI Spec Missing (`TH-013`) | `openapi/openapi.yaml` | Spec missing; `openapi:validate` skipped validation. | **FIXED & VERIFIED (`openapi:validate`)** |
| **B-12** | **P2** | Dormant `marketing_posts` Table | `database/migrations/new/014_*.sql` | `MarketingService` (unmounted) references `marketing_posts` with no migration. | **OPTIONAL SQL PREPARED (Not Executed)** |
| **B-13** | **P1** | Production Provider Keys | Railway / Integrations UI | Live `GROQ_API_KEY` returned `401`; Gemini/Tavily/Resend unconfigured; PITR disabled. | **OPEN (Requires Human Secret Entry)** |
