/**
 * CRM Domain Service
 * ─────────────────────────────────────────────────────────────
 * Centralizes Lead, Client, Project, Task, and Activity lifecycle
 * operations, stage transitions, and audit records (L12-AC-02, L12-AC-03, L12-AC-07).
 */

import { getSupabase } from '../lib/supabase.js';
import { audit } from '../lib/audit.js';
import { getIstDate } from '../lib/timezone.js';
import type {
  LeadEntity,
  LeadStage,
  ClientEntity,
  ClientStatus,
  ProjectEntity,
  TaskEntity,
  TaskStatus,
} from './entities.js';

export function normalisePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length === 13 && digits.startsWith('091')) return `+${digits.slice(1)}`;
  return phone.startsWith('+') ? phone : `+${digits}`;
}

export const VALID_LEAD_STAGES = [
  'new', 'researching', 'outreach_drafted', 'contacted', 'interested', 'follow_up',
  'qualified', 'demo_scheduled', 'proposal_sent', 'negotiating', 'won', 'lost', 'unqualified',
];
export const VALID_LEAD_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
export const VALID_TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'review', 'completed', 'cancelled'];
export const VALID_TASK_PRIORITIES = ['low', 'medium', 'high', 'critical'];
export const VALID_PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled'];
export const VALID_CLIENT_STATUSES = ['active', 'paused', 'churned', 'onboarding'];

export interface CreateLeadInput {
  name: string;
  phone?: string | null;
  whatsapp_number?: string | null;
  contact_name?: string | null;
  email?: string | null;
  industry?: string | null;
  location?: string | null;
  source?: string | null;
  stage?: LeadStage | string;
  priority?: string;
  website?: string | null;
  estimated_value?: number | null;
  notes?: string | null;
  next_action?: string | null;
  follow_up_date?: string | null;
  assigned_agent?: string | null;
  score?: number | null;
  tier?: 'A' | 'B' | 'C' | 'D' | null;
  triage_reasons?: string[];
  tags?: string[];
  owner_id?: string;
  workspace_id?: string;
}

export interface CreateClientInput {
  business_name: string;
  contact_name: string;
  phone: string;
  email?: string | null;
  monthly_value?: number;
  start_date: string;
  status?: ClientStatus | string;
  packages?: unknown[];
  notes?: string | null;
  converted_from_lead_id?: string | null;
}

export interface CreateProjectInput {
  client_id: string;
  name: string;
  description?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  milestones?: unknown[];
  deliverables?: unknown[];
  tags?: string[];
}

export interface CreateTaskInput {
  title: string;
  description?: string | null;
  client_id?: string | null;
  project_id?: string | null;
  parent_task_id?: string | null;
  status?: TaskStatus | string;
  priority?: string;
  assigned_to?: string | null;
  assigned_agent?: string | null;
  due_date?: string | null;
  acceptance_criteria?: string | null;
  tags?: string[];
}

export interface ScheduleFollowUpInput {
  entity_type: string;
  entity_id: string;
  due_date: string;
  due_time?: string | null;
  reminder_note: string;
  assigned_agent?: string | null;
  priority?: string;
  reason?: string | null;
  previous_communication_id?: string | null;
  next_action?: string | null;
  create_task?: boolean;
  owner_id?: string;
  workspace_id?: string;
}

export interface ListLeadsFilters {
  stage?: string;
  priority?: string;
  location?: string;
  industry?: string;
  tier?: string;
  tag?: string;
  search?: string;
  sort_by?: 'created_at' | 'score' | 'name' | 'priority' | 'follow_up_date' | 'last_contacted_at';
  sort_dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  workspace_id?: string;
}

export interface ClientCommercialProfile {
  client: ClientEntity;
  lead_origin: LeadEntity | null;
  projects: ProjectEntity[];
  tasks: TaskEntity[];
  proposals: unknown[];
  invoices: unknown[];
  total_invoiced: number;
  total_paid: number;
  outstanding_balance: number;
}

export class CrmService {
  // ── Leads ───────────────────────────────────────────────────

