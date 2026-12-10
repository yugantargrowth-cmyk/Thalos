import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockDb = vi.hoisted(() => ({
  followUps: [] as Array<Record<string, unknown>>,
  approvals: [] as Array<Record<string, unknown>>,
  auditLog: [] as Array<Record<string, unknown>>,
  leads: [] as Array<Record<string, unknown>>,
  clients: [] as Array<Record<string, unknown>>,
  tasks: [] as Array<Record<string, unknown>>,
  invoices: [] as Array<Record<string, unknown>>,
  payments: [] as Array<Record<string, unknown>>,
}));

function buildChain(getRows: () => Array<Record<string, unknown>>, onInsert?: (row: Record<string, unknown>) => void) {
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
    in: (col: string, vals: unknown[]) => {
      rows = rows.filter((r) => vals.includes(r[col]));
      return chain;
    },
    lte: (col: string, val: string) => {
      rows = rows.filter((r) => typeof r[col] === 'string' && (r[col] as string) <= val);
      return chain;
    },
    lt: (col: string, val: string) => {
      rows = rows.filter((r) => typeof r[col] === 'string' && (r[col] as string) < val);
      return chain;
    },
    gte: (col: string, val: string) => {
      rows = rows.filter((r) => typeof r[col] === 'string' && (r[col] as string) >= val);
      return chain;
    },
    limit: (n: number) => {
      rows = rows.slice(0, n);
      return chain;
    },
    insert: async (row: Record<string, unknown>) => {
      onInsert?.(row);
      return { data: row, error: null };
    },
    upsert: async () => ({ data: null, error: null }),
    then: (resolve: (v: { data: Array<Record<string, unknown>>; error: null }) => void) =>
      resolve({ data: rows, error: null }),
  };
  return chain;
}

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === 'follow_ups') return buildChain(() => mockDb.followUps, (r) => mockDb.followUps.push({ id: `fu-${mockDb.followUps.length + 1}`, ...r }));
      if (table === 'approval_queue') return buildChain(() => mockDb.approvals, (r) => mockDb.approvals.push({ id: `app-${mockDb.approvals.length + 1}`, ...r }));
      if (table === 'audit_log') return buildChain(() => mockDb.auditLog, (r) => mockDb.auditLog.push({ id: `aud-${mockDb.auditLog.length + 1}`, ...r }));
      if (table === 'leads') return buildChain(() => mockDb.leads);
      if (table === 'clients') return buildChain(() => mockDb.clients);
      if (table === 'tasks') return buildChain(() => mockDb.tasks);
      if (table === 'invoices') return buildChain(() => mockDb.invoices);
      if (table === 'payments') return buildChain(() => mockDb.payments);
      return buildChain(() => []);
    },
  }),
}));

vi.mock('../../src/intelligence/llmClient.js', () => ({
  llmCall: vi.fn().mockResolvedValue({
    content: '## Good morning, Shlok 👋\n\nFocus on overdue invoices and follow-ups.',
    provider: 'groq',
    model: 'openai/gpt-oss-20b',
    tokens_used: 55,
  }),
  classifyLlmError: vi.fn().mockReturnValue({
    category: 'provider_error',
    message: 'err',
    sanitizedDetail: 'err',
  }),
}));

vi.mock('../../src/lib/audit.js', () => ({
  audit: vi.fn().mockImplementation(async (entry: Record<string, unknown>) => {
    mockDb.auditLog.push(entry);
  }),
}));

import { generateDailyBrief, generatePeriodReview } from '../../src/intelligence/brief.js';
import { hashApprovalPayload } from '../../src/lib/hash.js';
import {
  detectOverdueInvoicesAndQueueReminders,
  detectStaleLeadsAndPrepareFollowUps,
  runMorningBrief,
} from '../../src/worker/proactiveOps.js';

