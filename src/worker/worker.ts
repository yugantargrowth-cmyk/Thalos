/**
 * THALOS Background Worker
 * ─────────────────────────────────────────────────────────────
 * Polls the jobs table using FOR UPDATE SKIP LOCKED.
 * Processes: document ingestion, CSV/spreadsheet import,
 * follow-up scanning, invoice overdue detection, approval expiry.
 *
 * Honors worker concurrency (WORKER_MAX_CONCURRENCY).
 * Runs as a separate process alongside the API server.
 * Exposes an HTTP health/readiness endpoint on WORKER_PORT (default 3001).
 */

import 'dotenv/config';
import http, { type Server as HttpServer } from 'http';
import cron, { type ScheduledTask } from 'node-cron';
import { v4 as uuidv4 } from 'uuid';
import { getSupabase } from '../lib/supabase.js';
import { audit } from '../lib/audit.js';
import { config, isSupabaseConfigured, validateConfig } from '../lib/config.js';
import { logger } from '../lib/logger.js';
import { processIngestionJob } from '../persistence/ingestionQueue.js';
import { validateVaultConfig } from '../lib/vault.js';
import { getQueueMetrics } from './queueMetrics.js';
import { getIstDate } from '../lib/timezone.js';
import {
  detectOverdueInvoicesAndQueueReminders,
  detectStaleLeadsAndPrepareFollowUps,
  notifyWorkerAlert,
  runMorningBrief,
} from './proactiveOps.js';

export const ALLOWED_SCHEDULED_JOBS = [
  'scan_follow_ups',
  'mark_overdue_invoices',
  'monitor_pipeline',
  'expire_approvals',
] as const;

export type ScheduledJobType = (typeof ALLOWED_SCHEDULED_JOBS)[number];

export interface WorkerScheduleEntry {
  job_type: ScheduledJobType;
  cron_expression: string;
  description: string;
  enabled: boolean;
  last_run_at: string | null;
  last_status: 'idle' | 'running' | 'completed' | 'failed';
  last_error: string | null;
  total_runs: number;
}

const DEFAULT_WORKER_SCHEDULES: WorkerScheduleEntry[] = [
  {
    job_type: 'scan_follow_ups',
    cron_expression: '*/15 * * * *',
    description: 'Scan pending follow-ups past due date and mark them overdue',
    enabled: true,
    last_run_at: null,
    last_status: 'idle',
    last_error: null,
    total_runs: 0,
  },
  {
    job_type: 'mark_overdue_invoices',
    cron_expression: '0 * * * *',
    description: 'Mark unpaid invoices past due date as overdue',
    enabled: true,
    last_run_at: null,
    last_status: 'idle',
    last_error: null,
    total_runs: 0,
  },
  {
    job_type: 'monitor_pipeline',
    cron_expression: '0 */4 * * *',
    description: 'Detect stale pipeline leads needing founder follow-up',
    enabled: true,
    last_run_at: null,
    last_status: 'idle',
    last_error: null,
    total_runs: 0,
  },
  {
    job_type: 'expire_approvals',
    cron_expression: '*/10 * * * *',
    description: 'Expire stale pending approval queue items past expires_at',
    enabled: true,
    last_run_at: null,
    last_status: 'idle',
    last_error: null,
    total_runs: 0,
  },
];

export type JobStatus = 'queued' | 'claimed' | 'running' | 'completed' | 'failed' | 'cancelled' | 'dead_letter';

export const VALID_JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  queued: ['claimed', 'cancelled'],
  claimed: ['running', 'completed', 'queued', 'failed', 'dead_letter', 'cancelled'],
  running: ['completed', 'queued', 'failed', 'dead_letter', 'cancelled'],
  completed: [],
  failed: ['queued'],
  cancelled: [],
  dead_letter: ['queued'],
};

export function canTransitionJob(from: JobStatus, to: JobStatus): boolean {
  return VALID_JOB_TRANSITIONS[from]?.includes(to) ?? false;
}