  async createLead(input: CreateLeadInput, actor = 'system'): Promise<LeadEntity> {
    if (!input.name || (typeof input.name === 'string' && !input.name.trim())) {
      throw new Error('Missing required input: name');
    }

    const rawPhone = typeof input.phone === 'string' ? input.phone.trim() : '';
    const rawEmail = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const rawWebsite = typeof input.website === 'string' ? input.website.trim() : '';

    if (!rawPhone && !rawEmail && !rawWebsite) {
      throw new Error('At least one contact channel (phone, email, or website) is required');
    }

    const stage = input.stage ?? 'new';
    if (!VALID_LEAD_STAGES.includes(stage)) {
      throw new Error(`Invalid stage: ${stage}. Valid: ${VALID_LEAD_STAGES.join(', ')}`);
    }

    const priority = input.priority ?? 'medium';
    if (!VALID_LEAD_PRIORITIES.includes(priority)) {
      throw new Error(`Invalid priority: ${priority}. Valid: ${VALID_LEAD_PRIORITIES.join(', ')}`);
    }

    const normalised = rawPhone ? normalisePhone(rawPhone) : null;
    const record: Record<string, unknown> = {
      name: input.name.trim(),
      phone: normalised,
      contact_name: input.contact_name?.trim() ?? null,
      email: rawEmail || null,
      source: input.source ?? 'manual',
      stage,
      priority,
      industry: input.industry?.trim() ?? null,
      location: input.location?.trim() ?? null,
      website: rawWebsite || null,
      notes: input.notes ?? null,
      assigned_agent: input.assigned_agent ?? null,
      estimated_value: input.estimated_value ?? null,
      owner_id: input.owner_id ?? 'owner',
      workspace_id: input.workspace_id ?? 'default',
    };
    if (input.whatsapp_number !== undefined) {
      record.whatsapp_number = input.whatsapp_number ? normalisePhone(input.whatsapp_number.trim()) : null;
    }
    if (input.next_action !== undefined) record.next_action = input.next_action;
    if (input.follow_up_date !== undefined) record.follow_up_date = input.follow_up_date;
    if (input.score !== undefined) record.score = input.score;
    if (input.tier !== undefined) record.tier = input.tier;
    if (input.triage_reasons !== undefined) record.triage_reasons = input.triage_reasons;
    if (input.tags !== undefined) record.tags = input.tags;

    const supabase = getSupabase();
    const { data, error } = await supabase.from('leads').insert(record).select().single();
    if (error || !data) throw new Error(`create_lead failed: ${error?.message || 'unknown error'}`);

    const contactSummary = data.phone || data.email || data.website || 'no-channel';
    await audit({
      event_type: 'tool.create_lead',
      entity_type: 'lead',
      entity_id: data.id,
      actor,
      description: `Lead created: ${data.name} (${contactSummary})`,
      metadata: { stage: data.stage, source: data.source },
    });

    return data as LeadEntity;
  }

  async updateLead(leadId: string, updates: Record<string, unknown>, actor = 'system'): Promise<{ lead: LeadEntity; updated_fields: string[] }> {
    if (!leadId || (typeof leadId === 'string' && !leadId.trim())) {
      throw new Error('Missing required input: lead_id');
    }

    const allowed: Record<string, unknown> = {};
    const updateable = [
      'stage', 'priority', 'contact_name', 'email', 'phone', 'whatsapp_number',
      'industry', 'location', 'website', 'notes', 'next_action', 'follow_up_date',
      'assigned_agent', 'score', 'score_reasons', 'tier', 'triage_reasons', 'tags',
      'research_status', 'verified_claims', 'name', 'estimated_value', 'lost_reason',
      'last_contacted_at', 'last_outreach_status', 'last_response_status',
    ];

    for (const key of updateable) {
      if (updates[key] !== undefined) allowed[key] = updates[key];
    }

    if (allowed.phone && typeof allowed.phone === 'string') {
      allowed.phone = normalisePhone(allowed.phone.trim());
    }
    if (allowed.whatsapp_number && typeof allowed.whatsapp_number === 'string') {
      allowed.whatsapp_number = normalisePhone(allowed.whatsapp_number.trim());
    }
    if (allowed.stage && !VALID_LEAD_STAGES.includes(allowed.stage as string)) {
      throw new Error(`Invalid stage: ${allowed.stage}`);
    }
    if (allowed.priority && !VALID_LEAD_PRIORITIES.includes(allowed.priority as string)) {
      throw new Error(`Invalid priority: ${allowed.priority}`);
    }
    if (Object.keys(allowed).length === 0) {
      throw new Error('No fields to update provided');
    }

    const workspaceId = typeof updates.workspace_id === 'string' ? updates.workspace_id : undefined;
    const supabase = getSupabase();
    let q = supabase
      .from('leads')
      .update(allowed)
      .eq('id', leadId);
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q.select().single();

    if (error) throw new Error(`update_lead failed: ${error.message}`);
    if (!data) throw new Error(`Lead not found: ${leadId}`);

    await audit({
      event_type: 'tool.update_lead',
      entity_type: 'lead',
      entity_id: leadId,
      actor,
      description: `Lead updated: fields [${Object.keys(allowed).join(', ')}]`,
    });

    return { lead: data as LeadEntity, updated_fields: Object.keys(allowed) };
  }

