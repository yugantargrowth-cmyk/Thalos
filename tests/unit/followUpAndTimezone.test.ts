import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockFollowUpsData = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
const mockClientsData = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
const mockLeadsData = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
const mockApprovalsData = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
const mockTasksData = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));

function makeQueryBuilder(getRows: () => Array<Record<string, unknown>>) {
  const builder: Record<string, any> = {
    select: () => builder,
    eq: () => builder,
    neq: () => builder,
    in: (col: string, vals: unknown[]) => {
      const filtered = getRows().filter((r) => vals.includes(r[col]));
      return makeQueryBuilder(() => filtered);
    },
    lte: (col: string, val: string) => {
      const filtered = getRows().filter((r) => typeof r[col] === 'string' && (r[col] as string) <= val);
      return makeQueryBuilder(() => filtered);
    },
    order: () => builder,
    limit: () => builder,
    then: (resolve: (value: { data: Array<Record<string, unknown>>; error: null }) => void) =>
      resolve({ data: getRows(), error: null }),
  };
  return builder;
}

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === 'follow_ups') return makeQueryBuilder(() => mockFollowUpsData.rows);
      if (table === 'clients') return makeQueryBuilder(() => mockClientsData.rows);
      if (table === 'leads') return makeQueryBuilder(() => mockLeadsData.rows);
      if (table === 'approval_queue') return makeQueryBuilder(() => mockApprovalsData.rows);
      if (table === 'tasks') return makeQueryBuilder(() => mockTasksData.rows);
      return makeQueryBuilder(() => []);
    },
  }),
}));

vi.mock('../../src/intelligence/llmClient.js', () => ({
  llmCall: vi.fn().mockResolvedValue({
    content: '## Good morning, Shlok 👋\n\nOverdue follow-ups tracked.',
    provider: 'groq',
    model: 'openai/gpt-oss-20b',
    tokens_used: 42,
  }),
  classifyLlmError: vi.fn().mockReturnValue({
    category: 'provider_error',
    message: 'Provider error',
    sanitizedDetail: 'detail',
  }),
}));

import { getIstDate, getIstMonthStart, addIstDays } from '../../src/lib/timezone.js';
import { generateDailyBrief } from '../../src/intelligence/brief.js';
import { buildBusinessContext } from '../../src/intelligence/orchestrator.js';
import { crmService } from '../../src/business/crmService.js';

describe('Mission 1.1 & 1.2: Follow-up correctness & Asia/Kolkata timezone', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFollowUpsData.rows = [];
    mockClientsData.rows = [];
    mockLeadsData.rows = [];
    mockApprovalsData.rows = [];
    mockTasksData.rows = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes IST dates accurately around midnight IST (18:30 UTC) and 05:30 IST (00:00 UTC)', () => {
    // 23:59:59 IST on 2026-12-10
    const beforeMidnightIst = new Date('2026-12-10T18:29:59.000Z');
    expect(getIstDate(beforeMidnightIst)).toBe('2026-12-10');

    // 00:00:00 IST on 2026-12-11
    const atMidnightIst = new Date('2026-12-10T18:30:00.000Z');
    expect(getIstDate(atMidnightIst)).toBe('2026-12-11');

    // 05:30:00 IST on 2026-12-11 (00:00:00 UTC)
    const at0530Ist = new Date('2026-12-11T00:00:00.000Z');
    expect(getIstDate(at0530Ist)).toBe('2026-12-11');

    // Month boundary: 2026-11-30T18:30:00Z is 2026-12-01 00:00:00 IST
    const monthStartIst = new Date('2026-11-30T18:30:00.000Z');
    expect(getIstMonthStart(monthStartIst)).toBe('2026-12-01');
    expect(addIstDays(-1, monthStartIst)).toBe('2026-11-30');
  });

  it('includes both overdue and pending follow-ups in generateDailyBrief', async () => {
    vi.setSystemTime(new Date('2026-12-10T19:00:00.000Z')); // 2026-12-11 00:30 IST

    mockFollowUpsData.rows = [
      { id: 'f1', status: 'overdue', due_date: '2026-12-09', reminder_note: 'Call Clinic A', entity_type: 'lead' },
      { id: 'f2', status: 'pending', due_date: '2026-12-10', reminder_note: 'Email Clinic B', entity_type: 'lead' },
      { id: 'f3', status: 'pending', due_date: '2026-12-11', reminder_note: 'Send deck to Clinic C', entity_type: 'lead' },
      { id: 'f4', status: 'completed', due_date: '2026-12-08', reminder_note: 'Done item', entity_type: 'lead' },
    ];

    const brief = await generateDailyBrief();
    expect(brief.context_snapshot.date).toBe('2026-12-11');
    expect(brief.context_snapshot.timezone).toBe('Asia/Kolkata');
    expect(brief.context_snapshot.overdue_follow_ups).toBe(2);
    expect(brief.context_snapshot.due_follow_ups_total).toBe(3);
    expect((brief.context_snapshot.today_follow_ups as unknown[]).length).toBe(1);
  });

  it('includes both overdue and pending follow-ups and IST date in buildBusinessContext', async () => {
    vi.setSystemTime(new Date('2026-12-10T18:35:00.000Z')); // 2026-12-11 00:05 IST

    mockFollowUpsData.rows = [
      { id: 'f1', status: 'overdue', due_date: '2026-12-09' },
      { id: 'f2', status: 'pending', due_date: '2026-12-11' },
      { id: 'f3', status: 'completed', due_date: '2026-12-08' },
    ];

    const context = await buildBusinessContext();
    expect(context).toContain('Today (IST): 2026-12-11');
    expect(context).toContain('Overdue follow-ups: 1 | Due today: 1');
  });

  it('counts status=overdue rows in crmService.listFollowUps using IST date', async () => {
    vi.setSystemTime(new Date('2026-12-10T18:35:00.000Z')); // 2026-12-11 00:05 IST

    mockFollowUpsData.rows = [
      { id: 'f1', status: 'overdue', due_date: '2026-12-09' },
      { id: 'f2', status: 'pending', due_date: '2026-12-10' },
      { id: 'f3', status: 'pending', due_date: '2026-12-11' },
    ];

    const res = await crmService.listFollowUps();
    expect(res.overdue_count).toBe(2);
    expect(res.follow_ups.find((f) => f.id === 'f1')?.is_overdue).toBe(true);
    expect(res.follow_ups.find((f) => f.id === 'f2')?.is_overdue).toBe(true);
    expect(res.follow_ups.find((f) => f.id === 'f3')?.is_overdue).toBe(false);
  });
});
