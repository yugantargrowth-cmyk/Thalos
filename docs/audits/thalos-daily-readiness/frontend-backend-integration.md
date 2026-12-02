# Frontend-Backend Integration Audit

**Scope:** Every API client call in `frontend/lib/api.ts` and direct `fetch()` calls in `frontend/components/*` verified against `src/api/app.ts` and `src/api/routes/*.ts`.

---

## 1. API Contract & Connectivity Matrix

| Frontend Call (`frontend/`) | Method & Path | Backend Route (`src/api/routes/`) | Observed Result | Status / Severity |
| :--- | :--- | :--- | :--- | :--- |
| `loginWithPin(pin)` (`api.ts:89`) | `POST /api/auth/login` | `auth.ts:21` | `200 OK` + JWT (PIN `1234` in `settings.json`); `405`/`500` if hitting Next.js/Vercel static | **PASS (Express) / P0 (Split-host)** |
| `checkBackendReady()` (`api.ts:524`, `workspace-content.tsx:1402`) | `GET /health/ready` | `app.ts:93` | **`503 not_ready`** (`Database ping timeout (3000ms)`) because `your-project` isn't skipped & `supabase.ts` uses `placeholder` | **P0 BROKEN** |
| `IntegrationsWorkspace` mount (`workspace-content.tsx:1168`) | `GET /api/integrations/status` (raw `fetch`, **no auth header**) | `integrations.ts:40` (behind `requireAuth`) | **`401 Unauthorized`** (silent `.catch(() => {})`, status never shown in UI) | **P1 BROKEN** |
| `fetchIntegrationsStatus()` (`api.ts:501`) | `GET /api/integrations/status` (with Bearer) | `integrations.ts:40` | `200 OK` (imported in `thalos-app.tsx` & `workspace-content.tsx`, **never called**) | **P2 UNUSED** |
| `saveBackendSettings()` (`api.ts:515`, `workspace-content.tsx:1377`) | `POST /api/integrations/settings` | `integrations.ts:95` | Writes keys in **plaintext** to `settings.json`, **never** encrypts to DB | **P0 SECURITY** |
| `testBackendIntegration(provider)` (`api.ts:509`, `workspace-content.tsx:1206`) | `POST /api/integrations/:id/test` | `integrations.ts:328` | Backend returns `{ result: { success, latencyMs, error } }`; UI reads `data.success` (`undefined`) -> always shows `"Failed: Check key"`; hits **`405`** on static/Vercel | **P0 BROKEN** |
| `fetchModelsCatalogue()` (`api.ts:505`) | `GET /api/integrations/models` | `integrations.ts:24` | `200 OK` (only shows primary provider label in UI; no model switcher) | **P2 PARTIAL** |
| `chatWithThalos()` (`api.ts:133`) | `POST /api/intelligence/chat` | `intelligence.ts:27` | Timeout/fail on `placeholder.supabase.co` + `401` Groq; bypassed by Companion keyword interceptor | **P0 BROKEN** |
| `getDailyBrief()` (`api.ts:147`) | `GET /api/intelligence/brief` | `intelligence.ts:186` | **Never called** anywhere in `frontend/components/`! | **P1 UNWIRED** |
| `clearConversation()` (`api.ts:140`) | `DELETE /api/intelligence/conversations` | `intelligence.ts:257,273` | **Never called** in `thalos-app.tsx:823` (Companion clear button only clears React state `setMessages([])`) | **P2 UNWIRED** |
| `fetchBackendLeads()` (`api.ts:153`) | `GET /api/leads` | `leads.ts:48` | Hangs/times out on `placeholder.supabase.co` | **P0 BROKEN (DB)** |
| `createBackendLead()` (`api.ts:169`) | `POST /api/leads` | `leads.ts:310` | Called in loop for CSV imports without propagating returned UUIDs | **P0 BROKEN** |
| `previewBackendLeadImport()` (`api.ts:202`) | `POST /api/leads/import/preview` | `leads.ts:189` | Only called for `.xlsx`/`.xls`; CSVs preview locally & double-import | **P1 PARTIAL** |
| `executeBackendLeadImport()` (`api.ts:220`) | `POST /api/leads/import` | `leads.ts:508` | Called **in addition to** 25 `createBackendLead()` calls -> duplicate requests | **P0 BROKEN** |
| `triageBackendLead(id)` (`api.ts:390`) | `POST /api/leads/:id/triage` | **DOES NOT EXIST** | **`404 Route not found`** | **P1 MISSING ROUTE** |
| `enrichBackendLead(id)` (`api.ts:396`) | `GET /api/leads/:id/enrich` | **DOES NOT EXIST** | **`404 Route not found`** | **P1 MISSING ROUTE** |
| `getBackendPipelineReport()` (`api.ts:400`) | `GET /api/leads/report` | `leads.ts:125` | Never called in UI | **P3 UNUSED** |
| `fetchBackendDocuments()` (`api.ts:475`) | `GET /api/knowledge` | **DOES NOT EXIST** (`knowledge.ts:110` is `GET /api/knowledge/documents`) | **`404 Route not found`** (live verified) | **P1 MISMATCH** |
| `uploadBackendDocument()` (`api.ts:480`) | `POST /api/knowledge/documents` | `knowledge.ts:35` | Sends file, UI does not reload list from `/api/knowledge/documents` | **P2 PARTIAL** |
| `searchBackendKnowledge()` (`api.ts:492`) | `POST /api/knowledge/search` (sends `{ query, limit }`) | `knowledge.ts:148` (expects `{ query, top_k }`) | `limit` ignored (`top_k` defaults to 5); throws `400` if `query.length < 3` | **P2 MISMATCH** |
| `verifyBackendUtr()` (`api.ts:462`) | `POST /api/finance/invoices/:id/verify-utr` | **DOES NOT EXIST** (`finance.ts:141` is `POST /invoices/:id/payments`) | **`404 Route not found`** (live verified) | **P1 MISMATCH** |
| `fetchOutreach*` / `composeOutreachMessages` / `approve*` / `openWhatsApp*` / `markContacted*` / `recordResponse*` | `/api/outreach/*` | `outreach.ts` | Backend routes exist & align with `api.ts`, **except** UI sends non-UUID `lead-import-...` IDs & swallows errors | **P0 DATA FLOW** |
| `fetchFollowUps` / `scheduleFollowUpApi` / `completeFollowUpApi` | `/api/follow-ups/*` | `followUps.ts` | Backend routes exist, **except** UI sends non-UUID `entity_id` for CSV-imported leads & swallows errors | **P0 DATA FLOW** |
| `fetchBackendAgents()` (`api.ts:536`) | `GET /api/system/agents` | `system.ts:112` | **Never called** in `AgentsPage`; UI renders static `data.agents` | **P1 UNWIRED** |
| `fetchBackendTools()` (`api.ts:540`) | `GET /api/system/tools` | `system.ts:174` | Called in `AgentsPage` (slices to 8 tools globally regardless of selected agent!) | **P2 PARTIAL** |
| `fetchBackendQueue()` (`api.ts:532`) | `GET /api/system/queue` | `system.ts:14` | Polls every 5s in `OperationsPage`; works when DB reachable | **P2 PARTIAL** |
| `Retry All Dead Letter` (`workspace-content.tsx:669`) | `POST /api/system/queue/retry-dead-letter` | `system.ts:19` | Backend updates `attempts: 0` instead of column `attempt: 0` -> **SQL error** | **P1 BROKEN** |
| `fetchBackendAudit()` (`api.ts:544`) | `GET /api/system/audit` | `system.ts:231` | Never called in UI (`History` / `Security` tabs show static cards) | **P2 UNUSED** |

---

## 2. Frontend TypeScript & Build Health

Running `node frontend/node_modules/typescript/bin/tsc -p frontend/tsconfig.json --noEmit` (bypassing `ignoreBuildErrors: true` in `frontend/next.config.mjs:5`) fails with **2 TypeScript errors**:
1. `frontend/components/thalos-app.tsx:733`: `ChatResponse.actions_taken` includes `string | { tool?: string; result?: any }`, incompatible with `ChatMessage.actions`.
2. `frontend/Workspace-context.tsx:390`: `Cannot find namespace 'JSX'` (dead file).

---

## 3. Silent Error-Swallowing Pattern

In `thalos-app.tsx` (`1047`, `1631`, `1657`, `1681`, `1707`, `1715`, `1728`, `1739`) and `revenue-operations-workspaces.tsx` (`437`, `1414`, `1600`, `1962`, `1997`, `2066`, `2123`, `2597`, `2621`, `2661`, `2714`, `2851`), failed backend calls are silently ignored and masked by `localStorage` mutations. The founder gets green `"✓"` toast confirmations even when **zero** data reached the database.
