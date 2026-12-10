"use client"

import { useEffect, useMemo, useState } from "react"
import type { Approval, ApprovalStatus, DemoState, Environment, Lead, Operation, OperationStatus, Task, TaskStatus } from "@/lib/thalos-data"
import {
  Activity, AlertTriangle, ArrowRight, Check, CheckCircle2, Circle, Clock3,
  Copy, Cpu, Database, Download, ExternalLink, FileSpreadsheet, Key, MessageSquare,
  Mic, Phone, Plus, QrCode, RefreshCw, Search, Send, ShieldAlert, ShieldCheck,
  Sparkles, Trash2, Upload, Volume2, X, Zap
} from "lucide-react"
import { getStoredVoiceSettings, saveVoiceSettings, speakResponse, DEFAULT_VOICE_SETTINGS, type VoiceSettings } from "@/lib/voice"
import { parseAndTriageCSV, getCSVPreview, exportLeadsToCSV, triggerDownload, type ParsedCsvLead } from "@/lib/csvParser"
import { triageLead } from "@/lib/leadTriageEngine"
import {
  generateUpiPaymentDetails, validateUpiReference, evaluateAdvancePaymentGate,
  getStoredUpiConfig, saveStoredUpiConfig, type UpiConfig
} from "@/lib/upiEngine"
import {
  OBJECTION_BANK, buildHinglishWhatsAppPitch, getPersonalizedObjectionScript, type ObjectionCategory
} from "@/lib/objectionBank"
import {
  uploadBackendDocument, searchBackendKnowledge, fetchBackendDocuments, deleteBackendDocument,
  fetchBackendQueue, apiFetch, fetchBackendTools, fetchModelsCatalogue,
  testBackendIntegration, saveBackendSettings, fetchIntegrationsStatus, buildApiUrl,
  getDailyBrief, getStoredToken, fetchBackendAgents, delegateToBackendAgent, fetchBackendWorkers, controlBackendWorker
} from "@/lib/api"
import {
  LeadCrmWorkspace,
  LeadDetailsWorkspace,
  SalesPipelineWorkspace,
  OutreachStudioWorkspace,
  CommunicationCentreWorkspace,
  RevenueOverviewWorkspace,
} from "@/components/revenue-operations-workspaces"

type Props = {
  environment: Environment
  workspace: string
  data: DemoState
  selectedRecord: string | null
  onSelectRecord: (id: string | null) => void
  onTask: (id: string, status: TaskStatus) => void
  onEditTask: (id: string, title: string) => void
  onApproval: (id: string, status: ApprovalStatus) => void
  onOperation: (id: string, status: OperationStatus) => void
  onCreateTask: (title: string) => void
  onNavigate: (environment: Environment, workspace: string) => void
  onImportLeads?: (leads: any[]) => void
  onCreateLead?: (lead: any) => void
  onUpdateLead?: (id: string, updates: any) => void
  onDeleteLead?: (id: string) => void
  onBulkUpdateLeads?: (ids: string[], updates: { stage?: string; priority?: string; addTags?: string[] }) => void
  onDispatchStateAction?: (action: any) => void
  onUpdateInvoice?: (id: string, updates: any) => void
  onResetClean?: () => void
  onResetDemo?: () => void
}

const money = (value: number) => `₹${(value || 0).toLocaleString("en-IN")}`
const Card = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <section className={`workspace-card ${className}`}>{children}</section>
)
const Heading = ({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail: string; action?: React.ReactNode }) => (
  <div className="view-heading">
    <div>
      <span className="eyebrow">{eyebrow}</span>
      <h2>{title}</h2>
      <p>{detail}</p>
    </div>
    {action}
  </div>
)
const AgentName = ({ data, id }: { data: DemoState; id: string }) => data.agents.find((a) => a.id === id)?.name ?? "Unassigned"

function OverviewDailyBriefCard() {
  const [brief, setBrief] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")

  const loadBrief = async (refresh = false) => {
    setLoading(true)
    setErrorMsg("")
    try {
      const res = await getDailyBrief(refresh)
      setBrief(res?.brief ?? null)
    } catch (err: any) {
      setErrorMsg(err?.message || "Unable to fetch daily executive brief")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (getStoredToken()) {
      loadBrief(false)
    }
    const onAuthenticated = () => {
      loadBrief(false)
    }
    window.addEventListener("thalos_auth_authenticated", onAuthenticated)
    return () => {
      window.removeEventListener("thalos_auth_authenticated", onAuthenticated)
    }
  }, [])

  const content = typeof brief === "string" ? brief : brief?.content
  const modelUsed = typeof brief === "object" && brief ? brief.model_used : undefined

  return (
    <Card>
      <div className="card-title">
        <div>
          <span className="eyebrow">MORNING INTELLIGENCE BRIEF</span>
          <h3>Executive Summary {modelUsed && modelUsed !== "none" ? `· ${modelUsed}` : ""}</h3>
        </div>
        <button type="button" className="secondary-action" onClick={() => loadBrief(true)} disabled={loading}>
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> {loading ? "Generating..." : "Refresh Brief"}
        </button>
      </div>
      {errorMsg && <p style={{ fontSize: "12px", color: "#fb7185", margin: "6px 0 0" }}>{errorMsg}</p>}
      {!errorMsg && content && (
        <p style={{ fontSize: "13px", lineHeight: 1.55, color: "#cbd5e1", whiteSpace: "pre-wrap", margin: "6px 0 0" }}>{content}</p>
      )}
      {!errorMsg && !content && !loading && (
        <p style={{ fontSize: "12px", color: "#8daab9", margin: "6px 0 0" }}>
          Connect an AI provider (Groq/Gemini) on Integrations to generate your daily executive brief.
        </p>
      )}
    </Card>
  )
}