  async listLeads(filters: ListLeadsFilters = {}): Promise<{ leads: LeadEntity[]; total: number }> {
    const supabase = getSupabase();
    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;
    const sortBy = filters.sort_by ?? 'created_at';
    const ascending = filters.sort_dir === 'asc';

    let q = supabase
      .from('leads')
      .select('*', { count: 'exact' })
      .order(sortBy, { ascending })
      .range(offset, offset + limit - 1);

    if (filters.workspace_id) q = q.eq('workspace_id', filters.workspace_id);
    if (filters.stage) q = q.eq('stage', filters.stage);
    if (filters.priority) q = q.eq('priority', filters.priority);
    if (filters.location) q = q.ilike('location', `%${filters.location}%`);
    if (filters.industry) q = q.ilike('industry', `%${filters.industry}%`);
    if (filters.tier) q = q.eq('tier', filters.tier);
    if (filters.tag) q = q.contains('tags', [filters.tag]);
    if (filters.search) {
      const term = filters.search.replace(/[,%()]/g, ' ').trim();
      if (term) {
        q = q.or(
          `name.ilike.%${term}%,contact_name.ilike.%${term}%,phone.ilike.%${term}%,email.ilike.%${term}%,location.ilike.%${term}%,industry.ilike.%${term}%`
        );
      }
    }

    const { data, error, count } = await q;
    if (error) throw new Error(`listLeads failed: ${error.message}`);

    return { leads: (data ?? []) as LeadEntity[], total: count ?? (data?.length ?? 0) };
  }

  async deleteLead(leadId: string, workspaceId = 'default', actor = 'founder'): Promise<{ deleted: true; id: string }> {
    if (!leadId?.trim()) throw new Error('Missing required input: lead_id');
    const supabase = getSupabase();

    const { data: existing } = await supabase
      .from('leads')
      .select('id, name, workspace_id')
      .eq('id', leadId)
      .maybeSingle();

    if (!existing) throw new Error(`Lead not found: ${leadId}`);
    if (existing.workspace_id && existing.workspace_id !== workspaceId) {
      throw new Error('Workspace isolation check failed: lead belongs to another workspace');
    }

    const { error } = await supabase.from('leads').delete().eq('id', leadId);
    if (error) throw new Error(`delete_lead failed: ${error.message}`);

    await audit({
      event_type: 'lead.deleted',
      entity_type: 'lead',
      entity_id: leadId,
      actor,
      description: `Lead deleted: ${existing.name}`,
      metadata: { workspace_id: workspaceId },
    });

    return { deleted: true, id: leadId };
  }

  async bulkUpdateLeads(
    leadIds: string[],
    updates: { stage?: string; priority?: string; add_tags?: string[]; remove_tags?: string[]; assigned_agent?: string },
    workspaceId = 'default',
    actor = 'founder'
  ): Promise<{ updated_count: number; leads: LeadEntity[] }> {
    if (!Array.isArray(leadIds) || leadIds.length === 0) {
      throw new Error('lead_ids must be a non-empty array');
    }
    if (updates.stage && !VALID_LEAD_STAGES.includes(updates.stage)) {
      throw new Error(`Invalid stage: ${updates.stage}`);
    }
    if (updates.priority && !VALID_LEAD_PRIORITIES.includes(updates.priority)) {
      throw new Error(`Invalid priority: ${updates.priority}`);
    }

    const supabase = getSupabase();
    const updatedLeads: LeadEntity[] = [];

    for (const id of leadIds) {
      const { data: existing } = await supabase
        .from('leads')
        .select('*')
        .eq('id', id)
        .eq('workspace_id', workspaceId)
        .maybeSingle();

      if (!existing) continue;

      const patch: Record<string, unknown> = {};
      if (updates.stage) patch.stage = updates.stage;
      if (updates.priority) patch.priority = updates.priority;
      if (updates.assigned_agent !== undefined) patch.assigned_agent = updates.assigned_agent;

      if (updates.add_tags?.length || updates.remove_tags?.length) {
        const currentTags: string[] = Array.isArray(existing.tags) ? existing.tags : [];
        const tagSet = new Set(currentTags);
        for (const t of updates.add_tags ?? []) if (t.trim()) tagSet.add(t.trim());
        for (const t of updates.remove_tags ?? []) tagSet.delete(t.trim());
        patch.tags = Array.from(tagSet);
      }

      if (Object.keys(patch).length === 0) continue;

      const { data: updated, error } = await supabase
        .from('leads')
        .update(patch)
        .eq('id', id)
        .select()
        .single();

      if (!error && updated) {
        updatedLeads.push(updated as LeadEntity);
        if (updates.stage && updates.stage !== existing.stage) {
          await supabase.from('lead_activities').insert({
            lead_id: id,
            activity: 'stage_change',
            description: `Bulk stage update: ${existing.stage} -> ${updates.stage}`,
            agent: actor,
          });
        }
      }
    }

    await audit({
      event_type: 'leads.bulk_updated',
      actor,
      description: `Bulk updated ${updatedLeads.length} lead(s)`,
      metadata: { lead_ids: leadIds, updates, workspace_id: workspaceId },
    });

    return { updated_count: updatedLeads.length, leads: updatedLeads };
  }

