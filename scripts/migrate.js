#!/usr/bin/env node
/**
 * Database migration runner and plan inspector for THALOS.
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from env or settings.json.
 * Tracks migrations in `_schema_migrations` table when exec_sql RPC is explicitly enabled.
 *
 * Usage: node scripts/migrate.js [--dry-run] [--up-to 005] [--force]
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import 'dotenv/config';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', 'database', 'migrations');
const NEW_MIGRATIONS_DIR = join(MIGRATIONS_DIR, 'new');
const SETTINGS_FILE = join(__dirname, '..', 'settings.json');

let settings = {};
if (existsSync(SETTINGS_FILE)) {
  try {
    settings = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {}
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');
const upToIdx = args.indexOf('--up-to');
const upTo = upToIdx !== -1 ? args[upToIdx + 1] : null;

function computeChecksum(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || settings?.supabase?.url;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || settings?.supabase?.serviceRoleKey;
  if (!url || !key || url.includes('placeholder') || url.includes('your-project')) {
    if (dryRun) {
      console.log('INFO: Running in DRY RUN mode without live Supabase credentials.');
      return null;
    }
    console.error('ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in settings.json or .env');
    process.exit(1);
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function getMigrationPlan() {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql'))
    .sort();

  const filtered = upTo
    ? files.filter(f => f.split('_')[0] <= upTo.padStart(3, '0'))
    : files;

  return filtered.map(file => {
    const path = join(MIGRATIONS_DIR, file);
    const sql = readFileSync(path, 'utf8');
    return {
      file,
      version: file.split('_')[0],
      checksum: computeChecksum(sql),
      length: sql.length,
      path,
      sql,
    };
  });
}

export function validateMigrationPlan(plan) {
  const seenVersions = new Set();
  for (const item of plan) {
    if (!item.version || !item.file || !item.sql || !item.sql.trim()) {
      throw new Error(`Invalid migration entry: ${item?.file ?? 'unknown'}`);
    }
    if (seenVersions.has(item.version)) {
      throw new Error(`Duplicate migration version detected: ${item.version} (${item.file})`);
    }
    seenVersions.add(item.version);
  }
  return true;
}

export function verifyAppliedChecksums(plan, appliedRows) {
  const appliedByVersion = new Map((appliedRows || []).map(r => [r.version, r]));
  const mismatches = [];
  for (const item of plan) {
    const applied = appliedByVersion.get(item.version);
    if (applied && applied.checksum && !applied.checksum.startsWith('manual_') && applied.checksum !== item.checksum) {
      mismatches.push({
        version: item.version,
        file: item.file,
        recordedChecksum: applied.checksum,
        localChecksum: item.checksum,
      });
    }
  }
  return mismatches;
}

export async function getCanonicalDeploymentPlan() {
  const ordered = [
    join(NEW_MIGRATIONS_DIR, '000_v1_to_v2_reconcile.sql'),
    join(MIGRATIONS_DIR, '001_extensions_and_config.sql'),
    join(MIGRATIONS_DIR, '002_agents_and_workflows.sql'),
    join(MIGRATIONS_DIR, '003_business_layer.sql'),
    join(MIGRATIONS_DIR, '004_finance.sql'),
    join(MIGRATIONS_DIR, '005_knowledge_integrations_audit.sql'),
    join(MIGRATIONS_DIR, '007_memory_provenance_and_supersession.sql'),
    join(MIGRATIONS_DIR, '008_refresh_agent_definitions.sql'),
    join(MIGRATIONS_DIR, '009_revenue_operations_outreach.sql'),
    join(NEW_MIGRATIONS_DIR, '010_operational_schema_fixes.sql'),
    join(NEW_MIGRATIONS_DIR, '011_storage_and_worker_schedule.sql'),
    join(MIGRATIONS_DIR, '006_vector_index.sql'),
    join(NEW_MIGRATIONS_DIR, '012_restore_v1_archive_data.sql'),
    join(NEW_MIGRATIONS_DIR, '013_invoice_seq_and_tool_approval_alignment.sql'),
    join(NEW_MIGRATIONS_DIR, '015_lead_contact_channels_and_schema_integrity.sql'),
    join(NEW_MIGRATIONS_DIR, '016_bi_targets_and_revenue_types.sql'),
  ].filter(p => existsSync(p));

  const plan = ordered.map(path => {
    const file = path.split(/[\\/]/).pop();
    const sql = readFileSync(path, 'utf8');
    return {
      file,
      version: file.split('_')[0],
      checksum: computeChecksum(sql),
      length: sql.length,
      path,
      sql,
    };
  });

  validateMigrationPlan(plan);
  return upTo ? plan.filter(item => item.version <= upTo.padStart(3, '0')) : plan;
}

async function runMigrations() {
  const basePlan = await getMigrationPlan();
  const canonicalPlan = await getCanonicalDeploymentPlan();
  getSupabaseAdmin();

  console.log('\nTHALOS Migration Runner (L13-AC-01)');
  console.log(`Mode: ${dryRun ? 'DRY RUN (no database changes)' : 'LIVE'}`);
  console.log(`Base migrations (${basePlan.length}): ${basePlan.map(p => p.file).join(', ')}`);
  console.log(`Canonical deploy order (${canonicalPlan.length}): ${canonicalPlan.map(p => p.file).join(' -> ')}\n`);

  if (dryRun) {
    for (const item of canonicalPlan) {
      console.log(`[DRY RUN] ${item.file} - Checksum: ${item.checksum.slice(0, 12)}... (${item.length} chars)`);
    }
    console.log('\nDry run complete. Use scripts/supabase-phase1-deploy.ps1 for Supabase CLI deployment.');
    return;
  }

  const supabase = getSupabaseAdmin();
  const probe = await supabase.rpc('exec_sql', { sql: 'SELECT 1;' });
  if (probe.error) {
    console.error(`ERROR: Supabase project does not expose exec_sql RPC (${probe.error.message}).`);
    console.error('This script cannot execute DDL over PostgREST without exec_sql.');
    console.error('Use scripts/supabase-phase1-deploy.ps1 (Supabase CLI) or run database/migrations/new/MASTER_SUPABASE_MIGRATION.sql in Supabase SQL Editor.');
    process.exit(1);
  }

  const initSql = `
    CREATE TABLE IF NOT EXISTS _schema_migrations (
      version TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  const initRes = await supabase.rpc('exec_sql', { sql: initSql });
  if (initRes.error) {
    console.error(`ERROR initializing _schema_migrations: ${initRes.error.message}`);
    process.exit(1);
  }

  const { data: appliedRows, error: readErr } = await supabase
    .from('_schema_migrations')
    .select('version, file_name, checksum');
  if (readErr) {
    console.error(`ERROR reading _schema_migrations: ${readErr.message}`);
    process.exit(1);
  }

  const mismatches = verifyAppliedChecksums(canonicalPlan, appliedRows || []);
  if (!force && mismatches.length > 0) {
    for (const m of mismatches) {
      console.error(
        `ERROR: Checksum mismatch for applied migration ${m.file} (v${m.version}): recorded=${m.recordedChecksum}, local=${m.localChecksum}`
      );
    }
    console.error('Refusing to continue with drifted migration checksums. Use --force only after manual audit.');
    process.exit(1);
  }

  const appliedVersions = new Set((appliedRows || []).map(d => d.version));

  for (const item of canonicalPlan) {
    if (!force && appliedVersions.has(item.version)) {
      console.log(`  [SKIP] ${item.file} (verified in _schema_migrations)`);
      continue;
    }

    console.log(`  [APPLY] ${item.file} ...`);
    const { error } = await supabase.rpc('exec_sql', { sql: item.sql });
    if (error) {
      console.error(`  ERROR applying ${item.file}: ${error.message}`);
      process.exit(1);
    }

    const { error: trackErr } = await supabase.from('_schema_migrations').upsert({
      version: item.version,
      file_name: item.file,
      checksum: item.checksum,
      applied_at: new Date().toISOString(),
    });
    if (trackErr) {
      console.error(`  ERROR recording migration ${item.file} in _schema_migrations: ${trackErr.message}`);
      process.exit(1);
    }

    console.log(`  [OK] ${item.file}`);
  }

  console.log('\nMigrations complete.');
}

if (process.argv[1] && process.argv[1].endsWith('migrate.js')) {
  runMigrations().catch(err => {
    console.error('Migration failed:', err.message);
    process.exit(1);
  });
}
