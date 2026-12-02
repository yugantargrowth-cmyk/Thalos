import { Router, type Request, type Response } from 'express';
import { body, param, validationResult } from 'express-validator';
import { getSupabase } from '../../lib/supabase.js';
import { AppError } from '../middleware/errorHandler.js';
import { crmService } from '../../business/crmService.js';
import { audit } from '../../lib/audit.js';

const router = Router();

const UI_TO_DB_TASK_STATUS: Record<string, string> = {
  Open: 'todo',
  'In progress': 'in_progress',
  Waiting: 'review',
  Blocked: 'blocked',
  Done: 'completed',
};

function normalizeTaskStatus(raw?: string): string | undefined {
  if (!raw) return undefined;
  return UI_TO_DB_TASK_STATUS[raw] ?? raw;
}

const UI_TO_DB_TASK_PRIORITY: Record<string, string> = {
  Normal: 'medium',
  High: 'high',
  Urgent: 'critical',
  urgent: 'critical',
};

function normalizeTaskPriority(raw?: string): string | undefined {
  if (!raw) return undefined;
  return UI_TO_DB_TASK_PRIORITY[raw] ?? raw.toLowerCase();
}

// ── List tasks ───────────────────────────────────────────────
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const limit = Math.min(parseInt(req.query.limit as string, 10) || 100, 200);
  const status = normalizeTaskStatus(req.query.status as string | undefined);
  const projectId = req.query.project_id as string | undefined;
  const priority = req.query.priority as string | undefined;

  let q = supabase
    .from('tasks')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (status) q = q.eq('status', status);
  if (projectId) q = q.eq('project_id', projectId);
  if (priority) q = q.eq('priority', priority);

  const { data, error, count } = await q;
  if (error) throw new AppError(500, 'Failed to fetch tasks', error.message);
  res.json({ tasks: data ?? [], total: count ?? (data?.length ?? 0) });
});

// ── Create task ──────────────────────────────────────────────
router.post(
  '/',
  body('title').isString().trim().isLength({ min: 1, max: 300 }),
  body('description').optional({ nullable: true }).isString(),
  body('project_id').optional({ nullable: true }).isUUID(),
  body('priority').optional().isIn(['low', 'medium', 'high', 'urgent', 'critical', 'Normal', 'High', 'Urgent']),
  body('status').optional().isString(),
  body('assigned_to').optional({ nullable: true }).isString(),
  body('due_date').optional({ nullable: true }).isISO8601(),
  body('tags').optional().isArray(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    try {
      const task = await crmService.createTask(
        {
          title: req.body.title,
          description: req.body.description ?? undefined,
          project_id: req.body.project_id ?? undefined,
          priority: normalizeTaskPriority(req.body.priority) ?? 'medium',
          status: (normalizeTaskStatus(req.body.status) as 'todo' | 'in_progress' | 'blocked' | 'review' | 'completed' | undefined) ?? 'todo',
          assigned_to: req.body.assigned_to ?? undefined,
          due_date: req.body.due_date ?? undefined,
          tags: req.body.tags ?? [],
        },
        req.auth?.sub ?? 'founder'
      );
      res.status(201).json({ task });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, 'Failed to create task', msg);
    }
  }
);

// ── Update task ──────────────────────────────────────────────
router.patch(
  '/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid task ID' });
      return;
    }

    const updates: Record<string, unknown> = { ...req.body };
    if (typeof updates.status === 'string') {
      updates.status = normalizeTaskStatus(updates.status);
    }
    if (typeof updates.priority === 'string') {
      updates.priority = normalizeTaskPriority(updates.priority);
    }

    try {
      const result = await crmService.updateTask(req.params.id as string, updates, req.auth?.sub ?? 'founder');
      res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) throw new AppError(404, msg);
      throw new AppError(400, 'Failed to update task', msg);
    }
  }
);

// ── Delete task ──────────────────────────────────────────────
router.delete(
  '/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid task ID' });
      return;
    }

    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('tasks')
      .delete()
      .eq('id', req.params.id)
      .select('id, title')
      .maybeSingle();

    if (error) throw new AppError(500, 'Failed to delete task', error.message);
    if (!data) throw new AppError(404, 'Task not found');

    await audit({
      event_type: 'task.deleted',
      entity_type: 'task',
      entity_id: data.id,
      actor: req.auth?.sub ?? 'founder',
      description: `Task deleted: ${data.title}`,
    });

    res.json({ deleted: true, id: data.id });
  }
);

export default router;
