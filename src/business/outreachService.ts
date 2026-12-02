/**
 * Outreach Engine Service
 * ─────────────────────────────────────────────────────────────
 * Campaigns, message templates, {{variable}} substitution & validation,
 * approval-gated WhatsApp/email preparation, truthful click-to-chat
 * tracking (no false sent claims), response logging, and history.
 */

import crypto from 'crypto';
import { getSupabase } from '../lib/supabase.js';
import { audit } from '../lib/audit.js';
import { logger } from '../lib/logger.js';
import { crmService, normalisePhone } from './crmService.js';

export const SUPPORTED_TEMPLATE_VARIABLES = [
  'business_name',
  'contact_name',
  'city',
  'service_name',
  'phone',
  'whatsapp_number',
  'email',
  'website',
  'industry',
  'stage',
] as const;

export type ResponseClassification =
  | 'interested'
  | 'later'
  | 'not_interested'
  | 'wrong_number'
  | 'opt_out'
  | 'replied';

export function extractTemplateVariables(templateBody: string): string[] {
  const matches = templateBody.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g);
  const vars = new Set<string>();
  for (const m of matches) {
    if (m[1]) vars.add(m[1]);
  }
  return Array.from(vars);
}

export function formatWaDigits(phone: string): string {
  const normalised = normalisePhone(phone || '');
  return normalised.replace(/\D/g, '');
}