export function WorkspaceContent(props: Props) {
  const { environment, workspace, data } = props
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("All")
  const [view, setView] = useState<"List" | "Board">("List")
  const selected = props.selectedRecord
  const setSelected = props.onSelectRecord
  const [draft, setDraft] = useState("")
  const [selectedOutreachLeadIds, setSelectedOutreachLeadIds] = useState<string[]>([])

  const projectName = (id: string) => data.projects.find((p) => p.id === id)?.name ?? "General"
  const clientName = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Prospect"
  const taskMatches = (task: Task) =>
    `${task.title} ${projectName(task.projectId)} ${task.assignee} ${AgentName({ data, id: task.agentId })}`.toLowerCase().includes(query.toLowerCase())

  // 1. My Day -> Overview (Command Center with 4 Queues & Single Next Action)
  if (environment === "My Day" && workspace === "Overview") {
    const pendingApprovals = data.approvals.filter((a) => a.status === "Pending")
    const tierALeads = data.leads.filter((l) => l.tier === "A" && (l.stage === "New" || l.stage === "Discovery"))
    const openTasks = data.tasks.filter((t) => t.status !== "Done")
    const pendingInvoices = data.invoices.filter((i) => !i.advanceReceived)
    const todayIso = new Date().toISOString().split("T")[0]
    const overdueFollowUps = (data.followUps || []).filter(
      (f) => f.status !== "completed" && f.status !== "cancelled" && f.dueDate && f.dueDate < todayIso
    )

    // Single Next Action Calculation
    let nextActionTitle = "Review daily pipeline & lead discovery"
    let nextActionContext = "All urgent queues are clear. Discover new leads or run batch outreach."
    let nextActionTarget: [Environment, string] = ["Revenue", "Lead CRM"]

    if (overdueFollowUps.length > 0) {
      nextActionTitle = `${overdueFollowUps.length} overdue follow-up(s) need attention`
      nextActionContext = `Next overdue: ${overdueFollowUps[0].reminderNote} (due ${overdueFollowUps[0].dueDate}).`
      nextActionTarget = ["Revenue", "Communication centre"]
    } else if (pendingApprovals.length > 0) {
      nextActionTitle = `Approve ${pendingApprovals[0].title}`
      nextActionContext = `High impact approval waiting for ${pendingApprovals[0].action}.`
      nextActionTarget = ["My Day", "Approvals"]
    } else if (pendingInvoices.length > 0) {
      nextActionTitle = `Verify 50% advance for invoice ${pendingInvoices[0].number}`
      nextActionContext = `Amount: ${money(pendingInvoices[0].amount)} · Advance payment gate locked.`
      nextActionTarget = ["Revenue", "Proposals & invoices"]
    } else if (tierALeads.length > 0) {
      nextActionTitle = `Send 6-line WhatsApp Pitch to ${tierALeads[0].company}`
      nextActionContext = `Contact: ${tierALeads[0].contact} · High-fit Tier A prospect (Score: ${tierALeads[0].fitScore || 85}).`
      nextActionTarget = ["Revenue", "Lead details"]
    } else if (openTasks.length > 0) {
      nextActionTitle = `Work on: ${openTasks[0].title}`
      nextActionContext = `Due: ${openTasks[0].due} · Priority: ${openTasks[0].priority}.`
      nextActionTarget = ["My Day", "My priorities"]
    }

    return (
      <div className="purpose-page">
        <Heading
          eyebrow="MY DAY / COMMAND CENTER"
          title="Daily Business Focus"
          detail="Command center for solo operations: 4 live action queues, single next action, and active delivery pulse."
        />

        {/* Single Next Action Priority Banner */}
        <div
          style={{
            background: "linear-gradient(135deg, rgba(84, 217, 199, 0.12), rgba(20, 50, 65, 0.4))",
            border: "1px solid rgba(84, 217, 199, 0.35)",
            borderRadius: "8px",
            padding: "16px 20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
              <span style={{ fontSize: "10px", fontWeight: "bold", color: "#54d9c7", letterSpacing: "1px" }}>
                SINGLE NEXT ACTION
              </span>
              <span style={{ fontSize: "9px", background: "rgba(84, 217, 199, 0.2)", color: "#54d9c7", padding: "2px 6px", borderRadius: "4px" }}>
                HIGHEST PRIORITY
              </span>
            </div>
            <h3 style={{ margin: 0, fontSize: "16px", color: "#ffffff" }}>{nextActionTitle}</h3>
            <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#8daab9" }}>{nextActionContext}</p>
          </div>
          <button
            type="button"
            className="primary-action"
            onClick={() => {
              if (nextActionTarget[1] === "Lead details" && tierALeads.length > 0) {
                setSelected(tierALeads[0].id)
              }
              props.onNavigate(nextActionTarget[0], nextActionTarget[1])
            }}
            style={{ fontSize: "12px", padding: "8px 16px" }}
          >
            Take Action <ArrowRight size={14} style={{ marginLeft: 4 }} />
          </button>
        </div>

        {/* 4 Operational Queues */}
        <div className="metric-row">
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: "#68e0e7" }}>📤 SEND QUEUE</span>
              <span style={{ fontSize: "10px", color: "#839ba7" }}>First Outreach</span>
            </div>
            <strong>{data.leads.filter((l) => l.stage === "New" || l.stage === "Discovery").length} Leads</strong>
            <small>Ready for 6-line WhatsApp pitch</small>
            <button
              className="text-action"
              style={{ marginTop: 8 }}
              onClick={() => props.onNavigate("Revenue", "Lead CRM")}
            >
              Open Send Queue <ArrowRight size={12} />
            </button>
          </Card>

          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: "#e0ba7e" }}>💬 REPLY & OBJECTIONS</span>
              <span style={{ fontSize: "10px", color: "#839ba7" }}>Follow-ups</span>
            </div>
            <strong>{data.leads.filter((l) => l.stage === "Contacted" || l.stage === "Qualified").length} Active</strong>
            <small>Requires objection handling script</small>
            <button
              className="text-action"
              style={{ marginTop: 8 }}
              onClick={() => props.onNavigate("Revenue", "Lead CRM")}
            >
              Open Conversations <ArrowRight size={12} />
            </button>
          </Card>

          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: "#55d9bb" }}>💰 MONEY & ADVANCES</span>
              <span style={{ fontSize: "10px", color: "#839ba7" }}>UTR Check</span>
            </div>
            <strong>{pendingInvoices.length} Pending</strong>
            <small>Total: {money(pendingInvoices.reduce((acc, i) => acc + i.amount, 0))}</small>
            <button
              className="text-action"
              style={{ marginTop: 8 }}
              onClick={() => props.onNavigate("Revenue", "Proposals & invoices")}
            >
              Verify Bank UTRs <ArrowRight size={12} />
            </button>
          </Card>

          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: "#c6a8ee" }}>🚀 ACTIVE PROJECTS</span>
              <span style={{ fontSize: "10px", color: "#839ba7" }}>48h SLA</span>
            </div>
            <strong>{data.projects.filter((p) => p.status !== "Complete").length} Deliveries</strong>
            <small>WIP Limit: 2 Active builds max</small>
            <button
              className="text-action"
              style={{ marginTop: 8 }}
              onClick={() => props.onNavigate("Digital World", "Projects")}
            >
              Project Navigator <ArrowRight size={12} />
            </button>
          </Card>
        </div>

        <div className="content-columns">
          <Card>
            <div className="card-title">
              <div>
                <span className="eyebrow">HOT PROSPECTS</span>
                <h3>High ICP Tier A Leads</h3>
              </div>
              <button className="text-action" onClick={() => props.onNavigate("Revenue", "Lead CRM")}>
                All Leads <ArrowRight size={14} />
              </button>
            </div>
            {data.leads.filter((l) => l.tier === "A" || l.stage === "Qualified").slice(0, 4).map((lead) => (
              <button
                className="linked-row"
                key={lead.id}
                onClick={() => {
                  setSelected(lead.id)
                  props.onNavigate("Revenue", "Lead details")
                }}
              >
                <span className="round-icon cyan">{lead.company[0]}</span>
                <span>
                  <b>{lead.company} · {lead.contact}</b>
                  <small>{lead.city || "Ahmedabad"} · {lead.category || "Commercial"} · {money(lead.value)}</small>
                </span>
                <span className="row-status" style={{ color: "#54d9c7" }}>
                  Tier {lead.tier || "A"} ({lead.fitScore || 85})
                </span>
                <ArrowRight size={14} />
              </button>
            ))}
            {data.leads.length === 0 && (
              <p style={{ fontSize: "11px", color: "#8daab9", padding: "12px 0" }}>
                No leads yet. Click <b>Revenue → Lead CRM</b> to import your CSV spreadsheet!
              </p>
            )}
          </Card>

          <Card>
            <div className="card-title">
              <div>
                <span className="eyebrow">DECISION GATE</span>
                <h3>Pending Founder Approvals</h3>
              </div>
              <button className="text-action" onClick={() => props.onNavigate("My Day", "Approvals")}>
                Review ({pendingApprovals.length}) <ArrowRight size={14} />
              </button>
            </div>
            {pendingApprovals.map((a) => (
              <button
                className="linked-row"
                key={a.id}
                onClick={() => {
                  setSelected(a.id)
                  props.onNavigate("My Day", "Approvals")
                }}
              >
                <span className="round-icon amber"><ShieldCheck size={15} /></span>
                <span>
                  <b>{a.title}</b>
                  <small>{AgentName({ data, id: a.agentId })} · {a.action}</small>
                </span>
                <ArrowRight size={15} />
              </button>
            ))}
            {pendingApprovals.length === 0 && <Empty text="No decisions waiting. Safety gate is clear." />}
          </Card>
        </div>

        <OverviewDailyBriefCard />
      </div>
    )
  }

  // 2. My Priorities
  if (environment === "My Day" && workspace === "My priorities") {
    return (
      <div className="purpose-page">
        <Heading
          eyebrow="PERSONAL WORK QUEUE"
          title="My priorities"
          detail="Your task list is connected to live delivery projects. Add, edit, and check off items."
          action={
            <button
              className="primary-action"
              onClick={() => {
                const title = draft.trim() || "New business priority"
                props.onCreateTask(title)
                setDraft("")
              }}
            >
              <Plus size={15} /> Add task
            </button>
          }
        />
        <Card>
          <div className="toolbar-row">
            <label className="search-box">
              <Search size={15} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks, assignees" aria-label="Search tasks" />
            </label>
            <select aria-label="Filter tasks" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option>All</option>
              <option>Open</option>
              <option>In progress</option>
              <option>Blocked</option>
              <option>Done</option>
            </select>
            <div className="segmented">
              <button aria-pressed={view === "List"} className={view === "List" ? "chosen" : ""} onClick={() => setView("List")}>List</button>
              <button aria-pressed={view === "Board"} className={view === "Board" ? "chosen" : ""} onClick={() => setView("Board")}>Board</button>
            </div>
          </div>
          <form
            className="inline-create"
            onSubmit={(e) => {
              e.preventDefault()
              if (draft.trim()) props.onCreateTask(draft.trim())
              setDraft("")
            }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Add a new task to your queue…"
              aria-label="New task title"
            />
            <button type="submit" className="secondary-action">
              <Plus size={14} /> Create
            </button>
          </form>
          {view === "List" ? (
            <div className="task-table">
              {data.tasks
                .filter(taskMatches)
                .filter((t) => filter === "All" || t.status === filter)
                .map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    data={data}
                    selected={selected === t.id}
                    onSelect={() => setSelected(selected === t.id ? null : t.id)}
                    onTask={props.onTask}
                  />
                ))}
            </div>
          ) : (
            <div className="task-board">
              {(["Open", "In progress", "Blocked", "Done"] as TaskStatus[]).map((status) => (
                <div className="board-column" key={status}>
                  <h3>{status}<span>{data.tasks.filter((t) => t.status === status).length}</span></h3>
                  {data.tasks
                    .filter((t) => t.status === status && taskMatches(t))
                    .map((t) => (
                      <button className="board-task" key={t.id} onClick={() => setSelected(selected === t.id ? null : t.id)}>
                        <b>{t.title}</b>
                        <small>{projectName(t.projectId)} · {t.due}</small>
                        <span>{t.priority} · {AgentName({ data, id: t.agentId })}</span>
                      </button>
                    ))}
                </div>
              ))}
            </div>
          )}
          {selected && data.tasks.find((t) => t.id === selected) && (
            <TaskDetail
              key={selected}
              task={data.tasks.find((t) => t.id === selected)!}
              data={data}
              onTask={props.onTask}
              onEditTask={props.onEditTask}
            />
          )}
          {data.tasks.filter(taskMatches).filter((t) => filter === "All" || t.status === filter).length === 0 && (
            <Empty text="No tasks match these filters." />
          )}
        </Card>
      </div>
    )
  }

  // 3. Approvals
  if ((environment === "My Day" && workspace === "Approvals") || (environment === "Execution & Settings" && workspace === "Approvals")) {
    return <ApprovalsPage data={data} onApproval={props.onApproval} />
  }

  // 4. Operations
  if (environment === "Execution & Settings" && workspace === "Operations") {
    return <OperationsPage data={data} onOperation={props.onOperation} />
  }

  // 5. Revenue Environment (CRM, Leads, Proposals, Invoices, Objection Bank)
  if (
    environment === "Revenue" &&
    [
      "Lead CRM", "Lead discovery", "Lead details", "Sales pipeline", "Outreach studio",
      "Communication centre", "Proposals & invoices", "Finance", "Revenue intelligence", "Overview"
    ].includes(workspace)
  ) {
    return (
      <RevenueWorkspace
        {...props}
        query={query}
        setQuery={setQuery}
        selected={selected}
        setSelected={setSelected}
        selectedOutreachLeadIds={selectedOutreachLeadIds}
        setSelectedOutreachLeadIds={setSelectedOutreachLeadIds}
      />
    )
  }

  // 6. Digital World (Clients, Projects, Tasks)
  if (
    environment === "Digital World" &&
    ["Clients", "Client details", "Projects", "Project details", "Tasks", "Services", "Assets", "Support", "Overview"].includes(workspace)
  ) {
    return <DigitalPage {...props} selected={selected} setSelected={setSelected} />
  }

  // 7. AI Team
  if (environment === "AI Team") {
    return <AgentsPage {...props} selected={selected} setSelected={setSelected} />
  }

  // 8. Knowledge
  if (environment === "Knowledge") {
    return <KnowledgePage {...props} query={query} setQuery={setQuery} selected={selected} setSelected={setSelected} />
  }

  // 9. Execution & Settings
  return <SettingsPage {...props} selected={selected} setSelected={setSelected} />
}

function Empty({ text }: { text: string }) {
  return (
    <div className="empty-state">
      <Circle size={17} />
      <p>{text}</p>
    </div>
  )
}

function TaskRow({
  task, data, selected, onSelect, onTask
}: {
  task: Task; data: DemoState; selected: boolean; onSelect: () => void; onTask: Props["onTask"]
}) {
  return (
    <div className={`task-item ${selected ? "is-selected" : ""}`}>
      <button className="task-select" onClick={onSelect}>
        <span className={`task-check ${task.status === "Done" ? "is-done" : ""}`}>
          {task.status === "Done" && <Check size={12} />}
        </span>
        <span>
          <b>{task.title}</b>
          <small>{data.projects.find((p) => p.id === task.projectId)?.name || "Task"} · {task.due} · {AgentName({ data, id: task.agentId })}</small>
        </span>
      </button>
      <span className={`priority-tag ${task.priority.toLowerCase()}`}>{task.priority}</span>
      <select
        aria-label={`Status for ${task.title}`}
        value={task.status}
        onChange={(e) => onTask(task.id, e.target.value as TaskStatus)}
      >
        <option>Open</option>
        <option>In progress</option>
        <option>Blocked</option>
        <option>Done</option>
      </select>
    </div>
  )
}

function TaskDetail({
  task, data, onTask, onEditTask
}: {
  task: Task; data: DemoState; onTask: Props["onTask"]; onEditTask: Props["onEditTask"]
}) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(task.title)

  return (
    <div className="detail-box">
      <span className="eyebrow">TASK DETAILS · {task.id}</span>
      {editing ? (
        <label className="form-field">
          Task title
          <input aria-label="Edit task title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
      ) : (
        <h3>{task.title}</h3>
      )}
      <p>{task.description}</p>
      <div className="detail-meta">
        <span>Project: {data.projects.find((p) => p.id === task.projectId)?.name || "Direct"}</span>
        <span>Assignee: {task.assignee}</span>
        <span>Agent: {AgentName({ data, id: task.agentId })}</span>
        <span>Due: {task.due}</span>
      </div>
      <div className="approval-buttons">
        {editing ? (
          <button
            className="primary-action"
            onClick={() => {
              if (title.trim()) onEditTask(task.id, title.trim())
              setEditing(false)
            }}
          >
            Save task
          </button>
        ) : (
          <button className="secondary-action" onClick={() => setEditing(true)}>
            Edit task
          </button>
        )}
        <button className="secondary-action" onClick={() => onTask(task.id, task.status === "Done" ? "Open" : "Done")}>
          {task.status === "Done" ? "Reopen task" : "Mark complete"}
        </button>
      </div>
    </div>
  )
}

function OperationRow({ operation, data }: { operation: Operation; data: DemoState }) {
  return (
    <div className="operation-row">
      <span className={`operation-mark ${operation.status.toLowerCase()}`} />
      <div>
        <b>{operation.name}</b>
        <small>{AgentName({ data, id: operation.agentId })} · {operation.stage}</small>
      </div>
      <span className="row-status">
        {operation.status}{operation.status === "Running" ? ` · ${operation.progress}%` : ""}
      </span>
    </div>
  )
}