export class PermanentJobError extends Error {
  public readonly isPermanent = true;
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

export class TransientJobError extends Error {
  public readonly isTransient = true;
  constructor(message: string) {
    super(message);
    this.name = 'TransientJobError';
  }
}

export function classifyJobError(err: unknown): { isTransient: boolean; reason: string } {
  if (err instanceof PermanentJobError || (err && typeof err === 'object' && 'isPermanent' in err && (err as { isPermanent: boolean }).isPermanent)) {
    return { isTransient: false, reason: (err as Error).message || 'Permanent failure' };
  }
  if (err instanceof TransientJobError || (err && typeof err === 'object' && 'isTransient' in err && (err as { isTransient: boolean }).isTransient)) {
    return { isTransient: true, reason: (err as Error).message || 'Transient failure' };
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    lower.includes('no handler') ||
    lower.includes('validation') ||
    lower.includes('invalid') ||
    lower.includes('unsupported') ||
    lower.includes('syntax') ||
    lower.includes('bad request') ||
    lower.includes('no csv data') ||
    lower.includes('must contain a header')
  ) {
    return { isTransient: false, reason: msg };
  }

  if (
    lower.includes('timeout') ||
    lower.includes('rate limit') ||
    lower.includes('429') ||
    lower.includes('503') ||
    lower.includes('502') ||
    lower.includes('504') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('network') ||
    lower.includes('connection')
  ) {
    return { isTransient: true, reason: msg };
  }

  return { isTransient: true, reason: msg };
}

export function computeNextJobStatus(params: {
  currentStatus?: JobStatus;
  attempt: number;
  maxAttempts: number;
  success: boolean;
  isTransient?: boolean;
}): { nextStatus: JobStatus; willRetry: boolean; backoffDelayMs: number; isDeadLetter: boolean } {
  const { attempt, maxAttempts, success, isTransient = true } = params;

  if (success) {
    return {
      nextStatus: 'completed',
      willRetry: false,
      backoffDelayMs: 0,
      isDeadLetter: false,
    };
  }

  const attemptExceeded = attempt >= maxAttempts;

  if (!isTransient) {
    return {
      nextStatus: attemptExceeded ? 'dead_letter' : 'failed',
      willRetry: false,
      backoffDelayMs: 0,
      isDeadLetter: attemptExceeded,
    };
  }

  if (attemptExceeded) {
    return {
      nextStatus: 'dead_letter',
      willRetry: false,
      backoffDelayMs: 0,
      isDeadLetter: true,
    };
  }

  const baseBackoffMs = 30000;
  const maxBackoffMs = 3600000;
  const delay = Math.min(Math.pow(2, attempt) * baseBackoffMs, maxBackoffMs);

  return {
    nextStatus: 'queued',
    willRetry: true,
    backoffDelayMs: delay,
    isDeadLetter: false,
  };
}

export type CanonicalJobType =
  | 'ingest_document'
  | 'import_csv'
  | 'scan_follow_ups'
  | 'mark_overdue_invoices'
  | 'expire_approvals'
  | 'system_health_check'
  | 'monitor_pipeline';

export type JobType = CanonicalJobType | (string & {});

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

export type JobRow = {
  id: string;
  job_type: string;
  payload: Record<string, unknown>;
  attempt: number;
  max_attempts: number;
};

export interface WorkerStatus {
  service: 'thalos-worker';
  workerId: string;
  running: boolean;
  uptime: number;
  activeCount: number;
  maxConcurrency: number;
  inFlightJob: { id: string; type: string } | null;
  inFlightJobs: Array<{ id: string; type: string }>;
  pollIntervalMs: number;
}

export class WorkerService {
  public readonly workerId: string;
  private running: boolean = false;
  private shutdownRequested: boolean = false;
  private inFlightClaims: number = 0;
  private activeJobs: Map<string, { job: JobRow; promise: Promise<void> }> = new Map();
  private healthServer: HttpServer | null = null;
  private loopPromise: Promise<void> | null = null;
  private startTime: number = Date.now();
  private cronTasks: Map<string, ScheduledTask> = new Map();
  private runningScheduledJobs: Set<string> = new Set();
  private scheduleState: Map<ScheduledJobType, WorkerScheduleEntry> = new Map(
    DEFAULT_WORKER_SCHEDULES.map((s) => [s.job_type, { ...s }])
  );

