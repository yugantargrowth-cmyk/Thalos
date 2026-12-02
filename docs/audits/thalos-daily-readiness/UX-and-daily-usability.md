# UX, Navigation, Buttons, Forms, PWA & Daily Usability Audit

**Scope:** `frontend/components/thalos-app.tsx`, `workspace-content.tsx`, `revenue-operations-workspaces.tsx`, `pwa-runtime.tsx`, `frontend/app/layout.tsx`, `globals.css`, `frontend/lib/voice.ts`, `frontend/public/sw.js`.

> **Verification Caveat:** No headless browser engine (Playwright/Puppeteer) was run in this CLI audit; findings below are verified by static inspection of all JSX handlers, CSS media queries, Next.js static export output (`public/`), and live HTTP probes. Live browser rendering and mobile touch testing remain **UNTESTED**.

---

## 1. Navigation & Route Audit (`57` Static Exported Routes)

- **6 Environments:** `My Day`, `Revenue`, `Digital World`, `AI Team`, `Knowledge`, `Execution & Settings`.
- **Direct URL Refresh Bug on Express (`P1`):** Live probe on Express (`127.0.0.1:3094`) proved `GET /revenue/lead-crm` and `GET /execution-and-settings/integrations` return `301` -> **`404 {"error":"Route not found"}`** because `express.static` redirects Next.js RSC subdirectories (`public/revenue/lead-crm/`) before matching `.html`.
- **Collapsed / Placeholder Sub-Workspaces (`P2`):**
  - `AI Team` has 11 tabs (`Agent overview`, `Agent profiles`, `Instructions`, `Personality`, `Models`, `Tools`, `Knowledge`, `Permissions`, `Workflows`, `Testing`, `Custom agent creation`), **all 11 render the identical read-only `AgentsPage`** (`workspace-content.tsx:464`).
  - `Digital World` has 9 tabs (`Overview`, `Clients`, `Client details`, `Projects`, `Project details`, `Tasks`, `Services`, `Assets`, `Support`), **7 of 9 render the same project list** (`workspace-content.tsx:1116-1135`) with no creation/editing forms and **zero backend persistence** for Projects or Tasks.
  - `Execution & Settings` tabs `Workflow studio`, `History`, `Security`, `Configuration` (`workspace-content.tsx:1681-1719`): `Configuration` aliases `Integrations`; `Workflow studio`, `History`, and `Security` all render **3 static informational cards** with no interactive controls or backend data.

---

## 2. Visible Buttons, Forms & Interactive Controls Audit

| Workspace / Control | Intended Action | Actual Behavior Observed | Status |
| :--- | :--- | :--- | :--- |
| **Topbar PIN Lock (`thalos-app.tsx:1404`)** | Authenticate founder PIN | Calls `POST /api/auth/login`. Auto-tries `"1234"` silently on mount (risks locking `authLimiter` 10/15m if custom PIN configured). | **PARTIAL** |
| **Topbar `DEMO ACTIVE` / `LIVE SLATE` & Trash (`1337-1383`)** | Switch clean/demo state | Wipes/loads `localStorage` **only**; does **not** sync or clear backend DB. | **CLIENT-ONLY** |
| **Topbar Notifications Bell (`1394`)** | View notifications | Shows single static string popover (`leads count` + `pending approvals`); no notification feed or overdue alerts. | **PARTIAL** |
| **Global Search (`1530-1565`)** | Search workspaces/records | Only navigates on 7 hardcoded keywords (`setting`, `model`, `crm`, `invoice`, `health`, `approval`, `task`); **does not search leads, clients, or docs**. | **STUB / P2** |
| **Companion Chat & Voice (`436-1010`)** | Natural AI conversation & voice | Local keyword matcher hijacks common business prompts (`crm`, `pipeline`, `outreach`, `tasks`, `models`, etc.); Clear button (`823`) does not call `DELETE /api/intelligence/conversations`; Web Speech API + client-side ElevenLabs (`voice.ts`) unverified in live browser. | **BROKEN (`P0`)** |
| **My Day -> Overview (`90-314`)** | Single Next Action & 4 Queues | Computes counts from `localStorage` `data` state; never calls `getDailyBrief()` (`/api/intelligence/brief`). | **PARTIAL (`P1`)** |
| **My Day -> My priorities (`317-422`)** | Create/edit/complete tasks | Pure `localStorage` `useReducer` (`create-task`, `task`, `edit-task`); **zero backend API calls**. | **MOCKED / CLIENT-ONLY (`P1`)** |
| **My Day -> Approvals (`582-645`)** | Approve / Reject / Request changes | Approve/Reject call `/api/approvals/:id/approve\|reject`; **"Request changes" (`635`) mutates local state only** (no backend endpoint); `syncBackend` maps wrong `approval_queue` columns. | **PARTIAL (`P1`)** |
| **Execution & Settings -> Operations (`647-765`)** | Live queue & operations | Queue telemetry cards poll `/api/system/queue`; Retry/Cancel on `data.operations` are `localStorage`-only; `Retry All Dead Letter` fails in Postgres (`attempts` vs `attempt`). | **PARTIAL (`P1`)** |
| **Execution & Settings -> Integrations (`1143-1394`)** | Configure UPI, Voice, AI keys & test | UPI & Voice save to `localStorage` only; AI key inputs exist **only** for Groq & Gemini (not OpenAI/Tavily/Resend/Supabase); Save writes plaintext `settings.json`; Test hits `405` (static) or fails `data.success` check (Express). | **BROKEN (`P0`)** |
| **Execution & Settings -> System health (`1396-1441`)** | Live runtime health | Calls `/health/ready`; **hardcodes `Vault Encryption: ACTIVE`** regardless of response (`1434-1436`) and hides `health.checks.database` error message! | **MISLEADING (`P2`)** |
| **Knowledge (`1521-1679`)** | Upload & search RAG docs | `Upload` posts to `/api/knowledge/documents`; `Search` posts `{ query, limit }` (backend expects `top_k`); document list never fetches `/api/knowledge/documents` (actually `api.ts` calls `/api/knowledge` -> `404`). | **BROKEN (`P1`)** |

---

## 3. Desktop/Mobile Responsive UX & PWA Audit

- **PWA Assets:** `frontend/public/sw.js`, `frontend/app/manifest.ts` -> `public/manifest.webmanifest` + `public/manifest.json` (note `layout.tsx:35` links `/manifest.json` while `metadata.manifest` links `/manifest.webmanifest`), `public/offline.html`, and icons (`180`, `192`, `512`, SVG) are present.
- **Service Worker (`public/sw.js`):** Caches `offline.html`, icons, and `/_next/static/` assets; correctly bypasses `/api/` and non-GET requests.
- **Mobile Layout Issues Found in Code:**
  1. **Floating Voice Orb Overlap (`P2`, `thalos-app.tsx:1872-1898`):** Hardcodes inline `bottom: 24, right: 280`, which overlaps `.companion-tab` (`width: calc(100vw - 24px)`) on mobile screens `<720px`.
  2. **Portrait Orientation Modal (`P3`, `pwa-runtime.tsx:113-115`):** On mobile portrait (`max-width: 900px`), overlays a "Turn your device for the full THALOS experience" card on every page load until dismissed (`portraitDismissed` is not persisted across reloads).
  3. **Offline Detection (`pwa-runtime.tsx:20`):** Uses `navigator.onLine` only (does not detect backend API unreachability when the laptop has Wi-Fi but Express is down).
  4. **Accessibility:** Generally good (`aria-label`, `aria-current`, `focus-visible` outlines, Escape-to-close on radial/picker menus, `prefers-reduced-motion`).
