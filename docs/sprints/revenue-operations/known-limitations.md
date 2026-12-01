# THALOS Revenue Operations & Outreach Engine — Known Limitations

1. **WhatsApp Click-to-Chat Attachment Behavior (`wa.me`):**
   - Because WhatsApp `https://wa.me/...` click-to-chat URLs only support pre-filled text (not binary image/PDF payloads), clicking **Open WhatsApp** pre-fills the message text and records `user_opened_chat`, while the user attaches/drops the previewed or downloaded campaign flyer manually inside WhatsApp before confirming with **Mark Contacted**. Automated attachment delivery requires connecting an official WhatsApp Business Cloud API integration.
2. **Database Execution in Automated Tests (Mocked Supabase):**
   - Migration SQL (`009_revenue_operations_outreach.sql`) and rollback (`009_revenue_operations_outreach.down.sql`) were statically verified by the migration test suite, and all 401 Vitest tests pass, but the Vitest suites mock `src/lib/supabase.ts` rather than running against a live PostgreSQL/Supabase instance with RLS enforced at runtime.
   - Staging/production deployment requires applying `database/migrations/009_revenue_operations_outreach.sql` to Supabase before serving traffic.
3. **Sample Original Clinic Flyer Asset:**
   - No clinic outreach flyer image existed inside `D:\thalos-backend-v2` or the inspected YUVI source codebases (only `D:\LEADS\YG 365.csv` clinic dataset and an unrelated asset in `D:\yuvi - update\yuvi\attached_assets` were present on disk). The attachment system is ready and verified with JPG/JPEG, PNG, WebP, and PDF uploads via Outreach Studio, so the clinic flyer can be uploaded directly into a campaign.
4. **Next.js `16.4.3` Security Advisory:**
   - The first `npm run build:frontend` invocation paused with Next.js `SecurityFatalError` recommending a Next.js upgrade (`next upgrade`), while retrying succeeded (`57/57` static pages exported). Upgrading Next.js was left out of this sprint's dependency scope and should be evaluated separately.
5. **OpenAPI Spec (`TH-013`):**
   - `npm run openapi:validate` exits 0 with the existing warning `OpenAPI spec not found at openapi/openapi.yaml`. Updating/generating an OpenAPI YAML file remains tracked as `TH-013`.
6. **Live Browser / Visual Verification:**
   - Desktop and mobile responsive layouts were implemented within THALOS's adaptive workspace system and verified via frontend TypeScript compilation and Next.js production export, but an interactive browser/Playwright visual pass was not executed in this environment.
7. **Lint Warnings:**
   - ESLint passes with 0 errors and 74 warnings (`@typescript-eslint/no-explicit-any` and `@typescript-eslint/consistent-type-imports`), up from 62 baseline warnings.
