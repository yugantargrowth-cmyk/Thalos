import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockDb = vi.hoisted(() => ({
  clients: [] as Array<Record<string, unknown>>,
  invoices: [] as Array<Record<string, unknown>>,
  payments: [] as Array<Record<string, unknown>>,
  leads: [] as Array<Record<string, unknown>>,
  proposals: [] as Array<Record<string, unknown>>,
  systemConfig: null as Record<string, unknown> | null,
}));

function buildChain(getRows: () => Array<Record<string, unknown>>) {
  let rows = [...getRows()];
  const chain: Record<string, any> = {
    select: () => chain,
    eq: (col: string, val: unknown) => {
      rows = rows.filter((r) => r[col] === val);
      return chain;
    },
    neq: (col: string, val: unknown) => {
      rows = rows.filter((r) => r[col] !== val);
      return chain;
    },
    gte: (col: string, val: string) => {
      rows = rows.filter((r) => typeof r[col] === 'string' && (r[col] as string) >= val);
      return chain;
    },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (v: { data: Array<Record<string, unknown>>; error: null }) => void) =>
      resolve({ data: rows, error: null }),
  };
  return chain;
}

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === 'clients') return buildChain(() => mockDb.clients);
      if (table === 'invoices') return buildChain(() => mockDb.invoices);
      if (table === 'payments') return buildChain(() => mockDb.payments);
      if (table === 'leads') return buildChain(() => mockDb.leads);
      if (table === 'proposals') return buildChain(() => mockDb.proposals);
      if (table === 'system_config') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mockDb.systemConfig, error: null }),
            }),
          }),
          upsert: async (row: Record<string, unknown>) => {
            mockDb.systemConfig = row;
            return { data: row, error: null };
          },
        };
      }
      return buildChain(() => []);
    },
  }),
}));

import { reportingService } from '../../src/business/reportingService.js';
import { getTargetPerformance, saveMonthlyTargets } from '../../src/business/targetsService.js';

describe('Phase 6: Finance BI, Targets & Sales Win/Loss Intelligence', () => {
  beforeEach(() => {
    mockDb.clients = [];
    mockDb.invoices = [];
    mockDb.payments = [];
    mockDb.leads = [];
    mockDb.proposals = [];
    mockDb.systemConfig = null;
  });

  it('distinguishes retainer MRR from one-time project revenue and computes receivables ageing', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'));

    mockDb.clients = [
      { status: 'active', billing_type: 'retainer', monthly_value: 40000 },
      { status: 'active', billing_type: 'one_time', monthly_value: 25000 },
    ];
    mockDb.invoices = [
      { status: 'paid', total: 40000, balance_due: 0, due_date: '2026-12-01' },
      { status: 'overdue', total: 25000, balance_due: 25000, due_date: '2026-11-20' }, // 20 days overdue
      { status: 'overdue', total: 10000, balance_due: 10000, due_date: '2026-10-01' }, // 70 days overdue
    ];
    mockDb.payments = [{ amount: 40000 }];

    const report = await reportingService.getRevenueReport();
    expect(report.retainer_mrr).toBe(40000);
    expect(report.mrr).toBe(40000);
    expect(report.one_time_revenue).toBe(25000);
    expect(report.receivables_ageing.days_1_30).toBe(25000);
    expect(report.receivables_ageing.days_61_90).toBe(10000);
    expect(report.reconciliation.total_invoiced).toBe(75000);
    expect(report.reconciliation.total_collected).toBe(40000);
    expect(report.reconciliation.total_outstanding).toBe(35000);
    expect(report.reconciliation.variance).toBe(0);

    vi.useRealTimers();
  });

  it('tracks monthly targets and actuals for revenue, leads, and proposals', async () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    await saveMonthlyTargets({ revenue_target: 100000, leads_target: 50, proposals_target: 10 }, now);
    mockDb.payments = [{ amount: 50000, payment_date: '2026-12-05' }];
    mockDb.leads = [{ id: 'l1', created_at: '2026-12-02T10:00:00Z' }];
    mockDb.proposals = [{ id: 'p1', created_at: '2026-12-03T10:00:00Z' }];

    const perf = await getTargetPerformance(now);
    expect(perf.actuals.revenue_collected).toBe(50000);
    expect(perf.progress_percent.revenue).toBe(50);
    expect(perf.progress_percent.leads).toBe(2);
    expect(perf.progress_percent.proposals).toBe(10);
  });

  it('computes honest win/loss metrics and lost_reasons without fabricating closed_win_rate', async () => {
    mockDb.leads = [
      { stage: 'new', estimated_value: 10000 },
      { stage: 'won', estimated_value: 50000 },
      { stage: 'lost', estimated_value: 20000, lost_reason: 'budget' },
    ];
    const report = await reportingService.getPipelineReport();
    expect(report.won_count).toBe(1);
    expect(report.lost_count).toBe(1);
    expect(report.closed_win_rate_percent).toBe(50);
    expect(report.lost_reasons.budget).toBe(1);
  });
});