describe('Phase 5: Daily Brief, Proactive Ops, Detect-to-Action & Period Review', () => {
  beforeEach(() => {
    mockDb.followUps = [];
    mockDb.approvals = [];
    mockDb.auditLog = [];
    mockDb.leads = [];
    mockDb.clients = [];
    mockDb.tasks = [];
    mockDb.invoices = [];
    mockDb.payments = [];
  });

  it('includes overdue invoices, stale leads, delayed tasks, and overdue follow-ups in daily brief', async () => {
    mockDb.leads = [
      { id: 'l1', name: 'Stale Dental', stage: 'contacted', updated_at: '2026-11-20T00:00:00Z' },
    ];
    mockDb.invoices = [
      { invoice_number: 'YG-2026-001', balance_due: 25000, due_date: '2026-12-01', status: 'overdue' },
    ];
    mockDb.tasks = [
      { title: 'Send SEO audit', status: 'in_progress', due_date: '2026-12-05', priority: 'high' },
    ];
    mockDb.followUps = [
      { id: 'f1', status: 'overdue', due_date: '2026-12-08', reminder_note: 'Call clinic', entity_type: 'lead' },
    ];

    const brief = await generateDailyBrief('2026-12-10');
    expect(brief.context_snapshot.overdue_invoices).toBe(1);
    expect(brief.context_snapshot.overdue_invoice_amount).toBe(25000);
    expect(brief.context_snapshot.stale_leads_count).toBe(1);
    expect(brief.context_snapshot.delayed_tasks).toBe(1);
    expect(brief.context_snapshot.overdue_follow_ups).toBe(1);
  });

  it('idempotently creates stale-lead follow-ups without duplicating open follow-ups', async () => {
    const stale = [
      { id: 'lead-1', name: 'Apex Clinic', stage: 'contacted' },
      { id: 'lead-2', name: 'Zen Dental', stage: 'qualified' },
    ];
    const first = await detectStaleLeadsAndPrepareFollowUps(stale, '2026-12-10');
    expect(first).toBe(2);
    expect(mockDb.followUps.length).toBe(2);

    const second = await detectStaleLeadsAndPrepareFollowUps(stale, '2026-12-10');
    expect(second).toBe(0);
    expect(mockDb.followUps.length).toBe(2);
  });

  it('idempotently queues overdue-invoice email reminder drafts into approval_queue with valid schema & payload_hash', async () => {
    const overdue = [
      { id: 'inv-1', invoice_number: 'YG-2026-005', balance_due: 15000, due_date: '2026-12-01' },
    ];
    const first = await detectOverdueInvoicesAndQueueReminders(overdue);
    expect(first).toBe(1);

    const inserted = mockDb.approvals[0];
    const allowedApprovalColumns = new Set([
      'id', 'status', 'action', 'agent', 'target_name', 'target_entity_type',
      'target_entity_id', 'payload', 'payload_hash', 'preview_html',
      'workflow_run_id', 'rejection_reason', 'expires_at', 'created_at',
      'reviewed_at', 'reviewed_by', 'executed_at', 'execution_result',
      'execution_evidence', 'updated_at', 'reason', 'risk_level', 'workspace_id',
    ]);
    for (const key of Object.keys(inserted)) {
      expect(allowedApprovalColumns.has(key)).toBe(true);
    }
    expect(inserted).not.toHaveProperty('action_type');
    expect(inserted).not.toHaveProperty('agent_id');
    expect(inserted).not.toHaveProperty('description');
    expect(inserted.agent).toBe('closer');
    expect(inserted.status).toBe('pending');
    expect(inserted.target_entity_type).toBe('invoice');
    expect(inserted.target_entity_id).toBe('inv-1');
    expect((inserted.payload as { tool_id: string }).tool_id).toBe('draft_email');
    expect(inserted.payload_hash).toBe(hashApprovalPayload(inserted.payload));

    const second = await detectOverdueInvoicesAndQueueReminders(overdue);
    expect(second).toBe(0);
    expect(mockDb.approvals.length).toBe(1);
  });

  it('prevents duplicate morning brief deliveries on the same IST date', async () => {
    mockDb.auditLog.push({ event_type: 'brief.morning_delivered', entity_id: '2026-12-10' });
    const res = await runMorningBrief(new Date('2026-12-10T03:00:00.000Z')); // 08:30 IST
    expect(res.skipped).toBe(true);
    expect(res.date).toBe('2026-12-10');
  });

  it('separates completed work from recommendations in weekly review', async () => {
    mockDb.tasks = [
      { title: 'Launch campaign', status: 'completed', completed_date: '2026-12-09' },
    ];
    mockDb.payments = [
      { amount: 30000, payment_date: '2026-12-08' },
    ];
    mockDb.followUps = [
      { id: 'fu-1', status: 'overdue', due_date: '2026-12-07' },
    ];

    const review = await generatePeriodReview('weekly', '2026-12-10');
    expect(review.period).toBe('weekly');
    expect(review.completed_work.tasks_completed).toBe(1);
    expect(review.completed_work.payments_collected).toBe(30000);
    expect(review.recommendations.some((r) => r.includes('overdue follow-up'))).toBe(true);
  });
});
