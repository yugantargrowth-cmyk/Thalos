import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
// @ts-expect-error migrate.js is an executable JavaScript script
import { getMigrationPlan, getCanonicalDeploymentPlan } from '../../scripts/migrate.js';

describe('Database migrations validation (L13-AC-01, L13-AC-02)', () => {
  const migrationsDir = join(process.cwd(), 'database', 'migrations');
  const files = readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();

  it('all migration files are strictly numbered in ascending order 001 to 007', () => {
    expect(files.length).toBeGreaterThanOrEqual(7);
    files.forEach((file, idx) => {
      const prefix = parseInt(file.split('_')[0], 10);
      expect(prefix).toBe(idx + 1);
    });
  });

  it('each migration file is non-empty and contains valid SQL statements', () => {
    for (const file of files) {
      const sql = readFileSync(join(migrationsDir, file), 'utf8');
      expect(sql.trim().length).toBeGreaterThan(50);
      // Ensure no dangling placeholders in SQL
      expect(sql).not.toContain('TODO');
      expect(sql).not.toContain('REPLACE_ME');
    }
  });

  it('getMigrationPlan generates complete deterministic plan with sha256 checksums', async () => {
    const plan = await getMigrationPlan();
    expect(plan.length).toBe(files.length);
    for (const item of plan) {
      expect(item.checksum).toMatch(/^[a-f0-9]{64}$/);
      expect(item.length).toBeGreaterThan(0);
    }
  });

  it('verifies RLS policies are declared on all primary data tables in migration 005', () => {
    const mig005 = readFileSync(join(migrationsDir, '005_knowledge_integrations_audit.sql'), 'utf8');
    const expectedTables = ['documents', 'document_chunks', 'knowledge_nodes', 'integrations', 'audit_log'];
    for (const table of expectedTables) {
      expect(mig005).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
    }
  });

  it('verifies audit_log immutability trigger exists to enforce append-only constraint', () => {
    const mig005 = readFileSync(join(migrationsDir, '005_knowledge_integrations_audit.sql'), 'utf8');
    expect(mig005).toContain('prevent_audit_mutation()');
    expect(mig005).toContain('BEFORE UPDATE OR DELETE ON audit_log');
  });

  it('verifies migration 007 adds confidence, verification_status, scope and superseded_by to knowledge_nodes', () => {
    const mig007 = readFileSync(join(migrationsDir, '007_memory_provenance_and_supersession.sql'), 'utf8');
    expect(mig007).toContain('confidence');
    expect(mig007).toContain('verification_status');
    expect(mig007).toContain('superseded_by');
    expect(mig007).toContain('scope');
  });

  it('verifies v1->v2 reconciliation renames PK indexes and rollback restores them', () => {
    const reconcile = readFileSync(join(migrationsDir, 'new', '000_v1_to_v2_reconcile.sql'), 'utf8');
    const rollback = readFileSync(join(migrationsDir, 'new', 'rollbacks', '000_v1_to_v2_reconcile.down.sql'), 'utf8');
    expect(reconcile).toContain('v1_archive_leads_pkey');
    expect(reconcile).toContain('v1_archive_clients_pkey');
    expect(reconcile).toContain('v1_archive_audit_log_pkey');
    expect(rollback).toContain('v1_archive_leads_pkey RENAME TO leads_pkey');
    expect(rollback).toContain('v1_archive_clients_pkey RENAME TO clients_pkey');
    expect(rollback).toContain('v1_archive_audit_log_pkey RENAME TO audit_log_pkey');
  });

  it('verifies approval_queue.updated_at and expire_approvals consistency plus transactional MASTER bundle', () => {
    const mig004 = readFileSync(join(migrationsDir, '004_finance.sql'), 'utf8');
    const mig006 = readFileSync(join(migrationsDir, '006_vector_index.sql'), 'utf8');
    const mig010 = readFileSync(join(migrationsDir, 'new', '010_operational_schema_fixes.sql'), 'utf8');
    const master = readFileSync(join(migrationsDir, 'new', 'MASTER_SUPABASE_MIGRATION.sql'), 'utf8');

    expect(mig004).toContain('updated_at');
    expect(mig010).toContain('ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ');
    expect(mig010).toContain('CREATE OR REPLACE FUNCTION set_updated_at()');
    expect(mig010).toContain('CREATE OR REPLACE FUNCTION expire_approvals()');
    expect(mig006).not.toMatch(/^(?!\s*--).*CREATE INDEX CONCURRENTLY/m);
    expect(master).toMatch(/^BEGIN;/m);
    expect(master).toMatch(/^COMMIT;/m);
    expect(master).toContain('v1_archive_leads_pkey');
  });

  it('verifies base migrations 001-005 and 009 guard indexes, triggers and policies idempotently', () => {
    for (const file of [
      '001_extensions_and_config.sql',
      '002_agents_and_workflows.sql',
      '003_business_layer.sql',
      '004_finance.sql',
      '005_knowledge_integrations_audit.sql',
      '009_revenue_operations_outreach.sql',
    ]) {
      const sql = readFileSync(join(migrationsDir, file), 'utf8');
      expect(sql).not.toMatch(/^(?!\s*--).*CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS)/im);

      const triggerMatches = [...sql.matchAll(/^CREATE\s+TRIGGER\s+([a-zA-Z0-9_]+)/gim)];
      for (const m of triggerMatches) {
        expect(sql).toMatch(new RegExp(`DROP\\s+TRIGGER\\s+IF\\s+EXISTS\\s+${m[1]}\\b`, 'i'));
      }

      const policyMatches = [...sql.matchAll(/^CREATE\s+POLICY\s+"([^"]+)"\s+ON\s+([a-zA-Z0-9_]+)/gim)];
      for (const m of policyMatches) {
        expect(sql).toMatch(new RegExp(`DROP\\s+POLICY\\s+IF\\s+EXISTS\\s+"${m[1]}"\\s+ON\\s+${m[2]}\\b`, 'i'));
      }
    }
  });

  it('getCanonicalDeploymentPlan returns ordered 15-step chain including migrations/new', async () => {
    const plan = await getCanonicalDeploymentPlan();
    expect(plan.map((p: { file: string }) => p.file)).toEqual([
      '000_v1_to_v2_reconcile.sql',
      '001_extensions_and_config.sql',
      '002_agents_and_workflows.sql',
      '003_business_layer.sql',
      '004_finance.sql',
      '005_knowledge_integrations_audit.sql',
      '007_memory_provenance_and_supersession.sql',
      '008_refresh_agent_definitions.sql',
      '009_revenue_operations_outreach.sql',
      '010_operational_schema_fixes.sql',
      '011_storage_and_worker_schedule.sql',
      '006_vector_index.sql',
      '012_restore_v1_archive_data.sql',
      '013_invoice_seq_and_tool_approval_alignment.sql',
      '015_lead_contact_channels_and_schema_integrity.sql',
      '016_bi_targets_and_revenue_types.sql',
    ]);
  });
});
