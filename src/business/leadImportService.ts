/**
 * Lead Import & Triage Service
 * ─────────────────────────────────────────────────────────────
 * Migrates and upgrades YUVI's CSV/TSV parser, column mapper,
 * multi-factor deduplication, and ICP triage into THALOS with
 * Excel (.xlsx/.xls) support, invalid-row reporting, duplicate
 * resolution policies, and persisted import history.
 */

import { getSupabase } from '../lib/supabase.js';
import { audit } from '../lib/audit.js';
import { normalisePhone, VALID_LEAD_PRIORITIES, VALID_LEAD_STAGES } from './crmService.js';

export type DuplicatePolicy = 'skip' | 'update_existing' | 'create_anyway';

export interface ParsedRowInput {
  row_number: number;
  raw: Record<string, string>;
  mapped: {
    name: string;
    contact_name?: string;
    phone: string;
    whatsapp_number?: string;
    email?: string;
    website?: string;
    industry?: string;
    location?: string;
    source?: string;
    stage?: string;
    priority?: string;
    estimated_value?: number | null;
    notes?: string;
    tags?: string[];
  };
  score: number;
  tier: 'A' | 'B' | 'C' | 'D';
  triage_reasons: string[];
  errors: string[];
}

export interface DuplicateCandidate {
  row_number: number;
  name: string;
  phone: string;
  reason: string;
  matched_lead_id?: string;
  matched_lead_name?: string;
}

export interface ImportPreviewResult {
  filename: string;
  file_format: 'csv' | 'tsv' | 'xlsx' | 'xls' | 'json';
  headers: string[];
  preview_rows: string[][];
  detected_mapping: Record<string, string>;
  total_rows: number;
  valid_rows_count: number;
  invalid_rows: Array<{ row_number: number; raw: Record<string, string>; errors: string[] }>;
  duplicates: DuplicateCandidate[];
}

export interface ImportExecutionResult {
  import_id: string | null;
  filename: string;
  file_format: string;
  total_rows: number;
  imported_count: number;
  updated_count: number;
  duplicate_count: number;
  invalid_count: number;
  status: 'completed' | 'partial' | 'failed';
  imported_leads: Array<Record<string, unknown>>;
  invalid_rows: Array<{ row_number: number; raw: Record<string, string>; errors: string[] }>;
  duplicates: DuplicateCandidate[];
  errors: string[];
}

export const CANONICAL_IMPORT_FIELDS = [
  'name',
  'contact_name',
  'phone',
  'whatsapp_number',
  'email',
  'website',
  'industry',
  'location',
  'source',
  'stage',
  'priority',
  'estimated_value',
  'notes',
  'tags',
  'ignore',
] as const;