  private readonly jobHandlers: Record<string, JobHandler> = {
    ingest_document: processIngestionJob,
    import_csv: this.importCsv.bind(this),
    scan_follow_ups: this.scanFollowUps.bind(this),
    mark_overdue_invoices: this.markOverdueInvoices.bind(this),
    expire_approvals: this.expireApprovals.bind(this),
    system_health_check: this.systemHealthCheck.bind(this),
    monitor_pipeline: this.monitorPipeline.bind(this),
  };

  constructor(workerId?: string) {
    this.workerId = workerId || `worker_${uuidv4().slice(0, 8)}`;
  }

  public getStatus(): WorkerStatus {
    const inFlightJobs: Array<{ id: string; type: string }> = [];
    for (const [id, entry] of this.activeJobs.entries()) {
      inFlightJobs.push({ id, type: entry.job.job_type });
    }

    return {
      service: 'thalos-worker',
      workerId: this.workerId,
      running: this.running,
      uptime: Math.floor((Date.now() - this.startTime) / 1000),
      activeCount: this.activeJobs.size,
      maxConcurrency: config.worker.maxConcurrency,
      inFlightJob: inFlightJobs.length > 0 ? inFlightJobs[0] : null,
      inFlightJobs,
      pollIntervalMs: config.worker.pollIntervalMs,
    };
  }

  public async startHealthServer(port: number = config.workerPort): Promise<HttpServer> {
    const server = http.createServer(async (req, res) => {
      const url = req.url || '/';

      if (url === '/health' || url === '/api/health') {
        const queueMetrics = await getQueueMetrics(this);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'ok',
          ...this.getStatus(),
          queue: {
            depth: queueMetrics.depth,
            oldest_queued_age_seconds: queueMetrics.oldest_queued_age_seconds,
            breakdown: queueMetrics.breakdown,
            active_leases: queueMetrics.active_leases,
          },
          timestamp: new Date().toISOString(),
        }));
        return;
      }

      if (url === '/metrics' || url === '/api/metrics' || url === '/queue') {
        const queueMetrics = await getQueueMetrics(this);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(queueMetrics));
        return;
      }

