# Migration Map — Revenue Operations & Outreach Engine

**Sprint Branch:** `feature/revenue-operations-outreach`  
**Strategy:** Incremental extension of THALOS's existing Express + TypeScript + Supabase modular monolith and Next.js static-export PWA shell. Zero parallel CRMs, zero duplicate databases, zero external workflow engines (no n8n/Activepieces).

---

## 1. Source-to-Target Capability Mapping

| Capability | Source Reference | Target THALOS Backend Module(s) | Target THALOS Frontend Module(s) |
|---|---|---|---|
| **CSV & Excel Import + Column Mapping + Preview + Invalid Row Report + Dedupe + Import History** | `yuvi - update`: `csvParser.ts`, `LeadsView.tsx` | `src/business/leadImportService.ts`, `src/api/routes/leads.ts` (`/import/preview`, `/import`, `/imports`), `database/migrations/009_revenue_operations_outreach.sql` (`lead_imports`) | `frontend/lib/csvParser.ts`, `frontend/lib/api.ts`, `frontend/components/workspace-content.tsx` (`Lead CRM`) |
| **Extended Lead Records, Search, Filter, Sort, Pagination, Edit, Delete, Bulk Update, Tags, Export** | `yuvi - update`: `LeadsView.tsx`, `LeadDetailModal.tsx`, `AddLeadModal.tsx` | `src/business/crmService.ts`, `src/business/entities.ts`, `src/api/routes/leads.ts` (`GET /`, `PATCH /:id`, `DELETE /:id`, `POST /bulk`) | `frontend/lib/thalos-data.ts`, `frontend/components/workspace-content.tsx` (`Lead CRM`, `Lead details`), `frontend/components/thalos-app.tsx` |
| **Pipeline Stages & Persisted Transitions** | `yuvi - update`: `PipelineView.tsx` · `aa-os-yuvi`: `#v-pipeline` | `database/migrations/009_...sql` (extend `leads.stage`), `src/business/crmService.ts`, `src/business/reportingService.ts` | `frontend/components/workspace-content.tsx` (`Sales pipeline`) |
| **Outreach Campaigns & Multi-Lead Targeting** | `aa-os-yuvi`: `#outreach-panel` | `src/business/outreachService.ts`, `src/api/routes/outreach.ts` (`/campaigns`), `outreach_campaigns` table | `frontend/components/workspace-content.tsx` (`Outreach studio`) |
| **Message Composer, Templates, `{{variable}}` Substitution & Validation, Drafts, Approval** | `aa-os-yuvi`: `#outreach-panel` + `yuvi - update`: `hunterOutreach.ts`, `cadenceEngine.ts` | `src/business/outreachService.ts`, `src/api/routes/outreach.ts` (`/templates`, `/messages`, `/messages/:id/submit-approval`, `/messages/bulk-compose`), `src/execution/tools/draftCompose.ts`, `src/execution/approvalExecutor.ts` | `frontend/components/workspace-content.tsx` (`Outreach studio`, `Lead details`), `frontend/lib/api.ts` |
| **Image & Document Attachments (JPG/JPEG/PNG/WebP/PDF) + Flyer Upload + Preview + Safe Storage** | `aa-os-yuvi`: `handleFlyerUpload` | `src/business/attachmentService.ts`, `src/api/routes/outreach.ts` (`/attachments`, `/attachments/:id/file`), `outreach_attachments` table, `uploads/outreach_attachments/` | `frontend/components/workspace-content.tsx` (`Outreach studio`, `Communication centre`) |
| **Truthful WhatsApp Click-to-Chat (`wa.me`), Two-Step Manual Confirmation, Response Tracking, Communication History** | `yuvi - update`: `cadenceEngine.ts` (`buildDispatchLink`, `confirmMarkAsSent`, `logProspectReply`) · THALOS `sendWhatsapp.ts` | `src/business/outreachService.ts`, `src/api/routes/outreach.ts` (`/messages/:id/open-whatsapp`, `/messages/:id/mark-contacted`, `/messages/:id/record-response`, `/history`), `src/execution/tools/sendWhatsapp.ts`, `lead_activities` | `frontend/components/workspace-content.tsx` (`Communication centre`, `Lead details`) |
| **Follow-up Workflow + Overdue Indicators + Task/Agent Integration** | `yuvi - update`: `cadenceEngine.ts` · `aa-os-yuvi`: `addReminder`, `checkReminders` | `src/business/crmService.ts` (follow-up list/complete/overdue), `src/api/routes/followUps.ts` (`/api/follow-ups`), `follow_ups` table extension + `tasks` linkage | `frontend/components/workspace-content.tsx` (`Lead details`, `Communication centre`, `My priorities`, `My Day / Overview`) |

---

## 2. Database Migration Plan (`009_revenue_operations_outreach.sql`)

1. Alter `leads`: add `whatsapp_number`, `priority`, `owner_id`, `workspace_id`, `last_outreach_status`, `last_response_status`, and extend `lead_stage_valid` CHECK constraint to include `interested` and `demo_scheduled`.
2. Alter `follow_ups`: add `priority`, `reason`, `previous_communication_id`, `next_action`, `task_id`, `owner_id`, `workspace_id`.
3. Create `lead_imports` (batch import history, mapping, invalid row report, duplicate summary).
4. Create `message_templates` (reusable categorized templates with variable lists, seeded with initial Yugantar templates).
5. Create `outreach_attachments` (validated flyer images JPG/JPEG/PNG/WebP and PDF documents with SHA-256 checksums).
6. Create `outreach_campaigns` (campaign metadata, filters, template/attachment bindings, status).
7. Create `outreach_messages` (per-lead composed messages, rendered copy, missing variable tracking, approval linkage, `wa.me` launch tracking, truthful manual confirmation, response tracking, next action).
8. Enable RLS (`service_role_only`) and `set_updated_at` triggers on all mutable new tables.
