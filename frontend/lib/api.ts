/**
 * THALOS Canonical API Client
 * Connects Frontend directly to Express backend with JWT Bearer authentication.
 */

const TOKEN_KEY = "thalos_token"
const RAW_API_BASE = (typeof process !== "undefined" && process.env.NEXT_PUBLIC_API_BASE_URL) || ""
export const API_BASE_URL = RAW_API_BASE.replace(/\/+$/, "")

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath
}

export interface AuthState {
  token: string | null
  authenticated: boolean
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setStoredToken(token: string): void {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(TOKEN_KEY, token)
    document.cookie = `thalos_token=${token}; path=/; max-age=604800; SameSite=Lax`
  } catch (e) {
    console.warn("Failed to set auth token:", e)
  }
}

export function clearStoredToken(): void {
  if (typeof window === "undefined") return
  try {
    localStorage.removeItem(TOKEN_KEY)
    document.cookie = "thalos_token=; path=/; max-age=0"
  } catch (e) {
    console.warn("Failed to clear auth token:", e)
  }
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken()
  const headers = new Headers(options.headers || {})

  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json")
  }

  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`)
  }

  const res = await fetch(buildApiUrl(path), {
    ...options,
    headers,
  })

  if (res.status === 401) {
    // Dispatch auth required event so UI can prompt for PIN if needed
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("thalos_auth_required"))
    }
  }

  if (!res.ok) {
    let errMessage = `HTTP ${res.status}: ${res.statusText}`
    try {
      const errJson = await res.json()
      errMessage = errJson.error || errJson.message || JSON.stringify(errJson)
    } catch {
      // Keep default
    }
    const error = new Error(errMessage)
    ;(error as any).status = res.status
    throw error
  }

  // Handle empty or attachment responses
  const contentType = res.headers.get("content-type")
  if (contentType && contentType.includes("application/json")) {
    return res.json()
  }
  return res.text() as unknown as T
}

// ── Auth APIs ─────────────────────────────────────────────────────────────

export async function fetchAuthStatus(): Promise<{ configured: boolean; requiresAuth: boolean; usingDefaultPin: boolean; tokenExpirySeconds: number }> {
  const res = await fetch(buildApiUrl("/api/auth/status"))
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${res.statusText}`)
  }
  return res.json()
}

export async function loginWithPin(pin: string): Promise<{ token: string; expires_in: number }> {
  const res = await fetch(buildApiUrl("/api/auth/login"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin }),
  })
  if (!res.ok) {
    let msg = "Invalid PIN"
    try {
      const j = await res.json()
      msg = j.error || msg
    } catch {}
    throw new Error(msg)
  }
  const data = await res.json()
  if (data.token) {
    setStoredToken(data.token)
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("thalos_auth_authenticated"))
    }
  }
  return data
}

// ── Intelligence / Chat ───────────────────────────────────────────────────

export interface ChatPayload {
  message: string
  session_date?: string
  model?: string
  provider?: string
}

export interface ChatResponse {
  conversation_id?: string
  message_id?: string
  user_message_id?: string
  response: string
  intent?: string
  action_status?: 'none' | 'plan' | 'pending_approval' | 'attempted' | 'completed' | 'clarification_needed'
  actions_taken?: Array<string | { tool?: string; result?: any }>
  pending_approvals?: any[]
  model_used?: string
  tokens_used?: number
  session_date?: string
}

