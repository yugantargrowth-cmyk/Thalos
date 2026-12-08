# Runbook: Backup & Restore

## Scope & Target
This runbook covers PostgreSQL backup and restore procedures for THALOS on Supabase project `bsrwfaltzhrqyjatojgc` (`ap-southeast-2`), plus encrypted provider credentials.

> [!IMPORTANT]
> Verified via `supabase backups list --remote=bsrwfaltzhrqyjatojgc` (Supabase CLI `3.5.0`): `pitr_enabled` is **`false`** and physical `backups` is **`[]`**. Do **not** assume automated Supabase PITR or daily physical snapshots exist. Do **not** claim a complete backup if only schema (or only a row-count snapshot) was exported.

---

## 1. Prerequisites & Supabase CLI `3.5.0` Compatibility

`supabase db dump` invokes `pg_dump` inside a **Docker container** unless native `pg_dump` is used directly.
- Ensure **Docker Desktop** is running before executing `supabase db dump` (`docker info` must succeed).
- Verified Supabase CLI `3.5.0` flags (`supabase db dump --help`):
  - `--remote=<ref>` (e.g. `--remote=bsrwfaltzhrqyjatojgc`)
  - `--file, -f <path>`
  - `--data-only` (data records only; default dump without this flag is `--schema-only`)
  - `--role-only` (cluster roles only)
  - `--schema, -s <schemas>` (comma-separated schemas)
  - `--dry-run` (prints generated `pg_dump` script without executing)

---

## 2. Complete Pre-Deployment Logical Backup Procedure

A **complete** logical backup requires **both schema and data** (plus custom roles if any were created):

```powershell
# 1. Confirm Docker Desktop is running
docker info --format "{{.ServerVersion}}"

# 2. Create local backup folder (must NOT be committed to Git)
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
New-Item -ItemType Directory -Path "backups\$ts" -Force | Out-Null

# 3. Export schema (excludes internal Supabase schemas automatically)
npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --file "backups\$ts\schema.sql"

# 4. Export data (required for a complete backup)
npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --data-only --file "backups\$ts\data.sql"

# 5. Export custom roles (where applicable / if custom Postgres roles exist)
npx -y supabase db dump --remote=bsrwfaltzhrqyjatojgc --role-only --file "backups\$ts\roles.sql"
```

### Fallback (Read-Only Settings Snapshot — NOT a Complete Backup)
If Docker Desktop is unavailable, `supabase db query --remote=bsrwfaltzhrqyjatojgc --read-only` can export non-secret `system_settings` and row counts to JSON, **but this is NOT a complete backup** and must never be treated as equivalent to a schema + data dump.

### Supabase-Managed Exclusions & Backup Limitations
- **`supabase db dump` schema exclusions:** By default, Supabase CLI `3.5.0` passes `--exclude-schema` for platform-managed internal schemas (`auth`, `storage`, `vault`, `extensions`, `realtime`, `supabase_migrations`, `supabase_functions`, `cron`, `dbdev`, `graphql`, `graphql_public`, `net`, `pgmq`, `pgsodium`, `pgsodium_masks`, `pgtle`, `repack`, `tiger`, `tiger_data`, `timescaledb_*`, `topology`, `information_schema`, `pg_*`, `_analytics`, `_realtime`, `_supavisor`, `pgbouncer`).
- **Storage objects & auth state:** Uploaded binary objects inside Supabase Storage buckets (e.g. `outreach-attachments`) and Supabase-managed `auth.*` / `storage.*` tables are **not** included in logical `public` schema/data dumps.
- **No automated PITR / physical snapshots:** `supabase backups list --remote=bsrwfaltzhrqyjatojgc` reports `pitr_enabled = false` and `backups = []`; logical `pg_dump` exports are therefore mandatory before every production schema change.

---

## 3. Backup Integrity Verification

Before proceeding with any production migration, verify all exported backup artifacts:

```powershell
Get-Item "backups\$ts\schema.sql", "backups\$ts\data.sql", "backups\$ts\roles.sql" |
  Select-Object Name, Length, @{Name='SHA256';Expression={(Get-FileHash $_.FullName -Algorithm SHA256).Hash}}
```

Required assertions:
1. Both `schema.sql` and `data.sql` exist and have `Length -gt 0`.
2. `schema.sql` contains `CREATE TABLE` definitions for current tables (e.g., `system_settings`, `leads`, `clients`, `audit_log`).
3. `data.sql` contains the existing `system_settings` rows (or `INSERT`/`COPY` statements for any non-empty tables).
4. Record the SHA-256 checksums in your deployment log; never paste database passwords or backup contents into Git or chat.

---

## 4. Secure Backup Storage

- **Never commit** `backups/` or `*.sql` dump files to Git (`.gitignore` / local storage discipline; store dumps outside the repository or in `tmp/` / an encrypted archive).
- Encrypt before transferring or archiving off-host:
  ```bash
  openssl enc -aes-256-cbc -salt -pbkdf2 -in schema.sql -out schema.sql.enc
  openssl enc -aes-256-cbc -salt -pbkdf2 -in data.sql -out data.sql.enc
  ```
- Back up `CREDENTIAL_MASTER_KEY` separately in an offline password manager / hardware vault. Without `CREDENTIAL_MASTER_KEY`, encrypted credentials in `integrations` / `.thalos.vault.json` cannot be decrypted.

---

## 5. Restore Procedure (Emergency Only — Requires Explicit Approval)

To restore into a clean recovery Postgres instance (never overwrite production blindly):

```powershell
# Using psql with your recovery connection string (do not paste secrets in shell history/logs)
psql "$env:RECOVERY_PG_URL" -f "backups\$ts\roles.sql"
psql "$env:RECOVERY_PG_URL" -f "backups\$ts\schema.sql"
psql "$env:RECOVERY_PG_URL" -f "backups\$ts\data.sql"
```
