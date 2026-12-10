import fetch from 'node-fetch';
import { getSupabase } from '../lib/supabase.js';
import { audit } from '../lib/audit.js';
import { logger } from '../lib/logger.js';
import { getIstDate } from '../lib/timezone.js';
import { generateDailyBrief } from '../intelligence/brief.js';
import { hashApprovalPayload } from '../lib/hash.js';
import { getEncryptedVaultSecret } from '../lib/config.js';

export interface MorningBriefDeliveryResult {
  date: string;
  skipped: boolean;
  reason?: string;
  delivered_email: boolean;
  model_used?: string;
}

function getResendApiKey(): string {
  return getEncryptedVaultSecret('resend') || process.env.RESEND_API_KEY?.trim() || '';
}

function getOwnerEmail(): string {
  return (process.env.OWNER_EMAIL || process.env.FOUNDER_EMAIL || '').trim();
}

async function sendOwnerNotificationEmail(subject: string, textBody: string): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = getResendApiKey();
  const to = getOwnerEmail();
  if (!apiKey || !to) {
    return { sent: false, reason: 'RESEND_API_KEY or OWNER_EMAIL not configured' };
  }

  const from = (process.env.RESEND_FROM_EMAIL || 'THALOS <onboarding@resend.dev>').trim();
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text: textBody,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return { sent: false, reason: `Resend HTTP ${resp.status}: ${errText.slice(0, 200)}` };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Mission 5.2: Scheduled morning business brief around 08:30 Asia/Kolkata.
 * Idempotent per IST date — never sends duplicate notifications.
 */
export async function runMorningBrief(now: Date = new Date()): Promise<MorningBriefDeliveryResult> {
  const todayIst = getIstDate(now);
  const supabase = getSupabase();

  // Check idempotency via audit_log for today's morning brief delivery
  const { data: alreadyDelivered } = await supabase
    .from('audit_log')
    .select('id')
    .eq('event_type', 'brief.morning_delivered')
    .eq('entity_id', todayIst)
    .limit(1);

  if (alreadyDelivered && alreadyDelivered.length > 0) {
    return { date: todayIst, skipped: true, reason: 'Already delivered today', delivered_email: false };
  }

  const brief = await generateDailyBrief(todayIst);

  if (brief.model_used && !['none', 'fallback'].includes(brief.model_used)) {
    const payload = {
      brief_date: todayIst,
      content: brief.content,
      context_snapshot: brief.context_snapshot,
      model_used: brief.model_used,
      token_count: brief.token_count,
    };
    await supabase.from('daily_briefs').upsert(payload, { onConflict: 'brief_date' });
  }

  const emailRes = await sendOwnerNotificationEmail(
    `THALOS Morning Brief — ${todayIst} (IST)`,
    brief.content
  );

  await audit({
    event_type: emailRes.sent ? 'brief.morning_delivered' : 'brief.morning_generated',
    entity_type: 'daily_brief',
    entity_id: todayIst,
    actor: 'worker',
    description: emailRes.sent
      ? `Morning brief delivered for ${todayIst}`
      : `Morning brief generated for ${todayIst} (email not sent: ${emailRes.reason ?? 'unconfigured'})`,
    metadata: {
      date: todayIst,
      model_used: brief.model_used,
      delivered_email: emailRes.sent,
      email_reason: emailRes.reason ?? null,
    },
  });

  return {
    date: todayIst,
    skipped: false,
    delivered_email: emailRes.sent,
    reason: emailRes.reason,
    model_used: brief.model_used,
  };
}

/**
 * Mission 5.3: Idempotently create follow-up records for stale leads.
 */
export async function detectStaleLeadsAndPrepareFollowUps(
  staleLeads: Array<{ id: string; name: string; stage: string }>,
  todayIst: string = getIstDate()
): Promise<number> {
  if (!staleLeads || staleLeads.length === 0) return 0;
  const supabase = getSupabase();
  let createdCount = 0;

  for (const lead of staleLeads) {
    const { data: existing } = await supabase
      .from('follow_ups')
      .select('id')
      .eq('entity_type', 'lead')
      .eq('entity_id', lead.id)
      .in('status', ['pending', 'overdue'])
      .limit(1);

    if (existing && existing.length > 0) continue;

    const { error } = await supabase.from('follow_ups').insert({
      entity_type: 'lead',
      entity_id: lead.id,
      due_date: todayIst,
      reminder_note: `Stale lead follow-up: ${lead.name} (${lead.stage})`,
      reason: 'Automated stale-lead detection (>7 days without update)',
      priority: 'medium',
      status: 'pending',
      assigned_agent: 'hunter',
    });

    if (!error) createdCount++;
  }

  return createdCount;
}

/**
 * Mission 5.3: Idempotently queue payment-reminder email drafts in approval_queue
 * for overdue invoices. Never auto-sends WhatsApp or email.
 */
export async function detectOverdueInvoicesAndQueueReminders(
  overdueInvoices: Array<{ id: string; invoice_number?: string; client_id?: string; balance_due?: number; due_date?: string }>
): Promise<number> {
  if (!overdueInvoices || overdueInvoices.length === 0) return 0;
  const supabase = getSupabase();
  let queuedCount = 0;

  for (const inv of overdueInvoices) {
    const { data: existing } = await supabase
      .from('approval_queue')
      .select('id')
      .eq('target_entity_type', 'invoice')
      .eq('target_entity_id', inv.id)
      .in('status', ['pending', 'approved'])
      .limit(1);

    if (existing && existing.length > 0) continue;

    const payload = {
      tool_id: 'draft_email',
      inputs: {
        invoice_id: inv.id,
        invoice_number: inv.invoice_number ?? inv.id,
        client_id: inv.client_id ?? null,
        balance_due: inv.balance_due ?? 0,
        due_date: inv.due_date ?? null,
        channel: 'email',
      },
    };

    const targetName = inv.invoice_number ?? `Invoice ${inv.id.slice(0, 8)}`;
    const { error } = await supabase.from('approval_queue').insert({
      action: `Payment reminder draft for ${targetName} (₹${Number(inv.balance_due ?? 0).toLocaleString('en-IN')})`,
      agent: 'closer',
      target_entity_type: 'invoice',
      target_entity_id: inv.id,
      target_name: targetName,
      reason: 'Invoice past due date — queued for founder approval before sending',
      risk_level: 'medium',
      payload,
      payload_hash: hashApprovalPayload(payload),
      status: 'pending',
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });

    if (!error) queuedCount++;
  }

  return queuedCount;
}

/**
 * Mission 5.4: Worker failure / prolonged inactivity alerting.
 */
export async function notifyWorkerAlert(
  reason: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  logger.error(`Worker alert: ${reason}`, metadata);
  await audit({
    event_type: 'worker.alert',
    entity_type: 'worker',
    actor: 'worker',
    description: reason,
    metadata,
  });

  await sendOwnerNotificationEmail(
    `THALOS Worker Alert`,
    `Worker alert triggered at ${new Date().toISOString()}:\n\n${reason}\n\nDetails: ${JSON.stringify(metadata, null, 2)}`
  );
}