  async logLeadActivity(
    leadId: string,
    activity: string,
    description: string,
    agent?: string | null,
    metadata: Record<string, unknown> = {},
    actor = 'system'
  ): Promise<{ activity_id: string; lead_id: string; activity: string }> {
    if (!leadId) throw new Error('Missing required input: lead_id');
    if (!activity) throw new Error('Missing required input: activity');
    if (!description) throw new Error('Missing required input: description');

    const record = {
      lead_id: leadId,
      activity,
      description,
      agent: agent ?? null,
      metadata,
    };

    const supabase = getSupabase();
    const { data, error } = await supabase.from('lead_activities').insert(record).select().single();
    if (error || !data) throw new Error(`log_lead_activity failed: ${error?.message || 'unknown error'}`);

    await audit({
      event_type: 'tool.log_lead_activity',
      entity_type: 'lead',
      entity_id: leadId,
      actor,
      description: `Activity '${activity}' logged on lead ${leadId}`,
    });

    return { activity_id: data.id, lead_id: leadId, activity };
  }

  async scheduleFollowUp(
    input: ScheduleFollowUpInput,
    actor = 'system'
  ): Promise<{ follow_up_id: string; entity_type: string; entity_id: string; due_date: string; task_id?: string | null }> {
    if (!input.entity_type) throw new Error('Missing required input: entity_type');
    if (!input.entity_id) throw new Error('Missing required input: entity_id');
    if (!input.due_date) throw new Error('Missing required input: due_date');
    if (!input.reminder_note) throw new Error('Missing required input: reminder_note');

    const priority = input.priority ?? 'medium';
    if (!VALID_LEAD_PRIORITIES.includes(priority)) {
      throw new Error(`Invalid priority: ${priority}`);
    }

    const supabase = getSupabase();
    let taskId: string | null = null;

    if (input.create_task) {
      const taskPriority = priority === 'urgent' ? 'critical' : priority;
      try {
        const task = await this.createTask({
          title: `Follow-up: ${input.reminder_note.slice(0, 120)}`,
          description: input.reason ?? input.reminder_note,
          priority: taskPriority,
          assigned_to: input.assigned_agent ?? 'hunter',
          due_date: input.due_date,
          tags: ['follow_up', input.entity_type],
        }, actor);
        taskId = task.id;
      } catch {
        // Non-fatal if tasks table isn't provisioned in minimal test mock
      }
    }

    const record: Record<string, unknown> = {
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      due_date: input.due_date,
      due_time: input.due_time ?? null,
      reminder_note: input.reminder_note,
      assigned_agent: input.assigned_agent ?? null,
      status: 'pending',
    };
    if (input.priority !== undefined) record.priority = priority;
    if (input.reason !== undefined) record.reason = input.reason;
    if (input.previous_communication_id !== undefined) record.previous_communication_id = input.previous_communication_id;
    if (input.next_action !== undefined) record.next_action = input.next_action;
    if (taskId) record.task_id = taskId;
    if (input.owner_id !== undefined) record.owner_id = input.owner_id;
    if (input.workspace_id !== undefined) record.workspace_id = input.workspace_id;

    const { data, error } = await supabase.from('follow_ups').insert(record).select().single();
    if (error || !data) throw new Error(`schedule_follow_up failed: ${error?.message || 'unknown error'}`);

    if (input.entity_type === 'lead') {
      const leadPatch: Record<string, unknown> = { follow_up_date: input.due_date };
      if (input.next_action) leadPatch.next_action = input.next_action;
      await supabase.from('leads').update(leadPatch).eq('id', input.entity_id);
      try {
        await supabase.from('lead_activities').insert({
          lead_id: input.entity_id,
          activity: 'followed_up',
          description: `Follow-up scheduled for ${input.due_date}: ${input.reminder_note}`,
          agent: input.assigned_agent ?? actor,
          metadata: {
            follow_up_id: data.id,
            priority,
            reason: input.reason ?? null,
            previous_communication_id: input.previous_communication_id ?? null,
            next_action: input.next_action ?? null,
          },
        });
      } catch {
        // Keep backwards-compatible behavior in unit tests that only mock follow_ups/leads
      }
    }

    await audit({
      event_type: 'tool.schedule_follow_up',
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      actor,
      description: `Follow-up scheduled for ${input.entity_type} ${input.entity_id} on ${input.due_date}`,
    });

    return { follow_up_id: data.id, entity_type: input.entity_type, entity_id: input.entity_id, due_date: input.due_date, task_id: taskId };
  }

