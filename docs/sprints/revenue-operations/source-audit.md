# Source Audit — YUVI Repositories & THALOS Baseline

**Sprint:** THALOS Revenue Operations & Outreach Engine  
**Target Destination:** `D:\thalos-backend-v2`  
**Sprint Branch:** `feature/revenue-operations-outreach` (branched from `feature/five-mission-completion` @ `c915a8914c90d8bcf71472d1a0d68af3ff7e4355`)  
**Expected Remote:** `https://github.com/yugantargrowth-cmyk/Thalos.git`  
**Baseline Verification (pre-migration):**
- `npm test` (`vitest run`): **49 test files passed, 391/391 tests passed** (91.16s). Matches the expected 391/391 baseline.
- `npm run typecheck` (`tsc --noEmit`): **0 errors**.
- `npm run lint` (`eslint src tests`): **0 errors**, 62 pre-existing warnings.

---

## 1. Exact YUVI Source Folders Discovered on `D:\`

All YUVI source folders were treated strictly as **read-only**.

| # | Folder Path | Relationship / Nested Copy | Git Remote & Commit | Stack & Purpose |
|---|---|---|---|---|
| 1 | `D:\yuvi - update\yuvi` (nested inside `D:\yuvi - update`) | `D:\yuvi - update` is the outer workspace folder containing `.agents`, `audit_reports`, `activepieces`, `brahma_reference`, `supabase`, and the nested git repo `D:\yuvi - update\yuvi`. | `https://github.com/yugantargrowth-cmyk/yuvi.git` · `245ce31` (`feat: complete YUVI agentic business operator (10-stage loop, discovery, UPI QR, 11 skills)`) | pnpm monorepo: React 18 + Vite 7 + Tailwind v4 (`artifacts/mockup-sandbox`), Express 5 (`artifacts/api-server`), Zod (`lib/api-zod`), Drizzle/Supabase schema (`lib/db/schema.sql`). |
| 2 | `D:\Projects\aa-os-yuvi` (with nested `D:\Projects\aa-os-yuvi\aa-os-yuvi`) | **Nested copy detected:** `D:\Projects\aa-os-yuvi\aa-os-yuvi` is an untracked nested copy (`?? aa-os-yuvi/` in `git status`) refactoring inline scripts from root `index.html` into `app.js` and `style.css`. | `https://github.com/whitewolf251501-dot/aa-os-yuvi.git` · `58c31a4` (`YUVI v6 - phases 1-5 complete`) | Static HTML/CSS/Vanilla JS PWA with `localStorage`, encrypted browser vault (`core/vault.js`), Groq integration, `integrations/whatsapp.js`, `automation/scheduler.js`. |
| 3 | `D:\agentic_yuvi` | Standalone V0-S0 scaffold | `b8c91ce` (`V0-S0 scaffold`) | Foundation stage docs only (`web/` and `console/` contain only `README.md` and `.gitkeep`). No CRM/outreach UI or backend code. |
| 4 | `D:\n8n-yuvi-sales` | Non-git workflow export folder | N/A | `Yugantar_Sales_Engine_v1.json` + `Yugantar_Sales_Engine_v1_Supabase.sql` (n8n workflow reference; n8n is excluded by sprint rules). |
| 5 | `D:\Yuvii browser extension` | Browser extension project | N/A | Chrome extension (`05-APPLICATION`); not a CRM/outreach backend. |
| 6 | `D:\AA-OS\Projects\YUVI` & `D:\AA-OS\Memory\03_Yuvi` | Notes/memory folder (`Projects\YUVI` is empty) | N/A | Markdown memory notes only. |

---

## 2. Capability Comparison Across Both YUVI Versions & Current THALOS