function ApprovalsPage({ data, onApproval }: { data: DemoState; onApproval: Props["onApproval"] }) {
  const [tab, setTab] = useState("Pending")
  const rows = tab === "Pending" ? data.approvals.filter((a) => a.status === "Pending") : data.approvalHistory

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="APPROVAL CENTRE"
        title="Decisions, with context."
        detail="Review the requested action, rationale, risk, and linked records before choosing an outcome."
      />
      <Card>
        <div className="segmented approval-tabs">
          <button aria-pressed={tab === "Pending"} className={tab === "Pending" ? "chosen" : ""} onClick={() => setTab("Pending")}>
            Pending <span>{data.approvals.filter((a) => a.status === "Pending").length}</span>
          </button>
          <button aria-pressed={tab === "History"} className={tab === "History" ? "chosen" : ""} onClick={() => setTab("History")}>
            History <span>{data.approvalHistory.length}</span>
          </button>
        </div>
        {rows.map((a) => (
          <ApprovalCard key={a.id} approval={a} data={data} onApproval={onApproval} />
        ))}
        {rows.length === 0 && (
          <Empty text={tab === "Pending" ? "No pending requests. Safety gate is clear." : "No decision history yet."} />
        )}
      </Card>
    </div>
  )
}

function ApprovalCard({ approval, data, onApproval }: { approval: Approval; data: DemoState; onApproval: Props["onApproval"] }) {
  return (
    <article className="approval-record">
      <div className="record-topline">
        <span className="round-icon amber"><ShieldCheck size={16} /></span>
        <span className="row-status">{approval.status}</span>
        <small>{approval.created}</small>
      </div>
      <h3>{approval.title}</h3>
      <p className="approval-action-line"><b>Requested action:</b> {approval.action}</p>
      <div className="approval-context-grid">
        <div><span>REQUESTING AGENT</span><b>{AgentName({ data, id: approval.agentId })}</b></div>
        <div><span>WHY NOW</span><b>{approval.reason}</b></div>
        <div><span>IMPACT</span><b>{approval.impact}</b></div>
        <div><span>RISK</span><b>{approval.risk}</b></div>
      </div>
      <p>{approval.context}</p>
      {approval.status === "Pending" && (
        <div className="approval-buttons">
          <button className="primary-action" onClick={() => onApproval(approval.id, "Approved")}>
            <Check size={14} /> Approve
          </button>
          <button className="secondary-action" onClick={() => onApproval(approval.id, "Changes requested")}>
            Request changes
          </button>
          <button className="danger-action" onClick={() => onApproval(approval.id, "Rejected")}>
            <X size={14} /> Reject
          </button>
        </div>
      )}
    </article>
  )
}

