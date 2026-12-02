# AI Intelligence, Prompting, Context, Memory & RAG Audit

**Scope:** `src/intelligence/llmClient.ts`, `orchestrator.ts`, `contextAssembler.ts`, `brief.ts`, `src/persistence/memoryService.ts`, `ragSearch.ts`, `ingestionQueue.ts`, and `frontend/components/thalos-app.tsx` (`Companion`).

---

## 1. AI Provider Connectivity & Model Selection

- **LLM Fallback Chain (`src/intelligence/llmClient.ts`):**
  - Supports `groq` (via `groq-sdk`), `gemini` (`generativelanguage.googleapis.com/v1beta`), `openai` (`api.openai.com/v1/chat/completions`), and `cloudflare` (`@cf/meta/llama-3.1-8b-instruct`, text-only).
  - **Current Runtime Verification:**
    - Groq key in `settings.json` (`gsk_...mple`) failed live against `api.groq.com` with **`401 Invalid API Key`**.
    - Gemini, OpenAI, and Cloudflare keys are empty `""`.
    - `callGemini()` (`llmClient.ts:260`) passes `key=${key}` in query string and passes `t.function.parameters` directly to Gemini `functionDeclarations` — untested against live Gemini v1beta tool-calling.
    - `generateEmbedding()` (`llmClient.ts:547`) hardcodes Gemini `text-embedding-004` (`v1beta`). If Gemini is unconfigured, **all vector embeddings fail**, degrading RAG to PostgreSQL FTS only (`ingestionQueue.ts:139-153`, `ragSearch.ts:96-99`).
- **Model Selection (`integrations.ts:24-37`, `thalos-app.tsx:455`, `workspace-content.tsx:1490`):**
  - Backend exposes `GET /api/integrations/models` and `PATCH /api/integrations/:id/model`, and `POST /api/intelligence/chat` accepts `{ model, provider }`.
  - **Broken Wiring (`P1`):** `thalosOrchestrate()` (`orchestrator.ts:648`) **does not accept `model` or `provider` parameters** from `intelligence.ts:97`! Even if the frontend sent a selected model, `intelligence.ts` drops it before calling `thalosOrchestrate`.
  - **Missing UI (`P2`):** `AI Team -> Models` (`workspace-content.tsx:1490`) only displays a static banner (`Primary: GROQ`); there is no dropdown or form to pick a model.

---

## 2. Companion Chat & Contextual Understanding

- **Client-Side Keyword Hijacking (`P0 BLOCKER`, `frontend/components/thalos-app.tsx:550-667`):**
  `Companion.handleSpeechOrQuery` intercepts any prompt matching substrings like `"outreach"`, `"campaign"`, `"follow up"`, `"crm"`, `"pipeline"`, `"proposals"`, `"invoices"`, `"approvals"`, `"tasks"`, `"my day"`, `"projects"`, `"clients"`, `"settings"`, `"models"`, `"groq"`, `"gemini"`, or `"reset mock"` **in the browser** and replies with canned navigation text (`respondDirectly`), **never calling `/api/intelligence/chat`**!
  - Example: Asking *"Draft WhatsApp outreach for Sunrise Dental"* or *"How many leads are in my pipeline?"* or *"Check my tasks"* never reaches THALOS intelligence.
- **Screen Context Injection (`thalos-app.tsx:706`):**
  Prepends `[Screen Context: ... | Leads: N | Approvals: N | Tasks: N]` to the prompt, while `orchestrator.ts:140` (`buildBusinessContext`) queries Supabase directly. Because frontend state and Supabase are out of sync, the LLM receives conflicting counts.

---

## 3. Short-Term & Long-Term Memory, Knowledge & RAG

| Layer | Implementation | Reality Verdict |
| :--- | :--- | :--- |
| **Short-Term (Episodic Conversation)** | `intelligence.ts` stores daily JSONB array per `session_date` in `conversations` table (+ `inMemoryConversations` fallback). `contextAssembler.ts` prunes oldest turns within `maxHistoryTokens=2000`. | **PARTIAL:** Works in memory/DB when DB is connected, but server restarts wipe `inMemoryConversations` if DB is offline, and UI "Clear conversation" (`thalos-app.tsx:823`) never calls `DELETE /api/intelligence/conversations`. |
| **Long-Term Semantic Memory (`memoryService.ts`)** | Full provenance, confidence, verification (`founder_stated` vs `agent_derived`), scope filtering, and supersession (`007_memory_provenance_and_supersession.sql`). | **DISCONNECTED (`P1`):** `orchestrator.ts:740` calls `assembleContext(...)` **without** calling `memoryService.retrieveRelevantMemory()`. Long-term `knowledge_nodes` are **never** automatically retrieved into THALOS's context! |
| **Document Ingestion (`ingestionQueue.ts`)** | `POST /api/knowledge/documents` queues `ingest_document` job in `jobs` table; worker extracts PDF/DOCX/XLSX/TXT/CSV/JSON, chunks (800 chars, 100 overlap), embeds via Gemini, stores in `document_chunks`. | **BROKEN/UNTESTED:** Requires both live Supabase AND running worker (`npm run dev:worker`). Frontend `KnowledgePage` calls `GET /api/knowledge` (`404`) instead of `GET /api/knowledge/documents`, so uploaded docs never appear in the UI list. |
| **Hybrid RAG (`ragSearch.ts`)** | Combines Postgres `fts_vector` (`websearch`) + pgvector `match_document_chunks` RPC via RRF (`K=60`). | **PARTIAL/UNTESTED:** Degrades to FTS-only without Gemini key; `POST /api/knowledge/search` fails with `400` if query < 3 chars; frontend sends `limit` instead of `top_k`. |
| **Daily Brief (`brief.ts` + `intelligence.ts:186`)** | Queries leads, clients, approvals, follow-ups, tasks and prompts `llmCall`. | **UNWIRED IN UI (`P1`):** `getDailyBrief()` exists in `frontend/lib/api.ts:147` but is **never called** by `My Day -> Overview` or any component! `brief.ts:14` also throws/fails if DB is unreachable, and inserts `daily_briefs` even when `model_used === 'none'` (caching the failure message for the entire day!). |
