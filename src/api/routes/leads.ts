import { Router } from 'express';
import type { Request, Response } from 'express';
import { body, query, param, validationResult } from 'express-validator';
import multer from 'multer';
import { getSupabase } from '../../lib/supabase.js';
import { audit } from '../../lib/audit.js';
import { AppError } from '../middleware/errorHandler.js';
import { uploadLimiter } from '../middleware/rateLimit.js';
import {
  crmService,
  normalisePhone,
  VALID_LEAD_STAGES,
  VALID_LEAD_PRIORITIES,
} from '../../business/crmService.js';
import { reportingService } from '../../business/reportingService.js';
import { getIstDate } from '../../lib/timezone.js';
import { computeLeadTriage, leadImportService, type DuplicatePolicy } from '../../business/leadImportService.js';
import { execute as websiteAuditExecute } from '../../execution/tools/websiteAudit.js';

const router = Router();

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const name = file.originalname.toLowerCase();
    const ok =
      name.endsWith('.csv') ||
      name.endsWith('.tsv') ||
      name.endsWith('.txt') ||
      name.endsWith('.xlsx') ||
      name.endsWith('.xls') ||
      file.mimetype.includes('csv') ||
      file.mimetype.includes('spreadsheet') ||
      file.mimetype.includes('excel') ||
      file.mimetype === 'text/plain';
    if (ok) cb(null, true);
    else cb(new Error(`Unsupported import file type: ${file.originalname}`));
  },
});