export function buildWhatsAppClickToChatUrl(phone: string, message: string): string {
  const digits = formatWaDigits(phone);
  if (!digits || digits.length < 10) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message.trim())}`;
}

export function renderTemplateForLead(
  rawBody: string,
  lead: Record<string, unknown>,
  customVariables: Record<string, string> = {}
): {
  renderedBody: string;
  missingVariables: string[];
  unknownVariables: string[];
  charCount: number;
} {
  const usedVars = extractTemplateVariables(rawBody);
  const missingVariables: string[] = [];
  const unknownVariables: string[] = [];

  const lookup: Record<string, string> = {
    business_name: String(lead.name ?? lead.company ?? '').trim(),
    contact_name: String(lead.contact_name ?? lead.contact ?? '').trim(),
    city: String(lead.location ?? lead.city ?? '').trim(),
    service_name: String(customVariables.service_name ?? lead.industry ?? '').trim(),
    phone: String(lead.phone ?? '').trim(),
    whatsapp_number: String(lead.whatsapp_number ?? lead.phone ?? '').trim(),
    email: String(lead.email ?? '').trim(),
    website: String(lead.website ?? '').trim(),
    industry: String(lead.industry ?? '').trim(),
    stage: String(lead.stage ?? '').trim(),
    ...customVariables,
  };

  for (const varName of usedVars) {
    const isSupported = (SUPPORTED_TEMPLATE_VARIABLES as readonly string[]).includes(varName) ||
      Object.prototype.hasOwnProperty.call(customVariables, varName);

    if (!isSupported) {
      unknownVariables.push(varName);
      missingVariables.push(varName);
      continue;
    }

    const val = lookup[varName];
    if (!val || !val.trim()) {
      missingVariables.push(varName);
    }
  }

  const renderedBody = rawBody.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, varName: string) => {
    const val = lookup[varName];
    return val && val.trim() ? val.trim() : full;
  });

  return {
    renderedBody,
    missingVariables: Array.from(new Set(missingVariables)),
    unknownVariables: Array.from(new Set(unknownVariables)),
    charCount: renderedBody.length,
  };
}

export class OutreachService {
  // ── Templates ───────────────────────────────────────────────

  async listTemplates(workspaceId = 'default'): Promise<Array<Record<string, unknown>>> {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('message_templates')
      .select('*')
      .or(`workspace_id.eq.${workspaceId},is_system.eq.true`)
      .order('is_system', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) throw new Error(`listTemplates failed: ${error.message}`);
    return (data ?? []) as Array<Record<string, unknown>>;
  }

  async createTemplate(params: {
    name: string;
    category?: string;
    channel?: 'whatsapp' | 'email';
    subject?: string;
    body: string;
    workspaceId?: string;
    ownerId?: string;
    actor?: string;
  }): Promise<Record<string, unknown>> {
    if (!params.name?.trim()) throw new Error('Template name is required');
    if (!params.body?.trim()) throw new Error('Template body is required');

    const variables = extractTemplateVariables(params.body);
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('message_templates')
      .insert({
        owner_id: params.ownerId ?? 'owner',
        workspace_id: params.workspaceId ?? 'default',
        name: params.name.trim(),
        category: params.category ?? 'custom',
        channel: params.channel ?? 'whatsapp',
        subject: params.subject?.trim() ?? null,
        body: params.body.trim(),
        variables,
        is_system: false,
        created_by: params.actor ?? 'founder',
      })
      .select()
      .single();

    if (error || !data) throw new Error(`createTemplate failed: ${error?.message || 'unknown error'}`);
    return data as Record<string, unknown>;
  }

  async deleteTemplate(templateId: string, workspaceId = 'default'): Promise<void> {
    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('message_templates')
      .select('id, is_system, workspace_id')
      .eq('id', templateId)
      .maybeSingle();

    if (!existing) throw new Error(`Template not found: ${templateId}`);
    if (existing.is_system) throw new Error('System templates cannot be deleted');
    if (existing.workspace_id !== workspaceId) throw new Error('Workspace isolation violation');

    const { error } = await supabase.from('message_templates').delete().eq('id', templateId);
    if (error) throw new Error(`deleteTemplate failed: ${error.message}`);
  }

  // ── Campaigns ───────────────────────────────────────────────

  async createCampaign(params: {
    name: string;
    description?: string;
    channel?: 'whatsapp' | 'email';
    templateId?: string | null;
    attachmentId?: string | null;
    agentId?: string;
    filters?: Record<string, unknown>;
    recipientLeadIds?: string[];
    scheduledFor?: string | null;
    workspaceId?: string;
    ownerId?: string;
    actor?: string;
  }): Promise<Record<string, unknown>> {
    if (!params.name?.trim()) throw new Error('Campaign name is required');

    const workspaceId = params.workspaceId ?? 'default';
    const ownerId = params.ownerId ?? 'owner';
    const actor = params.actor ?? 'founder';
    const supabase = getSupabase();

    const { data, error } = await supabase
      .from('outreach_campaigns')
      .insert({
        owner_id: ownerId,
        workspace_id: workspaceId,
        name: params.name.trim(),
        description: params.description?.trim() ?? null,
        channel: params.channel ?? 'whatsapp',
        status: 'draft',
        template_id: params.templateId ?? null,
        attachment_id: params.attachmentId ?? null,
        agent_id: params.agentId ?? 'hunter',
        filters: params.filters ?? {},
        recipient_count: params.recipientLeadIds?.length ?? 0,
        scheduled_for: params.scheduledFor ?? null,
        created_by: actor,
      })
      .select()
      .single();

    if (error || !data) throw new Error(`createCampaign failed: ${error?.message || 'unknown error'}`);

    await audit({
      event_type: 'outreach.campaign_created',
      entity_type: 'outreach_campaign',
      entity_id: data.id,
      actor,
      description: `Created outreach campaign: ${data.name}`,
      metadata: { channel: data.channel, recipient_count: data.recipient_count, workspace_id: workspaceId },
    });

    return data as Record<string, unknown>;
  }

  async listCampaigns(workspaceId = 'default'): Promise<Array<Record<string, unknown>>> {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('outreach_campaigns')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new Error(`listCampaigns failed: ${error.message}`);
    return (data ?? []) as Array<Record<string, unknown>>;
  }

  async getCampaignDetail(campaignId: string, workspaceId = 'default'): Promise<{
    campaign: Record<string, unknown>;
    messages: Array<Record<string, unknown>>;
  }> {
    const supabase = getSupabase();
    const { data: campaign, error } = await supabase
      .from('outreach_campaigns')
      .select('*')
      .eq('id', campaignId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !campaign) throw new Error(`Campaign not found: ${campaignId}`);

    const { data: messages } = await supabase
      .from('outreach_messages')
      .select('*')
      .eq('campaign_id', campaignId)
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false });

    return {
      campaign: campaign as Record<string, unknown>,
      messages: (messages ?? []) as Array<Record<string, unknown>>,
    };
  }

  // ── Composer & Approval Queue ───────────────────────────────

  async composeMessages(params: {
    leadIds: string[];
    rawBody: string;
    subject?: string;
    channel?: 'whatsapp' | 'email';
    campaignId?: string | null;
    templateId?: string | null;
    attachmentId?: string | null;
    customVariables?: Record<string, string>;
    scheduledFor?: string | null;
    submitForApproval?: boolean;
    workspaceId?: string;
    ownerId?: string;
    actor?: string;
  }): Promise<{
    messages: Array<Record<string, unknown>>;
    blocked_for_missing_variables: Array<{ lead_id: string; lead_name: string; missing_variables: string[] }>;
  }> {
    if (!Array.isArray(params.leadIds) || params.leadIds.length === 0) {
      throw new Error('At least one lead_id is required');
    }
    if (!params.rawBody?.trim()) {
      throw new Error('Message body is required');
    }

    const workspaceId = params.workspaceId ?? 'default';
    const ownerId = params.ownerId ?? 'owner';
    const actor = params.actor ?? 'founder';
    const channel = params.channel ?? 'whatsapp';
    const supabase = getSupabase();

    const { data: leads, error: leadsErr } = await supabase
      .from('leads')
      .select('*')
      .in('id', params.leadIds)
      .eq('workspace_id', workspaceId);

    if (leadsErr) throw new Error(`Failed to load leads: ${leadsErr.message}`);
    const leadList = (leads ?? []) as Array<Record<string, unknown>>;
    if (leadList.length === 0) throw new Error('No matching leads found in workspace');

    const createdMessages: Array<Record<string, unknown>> = [];
    const blocked: Array<{ lead_id: string; lead_name: string; missing_variables: string[] }> = [];

    for (const lead of leadList) {
      const rendered = renderTemplateForLead(params.rawBody, lead, params.customVariables);
      const targetPhone = String(lead.whatsapp_number ?? lead.phone ?? '').trim();
      const targetEmail = String(lead.email ?? '').trim();
      const waLink = channel === 'whatsapp' && targetPhone
        ? buildWhatsAppClickToChatUrl(targetPhone, rendered.renderedBody)
        : null;

      if (params.submitForApproval && rendered.missingVariables.length > 0) {
        blocked.push({
          lead_id: String(lead.id),
          lead_name: String(lead.name ?? ''),
          missing_variables: rendered.missingVariables,
        });
      }

      const shouldQueueApproval = Boolean(params.submitForApproval && rendered.missingVariables.length === 0);
      let approvalId: string | null = null;

      const msgInsert: Record<string, unknown> = {
        owner_id: ownerId,
        workspace_id: workspaceId,
        campaign_id: params.campaignId ?? null,
        lead_id: lead.id,
        template_id: params.templateId ?? null,
        attachment_id: params.attachmentId ?? null,
        channel,
        recipient_phone: targetPhone || null,
        recipient_email: targetEmail || null,
        subject: params.subject ?? null,
        raw_body: params.rawBody,
        rendered_body: rendered.renderedBody,
        missing_variables: rendered.missingVariables,
        status: shouldQueueApproval ? 'pending_approval' : 'draft',
        wa_link: waLink,
        scheduled_for: params.scheduledFor ?? null,
        delivery_status: 'not_sent',
        response_status: 'none',
        created_by: actor,
      };

      const { data: msgRow, error: msgErr } = await supabase
        .from('outreach_messages')
        .insert(msgInsert)
        .select()
        .single();

      if (msgErr || !msgRow) {
        throw new Error(`Failed to save outreach message for ${lead.name}: ${msgErr?.message || 'unknown error'}`);
      }

      if (shouldQueueApproval) {
        approvalId = await this.createApprovalRecordForMessage(msgRow, lead, actor);
        await supabase
          .from('outreach_messages')
          .update({ approval_id: approvalId })
          .eq('id', msgRow.id);
        msgRow.approval_id = approvalId;
      }

      await supabase.from('lead_activities').insert({
        lead_id: lead.id,
        activity: 'drafted',
        description: `${channel.toUpperCase()} message composed${params.attachmentId ? ' with attachment' : ''}${shouldQueueApproval ? ' (queued for approval)' : ' (draft)'}`,
        agent: 'hunter',
        metadata: {
          outreach_message_id: msgRow.id,
          campaign_id: params.campaignId ?? null,
          attachment_id: params.attachmentId ?? null,
          approval_id: approvalId,
          channel,
          missing_variables: rendered.missingVariables,
        },
      });

      createdMessages.push(msgRow as Record<string, unknown>);
    }

    if (params.campaignId) {
      await supabase
        .from('outreach_campaigns')
        .update({
          recipient_count: createdMessages.length,
          status: params.submitForApproval ? 'pending_approval' : 'draft',
        })
        .eq('id', params.campaignId);
    }

    await audit({
      event_type: 'outreach.messages_composed',
      actor,
      description: `Composed ${createdMessages.length} ${channel} message(s)`,
      metadata: {
        campaign_id: params.campaignId ?? null,
        attachment_id: params.attachmentId ?? null,
        count: createdMessages.length,
        workspace_id: workspaceId,
      },
    });

    return { messages: createdMessages, blocked_for_missing_variables: blocked };
  }

  private async createApprovalRecordForMessage(
    msg: Record<string, unknown>,
    lead: Record<string, unknown>,
    actor: string
  ): Promise<string | null> {
    const supabase = getSupabase();
    const payload = {
      tool_id: msg.channel === 'email' ? 'send_email' : 'send_whatsapp',
      inputs: {
        outreach_message_id: msg.id,
        lead_id: msg.lead_id,
        phone: msg.recipient_phone,
        to: msg.recipient_email,
        subject: msg.subject,
        content: msg.rendered_body,
        attachment_id: msg.attachment_id ?? null,
        campaign_id: msg.campaign_id ?? null,
      },
    };
    const payloadHash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');

    const { data: approval, error: approvalErr } = await supabase
      .from('approval_queue')
      .insert({
        agent: 'hunter',
        action: `Approve ${String(msg.channel).toUpperCase()} outreach to ${lead.name}`,
        target_name: lead.name,
        target_entity_type: 'lead',
        target_entity_id: lead.id,
        reason: `Outreach message prepared${msg.attachment_id ? ' with flyer attachment' : ''} for ${lead.name}`,
        payload,
        payload_hash: payloadHash,
        status: 'pending',
        risk_level: 'medium',
        expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      })
      .select('id')
      .single();

    if (approvalErr) {
      logger.error('Failed to insert outreach approval request', {
        lead_id: lead.id,
        outreach_message_id: msg.id,
        error: approvalErr.message,
      });
    }

    if (approval?.id) {
      await audit({
        event_type: 'outreach.approval_requested',
        entity_type: 'approval',
        entity_id: approval.id,
        actor,
        description: `Outreach approval requested for ${lead.name}`,
      });
    }

    return approval?.id ?? null;
  }

  async updateMessageDraft(
    messageId: string,
    updates: { rawBody?: string; subject?: string; attachmentId?: string | null; scheduledFor?: string | null; customVariables?: Record<string, string> },
    workspaceId = 'default'
  ): Promise<Record<string, unknown>> {
    const supabase = getSupabase();
    const { data: msg, error } = await supabase
      .from('outreach_messages')
      .select('*')
      .eq('id', messageId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !msg) throw new Error(`Outreach message not found: ${messageId}`);
    if (!['draft', 'rejected', 'pending_approval'].includes(msg.status)) {
      throw new Error(`Cannot edit message in status '${msg.status}'`);
    }

    const { data: lead } = await supabase.from('leads').select('*').eq('id', msg.lead_id).single();
    const rawBody = updates.rawBody !== undefined ? updates.rawBody : msg.raw_body;
    const rendered = renderTemplateForLead(rawBody, (lead ?? {}) as Record<string, unknown>, updates.customVariables);
    const waLink = msg.channel === 'whatsapp' && msg.recipient_phone
      ? buildWhatsAppClickToChatUrl(msg.recipient_phone, rendered.renderedBody)
      : msg.wa_link;

    const patch: Record<string, unknown> = {
      raw_body: rawBody,
      rendered_body: rendered.renderedBody,
      missing_variables: rendered.missingVariables,
      wa_link: waLink,
    };
    if (updates.subject !== undefined) patch.subject = updates.subject;
    if (updates.attachmentId !== undefined) patch.attachment_id = updates.attachmentId;
    if (updates.scheduledFor !== undefined) patch.scheduled_for = updates.scheduledFor;

    const { data: updated, error: upErr } = await supabase
      .from('outreach_messages')
      .update(patch)
      .eq('id', messageId)
      .select()
      .single();

    if (upErr || !updated) throw new Error(`updateMessageDraft failed: ${upErr?.message || 'unknown error'}`);
    return updated as Record<string, unknown>;
  }

  async submitMessageForApproval(messageId: string, workspaceId = 'default', actor = 'founder'): Promise<Record<string, unknown>> {
    const supabase = getSupabase();
    const { data: msg, error } = await supabase
      .from('outreach_messages')
      .select('*')
      .eq('id', messageId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !msg) throw new Error(`Outreach message not found: ${messageId}`);
    if (Array.isArray(msg.missing_variables) && msg.missing_variables.length > 0) {
      throw new Error(`Resolve missing template variables before approval: ${msg.missing_variables.join(', ')}`);
    }

    const { data: lead } = await supabase.from('leads').select('*').eq('id', msg.lead_id).single();
    const approvalId = await this.createApprovalRecordForMessage(msg, (lead ?? { name: 'Lead' }) as Record<string, unknown>, actor);

    const { data: updated, error: upErr } = await supabase
      .from('outreach_messages')
      .update({
        status: 'pending_approval',
        approval_id: approvalId,
      })
      .eq('id', messageId)
      .select()
      .single();

    if (upErr || !updated) throw new Error(`submitMessageForApproval failed: ${upErr?.message || 'unknown error'}`);
    return updated as Record<string, unknown>;
  }

  async approveMessage(messageId: string, workspaceId = 'default', actor = 'founder'): Promise<Record<string, unknown>> {
    const supabase = getSupabase();
    const { data: msg, error } = await supabase
      .from('outreach_messages')
      .select('*')
      .eq('id', messageId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !msg) throw new Error(`Outreach message not found: ${messageId}`);
    if (Array.isArray(msg.missing_variables) && msg.missing_variables.length > 0) {
      throw new Error(`Cannot approve message with unresolved variables: ${msg.missing_variables.join(', ')}`);
    }

    if (msg.approval_id) {
      await supabase
        .from('approval_queue')
        .update({
          status: 'approved',
          reviewed_at: new Date().toISOString(),
          reviewed_by: actor,
        })
        .eq('id', msg.approval_id)
        .eq('status', 'pending');
    }

    const nextStatus = msg.scheduled_for ? 'scheduled' : 'approved';
    const { data: updated, error: upErr } = await supabase
      .from('outreach_messages')
      .update({ status: nextStatus })
      .eq('id', messageId)
      .select()
      .single();

    if (upErr || !updated) throw new Error(`approveMessage failed: ${upErr?.message || 'unknown error'}`);

    if (msg.campaign_id) {
      await supabase.from('outreach_campaigns').update({ status: 'active' }).eq('id', msg.campaign_id);
    }

    await audit({
      event_type: 'outreach.message_approved',
      entity_type: 'outreach_message',
      entity_id: messageId,
      actor,
      description: `Outreach message approved for ${msg.channel} (${nextStatus})`,
    });

    return updated as Record<string, unknown>;
  }

  // ── Truthful WhatsApp Click-to-Chat & Confirmation ──────────

  async openWhatsApp(messageId: string, workspaceId = 'default', actor = 'founder'): Promise<{
    message: Record<string, unknown>;
    wa_link: string;
    user_initiated: true;
    delivery_status: 'user_opened_chat';
    notice: string;
  }> {
    const supabase = getSupabase();
    const { data: msg, error } = await supabase
      .from('outreach_messages')
      .select('*')
      .eq('id', messageId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !msg) throw new Error(`Outreach message not found: ${messageId}`);
    if (!['approved', 'scheduled', 'link_opened'].includes(msg.status)) {
      throw new Error(`Approval required before opening WhatsApp. Current status: ${msg.status}`);
    }

    const waLink = msg.wa_link || buildWhatsAppClickToChatUrl(msg.recipient_phone || '', msg.rendered_body || '');
    if (!waLink) {
      throw new Error('Lead does not have a valid phone/WhatsApp number for click-to-chat');
    }

    const now = new Date().toISOString();
    const { data: updated, error: upErr } = await supabase
      .from('outreach_messages')
      .update({
        status: 'link_opened',
        delivery_status: 'user_opened_chat',
        opened_at: now,
        wa_link: waLink,
      })
      .eq('id', messageId)
      .select()
      .single();

    if (upErr || !updated) throw new Error(`openWhatsApp failed: ${upErr?.message || 'unknown error'}`);

    await supabase.from('lead_activities').insert({
      lead_id: msg.lead_id,
      activity: 'whatsapp_chat_opened',
      description: 'User opened WhatsApp click-to-chat link (awaiting manual send confirmation)',
      agent: actor,
      metadata: {
        outreach_message_id: messageId,
        campaign_id: msg.campaign_id ?? null,
        attachment_id: msg.attachment_id ?? null,
        wa_link: waLink,
      },
    });

    await audit({
      event_type: 'outreach.whatsapp_link_opened',
      entity_type: 'outreach_message',
      entity_id: messageId,
      actor,
      description: 'Opened user-initiated WhatsApp click-to-chat (not yet confirmed sent)',
    });

    return {
      message: updated as Record<string, unknown>,
      wa_link: waLink,
      user_initiated: true,
      delivery_status: 'user_opened_chat',
      notice: 'WhatsApp chat opened for user-initiated manual send. Click "Mark Contacted" only after sending in WhatsApp.',
    };
  }

  async markContacted(
    messageId: string,
    notes = '',
    workspaceId = 'default',
    actor = 'founder'
  ): Promise<Record<string, unknown>> {
    const supabase = getSupabase();
    const { data: msg, error } = await supabase
      .from('outreach_messages')
      .select('*')
      .eq('id', messageId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !msg) throw new Error(`Outreach message not found: ${messageId}`);
    if (!['approved', 'scheduled', 'link_opened', 'dispatched_manual'].includes(msg.status)) {
      throw new Error(`Cannot mark contacted before approval. Current status: ${msg.status}`);
    }

    const now = new Date().toISOString();
    const { data: updated, error: upErr } = await supabase
      .from('outreach_messages')
      .update({
        status: 'dispatched_manual',
        delivery_status: 'user_confirmed_sent',
        manual_sent_at: now,
      })
      .eq('id', messageId)
      .select()
      .single();

    if (upErr || !updated) throw new Error(`markContacted failed: ${upErr?.message || 'unknown error'}`);

    const { data: lead } = await supabase.from('leads').select('stage').eq('id', msg.lead_id).maybeSingle();
    const leadPatch: Record<string, unknown> = {
      last_contacted_at: now,
      last_outreach_status: 'user_confirmed_sent',
    };
    if (!lead || ['new', 'researching', 'outreach_drafted'].includes(lead.stage)) {
      leadPatch.stage = 'contacted';
    }
    await supabase.from('leads').update(leadPatch).eq('id', msg.lead_id);

    await supabase.from('lead_activities').insert({
      lead_id: msg.lead_id,
      activity: 'contacted',
      description: `User confirmed manual ${msg.channel} outreach sent${notes ? `: ${notes}` : ''}`,
      agent: actor,
      metadata: {
        outreach_message_id: messageId,
        campaign_id: msg.campaign_id ?? null,
        attachment_id: msg.attachment_id ?? null,
        channel: msg.channel,
        delivery_status: 'user_confirmed_sent',
      },
    });

    await audit({
      event_type: 'outreach.marked_contacted',
      entity_type: 'outreach_message',
      entity_id: messageId,
      actor,
      description: `Confirmed manual outreach dispatch for lead ${msg.lead_id}`,
      metadata: { campaign_id: msg.campaign_id ?? null, attachment_id: msg.attachment_id ?? null },
    });

    return updated as Record<string, unknown>;
  }

  async recordResponse(
    messageId: string,
    params: {
      responseStatus: ResponseClassification;
      responseText?: string;
      nextAction?: string;
      followUpDate?: string;
      followUpReason?: string;
      followUpPriority?: string;
    },
    workspaceId = 'default',
    actor = 'founder'
  ): Promise<{ message: Record<string, unknown>; follow_up?: Record<string, unknown> }> {
    const supabase = getSupabase();
    const { data: msg, error } = await supabase
      .from('outreach_messages')
      .select('*')
      .eq('id', messageId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !msg) throw new Error(`Outreach message not found: ${messageId}`);

    const now = new Date().toISOString();
    const { data: updated, error: upErr } = await supabase
      .from('outreach_messages')
      .update({
        status: 'replied',
        response_status: params.responseStatus,
        response_text: params.responseText ?? null,
        responded_at: now,
        next_action: params.nextAction ?? null,
      })
      .eq('id', messageId)
      .select()
      .single();

    if (upErr || !updated) throw new Error(`recordResponse failed: ${upErr?.message || 'unknown error'}`);

    const stageByResponse: Partial<Record<ResponseClassification, string>> = {
      interested: 'interested',
      later: 'follow_up',
      not_interested: 'lost',
      wrong_number: 'unqualified',
      opt_out: 'unqualified',
    };
    const leadPatch: Record<string, unknown> = {
      last_response_status: params.responseStatus,
    };
    if (stageByResponse[params.responseStatus]) {
      leadPatch.stage = stageByResponse[params.responseStatus];
    }
    if (params.nextAction) leadPatch.next_action = params.nextAction;
    await supabase.from('leads').update(leadPatch).eq('id', msg.lead_id);

    let followUp: Record<string, unknown> | undefined;
    if (params.followUpDate) {
      followUp = await crmService.scheduleFollowUp({
        entity_type: 'lead',
        entity_id: msg.lead_id,
        due_date: params.followUpDate,
        reminder_note: params.followUpReason || `Follow up on ${params.responseStatus} response`,
        reason: params.followUpReason || `Prospect response: ${params.responseStatus}`,
        priority: params.followUpPriority || (params.responseStatus === 'interested' ? 'high' : 'medium'),
        previous_communication_id: messageId,
        next_action: params.nextAction ?? null,
        assigned_agent: 'hunter',
        create_task: true,
        workspace_id: workspaceId,
      }, actor);
    }

    await supabase.from('lead_activities').insert({
      lead_id: msg.lead_id,
      activity: 'response_recorded',
      description: `Response recorded (${params.responseStatus})${params.responseText ? `: ${params.responseText}` : ''}`,
      agent: actor,
      metadata: {
        outreach_message_id: messageId,
        campaign_id: msg.campaign_id ?? null,
        attachment_id: msg.attachment_id ?? null,
        response_status: params.responseStatus,
        next_action: params.nextAction ?? null,
      },
    });

    await audit({
      event_type: 'outreach.response_recorded',
      entity_type: 'outreach_message',
      entity_id: messageId,
      actor,
      description: `Recorded prospect response '${params.responseStatus}' for lead ${msg.lead_id}`,
    });

    return { message: updated as Record<string, unknown>, follow_up: followUp };
  }

  async listMessages(
    filters: { leadId?: string; campaignId?: string; status?: string; limit?: number } = {},
    workspaceId = 'default'
  ): Promise<Array<Record<string, unknown>>> {
    const supabase = getSupabase();
    let q = supabase
      .from('outreach_messages')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(filters.limit ?? 100);

    if (filters.leadId) q = q.eq('lead_id', filters.leadId);
    if (filters.campaignId) q = q.eq('campaign_id', filters.campaignId);
    if (filters.status) q = q.eq('status', filters.status);

    const { data, error } = await q;
    if (error) throw new Error(`listMessages failed: ${error.message}`);
    return (data ?? []) as Array<Record<string, unknown>>;
  }

  async getCommunicationHistory(
    filters: { leadId?: string; campaignId?: string; limit?: number } = {},
    workspaceId = 'default'
  ): Promise<Array<Record<string, unknown>>> {
    const messages = await this.listMessages(filters, workspaceId);
    if (messages.length === 0) return [];

    const supabase = getSupabase();
    const leadIds = Array.from(new Set(messages.map((m) => String(m.lead_id)).filter(Boolean)));
    const campaignIds = Array.from(new Set(messages.map((m) => m.campaign_id).filter(Boolean).map(String)));
    const attachmentIds = Array.from(new Set(messages.map((m) => m.attachment_id).filter(Boolean).map(String)));

    const [leadsRes, campaignsRes, attachmentsRes] = await Promise.all([
      leadIds.length ? supabase.from('leads').select('id, name, contact_name, phone, stage').in('id', leadIds) : Promise.resolve({ data: [] }),
      campaignIds.length ? supabase.from('outreach_campaigns').select('id, name').in('id', campaignIds) : Promise.resolve({ data: [] }),
      attachmentIds.length ? supabase.from('outreach_attachments').select('id, original_filename, mime_type').in('id', attachmentIds) : Promise.resolve({ data: [] }),
    ]);

    const leadMap = new Map(((leadsRes.data ?? []) as any[]).map((l) => [l.id, l]));
    const campaignMap = new Map(((campaignsRes.data ?? []) as any[]).map((c) => [c.id, c]));
    const attachmentMap = new Map(((attachmentsRes.data ?? []) as any[]).map((a) => [a.id, a]));

    return messages.map((m) => ({
      ...m,
      lead: leadMap.get(m.lead_id) ?? null,
      campaign: m.campaign_id ? (campaignMap.get(m.campaign_id) ?? null) : null,
      attachment: m.attachment_id ? (attachmentMap.get(m.attachment_id) ?? null) : null,
    }));
  }
}

export const outreachService = new OutreachService();