| Capability Area | `D:\yuvi - update\yuvi` (`245ce31`) | `D:\Projects\aa-os-yuvi` (`58c31a4`) | Existing THALOS (`c915a89`) |
|---|---|---|---|
| **CRM Capabilities** | Strong TypeScript CRM (`LeadsView.tsx`, `LeadDetailModal.tsx`, `AddLeadModal.tsx`), triage tiers A–D, fit scoring, notes, tasks, activity history, edit/delete, CSV export. | Basic HTML table (`#v-leads`) + side detail panel (`selectLead`), score 1–10, notes, `localStorage` only. | `src/business/crmService.ts` + `src/api/routes/leads.ts` (create, update, list, single-get, activities, basic `/import`). Frontend has `Lead CRM` & `Lead details` in `workspace-content.tsx` (`Lead CRM` lacks edit/delete/bulk/pagination/sorting/filter facets; `Lead details` lacks activity timeline & edit form). |
| **Lead Import** | **Strongest CSV parser** (`lib/sales/csvParser.ts`): CSV/TSV delimiter detection, quoted field parsing, fuzzy header auto-detection, **Column Mapping Wizard**, 10-row preview, multi-factor dedupe (`DedupeReport`: kept/merged/dropped). No `.xlsx`/`.xls`. | Basic `.csv` split on `,` (breaks on quoted commas), no mapping UI, simple `name|phone` dedupe. | `frontend/lib/csvParser.ts` (ported subset of YUVI parser) + `POST /api/leads/import`. Missing column mapping selector UI, invalid-row error report, import history persistence (`lead_imports`), duplicate resolution UI, and `.xlsx`/`.xls` parsing (though `xlsx` package is already in root `package.json`). |
| **Contact Management** | `companyName`, `contactPerson`, `phone`, `email`, `websiteUrl`, `city`, `state`, `country`, `industry`, `category`, `rating`, `reviewCount`, `mapsUrl`, `instagram`, `notes`, `owner_id`. | `name`, `phone`, `category`, `address`, `rating`, `status`, `notes`. | `leads` table has `name`, `contact_name`, `phone`, `email`, `source`, `stage`, `industry`, `location`, `website`, `notes`, `next_action`, `follow_up_date`, `assigned_agent`, `score`, `last_contacted_at`, `tags`. Missing `whatsapp_number`, `priority`, `owner_id`, `workspace_id`. |
| **Campaign Management** | None (only `sprint_runs` in SQL for batch research). | **Bulk Outreach Panel** (`#outreach-panel`) lets user pick multiple leads (`ALL`, `NONE`, `HOT ONLY`), compose one batch message, generate queue links. Ephemeral in DOM (`selectedOutreachLeads`), not persisted as campaigns. | `DemoState.campaigns` exists only as a frontend type/demo fixture (`campaign-brand`, `campaign-spring`) with **no backend table, service, or UI workspace**. `Outreach studio` and `Communication centre` routes hit generic fallback in `workspace-content.tsx`. |
| **Message Composition** | `hunterOutreach.ts` & `cadenceEngine.ts` generate D0/D2/D5 drafts and email/call copy programmatically. No interactive template/variable composer UI. | Batch textarea + `YUVI SUGGEST` (Groq call) + mode toggles (`MESSAGE ONLY`, `IMAGE ONLY`, `IMAGE + MESSAGE`). No `{{variable}}` syntax or template categories. | `draft_whatsapp` & `draft_email` tools in `src/execution/tools/draftCompose.ts`; `Lead details` shows static 6-line Hinglish pitch + Objection Bank (`objectionBank.ts`). No editable Message Composer, template library, variable substitution/validation, character count, or draft persistence. |
| **Image / File Attachments** | **Not implemented.** | **Flyer Upload UX** (`#flyer-input`, `accept="image/*"`, thumbnail preview `#flyer-img`, clear button, mode `IMAGE + MESSAGE`). Stored only in JS memory (`flyerDataUrl`), no server storage, no size/MIME validation, no PDF/doc support, no persistence. | **Not implemented** for outreach (only knowledge doc ingestion exists in `/api/knowledge/documents` via `multer`). |
| **Outreach Actions** | `buildDispatchLink` (`wa.me`) + explicit two-step `confirmMarkAsSent` (does NOT mark `CONTACTED` on click), `logProspectReply` (`INTERESTED`/`LATER`/`NO`/`WRONG_NUMBER`/`OPT_OUT`), `COPY` buttons. | `startOutreach` generates `wa.me` queue, but `markOutreachSent` marks lead `contacted` immediately `onclick` (unverified). | `send_whatsapp` tool generates `wa.me` link and records `whatsapp_link_generated` (explicitly states manual tap required). `send_email` uses Resend integration behind `approval_queue`. Frontend `Lead details` only has raw `Open WhatsApp` anchor + `Copy Pitch` — does not log or gate through approvals. |
| **Follow-up Functionality** | `cadenceEngine.ts` (D0→D2→D5 scheduling, `followUpDate`, 09:30–19:30 IST window, 30/day cap, stop-on-reply) + `Tasks` on lead detail. | `addReminder(name, days, ref)` + `#reminder-bar` overdue warning banner. `localStorage` only. | `follow_ups` table & `crmService.scheduleFollowUp` + `schedule_follow_up` tool exist in backend, **but have no REST API endpoints or UI workflow** (no list, complete, overdue indicator, priority, or follow-up reason). |
| **CRM Pipeline** | `PipelineView.tsx`: 6 Kanban columns (`NEW`, `CONTACTED`, `QUALIFIED`, `INTERESTED`, `WON`, `LOST`), prev/next move buttons, activity logging. | `#v-pipeline`: Kanban board (`approached`, `contacted`, `interested`, `proposal_sent`, `advance_pending`, `closed`), slide-out deal detail, stage notes, won amount. | `leads.stage` supports 11 backend stages (`new`, `researching`, `outreach_drafted`, `contacted`, `follow_up`, `qualified`, `proposal_sent`, `negotiating`, `won`, `lost`, `unqualified`); `Sales pipeline` UI currently hits generic fallback list! |
| **Automation & Agents** | Client-side `agentLoop.ts`, `taskSystem.ts`, `researchQueue.ts`, plus `activepiecesBridge.ts` stub. Express `routes/sales.ts` is in-memory only. | `automation/eventRules.js` & `scheduler.js` (client-side localStorage rules). | Real Express + Supabase + Worker monolith (`src/intelligence/orchestrator.ts`, `toolDispatcher.ts`, `approvalExecutor.ts`, `worker/worker.ts`) with 9 canonical agents (`thalos`, `scout`, `hunter`, `researcher`, `analyst`, `operator`, `spark`, `publisher`, `closer`). |

