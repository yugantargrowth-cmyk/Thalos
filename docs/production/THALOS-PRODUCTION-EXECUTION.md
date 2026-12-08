# THALOS — Production Execution Tracker (Single Source of Truth)

**Repository:** `D:\thalos-backend-v2` (`https://github.com/yugantargrowth-cmyk/Thalos`)  
**Branch:** `feature/revenue-operations-outreach` (HEAD `767c2f4`, local operational hardening uncommitted)  
**Supabase Project:** `bsrwfaltzhrqyjatojgc` (`Thalos`, `ap-southeast-2`, Postgres `17.12.0.000`)  
**Vercel Frontend:** `yugantar-growth-drab.vercel.app` (also project `thalos` / `prj_cPYKe1sB6CYlckUwqB4CqLd0vh3W` -> `thalos-shlok-pandya-s-projects.vercel.app`)  
**Railway Project:** Existing project connected to GitHub (initial deployment failed — blocked on `railway login` to inspect logs)  
**Updated:** 2026-12-05 21:37 (IST)

---

## Phase Gate Summary

| Phase | Name | Status | Gate / Blocker |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Supabase Production Database | **READY FOR APPROVAL (Gate Reached)** | Verified `schema.sql`, `data.sql`, `roles.sql` backups (`backups\20261205-212735`), isolated Postgres 17 tests (`Test A/B/C`) PASS, `vitest` (`55/55`, `423/423`) PASS, `supabase-phase1-deploy.ps1 -Mode DryRun` -> `DRY_RUN_PASSED`. Waiting for explicit user approval to apply to `bsrwfaltzhrqyjatojgc`. |
| **Phase 2** | Railway Backend & Worker | **BLOCKED (Auth Gate)** | `@railway/cli 5.77.2` installed; `railway whoami` -> `Unauthorized. Please login with railway login` |
| **Phase 3** | Vercel Frontend | **PENDING (Pre-Inspected)** | Vercel CLI `68.0.0` (`yugantargrowth-cmyk`); recent `thalos` deployments errored on `Branch: main` (`9c7e112`) with Root Directory `.` (`next: command not found`) and missing `NEXT_PUBLIC_API_BASE_URL`; also note `yugantar-growth` project owns `yugantar-growth-drab.vercel.app`; dependent on Phase 2 Railway API domain |
| **Phase 4** | End-to-End Operational Validation | **PENDING** | Dependent on Phases 1, 2, 3 |

---

## Execution Log