function OperationsPage({ data, onOperation }: { data: DemoState; onOperation: Props["onOperation"] }) {
  const [tab, setTab] = useState("Live")
  const [queueMetrics, setQueueMetrics] = useState<any>(null)
  const [workerTelemetry, setWorkerTelemetry] = useState<{ worker?: any; schedules?: any[] }>({})
  const [workerBusy, setWorkerBusy] = useState(false)
  const [workerNotice, setWorkerNotice] = useState("")
  const [isRetrying, setIsRetrying] = useState(false)
  const [retryNotice, setRetryNotice] = useState("")

  const loadQueue = () => {
    fetchBackendQueue()
      .then((res) => setQueueMetrics(res.queue))
      .catch((e) => console.warn("Queue telemetry notice:", e))
    fetchBackendWorkers()
      .then((res) => setWorkerTelemetry({ worker: res.worker, schedules: res.schedules }))
      .catch(() => {})
  }

  useEffect(() => {
    loadQueue()
    const timer = setInterval(loadQueue, 5000)
    return () => clearInterval(timer)
  }, [])

  const handleWorkerControl = async (
    action: "start" | "stop" | "restart" | "trigger_job" | "pause_job" | "resume_job",
    jobType?: string
  ) => {
    setWorkerBusy(true)
    setWorkerNotice("")
    try {
      const res = await controlBackendWorker(action, jobType)
      setWorkerTelemetry({ worker: res.worker, schedules: res.schedules })
      setWorkerNotice(
        jobType ? `Executed '${action}' on ${jobType}.` : `Worker command '${action}' completed (running=${Boolean(res.worker?.running)}).`
      )
    } catch (err: any) {
      setWorkerNotice(err?.message || "Worker control action failed")
    } finally {
      setWorkerBusy(false)
    }
  }

  const handleRetryDeadLetter = async () => {
    setIsRetrying(true)
    setRetryNotice("")
    try {
      const res = await apiFetch("/api/system/queue/retry-dead-letter", { method: "POST" })
      setRetryNotice(`Successfully requeued ${res.retried_count ?? 0} dead-letter jobs.`)
      loadQueue()
    } catch (err: any) {
      setRetryNotice(err.message || "Failed to retry jobs")
    } finally {
      setIsRetrying(false)
    }
  }

  const active = data.operations.filter((o) => ["Running", "Queued", "Blocked", "Failed"].includes(o.status))
  const rows = tab === "Live" ? active : data.operations.filter((o) => ["Completed", "Cancelled"].includes(o.status))

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="EXECUTION MONITOR"
        title="Every run, accounted for."
        detail="Track live stages, owner agents, timestamps, blockers, and failures."
      />

      {/* Real Queue Telemetry Header */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: "8px", marginBottom: "12px" }}>
        <div style={{ background: "rgba(255,255,255,0.03)", padding: "12px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.07)" }}>
          <div style={{ fontSize: "11px", color: "#8daab9" }}>QUEUED JOBS</div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "#fff", marginTop: "4px" }}>{queueMetrics?.breakdown?.queued ?? queueMetrics?.queued ?? 0}</div>
        </div>
        <div style={{ background: "rgba(255,255,255,0.03)", padding: "12px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.07)" }}>
          <div style={{ fontSize: "11px", color: "#8daab9" }}>RUNNING / CLAIMED</div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "#54d9c7", marginTop: "4px" }}>
            {(queueMetrics?.breakdown?.running ?? queueMetrics?.running ?? 0) + (queueMetrics?.breakdown?.claimed ?? queueMetrics?.claimed ?? 0)}
          </div>
        </div>
        <div style={{ background: "rgba(255,255,255,0.03)", padding: "12px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.07)" }}>
          <div style={{ fontSize: "11px", color: "#8daab9" }}>COMPLETED</div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "#54d9e8", marginTop: "4px" }}>{queueMetrics?.breakdown?.completed ?? queueMetrics?.completed ?? 0}</div>
        </div>
        <div style={{ background: "rgba(255,255,255,0.03)", padding: "12px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.07)" }}>
          <div style={{ fontSize: "11px", color: "#8daab9" }}>DEAD LETTER</div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: (queueMetrics?.breakdown?.dead_letter ?? queueMetrics?.dead_letter ?? 0) > 0 ? "#f87171" : "#8daab9", marginTop: "4px" }}>{queueMetrics?.breakdown?.dead_letter ?? queueMetrics?.dead_letter ?? 0}</div>
        </div>
      </div>

      {(queueMetrics?.breakdown?.dead_letter ?? queueMetrics?.dead_letter ?? 0) > 0 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)", padding: "10px 14px", borderRadius: "8px", marginBottom: "12px" }}>
          <span style={{ fontSize: "12px", color: "#fca5a5" }}>{queueMetrics?.breakdown?.dead_letter ?? queueMetrics?.dead_letter ?? 0} job(s) in dead-letter queue.</span>
          <button
            onClick={handleRetryDeadLetter}
            disabled={isRetrying}
            style={{ background: "#f87171", border: "none", color: "#fff", padding: "6px 14px", borderRadius: "6px", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
          >
            {isRetrying ? "Retrying..." : "Retry All Dead Letter"}
          </button>
        </div>
      )}
      {retryNotice && <div style={{ fontSize: "12px", color: "#54d9c7", marginBottom: "10px" }}>{retryNotice}</div>}

      {/* Controlled Background Worker & Scheduled Jobs */}
      <Card>
        <div className="card-title">
          <div>
            <span className="eyebrow">BACKGROUND WORKER & CRON AUTOMATIONS</span>
            <h3>
              {workerTelemetry.worker?.running ? "Worker Running" : "Worker Standby"}
              {workerTelemetry.worker?.workerId ? ` · ${workerTelemetry.worker.workerId}` : ""}
            </h3>
          </div>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            <button type="button" className="secondary-action" disabled={workerBusy} onClick={() => handleWorkerControl("start")}>
              Start
            </button>
            <button type="button" className="secondary-action" disabled={workerBusy} onClick={() => handleWorkerControl("restart")}>
              Restart
            </button>
            <button type="button" className="danger-action" disabled={workerBusy} onClick={() => handleWorkerControl("stop")}>
              Stop
            </button>
          </div>
        </div>
        {workerNotice && <div style={{ fontSize: "11px", color: "#54d9c7", marginBottom: "8px" }}>{workerNotice}</div>}
        <div style={{ display: "grid", gap: "6px" }}>
          {(workerTelemetry.schedules || []).map((s: any) => (
            <div key={s.job_type} className="linked-row static-row">
              <span>
                <b>{s.job_type}</b>
                <small>
                  Schedule: {s.cron_expression || (s.interval_seconds ? `Every ${s.interval_seconds}s` : "Cron")} · {s.enabled ? "Enabled" : "Paused"} · Last: {s.last_status || "idle"}
                  {s.last_run_at ? ` (${new Date(s.last_run_at).toLocaleTimeString()})` : ""}
                </small>
              </span>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  className="secondary-action"
                  disabled={workerBusy}
                  onClick={() => handleWorkerControl(s.enabled ? "pause_job" : "resume_job", s.job_type)}
                >
                  {s.enabled ? "Pause" : "Resume"}
                </button>
                <button
                  type="button"
                  className="primary-action"
                  disabled={workerBusy}
                  onClick={() => handleWorkerControl("trigger_job", s.job_type)}
                >
                  Run Now
                </button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <div className="segmented approval-tabs">
          <button className={tab === "Live" ? "chosen" : ""} aria-pressed={tab === "Live"} onClick={() => setTab("Live")}>
            Live & queued <span>{active.length}</span>
          </button>
          <button className={tab === "History" ? "chosen" : ""} aria-pressed={tab === "History"} onClick={() => setTab("History")}>
            Execution history <span>{data.operations.length - active.length}</span>
          </button>
        </div>
        {rows.map((o) => (
          <article className="operation-card" key={o.id}>
            <div className="operation-card-head">
              <span className={`operation-mark ${o.status.toLowerCase()}`} />
              <div>
                <h3>{o.name}</h3>
                <p>{AgentName({ data, id: o.agentId })} · {o.started} · updated {o.updated}</p>
              </div>
              <span className="row-status">{o.status}</span>
            </div>
            <div className="progress-meta">
              <span>{o.stage}</span>
              <b>{o.progress}%</b>
            </div>
            <div className="progress-track"><i style={{ width: `${o.progress}%` }} /></div>
            {o.error && <p className="error-note">{o.error}</p>}
            {["Running", "Queued", "Blocked", "Failed"].includes(o.status) && (
              <div className="operation-controls">
                {["Failed", "Blocked"].includes(o.status) && (
                  <button className="secondary-action" onClick={() => onOperation(o.id, "Queued")}>Retry</button>
                )}
                {["Running", "Queued"].includes(o.status) && (
                  <button className="danger-action" onClick={() => onOperation(o.id, "Cancelled")}>Cancel</button>
                )}
              </div>
            )}
          </article>
        ))}
        {rows.length === 0 && <Empty text="No execution records in this view." />}
      </Card>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// REVENUE WORKSPACE (Lead CRM, Import/Export, ICP Triage, Objections, UPI & UTR)
// ─────────────────────────────────────────────────────────────
function RevenueWorkspace(
  props: Props & {
    query: string
    setQuery: (s: string) => void
    selected: string | null
    setSelected: (s: string | null) => void
    selectedOutreachLeadIds: string[]
    setSelectedOutreachLeadIds: (ids: string[]) => void
  }
) {
  const { data, workspace, selectedOutreachLeadIds, setSelectedOutreachLeadIds, onUpdateInvoice } = props

  // Invoice Payment & UTR State
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null)
  const [utrInput, setUtrInput] = useState("")
  const [utrNotice, setUtrNotice] = useState("")

  const invoicesTotal = data.invoices.reduce((total, invoice) => total + invoice.amount, 0)

  const sharedRevenueProps = {
    workspace,
    data,
    selectedRecord: props.selectedRecord,
    onSelectRecord: props.onSelectRecord,
    onNavigate: props.onNavigate,
    onImportLeads: props.onImportLeads,
    onCreateLead: props.onCreateLead,
    onUpdateLead: props.onUpdateLead,
    onDeleteLead: props.onDeleteLead,
    onBulkUpdateLeads: props.onBulkUpdateLeads,
    onDispatchStateAction: props.onDispatchStateAction,
    selectedOutreachLeadIds,
    setSelectedOutreachLeadIds,
  }

  if (workspace === "Lead details") {
    return <LeadDetailsWorkspace {...sharedRevenueProps} />
  }

  if (workspace === "Lead CRM" || workspace === "Lead discovery") {
    return <LeadCrmWorkspace {...sharedRevenueProps} />
  }

  if (workspace === "Sales pipeline") {
    return <SalesPipelineWorkspace {...sharedRevenueProps} />
  }

  if (workspace === "Outreach studio") {
    return <OutreachStudioWorkspace {...sharedRevenueProps} />
  }

  if (workspace === "Communication centre") {
    return <CommunicationCentreWorkspace {...sharedRevenueProps} />
  }

  if (workspace === "Overview" || workspace === "Revenue intelligence") {
    return <RevenueOverviewWorkspace {...sharedRevenueProps} />
  }

  // Proposals & Invoices (with Live NPCI UPI QR & 12-Digit Bank UTR Advance Gate)
  if (workspace === "Proposals & invoices" || workspace === "Finance") {
    const activeInvoice = data.invoices.find((i) => i.id === selectedInvoiceId) || data.invoices[0] || {
      id: "invoice-sample",
      number: "INV-1001",
      clientId: "client-direct",
      amount: 25000,
      status: "Awaiting review",
      due: "Immediate",
      advanceRequired: 12500,
      advanceReceived: false,
    }

    const upiDetails = generateUpiPaymentDetails({
      amount: Math.round(activeInvoice.amount * 0.5), // 50% advance
      note: `Advance for ${activeInvoice.number}`,
      transactionRef: activeInvoice.number,
    })

    const handleVerifyUtr = async () => {
      const check = validateUpiReference(utrInput)
      if (!check.valid) {
        setUtrNotice(`Error: ${check.error}`)
        return
      }

      if (!/^[0-9a-f-]{36}$/i.test(activeInvoice.id)) {
        setUtrNotice("Error: Select a persisted backend invoice before verifying a bank UTR.")
        return
      }

      if (onUpdateInvoice) {
        try {
          await onUpdateInvoice(activeInvoice.id, {
            advanceReceived: true,
            utrReference: check.normalized,
            utrVerifiedAt: new Date().toISOString(),
            status: "Advance Verified",
          })
          setUtrNotice(`✓ Verified & Recorded: UTR ${check.normalized}. Advance payment unlocked!`)
        } catch (err: any) {
          setUtrNotice(`Error: ${err?.message || "Failed to verify UTR on backend"}`)
        }
      }
    }

    return (
      <div className="purpose-page">
        <Heading
          eyebrow="REVENUE / COMMERCIAL"
          title="Proposals & Invoices"
          detail="NPCI UPI instant payments, bank UTR reference checksum verification, and 50% advance hard gate for agency delivery."
        />

        <div className="content-columns">
          {/* Active Invoices List */}
          <Card>
            <div className="card-title">
              <div>
                <span className="eyebrow">INVOICE REGISTRY</span>
                <h3>Client Billing Records</h3>
              </div>
              <span>Total: {money(invoicesTotal)}</span>
            </div>

            <div style={{ display: "grid", gap: "6px" }}>
              {data.invoices.map((inv) => (
                <button
                  type="button"
                  key={inv.id}
                  className={`linked-row ${activeInvoice.id === inv.id ? "is-selected" : ""}`}
                  onClick={() => {
                    setSelectedInvoiceId(inv.id)
                    setUtrNotice("")
                  }}
                  style={{
                    textAlign: "left",
                    display: "flex",
                    justifyContent: "space-between",
                    borderColor: activeInvoice.id === inv.id ? "#54d9c7" : undefined,
                  }}
                >
                  <div>
                    <b>{inv.number} · {clientNameFor(data, inv.clientId)}</b>
                    <small>Due: {inv.due} · {inv.advanceReceived ? "50% Advance Secured" : "Awaiting Advance"}</small>
                  </div>
                  <span
                    className="row-status"
                    style={{ color: inv.advanceReceived ? "#54d9c7" : "#e0ba7e" }}
                  >
                    {money(inv.amount)} · {inv.status}
                  </span>
                </button>
              ))}
            </div>
          </Card>

          {/* Live NPCI UPI QR & UTR Advance Gate Drawer */}
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="eyebrow">ADVANCE PAYMENT GATE (50%)</span>
              <span
                style={{
                  fontSize: "10px",
                  fontWeight: "bold",
                  padding: "2px 8px",
                  borderRadius: "4px",
                  background: activeInvoice.advanceReceived ? "rgba(84, 217, 199, 0.2)" : "rgba(224, 186, 126, 0.2)",
                  color: activeInvoice.advanceReceived ? "#54d9c7" : "#e0ba7e",
                }}
              >
                {activeInvoice.advanceReceived ? "ADVANCE VERIFIED · UNLOCKED" : "GATE LOCKED (REQUIRES 50% UTR)"}
              </span>
            </div>

            <h3 style={{ margin: "6px 0 2px" }}>{activeInvoice.number} · {money(activeInvoice.amount)}</h3>
            <p style={{ fontSize: "11px", color: "#8daab9", margin: "0 0 12px" }}>
              Payee: {upiDetails.payeeName} · UPI ID: <b>{upiDetails.vpa}</b>
            </p>

            {/* Scannable QR Code */}
            {upiDetails.qrDataUrl ? (
              <div style={{ textAlign: "center", padding: "10px 0" }}>
                <img
                  src={upiDetails.qrDataUrl}
                  alt="Scannable UPI QR"
                  style={{
                    width: "160px",
                    height: "160px",
                    borderRadius: "6px",
                    border: "2px solid #20404e",
                    margin: "0 auto",
                    display: "block",
                  }}
                />
                <div style={{ marginTop: "8px" }}>
                  <a
                    href={upiDetails.upiUri}
                    className="table-link"
                    style={{
                      background: "#123b49",
                      color: "#6ce5ee",
                      padding: "6px 12px",
                      borderRadius: 4,
                      fontSize: "11px",
                      textDecoration: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <ExternalLink size={12} /> Pay 50% ({upiDetails.formattedAmount}) via UPI App
                  </a>
                </div>
              </div>
            ) : (
              <div style={{ padding: "12px", background: "rgba(255,255,255,0.03)", borderRadius: "6px", fontSize: "11px", color: "#e0ba7e" }}>
                UPI VPA not set. Configure your UPI ID in <b>Execution & Settings → Integrations</b> to generate live QR codes.
              </div>
            )}

            {/* Bank UTR Checksum Input */}
            <div style={{ marginTop: "14px", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "12px" }}>
              <span style={{ fontSize: "10px", color: "#839ba7", textTransform: "uppercase" }}>
                Indian Bank UTR Verification
              </span>
              <div style={{ display: "flex", gap: "8px", marginTop: "6px" }}>
                <input
                  type="text"
                  placeholder="Enter 12-digit Bank UTR (e.g. 428901234567)"
                  value={utrInput}
                  onChange={(e) => setUtrInput(e.target.value)}
                  style={{
                    flex: 1,
                    background: "#08151e",
                    border: "1px solid #1f3d4d",
                    color: "#ffffff",
                    borderRadius: "6px",
                    padding: "6px 10px",
                    fontSize: "11px",
                  }}
                />
                <button
                  type="button"
                  className="primary-action"
                  onClick={handleVerifyUtr}
                  style={{ fontSize: "11px", padding: "6px 12px" }}
                >
                  Verify UTR
                </button>
              </div>

              {utrNotice && (
                <div
                  style={{
                    fontSize: "11px",
                    marginTop: "6px",
                    color: utrNotice.startsWith("✓") ? "#54d9c7" : "#ff7b7b",
                  }}
                >
                  {utrNotice}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    )
  }

  // Fallback for any other Revenue workspace
  return <RevenueOverviewWorkspace {...sharedRevenueProps} />
}

function clientNameFor(data: DemoState, id: string) {
  return data.clients.find((c) => c.id === id)?.name || "Direct Client"
}

// ─────────────────────────────────────────────────────────────
// DIGITAL PAGE (Clients & Projects with 48h Countdown SLA & WIP Limit)
// ─────────────────────────────────────────────────────────────
function DigitalPage(
  props: Props & {
    selected: string | null
    setSelected: (s: string | null) => void
  }
) {
  const { data, workspace, selected, setSelected, onNavigate } = props
  const client = data.clients.find((c) => c.id === selected) || data.clients[0] || {
    id: "client-default",
    name: "Client Portfolio",
    industry: "General",
    health: "On track",
  }
  const project = data.projects.find((p) => p.id === selected) || data.projects[0] || {
    id: "project-default",
    name: "Client Project",
    clientId: "client-default",
    status: "In progress",
    due: "In 48 hours",
    milestone: "Delivery Milestone",
    taskIds: [],
  }

  if (workspace === "Overview") {
    return (
      <div className="purpose-page">
        <Heading
          eyebrow="DIGITAL WORLD / DELIVERY PULSE"
          title="Clients & Projects"
          detail="Active client deliverables, milestone tracking, and 48-hour SLA delivery gates."
        />
        <div className="metric-row">
          <Card><span>Active clients</span><strong>{data.clients.length}</strong><small>With shared relationship records</small></Card>
          <Card><span>Open projects</span><strong>{data.projects.filter((p) => p.status !== "Complete").length}</strong><small>Across {data.clients.length} clients</small></Card>
          <Card><span>At-risk projects</span><strong>{data.projects.filter((p) => p.status === "At risk").length}</strong><small>Milestone follow-up needed</small></Card>
          <Card><span>Open delivery tasks</span><strong>{data.tasks.filter((t) => t.status !== "Done").length}</strong><small>Shared with My priorities</small></Card>
        </div>
        <div className="content-columns">
          <Card>
            <div className="card-title">
              <h3>Client health</h3>
              <button className="text-action" onClick={() => onNavigate("Digital World", "Clients")}>All clients <ArrowRight size={14}/></button>
            </div>
            {data.clients.map((c) => (
              <button className="linked-row" key={c.id} onClick={() => { setSelected(c.id); onNavigate("Digital World", "Client details") }}>
                <span><b>{c.name}</b><small>{c.industry}</small></span>
                <span className="row-status">{c.health}</span>
              </button>
            ))}
          </Card>
          <Card>
            <div className="card-title">
              <h3>Upcoming milestones (48h SLA)</h3>
              <button className="text-action" onClick={() => onNavigate("Digital World", "Projects")}>Project board <ArrowRight size={14}/></button>
            </div>
            {data.projects.map((p) => (
              <button className="linked-row" key={p.id} onClick={() => { setSelected(p.id); onNavigate("Digital World", "Project details") }}>
                <span><b>{p.milestone}</b><small>{clientNameFor(data, p.clientId)} · {p.name}</small></span>
                <span className="row-status">{p.status}</span>
              </button>
            ))}
          </Card>
        </div>
      </div>
    )
  }

  if (workspace === "Client details") {
    const clientProjects = data.projects.filter((p) => p.clientId === client.id)
    return (
      <div className="purpose-page">
        <Heading
          eyebrow="DIGITAL WORLD / CLIENT DETAILS"
          title={client.name}
          detail={`${client.industry} · Health: ${client.health}`}
          action={
            <button className="secondary-action" onClick={() => onNavigate("Digital World", "Clients")}>
              All clients
            </button>
          }
        />
        <Card>
          <div className="detail-box">
            <span className="eyebrow">CLIENT RECORD · {client.id}</span>
            <h3>{client.name}</h3>
            <div className="detail-meta">
              <span>Industry: {client.industry}</span>
              <span>Health: {client.health}</span>
              {client.phone && <span>Phone: {client.phone}</span>}
              {client.email && <span>Email: {client.email}</span>}
            </div>
          </div>
          <div style={{ marginTop: "12px", display: "grid", gap: "6px" }}>
            <span className="eyebrow">LINKED PROJECTS ({clientProjects.length})</span>
            {clientProjects.map((p) => (
              <button className="linked-row" key={p.id} onClick={() => { setSelected(p.id); onNavigate("Digital World", "Project details") }}>
                <span className="round-icon cyan">◈</span>
                <span><b>{p.name}</b><small>{p.milestone} · due {p.due}</small></span>
                <span className="row-status">{p.status}</span>
                <ArrowRight size={14} />
              </button>
            ))}
            {clientProjects.length === 0 && <Empty text="No delivery projects linked to this client yet." />}
          </div>
        </Card>
      </div>
    )
  }

  if (workspace === "Project details") {
    const projectTasks = data.tasks.filter((t) => t.projectId === project.id)
    return (
      <div className="purpose-page">
        <Heading
          eyebrow="DIGITAL WORLD / PROJECT DETAILS"
          title={project.name}
          detail={`${clientNameFor(data, project.clientId)} · Status: ${project.status}`}
          action={
            <button className="secondary-action" onClick={() => onNavigate("Digital World", "Projects")}>
              All projects
            </button>
          }
        />
        <Card>
          <div className="detail-box">
            <span className="eyebrow">PROJECT RECORD · {project.id}</span>
            <h3>{project.name}</h3>
            <div className="detail-meta">
              <span>Client: {clientNameFor(data, project.clientId)}</span>
              <span>Milestone: {project.milestone}</span>
              <span>Due: {project.due}</span>
              <span>Status: {project.status}</span>
            </div>
          </div>
          <div style={{ marginTop: "12px", display: "grid", gap: "6px" }}>
            <span className="eyebrow">PROJECT TASKS ({projectTasks.length})</span>
            {projectTasks.map((t) => (
              <div className="linked-row static-row" key={t.id}>
                <span><b>{t.title}</b><small>{t.assignee} · due {t.due}</small></span>
                <span className="row-status">{t.status}</span>
              </div>
            ))}
            {projectTasks.length === 0 && <Empty text="No tasks linked to this project yet." />}
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow={`DIGITAL WORLD / ${workspace.toUpperCase()}`}
        title={workspace === "Clients" ? "Client Portfolio" : workspace === "Projects" ? "Delivery Projects" : workspace}
        detail="Client delivery records stay connected to their originating leads, milestones, and assigned work."
      />
      <Card>
        {workspace === "Clients" ? (
          data.clients.map((c) => (
            <button className="linked-row" key={c.id} onClick={() => { setSelected(c.id); onNavigate("Digital World", "Client details") }}>
              <span className="round-icon cyan">{c.name[0]}</span>
              <span><b>{c.name}</b><small>{c.industry}</small></span>
              <span className="row-status">{c.health}</span>
              <ArrowRight size={14} />
            </button>
          ))
        ) : (
          data.projects.map((p) => (
            <button className="linked-row" key={p.id} onClick={() => { setSelected(p.id); onNavigate("Digital World", "Project details") }}>
              <span className="round-icon cyan">◈</span>
              <span><b>{p.name}</b><small>{clientNameFor(data, p.clientId)} · due {p.due}</small></span>
              <span className="row-status">{p.status}</span>
              <ArrowRight size={14} />
            </button>
          ))
        )}
      </Card>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// INTEGRATIONS WORKSPACE (UPI Settings, Voice Engine, LLM Keys)
// ─────────────────────────────────────────────────────────────
function IntegrationsWorkspace({ onNavigate }: { onNavigate: (env: Environment, ws: string) => void }) {
  const [supabaseUrl, setSupabaseUrl] = useState("")
  const [supabaseServiceRoleKey, setSupabaseServiceRoleKey] = useState("")
  const [groqKey, setGroqKey] = useState("")
  const [geminiKey, setGeminiKey] = useState("")

  // Model Selection State (Primary/Quality, Fast, Fallback)
  const [modelsCatalogue, setModelsCatalogue] = useState<any[]>([])
  const [primaryProvider, setPrimaryProvider] = useState("groq")
  const [fallbackProvider, setFallbackProvider] = useState("gemini")
  const [groqPrimaryModel, setGroqPrimaryModel] = useState("openai/gpt-oss-120b")
  const [groqFastModel, setGroqFastModel] = useState("openai/gpt-oss-20b")
  const [groqFallbackModel, setGroqFallbackModel] = useState("openai/gpt-oss-20b")
  const [geminiPrimaryModel, setGeminiPrimaryModel] = useState("gemini-2.5-flash")
  const [geminiFastModel, setGeminiFastModel] = useState("gemini-2.5-flash")
  const [geminiFallbackModel, setGeminiFallbackModel] = useState("gemini-1.5-pro")
  const [savingModels, setSavingModels] = useState(false)
  const [saveModelsNotice, setSaveModelsNotice] = useState("")
  const [modelsLoading, setModelsLoading] = useState(false)

  // Voice Settings State
  const [voiceConfig, setVoiceConfig] = useState<VoiceSettings>(() => getStoredVoiceSettings())
  const [testingVoice, setTestingVoice] = useState(false)
  const [voiceTestResult, setVoiceTestResult] = useState("")

  // UPI Settings State
  const [upiConfig, setUpiConfig] = useState<UpiConfig>(() => getStoredUpiConfig())
  const [upiSavedNotice, setUpiSavedNotice] = useState("")

  const [testResults, setTestResults] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<any>(null)
  const [statusLoading, setStatusLoading] = useState(false)
  const [statusError, setStatusError] = useState("")

  const loadStatus = async (live = false) => {
    setStatusLoading(true)
    setStatusError("")
    try {
      const data = await fetchIntegrationsStatus(live)
      setStatus(data)
      if (data?.supabase?.url && !data.supabase.url.includes("placeholder") && !data.supabase.url.includes("your-project")) {
        setSupabaseUrl((prev) => prev || data.supabase.url)
      }
    } catch (err: any) {
      setStatusError(err?.message || "Unable to fetch integration health from backend")
    } finally {
      setStatusLoading(false)
    }
  }

  const loadModels = async (live = true) => {
    setModelsLoading(true)
    try {
      const mData = await fetchModelsCatalogue(live)
      if (Array.isArray(mData?.models)) setModelsCatalogue(mData.models)
      if (mData?.primaryProvider) setPrimaryProvider(mData.primaryProvider)
      if (mData?.fallbackProvider) setFallbackProvider(mData.fallbackProvider)
      if (mData?.activeModels?.groq) setGroqPrimaryModel(mData.activeModels.groq)
      if (mData?.fastModels?.groq) setGroqFastModel(mData.fastModels.groq)
      if (mData?.fallbackModels?.groq) setGroqFallbackModel(mData.fallbackModels.groq)
      if (mData?.activeModels?.gemini) setGeminiPrimaryModel(mData.activeModels.gemini)
      if (mData?.fastModels?.gemini) setGeminiFastModel(mData.fastModels.gemini)
      if (mData?.fallbackModels?.gemini) setGeminiFallbackModel(mData.fallbackModels.gemini)
    } catch {
      // Keep defaults if offline
    } finally {
      setModelsLoading(false)
    }
  }

  useEffect(() => {
    void loadStatus(false)
    void loadModels(true)
    const timer = setInterval(() => {
      void loadStatus(false)
    }, 60000)
    return () => clearInterval(timer)
  }, [])

  const handleSaveUpi = (e: React.FormEvent) => {
    e.preventDefault()
    saveStoredUpiConfig(upiConfig)
    setUpiSavedNotice("✓ UPI Settings Saved & Persisted!")
    setTimeout(() => setUpiSavedNotice(""), 3500)
  }

  const handleSaveVoice = () => {
    saveVoiceSettings(voiceConfig)
    setVoiceTestResult("✓ Voice settings saved.")
    setTimeout(() => setVoiceTestResult(""), 3000)
  }

  const handleTestVoice = async () => {
    setTestingVoice(true)
    setVoiceTestResult("Speaking audio test…")
    try {
      const ok = await speakResponse("Namaste Shlok! THALOS voice engine is active and ready for daily operations.", voiceConfig)
      setVoiceTestResult(ok ? "✓ Speech synthesis verified." : "Voice output completed.")
    } catch (e: any) {
      setVoiceTestResult(`Speech error: ${e.message}`)
    } finally {
      setTestingVoice(false)
    }
  }

  const [savingKeys, setSavingKeys] = useState(false)
  const [saveKeysNotice, setSaveKeysNotice] = useState("")

  const testConnection = async (provider: string) => {
    setTestResults((prev) => ({ ...prev, [provider]: "Testing live connection…" }))
    try {
      const data = await testBackendIntegration(provider)
      const ok = data.result?.success ?? data.success
      const latency = data.result?.latencyMs ?? data.latencyMs
      const detail = data.result?.detail ?? data.detail ?? data.message
      const errorMsg = data.result?.error ?? data.error ?? data.message
      const category = data.result?.errorCategory ?? data.errorCategory
      if (ok) {
        setTestResults((prev) => ({
          ...prev,
          [provider]: `✓ Connected (${detail || "OK"}${typeof latency === "number" ? ` · ${latency}ms` : ""})`,
        }))
      } else {
        setTestResults((prev) => ({
          ...prev,
          [provider]: `Disconnected${category ? ` [${category}]` : ""}: ${errorMsg || "Check credentials"}`,
        }))
      }
      await loadStatus(false)
    } catch (err: any) {
      setTestResults((prev) => ({ ...prev, [provider]: `Offline: ${err.message}` }))
    }
  }

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return "Never"
    try {
      return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    } catch {
      return iso
    }
  }

  const renderProviderTelemetry = (providerKey: string, fallbackName: string) => {
    const p = providerKey === "supabase" ? status?.providers?.supabase ?? status?.supabase : status?.providers?.[providerKey]
    if (!p) {
      return (
        <div style={{ fontSize: "10px", color: "#8daab9", marginTop: "6px" }}>
          Status: {statusLoading ? "Checking server..." : "Awaiting server check"}
        </div>
      )
    }
    const configured = Boolean(p.configured)
    const connected = Boolean(p.connected)
    const badgeColor = connected ? "#54d9c7" : configured ? "#f87171" : "#e0ba7e"
    const badgeLabel = connected ? "Connected" : configured ? "Disconnected" : "Not configured"

    return (
      <div style={{ marginTop: "8px", padding: "8px", borderRadius: "6px", background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", fontSize: "10px", display: "grid", gap: "3px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ color: "#d7e5ea", fontWeight: 600 }}>{p.displayName || fallbackName}</span>
          <span style={{ color: badgeColor, fontWeight: 600 }}>
            {configured ? "Configured" : "Not configured"} · {badgeLabel}
          </span>
        </div>
        {p.hint && <div style={{ color: "#8daab9" }}>Key hint: <code>{p.hint}</code></div>}
        <div style={{ color: "#8daab9", display: "flex", flexWrap: "wrap", gap: "8px" }}>
          <span>Last checked: {formatTimestamp(p.lastCheckedAt)}</span>
          <span>Last success: {formatTimestamp(p.lastSuccessAt)}</span>
          {typeof p.latencyMs === "number" && <span>Latency: {p.latencyMs}ms</span>}
        </div>
        {(p.errorSummary || p.error) && !connected && (
          <div style={{ color: "#fda4af" }}>
            {p.errorCategory ? `[${p.errorCategory}] ` : ""}{p.errorSummary || p.error}
          </div>
        )}
      </div>
    )
  }

  const supaStatus = status?.supabase
  const groqStatus = status?.providers?.groq
  const geminiStatus = status?.providers?.gemini

  const getProviderModels = (providerId: string, currentValues: string[]) => {
    const providerList = modelsCatalogue.filter((m) => m.provider === providerId && m.accessible !== false)
    const ids = new Set(providerList.map((m) => m.id))
    const extras = currentValues
      .filter((v) => v && !ids.has(v))
      .map((v) => ({ id: v, name: v, provider: providerId }))
    return [...providerList, ...extras]
  }

  const groqOptions = getProviderModels("groq", [groqPrimaryModel, groqFastModel, groqFallbackModel])
  const geminiOptions = getProviderModels("gemini", [geminiPrimaryModel, geminiFastModel, geminiFallbackModel])

  const handleSaveModels = async () => {
    setSavingModels(true)
    setSaveModelsNotice("")
    try {
      await saveBackendSettings({
        primaryProvider,
        fallbackProvider,
        groqPrimaryModel,
        groqFastModel,
        groqFallbackModel,
        geminiPrimaryModel,
        geminiFastModel,
        geminiFallbackModel,
      })
      setSaveModelsNotice("✓ Provider & model routing saved.")
      await Promise.all([loadStatus(false), loadModels(false)])
    } catch (e: any) {
      setSaveModelsNotice(`Model error: ${e.message}`)
    } finally {
      setSavingModels(false)
    }
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="EXECUTION & SETTINGS / INTEGRATIONS"
        title="Keys, Payments & Voice Configuration"
        detail="Configure your Supabase backend project, encrypted AI provider keys (Groq, Gemini), NPCI UPI VPA, and voice engine."
        action={
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button type="button" className="secondary-action" onClick={() => void loadStatus(false)} disabled={statusLoading}>
              <RefreshCw size={14} className={statusLoading ? "animate-spin" : ""} /> Refresh Status
            </button>
            <button type="button" className="primary-action" onClick={() => void loadStatus(true)} disabled={statusLoading}>
              <Zap size={14} /> Recheck Live
            </button>
          </div>
        }
      />

      {statusError && (
        <div style={{ padding: "8px 12px", borderRadius: "8px", background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.3)", color: "#fda4af", fontSize: "11px", marginBottom: "10px" }}>
          Integration status check error: {statusError}
        </div>
      )}

      <div style={{ display: "grid", gap: "14px" }}>
        {/* UPI Payment Gateway Configuration Card */}
        <Card>
          <div className="card-title">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span className="round-icon cyan"><QrCode size={15} /></span>
              <div>
                <span className="eyebrow">PAYMENT GATEWAY / INDIA</span>
                <h3>NPCI UPI Payment Configuration</h3>
              </div>
            </div>
            <span style={{ fontSize: "10px", color: upiConfig.vpa ? "#54d9c7" : "#e0ba7e" }}>
              {upiConfig.vpa ? "Active" : "Awaiting VPA"}
            </span>
          </div>

          <p style={{ fontSize: "11px", color: "#8daab9", margin: "6px 0 12px" }}>
            Used to dynamically generate scannable UPI QR codes and official <code>upi://pay</code> links on invoices and commercial proposals.
          </p>

          <form onSubmit={handleSaveUpi} style={{ display: "grid", gap: "10px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>UPI ID / VPA *</span>
                <input
                  required
                  placeholder="e.g. shlokpandya@oksbi or business@upi"
                  value={upiConfig.vpa}
                  onChange={(e) => setUpiConfig({ ...upiConfig, vpa: e.target.value })}
                />
              </label>

              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>Payee Display Name</span>
                <input
                  placeholder="Yugantar Growth"
                  value={upiConfig.payeeName}
                  onChange={(e) => setUpiConfig({ ...upiConfig, payeeName: e.target.value })}
                />
              </label>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <button type="submit" className="primary-action" style={{ fontSize: "11px", padding: "6px 14px" }}>
                <Check size={13} style={{ marginRight: 4 }} /> Save UPI Settings
              </button>
              {upiSavedNotice && (
                <span style={{ fontSize: "11px", color: "#54d9c7" }}>{upiSavedNotice}</span>
              )}
            </div>
          </form>
        </Card>

        {/* Voice Conversation & Speech Synthesis Card */}
        <Card>
          <div className="card-title">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span className="round-icon violet"><Volume2 size={15} /></span>
              <div>
                <span className="eyebrow">VOICE & CONVERSATION</span>
                <h3>Speech Engine & Audio Settings</h3>
              </div>
            </div>
            <span style={{ fontSize: "10px", color: voiceConfig.enabled ? "#54d9c7" : "#e0ba7e" }}>
              {voiceConfig.enabled ? "Active" : "Disabled"}
            </span>
          </div>

          <p style={{ fontSize: "11px", color: "#8daab9", margin: "6px 0 12px" }}>
            Enable hands-free conversations with THALOS. Works out of the box with Web Speech API (zero setup, no API key needed), or integrate ElevenLabs neural voices.
          </p>

          <div style={{ display: "grid", gap: "10px" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "11px", color: "#d7e5ea" }}>
              <input
                type="checkbox"
                checked={voiceConfig.enabled}
                onChange={(e) => setVoiceConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
              />
              <span>Enable Voice Conversation & Audio Features</span>
            </label>

            {voiceConfig.enabled && (
              <>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "11px", color: "#d7e5ea" }}>
                  <input
                    type="checkbox"
                    checked={voiceConfig.autoSpeak}
                    onChange={(e) => setVoiceConfig((prev) => ({ ...prev, autoSpeak: e.target.checked }))}
                  />
                  <span>Automatically speak THALOS responses aloud in Companion chat</span>
                </label>

                <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "4px" }}>
                  <button type="button" className="primary-action" onClick={handleSaveVoice} style={{ fontSize: "11px", padding: "6px 12px" }}>
                    <Check size={13} style={{ marginRight: 4 }} /> Save Voice Settings
                  </button>
                  <button type="button" className="secondary-action" onClick={handleTestVoice} disabled={testingVoice} style={{ fontSize: "11px", padding: "6px 12px" }}>
                    <Volume2 size={13} className={testingVoice ? "animate-pulse" : ""} style={{ marginRight: 4 }} /> {testingVoice ? "Speaking..." : "Test Audio"}
                  </button>
                  {voiceTestResult && <span style={{ fontSize: "11px", color: "#54d9c7" }}>{voiceTestResult}</span>}
                </div>
              </>
            )}
          </div>
        </Card>

        {/* Supabase Backend Database & Storage Card */}
        <Card>
          <div className="card-title">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span className="round-icon cyan"><Database size={15} /></span>
              <div>
                <span className="eyebrow">PERSISTENT DATABASE & STORAGE</span>
                <h3>Supabase Project ({supaStatus?.expectedProjectRef || "bsrwfaltzhrqyjatojgc"})</h3>
              </div>
            </div>
            <span style={{ fontSize: "10px", color: supaStatus?.connected ? "#54d9c7" : supaStatus?.configured ? "#f87171" : "#e0ba7e" }}>
              {supaStatus?.connected ? "Connected" : supaStatus?.configured ? "Disconnected" : "Not configured"}
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "10px", marginTop: "8px" }}>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>Supabase URL (Project bsrwfaltzhrqyjatojgc)</span>
              <input
                type="url"
                placeholder="https://bsrwfaltzhrqyjatojgc.supabase.co"
                value={supabaseUrl}
                onChange={(e) => setSupabaseUrl(e.target.value)}
              />
            </label>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>
                Supabase Service Role Key (server-only{supaStatus?.serviceRoleHint ? ` · stored: ${supaStatus.serviceRoleHint}` : ""})
              </span>
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Enter Service Role Key (never exposed to browser)"
                value={supabaseServiceRoleKey}
                onChange={(e) => setSupabaseServiceRoleKey(e.target.value)}
              />
            </label>
          </div>

          {renderProviderTelemetry("supabase", "Supabase Database & Storage")}

          <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "8px", flexWrap: "wrap" }}>
            <button type="button" className="secondary-action" onClick={() => void testConnection("supabase")}>
              <Zap size={13} /> Test Supabase
            </button>
            {testResults.supabase && <span style={{ fontSize: "10px" }}>{testResults.supabase}</span>}
          </div>
        </Card>

        {/* AI Providers Section */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "12px" }}>
          <Card>
            <div className="card-title">
              <div>
                <span className="eyebrow">FAST INFERENCE</span>
                <h3>Groq Cloud</h3>
              </div>
              <span style={{ fontSize: "10px", color: groqStatus?.connected ? "#54d9c7" : groqStatus?.configured ? "#f87171" : "#e0ba7e" }}>
                {groqStatus?.connected ? "Connected" : groqStatus?.configured ? "Configured" : "Not configured"}
              </span>
            </div>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>
                Groq API Key (gsk_...{groqStatus?.hint ? ` · stored: ${groqStatus.hint}` : ""})
              </span>
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Enter Groq Key"
                value={groqKey}
                onChange={(e) => setGroqKey(e.target.value)}
              />
            </label>
            {renderProviderTelemetry("groq", "Groq Cloud")}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "8px", marginTop: "8px" }}>
              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>Primary / Quality Model</span>
                <select value={groqPrimaryModel} onChange={(e) => setGroqPrimaryModel(e.target.value)}>
                  {groqOptions.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.id}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>Fast Model (Brief / Intent)</span>
                <select value={groqFastModel} onChange={(e) => setGroqFastModel(e.target.value)}>
                  {groqOptions.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.id}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>Fallback Model</span>
                <select value={groqFallbackModel} onChange={(e) => setGroqFallbackModel(e.target.value)}>
                  {groqOptions.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.id}</option>
                  ))}
                </select>
              </label>
            </div>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "8px", flexWrap: "wrap" }}>
              <button type="button" className="secondary-action" onClick={() => void testConnection("groq")}>
                <Zap size={13} /> Test Groq
              </button>
              {testResults.groq && <span style={{ fontSize: "10px" }}>{testResults.groq}</span>}
            </div>
          </Card>

          <Card>
            <div className="card-title">
              <div>
                <span className="eyebrow">QUALITY & REASONING</span>
                <h3>Google Gemini</h3>
              </div>
              <span style={{ fontSize: "10px", color: geminiStatus?.connected ? "#54d9c7" : geminiStatus?.configured ? "#f87171" : "#e0ba7e" }}>
                {geminiStatus?.connected ? "Connected" : geminiStatus?.configured ? "Configured" : "Not configured"}
              </span>
            </div>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>
                Gemini API Key (AIza...{geminiStatus?.hint ? ` · stored: ${geminiStatus.hint}` : ""})
              </span>
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Enter Gemini Key"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
              />
            </label>
            {renderProviderTelemetry("gemini", "Google Gemini")}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "8px", marginTop: "8px" }}>
              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>Primary / Quality Model</span>
                <select value={geminiPrimaryModel} onChange={(e) => setGeminiPrimaryModel(e.target.value)}>
                  {geminiOptions.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.id}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>Fast Model</span>
                <select value={geminiFastModel} onChange={(e) => setGeminiFastModel(e.target.value)}>
                  {geminiOptions.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.id}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span style={{ fontSize: "10px", color: "#8daab9" }}>Fallback Model</span>
                <select value={geminiFallbackModel} onChange={(e) => setGeminiFallbackModel(e.target.value)}>
                  {geminiOptions.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.id}</option>
                  ))}
                </select>
              </label>
            </div>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "8px", flexWrap: "wrap" }}>
              <button type="button" className="secondary-action" onClick={() => void testConnection("gemini")}>
                <Zap size={13} /> Test Gemini
              </button>
              {testResults.gemini && <span style={{ fontSize: "10px" }}>{testResults.gemini}</span>}
            </div>
          </Card>
        </div>

        {/* Provider Routing & Model Persistence Bar */}
        <Card>
          <div className="card-title">
            <div>
              <span className="eyebrow">INTELLIGENCE ROUTING</span>
              <h3>Provider Priority & Model Selection</h3>
            </div>
            <button type="button" className="secondary-action" onClick={() => void loadModels(true)} disabled={modelsLoading}>
              <RefreshCw size={13} className={modelsLoading ? "animate-spin" : ""} /> {modelsLoading ? "Discovering..." : "Refresh Available Models"}
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px", marginTop: "8px" }}>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>Primary Provider</span>
              <select value={primaryProvider} onChange={(e) => setPrimaryProvider(e.target.value)}>
                <option value="groq">Groq Cloud</option>
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
              </select>
            </label>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>Fallback Provider</span>
              <select value={fallbackProvider} onChange={(e) => setFallbackProvider(e.target.value)}>
                <option value="gemini">Google Gemini</option>
                <option value="groq">Groq Cloud</option>
                <option value="openai">OpenAI</option>
              </select>
            </label>
          </div>
          <div style={{ display: "flex", gap: "10px", alignItems: "center", marginTop: "10px", flexWrap: "wrap" }}>
            <button type="button" className="primary-action" onClick={handleSaveModels} disabled={savingModels}>
              <Check size={14} style={{ marginRight: 6 }} /> {savingModels ? "Saving Models..." : "Save Model Configuration"}
            </button>
            {saveModelsNotice && (
              <span style={{ fontSize: "11px", color: saveModelsNotice.includes("error") ? "#f87171" : "#54d9c7" }}>
                {saveModelsNotice}
              </span>
            )}
          </div>
        </Card>

        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="primary-action"
            onClick={async () => {
              setSavingKeys(true)
              setSaveKeysNotice("")
              try {
                const payload: Record<string, string> = {}
                if (supabaseUrl.trim()) payload.supabaseUrl = supabaseUrl.trim()
                if (supabaseServiceRoleKey.trim()) payload.supabaseServiceRoleKey = supabaseServiceRoleKey.trim()
                if (groqKey.trim()) payload.groqApiKey = groqKey.trim()
                if (geminiKey.trim()) payload.geminiApiKey = geminiKey.trim()

                if (Object.keys(payload).length === 0) {
                  setSaveKeysNotice("Enter at least one URL or API key to save.")
                  return
                }

                await saveBackendSettings(payload)
                setSupabaseServiceRoleKey("")
                setGroqKey("")
                setGeminiKey("")
                setSaveKeysNotice("✓ Encrypted & saved on server. Running live check…")
                await loadStatus(true)
                setSaveKeysNotice("✓ Encrypted & verified against server.")
              } catch (e: any) {
                setSaveKeysNotice(`Save error: ${e.message}`)
              } finally {
                setSavingKeys(false)
              }
            }}
            disabled={savingKeys}
          >
            <Check size={14} style={{ marginRight: 6 }} /> {savingKeys ? "Encrypting & Saving..." : "Save API Keys to Encrypted Vault"}
          </button>
          {saveKeysNotice && (
            <span style={{ fontSize: "11px", color: saveKeysNotice.includes("error") || saveKeysNotice.includes("Enter") ? "#f87171" : "#54d9c7" }}>
              {saveKeysNotice}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

function SystemHealthWorkspace() {
  const [health, setHealth] = useState<any>(null)
  const [loading, setLoading] = useState(false)

  const checkHealth = () => {
    setLoading(true)
    fetch(buildApiUrl("/health/ready"))
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => setHealth({ status: "not_ready", checks: { database: "unreachable", vault: "unreachable" } }))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    checkHealth()
  }, [])

  const vaultStatus = health?.checks?.vault || "unknown"
  const dbStatus = health?.checks?.database || "unknown"
  const vaultOk = vaultStatus === "ok"

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="EXECUTION & SETTINGS / SYSTEM HEALTH"
        title="Live Runtime Telemetry"
        detail="Multi-tier monitoring for database connection, AES-256 vault, and background workers."
        action={
          <button className="secondary-action" onClick={checkHealth} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        }
      />
      <div className="metric-row">
        <Card>
          <span>System Status</span>
          <strong style={{ color: health?.status === "ready" ? "#54d9c7" : "#fb7185" }}>
            {health?.status === "ready" ? "READY" : health ? "DEGRADED" : "CHECKING"}
          </strong>
          <small>Database: {dbStatus}</small>
        </Card>
        <Card>
          <span>Vault Encryption</span>
          <strong style={{ color: vaultOk ? "#54d9e8" : "#fb7185" }}>
            {vaultOk ? "ACTIVE" : vaultStatus.toUpperCase()}
          </strong>
          <small>AES-256-GCM Envelope</small>
        </Card>
      </div>
    </div>
  )
}

