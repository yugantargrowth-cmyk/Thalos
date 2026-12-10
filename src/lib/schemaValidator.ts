import { getSupabase } from './supabase.js';
import { isSupabaseConfigured } from './config.js';
import { logger } from './logger.js';

export interface SchemaValidationResult {
  checked: boolean;
  ok: boolean;
  missing: string[];
  details?: string;
}

const REQUIRED_PROBES: Array<{ label: string; table: string; column: string }> = [
  { label: 'leads.estimated_value', table: 'leads', column: 'estimated_value' },
  { label: 'follow_ups.status', table: 'follow_ups', column: 'status' },
  { label: 'approval_queue.risk_level', table: 'approval_queue', column: 'risk_level' },
  { label: 'worker_schedules.job_type', table: 'worker_schedules', column: 'job_type' },
  { label: '_schema_migrations.version', table: '_schema_migrations', column: 'version' },
];

/**
 * Verifies that critical operational tables & columns exist in Supabase.
 * Safe in mocked/dev environments where Supabase is not configured.
 */
export async function validateStartupSchema(): Promise<SchemaValidationResult> {
  if (!isSupabaseConfigured()) {
    return { checked: false, ok: true, missing: [], details: 'Supabase not configured' };
  }

  const supabase = getSupabase();
  const missing: string[] = [];

  await Promise.all(
    REQUIRED_PROBES.map(async (probe) => {
      try {
        const { error } = await supabase.from(probe.table).select(probe.column, { head: true, count: 'exact' }).limit(1);
        if (error) {
          missing.push(`${probe.label} (${error.message})`);
        }
      } catch (err) {
        missing.push(`${probe.label} (${err instanceof Error ? err.message : String(err)})`);
      }
    })
  );

  if (missing.length > 0) {
    logger.warn('Startup schema validation detected missing or unmigrated objects', { missing });
  } else {
    logger.info('Startup schema validation passed');
  }

  return {
    checked: true,
    ok: missing.length === 0,
    missing,
  };
}
