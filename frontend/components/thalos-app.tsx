"use client"

import { useEffect, useReducer, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import {
  Activity, ArrowRight, Bell, BookOpen, Bot, CheckCircle2, ChevronDown, CircleHelp,
  Cpu, FileText, Globe2, Key, Layers3, Lock, Mic, MicOff, RefreshCw, Search, Settings2,
  ShieldCheck, Sparkles, Target, Trash2, TrendingUp, Unlock, Volume2, VolumeX, X, Zap
} from "lucide-react"
import {
  environments, initialDemoState, EMPTY_LIVE_STATE, loadSavedState, saveSavedState,
  resetToCleanState, resetToDemoState, slugify, workspaces,
  type ApprovalStatus, type DemoState, type Environment, type Lead, type OperationStatus, type TaskStatus, workspaceFromSlug
} from "@/lib/thalos-data"
import {
  buildApiUrl, getStoredToken, setStoredToken, clearStoredToken, fetchAuthStatus, loginWithPin,
  chatWithThalos, fetchBackendLeads, createBackendLead, updateBackendLead,
  deleteBackendLead, bulkUpdateBackendLeads, fetchBackendLeadImports,
  fetchOutreachTemplates, fetchOutreachAttachments, fetchOutreachCampaigns,
  fetchOutreachHistory, fetchFollowUps,
  fetchBackendClients, createBackendClient, updateBackendClient,
  fetchBackendApprovals, approveBackendAction, rejectBackendAction,
  fetchBackendInvoices, createBackendInvoice, verifyBackendUtr, checkBackendReady, fetchIntegrationsStatus,
  fetchBackendTasks, createBackendTask, updateBackendTask, fetchBackendProjects,
  fetchBackendDocuments
} from "@/lib/api"
import { WorkspaceContent } from "@/components/workspace-content"
import { PwaInstallButton, usePwaStatus } from "@/components/pwa-runtime"
import { getStoredVoiceSettings, saveVoiceSettings, speakResponse, stopSpeaking, createSpeechRecognizer, type VoiceSettings } from "@/lib/voice"

const icons = [Target, TrendingUp, Globe2, Bot, BookOpen, Settings2]

function BrandMark() {
  return (
    <div className="brand-lockup">
      <div className="brand-symbol">
        <svg viewBox="0 0 42 42" aria-hidden="true">
          <path d="M21 3 4 36l17-9 17 9L21 3Z"/>
          <path d="m12 29 9-18 9 18-9-5-9 5Z"/>
        </svg>
      </div>
      <div>
        <div className="brand-name">THALOS</div>
        <div className="brand-tagline">One Intelligence. Every Device.</div>
      </div>
    </div>
  )
}

function RadialNavigation({ selected, onSelect }: { selected: Environment; onSelect: (e: Environment) => void }) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const hasOpened = useRef(false)

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && open) setOpen(false)
    }
    window.addEventListener("keydown", close)
    if (open) {
      hasOpened.current = true
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".radial-menu.is-open .radial-node")?.focus())
    } else if (hasOpened.current) {
      triggerRef.current?.focus()
    }
    return () => window.removeEventListener("keydown", close)
  }, [open])

  return (
    <div className="radial-anchor">
      {open && <button className="radial-scrim" tabIndex={-1} aria-label="Close environment navigation" onClick={() => setOpen(false)} />}
      <div
        className={`radial-menu ${open ? "is-open" : ""}`}
        role="dialog"
        aria-label="THALOS environments"
        aria-hidden={!open}
        aria-modal={open || undefined}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return
          const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>(".radial-node")
          const first = buttons.item(0)
          const last = buttons.item(buttons.length - 1)
          const active = event.currentTarget.ownerDocument.activeElement
          if (event.shiftKey && active === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
        }}
      >
        <div className="radial-orbit orbit-one" /><div className="radial-orbit orbit-two" />
        {environments.map((environment, index) => {
          const Icon = icons[index]
          return (
            <button
              key={environment.name}
              tabIndex={open ? 0 : -1}
              className={`radial-node node-${index} ${selected === environment.name ? "selected" : ""}`}
              onClick={() => {
                if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(12)
                onSelect(environment.name)
                setOpen(false)
              }}
              aria-label={`Open ${environment.name}`}
              aria-current={selected === environment.name ? "page" : undefined}
            >
              <span className="node-icon"><Icon size={18} /></span>
              <span className="node-label">{environment.name}</span>
            </button>
          )
        })}
      </div>
      <button
        ref={triggerRef}
        className={`command-orb ${open ? "active" : ""}`}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={open ? "Close environment navigation" : "Open environment navigation"}
      >
        <span className="orb-mark">
          <svg viewBox="0 0 42 42" aria-hidden="true">
            <path d="M21 4 5 35l16-8 16 8L21 4Z"/>
            <path d="m13 28 8-17 8 17-8-4-8 4Z"/>
          </svg>
        </span>
        <span className="orb-caption">THALOS</span>
      </button>
    </div>
  )
}