---

## 3. Working vs Incomplete Features & Relevant Source Files

### `D:\yuvi - update\yuvi` (`245ce31`)
- **Working & Worth Migrating:**
  - `artifacts/mockup-sandbox/src/components/mockups/yuvi/lib/sales/csvParser.ts`: Multi-delimiter parser, fuzzy column mapping, preview generator, multi-factor dedupe report.
  - `artifacts/mockup-sandbox/src/components/mockups/yuvi/lib/outreach/cadenceEngine.ts`: Two-step `buildDispatchLink` + `confirmMarkAsSent`, `logProspectReply`, IST window & daily cap policy helpers, stop-on-reply status rules.
  - `artifacts/mockup-sandbox/src/components/mockups/yuvi/lib/outreach/hunterOutreach.ts`: E.164 Indian WhatsApp phone normalization (`formatWhatsAppPhone`, `generateWhatsAppDeepLink`).
  - `artifacts/mockup-sandbox/src/components/mockups/yuvi/components/LeadsView.tsx`: Column Mapping Wizard modal, Dedupe Report summary, multi-facet filtering (`tier`, `status`, `triage`, `city`), sorting, bulk selection.
  - `artifacts/mockup-sandbox/src/components/mockups/yuvi/components/LeadDetailModal.tsx`: Tabbed dossier (`overview`, `notes`, `tasks`, `outreach`, `activity`), explicit "Confirm Sent" dialog after `wa.me` launch, reply classification modal.
  - `artifacts/mockup-sandbox/src/components/mockups/yuvi/components/PipelineView.tsx`: Stage board with prev/next stage transitions + activity logging.
- **Incomplete / Not Migrated As-Is:**
  - `artifacts/api-server/src/routes/sales.ts`: In-memory arrays (`serverLeads`, `serverCallQueue`) — discarded; THALOS Supabase persistence is superior.
  - `activepiecesBridge.ts`: External Activepieces bridge — excluded per sprint rules.
  - `research/pagespeed.ts` & `places.ts`: Require Google API keys; THALOS already has `website_audit`, `web_search`, `social_lookup`.

### `D:\Projects\aa-os-yuvi` (`58c31a4`)
- **Working & Worth Migrating:**
  - `index.html` lines 814–870 & 2435–2545 (`#outreach-panel`): Bulk Outreach workflow — attach digital flyer image with preview, choose message/image mode, select target leads (`ALL` / `NONE` / `HOT ONLY` / individual checkboxes), build per-recipient WhatsApp dispatch queue.
  - `index.html` lines 1465–1482 (`addReminder`, `checkReminders`): Overdue follow-up indicator bar.
- **Incomplete / Rejected Patterns:**
  - `markOutreachSent` firing immediately `onclick` of `wa.me` link (violates truthful delivery reporting; replaced by two-step user confirmation).
  - Unvalidated client-only `FileReader` `flyerDataUrl` (replaced by server-side validated `/api/outreach/attachments` with disk/Supabase storage and MIME/magic-byte validation).
  - `localStorage`-only storage (replaced by PostgreSQL/Supabase API persistence + synced UI state).

---

## 4. Stronger Reference & Reuse Verdict

- **Stronger overall reference:** **`D:\yuvi - update\yuvi` (`245ce31`)** for data modeling, CSV/TSV column mapping, deduplication, ICP triage, cadence/reply handling, and truthful two-step WhatsApp dispatch confirmation.
- **Essential complementary reference:** **`D:\Projects\aa-os-yuvi` (`58c31a4`)** for the **Bulk Outreach + Flyer Attachment + Multi-Lead Campaign Queue + Overdue Reminder** interaction pattern.
- **Licensing & Reuse Compatibility:** Both YUVI repositories are owned by **Yugantar Growth (Shlok Pandya)**; `D:\yuvi - update\yuvi` carries `"license": "MIT"` in `package.json`, and `D:\Projects\aa-os-yuvi` is internal proprietary (`"private": true`). All migrated capabilities are re-implemented cleanly in THALOS TypeScript following THALOS's API-first monolith, approval gate, and Supabase patterns, with zero unlicensed third-party code introduced.
