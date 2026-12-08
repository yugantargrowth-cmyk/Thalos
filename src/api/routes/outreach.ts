import { Router } from 'express';
import type { Request, Response } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import multer from 'multer';
import { AppError } from '../middleware/errorHandler.js';
import { uploadLimiter, approvalLimiter } from '../middleware/rateLimit.js';
import {
  attachmentService,
  ALLOWED_ATTACHMENT_MIMES,
  MAX_ATTACHMENT_SIZE_BYTES,
} from '../../business/attachmentService.js';
import {
  outreachService,
  renderTemplateForLead,
  buildWhatsAppClickToChatUrl,
} from '../../business/outreachService.js';

const router = Router();

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_ATTACHMENT_MIMES.includes(file.mimetype as any)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}. Allowed: JPG/JPEG, PNG, WebP, PDF.`));
    }
  },
});

function getWorkspaceId(req: Request): string {
  const raw = req.headers['x-workspace-id'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = (val || 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || 'default';
}

// ── Message Templates ─────────────────────────────────────────
router.get('/templates', async (req: Request, res: Response): Promise<void> => {
  const templates = await outreachService.listTemplates(getWorkspaceId(req));
  res.json({ templates });
});

router.post(
  '/templates',
  body('name').isString().trim().isLength({ min: 2, max: 160 }),
  body('body').isString().trim().isLength({ min: 5, max: 5000 }),
  body('category').optional().isIn(['clinic_outreach', 'follow_up', 'proposal_nudge', 'demo_invite', 'general', 'custom']),
  body('channel').optional().isIn(['whatsapp', 'email']),
  body('subject').optional({ nullable: true }).isString().trim(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const template = await outreachService.createTemplate({
      name: req.body.name,
      category: req.body.category,
      channel: req.body.channel,
      subject: req.body.subject,
      body: req.body.body,
      workspaceId: getWorkspaceId(req),
      ownerId: req.auth?.sub ?? 'owner',
      actor: req.auth?.sub ?? 'founder',
    });
    res.status(201).json({ template });
  }
);

router.delete(
  '/templates/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid template ID' });
      return;
    }
    try {
      await outreachService.deleteTemplate(req.params.id as string, getWorkspaceId(req));
      res.json({ deleted: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) throw new AppError(404, msg);
      if (msg.includes('Workspace isolation')) throw new AppError(403, msg);
      throw new AppError(400, msg);
    }
  }
);

// ── Attachments (Flyer Images & Documents) ────────────────────
router.get('/attachments', async (req: Request, res: Response): Promise<void> => {
  const attachments = await attachmentService.listAttachments(getWorkspaceId(req));
  res.json({ attachments });
});

router.post(
  '/attachments',
  uploadLimiter,
  attachmentUpload.single('file'),
  body('category').optional().isIn(['flyer', 'brochure', 'document']),
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: 'No attachment file uploaded' });
      return;
    }

    try {
      const attachment = await attachmentService.saveAttachment({
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
        buffer: req.file.buffer,
        category: req.body?.category,
        workspaceId: getWorkspaceId(req),
        ownerId: req.auth?.sub ?? 'owner',
        actor: req.auth?.sub ?? 'founder',
      });
      res.status(201).json({ attachment });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

router.get(
  '/attachments/:id/file',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid attachment ID' });
      return;
    }
    try {
      const { attachment, buffer } = await attachmentService.readAttachmentFile(
        req.params.id as string,
        getWorkspaceId(req)
      );
      res.setHeader('Content-Type', String(attachment.mime_type));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `inline; filename="${String(attachment.original_filename)}"`);
      res.send(buffer);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(404, msg);
    }
  }
);

router.delete(
  '/attachments/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid attachment ID' });
      return;
    }
    try {
      await attachmentService.deleteAttachment(req.params.id as string, getWorkspaceId(req), req.auth?.sub ?? 'founder');
      res.json({ deleted: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(404, msg);
    }
  }
);

// ── Campaigns ─────────────────────────────────────────────────
router.get('/campaigns', async (req: Request, res: Response): Promise<void> => {
  const campaigns = await outreachService.listCampaigns(getWorkspaceId(req));
  res.json({ campaigns });
});

router.post(
  '/campaigns',
  body('name').isString().trim().isLength({ min: 2, max: 200 }),
  body('description').optional({ nullable: true }).isString().trim(),
  body('channel').optional().isIn(['whatsapp', 'email']),
  body('template_id').optional({ nullable: true }).isUUID(),
  body('attachment_id').optional({ nullable: true }).isUUID(),
  body('filters').optional().isObject(),
  body('recipient_lead_ids').optional().isArray(),
  body('scheduled_for').optional({ nullable: true }).isISO8601(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const campaign = await outreachService.createCampaign({
      name: req.body.name,
      description: req.body.description,
      channel: req.body.channel,
      templateId: req.body.template_id,
      attachmentId: req.body.attachment_id,
      filters: req.body.filters,
      recipientLeadIds: req.body.recipient_lead_ids,
      scheduledFor: req.body.scheduled_for,
      workspaceId: getWorkspaceId(req),
      ownerId: req.auth?.sub ?? 'owner',
      actor: req.auth?.sub ?? 'founder',
    });

    res.status(201).json({ campaign });
  }
);

router.get(
  '/campaigns/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    try {
      const detail = await outreachService.getCampaignDetail(req.params.id as string, getWorkspaceId(req));
      res.json(detail);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(404, msg);
    }
  }
);

// ── Message Preview & Composition ─────────────────────────────
router.post(
  '/messages/preview',
  body('raw_body').isString().trim().isLength({ min: 1, max: 5000 }),
  body('lead').isObject(),
  body('custom_variables').optional().isObject(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }
    const preview = renderTemplateForLead(
      req.body.raw_body,
      req.body.lead,
      req.body.custom_variables || {}
    );
    const phone = String(req.body.lead.whatsapp_number || req.body.lead.phone || '');
    const waLink = phone ? buildWhatsAppClickToChatUrl(phone, preview.renderedBody) : null;
    res.json({ preview: { ...preview, wa_link: waLink } });
  }
);

router.get(
  '/messages',
  query('lead_id').optional().isUUID(),
  query('campaign_id').optional().isUUID(),
  query('status').optional().isString(),
  async (req: Request, res: Response): Promise<void> => {
    const messages = await outreachService.listMessages(
      {
        leadId: req.query.lead_id as string | undefined,
        campaignId: req.query.campaign_id as string | undefined,
        status: req.query.status as string | undefined,
      },
      getWorkspaceId(req)
    );
    res.json({ messages });
  }
);

router.post(
  '/messages/compose',
  body('lead_ids').isArray({ min: 1, max: 100 }),
  body('raw_body').isString().trim().isLength({ min: 1, max: 5000 }),
  body('channel').optional().isIn(['whatsapp', 'email']),
  body('campaign_id').optional({ nullable: true }).isUUID(),
  body('template_id').optional({ nullable: true }).isUUID(),
  body('attachment_id').optional({ nullable: true }).isUUID(),
  body('subject').optional({ nullable: true }).isString(),
  body('custom_variables').optional().isObject(),
  body('scheduled_for').optional({ nullable: true }).isISO8601(),
  body('submit_for_approval').optional().isBoolean(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    try {
      const result = await outreachService.composeMessages({
        leadIds: req.body.lead_ids,
        rawBody: req.body.raw_body,
        subject: req.body.subject,
        channel: req.body.channel,
        campaignId: req.body.campaign_id,
        templateId: req.body.template_id,
        attachmentId: req.body.attachment_id,
        customVariables: req.body.custom_variables,
        scheduledFor: req.body.scheduled_for,
        submitForApproval: req.body.submit_for_approval,
        workspaceId: getWorkspaceId(req),
        ownerId: req.auth?.sub ?? 'owner',
        actor: req.auth?.sub ?? 'founder',
      });
      res.status(201).json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

router.patch(
  '/messages/:id',
  param('id').isUUID(),
  body('raw_body').optional().isString().trim(),
  body('subject').optional({ nullable: true }).isString().trim(),
  body('attachment_id').optional({ nullable: true }).isUUID(),
  body('scheduled_for').optional({ nullable: true }).isISO8601(),
  body('custom_variables').optional().isObject(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }
    try {
      const message = await outreachService.updateMessageDraft(
        req.params.id as string,
        {
          rawBody: req.body.raw_body,
          subject: req.body.subject,
          attachmentId: req.body.attachment_id,
          scheduledFor: req.body.scheduled_for,
          customVariables: req.body.custom_variables,
        },
        getWorkspaceId(req)
      );
      res.json({ message });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

// ── Approval & Truthful Dispatch Actions ──────────────────────
router.post(
  '/messages/:id/submit-approval',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid message ID', details: errors.array() });
      return;
    }
    try {
      const message = await outreachService.submitMessageForApproval(
        req.params.id as string,
        getWorkspaceId(req),
        req.auth?.sub ?? 'founder'
      );
      res.json({ message });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

router.post(
  '/messages/:id/approve',
  approvalLimiter,
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid message ID', details: errors.array() });
      return;
    }
    try {
      const message = await outreachService.approveMessage(
        req.params.id as string,
        getWorkspaceId(req),
        req.auth?.sub ?? 'founder'
      );
      res.json({ message });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

router.post(
  '/messages/:id/open-whatsapp',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid message ID', details: errors.array() });
      return;
    }
    try {
      const result = await outreachService.openWhatsApp(
        req.params.id as string,
        getWorkspaceId(req),
        req.auth?.sub ?? 'founder'
      );
      res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

router.post(
  '/messages/:id/mark-contacted',
  param('id').isUUID(),
  body('notes').optional().isString().trim(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }
    try {
      const message = await outreachService.markContacted(
        req.params.id as string,
        req.body?.notes ?? '',
        getWorkspaceId(req),
        req.auth?.sub ?? 'founder'
      );
      res.json({ message });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

router.post(
  '/messages/:id/record-response',
  param('id').isUUID(),
  body('response_status').isIn(['interested', 'later', 'not_interested', 'wrong_number', 'opt_out', 'replied']),
  body('response_text').optional({ nullable: true }).isString().trim(),
  body('next_action').optional({ nullable: true }).isString().trim(),
  body('follow_up_date').optional({ nullable: true }).isISO8601(),
  body('follow_up_reason').optional({ nullable: true }).isString().trim(),
  body('follow_up_priority').optional().isIn(['low', 'medium', 'high', 'urgent']),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }
    try {
      const result = await outreachService.recordResponse(
        req.params.id as string,
        {
          responseStatus: req.body.response_status,
          responseText: req.body.response_text,
          nextAction: req.body.next_action,
          followUpDate: req.body.follow_up_date,
          followUpReason: req.body.follow_up_reason,
          followUpPriority: req.body.follow_up_priority,
        },
        getWorkspaceId(req),
        req.auth?.sub ?? 'founder'
      );
      res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

// ── Communication History ─────────────────────────────────────
router.get(
  '/history',
  query('lead_id').optional().isUUID(),
  query('campaign_id').optional().isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const history = await outreachService.getCommunicationHistory(
      {
        leadId: req.query.lead_id as string | undefined,
        campaignId: req.query.campaign_id as string | undefined,
      },
      getWorkspaceId(req)
    );
    res.json({ history });
  }
);

export default router;