function getWorkspaceId(req: Request): string {
  const raw = req.headers['x-workspace-id'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = (val || 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || 'default';
}

// ── List leads (search, filter, sort, pagination) ────────────
router.get(
  '/',
  query('stage').optional().isIn(VALID_LEAD_STAGES),
  query('priority').optional().isIn(VALID_LEAD_PRIORITIES),
  query('tier').optional().isIn(['A', 'B', 'C', 'D']),
  query('location').optional().isString().trim(),
  query('industry').optional().isString().trim(),
  query('tag').optional().isString().trim(),
  query('sort_by').optional().isIn(['created_at', 'score', 'name', 'priority', 'follow_up_date', 'last_contacted_at']),
  query('sort_dir').optional().isIn(['asc', 'desc']),
  query('limit').optional().isInt({ min: 1, max: 200 }).toInt(),
  query('offset').optional().isInt({ min: 0 }).toInt(),
  query('search').optional().isString().trim(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const hasAdvancedFilter = Boolean(
      req.query.priority ||
      req.query.location ||
      req.query.industry ||
      req.query.tag ||
      req.query.tier ||
      req.query.sort_by ||
      req.headers['x-workspace-id']
    );

    const limit = (req.query.limit as unknown as number) ?? 50;
    const offset = (req.query.offset as unknown as number) ?? 0;
    const stage = req.query.stage as string | undefined;
    const search = req.query.search as string | undefined;

    if (hasAdvancedFilter) {
      try {
        const result = await crmService.listLeads({
          stage,
          priority: req.query.priority as string | undefined,
          location: req.query.location as string | undefined,
          industry: req.query.industry as string | undefined,
          tag: req.query.tag as string | undefined,
          tier: req.query.tier as string | undefined,
          search,
          sort_by: (req.query.sort_by as any) ?? 'created_at',
          sort_dir: (req.query.sort_dir as any) ?? 'desc',
          limit,
          offset,
          workspace_id: getWorkspaceId(req),
        });
        res.json({ leads: result.leads, total: result.total, limit, offset });
        return;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new AppError(500, 'Failed to fetch leads', msg);
      }
    }

    const supabase = getSupabase();
    let q = supabase
      .from('leads')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (stage) q = q.eq('stage', stage);
    if (search) q = q.textSearch('name', search, { type: 'websearch' });

    const { data, error, count } = await q;
    if (error) throw new AppError(500, 'Failed to fetch leads', error.message);

    res.json({ leads: data, total: count, limit, offset });
  }
);

// ── Pipeline Report (S08-AC-04) ──────────────────────────────
router.get('/report', async (_req: Request, res: Response): Promise<void> => {
  try {
    const report = await reportingService.getPipelineReport();
    res.json({ report });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new AppError(500, 'Failed to generate pipeline report', msg);
  }
});

// ── Import History ───────────────────────────────────────────
router.get('/imports', async (req: Request, res: Response): Promise<void> => {
  const limit = parseInt(req.query.limit as string, 10) || 25;
  const imports = await leadImportService.listImports(getWorkspaceId(req), limit);
  res.json({ imports });
});

// ── Export Leads CSV ─────────────────────────────────────────
router.get('/export', async (req: Request, res: Response): Promise<void> => {
  const result = await crmService.listLeads({
    stage: req.query.stage as string | undefined,
    location: req.query.location as string | undefined,
    industry: req.query.industry as string | undefined,
    limit: 2000,
    offset: 0,
    workspace_id: getWorkspaceId(req),
  });

  const headers = [
    'Name', 'Contact', 'Phone', 'WhatsApp', 'Email', 'Website',
    'Industry', 'Location', 'Stage', 'Priority', 'Score', 'Tier',
    'Tags', 'Notes', 'Last Contacted', 'Next Follow-up',
  ];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csvRows = [
    headers.join(','),
    ...result.leads.map((l) =>
      [
        esc(l.name),
        esc(l.contact_name),
        esc(l.phone),
        esc(l.whatsapp_number ?? l.phone),
        esc(l.email),
        esc(l.website),
        esc(l.industry),
        esc(l.location),
        esc(l.stage),
        esc(l.priority ?? 'medium'),
        esc(l.score ?? ''),
        esc(l.tier ?? ''),
        esc(Array.isArray(l.tags) ? l.tags.join('|') : ''),
        esc(l.notes),
        esc(l.last_contacted_at),
        esc(l.follow_up_date),
      ].join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="thalos-leads-${getIstDate()}.csv"`);
  res.send(csvRows.join('\n'));
});

// ── Preview CSV / Excel Import ───────────────────────────────
router.post(
  '/import/preview',
  uploadLimiter,
  importUpload.single('file'),
  async (req: Request, res: Response): Promise<void> => {
    const filename = req.file?.originalname || req.body?.filename || 'leads.csv';
    const rawText = req.body?.raw_text as string | undefined;
    let customMapping: Record<string, string> | undefined;

    if (req.body?.column_mapping) {
      try {
        customMapping = typeof req.body.column_mapping === 'string'
          ? JSON.parse(req.body.column_mapping)
          : req.body.column_mapping;
      } catch {
        res.status(400).json({ error: 'Invalid column_mapping JSON' });
        return;
      }
    }

    if (!req.file?.buffer && !rawText?.trim()) {
      res.status(400).json({ error: 'Provide either a CSV/Excel file or raw_text' });
      return;
    }

    const preview = await leadImportService.previewImport({
      filename,
      buffer: req.file?.buffer,
      rawText,
      customMapping,
      workspaceId: getWorkspaceId(req),
    });

    res.json({ preview });
  }
);

// ── Bulk Lead Operations ─────────────────────────────────────
router.post(
  '/bulk',
  body('lead_ids').isArray({ min: 1, max: 200 }),
  body('stage').optional().isIn(VALID_LEAD_STAGES),
  body('priority').optional().isIn(VALID_LEAD_PRIORITIES),
  body('add_tags').optional().isArray(),
  body('remove_tags').optional().isArray(),
  body('assigned_agent').optional().isString(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const result = await crmService.bulkUpdateLeads(
      req.body.lead_ids,
      {
        stage: req.body.stage,
        priority: req.body.priority,
        add_tags: req.body.add_tags,
        remove_tags: req.body.remove_tags,
        assigned_agent: req.body.assigned_agent,
      },
      getWorkspaceId(req),
      req.auth?.sub ?? 'founder'
    );

    res.json(result);
  }
);

// ── Get single lead with activities, outreach & follow-ups ───
router.get(
  '/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }

    const supabase = getSupabase();
    const workspaceId = getWorkspaceId(req);
    const { data: lead, error } = await supabase
      .from('leads')
      .select('*')
      .eq('id', req.params.id)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !lead) throw new AppError(404, 'Lead not found');

    const [activitiesRes, followUpsRes, outreachRes] = await Promise.all([
      supabase
        .from('lead_activities')
        .select('*')
        .eq('lead_id', req.params.id)
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('follow_ups')
        .select('*')
        .eq('entity_type', 'lead')
        .eq('entity_id', req.params.id)
        .order('due_date', { ascending: true }),
      supabase
        .from('outreach_messages')
        .select('*')
        .eq('lead_id', req.params.id)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    res.json({
      lead,
      activities: activitiesRes.data ?? [],
      follow_ups: followUpsRes.data ?? [],
      outreach_messages: outreachRes.data ?? [],
    });
  }
);

// ── Create lead ───────────────────────────────────────────────
router.post(
  '/',
  body('name').isString().trim().isLength({ min: 2, max: 200 }),
  body('phone').optional({ values: 'falsy' }).isString().trim().matches(/^\+?[0-9\s()-]{7,20}$/),
  body('whatsapp_number').optional({ nullable: true }).isString().trim(),
  body('contact_name').optional({ nullable: true }).isString().trim(),
  body('source').optional().isString(),
  body('stage').optional().isIn(VALID_LEAD_STAGES),
  body('priority').optional().isIn(VALID_LEAD_PRIORITIES),
  body('email').optional({ values: 'falsy' }).isEmail().normalizeEmail(),
  body('industry').optional({ nullable: true }).isString().trim(),
  body('location').optional({ nullable: true }).isString().trim(),
  body('website').optional({ values: 'falsy' }).isURL(),
  body('notes').optional({ nullable: true }).isString().trim(),
  body('tags').optional().isArray(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const rawPhone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
    const rawEmail = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawWebsite = typeof req.body.website === 'string' ? req.body.website.trim() : '';

    if (!rawPhone && !rawEmail && !rawWebsite) {
      res.status(400).json({
        error: 'Validation failed',
        details: [{ msg: 'At least one contact channel (phone, email, or website) is required' }],
      });
      return;
    }

    const supabase = getSupabase();
    const normalised = rawPhone ? normalisePhone(rawPhone) : null;

    // Deduplication by phone, email, or website
    if (normalised) {
      const { data: existing } = await supabase
        .from('leads')
        .select('id, name, stage')
        .eq('phone', normalised)
        .maybeSingle();

      if (existing) {
        res.status(409).json({
          error: 'Duplicate phone number',
          existing_lead: { id: existing.id, name: existing.name, stage: existing.stage },
        });
        return;
      }
    } else if (rawEmail) {
      const { data: existingEmail } = await supabase
        .from('leads')
        .select('id, name, stage')
        .ilike('email', rawEmail)
        .maybeSingle();

      if (existingEmail) {
        res.status(409).json({
          error: 'Duplicate email address',
          existing_lead: { id: existingEmail.id, name: existingEmail.name, stage: existingEmail.stage },
        });
        return;
      }
    } else if (rawWebsite) {
      const { data: existingWeb } = await supabase
        .from('leads')
        .select('id, name, stage')
        .ilike('website', rawWebsite)
        .maybeSingle();

      if (existingWeb) {
        res.status(409).json({
          error: 'Duplicate website',
          existing_lead: { id: existingWeb.id, name: existingWeb.name, stage: existingWeb.stage },
        });
        return;
      }
    }

    try {
      const lead = await crmService.createLead({
        name: req.body.name,
        contact_name: req.body.contact_name ?? null,
        phone: normalised,
        whatsapp_number: req.body.whatsapp_number ?? undefined,
        email: rawEmail || null,
        source: req.body.source ?? 'manual',
        stage: req.body.stage ?? 'new',
        priority: req.body.priority ?? 'medium',
        industry: req.body.industry ?? null,
        location: req.body.location ?? null,
        website: rawWebsite || null,
        notes: req.body.notes ?? null,
        tags: req.body.tags,
        estimated_value: req.body.estimated_value ?? null,
        owner_id: req.auth?.sub ?? 'owner',
        workspace_id: getWorkspaceId(req),
      }, req.auth?.sub ?? 'system');

      res.status(201).json({ lead });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(500, 'Failed to create lead', msg);
    }
  }
);

// ── Update lead ───────────────────────────────────────────────
router.patch(
  '/:id',
  param('id').isUUID(),
  body('name').optional().isString().trim().isLength({ min: 2, max: 200 }),
  body('contact_name').optional({ nullable: true }).isString().trim(),
  body('phone').optional().isString().trim(),
  body('whatsapp_number').optional({ nullable: true }).isString().trim(),
  body('email').optional({ values: 'falsy' }).isEmail(),
  body('website').optional({ nullable: true }).isString().trim(),
  body('industry').optional({ nullable: true }).isString().trim(),
  body('location').optional({ nullable: true }).isString().trim(),
  body('stage').optional().isIn(VALID_LEAD_STAGES),
  body('priority').optional().isIn(VALID_LEAD_PRIORITIES),
  body('notes').optional({ nullable: true }).isString().trim(),
  body('next_action').optional({ nullable: true }).isString().trim(),
  body('follow_up_date').optional({ nullable: true }).isISO8601().toDate(),
  body('assigned_agent').optional({ nullable: true }).isString(),
  body('score').optional().isInt({ min: 0, max: 100 }),
  body('estimated_value').optional({ nullable: true }).isNumeric(),
  body('lost_reason').optional({ nullable: true }).isString().trim(),
  body('verified_claims').optional().isObject(),
  body('research_status').optional().isIn(['pending', 'in_progress', 'completed', 'failed']),
  body('tags').optional().isArray(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const supabase = getSupabase();
    const allowedFields = [
      'name', 'contact_name', 'phone', 'whatsapp_number', 'email', 'website',
      'industry', 'location', 'stage', 'priority', 'notes', 'next_action',
      'follow_up_date', 'assigned_agent', 'score', 'score_reasons', 'tier',
      'triage_reasons', 'estimated_value', 'lost_reason', 'verified_claims', 'research_status', 'tags',
    ];
    const updates: Record<string, unknown> = {};
    for (const f of allowedFields) {
      if (req.body[f] !== undefined) updates[f] = req.body[f];
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'No valid fields to update' });
      return;
    }

    try {
      const { lead } = await crmService.updateLead(
        req.params.id as string,
        { ...updates, workspace_id: getWorkspaceId(req) },
        req.auth?.sub ?? 'system'
      );

      // Log stage changes to activity
      if (updates.stage) {
        await supabase.from('lead_activities').insert({
          lead_id: lead.id,
          activity: 'stage_change',
          description: `Stage changed to: ${updates.stage}`,
          agent: req.auth?.sub ?? 'founder',
        });
      }

      res.json({ lead });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) throw new AppError(404, msg);
      throw new AppError(400, 'Failed to update lead', msg);
    }
  }
);

// ── Delete lead (guarded with audit + workspace check) ───────
router.delete(
  '/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }
    try {
      const result = await crmService.deleteLead(
        req.params.id as string,
        getWorkspaceId(req),
        req.auth?.sub ?? 'founder'
      );
      res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) throw new AppError(404, msg);
      if (msg.includes('Workspace isolation')) throw new AppError(403, msg);
      throw new AppError(400, 'Failed to delete lead', msg);
    }
  }
);

// ── Log activity ──────────────────────────────────────────────
router.post(
  '/:id/activities',
  param('id').isUUID(),
  body('activity').isString().isLength({ min: 2, max: 100 }),
  body('description').isString().isLength({ min: 2, max: 2000 }),
  body('agent').optional().isString(),
  body('metadata').optional().isObject(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const supabase = getSupabase();
    const { data: entry, error } = await supabase
      .from('lead_activities')
      .insert({
        lead_id: req.params.id,
        activity: req.body.activity,
        description: req.body.description,
        agent: req.body.agent ?? req.auth?.sub ?? 'founder',
        metadata: req.body.metadata ?? {},
      })
      .select()
      .single();

    if (error || !entry) throw new AppError(500, 'Failed to log activity', error?.message);

    res.status(201).json({ activity: entry });
  }
);

// ── Triage & Score Lead ───────────────────────────────────────
router.post(
  '/:id/triage',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }

    const supabase = getSupabase();
    const workspaceId = getWorkspaceId(req);
    const { data: lead, error } = await supabase
      .from('leads')
      .select('*')
      .eq('id', req.params.id)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !lead) throw new AppError(404, 'Lead not found');

    const triage = computeLeadTriage({
      name: lead.name,
      phone: lead.phone,
      whatsapp_number: lead.whatsapp_number ?? undefined,
      website: lead.website ?? undefined,
      location: lead.location ?? undefined,
      industry: lead.industry ?? undefined,
      email: lead.email ?? undefined,
      notes: lead.notes ?? undefined,
    });

    const priority = triage.tier === 'A' ? 'high' : triage.tier === 'B' ? 'medium' : 'low';
    const { lead: updated } = await crmService.updateLead(
      lead.id,
      {
        score: triage.score,
        tier: triage.tier,
        triage_reasons: triage.reasons,
        score_reasons: triage.reasons,
        priority,
        workspace_id: workspaceId,
      },
      req.auth?.sub ?? 'founder'
    );

    res.json({ lead: updated, triage });
  }
);

// ── Enrich Lead Profile ───────────────────────────────────────
router.post(
  '/:id/enrich',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }

    const supabase = getSupabase();
    const workspaceId = getWorkspaceId(req);
    const { data: lead, error } = await supabase
      .from('leads')
      .select('*')
      .eq('id', req.params.id)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !lead) throw new AppError(404, 'Lead not found');

    const enrichment: Record<string, unknown> = {
      phone_verified_format: Boolean(lead.phone && String(lead.phone).replace(/\D/g, '').length >= 10),
      whatsapp_ready: Boolean((lead.whatsapp_number || lead.phone || '').replace(/\D/g, '').length >= 10),
      has_email: Boolean(lead.email),
      has_website: Boolean(lead.website),
      checked_at: new Date().toISOString(),
    };

    if (lead.website) {
      try {
        const auditResult = await websiteAuditExecute({ url: lead.website });
        enrichment.website_audit = auditResult.output;
        enrichment.website_evidence = auditResult.evidence;
      } catch (err: unknown) {
        enrichment.website_audit_error = err instanceof Error ? err.message : String(err);
      }
    }

    const { lead: updated } = await crmService.updateLead(
      lead.id,
      {
        research_status: 'completed',
        verified_claims: enrichment,
        workspace_id: workspaceId,
      },
      req.auth?.sub ?? 'founder'
    );

    await supabase.from('lead_activities').insert({
      lead_id: lead.id,
      activity: 'lead_enriched',
      description: `Lead profile enriched${lead.website ? ` (website audited: ${lead.website})` : ' (contact & readiness verified)'}`,
      agent: req.auth?.sub ?? 'founder',
      metadata: enrichment,
    });

    res.json({ lead: updated, enrichment });
  }
);

// ── Import leads from CSV/Excel/JSON payload ─────────────────
router.post(
  '/import',
  uploadLimiter,
  importUpload.single('file'),
  async (req: Request, res: Response): Promise<void> => {
    // Support enhanced CSV/Excel/JSON import with mapping & dedupe policy
    if (req.file?.buffer || typeof req.body?.raw_text === 'string') {
      const filename = req.file?.originalname || req.body?.filename || 'leads.csv';
      let customMapping: Record<string, string> | undefined;
      if (req.body?.column_mapping) {
        try {
          customMapping = typeof req.body.column_mapping === 'string'
            ? JSON.parse(req.body.column_mapping)
            : req.body.column_mapping;
        } catch {
          res.status(400).json({ error: 'Invalid column_mapping JSON' });
          return;
        }
      }

      const duplicatePolicy = (req.body?.duplicate_policy as DuplicatePolicy) || 'skip';
      if (!['skip', 'update_existing', 'create_anyway'].includes(duplicatePolicy)) {
        res.status(400).json({ error: 'Invalid duplicate_policy' });
        return;
      }

      const execution = await leadImportService.executeImport({
        filename,
        buffer: req.file?.buffer,
        rawText: req.body?.raw_text,
        customMapping,
        duplicatePolicy,
        workspaceId: getWorkspaceId(req),
        ownerId: req.auth?.sub ?? 'owner',
        actor: req.auth?.sub ?? 'founder',
      });

      res.status(execution.status === 'failed' ? 400 : 207).json({
        results: {
          imported: execution.imported_count,
          updated: execution.updated_count,
          skipped: execution.duplicate_count,
          invalid: execution.invalid_count,
          errors: execution.errors,
        },
        execution,
      });
      return;
    }

    // Backward-compatible legacy JSON array import ({ records: [...] })
    const records = req.body?.records;
    if (!Array.isArray(records) || records.length < 1 || records.length > 500) {
      res.status(400).json({ error: 'Validation failed', details: [{ msg: 'Provide file, raw_text, or records (1-500 items)' }] });
      return;
    }

    for (const r of records) {
      if (!r || typeof r.name !== 'string' || r.name.trim().length < 2 || typeof r.phone !== 'string') {
        res.status(400).json({ error: 'Validation failed', details: [{ msg: 'Each record requires name (>= 2 chars) and phone' }] });
        return;
      }
    }

    const supabase = getSupabase();
    const results = { imported: 0, skipped: 0, errors: [] as string[] };

    for (const r of records as Array<Record<string, string>>) {
      try {
        const phone = normalisePhone(r.phone);
        const { error } = await supabase.from('leads').insert({
          name: r.name,
          phone,
          email: r.email ?? null,
          source: 'import',
          industry: r.industry ?? null,
          location: r.location ?? null,
          notes: r.notes ?? null,
        });
        if (error) {
          if (error.code === '23505') {
            results.skipped++;
          } else {
            results.errors.push(`${r.name}: ${error.message}`);
          }
        } else {
          results.imported++;
        }
      } catch {
        results.errors.push(`${r.name ?? 'unknown'}: unexpected error`);
      }
    }

    await audit({
      event_type: 'leads.bulk_import',
      actor: req.auth?.sub ?? 'system',
      description: `Bulk import: ${results.imported} imported, ${results.skipped} skipped`,
      metadata: results,
    });

    res.status(207).json({ results });
  }
);

export default router;
