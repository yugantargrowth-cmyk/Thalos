import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/api/app.js';
import { issueToken } from '../../src/api/middleware/auth.js';
import { executeTool } from '../../src/execution/toolDispatcher.js';

const { mockSupabase, mockFrom } = vi.hoisted(() => {
  const chain: any = {
    select: vi.fn(() => chain),
    insert: vi.fn(() => chain),
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    gt: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    single: vi.fn().mockResolvedValue({
      data: {
        agent_id: 'thalos',
        allowed_tools: ['manage_worker'],
        prohibited_actions: [],
      },
      error: null,
    }),
  };
  const fromFn = vi.fn((_table?: string) => chain);
  return {
    mockFrom: fromFn,
    mockSupabase: {
      from: fromFn,
      rpc: vi.fn().mockResolvedValue({ data: 0, error: null }),
    },
  };
});

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => mockSupabase,
}));

describe('Phase 5: Worker Control, Scheduled Automations & Intelligence Activation', () => {
  const app = createApp();
  const token = issueToken();

  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockImplementation((table?: string) => {
      const chain: any = {
        select: vi.fn(() => chain),
        insert: vi.fn(() => chain),
        update: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        in: vi.fn(() => chain),
        lt: vi.fn(() => chain),
        neq: vi.fn(() => chain),
        gt: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        single: vi.fn().mockResolvedValue({
          data:
            table === 'tools'
              ? null
              : table === 'agents'
                ? { agent_id: 'thalos', allowed_tools: ['manage_worker'], prohibited_actions: [] }
                : { id: 'exec-1' },
          error: null,
        }),
      };
      return chain;
    });
  });

  it('requires auth for /api/system/workers and exposes all 4 approved scheduled jobs', async () => {
    const unauth = await request(app).get('/api/system/workers');
    expect(unauth.status).toBe(401);

    const res = await request(app)
      .get('/api/system/workers')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('worker');
    expect(Array.isArray(res.body.schedules)).toBe(true);
    const jobTypes = res.body.schedules.map((s: any) => s.job_type);
    expect(jobTypes).toContain('scan_follow_ups');
    expect(jobTypes).toContain('mark_overdue_invoices');
    expect(jobTypes).toContain('monitor_pipeline');
    expect(jobTypes).toContain('expire_approvals');
  });

  it('allows triggering, pausing, and resuming approved jobs while rejecting arbitrary actions/jobs', async () => {
    const badAction = await request(app)
      .post('/api/system/workers/control')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'exec_shell', job_type: 'rm -rf' });
    expect(badAction.status).toBe(400);

    const badJob = await request(app)
      .post('/api/system/workers/control')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'trigger_job', job_type: 'drop_database' });
    expect(badJob.status).toBe(400);

    const triggerRes = await request(app)
      .post('/api/system/workers/control')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'trigger_job', job_type: 'scan_follow_ups' });
    expect(triggerRes.status).toBe(200);
    expect(triggerRes.body.ok).toBe(true);
    expect(triggerRes.body.result.executed).toBe(true);

    const pauseRes = await request(app)
      .post('/api/system/workers/control')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'pause_job', job_type: 'scan_follow_ups' });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.result.enabled).toBe(false);

    const resumeRes = await request(app)
      .post('/api/system/workers/control')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'resume_job', job_type: 'scan_follow_ups' });
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.result.enabled).toBe(true);
  });

  it('allows THALOS agent to inspect and trigger approved automation via manage_worker tool safely', async () => {
    const statusResult = await executeTool({
      tool_id: 'manage_worker',
      agent_id: 'thalos',
      inputs: { action: 'status' },
      user_role: 'founder',
    });
    expect(statusResult.success).toBe(true);
    expect(statusResult.evidence).toContain('Worker status checked');

    const badResult = await executeTool({
      tool_id: 'manage_worker',
      agent_id: 'thalos',
      inputs: { action: 'run_shell_command' },
      user_role: 'founder',
    });
    expect(badResult.success).toBe(false);
    expect(badResult.error).toContain('invalid value');
  });
});
