import { Router } from 'express';
import type { Request, Response } from 'express';
import { getSupabase } from '../../lib/supabase.js';
import { AppError } from '../middleware/errorHandler.js';
import { config } from '../../lib/config.js';
import { executeWorkflow } from '../../execution/workflowRuntime.js';
import { agentService } from '../../intelligence/agentService.js';
import { getQueueMetrics } from '../../worker/queueMetrics.js';
import { ALLOWED_SCHEDULED_JOBS, defaultWorker } from '../../worker/worker.js';
import { audit } from '../../lib/audit.js';

const router = Router();

// ── Queue & Worker Telemetry (S06-AC-09) ──────────────────────
router.get('/queue', async (_req: Request, res: Response): Promise<void> => {
  const metrics = await getQueueMetrics(defaultWorker);
  res.json({ queue: metrics });
});

// ── Worker Inspection & Controlled Automation Operations ──────
router.get('/workers', async (_req: Request, res: Response): Promise<void> => {
  const worker = defaultWorker.getStatus();
  const schedules = defaultWorker.getSchedules();
  const queue = await getQueueMetrics(defaultWorker);
  res.json({ worker, schedules, queue });
});

router.post('/workers/control', async (req: Request, res: Response): Promise<void> => {
  const { action, job_type } = (req.body ?? {}) as { action?: string; job_type?: string };
  const actor = req.auth?.sub ?? 'founder';

  const ALLOWED_ACTIONS = ['status', 'start', 'stop', 'restart', 'trigger_job', 'pause_job', 'resume_job'];
  if (!action || !ALLOWED_ACTIONS.includes(action)) {
    res.status(400).json({
      error: `Invalid worker control action. Allowed: ${ALLOWED_ACTIONS.join(', ')}`,
    });
    return;
  }

  if (['trigger_job', 'pause_job', 'resume_job'].includes(action)) {
    if (!job_type || !ALLOWED_SCHEDULED_JOBS.includes(job_type as (typeof ALLOWED_SCHEDULED_JOBS)[number])) {
      res.status(400).json({
        error: `Invalid or missing job_type. Approved scheduled jobs: ${ALLOWED_SCHEDULED_JOBS.join(', ')}`,
      });
      return;
    }
  }

  let jobResult: unknown = null;
  if (action === 'start') {
    if (!defaultWorker.getStatus().running) {
      await defaultWorker.start({ healthPort: 0 });
    }
  } else if (action === 'stop') {
    if (defaultWorker.getStatus().running) {
      await defaultWorker.stop();
    }
  } else if (action === 'restart') {
    await defaultWorker.restart({ healthPort: 0 });
  } else if (action === 'trigger_job' && job_type) {
    jobResult = await defaultWorker.triggerScheduledJob(job_type, actor);
  } else if (action === 'pause_job' && job_type) {
    jobResult = await defaultWorker.setScheduledJobEnabled(job_type, false, actor);
  } else if (action === 'resume_job' && job_type) {
    jobResult = await defaultWorker.setScheduledJobEnabled(job_type, true, actor);
  }

  await audit({
    event_type: 'worker.control',
    actor,
    description: `Worker control action '${action}'${job_type ? ` on job '${job_type}'` : ''} executed by ${actor}`,
    metadata: { action, job_type: job_type ?? null },
  });

  res.json({
    ok: true,
    action,
    ...(jobResult ? { result: jobResult } : {}),
    worker: defaultWorker.getStatus(),
    schedules: defaultWorker.getSchedules(),
  });
});

router.post('/queue/retry-dead-letter', async (_req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('jobs')
    .update({
      status: 'queued',
      attempt: 0,
      error: null,
      next_attempt_at: new Date().toISOString(),
      dead_letter_at: null,
      dead_letter_reason: null,
    })
    .eq('status', 'dead_letter')
    .select();
  if (error) throw new AppError(500, 'Failed to retry dead letter jobs', error.message);
  res.json({ retried_count: data?.length ?? 0 });
});