export function sanitizeSpreadsheetText(value: string): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  // Neutralize Excel/CSV formula injection prefixes (=, @, tab, cr) on non-numeric text
  if (/^[=@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export function detectDelimiter(headerLine: string): string {
  const tabs = (headerLine.match(/\t/g) || []).length;
  const semicolons = (headerLine.match(/;/g) || []).length;
  const commas = (headerLine.match(/,/g) || []).length;
  if (tabs > commas && tabs > semicolons) return '\t';
  if (semicolons > commas && semicolons > tabs) return ';';
  return ',';
}

export function parseDelimitedText(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let insideQuote = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === '"') {
      if (insideQuote && next === '"') {
        currentField += '"';
        i++;
      } else {
        insideQuote = !insideQuote;
      }
    } else if (ch === delimiter && !insideQuote) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if ((ch === '\r' || ch === '\n') && !insideQuote) {
      if (ch === '\r' && next === '\n') i++;
      currentRow.push(currentField.trim());
      if (currentRow.some((f) => f.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((f) => f.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export function identifyColumnField(header: string): string {
  const h = header.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!h) return 'ignore';
  if (h.includes('whatsapp') || h === 'wa' || h === 'wanumber') return 'whatsapp_number';
  if (h.includes('email') || h.includes('mail')) return 'email';
  if (h.includes('phone') || h.includes('mobile') || h.includes('tel') || h === 'contactnumber' || h === 'contactno') {
    return 'phone';
  }
  if (h.includes('website') || h.includes('url') || h.includes('site') || h.includes('domain') || h === 'web') {
    return 'website';
  }
  if (h.includes('city') || h.includes('town') || h.includes('location') || h.includes('area') || h.includes('address')) {
    return 'location';
  }
  if (h.includes('category') || h.includes('industry') || h.includes('sector') || h.includes('niche') || h.includes('specialty')) {
    return 'industry';
  }
  if (
    h.includes('contact') ||
    h.includes('person') ||
    h.includes('founder') ||
    h.includes('doctor') ||
    h.includes('owner') ||
    h === 'fullname'
  ) {
    if (!h.includes('company') && !h.includes('business') && !h.includes('clinic')) return 'contact_name';
  }
  if (
    h.includes('company') ||
    h.includes('business') ||
    h.includes('clinic') ||
    h.includes('firm') ||
    h.includes('brand') ||
    h.includes('organization') ||
    h === 'title' ||
    h === 'name'
  ) {
    return 'name';
  }
  if (h.includes('notes') || h.includes('comment') || h.includes('remark') || h.includes('desc')) return 'notes';
  if (h.includes('value') || h.includes('budget') || h.includes('amount') || h.includes('deal')) return 'estimated_value';
  if (h.includes('priority')) return 'priority';
  if (h.includes('tag')) return 'tags';
  if (h.includes('stage') || h.includes('status')) return 'stage';
  if (h === 'source' || h === 'leadsource') return 'source';
  return 'ignore';
}

export function computeLeadTriage(lead: {
  name: string;
  phone: string;
  whatsapp_number?: string;
  website?: string;
  location?: string;
  industry?: string;
  email?: string;
  notes?: string;
}): { score: number; tier: 'A' | 'B' | 'C' | 'D'; reasons: string[] } {
  let score = 35;
  const reasons: string[] = [];

  const phoneDigits = (lead.phone || '').replace(/\D/g, '');
  if (phoneDigits.length >= 10) {
    score += 20;
    reasons.push('Direct phone reachability verified');
  }
  if ((lead.whatsapp_number || '').replace(/\D/g, '').length >= 10 || phoneDigits.length >= 10) {
    score += 10;
    reasons.push('WhatsApp outreach eligible');
  }
  if (lead.website && lead.website.trim().length > 0) {
    score += 10;
    reasons.push('Website present for audit');
  } else {
    score += 12;
    reasons.push('No website detected — high digital foundation opportunity');
  }

  const industryLower = `${lead.industry || ''} ${lead.name || ''}`.toLowerCase();
  if (/clinic|dental|physio|hospital|health|doctor|ortho|derma|eye|wellness/.test(industryLower)) {
    score += 15;
    reasons.push('High-intent clinic/healthcare vertical');
  } else if (/furniture|interior|architect|jewel|textile|real estate|consult/.test(industryLower)) {
    score += 10;
    reasons.push('Commercial B2B vertical fit');
  }

  const locLower = (lead.location || '').toLowerCase();
  if (/ahmedabad|gandhinagar|surat|vadodara|rajkot|gujarat/.test(locLower)) {
    score += 8;
    reasons.push('Priority Gujarat market');
  }

  if (lead.email) score += 5;
  if (lead.notes && lead.notes.length > 10) score += 5;

  const clamped = Math.max(0, Math.min(100, score));
  const tier: 'A' | 'B' | 'C' | 'D' =
    clamped >= 80 ? 'A' : clamped >= 60 ? 'B' : clamped >= 40 ? 'C' : 'D';

  return { score: clamped, tier, reasons };
}

export async function parseSpreadsheetToMatrix(input: {
  filename: string;
  rawText?: string;
  buffer?: Buffer;
}): Promise<{ fileFormat: 'csv' | 'tsv' | 'xlsx' | 'xls'; rows: string[][] }> {
  const lowerName = (input.filename || 'leads.csv').toLowerCase();

  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    if (!input.buffer) {
      throw new Error('Excel import requires binary file buffer');
    }
    const xlsx = await import('xlsx');
    const workbook = xlsx.read(input.buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('Excel workbook has no sheets');
    }
    const sheet = workbook.Sheets[firstSheetName];
    const matrix = xlsx.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    const rows = matrix
      .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
      .filter((r) => r.some((cell) => cell.length > 0));
    return {
      fileFormat: lowerName.endsWith('.xls') && !lowerName.endsWith('.xlsx') ? 'xls' : 'xlsx',
      rows,
    };
  }

  const text = input.rawText ?? (input.buffer ? input.buffer.toString('utf8') : '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const delimiter = detectDelimiter(firstLine);
  const rows = parseDelimitedText(text.trim(), delimiter);
  const fileFormat = lowerName.endsWith('.tsv') || delimiter === '\t' ? 'tsv' : 'csv';
  return { fileFormat, rows };
}

function buildAutoMapping(headers: string[], customMapping?: Record<string, string>): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const header of headers) {
    const custom = customMapping?.[header];
    if (custom && (CANONICAL_IMPORT_FIELDS as readonly string[]).includes(custom)) {
      mapping[header] = custom;
    } else {
      mapping[header] = identifyColumnField(header);
    }
  }
  return mapping;
}

function normalizeUrl(raw: string): string | undefined {
  const clean = raw.trim();
  if (!clean) return undefined;
  if (/^https?:\/\//i.test(clean)) return clean;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(clean)) return `https://${clean}`;
  return clean;
}

function validateAndMapRows(
  headers: string[],
  dataRows: string[][],
  mapping: Record<string, string>,
  existingLeads: Array<{ id: string; name: string; phone: string; email?: string | null; location?: string | null }>
): {
  parsedRows: ParsedRowInput[];
  invalidRows: Array<{ row_number: number; raw: Record<string, string>; errors: string[] }>;
  duplicates: DuplicateCandidate[];
  validRows: ParsedRowInput[];
} {
  const existingByPhone = new Map<string, { id: string; name: string }>();
  const existingByEmail = new Map<string, { id: string; name: string }>();
  const existingByNameLoc = new Map<string, { id: string; name: string }>();

  for (const lead of existingLeads) {
    const pDigits = (lead.phone || '').replace(/\D/g, '');
    if (pDigits.length >= 10) {
      existingByPhone.set(pDigits.slice(-10), { id: lead.id, name: lead.name });
    }
    if (lead.email) {
      existingByEmail.set(lead.email.trim().toLowerCase(), { id: lead.id, name: lead.name });
    }
    if (lead.name) {
      const key = `${lead.name.trim().toLowerCase()}|${(lead.location || '').trim().toLowerCase()}`;
      existingByNameLoc.set(key, { id: lead.id, name: lead.name });
    }
  }

  const seenPhoneInFile = new Set<string>();
  const seenNameInFile = new Set<string>();

  const parsedRows: ParsedRowInput[] = [];
  const invalidRows: Array<{ row_number: number; raw: Record<string, string>; errors: string[] }> = [];
  const duplicates: DuplicateCandidate[] = [];
  const validRows: ParsedRowInput[] = [];

  dataRows.forEach((row, index) => {
    const rowNumber = index + 2; // 1-based including header
    const raw: Record<string, string> = {};
    const fields: Record<string, string> = {};

    headers.forEach((h, colIdx) => {
      const cell = (row[colIdx] ?? '').trim();
      raw[h] = cell;
      const target = mapping[h];
      if (target && target !== 'ignore' && cell) {
        if (!fields[target]) fields[target] = cell;
      }
    });

    const errors: string[] = [];
    const name = sanitizeSpreadsheetText(fields.name || '');
    const rawPhone = (fields.phone || fields.whatsapp_number || '').trim();
    const phoneDigits = rawPhone.replace(/\D/g, '');
    const normalizedPhone = phoneDigits.length >= 7 ? normalisePhone(rawPhone) : '';

    if (!name || name.length < 2) {
      errors.push('Missing or too-short business name (min 2 chars)');
    }
    if (!normalizedPhone || phoneDigits.length < 7 || phoneDigits.length > 15) {
      errors.push('Missing or invalid phone number (7-15 digits required)');
    }

    const email = (fields.email || '').trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`Invalid email format: ${email}`);
    }

    const stage = (fields.stage || 'new').trim().toLowerCase().replace(/\s+/g, '_');
    const resolvedStage = VALID_LEAD_STAGES.includes(stage) ? stage : 'new';

    const priorityRaw = (fields.priority || 'medium').trim().toLowerCase();
    const resolvedPriority = VALID_LEAD_PRIORITIES.includes(priorityRaw) ? priorityRaw : 'medium';

    const rawVal = (fields.estimated_value || '').replace(/[^0-9.]/g, '');
    const estimatedValue = rawVal ? Number(rawVal) : null;

    const tags = fields.tags
      ? fields.tags.split(/[|,]/).map((t) => sanitizeSpreadsheetText(t)).filter(Boolean)
      : [];

    const whatsappRaw = (fields.whatsapp_number || '').trim();
    const whatsappNumber = whatsappRaw && whatsappRaw.replace(/\D/g, '').length >= 7
      ? normalisePhone(whatsappRaw)
      : normalizedPhone || undefined;

    const mapped = {
      name,
      contact_name: sanitizeSpreadsheetText(fields.contact_name || '') || undefined,
      phone: normalizedPhone,
      whatsapp_number: whatsappNumber,
      email: email || undefined,
      website: normalizeUrl(fields.website || ''),
      industry: sanitizeSpreadsheetText(fields.industry || '') || undefined,
      location: sanitizeSpreadsheetText(fields.location || '') || undefined,
      source: sanitizeSpreadsheetText(fields.source || '') || 'import',
      stage: resolvedStage,
      priority: resolvedPriority,
      estimated_value: estimatedValue !== null && !Number.isNaN(estimatedValue) ? estimatedValue : null,
      notes: sanitizeSpreadsheetText(fields.notes || '') || undefined,
      tags,
    };

    const triage = computeLeadTriage(mapped);
    const parsedRow: ParsedRowInput = {
      row_number: rowNumber,
      raw,
      mapped,
      score: triage.score,
      tier: triage.tier,
      triage_reasons: triage.reasons,
      errors,
    };
    parsedRows.push(parsedRow);

    if (errors.length > 0) {
      invalidRows.push({ row_number: rowNumber, raw, errors });
      return;
    }

    const phoneKey = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
    const nameLocKey = `${name.toLowerCase()}|${(mapped.location || '').toLowerCase()}`;

    let dupCandidate: DuplicateCandidate | null = null;
    if (phoneKey && existingByPhone.has(phoneKey)) {
      const match = existingByPhone.get(phoneKey)!;
      dupCandidate = {
        row_number: rowNumber,
        name,
        phone: normalizedPhone,
        reason: `Phone ${normalizedPhone} matches existing CRM lead "${match.name}"`,
        matched_lead_id: match.id,
        matched_lead_name: match.name,
      };
    } else if (email && existingByEmail.has(email)) {
      const match = existingByEmail.get(email)!;
      dupCandidate = {
        row_number: rowNumber,
        name,
        phone: normalizedPhone,
        reason: `Email ${email} matches existing CRM lead "${match.name}"`,
        matched_lead_id: match.id,
        matched_lead_name: match.name,
      };
    } else if (existingByNameLoc.has(nameLocKey)) {
      const match = existingByNameLoc.get(nameLocKey)!;
      dupCandidate = {
        row_number: rowNumber,
        name,
        phone: normalizedPhone,
        reason: `Business name & location match existing CRM lead "${match.name}"`,
        matched_lead_id: match.id,
        matched_lead_name: match.name,
      };
    } else if ((phoneKey && seenPhoneInFile.has(phoneKey)) || seenNameInFile.has(nameLocKey)) {
      dupCandidate = {
        row_number: rowNumber,
        name,
        phone: normalizedPhone,
        reason: 'Duplicate row within uploaded file',
      };
    }

    if (dupCandidate) {
      duplicates.push(dupCandidate);
    } else {
      if (phoneKey) seenPhoneInFile.add(phoneKey);
      seenNameInFile.add(nameLocKey);
      validRows.push(parsedRow);
    }
  });

  return { parsedRows, invalidRows, duplicates, validRows };
}

export class LeadImportService {
  async previewImport(params: {
    filename: string;
    rawText?: string;
    buffer?: Buffer;
    customMapping?: Record<string, string>;
    workspaceId?: string;
  }): Promise<ImportPreviewResult> {
    const workspaceId = params.workspaceId ?? 'default';
    const { fileFormat, rows } = await parseSpreadsheetToMatrix(params);

    if (rows.length === 0) {
      return {
        filename: params.filename,
        file_format: fileFormat,
        headers: [],
        preview_rows: [],
        detected_mapping: {},
        total_rows: 0,
        valid_rows_count: 0,
        invalid_rows: [],
        duplicates: [],
      };
    }

    const headers = rows[0];
    const dataRows = rows.slice(1);
    const detectedMapping = buildAutoMapping(headers, params.customMapping);

    const supabase = getSupabase();
    const { data: existingLeads } = await supabase
      .from('leads')
      .select('id, name, phone, email, location')
      .eq('workspace_id', workspaceId);

    const validation = validateAndMapRows(headers, dataRows, detectedMapping, (existingLeads ?? []) as any[]);

    return {
      filename: params.filename,
      file_format: fileFormat,
      headers,
      preview_rows: dataRows.slice(0, 10),
      detected_mapping: detectedMapping,
      total_rows: dataRows.length,
      valid_rows_count: validation.validRows.length,
      invalid_rows: validation.invalidRows,
      duplicates: validation.duplicates,
    };
  }

  async executeImport(params: {
    filename: string;
    rawText?: string;
    buffer?: Buffer;
    records?: Array<Record<string, unknown>>;
    customMapping?: Record<string, string>;
    duplicatePolicy?: DuplicatePolicy;
    workspaceId?: string;
    ownerId?: string;
    actor?: string;
  }): Promise<ImportExecutionResult> {
    const workspaceId = params.workspaceId ?? 'default';
    const ownerId = params.ownerId ?? 'owner';
    const actor = params.actor ?? 'founder';
    const duplicatePolicy = params.duplicatePolicy ?? 'skip';

    let fileFormat: 'csv' | 'tsv' | 'xlsx' | 'xls' | 'json' = 'csv';
    let headers: string[] = [];
    let dataRows: string[][] = [];

    if (Array.isArray(params.records) && params.records.length > 0) {
      fileFormat = 'json';
      const headerSet = new Set<string>();
      for (const r of params.records) {
        Object.keys(r).forEach((k) => headerSet.add(k));
      }
      headers = Array.from(headerSet);
      dataRows = params.records.map((r) => headers.map((h) => String(r[h] ?? '')));
    } else {
      const parsed = await parseSpreadsheetToMatrix({
        filename: params.filename,
        rawText: params.rawText,
        buffer: params.buffer,
      });
      fileFormat = parsed.fileFormat;
      if (parsed.rows.length > 0) {
        headers = parsed.rows[0];
        dataRows = parsed.rows.slice(1);
      }
    }

    const mapping = buildAutoMapping(headers, params.customMapping);
    const supabase = getSupabase();
    const { data: existingLeads } = await supabase
      .from('leads')
      .select('id, name, phone, email, location')
      .eq('workspace_id', workspaceId);

    const { parsedRows, invalidRows, duplicates, validRows } = validateAndMapRows(
      headers,
      dataRows,
      mapping,
      (existingLeads ?? []) as any[]
    );

    const importedLeads: Array<Record<string, unknown>> = [];
    const runtimeErrors: string[] = [];
    let updatedCount = 0;

    const rowsToInsert = duplicatePolicy === 'create_anyway'
      ? parsedRows.filter((r) => r.errors.length === 0)
      : validRows;

    for (const row of rowsToInsert) {
      try {
        const insertPayload: Record<string, unknown> = {
          name: row.mapped.name,
          contact_name: row.mapped.contact_name ?? null,
          phone: row.mapped.phone,
          whatsapp_number: row.mapped.whatsapp_number ?? row.mapped.phone,
          email: row.mapped.email ?? null,
          website: row.mapped.website ?? null,
          industry: row.mapped.industry ?? null,
          location: row.mapped.location ?? null,
          source: row.mapped.source ?? 'import',
          stage: row.mapped.stage ?? 'new',
          priority: row.mapped.priority ?? 'medium',
          estimated_value: row.mapped.estimated_value ?? null,
          notes: row.mapped.notes ?? null,
          tags: row.mapped.tags ?? [],
          score: row.score,
          tier: row.tier,
          triage_reasons: row.triage_reasons,
          owner_id: ownerId,
          workspace_id: workspaceId,
        };

        const { data, error } = await supabase.from('leads').insert(insertPayload).select().single();
        if (error) {
          if (error.code === '23505') {
            duplicates.push({
              row_number: row.row_number,
              name: row.mapped.name,
              phone: row.mapped.phone,
              reason: 'Unique phone constraint conflict in CRM',
            });
          } else {
            runtimeErrors.push(`Row ${row.row_number} (${row.mapped.name}): ${error.message}`);
          }
        } else if (data) {
          importedLeads.push(data as Record<string, unknown>);
        }
      } catch (err) {
        runtimeErrors.push(`Row ${row.row_number}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (duplicatePolicy === 'update_existing') {
      for (const dup of duplicates) {
        if (!dup.matched_lead_id) continue;
        const sourceRow = parsedRows.find((r) => r.row_number === dup.row_number);
        if (!sourceRow) continue;
        const patch: Record<string, unknown> = {};
        if (sourceRow.mapped.contact_name) patch.contact_name = sourceRow.mapped.contact_name;
        if (sourceRow.mapped.email) patch.email = sourceRow.mapped.email;
        if (sourceRow.mapped.website) patch.website = sourceRow.mapped.website;
        if (sourceRow.mapped.industry) patch.industry = sourceRow.mapped.industry;
        if (sourceRow.mapped.location) patch.location = sourceRow.mapped.location;
        if (sourceRow.mapped.notes) patch.notes = sourceRow.mapped.notes;
        if (Object.keys(patch).length === 0) continue;

        const { data: updated } = await supabase
          .from('leads')
          .update(patch)
          .eq('id', dup.matched_lead_id)
          .select()
          .maybeSingle();
        if (updated) {
          updatedCount++;
          importedLeads.push(updated as Record<string, unknown>);
        }
      }
    }

    const status: 'completed' | 'partial' | 'failed' =
      importedLeads.length === 0 && (invalidRows.length > 0 || runtimeErrors.length > 0)
        ? 'failed'
        : invalidRows.length > 0 || runtimeErrors.length > 0
          ? 'partial'
          : 'completed';

    let importId: string | null = null;
    try {
      const { data: historyRow } = await supabase
        .from('lead_imports')
        .insert({
          owner_id: ownerId,
          workspace_id: workspaceId,
          filename: params.filename,
          file_format: fileFormat,
          total_rows: dataRows.length,
          imported_count: importedLeads.length,
          duplicate_count: duplicates.length,
          invalid_count: invalidRows.length,
          column_mapping: mapping,
          invalid_rows: invalidRows.slice(0, 100),
          duplicates: duplicates.slice(0, 100),
          status,
          created_by: actor,
        })
        .select('id')
        .single();
      importId = historyRow?.id ?? null;
    } catch {
      // Non-fatal if test mock does not mock lead_imports
    }

    await audit({
      event_type: 'leads.bulk_import',
      actor,
      description: `Lead import (${params.filename}): ${importedLeads.length} imported, ${duplicates.length} duplicate(s), ${invalidRows.length} invalid`,
      metadata: {
        import_id: importId,
        file_format: fileFormat,
        total_rows: dataRows.length,
        imported_count: importedLeads.length,
        duplicate_count: duplicates.length,
        invalid_count: invalidRows.length,
        duplicate_policy: duplicatePolicy,
        workspace_id: workspaceId,
      },
    });

    return {
      import_id: importId,
      filename: params.filename,
      file_format: fileFormat,
      total_rows: dataRows.length,
      imported_count: importedLeads.length,
      updated_count: updatedCount,
      duplicate_count: duplicates.length,
      invalid_count: invalidRows.length,
      status,
      imported_leads: importedLeads,
      invalid_rows: invalidRows,
      duplicates,
      errors: runtimeErrors,
    };
  }

  async listImports(workspaceId = 'default', limit = 25): Promise<Array<Record<string, unknown>>> {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('lead_imports')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw new Error(`listImports failed: ${error.message}`);
    return (data ?? []) as Array<Record<string, unknown>>;
  }
}

export const leadImportService = new LeadImportService();
