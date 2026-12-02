import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { createApp } from '../../src/api/app.js';
import { issueToken } from '../../src/api/middleware/auth.js';

function createStatefulApiSupabaseMock() {
  const tables: Record<string, any[]> = {
    leads: [],
    lead_imports: [],
    lead_activities: [],
    follow_ups: [],
    tasks: [],
    outreach_attachments: [],
    outreach_campaigns: [],
    outreach_messages: [
    ],
    message_templates: [
      {
        id: '10000000-0000-4000-8000-000000000001',
        name: 'Clinic Flyer Intro',
        category: 'clinic_outreach',
        channel: 'whatsapp',
        body: 'Namaste {{contact_name}}, {{business_name}} in {{city}} - {{service_name}}',
        variables: ['contact_name', 'business_name', 'city', 'service_name'],
        is_system: true,
        workspace_id: 'default',
      },
    ],
    approval_queue: [],
    audit_log: [],
  };
  let seq = 1;

  const makeQuery = (tableName: string) => {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const filters: Array<(r: any) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let rangeBounds: [number, number] | null = null;
    let limitN: number | null = null;

    const run = (): { data: any; error: any; count?: number } => {
      const source = tables[tableName] ?? [];
      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted: any[] = [];
        for (const item of items) {
          const rec = {
            id: item.id || `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...item,
          };
          if (tableName === 'leads' && tables.leads.some((l) => l.phone === rec.phone)) {
            return { data: null, error: { code: '23505', message: 'Duplicate phone' } };
          }
          tables[tableName].push(rec);
          inserted.push(rec);
        }
        return { data: Array.isArray(payload) ? inserted : inserted[0], error: null };
      }

      if (op === 'update') {
        const matched: any[] = [];
        tables[tableName] = source.map((r) => {
          if (filters.every((f) => f(r))) {
            const updated = { ...r, ...payload, updated_at: new Date().toISOString() };
            matched.push(updated);
            return updated;
          }
          return r;
        });
        return { data: matched, error: null };
      }

      if (op === 'delete') {
        tables[tableName] = source.filter((r) => !filters.every((f) => f(r)));
        return { data: null, error: null };
      }

      let result = source.filter((r) => filters.every((f) => f(r)));
      const count = result.length;
      if (orderCol) {
        result.sort((a, b) => {
          const av = a[orderCol!] ?? '';
          const bv = b[orderCol!] ?? '';
          return orderAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
        });
      }
      if (rangeBounds) result = result.slice(rangeBounds[0], rangeBounds[1] + 1);
      else if (limitN !== null) result = result.slice(0, limitN);
      return { data: result, error: null, count };
    };

    const q: any = {
      select: () => q,
      insert: (d: any) => { op = 'insert'; payload = d; return q; },
      update: (d: any) => { op = 'update'; payload = d; return q; },
      delete: () => { op = 'delete'; return q; },
      eq: (col: string, val: any) => { filters.push((r) => r[col] === val); return q; },
      neq: (col: string, val: any) => { filters.push((r) => r[col] !== val); return q; },
      in: (col: string, vals: any[]) => { filters.push((r) => vals.includes(r[col])); return q; },
      ilike: (col: string, pat: string) => {
        const needle = pat.replace(/%/g, '').toLowerCase();
        filters.push((r) => String(r[col] ?? '').toLowerCase().includes(needle));
        return q;
      },
      contains: (col: string, vals: any[]) => {
        filters.push((r) => Array.isArray(r[col]) && vals.every((v) => r[col].includes(v)));
        return q;
      },
      or: (expr: string) => {
        const parts = expr.split(',');
        filters.push((r) =>
          parts.some((p) => {
            if (p.includes('.eq.')) {
              const [c, v] = p.split('.eq.');
              return String(r[c]) === v;
            }
            const m = p.match(/^([^.]+)\.ilike\.%(.+)%$/);
            if (m) return String(r[m[1]] ?? '').toLowerCase().includes(m[2].toLowerCase());
            return false;
          })
        );
        return q;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return q;
      },
      range: (from: number, to: number) => { rangeBounds = [from, to]; return q; },
      limit: (n: number) => { limitN = n; return q; },
      single: async () => {
        const res = run();
        if (res.error) return res;
        const row = Array.isArray(res.data) ? res.data[0] : res.data;
        if (!row) return { data: null, error: { message: 'Not found' } };
        return { data: row, error: null };
      },
      maybeSingle: async () => {
        const res = run();
        if (res.error) return res;
        const row = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
        return { data: row, error: null };
      },
      then: (resolve: any) => Promise.resolve(run()).then(resolve),
    };
    return q;
  };

  return {
    tables,
    client: { from: (t: string) => makeQuery(t) },
  };
}

let apiMockDb = createStatefulApiSupabaseMock();

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => apiMockDb.client,
}));

vi.mock('../../src/lib/audit.js', () => ({
  audit: vi.fn().mockResolvedValue(undefined),
}));

describe('Revenue Operations & Outreach Engine — Full API & E2E Flow', () => {
  const app = createApp();
  const token = issueToken();

  beforeEach(() => {
    apiMockDb = createStatefulApiSupabaseMock();
  });

  it('requires authentication on all revenue operations endpoints', async () => {
    const r1 = await request(app).get('/api/outreach/campaigns');
    const r2 = await request(app).get('/api/follow-ups');
    const r3 = await request(app).post('/api/leads/import/preview').send({ raw_text: 'a,b' });
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
  });

  it('completes the full 25-clinic CSV -> flyer attach -> compose -> approve -> WhatsApp -> reply -> follow-up flow', async () => {
    const ws = 'ws-e2e-test';
    const clinicLines = Array.from({ length: 25 }, (_, i) => {
      const idx = i + 1;
      return `"Smile Clinic ${idx}","Dr. Patel ${idx}","9825020${String(idx).padStart(3, '0')}","Ahmedabad","Dental Clinic"`;
    });
    const csv = ['Business Name,Contact,Phone,Location,Industry', ...clinicLines].join('\n');

    // 1. Preview & Import 25 clinic leads
    const previewRes = await request(app)
      .post('/api/leads/import/preview')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .send({ filename: 'clinics-25.csv', raw_text: csv });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.preview.valid_rows_count).toBe(25);

    const importRes = await request(app)
      .post('/api/leads/import')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .send({ filename: 'clinics-25.csv', raw_text: csv, duplicate_policy: 'skip' });
    expect(importRes.status).toBe(207);
    expect(importRes.body.results.imported).toBe(25);

    // 2. Query & Filter CRM leads
    const listRes = await request(app)
      .get('/api/leads?location=Ahmedabad&limit=10&offset=0&sort_by=name&sort_dir=asc')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
    expect(listRes.status).toBe(200);
    expect(listRes.body.total).toBe(25);
    expect(listRes.body.leads.length).toBe(10);

    // Verify workspace isolation: different workspace sees 0 leads
    const isoRes = await request(app)
      .get('/api/leads')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', 'other-ws');
    expect(isoRes.status).toBe(200);
    expect(isoRes.body.total).toBe(0);

    const targetLeads = listRes.body.leads.slice(0, 2);
    const targetLeadIds = targetLeads.map((l: any) => l.id);

    // 3. Upload clinic outreach flyer PNG & reject invalid binary
    const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
    const attRes = await request(app)
      .post('/api/outreach/attachments')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .field('category', 'flyer')
      .attach('file', pngBuffer, { filename: 'clinic-flyer.png', contentType: 'image/png' });
    expect(attRes.status).toBe(201);
    const attachmentId = attRes.body.attachment.id;

    const badAttRes = await request(app)
      .post('/api/outreach/attachments')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .attach('file', Buffer.from('not-an-image'), { filename: 'bad.png', contentType: 'image/png' });
    expect(badAttRes.status).toBe(400);

    const fileFetch = await request(app)
      .get(`/api/outreach/attachments/${attachmentId}/file`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
    expect(fileFetch.status).toBe(200);
    expect(fileFetch.headers['content-type']).toMatch(/image\/png/);

    // 4. Create campaign & compose personalized messages with approval gate
    const campRes = await request(app)
      .post('/api/outreach/campaigns')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .send({
        name: 'Ahmedabad Clinic Flyer Push',
        channel: 'whatsapp',
        attachment_id: attachmentId,
        recipient_lead_ids: targetLeadIds,
      });
    expect(campRes.status).toBe(201);
    const campaignId = campRes.body.campaign.id;

    const composeRes = await request(app)
      .post('/api/outreach/messages/compose')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .send({
        lead_ids: targetLeadIds,
        campaign_id: campaignId,
        attachment_id: attachmentId,
        channel: 'whatsapp',
        raw_body: 'Namaste {{contact_name}}, {{business_name}} in {{city}} - {{service_name}}',
        custom_variables: { service_name: 'Patient Funnel' },
        submit_for_approval: true,
      });
    expect(composeRes.status).toBe(201);
    expect(composeRes.body.messages.length).toBe(2);
    const msgId = composeRes.body.messages[0].id;
    expect(composeRes.body.messages[0].status).toBe('pending_approval');

    // 5. Cannot open WhatsApp before approval!
    const blockedWa = await request(app)
      .post(`/api/outreach/messages/${msgId}/open-whatsapp`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
    expect(blockedWa.status).toBe(400);

    // 6. Approve -> Open WhatsApp (truthful: NOT contacted yet) -> Mark Contacted
    const approveRes = await request(app)
      .post(`/api/outreach/messages/${msgId}/approve`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.message.status).toBe('approved');

    const waOpenRes = await request(app)
      .post(`/api/outreach/messages/${msgId}/open-whatsapp`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
    expect(waOpenRes.status).toBe(200);
    expect(waOpenRes.body.user_initiated).toBe(true);
    expect(waOpenRes.body.delivery_status).toBe('user_opened_chat');
    expect(waOpenRes.body.wa_link).toContain('https://wa.me/91');

    // Lead stage must STILL be 'new' until explicit Mark Contacted
    const leadBeforeConfirm = apiMockDb.tables.leads.find((l) => l.id === composeRes.body.messages[0].lead_id);
    expect(leadBeforeConfirm.stage).toBe('new');

    const confirmRes = await request(app)
      .post(`/api/outreach/messages/${msgId}/mark-contacted`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .send({ notes: 'Sent flyer and message in WhatsApp Desktop' });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.message.delivery_status).toBe('user_confirmed_sent');

    // 7. Record Response + Auto-Schedule Follow-up -> Complete Follow-up -> Inspect History
    const replyRes = await request(app)
      .post(`/api/outreach/messages/${msgId}/record-response`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .send({
        response_status: 'interested',
        response_text: 'Dr. Patel wants a demo on Friday',
        next_action: 'Confirm 4 PM demo slot',
        follow_up_date: '2026-12-05',
        follow_up_priority: 'high',
      });
    expect(replyRes.status).toBe(200);
    expect(replyRes.body.message.response_status).toBe('interested');
    expect(replyRes.body.follow_up.follow_up_id).toBeTruthy();

    const fuList = await request(app)
      .get('/api/follow-ups?status=pending')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
    expect(fuList.status).toBe(200);
    expect(fuList.body.follow_ups.length).toBe(1);

    const fuComplete = await request(app)
      .patch(`/api/follow-ups/${replyRes.body.follow_up.follow_up_id}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws)
      .send({ notes: 'Demo confirmed' });
    expect(fuComplete.status).toBe(200);
    expect(fuComplete.body.follow_up.status).toBe('completed');

    const historyRes = await request(app)
      .get('/api/outreach/history')
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.history.length).toBe(2);
    expect(historyRes.body.history.some((h: any) => h.attachment?.original_filename === 'clinic-flyer.png')).toBe(true);

    // Cleanup uploaded file on disk
    await request(app)
      .delete(`/api/outreach/attachments/${attachmentId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-workspace-id', ws);
  });

  it('verifies static frontend export routes in public/ stay synchronized with THALOS Revenue workspaces', () => {
    const publicDir = path.resolve(process.cwd(), 'public');
    const requiredRoutes = [
      'revenue/lead-crm.html',
      'revenue/lead-details.html',
      'revenue/outreach-studio.html',
      'revenue/communication-centre.html',
      'revenue/sales-pipeline.html',
    ];
    for (const rel of requiredRoutes) {
      expect(fs.existsSync(path.join(publicDir, rel))).toBe(true);
    }
  });
});