router.get('/jobs', async (req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const status = req.query.status as string | undefined;
  const limit = parseInt(req.query.limit as string) || 50;

  let q = supabase
    .from('jobs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (status) q = q.eq('status', status);

  const { data, error, count } = await q;
  if (error) throw new AppError(500, 'Failed to fetch jobs', error.message);
  res.json({ jobs: data ?? [], total: count ?? 0 });
});

// ── System health ─────────────────────────────────────────────
router.get('/health', async (_req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const checks: Record<string, { status: string; detail?: string }> = {};

  // DB connectivity
  try {
    const { error } = await supabase.from('system_config').select('key').limit(1);
    checks.database = error ? { status: 'error', detail: error.message } : { status: 'ok' };
  } catch {
    checks.database = { status: 'error', detail: 'Connection failed' };
  }

  // Integration statuses
  try {
    const { data: integrations } = await supabase
      .from('integrations')
      .select('integration_id, status, display_name')
      .neq('status', 'disabled');

    const configured = (integrations ?? []).filter(i => ['configured','connected','tested','operational'].includes(i.status));
    const notConfigured = (integrations ?? []).filter(i => i.status === 'not_configured');

    checks.integrations = {
      status: notConfigured.length === 0 ? 'ok' : 'degraded',
      detail: `${configured.length} configured, ${notConfigured.length} need configuration`,
    };
  } catch {
    checks.integrations = { status: 'unknown' };
  }

  // Job queue
  try {
    const { count: queued } = await supabase.from('jobs').select('*', { count: 'exact', head: true }).eq('status', 'queued');
    const { count: dead } = await supabase.from('jobs').select('*', { count: 'exact', head: true }).eq('status', 'dead_letter');
    checks.job_queue = {
      status: (dead ?? 0) > 0 ? 'degraded' : 'ok',
      detail: `${queued ?? 0} queued, ${dead ?? 0} dead letter`,
    };
  } catch {
    checks.job_queue = { status: 'unknown' };
  }

  // Pending approvals
  try {
    const { count } = await supabase.from('approval_queue').select('*', { count: 'exact', head: true }).eq('status', 'pending');
    checks.approvals = { status: 'ok', detail: `${count ?? 0} pending` };
  } catch {
    checks.approvals = { status: 'unknown' };
  }

  const allOk = Object.values(checks).every(c => c.status === 'ok');
  const anyError = Object.values(checks).some(c => c.status === 'error');

  res.status(anyError ? 503 : 200).json({
    status: allOk ? 'healthy' : anyError ? 'degraded' : 'partial',
    version: '1.0.0',
    env: config.nodeEnv,
    checks,
    timestamp: new Date().toISOString(),
  });
});

// ── Agents ────────────────────────────────────────────────────
router.get('/agents', async (_req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('agents')
    .select('agent_id,display_name,version,mission,status,allowed_tools,model_capability,approval_policy,risk_classification,max_steps')
    .order('agent_id');
  if (error) throw new AppError(500, 'Failed to fetch agents');
  res.json({ agents: data });
});

router.get('/agents/:agentId', async (req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('agents')
    .select('*')
    .eq('agent_id', req.params.agentId)
    .single();
  if (error || !data) throw new AppError(404, 'Agent not found');
  res.json({ agent: data });
});

router.patch('/agents/:agentId', async (req: Request, res: Response): Promise<void> => {
  const agentId = String(req.params.agentId);
  try {
    const updated = await agentService.updateAgent(agentId, req.body, req.auth?.sub ?? 'founder');
    res.json({ agent: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('not found')) throw new AppError(404, msg);
    throw new AppError(400, msg);
  }
});

router.post('/agents/:agentId/delegate', async (req: Request, res: Response): Promise<void> => {
  const toAgent = String(req.params.agentId);
  const { from_agent = 'thalos', task_type, input = {}, context = {}, deadline_seconds, max_steps } = req.body ?? {};
  const rawCorr = req.headers['x-correlation-id'] || (req as Request & { correlationId?: string }).correlationId;
  const correlationId = Array.isArray(rawCorr) ? rawCorr[0] : (rawCorr as string | undefined);

  if (!task_type) {
    throw new AppError(400, 'task_type is required for delegation');
  }

  try {
    const result = await agentService.delegateTask({
      from_agent,
      to_agent: toAgent,
      task_type,
      input,
      context,
      deadline_seconds,
      max_steps,
      correlation_id: correlationId,
    });
    res.json({ delegation: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new AppError(500, msg);
  }
});

// ── Tools ─────────────────────────────────────────────────────
router.get('/tools', async (_req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('tools')
    .select('tool_id,display_name,description,category,permission_level,status,unavailable_reason,requires_approval,timeout_seconds,idempotent,success_evidence,failure_evidence')
    .order('category');
  if (error) throw new AppError(500, 'Failed to fetch tools');
  res.json({ tools: data });
});

// ── Workflows ─────────────────────────────────────────────────
router.get('/workflows', async (_req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('workflow_definitions')
    .select('workflow_id,display_name,description,trigger_type,approval_required,timeout_seconds,status')
    .order('workflow_id');
  if (error) throw new AppError(500, 'Failed to fetch workflows');
  res.json({ workflows: data });
});

router.get('/workflows/:id/runs', async (req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('workflow_runs')
    .select('*')
    .eq('workflow_id', req.params.id)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw new AppError(500, 'Failed to fetch workflow runs');
  res.json({ runs: data });
});

router.post('/workflows/:id/run', async (req: Request, res: Response): Promise<void> => {
  const workflowId = String(req.params.id);
  const { input_data, idempotency_key } = req.body ?? {};
  const rawCorr = req.headers['x-correlation-id'] || (req as Request & { correlationId?: string }).correlationId;
  const correlationId = Array.isArray(rawCorr) ? rawCorr[0] : (rawCorr as string | undefined);

  try {
    const result = await executeWorkflow({
      workflowId,
      inputData: input_data ?? {},
      triggerType: 'manual',
      triggeredBy: req.auth?.sub ?? 'founder',
      idempotencyKey: idempotency_key,
      correlationId,
    });
    res.json({ run: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('not found')) throw new AppError(404, msg);
    throw new AppError(500, msg);
  }
});

// ── Audit log ─────────────────────────────────────────────────
router.get('/audit', async (req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const limit = parseInt(req.query.limit as string) || 100;
  const entity_type = req.query.entity_type as string | undefined;

  let q = supabase
    .from('audit_log')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(Math.min(limit, 500));

  if (entity_type) q = q.eq('entity_type', entity_type);

  const { data, error, count } = await q;
  if (error) throw new AppError(500, 'Failed to fetch audit log');
  res.json({ events: data, total: count });
});

// ── Config (non-secret values only) ──────────────────────────
router.get('/config', async (_req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('system_config').select('key,value,description').order('key');
  if (error) throw new AppError(500, 'Failed to fetch config');
  res.json({ config: data });
});

// ── System Logs (S08-AC-09) ───────────────────────────────────
router.get('/logs', async (req: Request, res: Response): Promise<void> => {
  const supabase = getSupabase();
  const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
  const level = (req.query.level as string)?.toLowerCase();
  const search = req.query.search as string | undefined;

  let q = supabase
    .from('audit_log')
    .select('id, created_at, actor, event_type, description, metadata', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (search) {
    q = q.ilike('description', `%${search}%`);
  }

  const { data, error, count } = await q;
  if (error) throw new AppError(500, 'Failed to fetch system logs');

  const formattedLogs = (data ?? []).map(row => {
    let inferredLevel = 'info';
    if (row.event_type?.includes('fail') || row.event_type?.includes('error') || row.event_type?.includes('reject')) {
      inferredLevel = 'error';
    } else if (row.event_type?.includes('warn') || row.event_type?.includes('pending')) {
      inferredLevel = 'warn';
    }

    return {
      id: row.id,
      timestamp: row.created_at,
      level: inferredLevel,
      service: 'thalos-core',
      actor: row.actor,
      event_type: row.event_type,
      message: row.description,
      metadata: row.metadata,
    };
  });

  const filtered = level
    ? formattedLogs.filter(l => l.level === level)
    : formattedLogs;

  res.json({
    logs: filtered,
    total: count ?? filtered.length,
    retrieved_at: new Date().toISOString(),
  });
});

// ── Backup Status (S08-AC-09) ────────────────────────────────
router.get('/backup', async (_req: Request, res: Response): Promise<void> => {
  const { isSupabaseConfigured } = await import('../../lib/config.js');
  if (!isSupabaseConfigured()) {
    res.json({
      status: 'unconfigured',
      provider: 'supabase_postgres',
      strategy: 'continuous_wal_archiving_and_daily_snapshots',
      point_in_time_recovery_enabled: false,
      retention_days: 30,
      recovery_point_objective_minutes: 5,
      recovery_time_objective_minutes: 30,
      automated_verification: 'not_verified',
      note: 'Supabase credentials are not configured yet; connect project bsrwfaltzhrqyjatojgc first.',
      timestamp: new Date().toISOString(),
    });
    return;
  }

  let dbReachable = false;
  try {
    const supabase = getSupabase();
    const { error } = await supabase.from('audit_log').select('id', { head: true, count: 'exact' });
    dbReachable = !error;
  } catch {
    dbReachable = false;
  }

  res.json({
    status: dbReachable ? 'healthy' : 'degraded',
    provider: 'supabase_postgres',
    strategy: 'continuous_wal_archiving_and_daily_snapshots',
    point_in_time_recovery_enabled: process.env.SUPABASE_PITR_ENABLED === 'true',
    retention_days: 30,
    recovery_point_objective_minutes: 5,
    recovery_time_objective_minutes: 30,
    last_verified_snapshot_at: null,
    automated_verification: dbReachable ? 'managed_by_supabase_dashboard' : 'unreachable',
    note: 'Snapshot verification history is managed in Supabase Dashboard -> Database -> Backups.',
    timestamp: new Date().toISOString(),
  });
});

// ── Recovery Guidance (S08-AC-09) ────────────────────────────
router.get('/recovery', async (_req: Request, res: Response): Promise<void> => {
  res.json({
    title: 'THALOS Operating System — Founder Disaster Recovery Runbook',
    version: '1.0.0',
    procedures: {
      database_restoration: [
        '1. Access Supabase project dashboard -> Database -> Backups.',
        '2. Select desired Point-In-Time recovery timestamp or daily snapshot.',
        '3. Confirm restoration to staging replica before applying to primary cluster.',
        '4. Verify audit_log and approvals tables integrity after restore.',
      ],
      worker_failover: [
        '1. Inspect dead letter jobs: GET /api/system/queue',
        '2. Restart failed worker process: npm run dev:worker',
        '3. Replay failed jobs with POST /api/system/queue/retry-dead-letter',
      ],
      credential_emergency_rotation: [
        '1. Rotate Supabase Service Role Key or integration API keys in provider portal.',
        '2. Update settings.json or POST /api/integrations/:id with new credentials.',
        '3. Run connection tests via POST /api/integrations/:id/test to verify connectivity.',
      ],
      offline_local_continuity: [
        '1. PWA offline cache activates automatically on network severance.',
        '2. Read-only review of cached briefs, proposals, and lead records remains accessible.',
        '3. Outbound dispatch and approvals queue actions pause safely until connection restores.',
      ],
    },
    emergency_contacts: {
      architect: 'founder@yugantargrowth.com',
      system_status_url: '/health',
    },
    timestamp: new Date().toISOString(),
  });
});

export default router;
