# Agents, Specialist Identities, Tools & Approvals Audit

**Scope:** `src/intelligence/agentService.ts`, `orchestrator.ts`, `toolRegistry.ts`, `src/execution/toolDispatcher.ts`, `approvalExecutor.ts`, `workflowRuntime.ts`, `src/execution/tools/*`, `database/migrations/002` & `008`.

---

## 1. Are the Agents Working Today? — Verdict: **NO**

### Why Agents Fail at Runtime Today
1. **Database Dependency Failure (`P0`):** `orchestrator.ts:728`, `toolRegistry.ts:1020`, `toolDispatcher.ts:129,174`, and `agentService.ts:112` all query Supabase `agents` and `tools` tables on every turn. Because `src/lib/supabase.ts` points to `placeholder.supabase.co`, **zero** agent definitions and **zero** tool definitions can be loaded.
2. **LLM Provider Failure (`P0`):** `settings.json` Groq key returns `401 Invalid API Key`; all other LLM keys are empty.
3. **Cold-DB Brittleness:** There is no in-memory canonical fallback for the 9 agents or 25 tool definitions if Supabase `agents`/`tools` haven't been seeded yet.

### Structural Bugs Found in Agent Orchestration (Even After DB + Key Fix)
1. **Multi-Step Planner Discards Results (`P1`, `orchestrator.ts:498-591,704-713`):**  
   When `isComplexRequest(message)` triggers `decomposeAndPlanTask()` -> `executeTaskPlan()`:
   - `executeTaskPlan` runs `agentService.delegateTask()`, which passes `{ query: message }` as raw input and returns `completedTasks` containing only strings like `"[researcher] Perform website audit..."` — **discarding `subtask.result` and `subtask.evidence` from the final response!**
   - `tokens_used` is hardcoded to `150` (`orchestrator.ts:711`).
   - `isComplexRequest` only matches 3 narrow keyword pairs (`research+draft`, `audit+create lead`, `proposal+send`).
2. **Specialist Identity Isolation vs Orchestrator (`P2`, `orchestrator.ts:721-737`):**  
   For single-step intents (`selectAgent(intent)`), `thalosOrchestrate` swaps THALOS's system prompt for the specialist's `system_instructions` (e.g., Hunter's prompt says *"You are Hunter..."*), breaking the invariant that THALOS is the only founder-facing voice, instead of delegating via `agentService.delegateTask` and letting THALOS synthesize.
3. **Frontend `AI Team` Environment Is Static (`P1`, `workspace-content.tsx:1443-1519`):**  
   - `AgentsPage` renders hardcoded `data.agents` from `thalos-data.ts` and never calls `fetchBackendAgents()`.
   - All 11 `AI Team` sub-workspaces (`Agent overview`, `Agent profiles`, `Instructions`, `Personality`, `Models`, `Tools`, `Knowledge`, `Permissions`, `Workflows`, `Testing`, `Custom agent creation`) render the exact same `AgentsPage`.
   - `fetchBackendTools()` displays `liveTools.slice(0, 8)` globally rather than filtering by the selected agent's `allowed_tools`.
   - There is **no UI** to edit instructions (`PATCH /api/system/agents/:id`), test/delegate to a specialist (`POST /api/system/agents/:id/delegate`), or trigger a workflow (`POST /api/system/workflows/:id/run`).

---

## 2. The 9 Canonical Agents & 25 Tools Contract Audit

### 9 Agents (`002_agents_and_workflows.sql`, refreshed in `008_refresh_agent_definitions.sql`)
`thalos`, `scout`, `hunter`, `researcher`, `analyst`, `operator`, `spark`, `publisher`, `closer` — all defined with `allowed_tools`, `model_capability`, `approval_policy`, `risk_classification`, and `max_steps`.

### 25 Registered Tools (`toolRegistry.ts` & `toolDispatcher.ts:64-113`)
- **Working Handlers (once DB connected):** `website_audit` (SSRF-guarded HTTP metadata check), `social_lookup`, `draft_whatsapp`, `draft_email`, `send_whatsapp` (`wa.me` manual handoff), `create_lead`, `update_lead`, `log_lead_activity`, `schedule_follow_up`, `create_task`, `update_task`, `create_project`, `update_project`, `create_client`, `build_proposal`, `build_invoice`, `generate_business_report`, `export_business_data`, `save_to_db`, `sheets_import`, `ingest_knowledge_file`, `search_knowledge`.
- **External Key Required:** `web_search` (needs SearXNG or Tavily key; seeded in DB as `needs_configuration`), `send_email` (needs Resend key + verified domain; seeded as `needs_configuration`).
- **Explicit Disabled Stub:** `n8n_trigger` (throws explicit unconfigured error).
- **Schema/Dispatch Bug Found (`P1`):**
  - `approval_queue` inserts in `toolDispatcher.ts:265-272` omit `risk_level`/`reason` (safe against `004_finance.sql`), **whereas** `outreachService.ts:449-457` inserts `reason` and `risk_level` and omits `target_name` (`NOT NULL`), breaking outreach approvals in Postgres!
  - `toolDispatcher.ts:248` inserts `idempotency_key` into `tool_executions` (`toolDispatcher.ts:255`), **but `005_knowledge_integrations_audit.sql:191-212` does NOT define an `idempotency_key` column on `tool_executions`!** On real Postgres, **every `executeTool` call will fail or return `execRecord = null` (`PGRST204: Could not find the 'idempotency_key' column of 'tool_executions'`)**, silently breaking execution history and idempotent replay!
  - `crmService.ts:461-469` (`scheduleFollowUp`) creates a linked task when `create_task !== false`, which is good, and `approvalExecutor.ts` properly re-verifies SHA-256 `payload_hash` before executing approved tools.
