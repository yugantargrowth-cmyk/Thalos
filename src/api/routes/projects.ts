import { Router, type Request, type Response } from 'express';
import { body, param, validationResult } from 'express-validator';
import { getSupabase } from '../../lib/supabase.js';
import { AppError } from '../middleware/errorHandler.js';
import { crmService } from '../../business/crmService.js';

const router = Router();

// ── List projects ────────────────────────────────────────────
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const limit = Math.min(parseInt(req.query.limit as string, 10) || 100, 200);
  const status = req.query.status as string | undefined;
  const clientId = req.query.client_id as string | undefined;

  let q = supabase
    .from('projects')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (status) q = q.eq('status', status);
  if (clientId) q = q.eq('client_id', clientId);

  const { data, error, count } = await q;
  if (error) throw new AppError(500, 'Failed to fetch projects', error.message);
  res.json({ projects: data ?? [], total: count ?? (data?.length ?? 0) });
});

// ── Create project ───────────────────────────────────────────
router.post(
  '/',
  body('client_id').isUUID(),
  body('name').isString().trim().isLength({ min: 2, max: 300 }),
  body('description').optional({ nullable: true }).isString(),
  body('start_date').optional({ nullable: true }).isISO8601(),
  body('due_date').optional({ nullable: true }).isISO8601(),
  body('tags').optional().isArray(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    try {
      const project = await crmService.createProject(
        {
          client_id: req.body.client_id,
          name: req.body.name,
          description: req.body.description ?? undefined,
          start_date: req.body.start_date ?? undefined,
          due_date: req.body.due_date ?? undefined,
          tags: req.body.tags ?? [],
        },
        req.auth?.sub ?? 'founder'
      );
      res.status(201).json({ project });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(400, 'Failed to create project', msg);
    }
  }
);

// ── Update project ───────────────────────────────────────────
router.patch(
  '/:id',
  param('id').isUUID(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid project ID' });
      return;
    }

    try {
      const result = await crmService.updateProject(req.params.id as string, req.body ?? {}, req.auth?.sub ?? 'founder');
      res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) throw new AppError(404, msg);
      throw new AppError(400, 'Failed to update project', msg);
    }
  }
);

export default router;
