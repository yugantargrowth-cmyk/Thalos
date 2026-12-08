# THALOS — Master E2E Architecture & Source-Code Audit

**Date:** 2026-12-08 (IST)  
**Repository:** `yugantargrowth-cmyk/Thalos` (`D:\thalos-backend-v2`)  
**Branch:** `feature/revenue-operations-outreach` (Base commit `e639744` + local remediation changes)  
**Audit Scope:** Full source-code, database migration, worker, security, RAG, agent/tool, and deployment-readiness audit.

---

## 1. Original Architecture vs Current Architecture

| Layer | Intended / Original Architecture | Current Verified State |
| :--- | :--- | :--- |
| **Frontend / PWA** | Next.js static export (`output: 'export'`) on Vercel (`https://thalos-eosin.vercel.app`) | Preserved untouched (`frontend/`, `Next.js 16.4.6`, `pnpm@12.3.4`, `tsc --noEmit` PASS). Token storage in `localStorage` + non-`HttpOnly` cookie documented as `F-05` awaiting explicit frontend approval. |
| **Backend API** | Express + Helmet + CORS + Rate limiting on Railway (`https://thalos-production-2ef5c893.up.railway.app`) | Mounted routes in `src/api/app.ts`: `auth`, `intelligence`, `leads`, `outreach`, `follow-ups`, `clients`, `finance`, `knowledge`, `integrations`, `approvals`, `system`, `tasks`, `projects`. Legacy Vercel-era files (`src/api/auth.ts`, `chat.ts`, `client.ts`, `knowledge.ts`, `leads.ts`, `voice.ts`) remain unmounted. |
| **Background Worker** | Separate Railway service (`thalos-worker`) using `FOR UPDATE SKIP LOCKED` | `src/worker/worker.ts` + `claim_next_job` + `reclaim_expired_leases` + 4 cron schedules (`scan_follow_ups`, `mark_overdue_invoices`, `monitor_pipeline`, `expire_approvals`). DB error handling hardened in `worker.ts` and `queueMetrics.ts`. |
| **Database & Storage** | Supabase Postgres (`bsrwfaltzhrqyjatojgc`) + pgvector + private `outreach-attachments` bucket | 13-step canonical deployment (`000`–`012`) applied on `2026-12-07` (`42` public tables). Two new manual migrations prepared (NOT executed): `013_invoice_seq_and_tool_approval_alignment.sql` and `014_marketing_posts_optional.sql`. |
| **Intelligence & Tools** | 9 specialist agents (`thalos`, `scout`, `hunter`, `researcher`, `analyst`, `operator`, `spark`, `publisher`, `closer`) + 25+ tools | All 9 agents & 25 seeded tools + `manage_worker` verified in `agentService.ts`, `toolRegistry.ts`, `toolDispatcher.ts`. Approval insertion failure, workflow hash mismatch, `openai` discovery, and `social_lookup` schema repaired. |
| **Knowledge & RAG** | Upload → Extract → Chunk → Embed → Hybrid FTS + Vector RRF → Citations | Verified `.txt`, `.md`, `.csv`, `.json`, `.pdf`, `.docx`, `.xlsx` extraction + RRF (`ragSearch.ts`). Fixed `ingestionQueue.ts` to report `fts_only` instead of `'text-embedding-004'` when embeddings fail. |

---

## 2. Nine-Agent Inventory (`src/intelligence/agentService.ts` & `002`/`008`)

| Agent ID | Role | Capability | Approval Policy | Max Steps | Allowed Tools |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `thalos` | Founder-facing Orchestrator | `quality` | `notify` | 30 | `save_to_db`, `search_knowledge`, `generate_business_report`, `export_business_data` (+ `manage_worker`) |
| `scout` | Prospect Discovery | `fast` | `notify` | 15 | `web_search`, `social_lookup`, `create_lead`, `save_to_db` |
| `hunter` | Outreach Drafting | `quality` | `require` | 10 | `draft_whatsapp`, `draft_email`, `log_lead_activity`, `schedule_follow_up`, `update_lead` |
| `researcher` | Verification & RAG | `quality` | `notify` | 20 | `web_search`, `website_audit`, `social_lookup`, `search_knowledge`, `update_lead`, `save_to_db` |
| `analyst` | Metrics & Reporting | `fast` | `notify` | 15 | `generate_business_report`, `export_business_data`, `search_knowledge`, `save_to_db` (+ `manage_worker`) |
| `operator` | Clients, Projects, Tasks | `fast` | `require` | 25 | `create_client`, `create_project`, `update_project`, `create_task`, `update_task`, `save_to_db`, `log_lead_activity` (+ `manage_worker`) |
| `spark` | Content Creation | `quality` | `require` | 15 | `web_search`, `search_knowledge`, `draft_email`, `save_to_db` |
| `publisher` | Approved Distribution | `fast` | `require` | 10 | `draft_email`, `send_email`, `save_to_db`, `log_lead_activity` |
| `closer` | Proposals, Invoices, Deals | `quality` | `require` | 15 | `build_proposal`, `build_invoice`, `update_lead`, `log_lead_activity`, `schedule_follow_up`, `save_to_db` |

---

## 3. Tool Inventory Summary (`src/execution/toolDispatcher.ts` & `src/execution/tools/`)

- **Implemented & Tested (25 tools):** `web_search`, `website_audit`, `social_lookup`, `search_knowledge`, `ingest_knowledge_file`, `draft_whatsapp`, `draft_email`, `send_email` (approval-gated), `send_whatsapp` (approval-gated, manual `wa.me` link), `build_proposal` (approval-gated), `build_invoice` (aligned via `013` migration), `create_lead`, `create_client`, `create_task`, `create_project`, `update_lead`, `update_task`, `update_project`, `log_lead_activity`, `schedule_follow_up`, `generate_business_report`, `export_business_data`, `sheets_import`, `save_to_db`, `manage_worker` (allowlisted backend worker control).
- **Explicitly Unavailable Stub (1):** `n8n_trigger` — throws explicit error (`reserved for future deployment and is currently unconfigured / disabled`).

---

## 4. Security & Remaining Architectural Notes

- **Auth:** Mounted `POST /api/auth/login` uses `OWNER_PIN_HASH` (bcrypt) with `authLimiter` (10 req / 15 min) and now rejects missing or malformed hashes with `503` instead of `401`.
- **Safe Hash Generation (Local Only):** Run `node scripts/hash-pin.js YOUR_PIN` locally and paste the resulting `$2b$...` hash into `OWNER_PIN_HASH` in Railway/local `.env` (never commit or log the PIN or hash).
- **Frontend Token Storage (`F-05`):** `frontend/lib/api.ts` stores JWT in `localStorage` and non-`HttpOnly` `document.cookie`. Left untouched per non-negotiable frontend preservation rule; mitigation plan documented in `THALOS_MANUAL_ACTIONS.md`.
- **OpenAPI:** `openapi/openapi.yaml` created and validated via `npm run openapi:validate`.
