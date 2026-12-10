import { classifyLlmError, llmCall } from './llmClient.js';
import { getSupabase } from '../lib/supabase.js';
import { logger } from '../lib/logger.js';
import { addIstDays, getIstDate } from '../lib/timezone.js';

export interface DailyBrief {
  content: string;
  context_snapshot: Record<string, unknown>;
  model_used: string;
  token_count: number;
}

export interface PeriodReview {
  period: 'daily' | 'weekly';
  from_date: string;
  to_date: string;
  timezone: 'Asia/Kolkata';
  completed_work: {
    tasks_completed: number;
    follow_ups_completed: number;
    leads_won: number;
    payments_collected: number;
    audit_events_count: number;
    completed_task_titles: string[];
  };
  recommendations: string[];
  generated_at: string;
}

export async function generateDailyBrief(date: string = getIstDate()): Promise<DailyBrief> {
  const supabase = getSupabase();
  const staleThresholdIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  // Gather business context strictly from persisted DB records
  const [leads, clients, approvals, followUps, tasks, invoices] = await Promise.all([
    supabase
      .from('leads')
      .select('id, stage, name, follow_up_date, updated_at')
      .neq('stage', 'won')
      .neq('stage', 'lost')
      .neq('stage', 'unqualified'),
    supabase.from('clients').select('business_name, monthly_value, status').eq('status', 'active'),
    supabase.from('approval_queue').select('action, created_at').eq('status', 'pending'),
    supabase
      .from('follow_ups')
      .select('reminder_note, due_date, entity_type, status')
      .in('status', ['pending', 'overdue'])
      .lte('due_date', date),
    supabase
      .from('tasks')
      .select('title, status, due_date, priority')
      .in('status', ['todo', 'in_progress', 'blocked']),
    supabase
      .from('invoices')
      .select('invoice_number, balance_due, due_date, status')
      .in('status', ['sent', 'partially_paid', 'overdue']),
  ]);

  const activeLeads = leads.data ?? [];
  const stageCounts: Record<string, number> = {};
  for (const l of activeLeads) stageCounts[l.stage] = (stageCounts[l.stage] ?? 0) + 1;
  const staleLeads = activeLeads.filter(
    (l) => typeof l.updated_at === 'string' && l.updated_at < staleThresholdIso
  );

  const mrr = (clients.data ?? []).reduce((s, c) => s + parseFloat(c.monthly_value ?? 0), 0);

  const activeFollowUps = followUps.data ?? [];
  const overdueFollowUps = activeFollowUps.filter(
    (f) => f.status === 'overdue' || (typeof f.due_date === 'string' && f.due_date < date)
  );
  const todayFollowUps = activeFollowUps.filter((f) => f.due_date === date);

  const openTasks = tasks.data ?? [];
  const inProgressTasks = openTasks.filter((t) => t.status === 'in_progress');
  const delayedTasks = openTasks.filter((t) => typeof t.due_date === 'string' && t.due_date < date);

  const unpaidInvoices = invoices.data ?? [];
  const overdueInvoices = unpaidInvoices.filter(
    (inv) => inv.status === 'overdue' || (typeof inv.due_date === 'string' && inv.due_date < date)
  );
  const overdueInvoiceAmount = overdueInvoices.reduce(
    (sum, inv) => sum + (Number(inv.balance_due) || 0),
    0
  );

  const priorities: string[] = [];
  if (overdueInvoices.length > 0) {
    priorities.push(`Follow up on ${overdueInvoices.length} overdue invoice(s) (₹${overdueInvoiceAmount.toLocaleString('en-IN')})`);
  }
  if (overdueFollowUps.length > 0) {
    priorities.push(`Clear ${overdueFollowUps.length} overdue follow-up(s)`);
  }
  if ((approvals.data ?? []).length > 0) {
    priorities.push(`Review ${(approvals.data ?? []).length} pending approval(s)`);
  }
  if (staleLeads.length > 0) {
    priorities.push(`Re-engage ${staleLeads.length} stale lead(s) (>7 days inactive)`);
  }
  if (delayedTasks.length > 0) {
    priorities.push(`Unblock/complete ${delayedTasks.length} delayed task(s)`);
  }

  const context = {
    date,
    timezone: 'Asia/Kolkata',
    pipeline: stageCounts,
    stale_leads_count: staleLeads.length,
    stale_lead_names: staleLeads.slice(0, 5).map((l) => l.name),
    active_clients: (clients.data ?? []).length,
    mrr,
    pending_approvals: (approvals.data ?? []).length,
    overdue_follow_ups: overdueFollowUps.length,
    due_follow_ups_total: activeFollowUps.length,
    overdue_invoices: overdueInvoices.length,
    overdue_invoice_amount: Math.round(overdueInvoiceAmount * 100) / 100,
    active_tasks: inProgressTasks.length,
    delayed_tasks: delayedTasks.length,
    today_follow_ups: todayFollowUps,
    overdue_follow_up_list: overdueFollowUps.slice(0, 10),
    pending_approval_list: (approvals.data ?? []).slice(0, 5).map((a) => a.action),
    priorities,
  };

  const prompt = `Generate a concise morning brief for Shlok (founder, Yugantar Growth, Ahmedabad) for ${date} (IST).

Business context:
${JSON.stringify(context, null, 2)}

Format:
## Good morning, Shlok 👋

**Today's focus** (1 sentence)

**Pipeline** (2–3 key numbers)

**Actions needed** (bullet points — only real items from context, do not invent)

**Active tasks** (brief list)

Keep it under 200 words. Direct, specific, no fluff.`;

  try {
    const result = await llmCall(
      [{ role: 'user', content: prompt }],
      { capability: 'fast', max_tokens: 400 }
    );
    return {
      content: result.content,
      context_snapshot: context,
      model_used: `${result.provider}/${result.model}`,
      token_count: result.tokens_used,
    };
  } catch (err) {
    const classified = classifyLlmError(err);
    logger.error('Daily brief generation failed', { category: classified.category, detail: classified.sanitizedDetail });
    return {
      content: `## ${date}\n\nBrief generation failed (${classified.category}): ${classified.message}`,
      context_snapshot: context,
      model_used: 'none',
      token_count: 0,
    };
  }
}