function MobileCommandBar({
  environment, workspace, offline, onNavigate
}: {
  environment: Environment; workspace: string; offline: boolean; onNavigate: (environment: Environment, workspace?: string) => void
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const pickerTriggerRef = useRef<HTMLButtonElement>(null)
  const hasOpenedPicker = useRef(false)

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && setPickerOpen(false)
    window.addEventListener("keydown", close)
    if (pickerOpen) {
      hasOpenedPicker.current = true
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>("#mobile-workspace-picker button")?.focus())
    } else if (hasOpenedPicker.current) {
      pickerTriggerRef.current?.focus()
    }
    return () => window.removeEventListener("keydown", close)
  }, [pickerOpen])

  return (
    <div className="mobile-command-bar">
      <div className="mobile-command-context">
        <span className={`mobile-system-indicator ${offline ? "offline" : ""}`} aria-hidden="true" />
        <span className="mobile-context-environment">{environment}</span>
        <span className="mobile-context-divider" aria-hidden="true">/</span>
        <button
          ref={pickerTriggerRef}
          className="mobile-workspace-trigger"
          type="button"
          aria-expanded={pickerOpen}
          aria-controls={pickerOpen ? "mobile-workspace-picker" : undefined}
          onClick={() => setPickerOpen((value) => !value)}
        >
          {workspace}<ChevronDown size={14} />
        </button>
      </div>
      <span className="mobile-connection-state">{offline ? "OFFLINE" : "LIVE STATE"}</span>
      {pickerOpen && (
        <>
          <button className="workspace-picker-scrim" type="button" tabIndex={-1} aria-label="Close workspace selector" onClick={() => setPickerOpen(false)} />
          <section className="mobile-workspace-picker" id="mobile-workspace-picker" role="dialog" aria-modal="true" aria-label={`${environment} workspaces`}>
            <div className="workspace-picker-heading">
              <div><span className="eyebrow">ACTIVE ENVIRONMENT</span><h2>{environment}</h2></div>
              <button type="button" className="icon-button" aria-label="Close workspace selector" onClick={() => setPickerOpen(false)}><X size={17} /></button>
            </div>
            <div className="workspace-picker-list">
              {workspaces[environment].map((page) => (
                <button
                  type="button"
                  key={page}
                  className={page === workspace ? "workspace-picker-item active" : "workspace-picker-item"}
                  aria-current={page === workspace ? "page" : undefined}
                  onClick={() => { onNavigate(environment, page); setPickerOpen(false) }}
                >
                  <span>{page}</span><ArrowRight size={15} />
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  )
}

function reducer(state: DemoState, action: any): DemoState {
  if (action.type === "hydrate-saved-state") {
    return action.state
  }
  if (action.type === "merge-backend-data") {
    const updated = {
      ...state,
      ...action.updates,
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "reset-clean") {
    return resetToCleanState()
  }
  if (action.type === "reset-demo") {
    return resetToDemoState()
  }
  if (action.type === "import-leads") {
    const incoming: Lead[] = Array.isArray(action.leads) ? action.leads : []
    const existingIds = new Set(state.leads.map((l) => l.id))
    const mergedNew = incoming.filter((l) => l?.id && !existingIds.has(l.id))
    const updatedIncomingMap = new Map(incoming.filter((l) => l?.id).map((l) => [l.id, l]))
    const updated = {
      ...state,
      leads: [
        ...mergedNew,
        ...state.leads.map((l) => (updatedIncomingMap.has(l.id) ? { ...l, ...updatedIncomingMap.get(l.id)! } : l)),
      ],
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "create-lead") {
    const updated = { ...state, leads: [action.lead, ...state.leads] }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "update-lead") {
    const updated = {
      ...state,
      leads: state.leads.map((l) => (l.id === action.id ? { ...l, ...action.updates } : l)),
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "delete-lead") {
    const updated = {
      ...state,
      leads: state.leads.filter((l) => l.id !== action.id),
      followUps: (state.followUps || []).filter((f) => f.entityId !== action.id),
      outreachMessages: (state.outreachMessages || []).filter((m) => m.leadId !== action.id),
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "bulk-update-leads") {
    const idSet = new Set<string>(action.ids || [])
    const updated = {
      ...state,
      leads: state.leads.map((l) => {
        if (!idSet.has(l.id)) return l
        const nextTags = new Set(l.tags || [])
        if (Array.isArray(action.addTags)) action.addTags.forEach((t: string) => t && nextTags.add(t))
        return {
          ...l,
          ...(action.stage ? { stage: action.stage } : {}),
          ...(action.priority ? { priority: action.priority } : {}),
          ...(Array.isArray(action.addTags) ? { tags: Array.from(nextTags) } : {}),
          updated: new Date().toISOString(),
        }
      }),
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "record-import-history") {
    const updated = {
      ...state,
      leadImports: [action.entry, ...(state.leadImports || [])].slice(0, 50),
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "create-campaign") {
    const updated = {
      ...state,
      campaigns: [action.campaign, ...state.campaigns],
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "add-template") {
    const updated = {
      ...state,
      messageTemplates: [action.template, ...(state.messageTemplates || [])],
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "add-attachment") {
    const exists = (state.outreachAttachments || []).some((a) => a.id === action.attachment.id)
    const updated = {
      ...state,
      outreachAttachments: exists
        ? state.outreachAttachments
        : [action.attachment, ...(state.outreachAttachments || [])],
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "add-outreach-messages") {
    const incoming = Array.isArray(action.messages) ? action.messages : []
    const incomingIds = new Set(incoming.map((m: any) => m.id))
    const updated = {
      ...state,
      outreachMessages: [
        ...incoming,
        ...(state.outreachMessages || []).filter((m) => !incomingIds.has(m.id)),
      ],
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "update-outreach-message") {
    const updated = {
      ...state,
      outreachMessages: (state.outreachMessages || []).map((m) =>
        m.id === action.id ? { ...m, ...action.updates } : m
      ),
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "add-follow-up") {
    const fu = action.followUp
    const updatedTasks = action.linkedTask ? [action.linkedTask, ...state.tasks] : state.tasks
    const updatedLeads = fu.entityType === "lead"
      ? state.leads.map((l) =>
          l.id === fu.entityId
            ? { ...l, nextFollowUpDate: fu.dueDate, nextAction: fu.nextAction || fu.reminderNote }
            : l
        )
      : state.leads
    const updated = {
      ...state,
      leads: updatedLeads,
      tasks: updatedTasks,
      followUps: [fu, ...(state.followUps || [])],
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "complete-follow-up") {
    const targetFu = (state.followUps || []).find((f) => f.id === action.id)
    const updated = {
      ...state,
      followUps: (state.followUps || []).map((f) =>
        f.id === action.id
          ? { ...f, status: "completed" as const, completedAt: new Date().toISOString(), nextAction: action.nextAction ?? f.nextAction }
          : f
      ),
      tasks: targetFu?.taskId
        ? state.tasks.map((t) => (t.id === targetFu.taskId ? { ...t, status: "Done" as const } : t))
        : state.tasks,
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "add-activity") {
    const updated = {
      ...state,
      activities: [action.activity, ...state.activities].slice(0, 200),
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "update-invoice") {
    const updated = {
      ...state,
      invoices: state.invoices.map((inv) => (inv.id === action.id ? { ...inv, ...action.updates } : inv)),
    }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "task") {
    const updated = { ...state, tasks: state.tasks.map((t) => (t.id === action.id ? { ...t, status: action.status as TaskStatus } : t)) }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "edit-task") {
    const updated = { ...state, tasks: state.tasks.map((t) => (t.id === action.id ? { ...t, title: action.title || t.title } : t)) }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "create-task") {
    const n = state.tasks.filter((t) => t.id.startsWith("task-local-")).length + 1
    const newTask = {
      id: action.id || `task-local-${Date.now()}-${n}`,
      title: action.title || "New task",
      projectId: action.projectId || state.projects[0]?.id || "project-local",
      agentId: action.agentId || "agent-operator",
      assignee: action.assignee || "You",
      priority: action.priority || ("Normal" as const),
      status: "Open" as const,
      due: action.due || "Today",
      description: action.description || "A business task created in your active workspace.",
    }
    const updated = { ...state, tasks: [newTask, ...state.tasks] }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "approval") {
    const approval = state.approvals.find((a) => a.id === action.id)
    if (!approval) return state
    const status = action.status as ApprovalStatus
    const approvals = state.approvals.map((a) => (a.id === action.id ? { ...a, status } : a))
    const deals = status === "Approved" && approval.id === "approval-northstar" ? state.deals.map((d) => d.id === "deal-northstar" ? { ...d, stage: "Proposal sent" } : d) : state.deals
    const tasks = status === "Approved" && approval.id === "approval-meridian" ? state.tasks.map((t) => t.id === "task-catalog" ? { ...t, status: "In progress" as const } : t) : state.tasks
    const operations = status === "Approved" && approval.id === "approval-meridian" ? state.operations.map((o) => o.id === "operation-import" ? { ...o, status: "Running" as const, stage: "Catalogue mapping", error: undefined } : o) : state.operations
    const updated = { ...state, approvals, deals, tasks, operations, approvalHistory: [{ ...approval, status }, ...state.approvalHistory] }
    saveSavedState(updated)
    return updated
  }
  if (action.type === "operation") {
    const updated = {
      ...state,
      operations: state.operations.map((o) =>
        o.id === action.id
          ? {
              ...o,
              status: action.status as OperationStatus,
              stage: action.status === "Queued" ? "Queued for retry" : action.status === "Cancelled" ? "Cancelled by you" : o.stage,
              error: action.status === "Queued" ? undefined : o.error,
            }
          : o
      ),
    }
    saveSavedState(updated)
    return updated
  }
  return state
}

interface ChatMessage {
  id: string
  role: "user" | "assistant"
  text: string
  model?: string
  intent?: string
  actions?: Array<string | { tool?: string; result?: any }>
  isError?: boolean
}

function Companion({
  environment,
  workspace,
  data,
  dispatch,
  setSelectedRecord,
  onNavigate,
}: {
  environment: Environment
  workspace: string
  data: DemoState
  dispatch: React.Dispatch<any>
  setSelectedRecord: (id: string | null) => void
  onNavigate: (env: Environment, page?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [prompt, setPrompt] = useState("")
  const [loading, setLoading] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [activeModel, setActiveModel] = useState<string>("auto")
  const threadEndRef = useRef<HTMLDivElement>(null)

  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => getStoredVoiceSettings())
  const [isListening, setIsListening] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [voiceNotice, setVoiceNotice] = useState("")
  const recognizerRef = useRef<any>(null)

  useEffect(() => {
    const handleVoiceUpdate = (e: any) => {
      if (e.detail) setVoiceSettings(e.detail)
    }
    window.addEventListener("thalos_voice_settings_changed", handleVoiceUpdate)
    return () => window.removeEventListener("thalos_voice_settings_changed", handleVoiceUpdate)
  }, [])

  useEffect(() => {
    const handle = () => setOpen(true)
    window.addEventListener("open-thalos-companion", handle)
    return () => window.removeEventListener("open-thalos-companion", handle)
  }, [])

  useEffect(() => {
    const handleVoiceTrigger = () => {
      setOpen(true)
      toggleListening()
    }
    window.addEventListener("trigger-thalos-voice", handleVoiceTrigger)
    return () => window.removeEventListener("trigger-thalos-voice", handleVoiceTrigger)
  }, [isListening])

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setOpen((prev) => !prev)
      }
    }
    window.addEventListener("keydown", handleKey)
    return () => window.removeEventListener("keydown", handleKey)
  }, [])

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages, loading])

  const toggleListening = () => {
    if (isListening) {
      if (recognizerRef.current) {
        try { recognizerRef.current.stop() } catch {}
        recognizerRef.current = null
      }
      setIsListening(false)
      return
    }

    stopSpeaking()
    setIsSpeaking(false)

    const recognizer = createSpeechRecognizer(
      (transcript, isFinal) => {
        setPrompt(transcript)
        if (isFinal && transcript.trim()) {
          setIsListening(false)
          recognizerRef.current = null
          handleSpeechOrQuery(transcript)
        }
      },
      () => {
        setIsListening(false)
        recognizerRef.current = null
      },
      (err) => {
        setIsListening(false)
        recognizerRef.current = null
        setVoiceNotice(err)
        setTimeout(() => setVoiceNotice(""), 4500)
      }
    )

    if (recognizer) {
      recognizerRef.current = recognizer
      try {
        recognizer.start()
        setIsListening(true)
      } catch (e: any) {
        setIsListening(false)
        setVoiceNotice(e.message || "Failed to start microphone")
        setTimeout(() => setVoiceNotice(""), 4500)
      }
    }
  }

  // Fast client-side intent routing for instant screen navigation and live data querying
  const handleSpeechOrQuery = async (queryText: string) => {
    const clean = queryText.trim()
    if (!clean) return

    const lower = clean.toLowerCase()

    // 1. Instant Navigation Intents
    if (lower.includes("outreach") || lower.includes("campaign") || lower.includes("composer")) {
      onNavigate("Revenue", "Outreach studio")
      const reply = "Opening Outreach Studio for campaign creation, message composition, and flyer attachments."
      respondDirectly(clean, reply)
      return
    }
    if (lower.includes("communication") || lower.includes("follow up") || lower.includes("follow-up")) {
      onNavigate("Revenue", "Communication centre")
      const reply = "Opening Communication Centre for outreach approvals, WhatsApp click-to-chat dispatch, responses, and follow-ups."
      respondDirectly(clean, reply)
      return
    }
    // 1. Strict explicit navigation commands ONLY (avoid hijacking analytical or operational prompts)
    const navTargetMap: Array<{ match: RegExp; env: Environment; ws: string; label: string }> = [
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?(?:lead\s+)?crm$/i, env: "Revenue", ws: "Lead CRM", label: "Lead CRM" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?(?:sales\s+)?pipeline$/i, env: "Revenue", ws: "Sales pipeline", label: "Sales Pipeline" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?(?:proposals|invoices|proposals & invoices)$/i, env: "Revenue", ws: "Proposals & invoices", label: "Proposals & Invoices" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?approvals$/i, env: "My Day", ws: "Approvals", label: "Approvals" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?(?:my\s+)?priorities$/i, env: "My Day", ws: "My priorities", label: "My priorities" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?my day$/i, env: "My Day", ws: "Overview", label: "My Day Command Center" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?projects$/i, env: "Digital World", ws: "Projects", label: "Projects" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?clients$/i, env: "Digital World", ws: "Clients", label: "Clients" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?(?:integrations|settings)$/i, env: "Execution & Settings", ws: "Integrations", label: "Integrations" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?(?:models|ai models)$/i, env: "AI Team", ws: "Models", label: "AI Team Models" },
      { match: /^(?:go to|open|navigate to|take me to|show me)\s+(?:the\s+)?(?:operations|workers)$/i, env: "Execution & Settings", ws: "Operations", label: "Operations" },
    ]
    for (const rule of navTargetMap) {
      if (rule.match.test(lower)) {
        onNavigate(rule.env, rule.ws)
        respondDirectly(clean, `Opening ${rule.label}.`)
        return
      }
    }

    // 2. Explicit slate switching commands ONLY
    if (/^(?:reset mock data|clean slate|wipe mock data|clear mock data)$/i.test(lower)) {
      dispatch({ type: "reset-clean" })
      respondDirectly(clean, "Mock data cleared! You are now in Clean Live Business Mode with a fresh slate.")
      return
    }
    if (/^(?:load demo data|load sample data|enable demo mode)$/i.test(lower)) {
      dispatch({ type: "reset-demo" })
      respondDirectly(clean, "Loaded sample demo fixtures for agency demonstration.")
      return
    }

    // 3. Send all business, CRM, outreach, approval, agent, and worker prompts to live THALOS intelligence
    sendQuery(clean)
  }

  const respondDirectly = (userPrompt: string, assistantReply: string) => {
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text: userPrompt },
      { id: `a-${Date.now()}`, role: "assistant", text: assistantReply, model: "THALOS FAST ROUTER" },
    ])
    setPrompt("")
    if (voiceSettings.enabled && voiceSettings.autoSpeak) {
      setIsSpeaking(true)
      speakResponse(assistantReply, voiceSettings).finally(() => setIsSpeaking(false))
    }
  }

  const sendQuery = async (queryText: string) => {
    const trimmed = queryText.trim()
    if (!trimmed || loading) return

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: trimmed,
    }
    setMessages((prev) => [...prev, userMsg])
    setPrompt("")
    setLoading(true)

    try {
      // Assemble active context snippet to give THALOS intelligence real-time dashboard awareness
      const contextSummary = {
        activeScreen: `${environment} / ${workspace}`,
        totalLeads: data.leads.length,
        pendingApprovals: data.approvals.filter((a) => a.status === "Pending").length,
        openTasks: data.tasks.filter((t) => t.status !== "Done").length,
        activeProjects: data.projects.length,
        sampleLeads: data.leads.slice(0, 8).map((l) => ({ id: l.id, company: l.company, contact: l.contact, stage: l.stage, value: l.value })),
      }

      const contextualMessage = `[Screen Context: ${contextSummary.activeScreen} | Leads: ${contextSummary.totalLeads} | Approvals: ${contextSummary.pendingApprovals} | Tasks: ${contextSummary.openTasks}]\nUser query: ${trimmed}`

      const preferredModel = typeof window !== "undefined" ? window.localStorage?.getItem("thalos_preferred_model") : null
      const preferredProvider = typeof window !== "undefined" ? window.localStorage?.getItem("thalos_preferred_provider") : null

      const respData = await chatWithThalos({
        message: contextualMessage,
        session_date: new Date().toISOString().split("T")[0],
        ...(preferredModel && preferredModel !== "auto" ? { model: preferredModel } : {}),
        ...(preferredProvider && preferredProvider !== "auto" ? { provider: preferredProvider } : {}),
      })

      if (respData.model_used) setActiveModel(respData.model_used)
      let assistantText = respData.response || "Outcome evaluated."

      // Parse structured tags in assistant response e.g. [[NAVIGATE: Revenue / Lead CRM]]
      const navMatch = assistantText.match(/\[\[NAVIGATE:\s*([A-Za-z\s&]+)\s*\/\s*([A-Za-z\s&]+)\]\]/i)
      if (navMatch) {
        const envTarget = navMatch[1].trim() as Environment
        const wsTarget = navMatch[2].trim()
        if (environments.some((e) => e.name === envTarget)) {
          onNavigate(envTarget, wsTarget)
        }
        assistantText = assistantText.replace(navMatch[0], "").trim()
      }

      const selMatch = assistantText.match(/\[\[SELECT_LEAD:\s*([a-zA-Z0-9_-]+)\]\]/i)
      if (selMatch) {
        setSelectedRecord(selMatch[1].trim())
        assistantText = assistantText.replace(selMatch[0], "").trim()
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: assistantText,
          model: respData.model_used,
          intent: respData.intent,
          actions: respData.actions_taken,
        },
      ])

      if (voiceSettings.enabled && voiceSettings.autoSpeak) {
        setIsSpeaking(true)
        speakResponse(assistantText, voiceSettings).finally(() => setIsSpeaking(false))
      }
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: `Connection notice: ${err.message || "Backend offline"}. THALOS local workspace remains functional.`,
          isError: true,
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  const suggestionChips = [
    "Take me to Lead CRM",
    "Show pending approvals",
    "Do we have someone named Maya?",
    "Reset mock data",
  ]

  return (
    <>
      <button
        className={`companion-tab ${open ? "companion-open" : ""}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="companion-tab-icon">
          <Sparkles size={17} />
        </span>
        <span>
          Ask THALOS anything
          <span className="companion-context">
            Context · {environment} {activeModel !== "auto" ? `· ${activeModel}` : "· Live Assistant"}
          </span>
        </span>
        <span className="companion-shortcut">⌘ K</span>
      </button>

      {open && (
        <section className="companion-panel" aria-label="THALOS companion">
          <div className="companion-panel-head">
            <div className="companion-avatar">
              <Sparkles size={18} />
            </div>
            <div>
              <b>THALOS Companion</b>
              <span>Voice & Screen Awareness · {environment}</span>
            </div>
            <button
              className="icon-button"
              style={{ marginRight: 4 }}
              aria-label={voiceSettings.autoSpeak ? "Mute audio response" : "Unmute audio response"}
              title={voiceSettings.autoSpeak ? "Voice responses active (Click to mute)" : "Voice responses muted (Click to unmute)"}
              onClick={() => {
                if (isSpeaking) {
                  stopSpeaking()
                  setIsSpeaking(false)
                }
                const updated = { ...voiceSettings, autoSpeak: !voiceSettings.autoSpeak }
                setVoiceSettings(updated)
                saveVoiceSettings(updated)
              }}
            >
              {voiceSettings.autoSpeak ? <Volume2 size={15} style={{ color: "#54d9c7" }} /> : <VolumeX size={15} />}
            </button>
            {messages.length > 0 && (
              <button
                className="icon-button"
                style={{ marginRight: 6 }}
                aria-label="Clear conversation"
                title="Clear conversation"
                onClick={() => {
                  stopSpeaking()
                  setIsSpeaking(false)
                  setMessages([])
                }}
              >
                <X size={14} />
              </button>
            )}
            <button
              className="icon-button"
              aria-label="Close companion"
              onClick={() => {
                stopSpeaking()
                setIsSpeaking(false)
                setOpen(false)
              }}
            >
              <X size={17} />
            </button>
          </div>

          <div className="companion-thread">
            {messages.length === 0 ? (
              <div className="companion-welcome">
                <span className="eyebrow">READY TO ASSIST</span>
                <h3>What outcome are we working toward?</h3>
                <p>
                  Speak naturally to THALOS: Ask for a lead by name, navigate screens, review approvals, or manage your pipeline.
                </p>
              </div>
            ) : (
              <div className="message-group">
                {messages.map((m) => (
                  <div key={m.id} className={m.role === "user" ? "user-message" : "assistant-message"}>
                    {m.role === "assistant" && (
                      <div className="response-type">
                        <Sparkles size={12} />
                        <span>{m.model ? m.model.toUpperCase() : "THALOS INTELLIGENCE"}</span>
                      </div>
                    )}
                    <p style={{ whiteSpace: "pre-wrap" }}>{m.text}</p>
                    {m.intent === "configuration_needed" && (
                      <div className="text-action" style={{ marginTop: 8 }}>
                        <button
                          type="button"
                          className="table-link"
                          style={{
                            background: "#184557",
                            color: "#6ce5ee",
                            padding: "4px 8px",
                            borderRadius: 4,
                            border: "1px solid #368294",
                            cursor: "pointer",
                            fontSize: 10,
                          }}
                          onClick={() => {
                            setOpen(false)
                            onNavigate("Execution & Settings", "Integrations")
                          }}
                        >
                          Configure API Keys in Settings →
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {loading && (
                  <div className="assistant-message" style={{ opacity: 0.7 }}>
                    <div className="response-type">
                      <Sparkles size={12} />
                      <span>THALOS REASONING...</span>
                    </div>
                    <p>Evaluating outcome and executing tool directives...</p>
                  </div>
                )}
                <div ref={threadEndRef} />
              </div>
            )}
          </div>

          <div className="suggestion-chips">
            {suggestionChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleSpeechOrQuery(chip)}
                disabled={loading}
              >
                {chip}
              </button>
            ))}
          </div>

          {(isListening || isSpeaking || voiceNotice) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 14px",
                fontSize: "10px",
                background: isListening
                  ? "rgba(224, 75, 75, 0.15)"
                  : isSpeaking
                  ? "rgba(84, 217, 199, 0.15)"
                  : "rgba(255, 255, 255, 0.05)",
                borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                color: isListening ? "#ff8585" : isSpeaking ? "#54d9c7" : "#e0ba7e",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                {isListening && <Mic size={12} className="animate-pulse" />}
                {isSpeaking && <Volume2 size={12} className="animate-pulse" />}
                <span>
                  {isListening ? "Listening... speak command now" : isSpeaking ? "THALOS is speaking..." : voiceNotice}
                </span>
              </div>
              {isSpeaking && (
                <button
                  type="button"
                  onClick={() => {
                    stopSpeaking()
                    setIsSpeaking(false)
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#839ba7",
                    cursor: "pointer",
                    fontSize: "9px",
                    textDecoration: "underline",
                  }}
                >
                  Stop audio
                </button>
              )}
            </div>
          )}

          <form
            className="companion-compose"
            onSubmit={(e) => {
              e.preventDefault()
              handleSpeechOrQuery(prompt)
            }}
          >
            <input
              name="prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              aria-label="Ask THALOS a question"
              placeholder="Ask THALOS to navigate, find leads, or run actions…"
              disabled={loading}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) {
                  event.preventDefault()
                }
              }}
            />
            {voiceSettings.enabled && (
              <button
                type="button"
                className="companion-send"
                aria-label={isListening ? "Stop voice listening" : "Start voice listening"}
                title={isListening ? "Listening... click to stop" : "Speak to THALOS"}
                onClick={toggleListening}
                style={{
                  background: isListening ? "#e04b4b" : "#173543",
                  color: isListening ? "#ffffff" : "#68e0e7",
                }}
              >
                {isListening ? <MicOff size={15} /> : <Mic size={15} />}
              </button>
            )}
            <button
              type="submit"
              className="companion-send"
              aria-label="Send prompt"
              disabled={loading || !prompt.trim()}
            >
              <ArrowRight size={16} />
            </button>
          </form>
        </section>
      )}
    </>
  )
}

export default function ThalosApp({
  initialEnvironment,
  initialWorkspace,
}: {
  initialEnvironment?: Environment
  initialWorkspace?: string
}) {
  const { offline } = usePwaStatus()
  const pathname = usePathname()
  const router = useRouter()

  const [data, dispatch] = useReducer(reducer, EMPTY_LIVE_STATE)
  const [mounted, setMounted] = useState(false)
  const [hasAuthToken, setHasAuthToken] = useState(false)
  const [selectedRecord, setSelectedRecord] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [notice, setNotice] = useState("")

  const [isLiveConnected, setIsLiveConnected] = useState(false)
  const [pinModalOpen, setPinModalOpen] = useState(false)
  const [pinInput, setPinInput] = useState("")
  const [authError, setAuthError] = useState("")
  const [isAuthLoading, setIsAuthLoading] = useState(false)

  const hydrateAllFromBackend = async (isActive: () => boolean = () => true) => {
    const [
      leadsRes,
      clientsRes,
      approvalsRes,
      completedApprovalsRes,
      rejectedApprovalsRes,
      invoicesRes,
      templatesRes,
      attachmentsRes,
      campaignsRes,
      historyRes,
      followUpsRes,
      importsRes,
      tasksRes,
      projectsRes,
      documentsRes,
    ] = await Promise.allSettled([
      fetchBackendLeads({ limit: 200 }),
      fetchBackendClients(),
      fetchBackendApprovals("pending"),
      fetchBackendApprovals("completed"),
      fetchBackendApprovals("rejected"),
      fetchBackendInvoices(),
      fetchOutreachTemplates(),
      fetchOutreachAttachments(),
      fetchOutreachCampaigns(),
      fetchOutreachHistory(),
      fetchFollowUps(),
      fetchBackendLeadImports(),
      fetchBackendTasks({ limit: 150 }),
      fetchBackendProjects(),
      fetchBackendDocuments(),
    ])

    if (!isActive()) return

    const updates: Partial<DemoState> = {}

    if (leadsRes.status === "fulfilled" && Array.isArray(leadsRes.value?.leads) && leadsRes.value.leads.length > 0) {
      updates.leads = leadsRes.value.leads.map((l: any) => ({
        id: l.id,
        company: l.company || l.name,
        contact: l.contact_name || l.name,
        source: l.source || "Website",
        stage: l.stage || "New",
        priority: l.priority || "medium",
        value: Number(l.estimated_value || l.expected_value || l.value || 0),
        phone: l.phone,
        whatsappNumber: l.whatsapp_number || l.phone,
        email: l.email,
        website: l.website,
        city: l.location || l.city,
        category: l.industry || l.category,
        tier: l.tier || "B",
        fitScore: l.score,
        triageReasons: Array.isArray(l.triage_reasons) ? l.triage_reasons : undefined,
        tags: Array.isArray(l.tags) ? l.tags : [],
        notes: l.notes,
        lastContactedAt: l.last_contacted_at,
        nextFollowUpDate: l.follow_up_date,
        nextAction: l.next_action,
        lastOutreachStatus: l.last_outreach_status,
        lastResponseStatus: l.last_response_status,
        created: l.created_at,
        updated: l.updated_at,
      }))
    }

    if (templatesRes.status === "fulfilled" && Array.isArray(templatesRes.value?.templates) && templatesRes.value.templates.length > 0) {
      updates.messageTemplates = templatesRes.value.templates.map((t: any) => ({
        id: t.id,
        name: t.name,
        category: t.category,
        channel: t.channel,
        subject: t.subject,
        body: t.body,
        variables: t.variables || [],
        isSystem: Boolean(t.is_system),
      }))
    }

    if (attachmentsRes.status === "fulfilled" && Array.isArray(attachmentsRes.value?.attachments) && attachmentsRes.value.attachments.length > 0) {
      updates.outreachAttachments = attachmentsRes.value.attachments.map((a: any) => ({
        id: a.id,
        originalFilename: a.original_filename,
        mimeType: a.mime_type,
        fileSizeBytes: Number(a.file_size_bytes || 0),
        category: a.category || "flyer",
        previewUrl: a.signed_url || a.public_url || buildApiUrl(`/api/outreach/attachments/${a.id}/file`),
        createdAt: a.created_at,
      }))
    }

    if (campaignsRes.status === "fulfilled" && Array.isArray(campaignsRes.value?.campaigns) && campaignsRes.value.campaigns.length > 0) {
      updates.campaigns = campaignsRes.value.campaigns.map((c: any) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        agentId: `agent-${c.agent_id || "hunter"}`,
        status: c.status || "draft",
        leadIds: [],
        channel: c.channel || "whatsapp",
        templateId: c.template_id,
        attachmentId: c.attachment_id,
        recipientCount: c.recipient_count || 0,
        scheduledFor: c.scheduled_for,
        createdAt: c.created_at,
      }))
    }

    if (historyRes.status === "fulfilled" && Array.isArray(historyRes.value?.history) && historyRes.value.history.length > 0) {
      updates.outreachMessages = historyRes.value.history.map((m: any) => ({
        id: m.id,
        campaignId: m.campaign_id,
        leadId: m.lead_id,
        templateId: m.template_id,
        attachmentId: m.attachment_id,
        channel: m.channel || "whatsapp",
        recipientPhone: m.recipient_phone,
        recipientEmail: m.recipient_email,
        subject: m.subject,
        rawBody: m.raw_body,
        renderedBody: m.rendered_body,
        missingVariables: m.missing_variables || [],
        status: m.status,
        approvalId: m.approval_id,
        waLink: m.wa_link,
        scheduledFor: m.scheduled_for,
        openedAt: m.opened_at,
        manualSentAt: m.manual_sent_at,
        deliveryStatus: m.delivery_status || "not_sent",
        responseStatus: m.response_status || "none",
        responseText: m.response_text,
        respondedAt: m.responded_at,
        nextAction: m.next_action,
        createdAt: m.created_at,
        updatedAt: m.updated_at,
      }))
    }

    if (followUpsRes.status === "fulfilled" && Array.isArray(followUpsRes.value?.follow_ups) && followUpsRes.value.follow_ups.length > 0) {
      updates.followUps = followUpsRes.value.follow_ups.map((f: any) => ({
        id: f.id,
        entityType: f.entity_type,
        entityId: f.entity_id,
        dueDate: f.due_date,
        dueTime: f.due_time,
        reminderNote: f.reminder_note,
        reason: f.reason,
        priority: f.priority || "medium",
        status: f.is_overdue ? "overdue" : f.status,
        previousCommunicationId: f.previous_communication_id,
        nextAction: f.next_action,
        assignedAgent: f.assigned_agent,
        taskId: f.task_id,
        completedAt: f.completed_at,
        createdAt: f.created_at,
      }))
    }

    if (importsRes.status === "fulfilled" && Array.isArray(importsRes.value?.imports) && importsRes.value.imports.length > 0) {
      updates.leadImports = importsRes.value.imports.map((imp: any) => ({
        id: imp.id,
        filename: imp.filename,
        fileFormat: imp.file_format,
        totalRows: imp.total_rows,
        importedCount: imp.imported_count,
        duplicateCount: imp.duplicate_count,
        invalidCount: imp.invalid_count,
        status: imp.status,
        createdAt: imp.created_at,
      }))
    }

    if (clientsRes.status === "fulfilled" && Array.isArray(clientsRes.value?.clients) && clientsRes.value.clients.length > 0) {
      updates.clients = clientsRes.value.clients.map((c: any) => ({
        id: c.id,
        name: c.business_name || c.name,
        industry: c.industry || "General",
        health: (c.health_score ?? 80) > 70 ? "On track" : "Needs attention",
        phone: c.phone,
        email: c.email,
      }))
    }

    if (approvalsRes.status === "fulfilled" && Array.isArray(approvalsRes.value?.approvals) && approvalsRes.value.approvals.length > 0) {
      updates.approvals = approvalsRes.value.approvals.map((a: any) => {
        const rawAgent = String(a.agent || a.agent_id || "operator")
        const normalizedAgentId = rawAgent.startsWith("agent-") ? rawAgent : `agent-${rawAgent}`
        return {
          id: a.id,
          title: a.target_name || a.description || a.action || a.action_type || "Approval Request",
          agentId: normalizedAgentId,
          action: a.action || a.action_type || a.description || "Execute Action",
          reason: a.reason || a.description || "Autonomous agent requested action",
          impact: a.impact || (a.target_entity_type ? `Target: ${a.target_entity_type}` : "Business execution"),
          risk: a.risk_level || "medium",
          context: typeof a.payload === "string" ? a.payload : JSON.stringify(a.payload || {}),
          status: a.status === "pending" ? "Pending" : a.status === "approved" || a.status === "completed" ? "Approved" : "Rejected",
          created: a.created_at ? new Date(a.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "",
        }
      })
    }

    const historyItems = [
      ...(completedApprovalsRes.status === "fulfilled" && Array.isArray(completedApprovalsRes.value?.approvals)
        ? completedApprovalsRes.value.approvals
        : []),
      ...(rejectedApprovalsRes.status === "fulfilled" && Array.isArray(rejectedApprovalsRes.value?.approvals)
        ? rejectedApprovalsRes.value.approvals
        : []),
    ]
    if (historyItems.length > 0) {
      updates.approvalHistory = historyItems.map((a: any) => {
        const rawAgent = String(a.agent || a.agent_id || "operator")
        const normalizedAgentId = rawAgent.startsWith("agent-") ? rawAgent : `agent-${rawAgent}`
        return {
          id: a.id,
          title: a.target_name || a.description || a.action || a.action_type || "Approval Request",
          agentId: normalizedAgentId,
          action: a.action || a.action_type || a.description || "Execute Action",
          reason: a.reason || a.description || "Autonomous agent requested action",
          impact: a.impact || (a.target_entity_type ? `Target: ${a.target_entity_type}` : "Business execution"),
          risk: a.risk_level || "medium",
          context: typeof a.payload === "string" ? a.payload : JSON.stringify(a.payload || {}),
          status: a.status === "approved" || a.status === "completed" ? "Approved" : "Rejected",
          created: a.reviewed_at || a.created_at ? new Date(a.reviewed_at || a.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "",
        }
      })
    }

    if (invoicesRes.status === "fulfilled" && Array.isArray(invoicesRes.value?.invoices) && invoicesRes.value.invoices.length > 0) {
      updates.invoices = invoicesRes.value.invoices.map((i: any) => ({
        id: i.id,
        number: i.invoice_number || i.id.slice(0, 8),
        clientId: i.client_id,
        amount: Number(i.total ?? i.total_amount ?? 0),
        status: i.status,
        due: i.due_date || "Due on receipt",
        advanceReceived: i.status === "paid",
      }))
    }

    if (projectsRes.status === "fulfilled" && Array.isArray(projectsRes.value?.projects) && projectsRes.value.projects.length > 0) {
      updates.projects = projectsRes.value.projects.map((p: any) => ({
        id: p.id,
        name: p.name,
        clientId: p.client_id,
        status: p.status === "completed" ? "Complete" : p.status === "at_risk" ? "At risk" : "Active",
        due: p.due_date || "Ongoing",
        milestone: Array.isArray(p.milestones) && p.milestones[0] ? String(p.milestones[0]) : (p.description || "Delivery"),
        taskIds: [],
      }))
    }

    if (tasksRes.status === "fulfilled" && Array.isArray(tasksRes.value?.tasks) && tasksRes.value.tasks.length > 0) {
      const dbToUiTaskStatus: Record<string, TaskStatus> = {
        todo: "Open",
        in_progress: "In progress",
        review: "In progress",
        blocked: "Blocked",
        completed: "Done",
      }
      updates.tasks = tasksRes.value.tasks.map((t: any) => ({
        id: t.id,
        title: t.title,
        projectId: t.project_id || "",
        agentId: "agent-chief",
        assignee: t.assigned_to || "You",
        priority: t.priority === "high" || t.priority === "urgent" || t.priority === "critical" ? "Urgent" : "Normal",
        status: dbToUiTaskStatus[t.status] || "Open",
        due: t.due_date || "Today",
        description: t.description || "",
      }))
    }

    if (documentsRes.status === "fulfilled" && Array.isArray(documentsRes.value?.documents) && documentsRes.value.documents.length > 0) {
      updates.documents = documentsRes.value.documents.map((d: any) => ({
        id: d.id,
        title: d.title || d.original_filename || "Knowledge Document",
        collection: d.category || "general",
        source: `${d.original_filename || d.file_format || "file"} · ${d.status || "indexed"}`,
        updated: d.updated_at ? new Date(d.updated_at).toLocaleDateString() : "Recent",
        summary: Array.isArray(d.tags) && d.tags.length > 0 ? `Tags: ${d.tags.join(", ")}` : `Status: ${d.status || "pending"}`,
      }))
    }

    if (Object.keys(updates).length > 0) {
      dispatch({ type: "merge-backend-data", updates })
    }
    const anyFulfilled = [leadsRes, clientsRes, approvalsRes, invoicesRes].some((r) => r.status === "fulfilled")
    if (anyFulfilled) setIsLiveConnected(true)
  }

  // Hydrate client-only state after mount, then auto-connect and sync backend live data
  useEffect(() => {
    let active = true
    setMounted(true)

    const saved = loadSavedState()
    dispatch({ type: "hydrate-saved-state", state: saved })

    const initialToken = getStoredToken()
    setHasAuthToken(Boolean(initialToken))

    async function syncBackend() {
      try {
        let token = initialToken
        if (!token) {
          try {
            const authStatus = await fetchAuthStatus()
            if (authStatus?.usingDefaultPin) {
              const authRes = await loginWithPin("1234")
              token = authRes.token
              if (active && token) setHasAuthToken(true)
            } else if (active) {
              setPinModalOpen(true)
            }
          } catch {
            // Backend unreachable or auth check failed; keep offline state
          }
        }
        if (token) {
          await hydrateAllFromBackend(() => active)
        }
      } catch (e) {
        console.warn("Backend live sync offline or unauthenticated:", e)
      }
    }

    syncBackend()

    const handleAuthReq = () => {
      setHasAuthToken(Boolean(getStoredToken()))
      setPinModalOpen(true)
    }
    const handleAuthOk = () => setHasAuthToken(true)
    window.addEventListener("thalos_auth_required", handleAuthReq)
    window.addEventListener("thalos_auth_authenticated", handleAuthOk)
    return () => {
      active = false
      window.removeEventListener("thalos_auth_required", handleAuthReq)
      window.removeEventListener("thalos_auth_authenticated", handleAuthOk)
    }
  }, [])

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pinInput.trim()) return
    setIsAuthLoading(true)
    setAuthError("")
    try {
      await loginWithPin(pinInput.trim())
      setHasAuthToken(true)
      setPinModalOpen(false)
      setPinInput("")
      setIsLiveConnected(true)
      await hydrateAllFromBackend()
    } catch (err: any) {
      setAuthError(err.message || "Failed to authenticate PIN")
    } finally {
      setIsAuthLoading(false)
    }
  }

  const isDemo = data.leads.some((l) => l.id.includes("northstar"))

  const segments = (pathname ?? "/").split("/").filter(Boolean)
  let environment = initialEnvironment ?? environments[0].name
  let workspace = initialWorkspace ?? "Overview"

  if (segments.length) {
    const found = environments.find((e) => slugify(e.name) === segments[0])
    if (found) {
      environment = found.name
      workspace = workspaceFromSlug(environment, segments[1])
    }
  }

  const active = environments.find((e) => e.name === environment)!
  const EnvironmentIcon = icons[environments.findIndex((e) => e.name === environment)]
  const navigate = (env: Environment, page = workspaces[env][0]) => router.push(`/${slugify(env)}/${slugify(page)}`)

  return (
    <main className="app-shell">
      <header className="topbar">
        <BrandMark />
        <div className="topbar-center">
          <span className="system-dot" />
          <span className="system-label">THALOS CORE</span>
          <span className="topbar-divider" />
          <span className="topbar-location">
            <Activity size={14} />
            {environment}
          </span>
          <span className="topbar-divider topbar-date-divider" />
          <span className="topbar-date">
            Ahmedabad (IST){mounted ? <> <span>·</span> {new Date().toLocaleDateString("en-IN", { weekday: "short", month: "short", day: "numeric" })}</> : null}
          </span>
        </div>

        <div className="topbar-actions">
          {isDemo ? (
            <button
              type="button"
              className="demo-badge"
              title="Click to wipe mock data and switch to clean business mode"
              onClick={() => {
                if (window.confirm("Clear all mock demo data and switch to Clean Live Mode?")) {
                  dispatch({ type: "reset-clean" })
                }
              }}
              style={{ cursor: "pointer", border: "1px solid rgba(224, 186, 126, 0.4)" }}
            >
              <span /> DEMO ACTIVE · Click to Reset Clean
            </button>
          ) : (
            <button
              type="button"
              className="demo-badge"
              title="Clean live business mode active. Click to load demo fixtures if needed."
              onClick={() => {
                if (window.confirm("Load sample demo data?")) {
                  dispatch({ type: "reset-demo" })
                }
              }}
              style={{
                cursor: "pointer",
                background: "rgba(84, 217, 199, 0.1)",
                color: "#54d9c7",
                border: "1px solid rgba(84, 217, 199, 0.3)",
              }}
            >
              <CheckCircle2 size={10} style={{ display: "inline", marginRight: 4 }} /> LIVE SLATE · Load Demo
            </button>
          )}

          <button
            className="icon-button top-action"
            title="Clean mock data"
            aria-label="Reset mock data"
            onClick={() => {
              if (window.confirm("Reset all mock data to clean slate?")) {
                dispatch({ type: "reset-clean" })
              }
            }}
          >
            <Trash2 size={15} style={{ color: "#e0ba7e" }} />
          </button>

          <button
            className="icon-button top-action"
            aria-label="Search workspace"
            onClick={() => setSearchOpen(!searchOpen)}
          >
            <Search size={17} />
          </button>

          <button
            className="icon-button top-action notification-button"
            aria-label="Notifications"
            onClick={() => setNotice(notice ? "" : `THALOS active: ${data.leads.length} leads in CRM, ${data.approvals.filter((a) => a.status === "Pending").length} pending approvals.`)}
          >
            <Bell size={17} />
          </button>

          <PwaInstallButton />

          <button
            type="button"
            className="icon-button top-action"
            title={mounted && hasAuthToken ? "Owner Authenticated to Express API" : "Enter Owner PIN to Authenticate"}
            aria-label="Auth status"
            onClick={() => setPinModalOpen(true)}
          >
            {mounted && hasAuthToken ? <Unlock size={16} style={{ color: "#54d9c7" }} /> : <Lock size={16} style={{ color: "#e0ba7e" }} />}
          </button>

          <button
            className="user-avatar"
            aria-label="User profile"
            onClick={() => navigate("Execution & Settings", "Integrations")}
          >
            S
          </button>
        </div>

        {notice && (
          <button className="notice-popover" onClick={() => setNotice("")}>
            {notice}
            <X size={14} />
          </button>
        )}
      </header>

      {pinModalOpen && (
        <div style={{
          position: "fixed",
          inset: 0,
          background: "rgba(3, 7, 18, 0.85)",
          backdropFilter: "blur(8px)",
          zIndex: 99999,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "20px",
        }}>
          <div style={{
            background: "#0c1520",
            border: "1px solid rgba(84, 217, 199, 0.3)",
            borderRadius: "16px",
            padding: "28px",
            maxWidth: "380px",
            width: "100%",
            boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 600, color: "#fff", display: "flex", alignItems: "center", gap: "8px" }}>
                <Key size={18} style={{ color: "#54d9c7" }} /> Founder Authentication
              </h3>
              <button
                onClick={() => setPinModalOpen(false)}
                style={{ background: "none", border: "none", color: "#8daab9", cursor: "pointer" }}
              >
                <X size={16} />
              </button>
            </div>
            <p style={{ fontSize: "12px", color: "#8daab9", margin: "0 0 16px 0", lineHeight: 1.5 }}>
              Enter your Owner PIN to unlock authenticated access to the canonical Express orchestrator, approvals queue, and business APIs.
            </p>
            <form onSubmit={handlePinSubmit}>
              <input
                type="password"
                autoFocus
                placeholder="Enter PIN (e.g. 1234)"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px 14px",
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.15)",
                  borderRadius: "8px",
                  color: "#fff",
                  fontSize: "14px",
                  marginBottom: "12px",
                  boxSizing: "border-box",
                }}
              />
              {authError && (
                <div style={{ color: "#f87171", fontSize: "12px", marginBottom: "12px" }}>{authError}</div>
              )}
              <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => {
                    clearStoredToken()
                    setPinModalOpen(false)
                  }}
                  style={{
                    padding: "8px 14px",
                    background: "transparent",
                    border: "1px solid rgba(255,255,255,0.15)",
                    borderRadius: "8px",
                    color: "#8daab9",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  Clear Token
                </button>
                <button
                  type="submit"
                  disabled={isAuthLoading || !pinInput.trim()}
                  style={{
                    padding: "8px 18px",
                    background: "#54d9c7",
                    color: "#030712",
                    border: "none",
                    borderRadius: "8px",
                    fontWeight: 600,
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  {isAuthLoading ? "Authenticating..." : "Unlock THALOS"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <RadialNavigation selected={environment} onSelect={(env) => navigate(env)} />

      {searchOpen && (
        <div className="global-search">
          <Search size={16} />
          <input
            autoFocus
            placeholder="Search workspaces, records, contacts, agents…"
            aria-label="Search all THALOS"
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearchOpen(false)
              if (e.key === "Enter") {
                const val = (e.currentTarget.value || "").toLowerCase()
                if (val.includes("setting") || val.includes("key") || val.includes("integ") || val.includes("upi")) {
                  navigate("Execution & Settings", "Integrations")
                } else if (val.includes("model") || val.includes("ai") || val.includes("groq") || val.includes("gemini")) {
                  navigate("AI Team", "Models")
                } else if (val.includes("crm") || val.includes("lead")) {
                  navigate("Revenue", "Lead CRM")
                } else if (val.includes("invoice") || val.includes("proposal")) {
                  navigate("Revenue", "Proposals & invoices")
                } else if (val.includes("health") || val.includes("status")) {
                  navigate("Execution & Settings", "System health")
                } else if (val.includes("approval")) {
                  navigate("My Day", "Approvals")
                } else if (val.includes("task")) {
                  navigate("Digital World", "Tasks")
                }
                setSearchOpen(false)
              }
            }}
          />
          <kbd>ESC</kbd>
          <button onClick={() => setSearchOpen(false)} aria-label="Close search">
            <X size={15} />
          </button>
        </div>
      )}

      <MobileCommandBar environment={environment} workspace={workspace} offline={offline} onNavigate={navigate} />

      <div className="main-layout">
        <section className="workspace-main">
          <div className="environment-hero">
            <div className="hero-orbit orbit-a" />
            <div className="hero-orbit orbit-b" />
            <div className="hero-copy">
              <div className="breadcrumb">
                <span>YUGANTAR GROWTH</span>
                <span>/</span>
                <span>{environment.toUpperCase()}</span>
              </div>
              <div className="hero-titleline">
                <div className="environment-icon">
                  <EnvironmentIcon size={23} />
                </div>
                <div>
                  <h1>{environment === "My Day" ? "Good morning, Shlok." : environment}</h1>
                  <p>{active.description} <span>·</span> {workspace}</p>
                </div>
              </div>
            </div>
            <div className="hero-status">
              <span className="status-orbit">
                <Activity size={16} />
              </span>
              <div>
                <b>{isDemo ? "Demo Environment" : "Live Operating System"}</b>
                <small>{isDemo ? "Sample fixtures loaded" : "Persistent storage active"}</small>
              </div>
              <ChevronDown size={15} />
            </div>
          </div>

          <nav className="route-nav" id="workspace-nav" aria-label={`${environment} workspaces`}>
            {workspaces[environment].map((page) => (
              <button
                key={page}
                aria-current={workspace === page ? "page" : undefined}
                className={workspace === page ? "route-tab active" : "route-tab"}
                onClick={() => navigate(environment, page)}
              >
                {page}
              </button>
            ))}
          </nav>

          <WorkspaceContent
            environment={environment}
            workspace={workspace}
            data={data}
            selectedRecord={selectedRecord}
            onSelectRecord={setSelectedRecord}
            onTask={async (id, status) => {
              dispatch({ type: "task", id, status })
              try {
                if (/^[0-9a-f-]{36}$/i.test(id)) {
                  await updateBackendTask(id, { status })
                }
              } catch (e) {
                console.warn("Backend task status update notice:", e)
              }
            }}
            onEditTask={async (id, title) => {
              dispatch({ type: "edit-task", id, title })
              try {
                if (/^[0-9a-f-]{36}$/i.test(id)) {
                  await updateBackendTask(id, { title })
                }
              } catch (e) {
                console.warn("Backend task title update notice:", e)
              }
            }}
            onApproval={async (id, status) => {
              try {
                if (/^[0-9a-f-]{36}$/i.test(id)) {
                  if (status === "Approved") {
                    await approveBackendAction(id, true)
                  } else if (status === "Rejected") {
                    await rejectBackendAction(id, "Rejected by founder in dashboard")
                  }
                }
                dispatch({ type: "approval", id, status })
              } catch (e: any) {
                setNotice(`Approval error: ${e?.message || "Failed to persist approval decision"}`)
                setTimeout(() => setNotice(""), 5000)
              }
            }}
            onOperation={(id, status) => dispatch({ type: "operation", id, status })}
            onCreateTask={async (title) => {
              try {
                const res = await createBackendTask({ title })
                if (res?.task?.id) {
                  dispatch({
                    type: "create-task",
                    id: res.task.id,
                    title: res.task.title,
                    projectId: res.task.project_id || "",
                    description: res.task.description || "",
                  })
                  return
                }
              } catch (e) {
                console.warn("Backend task create notice:", e)
              }
              dispatch({ type: "create-task", title })
            }}
            onNavigate={navigate}
            onImportLeads={async (importedLeads) => {
              // Imported leads already come from POST /api/leads/import with canonical server UUIDs;
              // do not loop createBackendLead() and cause duplicate submissions.
              dispatch({ type: "import-leads", leads: importedLeads })
            }}
            onCreateLead={async (newLead) => {
              const res = await createBackendLead({
                name: newLead.company || newLead.name,
                contact_name: newLead.contact,
                phone: newLead.phone,
                whatsapp_number: newLead.whatsappNumber || newLead.phone,
                email: newLead.email || undefined,
                website: newLead.website || undefined,
                industry: newLead.category,
                location: newLead.city,
                source: newLead.source || "manual",
                priority: newLead.priority || "medium",
                estimated_value: newLead.value,
                tags: newLead.tags || [],
                notes: newLead.notes,
              })
              const persistedLead = res?.lead?.id
                ? { ...newLead, id: res.lead.id, created: res.lead.created_at || newLead.created }
                : newLead
              dispatch({ type: "create-lead", lead: persistedLead })
              return persistedLead
            }}
            onUpdateLead={async (id, updates) => {
              dispatch({ type: "update-lead", id, updates })
              try {
                const apiPatch: Record<string, unknown> = {}
                if (updates.company !== undefined) apiPatch.name = updates.company
                if (updates.contact !== undefined) apiPatch.contact_name = updates.contact
                if (updates.phone !== undefined) apiPatch.phone = updates.phone
                if (updates.whatsappNumber !== undefined) apiPatch.whatsapp_number = updates.whatsappNumber
                if (updates.email !== undefined) apiPatch.email = updates.email
                if (updates.website !== undefined) apiPatch.website = updates.website
                if (updates.category !== undefined) apiPatch.industry = updates.category
                if (updates.city !== undefined) apiPatch.location = updates.city
                if (updates.stage !== undefined) apiPatch.stage = updates.stage.toLowerCase().replace(/\s+/g, "_")
                if (updates.priority !== undefined) apiPatch.priority = updates.priority
                if (updates.value !== undefined) apiPatch.estimated_value = updates.value
                if (updates.notes !== undefined) apiPatch.notes = updates.notes
                if (updates.tags !== undefined) apiPatch.tags = updates.tags
                if (updates.nextAction !== undefined) apiPatch.next_action = updates.nextAction
                if (updates.nextFollowUpDate !== undefined) apiPatch.follow_up_date = updates.nextFollowUpDate
                if (Object.keys(apiPatch).length > 0) {
                  await updateBackendLead(id, apiPatch)
                }
              } catch (e) {
                console.warn("Backend lead update notice:", e)
              }
            }}
            onDeleteLead={async (id) => {
              dispatch({ type: "delete-lead", id })
              try {
                await deleteBackendLead(id)
              } catch (e) {
                console.warn("Backend lead delete notice:", e)
              }
            }}
            onBulkUpdateLeads={async (ids, bulkUpdates) => {
              dispatch({ type: "bulk-update-leads", ids, ...bulkUpdates })
              try {
                await bulkUpdateBackendLeads({
                  lead_ids: ids,
                  stage: bulkUpdates.stage ? bulkUpdates.stage.toLowerCase().replace(/\s+/g, "_") : undefined,
                  priority: bulkUpdates.priority,
                  add_tags: bulkUpdates.addTags,
                })
              } catch (e) {
                console.warn("Backend bulk update notice:", e)
              }
            }}
            onDispatchStateAction={(action) => dispatch(action)}
            onUpdateInvoice={async (id, updates) => {
              if (updates.utrReference) {
                if (!/^[0-9a-f-]{36}$/i.test(id)) {
                  throw new Error("Select or create a persisted backend invoice before verifying a UTR.")
                }
                await verifyBackendUtr(id, updates.utrReference)
              }
              dispatch({ type: "update-invoice", id, updates })
            }}
            onResetClean={() => dispatch({ type: "reset-clean" })}
            onResetDemo={() => dispatch({ type: "reset-demo" })}
          />

          <footer className="workspace-footer">
            <span>THALOS <b>CORE</b></span>
            <span>One Intelligence. Every Device.</span>
            <span><CircleHelp size={13} /> Help & feedback</span>
          </footer>
        </section>

        <aside className="right-rail">
          <section className="panel rail-companion">
            <div className="rail-heading">
              <span className="eyebrow">VOICE & CONVERSATION</span>
              <span className="sparkle-mark"><Sparkles size={16} /></span>
            </div>
            <div className="rail-orbital">
              <div className="orbital-ring ring-a" />
              <div className="orbital-ring ring-b" />
              <div className="orbital-ring ring-c" />
              <div className="orbital-core">
                <svg viewBox="0 0 42 42" aria-hidden="true">
                  <path d="M21 4 5 35l16-8 16 8L21 4Z" />
                  <path d="m13 28 8-17 8 17-8-4-8 4Z" />
                </svg>
              </div>
              <span className="orbit-point point-a"><Sparkles size={14} /></span>
              <span className="orbit-point point-b"><Cpu size={14} /></span>
              <span className="orbit-point point-c"><Zap size={14} /></span>
            </div>
            <h3>Speak or Chat with THALOS.</h3>
            <p>Voice-directed navigation across CRM, Proposals, Priorities, and Settings.</p>
            <button
              className="rail-ask-button"
              onClick={() => window.dispatchEvent(new Event("trigger-thalos-voice"))}
              style={{ background: "#173f4d", color: "#6ce5ee", borderColor: "#296475" }}
            >
              <Mic size={15} style={{ marginRight: 6 }} /> Speak to THALOS
            </button>
            <div className="rail-note">
              <span className="rail-note-dot" />Screen aware <span>·</span> {environment} / {workspace}
            </div>
          </section>

          <section className="panel rail-ops">
            <div className="panel-heading">
              <div><span className="eyebrow">ON THE RADAR</span><h2>Worth a look</h2></div>
              <span className="count-badge">
                {data.approvals.filter((a) => a.status === "Pending").length.toString().padStart(2, "0")}
              </span>
            </div>
            {data.approvals
              .filter((a) => a.status === "Pending")
              .slice(0, 2)
              .map((a) => (
                <button className="radar-row" key={a.id} onClick={() => navigate("My Day", "Approvals")}>
                  <span className="round-icon amber"><ShieldCheck size={15} /></span>
                  <span>
                    <b>{a.title}</b>
                    <small>{data.agents.find((agent) => agent.id === a.agentId)?.name} · {a.impact}</small>
                  </span>
                  <ArrowRight size={14} />
                </button>
              ))}
            {data.operations
              .filter((o) => o.status === "Running")
              .slice(0, 1)
              .map((o) => (
                <button className="radar-row" key={o.id} onClick={() => navigate("My Day", "Active operations")}>
                  <span className="round-icon cyan"><Layers3 size={15} /></span>
                  <span>
                    <b>{o.name}</b>
                    <small>{o.progress}% · {o.stage}</small>
                  </span>
                  <ArrowRight size={14} />
                </button>
              ))}
            {data.approvals.filter((a) => a.status === "Pending").length === 0 && (
              <p style={{ fontSize: "11px", color: "#839ba7", padding: "8px 0" }}>
                All decisions clear. No pending approvals.
              </p>
            )}
          </section>

          <section className="panel rail-knowledge">
            <div className="panel-heading">
              <div><span className="eyebrow">MEMORY, WITH SOURCES</span><h2>Recently in context</h2></div>
              <BookOpen size={16} />
            </div>
            {data.documents.slice(0, 2).map((d) => (
              <button className="knowledge-row" key={d.id} onClick={() => navigate("Knowledge", "Documents")}>
                <span className="doc-icon"><FileText size={16} /></span>
                <span>
                  <b>{d.title}</b>
                  <small>{d.collection} · {d.source}</small>
                </span>
                <ArrowRight size={14} />
              </button>
            ))}
          </section>

          <div className="rail-environment">
            <span className="eyebrow">YOUR ENVIRONMENT</span>
            <div className="env-pills">
              {environments.map((e, i) => {
                const Icon = icons[i]
                return (
                  <button
                    className={e.name === environment ? "env-pill active" : "env-pill"}
                    key={e.name}
                    onClick={() => navigate(e.name)}
                  >
                    <Icon size={14} />
                    <span>{e.name}</span>
                  </button>
                )
              })}
            </div>
            <div className="rail-bottom-note">
              <span>{isDemo ? "Demo Data Mode" : "Clean Live Mode"}</span>
              <span>·</span>
              <span>Local Storage Encrypted</span>
            </div>
          </div>
        </aside>
      </div>

      {/* Floating Quick-Access Voice Orb */}
      <button
        type="button"
        className="floating-voice-orb"
        title="Tap to speak to THALOS"
        aria-label="Tap to speak to THALOS"
        onClick={() => window.dispatchEvent(new Event("trigger-thalos-voice"))}
        style={{
          position: "fixed",
          bottom: 24,
          right: 280,
          zIndex: 90,
          width: 48,
          height: 48,
          borderRadius: "50%",
          background: "radial-gradient(circle at 35% 35%, #29e3d1, #0f4f5a)",
          border: "2px solid rgba(84, 217, 199, 0.4)",
          color: "#08151b",
          boxShadow: "0 4px 20px rgba(41, 227, 209, 0.35)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          transition: "transform 0.2s, box-shadow 0.2s",
        }}
      >
        <Mic size={22} style={{ color: "#061f26" }} />
      </button>

      <Companion
        environment={environment}
        workspace={workspace}
        data={data}
        dispatch={dispatch}
        setSelectedRecord={setSelectedRecord}
        onNavigate={navigate}
      />
    </main>
  )
}