export async function chatWithThalos(payload: ChatPayload): Promise<ChatResponse> {
  return apiFetch<ChatResponse>("/api/intelligence/chat", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function clearConversation(date?: string): Promise<{ success: boolean; message: string }> {
  return apiFetch<{ success: boolean; message: string }>(
    date ? `/api/intelligence/conversations/${date}` : "/api/intelligence/conversations",
    { method: "DELETE" }
  )
}

export async function getDailyBrief(refresh = false): Promise<{ brief: any }> {
  return apiFetch(`/api/intelligence/brief${refresh ? "?refresh=true" : ""}`)
}

// ── Tasks & Projects ──────────────────────────────────────────────────────

export async function fetchBackendTasks(params?: { status?: string; project_id?: string; limit?: number }): Promise<{ tasks: any[]; total: number }> {
  const sp = new URLSearchParams()
  if (params?.status) sp.set("status", params.status)
  if (params?.project_id) sp.set("project_id", params.project_id)
  if (params?.limit) sp.set("limit", String(params.limit))
  const qs = sp.toString()
  return apiFetch(`/api/tasks${qs ? `?${qs}` : ""}`)
}

export async function createBackendTask(task: {
  title: string
  description?: string
  project_id?: string | null
  priority?: "low" | "medium" | "high" | "urgent" | "critical"
  status?: string
  assigned_to?: string
  due_date?: string
  tags?: string[]
}): Promise<{ task: any }> {
  return apiFetch("/api/tasks", {
    method: "POST",
    body: JSON.stringify(task),
  })
}

export async function updateBackendTask(id: string, updates: Record<string, unknown>): Promise<{ task: any }> {
  return apiFetch(`/api/tasks/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  })
}

export async function fetchBackendProjects(): Promise<{ projects: any[]; total: number }> {
  return apiFetch("/api/projects")
}

export async function createBackendProject(project: {
  client_id: string
  name: string
  description?: string
  start_date?: string
  due_date?: string
}): Promise<{ project: any }> {
  return apiFetch("/api/projects", {
    method: "POST",
    body: JSON.stringify(project),
  })
}

// ── Leads CRM ─────────────────────────────────────────────────────────────

export async function fetchBackendLeads(params?: string | Record<string, string | number | undefined>): Promise<{ leads: any[]; total: number }> {
  if (typeof params === "string") {
    const q = params ? `?stage=${encodeURIComponent(params)}` : ""
    return apiFetch(`/api/leads${q}`)
  }
  if (params && typeof params === "object") {
    const sp = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") sp.set(k, String(v))
    })
    const qs = sp.toString()
    return apiFetch(`/api/leads${qs ? `?${qs}` : ""}`)
  }
  return apiFetch("/api/leads")
}

export async function createBackendLead(lead: any): Promise<{ lead: any }> {
  return apiFetch("/api/leads", {
    method: "POST",
    body: JSON.stringify(lead),
  })
}

export async function updateBackendLead(id: string, updates: any): Promise<{ lead: any }> {
  return apiFetch(`/api/leads/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  })
}

export async function deleteBackendLead(id: string): Promise<{ deleted: boolean; id: string }> {
  return apiFetch(`/api/leads/${id}`, {
    method: "DELETE",
  })
}

export async function bulkUpdateBackendLeads(payload: {
  lead_ids: string[]
  stage?: string
  priority?: string
  add_tags?: string[]
  remove_tags?: string[]
}): Promise<{ updated_count: number; leads: any[] }> {
  return apiFetch("/api/leads/bulk", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function previewBackendLeadImport(payload: {
  file?: File
  raw_text?: string
  filename?: string
  column_mapping?: Record<string, string>
}): Promise<{ preview: any }> {
  if (payload.file) {
    const fd = new FormData()
    fd.append("file", payload.file)
    if (payload.column_mapping) fd.append("column_mapping", JSON.stringify(payload.column_mapping))
    return apiFetch("/api/leads/import/preview", { method: "POST", body: fd })
  }
  return apiFetch("/api/leads/import/preview", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function executeBackendLeadImport(payload: {
  file?: File
  raw_text?: string
  filename?: string
  column_mapping?: Record<string, string>
  duplicate_policy?: "skip" | "update_existing" | "create_anyway"
}): Promise<{ results: any; execution: any }> {
  if (payload.file) {
    const fd = new FormData()
    fd.append("file", payload.file)
    if (payload.column_mapping) fd.append("column_mapping", JSON.stringify(payload.column_mapping))
    if (payload.duplicate_policy) fd.append("duplicate_policy", payload.duplicate_policy)
    return apiFetch("/api/leads/import", { method: "POST", body: fd })
  }
  return apiFetch("/api/leads/import", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function fetchBackendLeadImports(): Promise<{ imports: any[] }> {
  return apiFetch("/api/leads/imports")
}

// ── Outreach Engine & Attachments ─────────────────────────────────────────

export async function fetchOutreachTemplates(): Promise<{ templates: any[] }> {
  return apiFetch("/api/outreach/templates")
}

export async function createOutreachTemplate(payload: {
  name: string
  category?: string
  channel?: "whatsapp" | "email"
  subject?: string
  body: string
}): Promise<{ template: any }> {
  return apiFetch("/api/outreach/templates", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function fetchOutreachAttachments(): Promise<{ attachments: any[] }> {
  return apiFetch("/api/outreach/attachments")
}

export async function uploadOutreachAttachment(file: File, category: "flyer" | "brochure" | "document" = "flyer"): Promise<{ attachment: any }> {
  const fd = new FormData()
  fd.append("file", file)
  fd.append("category", category)
  return apiFetch("/api/outreach/attachments", {
    method: "POST",
    body: fd,
  })
}

export async function fetchOutreachCampaigns(): Promise<{ campaigns: any[] }> {
  return apiFetch("/api/outreach/campaigns")
}

export async function createOutreachCampaign(payload: {
  name: string
  description?: string
  channel?: "whatsapp" | "email"
  template_id?: string | null
  attachment_id?: string | null
  filters?: Record<string, unknown>
  recipient_lead_ids?: string[]
  scheduled_for?: string | null
}): Promise<{ campaign: any }> {
  return apiFetch("/api/outreach/campaigns", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function composeOutreachMessages(payload: {
  lead_ids: string[]
  raw_body: string
  subject?: string
  channel?: "whatsapp" | "email"
  campaign_id?: string | null
  template_id?: string | null
  attachment_id?: string | null
  custom_variables?: Record<string, string>
  scheduled_for?: string | null
  submit_for_approval?: boolean
}): Promise<{ messages: any[]; blocked_for_missing_variables: any[] }> {
  return apiFetch("/api/outreach/messages/compose", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function fetchOutreachHistory(filters?: { lead_id?: string; campaign_id?: string }): Promise<{ history: any[] }> {
  const sp = new URLSearchParams()
  if (filters?.lead_id) sp.set("lead_id", filters.lead_id)
  if (filters?.campaign_id) sp.set("campaign_id", filters.campaign_id)
  const qs = sp.toString()
  return apiFetch(`/api/outreach/history${qs ? `?${qs}` : ""}`)
}

export async function approveOutreachMessageApi(id: string): Promise<{ message: any }> {
  return apiFetch(`/api/outreach/messages/${id}/approve`, { method: "POST" })
}

export async function openOutreachWhatsAppApi(id: string): Promise<{ message: any; wa_link: string; user_initiated: boolean; notice: string }> {
  return apiFetch(`/api/outreach/messages/${id}/open-whatsapp`, { method: "POST" })
}

export async function markOutreachContactedApi(id: string, notes = ""): Promise<{ message: any }> {
  return apiFetch(`/api/outreach/messages/${id}/mark-contacted`, {
    method: "POST",
    body: JSON.stringify({ notes }),
  })
}

export async function recordOutreachResponseApi(
  id: string,
  payload: {
    response_status: string
    response_text?: string
    next_action?: string
    follow_up_date?: string
    follow_up_reason?: string
    follow_up_priority?: string
  }
): Promise<{ message: any; follow_up?: any }> {
  return apiFetch(`/api/outreach/messages/${id}/record-response`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

// ── Follow-ups ────────────────────────────────────────────────────────────

export async function fetchFollowUps(params?: { status?: string; entity_id?: string; overdue_only?: boolean }): Promise<{ follow_ups: any[]; overdue_count: number }> {
  const sp = new URLSearchParams()
  if (params?.status) sp.set("status", params.status)
  if (params?.entity_id) sp.set("entity_id", params.entity_id)
  if (params?.overdue_only) sp.set("overdue_only", "true")
  const qs = sp.toString()
  return apiFetch(`/api/follow-ups${qs ? `?${qs}` : ""}`)
}

export async function scheduleFollowUpApi(payload: {
  entity_type: "lead" | "client" | "task" | "project"
  entity_id: string
  due_date: string
  due_time?: string
  reminder_note: string
  reason?: string
  priority?: "low" | "medium" | "high" | "urgent"
  previous_communication_id?: string | null
  next_action?: string
}): Promise<{ follow_up: any }> {
  return apiFetch("/api/follow-ups", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function completeFollowUpApi(id: string, notes = "", nextAction?: string): Promise<{ follow_up: any }> {
  return apiFetch(`/api/follow-ups/${id}/complete`, {
    method: "PATCH",
    body: JSON.stringify({ notes, next_action: nextAction }),
  })
}

export async function triageBackendLead(id: string): Promise<{ triage: any }> {
  return apiFetch(`/api/leads/${id}/triage`, {
    method: "POST",
  })
}

export async function enrichBackendLead(id: string): Promise<{ enrichment: any }> {
  return apiFetch(`/api/leads/${id}/enrich`, {
    method: "POST",
  })
}

export async function getBackendPipelineReport(): Promise<{ report: any }> {
  return apiFetch("/api/leads/report")
}

// ── Clients ───────────────────────────────────────────────────────────────

export async function fetchBackendClients(status?: string): Promise<{ clients: any[]; total: number }> {
  const q = status ? `?status=${encodeURIComponent(status)}` : ""
  return apiFetch(`/api/clients${q}`)
}

export async function createBackendClient(client: any): Promise<{ client: any }> {
  return apiFetch("/api/clients", {
    method: "POST",
    body: JSON.stringify(client),
  })
}

export async function updateBackendClient(id: string, updates: any): Promise<{ client: any }> {
  return apiFetch(`/api/clients/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  })
}

// ── Approvals ─────────────────────────────────────────────────────────────

export async function fetchBackendApprovals(status = "pending"): Promise<{ approvals: any[]; total: number }> {
  return apiFetch(`/api/approvals?status=${encodeURIComponent(status)}`)
}

export async function approveBackendAction(id: string, executeImmediately = true): Promise<{ approval: any; execution?: any }> {
  return apiFetch(`/api/approvals/${id}/approve`, {
    method: "POST",
    body: JSON.stringify({ execute_immediately: executeImmediately }),
  })
}

export async function rejectBackendAction(id: string, reason = "Rejected by founder"): Promise<{ approval: any }> {
  return apiFetch(`/api/approvals/${id}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  })
}

// ── Finance ───────────────────────────────────────────────────────────────

export async function fetchBackendInvoices(): Promise<{ invoices: any[]; total: number }> {
  return apiFetch("/api/finance/invoices")
}

export async function createBackendInvoice(invoice: any): Promise<{ invoice: any }> {
  return apiFetch("/api/finance/invoices", {
    method: "POST",
    body: JSON.stringify(invoice),
  })
}

export async function fetchBackendProposals(): Promise<{ proposals: any[]; total: number }> {
  return apiFetch("/api/finance/proposals")
}

export async function createBackendProposal(proposal: {
  client_name: string
  client_email?: string | null
  lead_id?: string | null
  client_id?: string | null
  line_items: Array<{ description: string; quantity: number; unit_price: number }>
  custom_scope?: string | null
  valid_until?: string | null
  notes?: string | null
}): Promise<{ proposal: any }> {
  return apiFetch("/api/finance/proposals", {
    method: "POST",
    body: JSON.stringify(proposal),
  })
}

export async function verifyBackendUtr(invoiceId: string, utr: string): Promise<{ verified: boolean; message: string }> {
  return apiFetch(`/api/finance/invoices/${invoiceId}/verify-utr`, {
    method: "POST",
    body: JSON.stringify({ utr_number: utr }),
  })
}

export async function getBackendFinanceSummary(): Promise<any> {
  return apiFetch("/api/finance/summary")
}

// ── Knowledge & RAG ───────────────────────────────────────────────────────

export async function fetchBackendDocuments(category?: string): Promise<{ documents: any[]; total: number }> {
  const q = category ? `?category=${encodeURIComponent(category)}` : ""
  return apiFetch(`/api/knowledge/documents${q}`)
}

export async function uploadBackendDocument(file: File, category = "general", tags = ""): Promise<{ document: any }> {
  const formData = new FormData()
  formData.append("file", file)
  formData.append("category", category)
  if (tags) formData.append("tags", tags)

  return apiFetch("/api/knowledge/documents", {
    method: "POST",
    body: formData,
  })
}

export async function searchBackendKnowledge(query: string, matchCount = 5): Promise<{ results: any[] }> {
  return apiFetch("/api/knowledge/search", {
    method: "POST",
    body: JSON.stringify({ query, top_k: matchCount }),
  })
}

export async function deleteBackendDocument(documentId: string): Promise<{ deleted: boolean; id: string }> {
  return apiFetch(`/api/knowledge/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
  })
}

// ── Integrations ──────────────────────────────────────────────────────────

export async function fetchIntegrationsStatus(live = false): Promise<any> {
  return apiFetch(`/api/integrations/status${live ? "?live=true" : ""}`)
}

export async function fetchModelsCatalogue(live = false): Promise<any> {
  return apiFetch(`/api/integrations/models${live ? "?live=true" : ""}`)
}

export interface IntegrationTestApiResult {
  success: boolean
  connected?: boolean
  configured?: boolean
  status?: string
  latencyMs?: number
  detail?: string
  error?: string
  errorCategory?: string
  checkedAt?: string
  message?: string
  result?: {
    success: boolean
    connected?: boolean
    configured?: boolean
    status?: string
    latencyMs?: number
    detail?: string
    error?: string
    errorCategory?: string
    checkedAt?: string
  }
}

export async function testBackendIntegration(provider: string): Promise<IntegrationTestApiResult> {
  return apiFetch<IntegrationTestApiResult>(`/api/integrations/${provider}/test`, {
    method: "POST",
  })
}

export async function saveBackendSettings(settings: any): Promise<{ success: boolean; message: string }> {
  return apiFetch("/api/integrations/settings", {
    method: "POST",
    body: JSON.stringify(settings),
  })
}

// ── System Health & Telemetry ─────────────────────────────────────────────

export async function checkBackendReady(): Promise<{ status: string; checks: Record<string, string>; timestamp: string }> {
  return apiFetch("/health/ready")
}

export async function fetchBackendHealth(): Promise<any> {
  return apiFetch("/api/system/health")
}

export async function fetchBackendQueue(): Promise<{ queue: any }> {
  return apiFetch("/api/system/queue")
}

export async function fetchBackendAgents(): Promise<{ agents: any[] }> {
  return apiFetch("/api/system/agents")
}

export async function delegateToBackendAgent(
  agentId: string,
  payload: { task_type: string; input?: Record<string, unknown>; context?: Record<string, unknown>; max_steps?: number }
): Promise<{ delegation: any }> {
  return apiFetch(`/api/system/agents/${encodeURIComponent(agentId)}/delegate`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export async function fetchBackendWorkers(): Promise<{ worker: any; schedules: any[]; queue: any }> {
  return apiFetch("/api/system/workers")
}

export async function controlBackendWorker(
  action: "status" | "start" | "stop" | "restart" | "trigger_job" | "pause_job" | "resume_job",
  jobType?: string
): Promise<{ ok: boolean; worker: any; schedules: any[]; result?: any }> {
  return apiFetch("/api/system/workers/control", {
    method: "POST",
    body: JSON.stringify({ action, ...(jobType ? { job_type: jobType } : {}) }),
  })
}

export async function fetchBackendTools(): Promise<{ tools: any[] }> {
  return apiFetch("/api/system/tools")
}

export async function fetchBackendAudit(limit = 50): Promise<{ events: any[]; total: number }> {
  return apiFetch(`/api/system/audit?limit=${limit}`)
}
