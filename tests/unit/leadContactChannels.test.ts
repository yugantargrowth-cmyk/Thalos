import { describe, it, expect, vi, beforeEach } from 'vitest';

const insertedLeads = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === 'leads') {
        return {
          insert: (row: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                const created = { id: `lead-${insertedLeads.length + 1}`, ...row };
                insertedLeads.push(created);
                return { data: created, error: null };
              },
            }),
          }),
          select: () => ({
            eq: async () => ({ data: [], error: null }),
            order: () => ({
              limit: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      return {
        insert: async () => ({ data: null, error: null }),
      };
    },
  }),
}));

vi.mock('../../src/lib/audit.js', () => ({
  audit: vi.fn().mockResolvedValue(undefined),
}));

import { crmService } from '../../src/business/crmService.js';
import { leadImportService } from '../../src/business/leadImportService.js';

describe('Mission 1.4: Lead contact channels (phone optional, email-only & website-only supported)', () => {
  beforeEach(() => {
    insertedLeads.length = 0;
  });

  it('creates an email-only lead when phone is omitted', async () => {
    const lead = await crmService.createLead({
      name: 'Email Only Clinic',
      email: 'founder@emailclinic.in',
      source: 'manual',
    });

    expect(lead.phone).toBeNull();
    expect(lead.email).toBe('founder@emailclinic.in');
  });

  it('creates a website-only lead when phone and email are omitted', async () => {
    const lead = await crmService.createLead({
      name: 'Website Only Dental',
      website: 'https://websitedental.in',
      source: 'scout',
    });

    expect(lead.phone).toBeNull();
    expect(lead.website).toBe('https://websitedental.in');
  });

  it('rejects lead creation when no contact channel is provided', async () => {
    await expect(
      crmService.createLead({ name: 'No Contact Business' })
    ).rejects.toThrow('At least one contact channel (phone, email, or website) is required');
  });

  it('accepts email-only and website-only rows in CSV import preview while rejecting empty-channel rows', async () => {
    const csv = [
      'name,phone,email,website',
      'Email Only Studio,,hello@studio.in,',
      'Website Only Agency,,,https://agency.in',
      'Broken Row,,,',
    ].join('\n');

    const preview = await leadImportService.previewImport({
      filename: 'leads.csv',
      rawText: csv,
    });
    expect(preview.valid_rows_count).toBe(2);
    expect(preview.invalid_rows.length).toBe(1);
    expect(preview.invalid_rows[0].errors[0]).toContain('At least one usable contact channel');
    expect(preview.preview_rows[0][1]).toBe('');
    expect(preview.preview_rows[0][2]).toBe('hello@studio.in');
    expect(preview.preview_rows[1][3]).toBe('https://agency.in');
  });
});
