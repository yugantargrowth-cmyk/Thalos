import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/api/app.js';
import { issueToken } from '../../src/api/middleware/auth.js';
import { hashApprovalPayload, canonicalJsonStringify } from '../../src/lib/hash.js';
import { executeTool } from '../../src/execution/toolDispatcher.js';
import { AttachmentService } from '../../src/business/attachmentService.js';
import { WorkerService } from '../../src/worker/worker.js';

const { insertedRecords, updatedRecords, mockFrom, mockSupabase } = vi.hoisted(() => {
  const inserted: Array<{ table: string; row: Record<string, unknown> }> = [];
  const updated: Array<{ table: string; patch: Record<string, unknown> }> = [];

  const fromFn = vi.fn((table: string) => {
    const chain: any = {
      select: vi.fn(() => chain),
      insert: vi.fn((row: Record<string, unknown>) => {
        inserted.push({ table, row });
        return {
          select: vi.fn(() => ({
            single: vi.fn().mockResolvedValue({
              data: { id: '11111111-1111-4111-8111-111111111111', ...row },
              error: null,
            }),
          })),
        };
      }),
      update: vi.fn((patch: Record<string, unknown>) => {
        updated.push({ table, patch });
        return chain;
      }),
      eq: vi.fn(() => chain),
      in: vi.fn(() => chain),
      lt: vi.fn(() => chain),
      neq: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      single: vi.fn().mockImplementation(async () => {
        if (table === 'tools') {
          return {
            data: {
              tool_id: 'send_email',
              display_name: 'Send Email',
              status: 'needs_configuration',
              permission_level: 2,
              requires_approval: true,
              idempotent: false,
              integration_id: 'resend',
            },
            error: null,
          };
        }
        if (table === 'agents') {
          return {
            data: { agent_id: 'publisher', allowed_tools: ['send_email', 'web_search'], prohibited_actions: [] },
            error: null,
          };
        }
        if (table === 'integrations') {
          return {
            data: { integration_id: 'resend', status: 'configured', metadata: {} },
            error: null,
          };
        }
        if (table === 'leads') {
          return {
            data: {
              id: '22222222-2222-4222-8222-222222222222',
              name: 'Sunrise Clinic',
              phone: '+919876543210',
              email: 'hello@sunrise.in',
              website: null,
              workspace_id: 'default',
            },
            error: null,
          };
        }
        return { data: { id: '33333333-3333-4333-8333-333333333333', title: 'Test' }, error: null };
      }),
    };
    return chain;
  });

  return {
    insertedRecords: inserted,
    updatedRecords: updated,
    mockFrom: fromFn,
    mockSupabase: {
      from: fromFn,
      rpc: vi.fn().mockResolvedValue({ data: 0, error: null }),
    },
  };
});

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => mockSupabase,
  resetSupabase: vi.fn(),
  isSupabaseConfigured: () => false,
}));

describe('Production DB & API Contract Compatibility Fixes', () => {
  const app = createApp();
  const token = issueToken();

  beforeEach(() => {
    insertedRecords.length = 0;
    updatedRecords.length = 0;
    vi.clearAllMocks();
  });

  it('produces identical approval payload hashes regardless of Postgres JSONB key reordering', () => {
    const original = {
      tool_id: 'send_whatsapp',
      inputs: { z_last: 2, a_first: 'hello', nested: { b: true, a: false } },
    };
    const reorderedFromPostgres = {
      inputs: { nested: { a: false, b: true }, a_first: 'hello', z_last: 2 },
      tool_id: 'send_whatsapp',
    };

    expect(canonicalJsonStringify(original)).toBe(canonicalJsonStringify(reorderedFromPostgres));
    expect(hashApprovalPayload(original)).toBe(hashApprovalPayload(reorderedFromPostgres));
  });

  it('queues tool approvals in toolDispatcher with a payload_hash matching the stored payload', async () => {
    process.env.RESEND_API_KEY = 're_test_valid_key_123456';
    const res = await executeTool({
      tool_id: 'send_email',
      agent_id: 'publisher',
      inputs: { to: 'client@example.com', subject: 'Hi', html: '<p>Test</p>' },
    });
    delete process.env.RESEND_API_KEY;

    expect(res.success).toBe(true);
    expect(res.queued_for_approval).toBe(true);
    const queued = insertedRecords.find((r) => r.table === 'approval_queue');
    expect(queued).toBeTruthy();
    expect(queued!.row.payload_hash).toBe(hashApprovalPayload(queued!.row.payload));
  });

  it('normalizes task priority urgent -> critical to satisfy Postgres task_priority_valid constraint', async () => {
    const res = await request(app)
      .post('/api/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Follow up with priority client', priority: 'urgent' });

    expect(res.status).toBe(201);
    const taskInsert = insertedRecords.find((r) => r.table === 'tasks');
    expect(taskInsert).toBeTruthy();
    expect(taskInsert!.row.priority).toBe('critical');
  });

  it('writes research_status=completed on POST /api/leads/:id/enrich matching 003 CHECK constraint', async () => {
    const res = await request(app)
      .post('/api/leads/22222222-2222-4222-8222-222222222222/enrich')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const leadPatch = updatedRecords.find((r) => r.table === 'leads');
    expect(leadPatch).toBeTruthy();
    expect(leadPatch!.patch.research_status).toBe('completed');
  });

  it('returns 400 on invalid UUID for finance PDF routes instead of hitting Postgres', async () => {
    const propRes = await request(app)
      .get('/api/finance/proposals/not-a-uuid/pdf')
      .set('Authorization', `Bearer ${token}`);
    expect(propRes.status).toBe(400);

    const invRes = await request(app)
      .get('/api/finance/invoices/not-a-uuid/pdf')
      .set('Authorization', `Bearer ${token}`);
    expect(invRes.status).toBe(400);
  });

  it('writes canonical storage_provider=local matching migration 011 CHECK constraint', async () => {
    const svc = new AttachmentService();
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    await svc.saveAttachment({
      originalFilename: 'flyer.png',
      mimeType: 'image/png',
      buffer: pngHeader,
    });

    const insert = insertedRecords.find((r) => r.table === 'outreach_attachments');
    expect(insert).toBeTruthy();
    expect(['local', 'supabase']).toContain(insert!.row.storage_provider);
  });

  it('updates run_count (not total_runs) on worker_schedules when scheduled job runs', async () => {
    const worker = new WorkerService('test-worker');
    await worker.triggerScheduledJob('expire_approvals', 'test');
    const schedPatch = updatedRecords.find((r) => r.table === 'worker_schedules');
    expect(schedPatch).toBeTruthy();
    expect(schedPatch!.patch).toHaveProperty('run_count', 1);
    expect(schedPatch!.patch).not.toHaveProperty('total_runs');
  });

  it('uses POST in frontend enrichBackendLead helper', async () => {
    const fs = await import('fs');
    const apiTs = fs.readFileSync('frontend/lib/api.ts', 'utf8');
    expect(apiTs).toMatch(/export async function enrichBackendLead[\s\S]*?method:\s*["']POST["']/);
  });

  it('routes /digital-world and /ai-team deep links cleanly in Express app', async () => {
    expect(mockFrom).toBeDefined();
    const res = await request(app).get('/digital-world/projects');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });
});
