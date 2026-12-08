/**
 * Tool Dispatcher
 * ─────────────────────────────────────────────────────────────
 * Receives a ToolCallRequest → checks permissions → routes to
 * the correct handler → returns verified result or failure.
 *
 * Key invariants:
 * - Tools with requires_approval=true NEVER execute; they create
 *   an approval_queue record and return 'queued_for_approval'.
 * - Execution evidence is ALWAYS captured — never assumed.
 * - Failures are reported, not hidden.
 */

import { getSupabase } from '../lib/supabase.js';
import { audit } from '../lib/audit.js';
import { logger } from '../lib/logger.js';
import crypto from 'crypto';
import { resolveProviderCredentialInfo } from '../integrations/connectionTester.js';
import { ALLOWED_SCHEDULED_JOBS, defaultWorker } from '../worker/worker.js';
import { hashApprovalPayload } from '../lib/hash.js';

// Tool handlers
import * as webSearch from './tools/webSearch.js';
import * as websiteAudit from './tools/websiteAudit.js';
import * as socialLookup from './tools/socialLookup.js';
import * as saveToDB from './tools/saveToDb.js';
import * as searchKnowledge from './tools/searchKnowledge.js';
import * as draftCompose from './tools/draftCompose.js';
import * as sendEmail from './tools/sendEmail.js';
import * as sendWhatsapp from './tools/sendWhatsapp.js';
import * as crmTools from './tools/crmTools.js';
import * as financeTools from './tools/financeTools.js';
import * as reportingTools from './tools/reportingTools.js';

import { validateToolInput } from '../intelligence/toolRegistry.js';

export interface ToolCallRequest {
  tool_id: string;
  agent_id: string;
  inputs: Record<string, unknown>;
  workflow_run_id?: string;
  job_id?: string;
  is_approved?: boolean;
  correlation_id?: string;
  user_role?: string;
  idempotency_key?: string;
}

export interface ToolResult {
  success: boolean;
  tool_id: string;
  output?: unknown;
  evidence?: string;
  queued_for_approval?: boolean;
  approval_id?: string;
  error?: string;
  duration_ms: number;
  correlation_id?: string;
  timestamp: string;
}

type ToolHandler = (inputs: Record<string, unknown>) => Promise<{
  output: unknown;
  evidence?: string;
}>;

export const HANDLERS: Record<string, ToolHandler> = {
  // Research
  web_search: webSearch.execute,
  website_audit: websiteAudit.execute,
  social_lookup: socialLookup.execute,

  // Knowledge
  search_knowledge: searchKnowledge.execute,
  ingest_knowledge_file: reportingTools.executeIngestKnowledgeFile,

  // Communication — drafts
  draft_whatsapp: draftCompose.executeDraftWhatsApp,
  draft_email: draftCompose.executeDraftEmail,

  // Communication — sends (require_approval=true in DB)
  send_email: sendEmail.execute,
  send_whatsapp: sendWhatsapp.execute,

  // Finance (require_approval=true in DB)
  build_proposal: financeTools.executeBuildProposal,
  build_invoice: financeTools.executeBuildInvoice,

  // CRM — creates
  create_lead: crmTools.executeCreateLead,
  create_client: crmTools.executeCreateClient,
  create_task: crmTools.executeCreateTask,
  create_project: crmTools.executeCreateProject,

  // CRM — updates
  update_lead: crmTools.executeUpdateLead,
  update_task: crmTools.executeUpdateTask,
  update_project: crmTools.executeUpdateProject,

  // CRM — activities
  log_lead_activity: crmTools.executeLogLeadActivity,
  schedule_follow_up: crmTools.executeScheduleFollowUp,

  // Reporting & data
  generate_business_report: reportingTools.executeGenerateBusinessReport,
  export_business_data: reportingTools.executeExportBusinessData,
  sheets_import: reportingTools.executeSheetsImport,

  // Generic DB write (agent-facing)
  save_to_db: saveToDB.execute,

  // Automation — declared adapter stub for disabled/unconfigured n8n
  n8n_trigger: async () => {
    throw new Error('n8n_trigger is reserved for future deployment and is currently unconfigured / disabled');
  },

  // Automation — strictly allowlisted backend worker inspection and control
  manage_worker: async (inputs) => {
    const action = String(inputs.action || '').trim();
    const jobType = inputs.job_type ? String(inputs.job_type).trim() : '';

    const ALLOWED_ACTIONS = ['status', 'start', 'stop', 'restart', 'trigger_job', 'pause_job', 'resume_job'];
    if (!ALLOWED_ACTIONS.includes(action)) {
      throw new Error(`Disallowed worker action '${action}'. Allowed: ${ALLOWED_ACTIONS.join(', ')}`);
    }

    if (['trigger_job', 'pause_job', 'resume_job'].includes(action)) {
      if (!ALLOWED_SCHEDULED_JOBS.includes(jobType as (typeof ALLOWED_SCHEDULED_JOBS)[number])) {
        throw new Error(`Disallowed or missing job_type '${jobType}'. Allowed: ${ALLOWED_SCHEDULED_JOBS.join(', ')}`);
      }
    }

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
    } else if (action === 'trigger_job') {
      const result = await defaultWorker.triggerScheduledJob(jobType, 'thalos_ai');
      return {
        output: {
          action,
          worker: defaultWorker.getStatus(),
          result,
          schedules: defaultWorker.getSchedules(),
        },
        evidence: `Triggered approved worker job '${jobType}' (executed=${result.executed})`,
      };
    } else if (action === 'pause_job') {
      const updated = await defaultWorker.setScheduledJobEnabled(jobType, false, 'thalos_ai');
      return {
        output: { action, schedule: updated, schedules: defaultWorker.getSchedules() },
        evidence: `Paused scheduled job '${jobType}'`,
      };
    } else if (action === 'resume_job') {
      const updated = await defaultWorker.setScheduledJobEnabled(jobType, true, 'thalos_ai');
      return {
        output: { action, schedule: updated, schedules: defaultWorker.getSchedules() },
        evidence: `Resumed scheduled job '${jobType}'`,
      };
    }

    const status = defaultWorker.getStatus();
    const schedules = defaultWorker.getSchedules();
    return {
      output: { action, running: status.running, worker: status, schedules },
      evidence: `Worker status checked (running=${status.running}, schedules=${schedules.length})`,
    };
  },
};

