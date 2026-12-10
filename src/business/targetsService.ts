import { getSupabase } from '../lib/supabase.js';
import { getIstDate, getIstMonthStart } from '../lib/timezone.js';

export interface MonthlyTargets {
  month: string; // YYYY-MM
  revenue_target: number;
  leads_target: number;
  proposals_target: number;
  updated_at?: string;
}

export interface TargetPerformance {
  month: string;
  targets: MonthlyTargets;
  actuals: {
    revenue_collected: number;
    leads_created: number;
    proposals_created: number;
  };
  progress_percent: {
    revenue: number | null;
    leads: number | null;
    proposals: number | null;
  };
}

const DEFAULT_TARGETS: Omit<MonthlyTargets, 'month'> = {
  revenue_target: 0,
  leads_target: 0,
  proposals_target: 0,
};

export async function getMonthlyTargets(now: Date = new Date()): Promise<MonthlyTargets> {
  const month = getIstDate(now).slice(0, 7);
  try {
    const supabase = getSupabase();
    const { data } = await supabase
      .from('system_config')
      .select('value, updated_at')
      .eq('key', 'business_targets')
      .maybeSingle();

    if (data?.value && typeof data.value === 'object') {
      const val = data.value as Record<string, unknown>;
      return {
        month: typeof val.month === 'string' && val.month ? val.month : month,
        revenue_target: Number(val.revenue_target) || 0,
        leads_target: Number(val.leads_target) || 0,
        proposals_target: Number(val.proposals_target) || 0,
        updated_at: data.updated_at,
      };
    }
  } catch {
    // Return zeroed defaults if DB unavailable
  }

  return { month, ...DEFAULT_TARGETS };
}

export async function saveMonthlyTargets(
  input: Partial<Omit<MonthlyTargets, 'updated_at'>>,
  now: Date = new Date()
): Promise<MonthlyTargets> {
  const current = await getMonthlyTargets(now);
  const next: MonthlyTargets = {
    month: input.month?.trim() || current.month || getIstDate(now).slice(0, 7),
    revenue_target: input.revenue_target !== undefined ? Math.max(0, Number(input.revenue_target) || 0) : current.revenue_target,
    leads_target: input.leads_target !== undefined ? Math.max(0, Math.round(Number(input.leads_target) || 0)) : current.leads_target,
    proposals_target: input.proposals_target !== undefined ? Math.max(0, Math.round(Number(input.proposals_target) || 0)) : current.proposals_target,
    updated_at: new Date().toISOString(),
  };

  const supabase = getSupabase();
  const { error } = await supabase
    .from('system_config')
    .upsert({
      key: 'business_targets',
      value: next,
      description: 'Monthly business targets for revenue, leads, and proposals',
      updated_at: next.updated_at,
    }, { onConflict: 'key' });

  if (error) {
    throw new Error(`Failed to save business targets: ${error.message}`);
  }

  return next;
}

export async function getTargetPerformance(now: Date = new Date()): Promise<TargetPerformance> {
  const monthStart = getIstMonthStart(now);
  const monthIsoStart = `${monthStart}T00:00:00+05:30`;
  const targets = await getMonthlyTargets(now);
  const supabase = getSupabase();

  const [paymentsRes, leadsRes, proposalsRes] = await Promise.all([
    supabase.from('payments').select('amount').gte('payment_date', monthStart),
    supabase.from('leads').select('id').gte('created_at', monthIsoStart),
    supabase.from('proposals').select('id').gte('created_at', monthIsoStart),
  ]);

  const revenueCollected = (paymentsRes.data ?? []).reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const leadsCreated = (leadsRes.data ?? []).length;
  const proposalsCreated = (proposalsRes.data ?? []).length;

  const pct = (actual: number, target: number): number | null =>
    target > 0 ? Math.round((actual / target) * 10000) / 100 : null;

  return {
    month: monthStart.slice(0, 7),
    targets,
    actuals: {
      revenue_collected: Math.round(revenueCollected * 100) / 100,
      leads_created: leadsCreated,
      proposals_created: proposalsCreated,
    },
    progress_percent: {
      revenue: pct(revenueCollected, targets.revenue_target),
      leads: pct(leadsCreated, targets.leads_target),
      proposals: pct(proposalsCreated, targets.proposals_target),
    },
  };
}