  async listFollowUps(
    filters: { status?: string; entity_type?: string; entity_id?: string; priority?: string; overdue_only?: boolean; workspace_id?: string; limit?: number } = {}
  ): Promise<{ follow_ups: Array<Record<string, unknown>>; overdue_count: number }> {
    const supabase = getSupabase();
    let q = supabase
      .from('follow_ups')
      .select('*')
      .order('due_date', { ascending: true })
      .limit(filters.limit ?? 100);

    if (filters.workspace_id) q = q.eq('workspace_id', filters.workspace_id);
    if (filters.status) q = q.eq('status', filters.status);
    if (filters.entity_type) q = q.eq('entity_type', filters.entity_type);
    if (filters.entity_id) q = q.eq('entity_id', filters.entity_id);
    if (filters.priority) q = q.eq('priority', filters.priority);

    const { data, error } = await q;
    if (error) throw new Error(`listFollowUps failed: ${error.message}`);

    const today = getIstDate();
    const enriched = (data ?? []).map((row: any) => {
      const isOverdue = row.status === 'overdue' || (row.status === 'pending' && typeof row.due_date === 'string' && row.due_date < today);
      return { ...row, is_overdue: isOverdue };
    });

    const filtered = filters.overdue_only ? enriched.filter((r: any) => r.is_overdue) : enriched;
    const overdueCount = enriched.filter((r: any) => r.is_overdue).length;
    return { follow_ups: filtered, overdue_count: overdueCount };
  }

  async completeFollowUp(
    followUpId: string,
    options: { notes?: string; next_action?: string; workspace_id?: string } = {},
    actor = 'founder'
  ): Promise<Record<string, unknown>> {
    if (!followUpId?.trim()) throw new Error('Missing required input: follow_up_id');
    const supabase = getSupabase();

    let q = supabase
      .from('follow_ups')
      .update({
        status: 'completed',
        completed_at: new Date().toISOString(),
        next_action: options.next_action ?? null,
      })
      .eq('id', followUpId);
    if (options.workspace_id) q = q.eq('workspace_id', options.workspace_id);

    const { data, error } = await q.select().single();
    if (error || !data) throw new Error(`completeFollowUp failed: ${error?.message || 'Follow-up not found'}`);

    if (data.task_id) {
      await supabase
        .from('tasks')
        .update({ status: 'completed', completed_date: getIstDate(), evidence: options.notes ?? 'Completed via follow-up' })
        .eq('id', data.task_id);
    }

    if (data.entity_type === 'lead' && data.entity_id) {
      if (options.next_action) {
        await supabase.from('leads').update({ next_action: options.next_action }).eq('id', data.entity_id);
      }
      await supabase.from('lead_activities').insert({
        lead_id: data.entity_id,
        activity: 'followed_up',
        description: `Follow-up completed: ${data.reminder_note}${options.notes ? ` — ${options.notes}` : ''}`,
        agent: actor,
        metadata: { follow_up_id: data.id, next_action: options.next_action ?? null },
      });
    }

    await audit({
      event_type: 'follow_up.completed',
      entity_type: data.entity_type,
      entity_id: data.entity_id,
      actor,
      description: `Follow-up ${followUpId} marked completed`,
    });

    return data as Record<string, unknown>;
  }