/**
 * Generates an evidence-backed Daily or Weekly review separating actual
 * completed work from forward-looking recommendations (Mission 5.5).
 */
export async function generatePeriodReview(
  period: 'daily' | 'weekly',
  referenceDate: string = getIstDate()
): Promise<PeriodReview> {
  const supabase = getSupabase();
  const fromDate = period === 'weekly' ? addIstDays(-6) : referenceDate;
  const fromIso = `${fromDate}T00:00:00+05:30`;

  const [completedTasksRes, completedFuRes, wonLeadsRes, paymentsRes, auditRes, overdueFuRes, overdueInvRes] =
    await Promise.all([
      supabase
        .from('tasks')
        .select('title, completed_date')
        .eq('status', 'completed')
        .gte('completed_date', fromDate),
      supabase
        .from('follow_ups')
        .select('id, completed_at')
        .eq('status', 'completed')
        .gte('completed_at', fromIso),
      supabase
        .from('leads')
        .select('id, name, updated_at')
        .eq('stage', 'won')
        .gte('updated_at', fromIso),
      supabase
        .from('payments')
        .select('amount, payment_date')
        .gte('payment_date', fromDate),
      supabase
        .from('audit_log')
        .select('id, event_type')
        .gte('created_at', fromIso),
      supabase
        .from('follow_ups')
        .select('id')
        .in('status', ['pending', 'overdue'])
        .lt('due_date', referenceDate),
      supabase
        .from('invoices')
        .select('id, balance_due')
        .in('status', ['sent', 'partially_paid', 'overdue'])
        .lt('due_date', referenceDate),
    ]);

  const completedTasks = completedTasksRes.data ?? [];
  const completedFu = completedFuRes.data ?? [];
  const wonLeads = wonLeadsRes.data ?? [];
  const payments = paymentsRes.data ?? [];
  const auditEvents = auditRes.data ?? [];
  const overdueFollowUps = overdueFuRes.data ?? [];
  const overdueInvoices = overdueInvRes.data ?? [];

  const paymentsCollected = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const recommendations: string[] = [];
  if (overdueFollowUps.length > 0) {
    recommendations.push(`Complete ${overdueFollowUps.length} overdue follow-up(s) to prevent pipeline decay.`);
  }
  if (overdueInvoices.length > 0) {
    const amt = overdueInvoices.reduce((s, i) => s + (Number(i.balance_due) || 0), 0);
    recommendations.push(`Send payment reminders for ${overdueInvoices.length} overdue invoice(s) totaling ₹${amt.toLocaleString('en-IN')}.`);
  }
  if (completedTasks.length === 0 && completedFu.length === 0) {
    recommendations.push('No completed tasks or follow-ups recorded in this window — prioritize closing 1–2 active items.');
  }

  return {
    period,
    from_date: fromDate,
    to_date: referenceDate,
    timezone: 'Asia/Kolkata',
    completed_work: {
      tasks_completed: completedTasks.length,
      follow_ups_completed: completedFu.length,
      leads_won: wonLeads.length,
      payments_collected: Math.round(paymentsCollected * 100) / 100,
      audit_events_count: auditEvents.length,
      completed_task_titles: completedTasks.slice(0, 10).map((t) => String(t.title)),
    },
    recommendations,
    generated_at: new Date().toISOString(),
  };
}
