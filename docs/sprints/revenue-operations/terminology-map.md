# Business Terminology & Concept Audit — YUVI vs THALOS

**Canonical Product:** **THALOS** (Yugantar Growth AI Business Operating System)  
**Rule:** THALOS terminology and canonical database/API contracts take precedence. Existing APIs, tables, and routes are preserved for backward compatibility while inconsistent UI labels are unified.

---

## 1. Concept Mapping Table

| # | Preferred Concept | YUVI Terminology (`yuvi - update` / `aa-os-yuvi`) | Existing THALOS Terminology (DB / API / UI) | Canonical Decision for THALOS |
|---|---|---|---|---|
| 1 | **Leads** (potential customers) | `leads`, `NormalizedLead`, `Lead Factory` | DB: `leads` · API: `/api/leads` · UI: `Lead discovery`, `Lead CRM`, `Lead details` | Keep **`Leads`** (`leads` table, `/api/leads`). Use `Lead CRM` for management and `Lead discovery` for prospect intake/research; do not introduce "Lead Factory" as a separate screen. |
| 2 | **CRM** (central customer & prospect records) | `LeadsView`, `LeadDetailModal`, `Dashboard CRM` | DB: `leads` + `clients` · UI: `Revenue → Lead CRM` & `Digital World → Clients` | Keep **`Lead CRM`** (prospects) and **`Clients`** (converted customers) as one connected THALOS CRM lifecycle. No duplicate CRM database. |
| 3 | **Campaigns** (organised outreach initiatives) | `Bulk Outreach` (`aa-os-yuvi`), `sprint_runs` (`yuvi - update`) | UI type: `Campaign` (`thalos-data.ts`), workspace `Outreach studio` (unwired) | Introduce canonical **`Campaigns`** (`outreach_campaigns` table, `/api/outreach/campaigns`) surfaced in **`Revenue → Outreach studio`**. |
| 4 | **Outreach** (individual communication activities) | `Hunter Outreach`, `Outreach Queue`, `Cadence Touch` | Tools: `draft_whatsapp`, `send_whatsapp`, `draft_email`, `send_email` · UI: `Outreach studio`, `Communication centre` | Keep **`Outreach`** (`outreach_messages` table, `/api/outreach/messages`). **`Outreach studio`** handles campaign creation & message composition; **`Communication centre`** handles approval queue, dispatch queue (`wa.me` launch + confirmation), response logging, and communication history. |
| 5 | **Message Composer** (preparation of messages & attachments) | `Outreach Msg`, `YUVI SUGGEST`, `Step 1 Upload Flyer + Step 2 Message` | Static 6-line pitch card in `Lead details` | Implement **`Message Composer`** inside **`Outreach studio`** (and accessible from `Lead details`) with template selection, `{{variable}}` insertion/validation, live per-lead preview, character count, draft save, approval submission, and attachment binding. |
| 6 | **Pipeline** (lead & opportunity progression) | `Pipeline` (`approached`, `contacted`, `interested`, `proposal_sent`, `advance_pending`, `closed`) / `PipelineView` (`NEW`, `CONTACTED`, `QUALIFIED`, `INTERESTED`, `WON`, `LOST`) | DB: `leads.stage` (`new`, `researching`, `outreach_drafted`, `contacted`, `follow_up`, `qualified`, `proposal_sent`, `negotiating`, `won`, `lost`, `unqualified`) · UI: `Sales pipeline` (was generic fallback) | Keep canonical **`leads.stage`** column (extended via migration to also allow `interested` and `demo_scheduled` so all requested stages map cleanly: `New → Contacted → Interested → Qualified → Demo Scheduled → Proposal Sent → Won / Lost`, while retaining `researching`, `outreach_drafted`, `follow_up`, `negotiating`, `unqualified`). Surface interactive Kanban/stage board in **`Revenue → Sales pipeline`**. |
| 7 | **Follow-ups** (scheduled next actions) | `Reminders` (`aa-os-yuvi`), `Tasks` / `followUpDate` / `nextAction` (`yuvi - update`) | DB: `follow_ups` + `tasks` + `leads.follow_up_date` / `next_action` · Tool: `schedule_follow_up` | Standardize on **`Follow-ups`** backed by the existing **`follow_ups`** table (extended with `priority`, `reason`, `previous_communication_id`, `next_action`, `task_id`) and connected to **`tasks`** and `My Day → My priorities`. Replace YUVI's ad-hoc `Reminders` label. |
| 8 | **Activity Timeline** (complete interaction history) | `activityHistory` (`LeadActivity`), `NOTES & HISTORY` | DB: `lead_activities` + `audit_log` | Standardize on **`Activity Timeline`** inside **`Lead details`** and **`Communication centre`**, combining persisted `lead_activities`, `outreach_messages`, and `follow_ups` chronologically with attachment references. |
| 9 | **Qualified Leads** (prospects meeting qualification criteria) | `Tier A/B`, `triage.decision === 'qualified'`, `HOT ONLY` | `leads.stage = 'qualified'`, `leads.score` (0–100), `leads.tier` (`A`–`D`) | Standardize on **`Qualified Leads`** (stage `qualified` or ICP tier `A`/`B` with score >= 60). Avoid mixing "HOT ONLY" as a separate status; keep tier `A`/`B` as filter chips alongside `Qualified`. |
| 10 | **Clients** (converted customers) | `Client Matrix`, `WON / Retained Clients` | DB: `clients` (`converted_from_lead_id`) · UI: `Digital World → Clients` | Keep **`Clients`** (`clients` table) with conversion linkage from `Won` leads (`converted_from_lead_id`). |

---

## 2. Agent Identity Governance (No Duplicate Agents)

| YUVI Concept / Alias | Canonical THALOS Agent | Permitted Role in Revenue Operations & Outreach |
|---|---|---|
| `Scout` | **`scout`** (`Scout`) | Prospect discovery, CSV/lead intake qualification, initial public-source identification. |
| `Researcher` / `Inspector` / `Echo` | **`researcher`** (`Researcher`) | Website audit (`website_audit`), public footprint verification (`social_lookup`, `web_search`), verified claims provenance. |
| `Hunter` / `Messenger` | **`hunter`** (`Hunter`) | Message composition, template personalization using verified claims only, outreach draft preparation, follow-up progression. Never sends without approval. |
| `Operator` | **`operator`** (`Operator`) | Operational coordination, approval-gated execution (`approval_queue`), client/project/task creation, follow-up & communication logging. |
| `Closer` | **`closer`** (`Closer`) | Deal progression, objection handling, proposals, invoices. |
| `Analyst` / `Qualifier` | **`analyst`** (`Analyst`) | Pipeline analytics, conversion metrics, ICP scoring insights. |

No new agent personas (`Inspector`, `Echo`, `Strategist`, `Qualifier`, `Messenger`) are created.