function AgentsPage(props: Props & { selected: string | null; setSelected: (s: string | null) => void }) {
  const { data, workspace, selected, setSelected, onNavigate } = props
  const [liveAgents, setLiveAgents] = useState<any[]>([])
  const [liveTools, setLiveTools] = useState<any[]>([])
  const [modelsData, setModelsData] = useState<any>(null)
  const [preferredModel, setPreferredModel] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return window.localStorage?.getItem("thalos_preferred_model") || "auto"
    }
    return "auto"
  })
  const [taskInput, setTaskInput] = useState("")
  const [delegating, setDelegating] = useState(false)
  const [delegationNotice, setDelegationNotice] = useState("")

  useEffect(() => {
    fetchBackendAgents()
      .then((res) => setLiveAgents(res.agents || []))
      .catch((e) => console.warn("Agents catalogue notice:", e))
    fetchBackendTools()
      .then((res) => setLiveTools(res.tools || []))
      .catch((e) => console.warn("Tools catalogue notice:", e))
    fetchModelsCatalogue()
      .then((res) => {
        setModelsData(res)
        const primaryProv = res?.primaryProvider || "groq"
        const serverPrimaryModel = res?.activeModels?.[primaryProv]
        if (serverPrimaryModel && (preferredModel === "auto" || !window.localStorage?.getItem("thalos_preferred_model"))) {
          setPreferredModel(serverPrimaryModel)
        }
      })
      .catch((e) => console.warn("Models catalogue notice:", e))
  }, [])

  // Preserve canonical specialist identities from UI + enrich with backend live config
  const roster = useMemo(() => {
    const backendById = new Map(liveAgents.map((a) => [String(a.agent_id).toLowerCase(), a]))
    return data.agents.map((uiAgent) => {
      const normalized = uiAgent.id.replace(/^agent-/, "").toLowerCase()
      const aliasMap: Record<string, string> = { chief: "thalos", forge: "closer", ledger: "analyst", keeper: "researcher", watchdog: "operator" }
      const canonicalId = aliasMap[normalized] || normalized
      const live = backendById.get(canonicalId) || backendById.get(normalized)
      return {
        ...uiAgent,
        canonicalId: live?.agent_id || canonicalId,
        mission: live?.mission || uiAgent.role,
        status: live?.status || uiAgent.status,
        allowedTools: Array.isArray(live?.allowed_tools) ? live.allowed_tools : [],
        modelCapability: live?.model_capability || "fast",
        approvalPolicy: live?.approval_policy || "notify",
      }
    })
  }, [data.agents, liveAgents])

  const agent = roster.find((a) => a.id === selected) || roster[0]
  const agentTools = useMemo(() => {
    if (agent.allowedTools.length === 0) return liveTools
    const allowed = new Set(agent.allowedTools)
    return liveTools.filter((t) => allowed.has(t.tool_id))
  }, [liveTools, agent])

  const handleModelOverride = async (nextModelId: string) => {
    setPreferredModel(nextModelId)
    const selectedMeta = (modelsData?.models || []).find((m: any) => m.id === nextModelId)
    if (typeof window !== "undefined") {
      window.localStorage?.setItem("thalos_preferred_model", nextModelId)
      if (selectedMeta?.provider) {
        window.localStorage?.setItem("thalos_preferred_provider", selectedMeta.provider)
      } else {
        window.localStorage?.removeItem("thalos_preferred_provider")
      }
    }
    if (selectedMeta?.provider && nextModelId !== "auto") {
      try {
        const keyMap: Record<string, string> = {
          groq: "groqPrimaryModel",
          gemini: "geminiPrimaryModel",
          openai: "openaiPrimaryModel",
        }
        const field = keyMap[selectedMeta.provider]
        if (field) {
          await saveBackendSettings({
            primaryProvider: selectedMeta.provider,
            [field]: nextModelId,
          })
        }
      } catch {
        // Non-fatal if settings update fails offline
      }
    }
  }

  const handleDelegateTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!taskInput.trim()) return
    setDelegating(true)
    setDelegationNotice("")
    try {
      const res = await delegateToBackendAgent(agent.canonicalId, {
        task_type: workspace.toLowerCase().replace(/\s+/g, "_"),
        input: { prompt: taskInput.trim() },
      })
      const d = res.delegation
      setDelegationNotice(
        d?.status === "awaiting_approval"
          ? `Delegated to ${agent.name}: queued for founder approval.`
          : d?.evidence || d?.output?.summary || `Delegated to ${agent.name} (${d?.status || "completed"}).`
      )
      setTaskInput("")
    } catch (err: any) {
      setDelegationNotice(`Delegation error: ${err?.message || "Failed to execute specialist task"}`)
    } finally {
      setDelegating(false)
    }
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="AI TEAM / CAPACITY"
        title="Nine Specialists. One Team."
        detail="Inspect specialist roles, active models, tools, and execution capabilities."
      />
      <div className="content-columns">
        <Card>
          <div className="card-title"><h3>Specialist Roster</h3></div>
          {roster.map((a) => (
            <button
              className="linked-row"
              key={a.id}
              onClick={() => setSelected(a.id)}
              style={{ borderColor: agent.id === a.id ? "#54d9c7" : undefined }}
            >
              <span className="round-icon violet">{a.initials}</span>
              <span><b>{a.name}</b><small>{a.mission}</small></span>
              <span className="row-status">{a.status}</span>
            </button>
          ))}
        </Card>
        <Card>
          <div className="detail-box">
            <span className="eyebrow">SELECTED AGENT · {agent.canonicalId.toUpperCase()}</span>
            <h3>{agent.name}</h3>
            <p>{agent.mission} · Policy: {agent.approvalPolicy} · Capability: {agent.modelCapability}</p>
            <div style={{ marginTop: "12px", fontSize: "11px", color: "#8daab9" }}>
              Coordinated by THALOS central intelligence with human approval boundary on external actions.
            </div>

            {modelsData && (
              <div style={{ marginTop: "14px", padding: "10px", background: "rgba(255,255,255,0.03)", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.07)" }}>
                <span className="eyebrow">ACTIVE MODEL ROUTING</span>
                <div style={{ fontSize: "12px", color: "#54d9c7", fontWeight: 600, marginTop: "4px" }}>
                  Primary: {modelsData.primaryProvider?.toUpperCase()} ({preferredModel === "auto" ? (modelsData.activeModels?.[modelsData.primaryProvider || "groq"] || "Auto") : preferredModel})
                </div>
                {Array.isArray(modelsData.models) && (
                  <label className="form-field" style={{ marginTop: "8px", marginBottom: 0 }}>
                    <span>Override model for THALOS Intelligence</span>
                    <select value={preferredModel} onChange={(e) => handleModelOverride(e.target.value)}>
                      <option value="auto">Automatic routing ({agent.modelCapability})</option>
                      {modelsData.models.map((m: any) => (
                        <option key={m.id} value={m.id}>{m.provider.toUpperCase()} · {m.name}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}

            <form onSubmit={handleDelegateTask} style={{ marginTop: "14px", display: "grid", gap: "8px" }}>
              <label className="form-field" style={{ margin: 0 }}>
                <span>Delegate Bounded Task to {agent.name}</span>
                <input
                  value={taskInput}
                  onChange={(e) => setTaskInput(e.target.value)}
                  placeholder={`Ask ${agent.name} to run a scoped action...`}
                />
              </label>
              <button type="submit" className="primary-action" disabled={delegating || !taskInput.trim()}>
                <Send size={13} /> {delegating ? "Running Specialist..." : `Run ${agent.name}`}
              </button>
              {delegationNotice && (
                <div style={{ fontSize: "11px", color: delegationNotice.startsWith("Delegation error") ? "#fb7185" : "#54d9c7" }}>
                  {delegationNotice}
                </div>
              )}
            </form>

            {agentTools.length > 0 && (
              <div style={{ marginTop: "14px" }}>
                <span className="eyebrow">ASSIGNED & PERMITTED TOOLS ({agentTools.length} SHOWN)</span>
                <div style={{ display: "grid", gap: "6px", marginTop: "6px", maxHeight: "200px", overflowY: "auto" }}>
                  {agentTools.slice(0, 10).map((t) => (
                    <div key={t.tool_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "11px", padding: "6px 8px", background: "rgba(255,255,255,0.02)", borderRadius: "4px" }}>
                      <span><b>{t.display_name || t.tool_id}</b> <small style={{ color: "#8daab9" }}>({t.category})</small></span>
                      <span style={{ fontSize: "10px", color: t.requires_approval ? "#e0ba7e" : "#54d9c7" }}>
                        {t.requires_approval ? "Approval Gate" : "Autonomous"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  )
}

function KnowledgePage(props: Props & { query: string; setQuery: (s: string) => void; selected: string | null; setSelected: (s: string | null) => void }) {
  const { data, workspace, query, setQuery, selected, setSelected, onNavigate, onDispatchStateAction } = props
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [category, setCategory] = useState("general")
  const [tags, setTags] = useState("")
  const [uploading, setUploading] = useState(false)
  const [uploadResult, setUploadResult] = useState("")
  const [searchResults, setSearchResults] = useState<any[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")

  const docs = data.documents.filter((d) => `${d.title} ${d.collection} ${d.summary}`.toLowerCase().includes(query.toLowerCase()))

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!uploadFile) return
    setUploading(true)
    setUploadResult("")
    try {
      const res = await uploadBackendDocument(uploadFile, category, tags)
      setUploadResult(`Uploaded "${uploadFile.name}" successfully (Doc ID: ${res.document?.id?.slice(0, 8)}...). Worker ingestion job queued.`)
      setUploadFile(null)
      try {
        const docsRes = await fetchBackendDocuments()
        if (Array.isArray(docsRes?.documents) && onDispatchStateAction) {
          onDispatchStateAction({
            type: "merge-backend-data",
            updates: {
              documents: docsRes.documents.map((d: any) => ({
                id: d.id,
                title: d.title || d.original_filename || "Knowledge Document",
                collection: d.category || "general",
                source: `${d.original_filename || d.file_format || "file"} · ${d.status || "pending"}`,
                updated: d.updated_at ? new Date(d.updated_at).toLocaleDateString() : "Recent",
                summary: Array.isArray(d.tags) && d.tags.length > 0 ? `Tags: ${d.tags.join(", ")}` : `Status: ${d.status || "pending"}`,
              })),
            },
          })
        }
      } catch {
        // Non-fatal refresh error
      }
    } catch (err: any) {
      setUploadResult(`Upload error: ${err.message || String(err)}`)
    } finally {
      setUploading(false)
    }
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!searchQuery.trim()) return
    setSearching(true)
    try {
      const res = await searchBackendKnowledge(searchQuery.trim(), 5)
      setSearchResults(res.results || [])
    } catch (err: any) {
      setSearchResults([{ title: "Search notice", content: `Search notice: ${err.message}. Backend pgvector hybrid retrieval active.` }])
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="KNOWLEDGE / REPOSITORY"
        title="Memory with Sources"
        detail="Company playbooks, website audit checklists, client briefing documents, and vector RAG search."
      />

      {/* Ingestion & Search Panels */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "12px", marginBottom: "16px" }}>
        <Card>
          <div className="card-title">
            <span className="eyebrow">DOCUMENT INGESTION</span>
            <h3>Upload Knowledge Source</h3>
          </div>
          <form onSubmit={handleUpload} style={{ display: "grid", gap: "10px", marginTop: "8px" }}>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>Select Document (PDF, TXT, MD, CSV, DOCX)</span>
              <input
                type="file"
                accept=".pdf,.txt,.md,.markdown,.csv,.docx,.json"
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                style={{ fontSize: "12px", color: "#fff" }}
              />
            </label>
            <div style={{ display: "flex", gap: "8px" }}>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                style={{ flex: 1, padding: "8px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "6px", color: "#fff", fontSize: "12px" }}
              >
                <option value="general">General</option>
                <option value="company">Company</option>
                <option value="services">Services</option>
                <option value="market">Market</option>
                <option value="client">Client</option>
                <option value="process">Process</option>
              </select>
              <input
                placeholder="Tags (comma separated)"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                style={{ flex: 1, padding: "8px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "6px", color: "#fff", fontSize: "12px" }}
              />
            </div>
            <button
              type="submit"
              disabled={uploading || !uploadFile}
              className="primary-action"
              style={{ padding: "8px 14px", fontSize: "12px" }}
            >
              <Upload size={14} style={{ marginRight: 6 }} /> {uploading ? "Uploading & Queuing..." : "Upload & Ingest Document"}
            </button>
            {uploadResult && (
              <div style={{ fontSize: "11px", color: uploadResult.includes("error") ? "#f87171" : "#54d9c7", marginTop: "4px" }}>
                {uploadResult}
              </div>
            )}
          </form>
        </Card>

        <Card>
          <div className="card-title">
            <span className="eyebrow">HYBRID RETRIEVAL</span>
            <h3>Search Vector & Keyword RAG</h3>
          </div>
          <form onSubmit={handleSearch} style={{ display: "grid", gap: "10px", marginTop: "8px" }}>
            <label className="form-field">
              <span style={{ fontSize: "10px", color: "#8daab9" }}>Natural Language Query</span>
              <input
                type="text"
                placeholder="e.g. website redesign pricing or onboarding workflow"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </label>
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="secondary-action"
              style={{ padding: "8px 14px", fontSize: "12px" }}
            >
              <Search size={14} style={{ marginRight: 6 }} /> {searching ? "Searching Chunks..." : "Search Knowledge Base"}
            </button>
            {searchResults && (
              <div style={{ marginTop: "8px", display: "grid", gap: "6px", maxHeight: "180px", overflowY: "auto" }}>
                {searchResults.length === 0 ? (
                  <div style={{ fontSize: "11px", color: "#8daab9" }}>No matching chunks found.</div>
                ) : (
                  searchResults.map((r, i) => (
                    <div key={i} style={{ background: "rgba(255,255,255,0.03)", padding: "8px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.06)" }}>
                      <div style={{ fontSize: "11px", fontWeight: 600, color: "#54d9c7" }}>{r.document_title || r.title || r.citation || r.source || `Chunk ${i + 1}`}</div>
                      <div style={{ fontSize: "11px", color: "#d7e5ea", marginTop: "2px", lineHeight: 1.4 }}>{r.content?.slice(0, 160)}...</div>
                    </div>
                  ))
                )}
              </div>
            )}
          </form>
        </Card>
      </div>

      <Card>
        <div className="card-title"><h3>Indexed Knowledge Documents</h3></div>
        <div style={{ display: "grid", gap: "6px", marginTop: "8px" }}>
          {docs.map((d) => {
            const statusPart = d.source?.split("·")?.[1]?.trim() || "Available"
            return (
              <div className="linked-row static-row" key={d.id}>
                <span className="round-icon violet"><FileSpreadsheet size={15} /></span>
                <span><b>{d.title}</b><small>{d.collection} · {d.source}</small></span>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span className="row-status">{statusPart}</span>
                  <button
                    type="button"
                    className="secondary-action"
                    style={{ padding: "4px 8px", fontSize: "11px" }}
                    onClick={async () => {
                      try {
                        await deleteBackendDocument(d.id)
                        const docsRes = await fetchBackendDocuments()
                        if (Array.isArray(docsRes?.documents) && onDispatchStateAction) {
                          onDispatchStateAction({
                            type: "merge-backend-data",
                            updates: {
                              documents: docsRes.documents.map((doc: any) => ({
                                id: doc.id,
                                title: doc.title || doc.original_filename || "Knowledge Document",
                                collection: doc.category || "general",
                                source: `${doc.original_filename || doc.file_format || "file"} · ${doc.status || "pending"}`,
                                updated: doc.updated_at ? new Date(doc.updated_at).toLocaleDateString() : "Recent",
                                summary: Array.isArray(doc.tags) && doc.tags.length > 0 ? `Tags: ${doc.tags.join(", ")}` : `Status: ${doc.status || "pending"}`,
                              })),
                            },
                          })
                        }
                      } catch (err: any) {
                        setUploadResult(`Delete error: ${err?.message || String(err)}`)
                      }
                    }}
                    title="Delete document"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </Card>
    </div>
  )
}

function SettingsPage(props: Props & { selected: string | null; setSelected: (s: string | null) => void }) {
  const { data, workspace, selected, setSelected, onNavigate } = props

  if (workspace === "Integrations" || workspace === "Configuration") {
    return <IntegrationsWorkspace onNavigate={onNavigate} />
  }

  if (workspace === "System health") {
    return <SystemHealthWorkspace />
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow={`EXECUTION & SETTINGS / ${workspace.toUpperCase()}`}
        title={workspace}
        detail="Control and configuration settings."
      />
      <Card>
        <div style={{ display: "grid", gap: "8px" }}>
          <div className="linked-row static-row">
            <span className="round-icon cyan"><ShieldCheck size={15} /></span>
            <span><b>AES-256-GCM Envelope Encryption</b><small>All credentials protected with master vault key</small></span>
            <span className="row-status">Enforced</span>
          </div>
          <div className="linked-row static-row">
            <span className="round-icon cyan"><ShieldCheck size={15} /></span>
            <span><b>Human-in-the-Loop Approval Gate</b><small>Outreach drafts and commercial actions require explicit sign-off</small></span>
            <span className="row-status">Enforced</span>
          </div>
          <div className="linked-row static-row">
            <span className="round-icon cyan"><ShieldCheck size={15} /></span>
            <span><b>Append-Only Audit Log</b><small>Every tool dispatch and decision permanently tracked</small></span>
            <span className="row-status">Active</span>
          </div>
        </div>
      </Card>
    </div>
  )
}