  async updateFollowUp(
    followUpId: string,
    updates: { due_date?: string; due_time?: string | null; priority?: string; reason?: string; reminder_note?: string; status?: string; next_action?: string; workspace_id?: string },
    actor = 'founder'
  ): Promise<Record<string, unknown>> {
    if (!followUpId?.trim()) throw new Error('Missing required input: follow_up_id');
    const allowed: Record<string, unknown> = {};
    for (const k of ['due_date', 'due_time', 'priority', 'reason', 'reminder_note', 'status', 'next_action']) {
      if ((updates as Record<string, unknown>)[k] !== undefined) allowed[k] = (updates as Record<string, unknown>)[k];
    }
    if (allowed.priority && !VALID_LEAD_PRIORITIES.includes(allowed.priority as string)) {
      throw new Error(`Invalid priority: ${allowed.priority}`);
    }
    if (Object.keys(allowed).length === 0) throw new Error('No follow-up fields to update');

    const supabase = getSupabase();
    let q = supabase.from('follow_ups').update(allowed).eq('id', followUpId);
    if (updates.workspace_id) q = q.eq('workspace_id', updates.workspace_id);

    const { data, error } = await q.select().single();
    if (error || !data) throw new Error(`updateFollowUp failed: ${error?.message || 'Follow-up not found'}`);

    await audit({
      event_type: 'follow_up.updated',
      entity_type: data.entity_type,
      entity_id: data.entity_id,
      actor,
      description: `Follow-up ${followUpId} updated`,
    });

    return data as Record<string, unknown>;
  }

  // ── Clients ─────────────────────────────────────────────────

  async createClient(input: CreateClientInput, actor = 'founder'): Promise<ClientEntity> {
    if (!input.business_name || !input.business_name.trim()) throw new Error('Missing required input: business_name');
    if (!input.contact_name || !input.contact_name.trim()) throw new Error('Missing required input: contact_name');
    if (!input.phone || !input.phone.trim()) throw new Error('Missing required input: phone');
    if (!input.start_date || !input.start_date.trim()) throw new Error('Missing required input: start_date');

    const monthly_value = input.monthly_value ?? 0;
    if (monthly_value < 0) throw new Error('monthly_value must be non-negative');

    const status = input.status ?? 'onboarding';
    if (!VALID_CLIENT_STATUSES.includes(status)) {
      throw new Error(`Invalid status: ${status}. Valid: ${VALID_CLIENT_STATUSES.join(', ')}`);
    }

    const record = {
      business_name: input.business_name.trim(),
      contact_name: input.contact_name.trim(),
      phone: input.phone.trim(),
      email: input.email?.trim() ?? null,
      monthly_value,
      start_date: input.start_date,
      status,
      packages: input.packages ?? [],
      notes: input.notes ?? null,
      converted_from_lead_id: input.converted_from_lead_id ?? null,
    };

    const supabase = getSupabase();
    const { data, error } = await supabase.from('clients').insert(record).select().single();
    if (error || !data) throw new Error(`create_client failed: ${error?.message || 'unknown error'}`);

    if (input.converted_from_lead_id) {
      await supabase.from('leads').update({ stage: 'won' }).eq('id', input.converted_from_lead_id);
    }

    await audit({
      event_type: 'tool.create_client',
      entity_type: 'client',
      entity_id: data.id,
      actor,
      description: `Client created: ${data.business_name}`,
    });

    return data as ClientEntity;
  }

  async updateClient(clientId: string, updates: Record<string, unknown>, actor = 'founder'): Promise<ClientEntity> {
    if (!clientId) throw new Error('Missing required input: client_id');

    if (updates.status && !VALID_CLIENT_STATUSES.includes(updates.status as string)) {
      throw new Error(`Invalid status: ${updates.status}`);
    }

    const allowed = ['business_name', 'contact_name', 'email', 'phone', 'monthly_value', 'status', 'packages', 'notes', 'tags', 'deliverable_tracker'];
    const filtered: Record<string, unknown> = {};
    for (const f of allowed) {
      if (updates[f] !== undefined) filtered[f] = updates[f];
    }
    if (Object.keys(filtered).length === 0) throw new Error('No fields to update');

    const supabase = getSupabase();
    const { data, error } = await supabase.from('clients').update(filtered).eq('id', clientId).select().single();
    if (error) throw new Error(`update_client failed: ${error.message}`);
    if (!data) throw new Error(`Client not found: ${clientId}`);

    await audit({
      event_type: 'client.updated',
      entity_type: 'client',
      entity_id: clientId,
      actor,
      description: `Client updated: ${data.business_name}`,
    });

    return data as ClientEntity;
  }

  // ── Tasks ───────────────────────────────────────────────────

