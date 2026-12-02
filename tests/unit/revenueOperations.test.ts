import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  leadImportService,
  sanitizeSpreadsheetText,
  computeLeadTriage,
} from '../../src/business/leadImportService.js';
import {
  validateAttachmentInput,
  sanitizeFilename,
  verifyMagicBytes,
  attachmentService,
} from '../../src/business/attachmentService.js';
import {
  renderTemplateForLead,
  buildWhatsAppClickToChatUrl,
  extractTemplateVariables,
} from '../../src/business/outreachService.js';
import { CrmService } from '../../src/business/crmService.js';
import {
  getCSVPreview,
  parseAndTriageCSV,
  exportLeadsToCSV,
} from '../../frontend/lib/csvParser.js';
import {
  renderMessageForLead,
  buildWhatsAppClickToChatLink,
  stageBackendToDisplay,
  stageLabelToBackend,
} from '../../frontend/lib/outreachEngine.js';
import {
  EMPTY_LIVE_STATE,
  loadSavedState,
  saveSavedState,
  THALOS_STATE_STORAGE_KEY,
} from '../../frontend/lib/thalos-data.js';

// In-memory stateful Supabase mock for unit tests
function createStatefulSupabaseMock() {
  const tables: Record<string, any[]> = {
    leads: [],
    lead_imports: [],
    lead_activities: [],
    follow_ups: [],
    tasks: [],
    outreach_attachments: [],
    outreach_campaigns: [],
    outreach_messages: [],
    approval_queue: [],
    audit_log: [],
  };
  let seq = 1;

  const makeQuery = (tableName: string) => {
    let rows = [...(tables[tableName] ?? [])];
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const filters: Array<(r: any) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let rangeBounds: [number, number] | null = null;
    let limitN: number | null = null;

    const run = (): { data: any; error: any; count?: number } => {
      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((item) => {
          const rec = {
            id: item.id || `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...item,
          };
          // Simulate unique(phone) on leads
          if (tableName === 'leads' && tables.leads.some((l) => l.phone === rec.phone)) {
            return { __dupError: true };
          }
          tables[tableName].push(rec);
          return rec;
        });
        if (inserted.some((i) => i.__dupError)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        }
        return { data: Array.isArray(payload) ? inserted : inserted[0], error: null };
      }

      if (op === 'update') {
        const matched: any[] = [];
        tables[tableName] = tables[tableName].map((r) => {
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
        tables[tableName] = tables[tableName].filter((r) => !filters.every((f) => f(r)));
        return { data: null, error: null };
      }

      let result = rows.filter((r) => filters.every((f) => f(r)));
      const totalCount = result.length;
      if (orderCol) {
        result.sort((a, b) => {
          const av = a[orderCol!] ?? '';
          const bv = b[orderCol!] ?? '';
          return orderAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
        });
      }
      if (rangeBounds) {
        result = result.slice(rangeBounds[0], rangeBounds[1] + 1);
      } else if (limitN !== null) {
        result = result.slice(0, limitN);
      }
      return { data: result, error: null, count: totalCount };
    };

    const q: any = {
      select: (_cols?: string) => q,
      insert: (data: any) => { op = 'insert'; payload = data; return q; },
      update: (data: any) => { op = 'update'; payload = data; return q; },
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
            const m = p.match(/^([^.]+)\.ilike\.%(.+)%$/);
            if (!m) return false;
            return String(r[m[1]] ?? '').toLowerCase().includes(m[2].toLowerCase());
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
    client: {
      from: (tableName: string) => makeQuery(tableName),
    },
  };
}

let mockDb = createStatefulSupabaseMock();

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => mockDb.client,
}));

vi.mock('../../src/lib/audit.js', () => ({
  audit: vi.fn().mockResolvedValue(undefined),
}));

describe('Revenue Operations & Outreach Engine — Unit Suite', () => {
  beforeEach(() => {
    mockDb = createStatefulSupabaseMock();
  });

  // ── 1. CSV Import, 25 Clinic Leads, Column Mapping, Validation, Dedupe ───
  it('imports 25 clinic leads via CSV, flags invalid rows, detects duplicates, and records history', async () => {
    const clinicRows = Array.from({ length: 25 }, (_, i) => {
      const idx = i + 1;
      const num = String(9825010000 + idx);
      return `"Smile Clinic ${idx}","Dr. Shah ${idx}","${num}","clinic${idx}@example.com","https://clinic${idx}.in","Dental Clinic","Ahmedabad","Follow up flyer"`;
    });
    const csv = [
      'Clinic Title,Doctor Name,Mobile,Email Address,Website URL,Specialty,City,Notes',
      ...clinicRows,
      '"Duplicate Clinic 1","Dr. Shah 1","9825010001","","","Dental Clinic","Ahmedabad","Same phone"',
      '"","Dr. NoName","9825099999","","","Clinic","Surat","Missing name"',
      '"Bad Phone Clinic","Dr. Bad","123","bad-email","","Clinic","Surat","Invalid phone and email"',
    ].join('\n');

    const preview = await leadImportService.previewImport({
      filename: '25-clinics.csv',
      rawText: csv,
      workspaceId: 'ws-a',
    });

    expect(preview.total_rows).toBe(28);
    expect(preview.valid_rows_count).toBe(25);
    expect(preview.duplicates.length).toBe(1);
    expect(preview.invalid_rows.length).toBe(2);
    expect(preview.detected_mapping['Clinic Title']).toBe('name');
    expect(preview.detected_mapping['Doctor Name']).toBe('contact_name');
    expect(preview.detected_mapping['Mobile']).toBe('phone');

    const exec = await leadImportService.executeImport({
      filename: '25-clinics.csv',
      rawText: csv,
      duplicatePolicy: 'skip',
      workspaceId: 'ws-a',
      actor: 'founder',
    });

    expect(exec.imported_count).toBe(25);
    expect(exec.duplicate_count).toBe(1);
    expect(exec.invalid_count).toBe(2);
    expect(exec.status).toBe('partial');

    const history = await leadImportService.listImports('ws-a');
    expect(history.length).toBe(1);
    expect(history[0].imported_count).toBe(25);
  });

  // ── 2. Excel (.xlsx) Import & Column Mapping ─────────────────────────────
  it('parses and imports Excel (.xlsx) workbooks with custom column mapping', async () => {
    const xlsx = await import('xlsx');
    const ws = xlsx.utils.aoa_to_sheet([
      ['Org Label', 'Doctor', 'Cell', 'Town'],
      ['Aura Physio Care', 'Dr. Mehta', '9825011122', 'Ahmedabad'],
      ['Apex Ortho Clinic', 'Dr. Joshi', '9825022233', 'Vadodara'],
    ]);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, 'Clinics');
    const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const preview = await leadImportService.previewImport({
      filename: 'clinics.xlsx',
      buffer: buf,
      customMapping: { 'Org Label': 'name', 'Doctor': 'contact_name', 'Cell': 'phone', 'Town': 'location' },
    });

    expect(preview.file_format).toBe('xlsx');
    expect(preview.valid_rows_count).toBe(2);

    const exec = await leadImportService.executeImport({
      filename: 'clinics.xlsx',
      buffer: buf,
      customMapping: { 'Org Label': 'name', 'Doctor': 'contact_name', 'Cell': 'phone', 'Town': 'location' },
    });
    expect(exec.imported_count).toBe(2);
    expect(mockDb.tables.leads[0].name).toBe('Aura Physio Care');
    expect(mockDb.tables.leads[0].phone).toBe('+919825011122');
  });

  // ── 3. Spreadsheet Formula Sanitization & Duplicate Policy update_existing ──
  it('sanitizes formula injection prefixes and resolves duplicates via update_existing', async () => {
    expect(sanitizeSpreadsheetText('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(sanitizeSpreadsheetText('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");

    const triage = computeLeadTriage({
      name: 'Physio Care Clinic',
      phone: '+919825012345',
      location: 'Ahmedabad',
      industry: 'Physiotherapy Clinic',
    });
    expect(triage.tier).toBe('A');
    expect(triage.score).toBeGreaterThanOrEqual(80);

    await leadImportService.executeImport({
      filename: 'batch1.csv',
      rawText: 'Name,Phone,Notes\n"Care Clinic","9825055566","Initial note"',
    });
    const res2 = await leadImportService.executeImport({
      filename: 'batch2.csv',
      rawText: 'Name,Phone,Notes\n"Care Clinic","9825055566","Updated clinic note"',
      duplicatePolicy: 'update_existing',
    });
    expect(res2.updated_count).toBe(1);
    expect(mockDb.tables.leads[0].notes).toBe('Updated clinic note');
  });

  // ── 4. Attachment Validation (JPG/PNG/WebP/PDF) & Magic Bytes ────────────
  it('validates JPG, PNG, WebP, and PDF magic bytes and rejects spoofed or oversized files', async () => {
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const validWebp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
    const validPdf = Buffer.from('%PDF-1.7\n...');
    const fakePng = Buffer.from('NOT_A_PNG_SCRIPT');

    expect(verifyMagicBytes(validPng, 'image/png')).toBe(true);
    expect(verifyMagicBytes(validJpg, 'image/jpeg')).toBe(true);
    expect(verifyMagicBytes(validWebp, 'image/webp')).toBe(true);
    expect(verifyMagicBytes(validPdf, 'application/pdf')).toBe(true);
    expect(verifyMagicBytes(fakePng, 'image/png')).toBe(false);

    expect(
      validateAttachmentInput({ originalFilename: 'flyer.png', mimeType: 'image/png', buffer: validPng }).valid
    ).toBe(true);
    expect(
      validateAttachmentInput({ originalFilename: 'evil.png', mimeType: 'image/png', buffer: fakePng }).valid
    ).toBe(false);
    expect(
      validateAttachmentInput({ originalFilename: 'script.js', mimeType: 'application/javascript', buffer: validPng }).valid
    ).toBe(false);
    expect(sanitizeFilename('../../etc/clinic flyer?.png')).toBe('clinic_flyer_.png');

    const saved = await attachmentService.saveAttachment({
      originalFilename: 'yugantar-clinic-flyer.png',
      mimeType: 'image/png',
      buffer: validPng,
      workspaceId: 'ws-test-att',
    });
    expect(saved.original_filename).toBe('yugantar-clinic-flyer.png');

    // Cleanup test upload file
    const storedPath = path.resolve(process.cwd(), 'uploads', 'outreach_attachments', 'ws-test-att', String(saved.filename));
    expect(fs.existsSync(storedPath)).toBe(true);
    await attachmentService.deleteAttachment(String(saved.id), 'ws-test-att');
    expect(fs.existsSync(storedPath)).toBe(false);
  });

  // ── 5. Template Variable Substitution & Missing/Unknown Variable Guard ───
  it('substitutes variables accurately and flags missing or unknown variables before sending', () => {
    const body = 'Namaste {{contact_name}}, {{business_name}} in {{city}} can grow with {{service_name}}. {{unknown_var}}';
    expect(extractTemplateVariables(body)).toEqual([
      'contact_name', 'business_name', 'city', 'service_name', 'unknown_var',
    ]);

    const resMissing = renderTemplateForLead(
      body,
      { name: 'Aura Clinic', contact_name: '', location: 'Ahmedabad' },
      { service_name: 'Patient Funnel' }
    );
    expect(resMissing.missingVariables).toContain('contact_name');
    expect(resMissing.missingVariables).toContain('unknown_var');
    expect(resMissing.unknownVariables).toEqual(['unknown_var']);

    const resComplete = renderTemplateForLead(
      'Hi {{contact_name}} at {{business_name}} ({{city}}) - {{service_name}}',
      { name: 'Aura Clinic', contact_name: 'Dr. Shah', location: 'Ahmedabad' },
      { service_name: 'Digital Foundation' }
    );
    expect(resComplete.missingVariables).toEqual([]);
    expect(resComplete.renderedBody).toBe('Hi Dr. Shah at Aura Clinic (Ahmedabad) - Digital Foundation');

    const waUrl = buildWhatsAppClickToChatUrl('9825012345', resComplete.renderedBody);
    expect(waUrl).toContain('https://wa.me/919825012345?text=');
  });

  // ── 6. CRM Bulk Operations, Workspace Isolation & Follow-up Completion ───
  it('enforces workspace isolation, bulk updates, overdue follow-ups, and linked task completion', async () => {
    const crm = new CrmService();
    const l1 = await crm.createLead({ name: 'Clinic A', phone: '9825010101', workspace_id: 'ws-1' });
    const l2 = await crm.createLead({ name: 'Clinic B', phone: '9825020202', workspace_id: 'ws-2' });

    await expect(crm.deleteLead(l2.id, 'ws-1', 'founder')).rejects.toThrow('Workspace isolation');

    const bulk = await crm.bulkUpdateLeads(
      [l1.id, l2.id],
      { stage: 'qualified', priority: 'high', add_tags: ['clinic', 'ahmedabad'] },
      'ws-1',
      'founder'
    );
    expect(bulk.updated_count).toBe(1);
    expect(bulk.leads[0].stage).toBe('qualified');

    const fu = await crm.scheduleFollowUp({
      entity_type: 'lead',
      entity_id: l1.id,
      due_date: '2020-01-01', // past date -> overdue
      reminder_note: 'Follow up on clinic proposal',
      priority: 'urgent',
      create_task: true,
      workspace_id: 'ws-1',
    });
    expect(fu.task_id).toBeTruthy();

    const list = await crm.listFollowUps({ overdue_only: true, workspace_id: 'ws-1' });
    expect(list.overdue_count).toBe(1);
    expect(list.follow_ups[0].is_overdue).toBe(true);

    const completed = await crm.completeFollowUp(fu.follow_up_id, { notes: 'Called doctor', workspace_id: 'ws-1' });
    expect(completed.status).toBe('completed');
    expect(mockDb.tables.tasks.find((t) => t.id === fu.task_id)?.status).toBe('completed');
  });

  // ── 7. Frontend Helpers & State Persistence Check ────────────────────────
  it('validates frontend CSV parser, outreach variable engine, and localStorage state persistence', () => {
    const csv = 'Business Name,Contact Person,Phone,City,Category\n"Aura Clinic","Dr. Patel","9825012345","Ahmedabad","Physio"';
    const preview = getCSVPreview(csv);
    expect(preview.detectedMapping['Business Name']).toBe('company');
    const parsed = parseAndTriageCSV(csv, []);
    expect(parsed.newLeads.length).toBe(1);
    expect(parsed.invalidRows.length).toBe(0);
    expect(exportLeadsToCSV(parsed.newLeads)).toContain('Aura Clinic');

    const rendered = renderMessageForLead(
      'Hi {{contact_name}} from {{business_name}} in {{city}} for {{service_name}}',
      parsed.newLeads[0],
      { service_name: 'Clinic Growth' }
    );
    expect(rendered.missingVariables).toEqual([]);
    expect(buildWhatsAppClickToChatLink('9825012345', rendered.renderedBody)).toContain('https://wa.me/919825012345?text=');
    expect(stageBackendToDisplay('demo_scheduled')).toBe('Demo Scheduled');
    expect(stageLabelToBackend('Demo Scheduled')).toBe('demo_scheduled');

    // Simulate browser localStorage reload persistence
    const memStore: Record<string, string> = {};
    (globalThis as any).window = globalThis;
    (globalThis as any).localStorage = {
      getItem: (k: string) => memStore[k] ?? null,
      setItem: (k: string, v: string) => { memStore[k] = v; },
      removeItem: (k: string) => { delete memStore[k]; },
    };
    const nextState = {
      ...EMPTY_LIVE_STATE,
      leads: [{ id: 'l-1', company: 'Aura Clinic', contact: 'Dr. Patel', source: 'CSV', stage: 'Contacted', value: 25000 }],
    };
    saveSavedState(nextState);
    const reloaded = loadSavedState();
    expect(reloaded.leads.length).toBe(1);
    expect(reloaded.leads[0].company).toBe('Aura Clinic');
    expect(memStore[THALOS_STATE_STORAGE_KEY]).toBeTruthy();
  });
});
