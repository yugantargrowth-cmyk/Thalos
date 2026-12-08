# THALOS — Repository & Module Inventory

**Date:** 2026-12-08 (IST)  
**Working Directory:** `D:\thalos-backend-v2`

---

## 1. Backend Source Modules (`src/`)

- **API Layer (`src/api/`):**
  - Entry & App: `server.ts`, `app.ts`
  - Middleware: `middleware/auth.ts`, `middleware/correlationId.ts`, `middleware/errorHandler.ts`, `middleware/rateLimit.ts`
  - Mounted Routes (`routes/`): `auth.ts`, `approvals.ts`, `clients.ts`, `finance.ts`, `followUps.ts`, `integrations.ts`, `intelligence.ts`, `knowledge.ts`, `leads.ts`, `outreach.ts`, `projects.ts`, `system.ts`, `tasks.ts`
  - Legacy / Unmounted Handlers (`src/api/`): `auth.ts` (uses `THALOS_PIN`), `chat.ts`, `client.ts`, `knowledge.ts`, `leads.ts`, `voice.ts`
- **Intelligence Layer (`src/intelligence/`):**
  - `agentService.ts`, `brief.ts`, `contextAssembler.ts`, `llmClient.ts`, `orchestrator.ts`, `toolRegistry.ts`
- **Execution Layer (`src/execution/`):**
  - `approvalExecutor.ts`, `toolDispatcher.ts`, `workflowRuntime.ts`
  - Tool Handlers (`tools/`): `crmTools.ts`, `draftCompose.ts`, `financeTools.ts`, `reportingTools.ts`, `saveToDb.ts`, `searchKnowledge.ts`, `sendEmail.ts`, `sendWhatsapp.ts`, `socialLookup.ts`, `webSearch.ts`, `websiteAudit.ts`
- **Business Layer (`src/business/`):**
  - `attachmentService.ts`, `crmService.ts`, `entities.ts`, `financeService.ts`, `leadImportService.ts`, `marketingService.ts` (unmounted/dormant), `outreachService.ts`, `portfolioService.ts`, `reportingService.ts`, `proposals/pdfBuilder.ts`
- **Integrations (`src/integrations/`):**
  - `connectionTester.ts`
- **Persistence & Knowledge (`src/persistence/`):**
  - `ingestionQueue.ts`, `memoryService.ts`, `ragSearch.ts`
  - Repositories (`repositories/`): `auditRepository.ts`, `documentRepository.ts`, `index.ts`, `jobRepository.ts`, `knowledgeRepository.ts`
- **Core Libraries (`src/lib/`):**
  - `audit.ts`, `config.ts`, `externalContentGuard.ts`, `groq.ts`, `hash.ts`, `logger.ts`, `rag.ts`, `safeFetch.ts`, `supabase.ts`, `vault.ts`
- **Background Worker (`src/worker/`):**
  - `worker.ts`, `queueMetrics.ts`

## 2. Database, Scripts & Frontend

- **Migrations (`database/migrations/`):** `001`–`009` at root; `new/000_preflight_inspect.sql`, `new/000_v1_to_v2_reconcile.sql`, `new/010_operational_schema_fixes.sql`, `new/011_storage_and_worker_schedule.sql`, `new/012_restore_v1_archive_data.sql`, `new/MASTER_SUPABASE_MIGRATION.sql`, and `new/rollbacks/*.down.sql`.
- **Scripts (`scripts/`):** `build-frontend.js`, `dev-all.js`, `hash-pin.js`, `migrate.js`, `reset.js`, `seed.js`, `supabase-phase1-deploy.ps1`, `validate-openapi.js`.
- **Frontend (`frontend/`):** Next.js `16.4.6` static export (`output: 'export'`, `pnpm@12.3.4`), synced to `public/`.
- **Tests (`tests/`):** `55` test files across `unit/`, `api/`, `integration/`, `contract/`, `security/`, `worker/`, `e2e/`.