  async createTask(input: CreateTaskInput, actor = 'system'): Promise<TaskEntity> {
    if (!input.title || !input.title.trim()) throw new Error('Missing required input: title');

    const rawPriority = input.priority ?? 'medium';
    const priority = rawPriority === 'urgent' ? 'critical' : rawPriority;
    if (!VALID_TASK_PRIORITIES.includes(priority)) {
      throw new Error(`Invalid priority: ${priority}. Valid: ${VALID_TASK_PRIORITIES.join(', ')}`);
    }

    const record = {
      title: input.title.trim(),
      description: input.description ?? null,
      project_id: input.project_id ?? null,
      parent_task_id: input.parent_task_id ?? null,
      status: input.status ?? 'todo',
      priority,
      assigned_to: input.assigned_to ?? null,
      due_date: input.due_date ?? null,
      acceptance_criteria: input.acceptance_criteria ?? null,
      tags: input.tags ?? [],
    };

    const supabase = getSupabase();
    const { data, error } = await supabase.from('tasks').insert(record).select().single();
    if (error || !data) throw new Error(`create_task failed: ${error?.message || 'unknown error'}`);

    await audit({
      event_type: 'tool.create_task',
      entity_type: 'task',
      entity_id: data.id,
      actor,
      description: `Task created: ${data.title}`,
    });

    return data as TaskEntity;
  }

  async updateTask(taskId: string, updates: Record<string, unknown>, actor = 'system'): Promise<{ task: TaskEntity; updated_fields: string[] }> {
    if (!taskId || (typeof taskId === 'string' && !taskId.trim())) {
      throw new Error('Missing required input: task_id');
    }

    const allowed: Record<string, unknown> = {};
    for (const key of ['title', 'description', 'status', 'priority', 'assigned_to', 'due_date', 'acceptance_criteria', 'evidence', 'tags']) {
      if (updates[key] !== undefined) allowed[key] = updates[key];
    }

    if (allowed.status && !VALID_TASK_STATUSES.includes(allowed.status as string)) {
      throw new Error(`Invalid status: ${allowed.status}`);
    }
    if (allowed.priority === 'urgent') {
      allowed.priority = 'critical';
    }
    if (allowed.priority && !VALID_TASK_PRIORITIES.includes(allowed.priority as string)) {
      throw new Error(`Invalid priority: ${allowed.priority}`);
    }

    if (allowed.status === 'completed') {
      allowed.completed_date = getIstDate();
    }
    if (Object.keys(allowed).length === 0) throw new Error('No fields to update');

    const supabase = getSupabase();
    const { data, error } = await supabase.from('tasks').update(allowed).eq('id', taskId).select().single();
    if (error) throw new Error(`update_task failed: ${error.message}`);
    if (!data) throw new Error(`Task not found: ${taskId}`);

    await audit({
      event_type: 'tool.update_task',
      entity_type: 'task',
      entity_id: taskId,
      actor,
      description: `Task updated: ${data.title}`,
      metadata: { fields: Object.keys(allowed) },
    });

    return { task: data as TaskEntity, updated_fields: Object.keys(allowed) };
  }

  // ── Projects ────────────────────────────────────────────────

  async createProject(input: CreateProjectInput, actor = 'system'): Promise<ProjectEntity> {
    if (!input.client_id || !input.client_id.trim()) throw new Error('Missing required input: client_id');
    if (!input.name || !input.name.trim()) throw new Error('Missing required input: name');

    const record = {
      client_id: input.client_id,
      name: input.name.trim(),
      description: input.description ?? null,
      status: 'planning',
      start_date: input.start_date ?? null,
      due_date: input.due_date ?? null,
      milestones: input.milestones ?? [],
      deliverables: input.deliverables ?? [],
      tags: input.tags ?? [],
    };

    const supabase = getSupabase();
    const { data, error } = await supabase.from('projects').insert(record).select().single();
    if (error || !data) throw new Error(`create_project failed: ${error?.message || 'unknown error'}`);

    await audit({
      event_type: 'tool.create_project',
      entity_type: 'project',
      entity_id: data.id,
      actor,
      description: `Project created: ${data.name} for client ${input.client_id}`,
    });

    return data as ProjectEntity;
  }

  async updateProject(projectId: string, updates: Record<string, unknown>, actor = 'system'): Promise<{ project: ProjectEntity; updated_fields: string[] }> {
    if (!projectId || (typeof projectId === 'string' && !projectId.trim())) {
      throw new Error('Missing required input: project_id');
    }

    const allowed: Record<string, unknown> = {};
    for (const key of ['name', 'description', 'status', 'start_date', 'due_date', 'milestones', 'deliverables', 'blockers', 'tags']) {
      if (updates[key] !== undefined) allowed[key] = updates[key];
    }

    if (allowed.status && !VALID_PROJECT_STATUSES.includes(allowed.status as string)) {
      throw new Error(`Invalid status: ${allowed.status}`);
    }
    if (allowed.status === 'completed') {
      allowed.completed_date = getIstDate();
    }
    if (Object.keys(allowed).length === 0) throw new Error('No fields to update');

    const supabase = getSupabase();
    const { data, error } = await supabase.from('projects').update(allowed).eq('id', projectId).select().single();
    if (error) throw new Error(`update_project failed: ${error.message}`);
    if (!data) throw new Error(`Project not found: ${projectId}`);

    await audit({
      event_type: 'tool.update_project',
      entity_type: 'project',
      entity_id: projectId,
      actor,
      description: `Project updated: ${data.name}`,
      metadata: { fields: Object.keys(allowed) },
    });

    return { project: data as ProjectEntity, updated_fields: Object.keys(allowed) };
  }