export async function executeTool(req: ToolCallRequest): Promise<ToolResult> {
  const start = Date.now();
  const supabase = getSupabase();

  const makeResult = (partial: Partial<ToolResult>): ToolResult => ({
    success: false,
    tool_id: req.tool_id,
    duration_ms: Date.now() - start,
    correlation_id: req.correlation_id,
    timestamp: new Date().toISOString(),
    ...partial,
  });

  // Load tool definition (with built-in fallback for safe worker control tool)
  const { data: dbTool } = await supabase
    .from('tools')
    .select('*')
    .eq('tool_id', req.tool_id)
    .single();

  const tool = dbTool ?? (req.tool_id === 'manage_worker'
    ? {
        tool_id: 'manage_worker',
        display_name: 'Manage Background Automation Worker',
        status: 'available',
        permission_level: 1,
        requires_approval: false,
        idempotent: false,
        integration_id: null,
        unavailable_reason: null,
      }
    : null);

  if (!tool) {
    return makeResult({ success: false, error: `Tool not found: ${req.tool_id}` });
  }

  // Evaluate availability dynamically when a tool relies on an integration
  const candidateIntegrations = tool.integration_id
    ? (req.tool_id === 'web_search' && tool.integration_id === 'searxng' ? ['searxng', 'tavily'] : [tool.integration_id])
    : [];

  let effectiveStatus = tool.status;
  if (effectiveStatus === 'needs_configuration' && candidateIntegrations.length > 0) {
    for (const integrationId of candidateIntegrations) {
      try {
        const cred = await resolveProviderCredentialInfo(integrationId);
        if (cred.key) {
          effectiveStatus = 'available';
          break;
        }
      } catch {
        // Check next candidate
      }
    }
  }

  // Check availability (S04-AC-03)
  if (effectiveStatus !== 'available' && effectiveStatus !== 'operational') {
    const reason = tool.unavailable_reason ?? `Tool status: ${effectiveStatus}`;
    return makeResult({ success: false, error: reason });
  }

  // Check integration readiness (L11-AC-03, S04-AC-04)
  if (tool.integration_id) {
    const readyStatuses = ['configured', 'connected', 'tested', 'operational'];
    let anyReady = false;
    let lastStatus = 'not_configured';

    for (const integrationId of candidateIntegrations) {
      const { data: integ } = await supabase
        .from('integrations')
        .select('status, display_name')
        .eq('integration_id', integrationId)
        .maybeSingle();

      if (integ) lastStatus = integ.status;
      if (integ && readyStatuses.includes(integ.status)) {
        anyReady = true;
        break;
      }
      const cred = await resolveProviderCredentialInfo(integrationId, integ as any).catch(() => ({ key: null }));
      if (cred.key) {
        anyReady = true;
        break;
      }
    }

    if (!anyReady) {
      return makeResult({
        success: false,
        error: `Tool ${req.tool_id} requires integration '${tool.integration_id}' which is not ready (status: ${lastStatus})`,
      });
    }
  }

  // User authorization check server-side (S04-AC-04)
  if (req.user_role && tool.permission_level >= 2) {
    const role = req.user_role.toLowerCase();
    if (['guest', 'unauthenticated', 'anonymous'].includes(role)) {
      return makeResult({
        success: false,
        error: `User role '${req.user_role}' is not authorized to execute sensitive tool: ${req.tool_id}`,
      });
    }
  }

  // Check agent exists and is allowed to use this tool (S07-AC-03, S04-AC-04)
  const { data: agent } = await supabase
    .from('agents')
    .select('allowed_tools, prohibited_actions')
    .eq('agent_id', req.agent_id)
    .single();

  if (!agent) {
    return makeResult({
      success: false,
      error: `Agent not found or unregistered: ${req.agent_id}`,
    });
  }

  if (Array.isArray(agent.prohibited_actions) && agent.prohibited_actions.includes(req.tool_id)) {
    return makeResult({
      success: false,
      error: `Action explicitly prohibited for agent ${req.agent_id}: ${req.tool_id}`,
    });
  }

  const isBuiltinWorkerAllowed =
    req.tool_id === 'manage_worker' &&
    ['thalos', 'operator', 'analyst'].includes(req.agent_id) &&
    !(Array.isArray(agent.prohibited_actions) && agent.prohibited_actions.includes('manage_worker'));

  if (!isBuiltinWorkerAllowed && (!Array.isArray(agent.allowed_tools) || !agent.allowed_tools.includes(req.tool_id))) {
    return makeResult({
      success: false,
      error: `Agent ${req.agent_id} is not permitted to use tool: ${req.tool_id}`,
    });
  }

  // Schema input validation (L11-AC-02, S04-AC-01, S04-AC-04)
  const validation = validateToolInput(req.tool_id, req.inputs);
  if (!validation.valid) {
    return makeResult({
      success: false,
      error: validation.errors.join('; '),
    });
  }

  // Safe duplicate detection / idempotency (S04-AC-06)
  const inputsHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(req.inputs))
    .digest('hex');

  if (tool.idempotent || req.idempotency_key) {
    try {
      let existingQuery = supabase
        .from('tool_executions')
        .select('*')
        .eq('tool_id', req.tool_id)
        .eq('status', 'completed');

      if (req.idempotency_key) {
        existingQuery = existingQuery.eq('idempotency_key', req.idempotency_key);
      } else {
        existingQuery = existingQuery.eq('inputs_hash', inputsHash);
      }

      const { data: existingExec } = await existingQuery.limit(1).maybeSingle();
      if (existingExec) {
        logger.info('Returning idempotent tool execution result', {
          tool_id: req.tool_id,
          execId: existingExec.id,
        });
        return makeResult({
          success: true,
          output: existingExec.output,
          evidence: `[Idempotent replay] ${existingExec.evidence ?? 'Previous successful execution reused'}`,
        });
      }
    } catch {
      // If tool_executions query fails or table is mocked, proceed to execute
    }
  }

  // Create execution record
  const { data: execRecord } = await supabase.from('tool_executions').insert({
    tool_id: req.tool_id,
    agent_id: req.agent_id,
    job_id: req.job_id ?? null,
    workflow_run_id: req.workflow_run_id ?? null,
    status: 'running',
    inputs_hash: inputsHash,
    idempotency_key: req.idempotency_key ?? null,
  }).select().single();

  const execId = execRecord?.id;

  // If tool requires approval, queue it and return (unless already approved) (S04-AC-04)
  if (tool.requires_approval && !req.is_approved) {
    const approvalPayload = { tool_id: req.tool_id, inputs: req.inputs };
    const payloadHash = hashApprovalPayload(approvalPayload);

    // Prevent duplicate pending approval requests for the same payload
    try {
      const { data: existingApproval } = await supabase
        .from('approval_queue')
        .select('id, expires_at')
        .eq('status', 'pending')
        .eq('payload_hash', payloadHash)
        .limit(1)
        .maybeSingle();

      if (
        existingApproval?.id &&
        (!existingApproval.expires_at || new Date(existingApproval.expires_at) > new Date())
      ) {
        if (execId) {
          await supabase.from('tool_executions').update({
            status: 'completed',
            output: { queued_for_approval: true, approval_id: existingApproval.id, deduplicated: true },
            evidence: `Reused pending approval: ${existingApproval.id}`,
            completed_at: new Date().toISOString(),
            duration_ms: Date.now() - start,
          }).eq('id', execId);
        }
        return makeResult({
          success: true,
          queued_for_approval: true,
          approval_id: existingApproval.id,
          evidence: `Reused pending approval: ${existingApproval.id}`,
        });
      }
    } catch {
      // Proceed to insert if duplicate check query is unsupported in a mock
    }

    const { data: approval, error: approvalError } = await supabase.from('approval_queue').insert({
      action: `${tool.display_name} by ${req.agent_id}`,
      agent: req.agent_id,
      target_name: (req.inputs.target_name as string) ?? req.tool_id,
      payload: approvalPayload,
      payload_hash: payloadHash,
      workflow_run_id: req.workflow_run_id ?? null,
    }).select().single();

    if (approvalError || !approval?.id) {
      const errMsg = approvalError?.message
        ? `Failed to queue approval: ${approvalError.message}`
        : 'Failed to queue approval: no approval record returned';
      logger.error('Approval queue insertion failed', {
        tool_id: req.tool_id,
        agent_id: req.agent_id,
        error: errMsg,
        correlation_id: req.correlation_id,
      });

      if (execId) {
        await supabase.from('tool_executions').update({
          status: 'failed',
          error: errMsg,
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - start,
        }).eq('id', execId);
      }

      await audit({
        event_type: 'tool.failed',
        agent: req.agent_id,
        description: `${tool.display_name} approval queuing failed: ${errMsg}`,
        metadata: { tool_id: req.tool_id, error: errMsg, correlation_id: req.correlation_id },
      });

      return makeResult({
        success: false,
        error: errMsg,
      });
    }

    if (execId) {
      await supabase.from('tool_executions').update({
        status: 'completed',
        output: { queued_for_approval: true, approval_id: approval.id },
        evidence: `Queued for approval: ${approval.id}`,
        completed_at: new Date().toISOString(),
        duration_ms: Date.now() - start,
      }).eq('id', execId);
    }

    return makeResult({
      success: true,
      queued_for_approval: true,
      approval_id: approval.id,
      evidence: `Queued for approval: ${approval.id}`,
    });
  }

  // Execute the tool (S04-AC-02)
  const handler = HANDLERS[req.tool_id];
  if (!handler) {
    const err = `No handler implemented for tool: ${req.tool_id}`;
    if (execId) await supabase.from('tool_executions').update({ status: 'failed', error: err, completed_at: new Date().toISOString(), duration_ms: Date.now() - start }).eq('id', execId);
    return makeResult({ success: false, error: err });
  }

  try {
    const { output, evidence } = await handler(req.inputs);
    const duration = Date.now() - start;

    if (execId) {
      await supabase.from('tool_executions').update({
        status: 'completed',
        output,
        evidence: evidence ?? 'Handler completed without specific evidence',
        verification_status: evidence ? 'verified' : 'unverified',
        completed_at: new Date().toISOString(),
        duration_ms: duration,
      }).eq('id', execId);
    }

    await audit({
      event_type: 'tool.executed',
      agent: req.agent_id,
      description: `${tool.display_name} completed (${duration}ms)`,
      metadata: { tool_id: req.tool_id, evidence, correlation_id: req.correlation_id },
    });

    return makeResult({
      success: true,
      output,
      evidence: evidence ?? 'Handler completed without specific evidence',
    });

  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const duration = Date.now() - start;
    logger.error('Tool execution failed', { tool_id: req.tool_id, error: errMsg, correlation_id: req.correlation_id });

    if (execId) {
      await supabase.from('tool_executions').update({
        status: 'failed',
        error: errMsg,
        completed_at: new Date().toISOString(),
        duration_ms: duration,
      }).eq('id', execId);
    }

    await audit({
      event_type: 'tool.failed',
      agent: req.agent_id,
      description: `${tool.display_name} failed: ${errMsg}`,
      metadata: { tool_id: req.tool_id, error: errMsg, correlation_id: req.correlation_id },
    });

    return makeResult({
      success: false,
      error: errMsg,
    });
  }
}