      if (url === '/ready' || url === '/health/ready' || url === '/api/health/ready') {
        const checks: Record<string, string> = {};
        let isReady = true;

        try {
          validateVaultConfig();
          checks.vault = 'ok';
        } catch (err) {
          checks.vault = `failed: ${err instanceof Error ? err.message : String(err)}`;
          isReady = false;
        }

        try {
          if (!isSupabaseConfigured()) {
            checks.database = 'skipped (not configured)';
          } else {
            const supabase = getSupabase();
            const { error } = await supabase.from('jobs').select('id', { head: true, count: 'exact' });
            if (error) {
              checks.database = `error: ${error.message}`;
              isReady = false;
            } else {
              checks.database = 'ok';
            }
          }
        } catch (err) {
          checks.database = `failed: ${err instanceof Error ? err.message : String(err)}`;
          isReady = false;
        }

        const statusCode = isReady ? 200 : 503;
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: isReady ? 'ready' : 'not_ready',
          workerId: this.workerId,
          checks,
          timestamp: new Date().toISOString(),
        }));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Not found: ${req.method} ${url}` }));
    });

    return new Promise((resolve, reject) => {
      server.listen(port, '0.0.0.0', () => {
        logger.info(`Worker health endpoint listening on 0.0.0.0:${port}`);
        this.healthServer = server;
        resolve(server);
      });
      server.on('error', (err) => {
        logger.error('Worker health server error', { error: err.message });
        reject(err);
      });
    });
  }

  public registerHandler(jobType: string, handler: JobHandler): void {
    this.jobHandlers[jobType] = handler;
  }

  public getRegisteredJobTypes(): string[] {
    return Object.keys(this.jobHandlers);
  }

  public async processJob(job: JobRow): Promise<void> {
    const supabase = getSupabase();
    const handler = this.jobHandlers[job.job_type];

    if (!handler) {
      logger.warn('No handler for job type', { job_type: job.job_type, job_id: job.id });
      const isDeadLetter = job.attempt >= job.max_attempts;
      const { error: noHandlerUpdateErr } = await supabase.from('jobs').update({
        status: isDeadLetter ? 'dead_letter' : 'failed',
        error: `No handler registered for job type: ${job.job_type}`,
        completed_at: new Date().toISOString(),
        dead_letter_at: isDeadLetter ? new Date().toISOString() : null,
        dead_letter_reason: isDeadLetter ? `Max attempts reached: No handler registered for job type: ${job.job_type}` : null,
      }).eq('id', job.id);
      if (noHandlerUpdateErr) {
        logger.error('Failed to persist missing-handler job status', { job_id: job.id, error: noHandlerUpdateErr.message });
      }
      return;
    }

    try {
      await handler(job.payload);
      const { error: completeErr } = await supabase.from('jobs').update({
        status: 'completed',
        result: { completed_at: new Date().toISOString() },
        completed_at: new Date().toISOString(),
      }).eq('id', job.id);
      if (completeErr) {
        logger.error('Failed to mark job completed in DB', { job_id: job.id, error: completeErr.message });
      } else {
        logger.info('Job completed', { job_type: job.job_type, job_id: job.id, attempt: job.attempt });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('Job failed', { job_id: job.id, job_type: job.job_type, error: msg, attempt: job.attempt });

      const classification = classifyJobError(err);
      const decision = computeNextJobStatus({
        currentStatus: 'running',
        attempt: job.attempt,
        maxAttempts: job.max_attempts,
        success: false,
        isTransient: classification.isTransient,
      });

      if (!decision.willRetry) {
        const { error: failUpdateErr } = await supabase.from('jobs').update({
          status: decision.nextStatus,
          error: msg.slice(0, 1000),
          worker_id: null,
          lease_expires_at: null,
          completed_at: new Date().toISOString(),
          dead_letter_at: decision.isDeadLetter ? new Date().toISOString() : null,
          dead_letter_reason: decision.isDeadLetter
            ? `Exceeded max attempts (${job.attempt}/${job.max_attempts}): ${classification.reason}`
            : null,
        }).eq('id', job.id);
        if (failUpdateErr) {
          logger.error('Failed to persist failed/dead-letter job status', { job_id: job.id, error: failUpdateErr.message });
        }
      } else {
        const { error: retryUpdateErr } = await supabase.from('jobs').update({
          status: 'queued',
          error: msg.slice(0, 1000),
          worker_id: null,
          lease_expires_at: null,
          next_attempt_at: new Date(Date.now() + decision.backoffDelayMs).toISOString(),
          completed_at: null,
        }).eq('id', job.id);
        if (retryUpdateErr) {
          logger.error('Failed to persist job retry status', { job_id: job.id, error: retryUpdateErr.message });
        }
      }
    }
  }

  public async pollOnce(): Promise<boolean> {
    if (this.shutdownRequested) return false;
    if (this.activeJobs.size + this.inFlightClaims >= config.worker.maxConcurrency) return false;

    this.inFlightClaims++;
    const supabase = getSupabase();
    try {
      // Reclaim expired leases first
      await supabase.rpc('reclaim_expired_leases');
      await supabase.rpc('move_to_dead_letter');

      // Claim next job atomically
      const { data: jobs } = await supabase.rpc('claim_next_job', {
        p_worker_id: this.workerId,
        p_lease_seconds: config.worker.leaseSeconds,
      });

      if (!jobs || jobs.length === 0) {
        this.inFlightClaims--;
        return false;
      }

      const job = jobs[0] as JobRow;
      logger.info('Processing job', { job_type: job.job_type, job_id: job.id, active_count: this.activeJobs.size + 1 });

      const promise = this.processJob(job).finally(() => {
        this.activeJobs.delete(job.id);
      });

      this.activeJobs.set(job.id, { job, promise });
      this.inFlightClaims--;
      return true;
    } catch (err) {
      this.inFlightClaims--;
      if (isSupabaseConfigured()) {
        logger.error('Worker poll error', { error: err instanceof Error ? err.message : err });
      }
      return false;
    }
  }

  public async runMaintenanceTasks(): Promise<void> {
    const supabase = getSupabase();
    try {
      await supabase.rpc('expire_approvals');
      await supabase.rpc('move_to_dead_letter');
    } catch (err) {
      if (isSupabaseConfigured()) {
        logger.warn('Maintenance task error', { err });
      }
    }
  }

  /**
   * Worker handler for import_csv jobs (Fixes R-004)
   * Parses CSV content and inserts validated leads or clients.
   */
  public async importCsv(payload: Record<string, unknown>): Promise<void> {
    const supabase = getSupabase();
    const targetTable = (payload.target_table as string) || 'leads';
    let csvData = (payload.csv_data as string) || '';

    // If document_id is provided, read content from document chunks
    if (!csvData && payload.document_id) {
      const { data: chunks } = await supabase
        .from('document_chunks')
        .select('content')
        .eq('document_id', payload.document_id)
        .order('chunk_index', { ascending: true });
      if (chunks && chunks.length > 0) {
        csvData = chunks.map(c => c.content).join('');
      }
    }

    if (!csvData.trim()) {
      throw new Error('import_csv: No CSV data provided or extracted');
    }

    // Parse CSV lines
    const lines = csvData.trim().split(/\r?\n/).filter(line => line.trim().length > 0);
    if (lines.length < 2) {
      throw new Error('import_csv: CSV must contain a header and at least one data row');
    }

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/['"]/g, ''));
    let importedCount = 0;

    for (let i = 1; i < lines.length; i++) {
      const values = lines[i].split(',').map(v => v.trim().replace(/^["']|["']$/g, ''));
      const row: Record<string, string> = {};
      headers.forEach((h, idx) => {
        if (values[idx] !== undefined) row[h] = values[idx];
      });

      if (targetTable === 'leads') {
        const leadPayload = {
          name: row.name || row.business_name || row.company || `Lead row ${i}`,
          phone: row.phone || row.contact_number || `+91000000000${i}`.slice(0, 15),
          contact_name: row.contact_name || row.contact || null,
          email: row.email || null,
          industry: row.industry || null,
          location: row.location || row.city || null,
          stage: 'new',
          source: 'import',
        };
        const { error } = await supabase.from('leads').upsert(leadPayload, { onConflict: 'phone' });
        if (!error) importedCount++;
      } else if (targetTable === 'clients') {
        const clientPayload = {
          business_name: row.business_name || row.name || `Client row ${i}`,
          contact_name: row.contact_name || row.contact || 'Main Contact',
          phone: row.phone || `+91000000000${i}`.slice(0, 15),
          email: row.email || null,
          status: 'active',
          start_date: getIstDate(),
          monthly_value: parseFloat(row.monthly_value || '0') || 0,
        };
        const { error } = await supabase.from('clients').insert(clientPayload);
        if (!error) importedCount++;
      }
    }

    logger.info('import_csv completed', { targetTable, importedCount, totalRows: lines.length - 1 });
  }

  private async scanFollowUps(_payload: Record<string, unknown>): Promise<void> {
    const supabase = getSupabase();
    const today = getIstDate();
    const { error } = await supabase.from('follow_ups')
      .update({ status: 'overdue' })
      .eq('status', 'pending')
      .lt('due_date', today);
    if (error) throw new Error(`scan_follow_ups failed: ${error.message}`);
  }

  private async markOverdueInvoices(_payload: Record<string, unknown>): Promise<void> {
    const supabase = getSupabase();
    const today = getIstDate();
    const { data, error } = await supabase.from('invoices')
      .update({ status: 'overdue' })
      .in('status', ['sent', 'partially_paid'])
      .lt('due_date', today)
      .select('id, invoice_number, client_id, balance_due, due_date');
    if (error) throw new Error(`mark_overdue_invoices failed: ${error.message}`);
    if (Array.isArray(data) && data.length > 0) {
      await detectOverdueInvoicesAndQueueReminders(data).catch((err) => {
        logger.warn('Failed to queue overdue invoice reminders', { error: String(err) });
      });
    }
  }

  private async expireApprovals(_payload: Record<string, unknown>): Promise<void> {
    const supabase = getSupabase();
    const { error } = await supabase.rpc('expire_approvals');
    if (error) throw new Error(`expire_approvals failed: ${error.message}`);
  }

  public async monitorPipeline(payload: Record<string, unknown>): Promise<void> {
    const supabase = getSupabase();
    const staleLeadDays = typeof payload.stale_lead_days === 'number' ? payload.stale_lead_days : 7;
    const limit = typeof payload.limit === 'number' ? Math.min(payload.limit, 100) : 50;

    const thresholdDate = new Date(Date.now() - staleLeadDays * 24 * 60 * 60 * 1000).toISOString();

    const { data: staleLeads, error } = await supabase
      .from('leads')
      .select('id, name, stage, updated_at')
      .lt('updated_at', thresholdDate)
      .neq('stage', 'won')
      .neq('stage', 'lost')
      .neq('stage', 'unqualified')
      .limit(limit);

    if (error) {
      throw new Error(`monitorPipeline error: ${error.message}`);
    }

    const preparedFollowUps = await detectStaleLeadsAndPrepareFollowUps(staleLeads ?? []).catch((err) => {
      logger.warn('Failed to prepare stale lead follow-ups', { error: String(err) });
      return 0;
    });

    logger.info('monitor_pipeline executed', {
      staleLeadDays,
      staleLeadsFound: staleLeads?.length ?? 0,
      preparedFollowUps,
      limit,
    });
  }

  public async systemHealthCheck(payload: Record<string, unknown>): Promise<void> {
    const supabase = getSupabase();
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('jobs').select('id', { count: 'exact', head: true });
      if (error) throw new Error(`systemHealthCheck database ping failed: ${error.message}`);
    }

    logger.info('system_health_check executed successfully', {
      workerId: this.workerId,
      timestamp: new Date().toISOString(),
      payload,
    });
  }

  public async start(options?: { healthPort?: number; skipLoop?: boolean }): Promise<void> {
    validateConfig();
    validateVaultConfig();

    this.running = true;
    this.shutdownRequested = false;
    this.startTime = Date.now();

    logger.info(`Worker ${this.workerId} starting`, {
      poll_interval_ms: config.worker.pollIntervalMs,
      lease_seconds: config.worker.leaseSeconds,
      max_concurrency: config.worker.maxConcurrency,
    });

    const healthPort = options?.healthPort !== undefined ? options.healthPort : config.workerPort;
    if (healthPort > 0) {
      await this.startHealthServer(healthPort);
    }

    if (!options?.skipLoop) {
      await this.syncAndStartCronSchedules();
      this.loopPromise = this.runLoop();
    }
  }

  public getSchedules(): WorkerScheduleEntry[] {
    return Array.from(this.scheduleState.values()).map((s) => ({ ...s }));
  }

  private async syncAndStartCronSchedules(): Promise<void> {
    // Hydrate persisted schedule states if migration 011 worker_schedules exists
    try {
      const supabase = getSupabase();
      const { data } = await supabase.from('worker_schedules').select('*');
      if (Array.isArray(data)) {
        for (const row of data) {
          const jt = row.job_type as ScheduledJobType;
          const existing = this.scheduleState.get(jt);
          if (existing) {
            existing.cron_expression = row.cron_expression || existing.cron_expression;
            existing.enabled = typeof row.enabled === 'boolean' ? row.enabled : existing.enabled;
            existing.last_run_at = row.last_run_at ?? existing.last_run_at;
            existing.last_status = row.last_status ?? existing.last_status;
            existing.last_error = row.last_error ?? existing.last_error;
            existing.total_runs = Number(row.run_count ?? row.total_runs ?? existing.total_runs);
          }
        }
      }
    } catch {
      // Non-fatal if DB or worker_schedules table is not yet applied
    }

    this.stopCronSchedules();
    for (const sched of this.scheduleState.values()) {
      if (sched.enabled && cron.validate(sched.cron_expression)) {
        const task = cron.schedule(
          sched.cron_expression,
          () => {
            void this.triggerScheduledJob(sched.job_type, 'cron_scheduler').catch((err) => {
              logger.warn('Scheduled job run failed', { job_type: sched.job_type, error: String(err) });
              void notifyWorkerAlert(`Scheduled job '${sched.job_type}' failed`, { error: String(err) });
            });
          },
          { timezone: 'Asia/Kolkata' }
        );
        this.cronTasks.set(sched.job_type, task);
      }
    }
    // Mission 5.2: Proactive 08:30 IST morning brief
    const morningBriefTask = cron.schedule(
      '30 8 * * *',
      () => {
        void runMorningBrief().catch((err) => {
          logger.warn('Morning brief cron failed', { error: String(err) });
          void notifyWorkerAlert('Morning brief cron failed', { error: String(err) });
        });
      },
      { timezone: 'Asia/Kolkata' }
    );
    this.cronTasks.set('morning_brief', morningBriefTask);
    logger.info('Worker cron schedules initialized', {
      scheduled: Array.from(this.cronTasks.keys()),
    });
  }

  private stopCronSchedules(): void {
    for (const task of this.cronTasks.values()) {
      try {
        task.stop();
      } catch {
        // Ignore stop errors
      }
    }
    this.cronTasks.clear();
  }

  public async triggerScheduledJob(
    jobType: string,
    actor = 'founder'
  ): Promise<{ executed: boolean; skipped?: boolean; reason?: string; schedule: WorkerScheduleEntry }> {
    if (!ALLOWED_SCHEDULED_JOBS.includes(jobType as ScheduledJobType)) {
      throw new Error(`Unsupported scheduled job '${jobType}'. Allowed: ${ALLOWED_SCHEDULED_JOBS.join(', ')}`);
    }

    const typed = jobType as ScheduledJobType;
    const entry = this.scheduleState.get(typed)!;

    if (this.runningScheduledJobs.has(typed)) {
      return { executed: false, skipped: true, reason: 'Job is already running', schedule: { ...entry } };
    }

    const handler = this.jobHandlers[typed];
    if (!handler) {
      throw new Error(`No handler registered for scheduled job '${typed}'`);
    }

    this.runningScheduledJobs.add(typed);
    entry.last_status = 'running';
    const ranAt = new Date().toISOString();

    try {
      await handler({});
      entry.last_run_at = ranAt;
      entry.last_status = 'completed';
      entry.last_error = null;
      entry.total_runs += 1;

      try {
        const supabase = getSupabase();
        await supabase.from('worker_schedules').update({
          last_run_at: entry.last_run_at,
          last_status: entry.last_status,
          last_error: null,
          run_count: entry.total_runs,
          updated_at: new Date().toISOString(),
        }).eq('job_type', typed);
      } catch {
        // Non-fatal if migration 011 isn't applied yet
      }

      await audit({
        event_type: 'worker.scheduled_job_executed',
        actor,
        description: `Scheduled worker job '${typed}' completed cleanly`,
        metadata: { job_type: typed, total_runs: entry.total_runs },
      });

      return { executed: true, schedule: { ...entry } };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      entry.last_run_at = ranAt;
      entry.last_status = 'failed';
      entry.last_error = msg.slice(0, 300);

      try {
        const supabase = getSupabase();
        await supabase.from('worker_schedules').update({
          last_run_at: entry.last_run_at,
          last_status: 'failed',
          last_error: entry.last_error,
          updated_at: new Date().toISOString(),
        }).eq('job_type', typed);
      } catch {
        // Non-fatal
      }

      throw err;
    } finally {
      this.runningScheduledJobs.delete(typed);
    }
  }

  public async setScheduledJobEnabled(
    jobType: string,
    enabled: boolean,
    actor = 'founder'
  ): Promise<WorkerScheduleEntry> {
    if (!ALLOWED_SCHEDULED_JOBS.includes(jobType as ScheduledJobType)) {
      throw new Error(`Unsupported scheduled job '${jobType}'. Allowed: ${ALLOWED_SCHEDULED_JOBS.join(', ')}`);
    }
    const typed = jobType as ScheduledJobType;
    const entry = this.scheduleState.get(typed)!;
    entry.enabled = enabled;

    const existingTask = this.cronTasks.get(typed);
    if (existingTask) {
      existingTask.stop();
      this.cronTasks.delete(typed);
    }
    if (enabled && this.running && cron.validate(entry.cron_expression)) {
      const task = cron.schedule(entry.cron_expression, () => {
        void this.triggerScheduledJob(typed, 'cron_scheduler').catch(() => {});
      });
      this.cronTasks.set(typed, task);
    }

    try {
      const supabase = getSupabase();
      await supabase.from('worker_schedules').update({
        enabled,
        updated_at: new Date().toISOString(),
      }).eq('job_type', typed);
    } catch {
      // Non-fatal
    }

    await audit({
      event_type: enabled ? 'worker.schedule_resumed' : 'worker.schedule_paused',
      actor,
      description: `Scheduled job '${typed}' ${enabled ? 'resumed' : 'paused'}`,
      metadata: { job_type: typed, enabled },
    });

    return { ...entry };
  }

  public async restart(options?: { healthPort?: number; skipLoop?: boolean }): Promise<void> {
    await this.stop();
    await this.start(options);
  }

  private async runLoop(): Promise<void> {
    let maintenanceTick = 0;
    const MAINTENANCE_EVERY = Math.max(1, Math.floor(3600000 / config.worker.pollIntervalMs));

    while (!this.shutdownRequested) {
      // Poll up to maxConcurrency available slots
      const availableCapacity = config.worker.maxConcurrency - this.activeJobs.size;
      if (availableCapacity > 0) {
        for (let i = 0; i < availableCapacity; i++) {
          const polled = await this.pollOnce();
          if (!polled) break;
        }
      }

      maintenanceTick++;
      if (maintenanceTick >= MAINTENANCE_EVERY) {
        await this.runMaintenanceTasks();
        maintenanceTick = 0;
      }
      await this.sleep(config.worker.pollIntervalMs);
    }
  }

  public async stop(drainTimeoutMs: number = 10000): Promise<void> {
    this.shutdownRequested = true;
    this.stopCronSchedules();
    logger.info(`Worker ${this.workerId} shutdown requested`, { active_jobs: this.activeJobs.size });

    // Wait for in-flight jobs if running (up to drainTimeoutMs)
    const startWait = Date.now();
    while (this.activeJobs.size > 0 && Date.now() - startWait < drainTimeoutMs) {
      await this.sleep(200);
    }

    if (this.healthServer) {
      await new Promise<void>((resolve) => {
        this.healthServer!.close(() => resolve());
      });
      this.healthServer = null;
    }

    this.running = false;
    logger.info(`Worker ${this.workerId} stopped cleanly`);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
}

export const defaultWorker = new WorkerService();

export async function startWorker(port?: number): Promise<WorkerService> {
  await defaultWorker.start({ healthPort: port });
  return defaultWorker;
}

export async function stopWorker(): Promise<void> {
  await defaultWorker.stop();
}

// Auto-run when executed directly
const isDirectRun = process.env.NODE_ENV !== 'test' && (
  !process.argv[1] ||
  process.argv[1].endsWith('worker.ts') ||
  process.argv[1].endsWith('worker.js')
);

if (isDirectRun) {
  const handleSignal = async (signal: string) => {
    logger.info(`Received ${signal}, stopping worker...`);
    await stopWorker();
    process.exit(0);
  };

  process.on('SIGTERM', () => void handleSignal('SIGTERM'));
  process.on('SIGINT', () => void handleSignal('SIGINT'));

  const workerHealthPort = process.env.WORKER_PORT
    ? parseInt(process.env.WORKER_PORT, 10)
    : (process.env.RAILWAY_ENVIRONMENT && process.env.PORT ? parseInt(process.env.PORT, 10) : config.workerPort);

  startWorker(Number.isNaN(workerHealthPort) ? config.workerPort : workerHealthPort).catch((err) => {
    logger.error('Worker fatal error', { err });
    process.exit(1);
  });
}