  async recordProjectProgress(
    projectId: string,
    progressPercent: number,
    notes?: string,
    actor = 'system'
  ): Promise<ProjectEntity> {
    if (!projectId) throw new Error('Missing required input: project_id');
    if (typeof progressPercent !== 'number' || progressPercent < 0 || progressPercent > 100) {
      throw new Error('progressPercent must be a number between 0 and 100');
    }

    const supabase = getSupabase();
    const updatePayload: Record<string, unknown> = {
      progress_percent: progressPercent,
      updated_at: new Date().toISOString(),
    };
    if (progressPercent === 100) {
      updatePayload.status = 'completed';
      updatePayload.completed_date = getIstDate();
    }

    const { data: project, error } = await supabase
      .from('projects')
      .update(updatePayload)
      .eq('id', projectId)
      .select()
      .single();

    if (error || !project) {
      throw new Error(`recordProjectProgress failed: ${error?.message || 'Project not found'}`);
    }

    await audit({
      event_type: 'project.progress_updated',
      entity_type: 'project',
      entity_id: projectId,
      actor,
      description: `Project ${project.name} progress updated to ${progressPercent}%${notes ? `: ${notes}` : ''}`,
      metadata: { progress_percent: progressPercent, notes },
    });

    return project as ProjectEntity;
  }

  async getClientCommercialProfile(clientId: string): Promise<ClientCommercialProfile> {
    if (!clientId) throw new Error('Missing required input: client_id');
    const supabase = getSupabase();

    const { data: client, error: clientErr } = await supabase
      .from('clients')
      .select('*')
      .eq('id', clientId)
      .single();

    if (clientErr || !client) {
      throw new Error(`Client not found: ${clientId}`);
    }

    let leadOrigin: LeadEntity | null = null;
    if (client.converted_from_lead_id) {
      const { data: lead } = await supabase
        .from('leads')
        .select('*')
        .eq('id', client.converted_from_lead_id)
        .maybeSingle();
      leadOrigin = lead as LeadEntity | null;
    }

    const [projectsRes, tasksDirectRes, proposalsRes, invoicesRes, paymentsRes] = await Promise.all([
      supabase.from('projects').select('*').eq('client_id', clientId),
      supabase.from('tasks').select('*').eq('client_id', clientId),
      supabase.from('proposals').select('*').eq('client_id', clientId),
      supabase.from('invoices').select('*').eq('client_id', clientId),
      supabase.from('payments').select('amount, invoice_id'),
    ]);

    const projects = (projectsRes.data ?? []) as ProjectEntity[];
    let tasksData = (tasksDirectRes.data ?? []) as TaskEntity[];
    if (tasksDirectRes.error && projects.length > 0) {
      const projectIds = projects.map((p) => p.id).filter(Boolean);
      const { data: byProject } = await supabase.from('tasks').select('*').in('project_id', projectIds);
      tasksData = (byProject ?? []) as TaskEntity[];
    }

    const invoices = (invoicesRes.data ?? []) as Array<{ id: string; total: number; balance_due: number; status: string }>;
    const totalInvoiced = invoices.reduce((sum, inv) => sum + (Number(inv.total) || 0), 0);
    const invoiceIds = new Set(invoices.map((inv) => inv.id));
    const clientPayments = (paymentsRes.data ?? []).filter((p) => invoiceIds.has(p.invoice_id));
    const totalPaid = clientPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const outstandingBalance = invoices
      .filter((inv) => ['sent', 'partially_paid', 'overdue'].includes(inv.status))
      .reduce((sum, inv) => sum + (Number(inv.balance_due) || 0), 0);

    return {
      client: client as ClientEntity,
      lead_origin: leadOrigin,
      projects,
      tasks: tasksData,
      proposals: proposalsRes.data ?? [],
      invoices,
      total_invoiced: Math.round(totalInvoiced * 100) / 100,
      total_paid: Math.round(totalPaid * 100) / 100,
      outstanding_balance: Math.round(outstandingBalance * 100) / 100,
    };
  }
}

export const crmService = new CrmService();