| ID | Phase | Task | Status | Evidence / Observed Output | Next Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `P1-01` | Phase 1 | Repository recovery fixes (`000`–`012`, `MASTER_SUPABASE_MIGRATION.sql`, `migrate.js`, `BACKUP_AND_RESTORE.md`, `supabase-phase1-deploy.ps1`) + full 13-migration `_schema_migrations` SHA-256 tracking | **PASS** | `tsc --noEmit` exit `0`, `eslint` `0` errors (`61` warnings), `vitest run` `55/55` (`423/423`), `migrations.test.ts` `10/10`, `migrate.js --dry-run` exit `0`, PowerShell AST parse OK | Included in Phase 1 Apply |
| `P1-02` | Phase 1 | Recover & verify Docker Engine (`29.8.2`) | **PASS** | Prior daemon crashed (`SIGBUS`/`ENOSPC` at 02:52 IST); restarted Docker Desktop; `docker version` `29.8.2`, `pgvector/pgvector:pg17` & `public.ecr.aws/supabase/postgres:17.12.0.006` pulled | Done |
| `P1-03` | Phase 1 | Inspect prior backup attempts (`backups/20261205-023302`, `20261205-023935`, `20261205-204755`) | **FAIL (Empty/Network)** | `023302`/`023935` files were `0` bytes; `204755` failed during ECR pull (`short read ... unexpected EOF` on `7c668fad94d7` + transient DNS failure) | Superseded by verified `backups\20261205-212735` |
| `P1-04` | Phase 1 | Capture & verify production `schema`, `data`, `roles` backups (`bsrwfaltzhrqyjatojgc`) | **PASS** | `backups\20261205-212735\schema.sql` (`57,191` B, SHA256 `9B8FFC7D25A4E2378909359DFBA2DD1D3701032D5EBF4D47A7CB333103C90C9E`), `data.sql` (`5,777` B, SHA256 `74B34454E991CBF8809C1FECAF29F3D2CB9AD486AFE0B7749DE01AA23A6CB55D`), `roles.sql` (`358` B, SHA256 `4350A72B5EC109888E740C17F3EB4DA2FCD95AB73AF26499538ED0BF615DB543`); verified SQL contents (`9` v1 tables + `system_settings` inserts + role timeouts) | Preserve backup directory untouched |
| `P1-05` | Phase 1 | Isolated local Postgres 17 (`pgvector/pgvector:pg17`) validation (13-step install, idempotency, v1->v2 reconciliation, DB contracts, rollbacks) | **PASS** | `Test A`: `33` tables, `13` `_schema_migrations`, `9` agents, `25` tools, `7` workflows, `10` integrations, `4` schedules; `Test B`: `42` tables, `5` `system_settings` preserved, v1 leads/clients restored, `6` PK indexes, `approval_queue.updated_at`, `expire_approvals()`, invoice balance trigger, `claim_next_job()`, `audit_log` immutability; `Test C`: `011.down`->`010.down`->`009.down` & `000`->`000.down` PASS | Done |
| `P1-06` | Phase 1 | Run hardened `scripts/supabase-phase1-deploy.ps1 -Mode DryRun` with verified backup paths | **PASS** | Exit `0` (`DRY_RUN_PASSED`), report [phase1-run-20261205-213608.md](file:///D:/thalos-backend-v2/docs/audits/supabase-phase-1/runs/phase1-run-20261205-213608.md), bundle SHA-256 `6FC18EC484B61F3C282D3C0EE671381FA1B35E36EA1933BAD5D49412BF71F9B7` | Await explicit user approval for `-Mode Apply` |
| `P1-07` | Phase 1 | Explicit user approval & production deployment | **BLOCKED (Approval Gate)** | Production DB writes forbidden without explicit user approval | Request explicit approval from user; then run `-Mode Apply` (or non-interactive approved invocation) and verify remote DB |
| `P2-01` | Phase 2 | Install & check Railway CLI authentication | **BLOCKED (Auth Gate)** | `@railway/cli 5.77.2` installed globally; `railway whoami` -> `Unauthorized. Please login with railway login` | Request user to run `railway login` so Phase 2 can inspect failed logs & deploy |
| `P3-01` | Phase 3 | Inspect Vercel CLI, projects, env vars & recent failed deployments | **PASS (Pre-Inspection)** | `vercel whoami` -> `yugantargrowth-cmyk`. `vercel project ls` shows both `thalos` (`.vercel/repo.json`, latest deployments errored 3d ago on `main` `9c7e112` with `next: command not found` due to Root Directory `.`) and `yugantar-growth` (`yugantar-growth-drab.vercel.app`, updated `2026-06-01`). `vercel env ls` on `thalos` lacks `NEXT_PUBLIC_API_BASE_URL` and has legacy v1 keys (`THALOS_PIN`, `ELEVENLABS_API_KEY`, etc.) | Confirm target Vercel project/domain & fix config/deploy in Phase 3 after Phase 2 API URL is ready |
| `P4-01` | Phase 4 | Audit note for live E2E (`src/api/routes/system.ts`) | **OBSERVED** | `GET /api/system/backup` sets `point_in_time_recovery_enabled: dbReachable`, which would report `true` even when Supabase `pitr_enabled=false` | Fix in Phase 2/4 so backup telemetry never reports simulated/false PITR status |

---

## Decisions & Constraints Recorded
- **Backup exclusions (Supabase CLI `3.5.0`):** `supabase db dump` automatically excludes platform-managed internal schemas (`auth`, `storage`, `vault`, `extensions`, `realtime`, `supabase_migrations`, `cron`, `graphql`, `pgsodium`, `_analytics`, `_supavisor`, etc.), does not back up binary objects in Supabase Storage buckets, and `pitr_enabled = false` / `backups = []` on `bsrwfaltzhrqyjatojgc`. Documented in [BACKUP_AND_RESTORE.md](file:///D:/thalos-backend-v2/docs/runbooks/BACKUP_AND_RESTORE.md).
- **Canonical migration mechanism:** `scripts/supabase-phase1-deploy.ps1` validates the exact 13-file canonical sequence (`000`–`012`), executes `MASTER_SUPABASE_MIGRATION.sql` inside a single `BEGIN; ... COMMIT;` transaction via `supabase db query --remote bsrwfaltzhrqyjatojgc --file ... --yes`, and upserts real SHA-256 checksums for all 13 canonical files into `public._schema_migrations` (`000`–`012`).
- **Dormant feature noted:** `MarketingService` (`src/business/marketingService.ts` -> `marketing_posts`) is unmounted in `src/api/app.ts` and has no migration table; preserved as dormant per scope rules.
