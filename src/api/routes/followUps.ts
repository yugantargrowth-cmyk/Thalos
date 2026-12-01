import { Router } from 'express';
import type { Request, Response } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import { AppError } from '../middleware/errorHandler.js';
import { crmService, VALID_LEAD_PRIORITIES } from '../../business/crmService.js';

const router = Router();

function getWorkspaceId(req: Request): string {
  const raw = req.headers['x-workspace-id'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = (val || 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || 'default';
}

router.get(
  '/',
  query('status').optional().isIn(['pending', 'completed', 'cancelled', 'overdue']),
  query('entity_type').optional().isIn(['lead', 'client', 'task', 'project']),
  query('entity_id').optional().isUUID(),
  query('priority').optional().isIn(VALID_LEAD_PRIORITIES),
  query('overdue_only').optional().isBoolean().toBoolean(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const result = await crmService.listFollowUps({
      status: req.query.status as string | undefined,
      entity_type: req.query.entity_type as string | undefined,
      entity_id: req.query.entity_id as string | undefined,
      priority: req.query.priority as string | undefined,
      overdue_only: Boolean(req.query.overdue_only),
      workspace_id: getWorkspaceId(req),
    });

    res.json(result);
  }
);

router.post(
  '/',
  body('entity_type').isIn(['lead', 'client', 'task', 'project']),
  body('entity_id').isUUID(),
  body('due_date').isISO8601(),
  body('due_time').optional({ nullable: true }).isString(),
  body('reminder_note').isString().trim().isLength({ min: 2, max: 500 }),
  body('reason').optional({ nullable: true }).isString().trim(),
  body('priority').optional().isIn(VALID_LEAD_PRIORITIES),
  body('previous_communication_id').optional({ nullable: true }).isUUID(),
  body('next_action').optional({ nullable: true }).isString().trim(),
  body('assigned_agent').optional({ nullable: true }).isString(),
  body('create_task').optional().isBoolean(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    try {
      const followUp = await crmService.scheduleFollowUp({
        entity_type: req.body.entity_type,
        entity_id: req.body.entity_id,
        due_date: req.body.due_date,
        due_time: req.body.due_time ?? null,
        reminder_note: req.body.reminder_note,
        reason: req.body.reason ?? req.body.reminder_note,
        priority: req.body.priority ?? 'medium',
        previous_communication_id: req.body.previous_communication_id ?? null,
        next_action: req.body.next_action ?? null,
        assigned_agent: req.body.assigned_agent ?? 'hunter',
        create_task: req.body.create_task !== false,
        owner_id: req.auth?.sub ?? 'owner',
        workspace_id: getWorkspaceId(req),
      }, req.auth?.sub ?? 'founder');

      res.status(201).json({ follow_up: followUp });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, msg);
    }
  }
);

router.patch(
  '/:id/complete',
  param('id').isUUID(),
  body('notes').optional().isString().trim(),
  body('next_action').optional({ nullable: true }).isString().trim(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    try {
      const followUp = await crmService.completeFollowUp(
        req.params.id as string,
        {
          notes: req.body?.notes,
          next_action: req.body?.next_action,
          workspace_id: getWorkspaceId(req),
        },
        req.auth?.sub ?? 'founder'
      );
      res.json({ follow_up: followUp });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) throw new AppError(404, msg);
      throw new AppError(400, msg);
    }
  }
);

router.patch(
  '/:id',
  param('id').isUUID(),
  body('due_date').optional().isISO8601(),
  body('priority').optional().isIn(VALID_LEAD_PRIORITIES),
  body('status').optional().isIn(['pending', 'completed', 'cancelled', 'overdue']),
  body('reason').optional({ nullable: true }).isString().trim(),
  body('reminder_note').optional().isString().trim(),
  body('next_action').optional({ nullable: true }).isString().trim(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    try {
      const followUp = await crmService.updateFollowUp(
        req.params.id as string,
        {
          due_date: req.body.due_date,
          due_time: req.body.due_time,
          priority: req.body.priority,
          status: req.body.status,
          reason: req.body.reason,
          reminder_note: req.body.reminder_note,
          next_action: req.body.next_action,
          workspace_id: getWorkspaceId(req),
        },
        req.auth?.sub ?? 'founder'
      );
      res.json({ follow_up: followUp });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) throw new AppError(404, msg);
      throw new AppError(400, msg);
    }
  }
);

export default router;
