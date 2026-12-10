/**
 * Business Reporting Service
 * ─────────────────────────────────────────────────────────────
 * Derives business intelligence, pipeline analytics, and revenue summaries
 * strictly from persisted database records with explicit filters & freshness (L12-AC-06).
 */

import { getSupabase } from '../lib/supabase.js';
import { getIstDate } from '../lib/timezone.js';

export interface PipelineReport {
  generated_at: string;
  total_leads: number;
  stage_counts: Record<string, number>;
  won_count: number;
  lost_count: number;
  closed_win_rate_percent: number | null;
  lost_reasons: Record<string, number>;
  total_pipeline_value: number;
  conversion_rate_percent: number;
  data_freshness: string;
}

export interface ReceivablesAgeing {
  current: number;
  days_1_30: number;
  days_31_60: number;
  days_61_90: number;
  days_90_plus: number;
}

export interface RevenueReport {
  generated_at: string;
  active_clients: number;
  mrr: number;
  retainer_mrr: number;
  one_time_revenue: number;
  total_invoiced: number;
  total_collected: number;
  total_outstanding: number;
  collection_ratio_percent: number;
  receivables_ageing: ReceivablesAgeing;
  reconciliation: {
    total_invoiced: number;
    total_collected: number;
    total_outstanding: number;
    variance: number;
  };
  disclaimer: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function diffDays(laterYmd: string, earlierYmd: string): number {
  const [y1, m1, d1] = laterYmd.split('-').map(Number);
  const [y2, m2, d2] = earlierYmd.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((t1 - t2) / (24 * 60 * 60 * 1000));
}

export class ReportingService {
  /**
   * Derive live pipeline velocity, win/loss, and conversion metrics from leads table (L12-AC-06)
   */
  async getPipelineReport(): Promise<PipelineReport> {
    const supabase = getSupabase();
    const { data: leads, error } = await supabase
      .from('leads')
      .select('stage, estimated_value, created_at, lost_reason');

    if (error) throw new Error(`Failed to generate pipeline report: ${error.message}`);

    const allLeads = leads ?? [];
    const stageCounts: Record<string, number> = {};
    const lostReasons: Record<string, number> = {};
    let totalValue = 0;
    let wonCount = 0;
    let lostCount = 0;

    for (const lead of allLeads) {
      stageCounts[lead.stage] = (stageCounts[lead.stage] ?? 0) + 1;
      if (lead.estimated_value) totalValue += Number(lead.estimated_value);
      if (lead.stage === 'won') wonCount++;
      if (lead.stage === 'lost') {
        lostCount++;
        const reason = typeof lead.lost_reason === 'string' && lead.lost_reason.trim()
          ? lead.lost_reason.trim()
          : 'unspecified';
        lostReasons[reason] = (lostReasons[reason] ?? 0) + 1;
      }
    }

    const conversionRate = allLeads.length > 0
      ? Math.round((wonCount / allLeads.length) * 10000) / 100
      : 0;
    const closedTotal = wonCount + lostCount;
    const closedWinRate = closedTotal > 0
      ? Math.round((wonCount / closedTotal) * 10000) / 100
      : null;

    return {
      generated_at: new Date().toISOString(),
      total_leads: allLeads.length,
      stage_counts: stageCounts,
      won_count: wonCount,
      lost_count: lostCount,
      closed_win_rate_percent: closedWinRate,
      lost_reasons: lostReasons,
      total_pipeline_value: round2(totalValue),
      conversion_rate_percent: conversionRate,
      data_freshness: 'live_query',
    };
  }

  /**
   * Derive live revenue, retainer MRR vs one-time revenue, receivables ageing,
   * and collection reconciliation from clients, invoices, and payments (L12-AC-06, Mission 6.1)
   */
  async getRevenueReport(): Promise<RevenueReport> {
    const supabase = getSupabase();
    const todayIst = getIstDate();

    const [clientsRes, invoicesRes, paymentsRes] = await Promise.all([
      supabase.from('clients').select('monthly_value, status, billing_type').eq('status', 'active'),
      supabase.from('invoices').select('total, balance_due, status, due_date').neq('status', 'void').neq('status', 'cancelled'),
      supabase.from('payments').select('amount'),
    ]);

    if (clientsRes.error) throw new Error(`Failed to load clients for revenue report: ${clientsRes.error.message}`);
    if (invoicesRes.error) throw new Error(`Failed to load invoices for revenue report: ${invoicesRes.error.message}`);
    if (paymentsRes.error) throw new Error(`Failed to load payments for revenue report: ${paymentsRes.error.message}`);

    const activeClients = clientsRes.data ?? [];
    const invoices = invoicesRes.data ?? [];
    const payments = paymentsRes.data ?? [];

    let retainerMrr = 0;
    let oneTimeRevenue = 0;
    for (const c of activeClients as Array<Record<string, unknown>>) {
      const val = Number(c.monthly_value) || 0;
      if (c.billing_type === 'one_time') {
        oneTimeRevenue += val;
      } else {
        retainerMrr += val;
      }
    }

    const totalInvoiced = invoices.reduce((sum, i) => sum + (Number(i.total) || 0), 0);
    const unpaidInvoices = invoices.filter((i) => ['sent', 'partially_paid', 'overdue'].includes(i.status));
    const totalOutstanding = unpaidInvoices.reduce((sum, i) => sum + (Number(i.balance_due) || 0), 0);
    const totalCollected = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const ageing: ReceivablesAgeing = {
      current: 0,
      days_1_30: 0,
      days_31_60: 0,
      days_61_90: 0,
      days_90_plus: 0,
    };

    for (const inv of unpaidInvoices as Array<Record<string, unknown>>) {
      const dueAmt = Number(inv.balance_due) || 0;
      const dueDate = typeof inv.due_date === 'string' ? inv.due_date : '';
      if (!dueDate || dueDate >= todayIst) {
        ageing.current += dueAmt;
      } else {
        const daysPast = diffDays(todayIst, dueDate);
        if (daysPast <= 30) ageing.days_1_30 += dueAmt;
        else if (daysPast <= 60) ageing.days_31_60 += dueAmt;
        else if (daysPast <= 90) ageing.days_61_90 += dueAmt;
        else ageing.days_90_plus += dueAmt;
      }
    }

    const collectionRatio = totalInvoiced > 0
      ? Math.round((totalCollected / totalInvoiced) * 10000) / 100
      : 0;

    const rInvoiced = round2(totalInvoiced);
    const rCollected = round2(totalCollected);
    const rOutstanding = round2(totalOutstanding);

    return {
      generated_at: new Date().toISOString(),
      active_clients: activeClients.length,
      mrr: round2(retainerMrr),
      retainer_mrr: round2(retainerMrr),
      one_time_revenue: round2(oneTimeRevenue),
      total_invoiced: rInvoiced,
      total_collected: rCollected,
      total_outstanding: rOutstanding,
      collection_ratio_percent: collectionRatio,
      receivables_ageing: {
        current: round2(ageing.current),
        days_1_30: round2(ageing.days_1_30),
        days_31_60: round2(ageing.days_31_60),
        days_61_90: round2(ageing.days_61_90),
        days_90_plus: round2(ageing.days_90_plus),
      },
      reconciliation: {
        total_invoiced: rInvoiced,
        total_collected: rCollected,
        total_outstanding: rOutstanding,
        variance: round2(rInvoiced - rCollected - rOutstanding),
      },
      disclaimer: 'Derived from persisted invoices and payment ledger. Internal reference only.',
    };
  }
}

export const reportingService = new ReportingService();
