"use client"

import { useMemo, useState } from "react"
import type {
  Campaign,
  DemoState,
  Environment,
  FollowUpRecord,
  Lead,
  MessageTemplate,
  OutreachAttachment,
  OutreachMessage,
} from "@/lib/thalos-data"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  FileImage,
  FileText,
  Filter,
  MessageSquare,
  Paperclip,
  Phone,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import {
  exportLeadsToCSV,
  getCSVPreview,
  MAPPABLE_LEAD_FIELDS,
  parseAndTriageCSV,
  triggerDownload,
  type DedupeReport,
  type ParsedCsvLead,
} from "@/lib/csvParser"
import { cleanIndianPhone, triageLead } from "@/lib/leadTriageEngine"
import {
  buildWhatsAppClickToChatLink,
  PIPELINE_STAGES,
  renderMessageForLead,
  stageBackendToDisplay,
  SUPPORTED_TEMPLATE_VARIABLES,
  validateAttachmentFile,
} from "@/lib/outreachEngine"
import {
  OBJECTION_BANK,
  buildHinglishWhatsAppPitch,
  getPersonalizedObjectionScript,
  type ObjectionCategory,
} from "@/lib/objectionBank"
import {
  approveOutreachMessageApi,
  completeFollowUpApi,
  composeOutreachMessages,
  createOutreachCampaign,
  createOutreachTemplate,
  executeBackendLeadImport,
  markOutreachContactedApi,
  openOutreachWhatsAppApi,
  previewBackendLeadImport,
  recordOutreachResponseApi,
  scheduleFollowUpApi,
  uploadOutreachAttachment,
} from "@/lib/api"

export type RevenueWorkspaceProps = {
  workspace: string
  data: DemoState
  selectedRecord: string | null
  onSelectRecord: (id: string | null) => void
  onNavigate: (env: Environment, workspace: string) => void
  onImportLeads?: (leads: any[]) => void
  onCreateLead?: (lead: any) => void
  onUpdateLead?: (id: string, updates: any) => void
  onDeleteLead?: (id: string) => void
  onBulkUpdateLeads?: (ids: string[], updates: { stage?: string; priority?: string; addTags?: string[] }) => void
  onDispatchStateAction?: (action: any) => void
  selectedOutreachLeadIds: string[]
  setSelectedOutreachLeadIds: (ids: string[]) => void
}

const money = (v: number) => `₹${(v || 0).toLocaleString("en-IN")}`

const Card = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <section className={`workspace-card ${className}`}>{children}</section>
)

const Heading = ({
  eyebrow,
  title,
  detail,
  action,
}: {
  eyebrow: string
  title: string
  detail: string
  action?: React.ReactNode
}) => (
  <div className="view-heading">
    <div>
      <span className="eyebrow">{eyebrow}</span>
      <h2>{title}</h2>
      <p>{detail}</p>
    </div>
    {action}
  </div>
)

function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function isOverdueDate(dueDate: string, status: string): boolean {
  if (status === "completed" || status === "cancelled") return false
  if (!dueDate) return false
  const today = new Date().toISOString().split("T")[0]
  return dueDate < today
}

function tierColors(tier?: string) {
  if (tier === "A") return { bg: "rgba(84, 217, 199, 0.16)", fg: "#54d9c7" }
  if (tier === "B") return { bg: "rgba(56, 189, 248, 0.16)", fg: "#38bdf8" }
  return { bg: "rgba(224, 186, 126, 0.16)", fg: "#e0ba7e" }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. LEAD CRM & LEAD DISCOVERY (CSV/Excel, Mapping, Preview, Dedupe, Bulk)
// ─────────────────────────────────────────────────────────────────────────────
export function LeadCrmWorkspace(props: RevenueWorkspaceProps) {
  const {
    data,
    onSelectRecord,
    onNavigate,
    onImportLeads,
    onCreateLead,
    onBulkUpdateLeads,
    onDispatchStateAction,
    setSelectedOutreachLeadIds,
  } = props

  const [query, setQuery] = useState("")
  const [stageFilter, setStageFilter] = useState("All")
  const [priorityFilter, setPriorityFilter] = useState("All")
  const [cityFilter, setCityFilter] = useState("All")
  const [categoryFilter, setCategoryFilter] = useState("All")
  const [tierFilter, setTierFilter] = useState("All")
  const [tagFilter, setTagFilter] = useState("All")
  const [sortBy, setSortBy] = useState<"score" | "name" | "created" | "priority" | "followUp">("score")
  const [page, setPage] = useState(1)
  const pageSize = 20

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [bulkStage, setBulkStage] = useState("Contacted")
  const [bulkPriority, setBulkPriority] = useState("high")
  const [bulkTagInput, setBulkTagInput] = useState("")
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  // Import Wizard state
  const [importOpen, setImportOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importFilename, setImportFilename] = useState("leads.csv")
  const [csvRawText, setCsvRawText] = useState("")
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({})
  const [previewHeaders, setPreviewHeaders] = useState<string[]>([])
  const [previewRows, setPreviewRows] = useState<string[][]>([])
  const [totalImportRows, setTotalImportRows] = useState(0)
  const [dedupeReport, setDedupeReport] = useState<DedupeReport | null>(null)
  const [excelPreviewData, setExcelPreviewData] = useState<any>(null)
  const [duplicatePolicy, setDuplicatePolicy] = useState<"skip" | "update_existing" | "create_anyway">("skip")
  const [importBusy, setImportBusy] = useState(false)
  const [importError, setImportError] = useState("")

  // Add Lead Modal state
  const [addLeadOpen, setAddLeadOpen] = useState(false)
  const [newLeadError, setNewLeadError] = useState("")
  const [newLeadForm, setNewLeadForm] = useState({
    company: "",
    contact: "",
    phone: "",
    whatsappNumber: "",
    email: "",
    website: "",
    city: "Ahmedabad",
    category: "Clinic / Healthcare",
    priority: "medium" as "low" | "medium" | "high" | "urgent",
    value: 25000,
    tags: "",
    notes: "",
  })

  const uniqueCities = useMemo(
    () => Array.from(new Set(data.leads.map((l) => l.city).filter(Boolean) as string[])).sort(),
    [data.leads]
  )
  const uniqueCategories = useMemo(
    () => Array.from(new Set(data.leads.map((l) => l.category).filter(Boolean) as string[])).sort(),
    [data.leads]
  )
  const uniqueTags = useMemo(() => {
    const s = new Set<string>()
    data.leads.forEach((l) => (l.tags || []).forEach((t) => s.add(t)))
    return Array.from(s).sort()
  }, [data.leads])

  const filteredLeads = useMemo(() => {
    const q = query.trim().toLowerCase()
    const prioWeight: Record<string, number> = { urgent: 4, high: 3, medium: 2, low: 1 }

    return data.leads
      .filter((l) => {
        if (q) {
          const hay = `${l.company} ${l.contact} ${l.phone || ""} ${l.whatsappNumber || ""} ${l.email || ""} ${l.city || ""} ${l.category || ""} ${(l.tags || []).join(" ")} ${l.stage}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        if (stageFilter !== "All" && stageBackendToDisplay(l.stage) !== stageFilter && l.stage !== stageFilter) return false
        if (priorityFilter !== "All" && (l.priority || "medium") !== priorityFilter) return false
        if (cityFilter !== "All" && (l.city || "") !== cityFilter) return false
        if (categoryFilter !== "All" && (l.category || "") !== categoryFilter) return false
        if (tierFilter !== "All" && (l.tier || "B") !== tierFilter) return false
        if (tagFilter !== "All" && !(l.tags || []).includes(tagFilter)) return false
        return true
      })
      .sort((a, b) => {
        if (sortBy === "score") return (b.fitScore ?? 0) - (a.fitScore ?? 0)
        if (sortBy === "name") return a.company.localeCompare(b.company)
        if (sortBy === "priority") return (prioWeight[b.priority || "medium"] || 2) - (prioWeight[a.priority || "medium"] || 2)
        if (sortBy === "followUp") return (a.nextFollowUpDate || "9999-12-31").localeCompare(b.nextFollowUpDate || "9999-12-31")
        return (b.created || "").localeCompare(a.created || "")
      })
  }, [data.leads, query, stageFilter, priorityFilter, cityFilter, categoryFilter, tierFilter, tagFilter, sortBy])

  const totalPages = Math.max(1, Math.ceil(filteredLeads.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paginatedLeads = filteredLeads.slice((safePage - 1) * pageSize, safePage * pageSize)

  const recomputeCsvPreview = (text: string, customMap?: Record<string, string>) => {
    if (!text.trim()) {
      setPreviewHeaders([])
      setPreviewRows([])
      setTotalImportRows(0)
      setDedupeReport(null)
      return
    }
    const prev = getCSVPreview(text, 8)
    const activeMap = customMap ?? prev.detectedMapping
    setPreviewHeaders(prev.headers)
    setPreviewRows(prev.previewRows)
    setTotalImportRows(prev.totalRows)
    setColumnMapping(activeMap)
    setDedupeReport(parseAndTriageCSV(text, data.leads, activeMap))
  }

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImportError("")
    setImportFile(file)
    setImportFilename(file.name)

    const lower = file.name.toLowerCase()
    if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
      setCsvRawText("")
      setDedupeReport(null)
      setImportBusy(true)
      try {
        const res = await previewBackendLeadImport({ file })
        const p = res.preview
        setExcelPreviewData(p)
        setPreviewHeaders(p.headers || [])
        setPreviewRows(p.preview_rows || [])
        setColumnMapping(p.detected_mapping || {})
        setTotalImportRows(p.total_rows || 0)
      } catch (err: any) {
        setImportError(err.message || "Excel preview requires an active backend connection.")
      } finally {
        setImportBusy(false)
      }
      return
    }

    setExcelPreviewData(null)
    const content = await file.text()
    setCsvRawText(content)
    recomputeCsvPreview(content)
  }

  const handleColumnMapChange = async (header: string, targetField: string) => {
    const nextMap = { ...columnMapping, [header]: targetField }
    setColumnMapping(nextMap)
    if (importFile && (importFilename.toLowerCase().endsWith(".xlsx") || importFilename.toLowerCase().endsWith(".xls"))) {
      try {
        const res = await previewBackendLeadImport({ file: importFile, column_mapping: nextMap })
        setExcelPreviewData(res.preview)
      } catch (err: any) {
        setImportError(err.message || "Failed to refresh Excel preview")
      }
    } else if (csvRawText) {
      recomputeCsvPreview(csvRawText, nextMap)
    }
  }

  const executeImport = async () => {
    setImportError("")
    setImportBusy(true)
    try {
      const isExcel = Boolean(importFile && /\.(xlsx|xls)$/i.test(importFilename))

      if (isExcel && importFile) {
        const res = await executeBackendLeadImport({
          file: importFile,
          column_mapping: columnMapping,
          duplicate_policy: duplicatePolicy,
        })
        const imported = (res.execution?.imported_leads || []).map((l: any) => ({
          id: l.id,
          company: l.name,
          contact: l.contact_name || "Business Owner",
          phone: l.phone,
          whatsappNumber: l.whatsapp_number || l.phone,
          email: l.email || "",
          website: l.website || "",
          city: l.location || "Ahmedabad",
          category: l.industry || "General Commercial",
          source: l.source || "Excel Import",
          stage: stageBackendToDisplay(l.stage || "new"),
          priority: l.priority || "medium",
          value: Number(l.estimated_value || 15000),
          tier: l.tier || "B",
          fitScore: l.score || 60,
          triageReasons: l.triage_reasons || [],
          tags: l.tags || [],
          notes: l.notes || "",
          created: l.created_at || new Date().toISOString(),
        }))
        if (imported.length > 0 && onImportLeads) {
          onImportLeads(imported)
        }
        onDispatchStateAction?.({
          type: "record-import-history",
          entry: {
            id: res.execution?.import_id || newUuid(),
            filename: importFilename,
            fileFormat: importFilename.toLowerCase().endsWith(".xls") ? "xls" : "xlsx",
            totalRows: res.execution?.total_rows ?? totalImportRows,
            importedCount: res.results?.imported ?? imported.length,
            duplicateCount: res.results?.skipped ?? 0,
            invalidCount: res.results?.invalid ?? 0,
            status: res.execution?.status || "completed",
            createdAt: new Date().toISOString(),
          },
        })
        setFeedback({
          type: "ok",
          text: `Import complete (${importFilename}): ${res.results?.imported ?? imported.length} imported, ${res.results?.skipped ?? 0} duplicate(s), ${res.results?.invalid ?? 0} invalid.`,
        })
        setImportOpen(false)
        return
      }

      if (!dedupeReport) return

      const candidateRows: ParsedCsvLead[] =
        duplicatePolicy === "create_anyway"
          ? [...dedupeReport.newLeads, ...dedupeReport.duplicates.map((d) => d.lead)]
          : dedupeReport.newLeads

      const formatted: Lead[] = candidateRows.map((l, idx) => ({
        id: `lead-import-${Date.now()}-${idx}`,
        company: l.company,
        contact: l.contact,
        phone: l.phone,
        whatsappNumber: l.whatsappNumber || l.phone,
        email: l.email,
        website: l.website,
        city: l.city,
        category: l.category,
        source: l.source || "CSV Import",
        stage: stageBackendToDisplay(l.stage || "New"),
        priority: l.priority || "medium",
        value: l.value,
        tier: l.tier,
        fitScore: l.fitScore,
        triageReasons: l.triageReasons,
        tags: l.tags || [],
        notes: l.notes,
        campaignId: "campaign-import",
        created: new Date().toISOString(),
      }))

      if (duplicatePolicy === "update_existing") {
        dedupeReport.duplicates.forEach((d) => {
          const match = data.leads.find(
            (ex) =>
              (ex.phone && cleanIndianPhone(ex.phone) === cleanIndianPhone(d.lead.phone)) ||
              ex.company.toLowerCase() === d.lead.company.toLowerCase()
          )
          if (match && props.onUpdateLead) {
            props.onUpdateLead(match.id, {
              contact: d.lead.contact || match.contact,
              email: d.lead.email || match.email,
              website: d.lead.website || match.website,
              city: d.lead.city || match.city,
              category: d.lead.category || match.category,
              notes: d.lead.notes || match.notes,
            })
          }
        })
      }

      if (formatted.length > 0 && onImportLeads) {
        onImportLeads(formatted)
      }

      // Also persist batch audit to backend if authenticated
      executeBackendLeadImport({
        filename: importFilename,
        raw_text: csvRawText,
        column_mapping: columnMapping,
        duplicate_policy: duplicatePolicy,
      }).catch(() => {})

      onDispatchStateAction?.({
        type: "record-import-history",
        entry: {
          id: newUuid(),
          filename: importFilename,
          fileFormat: importFilename.toLowerCase().endsWith(".tsv") ? "tsv" : "csv",
          totalRows: totalImportRows,
          importedCount: formatted.length,
          duplicateCount: dedupeReport.duplicates.length,
          invalidCount: dedupeReport.invalidRows.length,
          status: dedupeReport.invalidRows.length > 0 ? "partial" : "completed",
          createdAt: new Date().toISOString(),
        },
      })

      setFeedback({
        type: "ok",
        text: `Imported ${formatted.length} lead(s) from ${importFilename}. ${dedupeReport.duplicates.length} duplicate(s) handled (${duplicatePolicy}), ${dedupeReport.invalidRows.length} invalid row(s).`,
      })
      setImportOpen(false)
      setCsvRawText("")
      setImportFile(null)
      setDedupeReport(null)
    } catch (err: any) {
      setImportError(err.message || "Import failed")
    } finally {
      setImportBusy(false)
    }
  }

  const handleAddManualLead = (e: React.FormEvent) => {
    e.preventDefault()
    setNewLeadError("")

    const company = newLeadForm.company.trim()
    const cleanPhone = cleanIndianPhone(newLeadForm.phone)
    const phoneDigits = cleanPhone.replace(/\D/g, "")

    if (company.length < 2) {
      setNewLeadError("Business name must be at least 2 characters.")
      return
    }
    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      setNewLeadError("Enter a valid phone number (7-15 digits).")
      return
    }
    const dup = data.leads.find(
      (l) =>
        (l.phone && l.phone.replace(/\D/g, "").slice(-10) === phoneDigits.slice(-10)) ||
        l.company.toLowerCase() === company.toLowerCase()
    )
    if (dup) {
      setNewLeadError(`Duplicate lead already exists: ${dup.company} (${dup.phone || "no phone"}).`)
      return
    }

    const triage = triageLead({
      company,
      contact: newLeadForm.contact,
      phone: cleanPhone,
      website: newLeadForm.website,
      city: newLeadForm.city,
      category: newLeadForm.category,
      notes: newLeadForm.notes,
    })

    const newLead: Lead = {
      id: `lead-manual-${Date.now()}`,
      company,
      contact: newLeadForm.contact.trim() || "Business Owner",
      phone: cleanPhone,
      whatsappNumber: newLeadForm.whatsappNumber.trim()
        ? cleanIndianPhone(newLeadForm.whatsappNumber)
        : cleanPhone,
      email: newLeadForm.email.trim(),
      website: newLeadForm.website.trim(),
      city: newLeadForm.city.trim() || "Ahmedabad",
      category: newLeadForm.category.trim() || "General Commercial",
      source: "Manual",
      stage: "New",
      priority: newLeadForm.priority,
      value: Number(newLeadForm.value) || 25000,
      tier: triage.tier,
      fitScore: triage.fitScore,
      triageReasons: triage.reasons,
      tags: newLeadForm.tags.split(",").map((t) => t.trim()).filter(Boolean),
      notes: newLeadForm.notes.trim(),
      created: new Date().toISOString(),
    }

    onCreateLead?.(newLead)
    setAddLeadOpen(false)
    setFeedback({ type: "ok", text: `Added lead "${company}" to THALOS CRM.` })
    setNewLeadForm({
      company: "",
      contact: "",
      phone: "",
      whatsappNumber: "",
      email: "",
      website: "",
      city: "Ahmedabad",
      category: "Clinic / Healthcare",
      priority: "medium",
      value: 25000,
      tags: "",
      notes: "",
    })
  }

  const toggleLeadSelection = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleApplyBulkUpdate = () => {
    if (selectedIds.length === 0) return
    const tags = bulkTagInput.split(",").map((t) => t.trim()).filter(Boolean)
    onBulkUpdateLeads?.(selectedIds, {
      stage: bulkStage,
      priority: bulkPriority,
      addTags: tags.length > 0 ? tags : undefined,
    })
    setFeedback({
      type: "ok",
      text: `Updated ${selectedIds.length} lead(s) to stage "${bulkStage}", priority "${bulkPriority}".`,
    })
    setBulkTagInput("")
  }

  const handleLaunchOutreachWithSelected = () => {
    const targets = selectedIds.length > 0 ? selectedIds : filteredLeads.map((l) => l.id)
    if (targets.length === 0) {
      setFeedback({ type: "err", text: "Select at least one lead before launching Outreach Studio." })
      return
    }
    setSelectedOutreachLeadIds(targets)
    onNavigate("Revenue", "Outreach studio")
  }

  const invalidCount = excelPreviewData ? excelPreviewData.invalid_rows?.length || 0 : dedupeReport?.invalidRows.length || 0
  const dupCount = excelPreviewData ? excelPreviewData.duplicates?.length || 0 : dedupeReport?.duplicates.length || 0
  const newCount = excelPreviewData ? excelPreviewData.valid_rows_count || 0 : dedupeReport?.newLeads.length || 0

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="REVENUE / CRM"
        title="Lead CRM"
        detail="Central prospect book with CSV/Excel import, column mapping, duplicate resolution, segmentation, and outreach handoff."
        action={
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="secondary-action"
              onClick={() => {
                const csvData = exportLeadsToCSV(filteredLeads)
                triggerDownload(csvData, `thalos-leads-${new Date().toISOString().split("T")[0]}.csv`)
              }}
              disabled={filteredLeads.length === 0}
              style={{ fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <Download size={14} /> Export CSV
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => {
                setImportError("")
                setImportOpen(true)
              }}
              style={{ fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <Upload size={14} /> Import CSV / Excel
            </button>
            <button
              type="button"
              className="primary-action"
              onClick={() => {
                setNewLeadError("")
                setAddLeadOpen(true)
              }}
              style={{ fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <Plus size={14} /> Add Lead
            </button>
          </div>
        }
      />

      {feedback && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            fontSize: "12px",
            background: feedback.type === "ok" ? "rgba(84, 217, 199, 0.12)" : "rgba(251, 113, 133, 0.12)",
            border: `1px solid ${feedback.type === "ok" ? "#54d9c755" : "#fb718555"}`,
            color: feedback.type === "ok" ? "#54d9c7" : "#fda4af",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} style={{ background: "none", border: "none", cursor: "pointer" }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Search, Filters & Sort */}
      <Card>
        <div className="toolbar-row" style={{ flexWrap: "wrap", gap: "8px" }}>
          <label className="search-box" style={{ flex: "1 1 240px" }}>
            <Search size={15} />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
              aria-label="Search leads"
              placeholder="Search business, contact, phone, city, category, tags…"
            />
          </label>

          <select
            aria-label="Filter by stage"
            value={stageFilter}
            onChange={(e) => { setStageFilter(e.target.value); setPage(1) }}
            style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
          >
            <option value="All">All Stages</option>
            {PIPELINE_STAGES.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => { setPriorityFilter(e.target.value); setPage(1) }}
            style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
          >
            <option value="All">All Priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Filter by location"
            value={cityFilter}
            onChange={(e) => { setCityFilter(e.target.value); setPage(1) }}
            style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
          >
            <option value="All">All Locations</option>
            {uniqueCities.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => { setCategoryFilter(e.target.value); setPage(1) }}
            style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
          >
            <option value="All">All Categories</option>
            {uniqueCategories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          <select
            aria-label="Filter by tier"
            value={tierFilter}
            onChange={(e) => { setTierFilter(e.target.value); setPage(1) }}
            style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
          >
            <option value="All">All Tiers</option>
            <option value="A">Tier A</option>
            <option value="B">Tier B</option>
            <option value="C">Tier C</option>
            <option value="D">Tier D</option>
          </select>

          {uniqueTags.length > 0 && (
            <select
              aria-label="Filter by tag"
              value={tagFilter}
              onChange={(e) => { setTagFilter(e.target.value); setPage(1) }}
              style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
            >
              <option value="All">All Tags</option>
              {uniqueTags.map((t) => <option key={t} value={t}>#{t}</option>)}
            </select>
          )}

          <select
            aria-label="Sort leads"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
          >
            <option value="score">Sort: Fit Score</option>
            <option value="priority">Sort: Priority</option>
            <option value="followUp">Sort: Next Follow-up</option>
            <option value="name">Sort: Business Name</option>
            <option value="created">Sort: Newest</option>
          </select>
        </div>

        {/* Bulk Selection & Actions Bar */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "8px",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 10px",
            borderRadius: "8px",
            background: "rgba(255,255,255,0.02)",
            border: "1px solid #1b3445",
            marginBottom: "10px",
          }}
        >
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              className="secondary-action"
              style={{ fontSize: "11px", padding: "4px 10px" }}
              onClick={() => setSelectedIds(filteredLeads.map((l) => l.id))}
            >
              Select Filtered ({filteredLeads.length})
            </button>
            <button
              type="button"
              className="secondary-action"
              style={{ fontSize: "11px", padding: "4px 10px" }}
              onClick={() => setSelectedIds(filteredLeads.filter((l) => l.tier === "A" || l.tier === "B").map((l) => l.id))}
            >
              Select Qualified (A/B)
            </button>
            {selectedIds.length > 0 && (
              <button
                type="button"
                className="secondary-action"
                style={{ fontSize: "11px", padding: "4px 10px" }}
                onClick={() => setSelectedIds([])}
              >
                Clear ({selectedIds.length})
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
            {selectedIds.length > 0 && (
              <>
                <select
                  aria-label="Bulk stage"
                  value={bulkStage}
                  onChange={(e) => setBulkStage(e.target.value)}
                  style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "6px", padding: "4px 8px", fontSize: "11px" }}
                >
                  {PIPELINE_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
                <select
                  aria-label="Bulk priority"
                  value={bulkPriority}
                  onChange={(e) => setBulkPriority(e.target.value)}
                  style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "6px", padding: "4px 8px", fontSize: "11px" }}
                >
                  <option value="urgent">Urgent</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <input
                  placeholder="Add tag..."
                  value={bulkTagInput}
                  onChange={(e) => setBulkTagInput(e.target.value)}
                  style={{ background: "#0a1822", border: "1px solid #25414f", borderRadius: "6px", padding: "4px 8px", fontSize: "11px", width: "100px" }}
                />
                <button
                  type="button"
                  className="secondary-action"
                  style={{ fontSize: "11px", padding: "4px 10px" }}
                  onClick={handleApplyBulkUpdate}
                >
                  Apply Bulk Update
                </button>
              </>
            )}
            <button
              type="button"
              className="primary-action"
              style={{ fontSize: "11px", padding: "5px 12px", display: "inline-flex", alignItems: "center", gap: "5px" }}
              onClick={handleLaunchOutreachWithSelected}
            >
              <Send size={12} /> Start Outreach ({selectedIds.length || filteredLeads.length})
            </button>
          </div>
        </div>

        {/* Lead Records List */}
        <div style={{ display: "grid", gap: "6px" }}>
          {paginatedLeads.map((lead) => {
            const isChecked = selectedIds.includes(lead.id)
            const tc = tierColors(lead.tier)
            return (
              <div
                key={lead.id}
                className="linked-row"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                  borderColor: isChecked ? "#54d9c7" : undefined,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flex: 1, minWidth: 0 }}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${lead.company}`}
                    checked={isChecked}
                    onChange={() => toggleLeadSelection(lead.id)}
                    style={{ width: "16px", height: "16px", accentColor: "#41d7e8", cursor: "pointer" }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSelectRecord(lead.id)
                      onNavigate("Revenue", "Lead details")
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      textAlign: "left",
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      flex: 1,
                      cursor: "pointer",
                      padding: 0,
                      minWidth: 0,
                    }}
                  >
                    <span className="round-icon cyan">{(lead.company || "L")[0]}</span>
                    <span style={{ minWidth: 0 }}>
                      <b>{lead.company} · {lead.contact}</b>
                      <small style={{ display: "block" }}>
                        {lead.city || "Ahmedabad"} · {lead.category || "Commercial"} · {lead.phone || "No phone"} · {money(lead.value)}
                        {lead.tags && lead.tags.length > 0 ? ` · #${lead.tags.join(" #")}` : ""}
                      </small>
                    </span>
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span
                    style={{
                      fontSize: "9px",
                      fontWeight: 700,
                      padding: "2px 6px",
                      borderRadius: "4px",
                      background: tc.bg,
                      color: tc.fg,
                    }}
                  >
                    TIER {lead.tier || "B"} ({lead.fitScore ?? 75})
                  </span>
                  <span style={{ fontSize: "10px", color: lead.priority === "urgent" || lead.priority === "high" ? "#e0ba7e" : "#8daab9" }}>
                    {(lead.priority || "medium").toUpperCase()}
                  </span>
                  <span className="row-status">{stageBackendToDisplay(lead.stage)}</span>
                  <button
                    type="button"
                    className="secondary-action"
                    style={{ fontSize: "10px", padding: "3px 8px" }}
                    onClick={() => {
                      onSelectRecord(lead.id)
                      onNavigate("Revenue", "Lead details")
                    }}
                  >
                    Inspect <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            )
          })}

          {filteredLeads.length === 0 && (
            <div style={{ textAlign: "center", padding: "28px 0", color: "#8daab9" }}>
              <p>No matching leads in THALOS CRM.</p>
              <button
                type="button"
                className="primary-action"
                onClick={() => setImportOpen(true)}
                style={{ marginTop: "8px" }}
              >
                <Upload size={14} style={{ marginRight: 6 }} /> Import Clinic / Business CSV or Excel
              </button>
            </div>
          )}
        </div>

        {/* Pagination */}
        {filteredLeads.length > pageSize && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "12px", fontSize: "12px", color: "#8daab9" }}>
            <span>
              Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredLeads.length)} of {filteredLeads.length}
            </span>
            <div style={{ display: "flex", gap: "6px" }}>
              <button type="button" className="secondary-action" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
                Prev
              </button>
              <span style={{ padding: "5px 8px" }}>Page {safePage} / {totalPages}</span>
              <button type="button" className="secondary-action" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
                Next
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* Import History Card */}
      {(data.leadImports || []).length > 0 && (
        <Card>
          <div className="card-title">
            <div>
              <span className="eyebrow">IMPORT AUDIT TRAIL</span>
              <h3>Recent Lead Imports</h3>
            </div>
          </div>
          <div style={{ display: "grid", gap: "6px" }}>
            {(data.leadImports || []).slice(0, 5).map((imp) => (
              <div key={imp.id} className="linked-row static-row">
                <span>
                  <b>{imp.filename} ({imp.fileFormat.toUpperCase()})</b>
                  <small>
                    {imp.importedCount} imported · {imp.duplicateCount} duplicates · {imp.invalidCount} invalid · {new Date(imp.createdAt).toLocaleString("en-IN")}
                  </small>
                </span>
                <span className="row-status">{imp.status}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* CSV & Excel Import Wizard Modal */}
      {importOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.82)",
            zIndex: 120,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            style={{
              background: "#0c1720",
              border: "1px solid #1c3c4c",
              borderRadius: "12px",
              width: "100%",
              maxWidth: "820px",
              maxHeight: "92vh",
              overflowY: "auto",
              padding: "20px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <div>
                <span className="eyebrow">LEAD IMPORT WIZARD</span>
                <h3 style={{ margin: "2px 0 0" }}>Import CSV / TSV / Excel Spreadsheet</h3>
              </div>
              <button type="button" className="icon-button" aria-label="Close import modal" onClick={() => setImportOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div style={{ display: "grid", gap: "12px" }}>
              <label className="form-field">
                <span style={{ fontSize: "11px", color: "#8daab9" }}>Select .csv, .tsv, .xlsx, or .xls file</span>
                <input type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" onChange={handleImportFileChange} />
              </label>

              <label className="form-field">
                <span style={{ fontSize: "11px", color: "#8daab9" }}>Or Paste Raw CSV Data</span>
                <textarea
                  rows={4}
                  placeholder="Business Name, Contact Person, Phone, Email, Website, Category, Location..."
                  value={csvRawText}
                  onChange={(e) => {
                    setImportFile(null)
                    setImportFilename("pasted-leads.csv")
                    setExcelPreviewData(null)
                    setCsvRawText(e.target.value)
                    recomputeCsvPreview(e.target.value)
                  }}
                  style={{ fontSize: "11px", fontFamily: "monospace" }}
                />
              </label>

              {importError && (
                <div style={{ padding: "8px 12px", borderRadius: "6px", background: "rgba(251,113,133,0.12)", color: "#fda4af", fontSize: "12px" }}>
                  {importError}
                </div>
              )}

              {previewHeaders.length > 0 && (
                <div style={{ background: "rgba(255,255,255,0.02)", padding: "12px", borderRadius: "8px", border: "1px solid #1c3846" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "10px" }}>
                    <strong style={{ fontSize: "12px" }}>1. Column Mapping ({previewHeaders.length} columns · {totalImportRows} data rows)</strong>
                    <span style={{ fontSize: "12px", color: "#54d9c7" }}>
                      {newCount} valid new · {dupCount} duplicates · {invalidCount} invalid
                    </span>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "8px", marginBottom: "12px" }}>
                    {previewHeaders.map((h) => (
                      <div key={h} style={{ display: "grid", gap: "3px" }}>
                        <span style={{ fontSize: "10px", color: "#8daab9", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {h}
                        </span>
                        <select
                          aria-label={`Map column ${h}`}
                          value={columnMapping[h] || "ignore"}
                          onChange={(e) => handleColumnMapChange(h, e.target.value)}
                          style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "4px 6px", fontSize: "11px" }}
                        >
                          {MAPPABLE_LEAD_FIELDS.map((f) => (
                            <option key={f.value} value={f.value}>{f.label}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  {previewRows.length > 0 && (
                    <div style={{ overflowX: "auto", marginBottom: "10px" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "11px" }}>
                        <thead>
                          <tr>
                            {previewHeaders.slice(0, 6).map((h) => (
                              <th key={h} style={{ textAlign: "left", padding: "4px 6px", borderBottom: "1px solid #1c3846", color: "#8daab9" }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {previewRows.slice(0, 4).map((r, i) => (
                            <tr key={i}>
                              {previewHeaders.slice(0, 6).map((_, ci) => (
                                <td key={ci} style={{ padding: "4px 6px", borderBottom: "1px solid #132834", color: "#d7e5ea" }}>
                                  {(r[ci] || "").slice(0, 32)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Invalid Row Report */}
                  {invalidCount > 0 && (
                    <div style={{ padding: "8px 10px", borderRadius: "6px", background: "rgba(251,113,133,0.1)", marginBottom: "8px", fontSize: "11px", color: "#fda4af" }}>
                      <b>Invalid Rows ({invalidCount}):</b>
                      <ul style={{ margin: "4px 0 0", paddingLeft: "18px" }}>
                        {(excelPreviewData?.invalid_rows || dedupeReport?.invalidRows || []).slice(0, 5).map((ir: any, idx: number) => (
                          <li key={idx}>Row {ir.rowNumber || ir.row_number}: {ir.company || ir.raw?.name || "Unknown"} — {(ir.errors || []).join(", ")}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Duplicate Resolution Policy */}
                  {dupCount > 0 && (
                    <div style={{ padding: "8px 10px", borderRadius: "6px", background: "rgba(224,186,126,0.1)", marginBottom: "8px", fontSize: "11px", color: "#e0ba7e" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                        <b>Duplicate Resolution ({dupCount} detected)</b>
                        <select
                          aria-label="Duplicate resolution policy"
                          value={duplicatePolicy}
                          onChange={(e) => setDuplicatePolicy(e.target.value as any)}
                          style={{ background: "#08141d", border: "1px solid #4d3e24", borderRadius: "6px", padding: "4px 8px", fontSize: "11px", color: "#f6d9a2" }}
                        >
                          <option value="skip">Skip duplicates (recommended)</option>
                          <option value="update_existing">Update existing CRM leads</option>
                          <option value="create_anyway">Import anyway</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button type="button" className="secondary-action" onClick={() => setImportOpen(false)}>Cancel</button>
                <button
                  type="button"
                  className="primary-action"
                  disabled={importBusy || previewHeaders.length === 0 || (newCount === 0 && duplicatePolicy === "skip")}
                  onClick={executeImport}
                >
                  {importBusy ? "Importing…" : `Confirm Import (${duplicatePolicy === "create_anyway" ? newCount + dupCount : newCount} leads)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Lead Modal */}
      {addLeadOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.82)",
            zIndex: 120,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <form
            onSubmit={handleAddManualLead}
            style={{
              background: "#0c1720",
              border: "1px solid #1c3c4c",
              borderRadius: "12px",
              width: "100%",
              maxWidth: "560px",
              maxHeight: "90vh",
              overflowY: "auto",
              padding: "20px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <div>
                <span className="eyebrow">NEW LEAD RECORD</span>
                <h3 style={{ margin: "2px 0 0" }}>Add Prospect to CRM</h3>
              </div>
              <button type="button" className="icon-button" aria-label="Close add lead modal" onClick={() => setAddLeadOpen(false)}>
                <X size={16} />
              </button>
            </div>

            {newLeadError && (
              <div style={{ padding: "8px 10px", borderRadius: "6px", background: "rgba(251,113,133,0.12)", color: "#fda4af", fontSize: "12px", marginBottom: "10px" }}>
                {newLeadError}
              </div>
            )}

            <div style={{ display: "grid", gap: "10px" }}>
              <label className="form-field">
                <span>Business Name *</span>
                <input required value={newLeadForm.company} onChange={(e) => setNewLeadForm({ ...newLeadForm, company: e.target.value })} placeholder="e.g. Aura Physio Care" />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                <label className="form-field">
                  <span>Contact Person</span>
                  <input value={newLeadForm.contact} onChange={(e) => setNewLeadForm({ ...newLeadForm, contact: e.target.value })} placeholder="e.g. Dr. Patel" />
                </label>
                <label className="form-field">
                  <span>Phone Number *</span>
                  <input required value={newLeadForm.phone} onChange={(e) => setNewLeadForm({ ...newLeadForm, phone: e.target.value })} placeholder="9825012345" />
                </label>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                <label className="form-field">
                  <span>WhatsApp Number</span>
                  <input value={newLeadForm.whatsappNumber} onChange={(e) => setNewLeadForm({ ...newLeadForm, whatsappNumber: e.target.value })} placeholder="Same as phone if blank" />
                </label>
                <label className="form-field">
                  <span>Email</span>
                  <input type="email" value={newLeadForm.email} onChange={(e) => setNewLeadForm({ ...newLeadForm, email: e.target.value })} placeholder="clinic@example.com" />
                </label>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                <label className="form-field">
                  <span>Category</span>
                  <input value={newLeadForm.category} onChange={(e) => setNewLeadForm({ ...newLeadForm, category: e.target.value })} />
                </label>
                <label className="form-field">
                  <span>Location</span>
                  <input value={newLeadForm.city} onChange={(e) => setNewLeadForm({ ...newLeadForm, city: e.target.value })} />
                </label>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" }}>
                <label className="form-field">
                  <span>Priority</span>
                  <select value={newLeadForm.priority} onChange={(e) => setNewLeadForm({ ...newLeadForm, priority: e.target.value as any })}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Deal Value (₹)</span>
                  <input type="number" value={newLeadForm.value} onChange={(e) => setNewLeadForm({ ...newLeadForm, value: Number(e.target.value) })} />
                </label>
                <label className="form-field">
                  <span>Tags (comma sep.)</span>
                  <input value={newLeadForm.tags} onChange={(e) => setNewLeadForm({ ...newLeadForm, tags: e.target.value })} placeholder="clinic, ahmedabad" />
                </label>
              </div>
              <label className="form-field">
                <span>Website</span>
                <input value={newLeadForm.website} onChange={(e) => setNewLeadForm({ ...newLeadForm, website: e.target.value })} placeholder="https://..." />
              </label>
              <label className="form-field">
                <span>Notes</span>
                <textarea rows={2} value={newLeadForm.notes} onChange={(e) => setNewLeadForm({ ...newLeadForm, notes: e.target.value })} />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "6px" }}>
                <button type="button" className="secondary-action" onClick={() => setAddLeadOpen(false)}>Cancel</button>
                <button type="submit" className="primary-action">Save Lead</button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. LEAD DETAILS (Edit, Delete, Follow-ups, Activity Timeline, Pitch, Objections)
// ─────────────────────────────────────────────────────────────────────────────
export function LeadDetailsWorkspace(props: RevenueWorkspaceProps) {
  const {
    data,
    selectedRecord,
    onNavigate,
    onUpdateLead,
    onDeleteLead,
    onDispatchStateAction,
    setSelectedOutreachLeadIds,
  } = props

  const lead = data.leads.find((l) => l.id === selectedRecord) || data.leads[0]
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<Partial<Lead>>({})
  const [selectedObjection, setSelectedObjection] = useState<ObjectionCategory>("ALREADY_HAVE_AGENCY")
  const [copiedPitch, setCopiedPitch] = useState(false)
  const [copiedScript, setCopiedScript] = useState(false)
  const [notice, setNotice] = useState("")

  // Follow-up form
  const [fuDate, setFuDate] = useState(() => new Date(Date.now() + 2 * 86400000).toISOString().split("T")[0])
  const [fuReason, setFuReason] = useState("")
  const [fuPriority, setFuPriority] = useState<"low" | "medium" | "high" | "urgent">("high")
  const [fuNextAction, setFuNextAction] = useState("")

  if (!lead) {
    return (
      <div className="purpose-page">
        <Heading eyebrow="REVENUE / LEAD DOSSIER" title="No Lead Selected" detail="Import or add a lead in Lead CRM first." />
        <Card>
          <button type="button" className="primary-action" onClick={() => onNavigate("Revenue", "Lead CRM")}>
            Go to Lead CRM
          </button>
        </Card>
      </div>
    )
  }

  const startEdit = () => {
    setForm({
      company: lead.company,
      contact: lead.contact,
      phone: lead.phone,
      whatsappNumber: lead.whatsappNumber || lead.phone,
      email: lead.email || "",
      website: lead.website || "",
      category: lead.category || "",
      city: lead.city || "",
      source: lead.source || "",
      stage: stageBackendToDisplay(lead.stage),
      priority: lead.priority || "medium",
      value: lead.value || 0,
      owner: lead.owner || "Shlok Pandya",
      notes: lead.notes || "",
      tags: lead.tags || [],
    })
    setEditing(true)
  }

  const saveEdit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.company?.trim()) return
    onUpdateLead?.(lead.id, { ...form, updated: new Date().toISOString() })
    onDispatchStateAction?.({
      type: "add-activity",
      activity: {
        id: newUuid(),
        recordId: lead.id,
        agentId: "agent-operator",
        action: "updated lead details",
        detail: `${form.company} · stage ${form.stage}`,
        timestamp: new Date().toISOString(),
      },
    })
    setEditing(false)
    setNotice("Lead record saved.")
  }

  const handleDelete = () => {
    if (!window.confirm(`Delete "${lead.company}" from THALOS CRM? This removes its local lead record.`)) return
    onDeleteLead?.(lead.id)
    onNavigate("Revenue", "Lead CRM")
  }

  const handleScheduleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!fuDate || !fuReason.trim()) return
    const fuId = newUuid()
    const taskId = newUuid()
    const linkedTask = {
      id: taskId,
      title: `Follow-up (${lead.company}): ${fuReason.trim()}`,
      projectId: data.projects[0]?.id || "project-crm",
      agentId: "agent-hunter",
      assignee: "You",
      priority: fuPriority === "urgent" || fuPriority === "high" ? ("Urgent" as const) : ("Normal" as const),
      status: "Open" as const,
      due: fuDate,
      description: fuNextAction.trim() || fuReason.trim(),
    }
    const followUp: FollowUpRecord = {
      id: fuId,
      entityType: "lead",
      entityId: lead.id,
      dueDate: fuDate,
      reminderNote: fuReason.trim(),
      reason: fuReason.trim(),
      priority: fuPriority,
      status: isOverdueDate(fuDate, "pending") ? "overdue" : "pending",
      nextAction: fuNextAction.trim() || undefined,
      assignedAgent: "hunter",
      taskId,
      createdAt: new Date().toISOString(),
    }
    onDispatchStateAction?.({ type: "add-follow-up", followUp, linkedTask })
    onDispatchStateAction?.({
      type: "add-activity",
      activity: {
        id: newUuid(),
        recordId: lead.id,
        agentId: "agent-hunter",
        action: "scheduled follow-up",
        detail: `${fuDate} · ${fuReason.trim()}`,
        timestamp: new Date().toISOString(),
      },
    })
    scheduleFollowUpApi({
      entity_type: "lead",
      entity_id: lead.id,
      due_date: fuDate,
      reminder_note: fuReason.trim(),
      reason: fuReason.trim(),
      priority: fuPriority,
      next_action: fuNextAction.trim() || undefined,
    }).catch(() => {})

    setFuReason("")
    setFuNextAction("")
    setNotice(`Follow-up scheduled for ${fuDate} and synced to My priorities.`)
  }

  const leadMessages = (data.outreachMessages || []).filter((m) => m.leadId === lead.id)
  const leadFollowUps = (data.followUps || []).filter((f) => f.entityId === lead.id)
  const leadActivities = (data.activities || []).filter((a) => a.recordId === lead.id)
  const pitch = buildHinglishWhatsAppPitch(lead)
  const objectionScript = getPersonalizedObjectionScript(selectedObjection, lead.company)

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="REVENUE / LEAD DOSSIER"
        title={lead.company}
        detail={`${lead.contact} · ${lead.city || "Ahmedabad"} · ${lead.category || "Commercial"} · ${money(lead.value)}`}
        action={
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {lead.phone && (
              <a href={`tel:${lead.phone}`} className="secondary-action" style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <Phone size={14} /> Call
              </a>
            )}
            <button
              type="button"
              className="primary-action"
              onClick={() => {
                setSelectedOutreachLeadIds([lead.id])
                onNavigate("Revenue", "Outreach studio")
              }}
              style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <Send size={14} /> Compose Outreach
            </button>
            <button type="button" className="secondary-action" onClick={startEdit}>
              Edit Lead
            </button>
            <button type="button" className="danger-action" onClick={handleDelete}>
              <Trash2 size={14} /> Delete
            </button>
          </div>
        }
      />

      {notice && (
        <div style={{ padding: "8px 12px", borderRadius: "8px", background: "rgba(84,217,199,0.12)", color: "#54d9c7", fontSize: "12px" }}>
          {notice}
        </div>
      )}

      {editing && (
        <Card>
          <form onSubmit={saveEdit} style={{ display: "grid", gap: "10px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3>Edit Lead Record</h3>
              <button type="button" className="icon-button" onClick={() => setEditing(false)}><X size={16} /></button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "8px" }}>
              <label className="form-field"><span>Business Name *</span><input required value={form.company || ""} onChange={(e) => setForm({ ...form, company: e.target.value })} /></label>
              <label className="form-field"><span>Contact Person</span><input value={form.contact || ""} onChange={(e) => setForm({ ...form, contact: e.target.value })} /></label>
              <label className="form-field"><span>Phone</span><input value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label className="form-field"><span>WhatsApp Number</span><input value={form.whatsappNumber || ""} onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })} /></label>
              <label className="form-field"><span>Email</span><input value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              <label className="form-field"><span>Website</span><input value={form.website || ""} onChange={(e) => setForm({ ...form, website: e.target.value })} /></label>
              <label className="form-field"><span>Category</span><input value={form.category || ""} onChange={(e) => setForm({ ...form, category: e.target.value })} /></label>
              <label className="form-field"><span>Location</span><input value={form.city || ""} onChange={(e) => setForm({ ...form, city: e.target.value })} /></label>
              <label className="form-field">
                <span>Stage</span>
                <select value={form.stage || "New"} onChange={(e) => setForm({ ...form, stage: e.target.value })}>
                  {PIPELINE_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
              </label>
              <label className="form-field">
                <span>Priority</span>
                <select value={form.priority || "medium"} onChange={(e) => setForm({ ...form, priority: e.target.value as any })}>
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
                </select>
              </label>
              <label className="form-field"><span>Owner</span><input value={form.owner || ""} onChange={(e) => setForm({ ...form, owner: e.target.value })} /></label>
              <label className="form-field"><span>Value (₹)</span><input type="number" value={form.value ?? 0} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} /></label>
            </div>
            <label className="form-field">
              <span>Tags (comma separated)</span>
              <input value={(form.tags || []).join(", ")} onChange={(e) => setForm({ ...form, tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} />
            </label>
            <label className="form-field"><span>Notes</span><textarea rows={2} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" className="secondary-action" onClick={() => setEditing(false)}>Cancel</button>
              <button type="submit" className="primary-action">Save Changes</button>
            </div>
          </form>
        </Card>
      )}

      <div className="content-columns">
        {/* Triage + Metadata + Stage */}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="eyebrow">CRM RECORD & TRIAGE</span>
            <span style={{ fontSize: "11px", fontWeight: 700, padding: "3px 8px", borderRadius: "4px", background: tierColors(lead.tier).bg, color: tierColors(lead.tier).fg }}>
              TIER {lead.tier || "B"} · SCORE {lead.fitScore ?? 75}/100
            </span>
          </div>
          <div style={{ display: "grid", gap: "4px", fontSize: "12px", color: "#b9cad2", margin: "10px 0" }}>
            <div><b>Phone:</b> {lead.phone || "—"} · <b>WhatsApp:</b> {lead.whatsappNumber || lead.phone || "—"}</div>
            <div><b>Email:</b> {lead.email || "—"} · <b>Website:</b> {lead.website || "None"}</div>
            <div><b>Source:</b> {lead.source} · <b>Priority:</b> {(lead.priority || "medium").toUpperCase()} · <b>Owner:</b> {lead.owner || "Shlok Pandya"}</div>
            <div><b>Last Contacted:</b> {lead.lastContactedAt ? new Date(lead.lastContactedAt).toLocaleString("en-IN") : "Not yet"}</div>
            <div><b>Next Follow-up:</b> {lead.nextFollowUpDate || "Not scheduled"} {lead.nextAction ? `(${lead.nextAction})` : ""}</div>
            {lead.notes && <div style={{ marginTop: "4px", color: "#d7e5ea" }}><b>Notes:</b> {lead.notes}</div>}
          </div>

          <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "8px" }}>
            <span style={{ fontSize: "11px", color: "#8daab9" }}>Pipeline Stage:</span>
            <select
              aria-label="Lead pipeline stage"
              value={stageBackendToDisplay(lead.stage)}
              onChange={(e) => {
                onUpdateLead?.(lead.id, { stage: e.target.value })
                onDispatchStateAction?.({
                  type: "add-activity",
                  activity: {
                    id: newUuid(),
                    recordId: lead.id,
                    agentId: "agent-operator",
                    action: `stage changed to ${e.target.value}`,
                    detail: lead.company,
                    timestamp: new Date().toISOString(),
                  },
                })
              }}
              style={{ background: "#0a1822", border: "1px solid #25414f", color: "#d9e8ed", borderRadius: "6px", padding: "5px 10px", fontSize: "12px" }}
            >
              {PIPELINE_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
            </select>
          </div>
        </Card>

        {/* Follow-up Scheduler */}
        <Card>
          <span className="eyebrow">FOLLOW-UP WORKFLOW</span>
          <h3 style={{ margin: "4px 0 8px" }}>Schedule & Track Next Action</h3>
          <form onSubmit={handleScheduleFollowUp} style={{ display: "grid", gap: "8px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
              <label className="form-field">
                <span>Follow-up Date *</span>
                <input type="date" required value={fuDate} onChange={(e) => setFuDate(e.target.value)} />
              </label>
              <label className="form-field">
                <span>Priority</span>
                <select value={fuPriority} onChange={(e) => setFuPriority(e.target.value as any)}>
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
                </select>
              </label>
            </div>
            <label className="form-field">
              <span>Follow-up Reason *</span>
              <input required value={fuReason} onChange={(e) => setFuReason(e.target.value)} placeholder="e.g. Call doctor about clinic flyer & website speed audit" />
            </label>
            <label className="form-field">
              <span>Next Action</span>
              <input value={fuNextAction} onChange={(e) => setFuNextAction(e.target.value)} placeholder="e.g. Send 1-page proposal if interested" />
            </label>
            <button type="submit" className="primary-action" style={{ fontSize: "11px" }}>
              <Calendar size={13} style={{ marginRight: 5 }} /> Schedule Follow-up
            </button>
          </form>

          {leadFollowUps.length > 0 && (
            <div style={{ display: "grid", gap: "6px", marginTop: "12px" }}>
              {leadFollowUps.map((f) => {
                const overdue = isOverdueDate(f.dueDate, f.status)
                return (
                  <div key={f.id} className="linked-row static-row" style={{ borderColor: overdue ? "#fb718566" : undefined }}>
                    <span>
                      <b>{f.reminderNote}</b>
                      <small>
                        Due {f.dueDate} · {f.priority.toUpperCase()} {overdue ? "· OVERDUE" : ""}
                      </small>
                    </span>
                    {f.status !== "completed" ? (
                      <button
                        type="button"
                        className="secondary-action"
                        style={{ fontSize: "10px", padding: "3px 8px" }}
                        onClick={() => {
                          onDispatchStateAction?.({ type: "complete-follow-up", id: f.id })
                          completeFollowUpApi(f.id, "Completed from Lead Details").catch(() => {})
                        }}
                      >
                        Mark Done
                      </button>
                    ) : (
                      <span className="row-status">Completed</span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Unified Activity & Communication Timeline */}
      <Card>
        <div className="card-title">
          <div>
            <span className="eyebrow">ACTIVITY TIMELINE & COMMUNICATION HISTORY</span>
            <h3>Complete Interaction History</h3>
          </div>
          <button type="button" className="text-action" onClick={() => onNavigate("Revenue", "Communication centre")}>
            Open Communication Centre <ArrowRight size={13} />
          </button>
        </div>
        <div style={{ display: "grid", gap: "6px" }}>
          {leadMessages.map((m) => {
            const att = m.attachmentId ? (data.outreachAttachments || []).find((a) => a.id === m.attachmentId) : null
            return (
              <div key={m.id} className="linked-row static-row">
                <span>
                  <b>{m.channel.toUpperCase()} · {m.deliveryStatus === "user_confirmed_sent" ? "Confirmed Sent (Manual)" : m.deliveryStatus === "user_opened_chat" ? "WhatsApp Opened (Unconfirmed)" : m.status}</b>
                  <small style={{ display: "block" }}>
                    {m.renderedBody.slice(0, 140)}{m.renderedBody.length > 140 ? "…" : ""}
                    {att ? ` · Attachment: ${att.originalFilename}` : ""}
                    {m.responseStatus && m.responseStatus !== "none" ? ` · Response: ${m.responseStatus}` : ""}
                  </small>
                </span>
                <span className="row-status">{new Date(m.createdAt).toLocaleDateString("en-IN")}</span>
              </div>
            )
          })}
          {leadActivities.map((a) => (
            <div key={a.id} className="linked-row static-row">
              <span>
                <b>{a.action}</b>
                <small>{a.detail}</small>
              </span>
              <span className="row-status">{new Date(a.timestamp).toLocaleDateString("en-IN")}</span>
            </div>
          ))}
          {leadMessages.length === 0 && leadActivities.length === 0 && (
            <p style={{ fontSize: "12px", color: "#8daab9" }}>No communication or activity history recorded for this lead yet.</p>
          )}
        </div>
      </Card>

      {/* Pitch Preview & Objection Bank */}
      <div className="content-columns">
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="eyebrow">QUICK PITCH REFERENCE</span>
            <button
              type="button"
              className="secondary-action"
              style={{ fontSize: "10px", padding: "4px 8px" }}
              onClick={() => {
                navigator.clipboard.writeText(pitch)
                setCopiedPitch(true)
                setTimeout(() => setCopiedPitch(false), 2500)
              }}
            >
              {copiedPitch ? <Check size={12} /> : <Copy size={12} />} {copiedPitch ? "Copied" : "Copy Pitch"}
            </button>
          </div>
          <pre style={{ marginTop: "8px", whiteSpace: "pre-wrap", fontSize: "11px", color: "#d7e5ea", lineHeight: 1.55 }}>{pitch}</pre>
        </Card>

        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
            <span className="eyebrow">INDIAN B2B OBJECTION BANK</span>
            <button
              type="button"
              className="secondary-action"
              style={{ fontSize: "10px", padding: "4px 8px" }}
              onClick={() => {
                navigator.clipboard.writeText(objectionScript)
                setCopiedScript(true)
                setTimeout(() => setCopiedScript(false), 2500)
              }}
            >
              {copiedScript ? <Check size={12} /> : <Copy size={12} />} {copiedScript ? "Copied" : "Copy Script"}
            </button>
          </div>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
            {Object.keys(OBJECTION_BANK).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedObjection(key as ObjectionCategory)}
                className={selectedObjection === key ? "primary-action" : "secondary-action"}
                style={{ fontSize: "10px", padding: "4px 8px" }}
              >
                {OBJECTION_BANK[key as ObjectionCategory].title}
              </button>
            ))}
          </div>
          <div style={{ fontSize: "11px", color: "#54d9c7", whiteSpace: "pre-wrap" }}>{objectionScript}</div>
        </Card>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. SALES PIPELINE (Persisted Stage Transitions)
// ─────────────────────────────────────────────────────────────────────────────
export function SalesPipelineWorkspace(props: RevenueWorkspaceProps) {
  const { data, onUpdateLead, onSelectRecord, onNavigate, onDispatchStateAction } = props

  const moveStage = (lead: Lead, nextStage: string) => {
    onUpdateLead?.(lead.id, { stage: nextStage, updated: new Date().toISOString() })
    onDispatchStateAction?.({
      type: "add-activity",
      activity: {
        id: newUuid(),
        recordId: lead.id,
        agentId: "agent-operator",
        action: `moved pipeline stage to ${nextStage}`,
        detail: lead.company,
        timestamp: new Date().toISOString(),
      },
    })
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="REVENUE / PIPELINE"
        title="Sales Pipeline"
        detail="Track opportunity progression from New through Demo Scheduled, Proposal Sent, and Won / Lost."
      />

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: "10px",
          alignItems: "start",
        }}
      >
        {PIPELINE_STAGES.map((stageName, idx) => {
          const stageLeads = data.leads.filter((l) => stageBackendToDisplay(l.stage) === stageName)
          const stageTotal = stageLeads.reduce((s, l) => s + (l.value || 0), 0)

          return (
            <Card key={stageName}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #1b3445", paddingBottom: "8px", marginBottom: "8px" }}>
                <div>
                  <strong style={{ fontSize: "13px" }}>{stageName}</strong>
                  <div style={{ fontSize: "10px", color: "#8daab9" }}>{money(stageTotal)}</div>
                </div>
                <span className="count-badge">{stageLeads.length}</span>
              </div>

              <div style={{ display: "grid", gap: "8px" }}>
                {stageLeads.map((lead) => (
                  <div
                    key={lead.id}
                    style={{
                      padding: "10px",
                      borderRadius: "8px",
                      background: "rgba(255,255,255,0.02)",
                      border: "1px solid #1b3445",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectRecord(lead.id)
                        onNavigate("Revenue", "Lead details")
                      }}
                      style={{ background: "none", border: "none", textAlign: "left", padding: 0, cursor: "pointer", width: "100%" }}
                    >
                      <div style={{ fontWeight: 600, fontSize: "12px", color: "#edf8fc" }}>{lead.company}</div>
                      <div style={{ fontSize: "11px", color: "#8daab9" }}>{lead.contact} · {lead.city || "Ahmedabad"}</div>
                      <div style={{ fontSize: "11px", color: "#54d9c7", marginTop: "2px" }}>{money(lead.value)}</div>
                    </button>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "8px", paddingTop: "6px", borderTop: "1px solid #152b39" }}>
                      <button
                        type="button"
                        className="secondary-action"
                        style={{ padding: "2px 7px", fontSize: "11px" }}
                        disabled={idx === 0}
                        aria-label={`Move ${lead.company} back`}
                        onClick={() => moveStage(lead, PIPELINE_STAGES[idx - 1])}
                      >
                        <ArrowLeft size={11} />
                      </button>
                      <select
                        aria-label={`Stage for ${lead.company}`}
                        value={stageName}
                        onChange={(e) => moveStage(lead, e.target.value)}
                        style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "4px", fontSize: "10px", padding: "2px 4px" }}
                      >
                        {PIPELINE_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
                      </select>
                      <button
                        type="button"
                        className="secondary-action"
                        style={{ padding: "2px 7px", fontSize: "11px" }}
                        disabled={idx === PIPELINE_STAGES.length - 1}
                        aria-label={`Move ${lead.company} forward`}
                        onClick={() => moveStage(lead, PIPELINE_STAGES[idx + 1])}
                      >
                        <ArrowRight size={11} />
                      </button>
                    </div>
                  </div>
                ))}
                {stageLeads.length === 0 && (
                  <p style={{ fontSize: "11px", color: "#6c8696", textAlign: "center", padding: "12px 0" }}>
                    No leads in {stageName}
                  </p>
                )}
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. OUTREACH STUDIO (Campaigns, Message Composer, Variables, Flyer Attachments)
// ─────────────────────────────────────────────────────────────────────────────
export function OutreachStudioWorkspace(props: RevenueWorkspaceProps) {
  const {
    data,
    onNavigate,
    onDispatchStateAction,
    selectedOutreachLeadIds,
    setSelectedOutreachLeadIds,
  } = props

  const templates = data.messageTemplates || []
  const attachments = data.outreachAttachments || []

  // Campaign state
  const [campaignName, setCampaignName] = useState("Ahmedabad Clinic Outreach Sprint")
  const [campaignDesc, setCampaignDesc] = useState("Clinic flyer + personalized WhatsApp intro")
  const [channel, setChannel] = useState<"whatsapp" | "email">("whatsapp")
  const [scheduledFor, setScheduledFor] = useState("")

  // Lead filter inside Outreach Studio
  const [filterCategory, setFilterCategory] = useState("All")
  const [filterLocation, setFilterLocation] = useState("All")
  const [filterStatus, setFilterStatus] = useState("All")
  const [filterTag, setFilterTag] = useState("All")

  // Composer state
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(templates[0]?.id || "")
  const [templateCategoryFilter, setTemplateCategoryFilter] = useState<string>("All")
  const [subject, setSubject] = useState("Quick digital diagnostic for {{business_name}}")
  const [rawBody, setRawBody] = useState(
    templates[0]?.body ||
      "Namaste {{contact_name}}, Shlok here from Yugantar Growth in {{city}}. We prepared a short {{service_name}} diagnostic flyer for {{business_name}}."
  )
  const [serviceName, setServiceName] = useState("Digital Foundation & Patient Capture")
  const [previewIndex, setPreviewIndex] = useState(0)

  // Save new template state
  const [newTemplateName, setNewTemplateName] = useState("")
  const [newTemplateCategory, setNewTemplateCategory] = useState<MessageTemplate["category"]>("clinic_outreach")

  // Attachment state
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string | null>(attachments[0]?.id || null)
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [attachmentError, setAttachmentError] = useState("")

  // Feedback
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)
  const [copiedPreview, setCopiedPreview] = useState(false)

  const uniqueLocations = useMemo(
    () => Array.from(new Set(data.leads.map((l) => l.city).filter(Boolean) as string[])).sort(),
    [data.leads]
  )
  const uniqueCategories = useMemo(
    () => Array.from(new Set(data.leads.map((l) => l.category).filter(Boolean) as string[])).sort(),
    [data.leads]
  )
  const uniqueTags = useMemo(() => {
    const s = new Set<string>()
    data.leads.forEach((l) => (l.tags || []).forEach((t) => s.add(t)))
    return Array.from(s).sort()
  }, [data.leads])

  const filteredLeads = useMemo(() => {
    return data.leads.filter((l) => {
      if (filterCategory !== "All" && (l.category || "") !== filterCategory) return false
      if (filterLocation !== "All" && (l.city || "") !== filterLocation) return false
      if (filterStatus !== "All" && stageBackendToDisplay(l.stage) !== filterStatus) return false
      if (filterTag !== "All" && !(l.tags || []).includes(filterTag)) return false
      return true
    })
  }, [data.leads, filterCategory, filterLocation, filterStatus, filterTag])

  const selectedLeads = useMemo(
    () => data.leads.filter((l) => selectedOutreachLeadIds.includes(l.id)),
    [data.leads, selectedOutreachLeadIds]
  )

  const activePreviewLead = selectedLeads[Math.min(previewIndex, Math.max(0, selectedLeads.length - 1))] || filteredLeads[0]
  const renderedPreview = activePreviewLead
    ? renderMessageForLead(rawBody, activePreviewLead, { service_name: serviceName })
    : { renderedBody: rawBody, missingVariables: [], unknownVariables: [], charCount: rawBody.length }

  const selectedAttachment = attachments.find((a) => a.id === selectedAttachmentId) || null

  const filteredTemplates = templates.filter(
    (t) => templateCategoryFilter === "All" || t.category === templateCategoryFilter
  )

  const handleSelectTemplate = (id: string) => {
    setSelectedTemplateId(id)
    const tpl = templates.find((t) => t.id === id)
    if (tpl) {
      setRawBody(tpl.body)
      if (tpl.subject) setSubject(tpl.subject)
    }
  }

  const handleSaveAsTemplate = async () => {
    if (!newTemplateName.trim() || !rawBody.trim()) {
      setNotice({ type: "err", text: "Provide a template name and message body." })
      return
    }
    const localTpl: MessageTemplate = {
      id: newUuid(),
      name: newTemplateName.trim(),
      category: newTemplateCategory,
      channel,
      subject: channel === "email" ? subject : undefined,
      body: rawBody,
      variables: Array.from(new Set((rawBody.match(/\{\{([a-zA-Z0-9_]+)\}\}/g) || []).map((x) => x.replace(/\{|\}/g, "")))),
      isSystem: false,
    }
    try {
      const res = await createOutreachTemplate({
        name: localTpl.name,
        category: localTpl.category,
        channel: localTpl.channel,
        subject: localTpl.subject || undefined,
        body: localTpl.body,
      })
      if (res?.template?.id) localTpl.id = res.template.id
    } catch {
      // Keep local template persisted in state
    }
    onDispatchStateAction?.({ type: "add-template", template: localTpl })
    setSelectedTemplateId(localTpl.id)
    setNewTemplateName("")
    setNotice({ type: "ok", text: `Saved template "${localTpl.name}".` })
  }

  const handleAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    setAttachmentError("")

    const check = validateAttachmentFile(file)
    if (!check.valid) {
      setAttachmentError(check.error || "Invalid file")
      return
    }

    setUploadingAttachment(true)
    try {
      const previewUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ""))
        reader.readAsDataURL(file)
      })

      let savedId = newUuid()
      try {
        const res = await uploadOutreachAttachment(file, file.type === "application/pdf" ? "document" : "flyer")
        if (res?.attachment?.id) {
          savedId = res.attachment.id
        }
      } catch {
        // Offline / placeholder DB fallback retains validated preview in state
      }

      const newAtt: OutreachAttachment = {
        id: savedId,
        originalFilename: file.name,
        mimeType: file.type || "image/png",
        fileSizeBytes: file.size,
        category: file.type === "application/pdf" ? "document" : "flyer",
        previewUrl,
        createdAt: new Date().toISOString(),
      }
      onDispatchStateAction?.({ type: "add-attachment", attachment: newAtt })
      setSelectedAttachmentId(newAtt.id)
      setNotice({ type: "ok", text: `Attached "${file.name}" (${Math.round(file.size / 1024)} KB).` })
    } catch (err: any) {
      setAttachmentError(err.message || "Upload failed")
    } finally {
      setUploadingAttachment(false)
    }
  }

  const handleCreateAndCompose = async (submitForApproval: boolean) => {
    setNotice(null)
    if (!campaignName.trim()) {
      setNotice({ type: "err", text: "Enter a campaign name." })
      return
    }
    if (selectedLeads.length === 0) {
      setNotice({ type: "err", text: "Select at least one lead recipient." })
      return
    }
    if (!rawBody.trim()) {
      setNotice({ type: "err", text: "Message body cannot be empty." })
      return
    }

    const blockedLeads = selectedLeads
      .map((l) => ({
        lead: l,
        res: renderMessageForLead(rawBody, l, { service_name: serviceName }),
      }))
      .filter((item) => item.res.missingVariables.length > 0)

    if (submitForApproval && blockedLeads.length > 0) {
      const first = blockedLeads[0]
      setNotice({
        type: "err",
        text: `Cannot submit for approval: ${blockedLeads.length} lead(s) have unresolved variables (e.g. ${first.lead.company} missing: ${first.res.missingVariables.join(", ")}).`,
      })
      return
    }

    setBusy(true)
    try {
      let campaignId = newUuid()
      try {
        const cRes = await createOutreachCampaign({
          name: campaignName.trim(),
          description: campaignDesc.trim(),
          channel,
          template_id: selectedTemplateId || null,
          attachment_id: selectedAttachmentId || null,
          filters: { filterCategory, filterLocation, filterStatus, filterTag },
          recipient_lead_ids: selectedLeads.map((l) => l.id),
          scheduled_for: scheduledFor || null,
        })
        if (cRes?.campaign?.id) campaignId = cRes.campaign.id
      } catch {
        // Keep local campaign persisted when backend DB is placeholder
      }

      const localCampaign: Campaign = {
        id: campaignId,
        name: campaignName.trim(),
        description: campaignDesc.trim(),
        agentId: "agent-hunter",
        status: submitForApproval ? "pending_approval" : "draft",
        leadIds: selectedLeads.map((l) => l.id),
        channel,
        templateId: selectedTemplateId || null,
        attachmentId: selectedAttachmentId || null,
        recipientCount: selectedLeads.length,
        scheduledFor: scheduledFor || null,
        createdAt: new Date().toISOString(),
      }
      onDispatchStateAction?.({ type: "create-campaign", campaign: localCampaign })

      let composedMessages: OutreachMessage[] = []
      try {
        const apiRes = await composeOutreachMessages({
          lead_ids: selectedLeads.map((l) => l.id),
          raw_body: rawBody,
          subject: channel === "email" ? subject : undefined,
          channel,
          campaign_id: campaignId,
          template_id: selectedTemplateId || null,
          attachment_id: selectedAttachmentId || null,
          custom_variables: { service_name: serviceName },
          scheduled_for: scheduledFor || null,
          submit_for_approval: submitForApproval,
        })
        if (Array.isArray(apiRes?.messages) && apiRes.messages.length > 0) {
          composedMessages = apiRes.messages.map((m: any) => ({
            id: m.id,
            campaignId: m.campaign_id,
            leadId: m.lead_id,
            templateId: m.template_id,
            attachmentId: m.attachment_id,
            channel: m.channel,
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
            deliveryStatus: m.delivery_status || "not_sent",
            responseStatus: m.response_status || "none",
            createdAt: m.created_at,
          }))
        }
      } catch {
        // Build validated local outreach records if backend DB is placeholder
      }

      if (composedMessages.length === 0) {
        composedMessages = selectedLeads.map((l) => {
          const r = renderMessageForLead(rawBody, l, { service_name: serviceName })
          const phone = l.whatsappNumber || l.phone || ""
          const msgId = newUuid()
          const approvalId = submitForApproval ? newUuid() : null

          if (submitForApproval && approvalId) {
            onDispatchStateAction?.({
              type: "merge-backend-data",
              updates: {
                approvals: [
                  {
                    id: approvalId,
                    title: `${l.company} · ${channel.toUpperCase()} outreach`,
                    agentId: "agent-hunter",
                    action: `Approve ${channel.toUpperCase()} outreach for ${l.company}`,
                    reason: `Campaign: ${campaignName.trim()}`,
                    impact: selectedAttachment ? `Includes attachment: ${selectedAttachment.originalFilename}` : "Direct outreach message",
                    risk: "Medium · external communication",
                    context: r.renderedBody,
                    status: "Pending" as const,
                    created: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                  },
                  ...data.approvals,
                ],
              },
            })
          }

          return {
            id: msgId,
            campaignId,
            leadId: l.id,
            templateId: selectedTemplateId || null,
            attachmentId: selectedAttachmentId || null,
            channel,
            recipientPhone: phone,
            recipientEmail: l.email || null,
            subject: channel === "email" ? subject : null,
            rawBody,
            renderedBody: r.renderedBody,
            missingVariables: r.missingVariables,
            status: submitForApproval ? "pending_approval" : "draft",
            approvalId,
            waLink: phone ? buildWhatsAppClickToChatLink(phone, r.renderedBody) : null,
            scheduledFor: scheduledFor || null,
            deliveryStatus: "not_sent",
            responseStatus: "none",
            createdAt: new Date().toISOString(),
          }
        })
      }

      onDispatchStateAction?.({ type: "add-outreach-messages", messages: composedMessages })
      setNotice({
        type: "ok",
        text: submitForApproval
          ? `Campaign "${campaignName.trim()}" queued ${composedMessages.length} message(s) for approval. Open Communication Centre to approve and launch WhatsApp.`
          : `Saved ${composedMessages.length} draft message(s) under "${campaignName.trim()}".`,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="REVENUE / OUTREACH ENGINE"
        title="Outreach Studio"
        detail="Build campaigns, target segmented leads, compose personalized messages with {{variables}}, attach clinic flyers, and queue for approval."
        action={
          <button type="button" className="secondary-action" onClick={() => onNavigate("Revenue", "Communication centre")}>
            Communication Centre <ArrowRight size={14} />
          </button>
        }
      />

      {notice && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            fontSize: "12px",
            background: notice.type === "ok" ? "rgba(84,217,199,0.12)" : "rgba(251,113,133,0.12)",
            border: `1px solid ${notice.type === "ok" ? "#54d9c755" : "#fb718555"}`,
            color: notice.type === "ok" ? "#54d9c7" : "#fda4af",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>{notice.text}</span>
          {notice.type === "ok" && (
            <button type="button" className="primary-action" style={{ fontSize: "11px", padding: "4px 10px" }} onClick={() => onNavigate("Revenue", "Communication centre")}>
              Open Queue
            </button>
          )}
        </div>
      )}

      <div className="content-columns">
        {/* Left: Campaign & Recipient Selection */}
        <Card>
          <span className="eyebrow">STEP 1 · CAMPAIGN & RECIPIENTS</span>
          <h3 style={{ margin: "4px 0 10px" }}>Campaign Setup & Lead Targeting</h3>

          <div style={{ display: "grid", gap: "8px", marginBottom: "12px" }}>
            <label className="form-field">
              <span>Campaign Name *</span>
              <input value={campaignName} onChange={(e) => setCampaignName(e.target.value)} placeholder="e.g. Ahmedabad Clinic Flyer Push" />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
              <label className="form-field">
                <span>Channel</span>
                <select value={channel} onChange={(e) => setChannel(e.target.value as any)}>
                  <option value="whatsapp">WhatsApp (Click-to-Chat)</option>
                  <option value="email">Email (Approval Gated)</option>
                </select>
              </label>
              <label className="form-field">
                <span>Schedule (Optional)</span>
                <input type="datetime-local" value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} />
              </label>
            </div>
            <label className="form-field">
              <span>Campaign Note</span>
              <input value={campaignDesc} onChange={(e) => setCampaignDesc(e.target.value)} />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: "6px", marginBottom: "8px" }}>
            <select aria-label="Outreach category filter" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "5px", fontSize: "11px" }}>
              <option value="All">All Categories</option>
              {uniqueCategories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select aria-label="Outreach location filter" value={filterLocation} onChange={(e) => setFilterLocation(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "5px", fontSize: "11px" }}>
              <option value="All">All Locations</option>
              {uniqueLocations.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select aria-label="Outreach stage filter" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "5px", fontSize: "11px" }}>
              <option value="All">All Stages</option>
              {PIPELINE_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
            </select>
            {uniqueTags.length > 0 && (
              <select aria-label="Outreach tag filter" value={filterTag} onChange={(e) => setFilterTag(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "5px", fontSize: "11px" }}>
                <option value="All">All Tags</option>
                {uniqueTags.map((t) => <option key={t} value={t}>#{t}</option>)}
              </select>
            )}
          </div>

          <div style={{ display: "flex", gap: "6px", marginBottom: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="secondary-action" style={{ fontSize: "11px", padding: "4px 8px" }} onClick={() => setSelectedOutreachLeadIds(filteredLeads.map((l) => l.id))}>
              Select Filtered ({filteredLeads.length})
            </button>
            <button type="button" className="secondary-action" style={{ fontSize: "11px", padding: "4px 8px" }} onClick={() => setSelectedOutreachLeadIds([])}>
              Clear ({selectedLeads.length})
            </button>
            <span style={{ fontSize: "11px", color: "#54d9c7", marginLeft: "auto" }}>
              {selectedLeads.length} recipient(s) selected
            </span>
          </div>

          <div style={{ maxHeight: "260px", overflowY: "auto", display: "grid", gap: "5px" }}>
            {filteredLeads.map((l) => {
              const checked = selectedOutreachLeadIds.includes(l.id)
              return (
                <label
                  key={l.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "7px 10px",
                    borderRadius: "6px",
                    background: checked ? "rgba(84,217,199,0.08)" : "rgba(255,255,255,0.02)",
                    border: `1px solid ${checked ? "#54d9c766" : "#1b3445"}`,
                    cursor: "pointer",
                    fontSize: "12px",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setSelectedOutreachLeadIds(
                        checked
                          ? selectedOutreachLeadIds.filter((id) => id !== l.id)
                          : [...selectedOutreachLeadIds, l.id]
                      )
                    }}
                    style={{ accentColor: "#41d7e8" }}
                  />
                  <span style={{ flex: 1 }}>
                    <b>{l.company}</b> <small style={{ color: "#8daab9" }}>· {l.contact} · {l.city || "Ahmedabad"}</small>
                  </span>
                  <span style={{ fontSize: "10px", color: "#8daab9" }}>{l.whatsappNumber || l.phone || "No phone"}</span>
                </label>
              )
            })}
            {filteredLeads.length === 0 && (
              <p style={{ fontSize: "12px", color: "#8daab9", textAlign: "center", padding: "16px 0" }}>
                No leads match these filters. Import or add leads in Lead CRM first.
              </p>
            )}
          </div>
        </Card>

        {/* Right: Message Composer & Attachment */}
        <Card>
          <span className="eyebrow">STEP 2 · MESSAGE COMPOSER & FLYER ATTACHMENT</span>
          <h3 style={{ margin: "4px 0 10px" }}>Personalize, Attach & Preview</h3>

          {/* Template Picker */}
          <div style={{ display: "grid", gridTemplateColumns: "140px 1fr", gap: "8px", marginBottom: "8px" }}>
            <select aria-label="Template category" value={templateCategoryFilter} onChange={(e) => setTemplateCategoryFilter(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "6px", fontSize: "11px" }}>
              <option value="All">All Categories</option>
              <option value="clinic_outreach">Clinic Outreach</option>
              <option value="follow_up">Follow-up</option>
              <option value="demo_invite">Demo Invite</option>
              <option value="proposal_nudge">Proposal Nudge</option>
              <option value="custom">Custom</option>
            </select>
            <select aria-label="Message template" value={selectedTemplateId} onChange={(e) => handleSelectTemplate(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "6px", fontSize: "11px" }}>
              <option value="">— Select Template —</option>
              {filteredTemplates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.category})</option>)}
            </select>
          </div>

          {/* Variable Chips */}
          <div style={{ display: "flex", gap: "5px", flexWrap: "wrap", marginBottom: "8px" }}>
            {["business_name", "contact_name", "city", "service_name", "industry", "phone"].map((v) => (
              <button
                key={v}
                type="button"
                className="secondary-action"
                style={{ fontSize: "10px", padding: "3px 7px" }}
                onClick={() => setRawBody((prev) => `${prev}${prev.endsWith(" ") || prev === "" ? "" : " "}{{${v}}}`)}
              >
                + {`{{${v}}}`}
              </button>
            ))}
          </div>

          {channel === "email" && (
            <label className="form-field" style={{ marginBottom: "8px" }}>
              <span>Email Subject</span>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} />
            </label>
          )}

          <label className="form-field" style={{ marginBottom: "8px" }}>
            <span>Service Name (`{"{{service_name}}"}`)</span>
            <input value={serviceName} onChange={(e) => setServiceName(e.target.value)} />
          </label>

          <label className="form-field">
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Message Body *</span>
              <span style={{ fontSize: "10px", color: "#8daab9" }}>{rawBody.length} chars (raw) · {renderedPreview.charCount} chars (preview)</span>
            </div>
            <textarea rows={4} value={rawBody} onChange={(e) => setRawBody(e.target.value)} />
          </label>

          {/* Save as Template row */}
          <div style={{ display: "flex", gap: "6px", marginTop: "8px", marginBottom: "12px" }}>
            <input
              placeholder="New template name…"
              value={newTemplateName}
              onChange={(e) => setNewTemplateName(e.target.value)}
              style={{ flex: 1, background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "5px 8px", fontSize: "11px" }}
            />
            <button type="button" className="secondary-action" style={{ fontSize: "11px", padding: "5px 10px" }} onClick={handleSaveAsTemplate}>
              Save Template
            </button>
          </div>

          {/* Flyer / Image / PDF Attachment Section */}
          <div style={{ padding: "10px", borderRadius: "8px", background: "rgba(255,255,255,0.02)", border: "1px solid #1c3846", marginBottom: "12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
              <span style={{ fontSize: "11px", fontWeight: 600 }}>
                <Paperclip size={13} style={{ display: "inline", marginRight: 4 }} /> Flyer Image / Document Attachment (JPG, PNG, WebP, PDF · Max 10MB)
              </span>
              <label className="secondary-action" style={{ fontSize: "11px", padding: "4px 10px", cursor: "pointer" }}>
                <Upload size={12} style={{ marginRight: 4 }} /> {uploadingAttachment ? "Uploading…" : "Upload Flyer"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                  style={{ display: "none" }}
                  onChange={handleAttachmentUpload}
                />
              </label>
            </div>

            {attachmentError && (
              <div style={{ fontSize: "11px", color: "#fda4af", marginTop: "6px" }}>{attachmentError}</div>
            )}

            {attachments.length > 0 && (
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "8px" }}>
                <button
                  type="button"
                  className={!selectedAttachmentId ? "primary-action" : "secondary-action"}
                  style={{ fontSize: "10px", padding: "3px 8px" }}
                  onClick={() => setSelectedAttachmentId(null)}
                >
                  No Attachment
                </button>
                {attachments.map((att) => (
                  <button
                    key={att.id}
                    type="button"
                    className={selectedAttachmentId === att.id ? "primary-action" : "secondary-action"}
                    style={{ fontSize: "10px", padding: "3px 8px" }}
                    onClick={() => setSelectedAttachmentId(att.id)}
                  >
                    {att.originalFilename}
                  </button>
                ))}
              </div>
            )}

            {selectedAttachment && (
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "8px", paddingTop: "8px", borderTop: "1px solid #172e3b" }}>
                {selectedAttachment.mimeType.startsWith("image/") && selectedAttachment.previewUrl ? (
                  <img
                    src={selectedAttachment.previewUrl}
                    alt={selectedAttachment.originalFilename}
                    style={{ width: "64px", height: "64px", objectFit: "cover", borderRadius: "6px", border: "1px solid #2b4c5e" }}
                  />
                ) : (
                  <span className="round-icon cyan"><FileText size={16} /></span>
                )}
                <div style={{ flex: 1, fontSize: "11px" }}>
                  <div><b>{selectedAttachment.originalFilename}</b></div>
                  <div style={{ color: "#8daab9" }}>{selectedAttachment.mimeType} · {Math.round(selectedAttachment.fileSizeBytes / 1024)} KB</div>
                </div>
                <button type="button" className="danger-action" style={{ fontSize: "10px", padding: "3px 8px" }} onClick={() => setSelectedAttachmentId(null)}>
                  Detach
                </button>
              </div>
            )}
          </div>

          {/* Live Per-Lead Preview */}
          {activePreviewLead && (
            <div style={{ padding: "10px", borderRadius: "8px", background: "rgba(10, 24, 34, 0.7)", border: "1px solid #1b3543", marginBottom: "12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                <span style={{ fontSize: "11px", color: "#54d9c7", fontWeight: 600 }}>
                  Live Preview: {activePreviewLead.company} ({activePreviewLead.contact})
                </span>
                <div style={{ display: "flex", gap: "4px" }}>
                  {selectedLeads.length > 1 && (
                    <>
                      <button type="button" className="secondary-action" style={{ fontSize: "10px", padding: "2px 6px" }} onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}>Prev</button>
                      <button type="button" className="secondary-action" style={{ fontSize: "10px", padding: "2px 6px" }} onClick={() => setPreviewIndex((i) => Math.min(selectedLeads.length - 1, i + 1))}>Next</button>
                    </>
                  )}
                  <button
                    type="button"
                    className="secondary-action"
                    style={{ fontSize: "10px", padding: "2px 8px" }}
                    onClick={() => {
                      navigator.clipboard.writeText(renderedPreview.renderedBody)
                      setCopiedPreview(true)
                      setTimeout(() => setCopiedPreview(false), 2000)
                    }}
                  >
                    {copiedPreview ? "Copied!" : "Copy"}
                  </button>
                </div>
              </div>
              <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: "12px", color: "#edf8fc", lineHeight: 1.5 }}>
                {renderedPreview.renderedBody}
              </pre>
              {renderedPreview.missingVariables.length > 0 && (
                <div style={{ marginTop: "8px", padding: "6px 8px", borderRadius: "6px", background: "rgba(251,113,133,0.12)", color: "#fda4af", fontSize: "11px" }}>
                  <AlertTriangle size={12} style={{ display: "inline", marginRight: 4 }} />
                  Missing/Unknown Variables: {renderedPreview.missingVariables.map((v) => `{{${v}}}`).join(", ")}
                </div>
              )}
            </div>
          )}

          {/* Composer Actions */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" }}>
            <button type="button" className="secondary-action" disabled={busy || selectedLeads.length === 0} onClick={() => handleCreateAndCompose(false)}>
              Save Draft ({selectedLeads.length})
            </button>
            <button type="button" className="primary-action" disabled={busy || selectedLeads.length === 0} onClick={() => handleCreateAndCompose(true)}>
              <ShieldCheck size={14} style={{ marginRight: 5 }} /> Submit for Approval ({selectedLeads.length})
            </button>
          </div>
        </Card>
      </div>

      {/* Existing Campaigns */}
      {data.campaigns.length > 0 && (
        <Card>
          <span className="eyebrow">ACTIVE & DRAFT CAMPAIGNS</span>
          <h3 style={{ margin: "4px 0 10px" }}>Outreach Campaigns</h3>
          <div style={{ display: "grid", gap: "6px" }}>
            {data.campaigns.map((c) => {
              const msgCount = (data.outreachMessages || []).filter((m) => m.campaignId === c.id).length
              return (
                <div key={c.id} className="linked-row static-row">
                  <span>
                    <b>{c.name}</b>
                    <small>{c.channel} · {msgCount || c.recipientCount || c.leadIds.length} recipient(s) · {c.description || "Outreach campaign"}</small>
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span className="row-status">{c.status}</span>
                    <button type="button" className="secondary-action" style={{ fontSize: "11px" }} onClick={() => onNavigate("Revenue", "Communication centre")}>
                      Inspect Queue
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. COMMUNICATION CENTRE (Approval, WhatsApp Click-to-Chat, Confirm, Replies, History)
// ─────────────────────────────────────────────────────────────────────────────
export function CommunicationCentreWorkspace(props: RevenueWorkspaceProps) {
  const { data, onNavigate, onSelectRecord, onUpdateLead, onDispatchStateAction } = props

  const [statusFilter, setStatusFilter] = useState("All")
  const [campaignFilter, setCampaignFilter] = useState("All")
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  // Response modal state
  const [responseMsgId, setResponseMsgId] = useState<string | null>(null)
  const [respStatus, setRespStatus] = useState<"interested" | "later" | "not_interested" | "wrong_number" | "opt_out" | "replied">("interested")
  const [respText, setRespText] = useState("")
  const [respNextAction, setRespNextAction] = useState("")
  const [respFollowUpDate, setRespFollowUpDate] = useState(() => new Date(Date.now() + 2 * 86400000).toISOString().split("T")[0])

  const messages = useMemo(() => {
    return (data.outreachMessages || []).filter((m) => {
      if (statusFilter !== "All" && m.status !== statusFilter) return false
      if (campaignFilter !== "All" && (m.campaignId || "") !== campaignFilter) return false
      return true
    })
  }, [data.outreachMessages, statusFilter, campaignFilter])

  const overdueFollowUps = useMemo(
    () => (data.followUps || []).filter((f) => isOverdueDate(f.dueDate, f.status)),
    [data.followUps]
  )
  const pendingFollowUps = useMemo(
    () => (data.followUps || []).filter((f) => f.status === "pending" || f.status === "overdue"),
    [data.followUps]
  )

  const handleApproveMessage = async (msg: OutreachMessage) => {
    if (msg.missingVariables && msg.missingVariables.length > 0) {
      setNotice({ type: "err", text: `Resolve missing variables first: ${msg.missingVariables.join(", ")}` })
      return
    }
    try {
      await approveOutreachMessageApi(msg.id)
    } catch {
      // Local sync fallback
    }
    onDispatchStateAction?.({
      type: "update-outreach-message",
      id: msg.id,
      updates: { status: msg.scheduledFor ? "scheduled" : "approved" },
    })
    if (msg.approvalId) {
      onDispatchStateAction?.({ type: "approval", id: msg.approvalId, status: "Approved" })
    }
    setNotice({ type: "ok", text: "Message approved. You may now open WhatsApp to send manually." })
  }

  const handleOpenWhatsApp = async (msg: OutreachMessage) => {
    const lead = data.leads.find((l) => l.id === msg.leadId)
    const waUrl = msg.waLink || buildWhatsAppClickToChatLink(msg.recipientPhone || lead?.phone || "", msg.renderedBody)
    if (!waUrl) {
      setNotice({ type: "err", text: "Lead does not have a valid WhatsApp phone number." })
      return
    }
    window.open(waUrl, "_blank", "noopener,noreferrer")
    try {
      await openOutreachWhatsAppApi(msg.id)
    } catch {
      // Local sync fallback
    }
    onDispatchStateAction?.({
      type: "update-outreach-message",
      id: msg.id,
      updates: {
        status: "link_opened",
        deliveryStatus: "user_opened_chat",
        openedAt: new Date().toISOString(),
        waLink: waUrl,
      },
    })
    onDispatchStateAction?.({
      type: "add-activity",
      activity: {
        id: newUuid(),
        recordId: msg.leadId,
        agentId: "agent-operator",
        action: "opened WhatsApp click-to-chat (awaiting manual send)",
        detail: lead?.company || msg.leadId,
        timestamp: new Date().toISOString(),
        channel: "whatsapp",
        attachmentId: msg.attachmentId,
        campaignId: msg.campaignId,
      },
    })
    setNotice({
      type: "ok",
      text: `Opened user-initiated WhatsApp chat for ${lead?.company || "lead"}. It is NOT marked sent until you confirm "Mark Contacted".`,
    })
  }

  const handleMarkContacted = async (msg: OutreachMessage) => {
    const lead = data.leads.find((l) => l.id === msg.leadId)
    if (!window.confirm(`Confirm you manually sent this message to ${lead?.company || "this lead"} in WhatsApp?`)) {
      return
    }
    try {
      await markOutreachContactedApi(msg.id, "Manual send confirmed in Communication Centre")
    } catch {
      // Local sync fallback
    }
    const now = new Date().toISOString()
    onDispatchStateAction?.({
      type: "update-outreach-message",
      id: msg.id,
      updates: {
        status: "dispatched_manual",
        deliveryStatus: "user_confirmed_sent",
        manualSentAt: now,
      },
    })
    if (lead) {
      const earlyStage = ["New", "new", "researching", "outreach_drafted"].includes(lead.stage)
      onUpdateLead?.(lead.id, {
        ...(earlyStage ? { stage: "Contacted" } : {}),
        lastContactedAt: now,
        lastOutreachStatus: "user_confirmed_sent",
      })
    }
    onDispatchStateAction?.({
      type: "add-activity",
      activity: {
        id: newUuid(),
        recordId: msg.leadId,
        agentId: "agent-operator",
        action: "confirmed manual outreach sent",
        detail: `${lead?.company || "Lead"}${msg.attachmentId ? " (with attachment)" : ""}`,
        timestamp: now,
        channel: msg.channel,
        attachmentId: msg.attachmentId,
        campaignId: msg.campaignId,
      },
    })
    setNotice({ type: "ok", text: `Marked ${lead?.company || "lead"} as Contacted.` })
  }

  const handleSaveResponse = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!responseMsgId) return
    const msg = (data.outreachMessages || []).find((m) => m.id === responseMsgId)
    if (!msg) return
    const lead = data.leads.find((l) => l.id === msg.leadId)

    try {
      await recordOutreachResponseApi(msg.id, {
        response_status: respStatus,
        response_text: respText,
        next_action: respNextAction,
        follow_up_date: respFollowUpDate || undefined,
        follow_up_reason: respNextAction || `Follow up on ${respStatus} response`,
      })
    } catch {
      // Local sync fallback
    }

    onDispatchStateAction?.({
      type: "update-outreach-message",
      id: msg.id,
      updates: {
        status: "replied",
        responseStatus: respStatus,
        responseText: respText,
        respondedAt: new Date().toISOString(),
        nextAction: respNextAction || undefined,
      },
    })

    if (lead) {
      const stageMap: Record<string, string> = {
        interested: "Interested",
        later: "Contacted",
        not_interested: "Lost",
        wrong_number: "Lost",
        opt_out: "Lost",
      }
      onUpdateLead?.(lead.id, {
        ...(stageMap[respStatus] ? { stage: stageMap[respStatus] } : {}),
        lastResponseStatus: respStatus,
        nextAction: respNextAction || lead.nextAction,
      })
    }

    if (respFollowUpDate && lead) {
      const fuId = newUuid()
      const taskId = newUuid()
      onDispatchStateAction?.({
        type: "add-follow-up",
        followUp: {
          id: fuId,
          entityType: "lead",
          entityId: lead.id,
          dueDate: respFollowUpDate,
          reminderNote: respNextAction || `Follow up on ${respStatus} reply`,
          reason: `Response: ${respStatus}`,
          priority: respStatus === "interested" ? "high" : "medium",
          status: isOverdueDate(respFollowUpDate, "pending") ? "overdue" : "pending",
          previousCommunicationId: msg.id,
          nextAction: respNextAction,
          assignedAgent: "hunter",
          taskId,
          createdAt: new Date().toISOString(),
        },
        linkedTask: {
          id: taskId,
          title: `Follow-up (${lead.company}): ${respNextAction || respStatus}`,
          projectId: data.projects[0]?.id || "project-crm",
          agentId: "agent-hunter",
          assignee: "You",
          priority: respStatus === "interested" ? "Urgent" : "Normal",
          status: "Open",
          due: respFollowUpDate,
          description: respText || respNextAction,
        },
      })
    }

    setResponseMsgId(null)
    setRespText("")
    setRespNextAction("")
    setNotice({ type: "ok", text: `Recorded "${respStatus}" response for ${lead?.company || "lead"}.` })
  }

  return (
    <div className="purpose-page">
      <Heading
        eyebrow="REVENUE / COMMUNICATION CENTRE"
        title="Outreach Dispatch & Communication History"
        detail="Approval-gated user-initiated WhatsApp click-to-chat, manual send confirmation, response tracking, and follow-up queue."
        action={
          <button type="button" className="primary-action" onClick={() => onNavigate("Revenue", "Outreach studio")}>
            <Plus size={14} /> New Campaign / Message
          </button>
        }
      />

      {notice && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            fontSize: "12px",
            background: notice.type === "ok" ? "rgba(84,217,199,0.12)" : "rgba(251,113,133,0.12)",
            border: `1px solid ${notice.type === "ok" ? "#54d9c755" : "#fb718555"}`,
            color: notice.type === "ok" ? "#54d9c7" : "#fda4af",
          }}
        >
          {notice.text}
        </div>
      )}

      {/* Overdue & Active Follow-ups */}
      {pendingFollowUps.length > 0 && (
        <Card>
          <div className="card-title">
            <div>
              <span className="eyebrow">FOLLOW-UP QUEUE ({overdueFollowUps.length} OVERDUE)</span>
              <h3>Scheduled Next Actions</h3>
            </div>
          </div>
          <div style={{ display: "grid", gap: "6px" }}>
            {pendingFollowUps.map((f) => {
              const lead = data.leads.find((l) => l.id === f.entityId)
              const overdue = isOverdueDate(f.dueDate, f.status)
              return (
                <div key={f.id} className="linked-row static-row" style={{ borderColor: overdue ? "#fb718588" : undefined }}>
                  <span>
                    <b>{lead?.company || "Lead"} · {f.reminderNote}</b>
                    <small>
                      Due {f.dueDate} · {f.priority.toUpperCase()} {overdue ? "· OVERDUE" : ""} {f.nextAction ? `· Next: ${f.nextAction}` : ""}
                    </small>
                  </span>
                  <div style={{ display: "flex", gap: "6px" }}>
                    {lead && (
                      <button
                        type="button"
                        className="secondary-action"
                        style={{ fontSize: "10px", padding: "3px 8px" }}
                        onClick={() => { onSelectRecord(lead.id); onNavigate("Revenue", "Lead details") }}
                      >
                        Open Lead
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary-action"
                      style={{ fontSize: "10px", padding: "3px 8px" }}
                      onClick={() => {
                        onDispatchStateAction?.({ type: "complete-follow-up", id: f.id })
                        completeFollowUpApi(f.id, "Completed in Communication Centre").catch(() => {})
                      }}
                    >
                      Complete
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* Filter Toolbar */}
      <Card>
        <div className="toolbar-row" style={{ flexWrap: "wrap", gap: "8px" }}>
          <select aria-label="Filter messages by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "6px 10px", fontSize: "12px" }}>
            <option value="All">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="pending_approval">Pending Approval</option>
            <option value="approved">Approved (Ready)</option>
            <option value="link_opened">WhatsApp Opened</option>
            <option value="dispatched_manual">Contacted (Confirmed)</option>
            <option value="replied">Replied</option>
          </select>
          <select aria-label="Filter messages by campaign" value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)} style={{ background: "#08141d", border: "1px solid #25414f", borderRadius: "6px", padding: "6px 10px", fontSize: "12px" }}>
            <option value="All">All Campaigns</option>
            {data.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <span style={{ fontSize: "12px", color: "#8daab9", marginLeft: "auto" }}>{messages.length} outreach record(s)</span>
        </div>

        <div style={{ display: "grid", gap: "10px" }}>
          {messages.map((m) => {
            const lead = data.leads.find((l) => l.id === m.leadId)
            const campaign = data.campaigns.find((c) => c.id === m.campaignId)
            const att = m.attachmentId ? (data.outreachAttachments || []).find((a) => a.id === m.attachmentId) : null
            const isApprovedOrLater = ["approved", "scheduled", "link_opened", "dispatched_manual", "replied"].includes(m.status)

            return (
              <article
                key={m.id}
                style={{
                  padding: "12px",
                  borderRadius: "10px",
                  background: "rgba(255,255,255,0.02)",
                  border: "1px solid #1b3445",
                  display: "grid",
                  gap: "8px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                  <div>
                    <button
                      type="button"
                      onClick={() => { if (lead) { onSelectRecord(lead.id); onNavigate("Revenue", "Lead details") } }}
                      style={{ background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
                    >
                      <strong style={{ fontSize: "13px", color: "#edf8fc" }}>
                        {lead?.company || "Lead"} ({lead?.contact || m.recipientPhone || "Contact"})
                      </strong>
                    </button>
                    <div style={{ fontSize: "11px", color: "#8daab9" }}>
                      {campaign ? `Campaign: ${campaign.name} · ` : ""}{m.channel.toUpperCase()} · {new Date(m.createdAt).toLocaleString("en-IN")}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <span className="row-status">{m.status}</span>
                    <span style={{ fontSize: "10px", padding: "3px 8px", borderRadius: "99px", background: "rgba(84,217,199,0.1)", color: "#54d9c7" }}>
                      Delivery: {m.deliveryStatus}
                    </span>
                    {m.responseStatus && m.responseStatus !== "none" && (
                      <span style={{ fontSize: "10px", padding: "3px 8px", borderRadius: "99px", background: "rgba(224,186,126,0.15)", color: "#e0ba7e" }}>
                        Reply: {m.responseStatus}
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ padding: "8px 10px", borderRadius: "6px", background: "rgba(8,20,29,0.7)", fontSize: "12px", color: "#dcebf2", whiteSpace: "pre-wrap" }}>
                  {m.renderedBody}
                </div>

                {att && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "11px", color: "#8daab9" }}>
                    {att.mimeType.startsWith("image/") && att.previewUrl && (
                      <img src={att.previewUrl} alt={att.originalFilename} style={{ width: "36px", height: "36px", objectFit: "cover", borderRadius: "4px" }} />
                    )}
                    <span>
                      <Paperclip size={12} style={{ display: "inline", marginRight: 4 }} />
                      Attachment: <b>{att.originalFilename}</b> (Attach/drop this flyer inside WhatsApp after opening chat)
                    </span>
                  </div>
                )}

                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                  {["draft", "pending_approval"].includes(m.status) && (
                    <button type="button" className="primary-action" style={{ fontSize: "11px", padding: "5px 10px" }} onClick={() => handleApproveMessage(m)}>
                      <ShieldCheck size={13} style={{ marginRight: 4 }} /> Approve
                    </button>
                  )}

                  {isApprovedOrLater && m.channel === "whatsapp" && (
                    <button type="button" className="primary-action" style={{ fontSize: "11px", padding: "5px 10px", background: "#1f8a70" }} onClick={() => handleOpenWhatsApp(m)}>
                      <MessageSquare size={13} style={{ marginRight: 4 }} /> Open WhatsApp
                    </button>
                  )}

                  {isApprovedOrLater && m.deliveryStatus !== "user_confirmed_sent" && (
                    <button type="button" className="secondary-action" style={{ fontSize: "11px", padding: "5px 10px" }} onClick={() => handleMarkContacted(m)}>
                      <CheckCircle2 size={13} style={{ marginRight: 4 }} /> Mark Contacted
                    </button>
                  )}

                  <button
                    type="button"
                    className="secondary-action"
                    style={{ fontSize: "11px", padding: "5px 10px" }}
                    onClick={() => {
                      navigator.clipboard.writeText(m.renderedBody)
                      setCopiedId(m.id)
                      setTimeout(() => setCopiedId(null), 2000)
                    }}
                  >
                    <Copy size={12} style={{ marginRight: 4 }} /> {copiedId === m.id ? "Copied!" : "Copy Message"}
                  </button>

                  <button
                    type="button"
                    className="secondary-action"
                    style={{ fontSize: "11px", padding: "5px 10px" }}
                    onClick={() => {
                      setResponseMsgId(m.id)
                      setRespText(m.responseText || "")
                      setRespNextAction(m.nextAction || "")
                    }}
                  >
                    Record Response & Follow-up
                  </button>
                </div>

                {responseMsgId === m.id && (
                  <form onSubmit={handleSaveResponse} style={{ padding: "10px", borderRadius: "8px", background: "rgba(0,0,0,0.3)", border: "1px solid #25414f", display: "grid", gap: "8px" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                      <label className="form-field">
                        <span>Response Status</span>
                        <select value={respStatus} onChange={(e) => setRespStatus(e.target.value as any)}>
                          <option value="interested">Interested</option>
                          <option value="later">Later / Callback</option>
                          <option value="replied">Replied (Neutral)</option>
                          <option value="not_interested">Not Interested</option>
                          <option value="wrong_number">Wrong Number</option>
                          <option value="opt_out">Opt Out</option>
                        </select>
                      </label>
                      <label className="form-field">
                        <span>Schedule Follow-up Date (Optional)</span>
                        <input type="date" value={respFollowUpDate} onChange={(e) => setRespFollowUpDate(e.target.value)} />
                      </label>
                    </div>
                    <label className="form-field">
                      <span>Prospect Response Summary</span>
                      <input value={respText} onChange={(e) => setRespText(e.target.value)} placeholder="What did the prospect say?" />
                    </label>
                    <label className="form-field">
                      <span>Next Action</span>
                      <input value={respNextAction} onChange={(e) => setRespNextAction(e.target.value)} placeholder="e.g. Share clinic demo slot on Thursday" />
                    </label>
                    <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                      <button type="button" className="secondary-action" onClick={() => setResponseMsgId(null)}>Cancel</button>
                      <button type="submit" className="primary-action">Save Response</button>
                    </div>
                  </form>
                )}
              </article>
            )
          })}

          {messages.length === 0 && (
            <div style={{ textAlign: "center", padding: "24px 0", color: "#8daab9" }}>
              <p>No outreach messages yet.</p>
              <button type="button" className="primary-action" onClick={() => onNavigate("Revenue", "Outreach studio")}>
                Compose First Outreach in Outreach Studio
              </button>
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. REVENUE OVERVIEW & REVENUE INTELLIGENCE
// ─────────────────────────────────────────────────────────────────────────────
export function RevenueOverviewWorkspace(props: RevenueWorkspaceProps) {
  const { workspace, data, onNavigate } = props
  const leadsCount = data.leads.length
  const qualifiedCount = data.leads.filter((l) => ["Qualified", "Demo Scheduled", "Proposal Sent", "Won"].includes(stageBackendToDisplay(l.stage)) || l.tier === "A").length
  const outreachCount = (data.outreachMessages || []).length
  const contactedCount = (data.outreachMessages || []).filter((m) => m.deliveryStatus === "user_confirmed_sent" || m.status === "replied").length
  const overdueFollowUps = (data.followUps || []).filter((f) => isOverdueDate(f.dueDate, f.status)).length
  const pipelineValue = data.leads.reduce((s, l) => s + (l.value || 0), 0)

  return (
    <div className="purpose-page">
      <Heading
        eyebrow={`REVENUE / ${workspace.toUpperCase()}`}
        title={workspace === "Overview" ? "Revenue Operations Overview" : "Revenue Intelligence"}
        detail="Live funnel counts, outreach execution, campaign activity, and follow-up telemetry derived from CRM records."
        action={
          <div style={{ display: "flex", gap: "8px" }}>
            <button type="button" className="secondary-action" onClick={() => onNavigate("Revenue", "Lead CRM")}>Open Lead CRM</button>
            <button type="button" className="primary-action" onClick={() => onNavigate("Revenue", "Outreach studio")}>Open Outreach Studio</button>
          </div>
        }
      />
      <div className="metric-row">
        <Card><span>Total Leads</span><strong>{leadsCount}</strong><small>{qualifiedCount} qualified / Tier A</small></Card>
        <Card><span>Pipeline Value</span><strong>{money(pipelineValue)}</strong><small>Across {data.leads.length} active records</small></Card>
        <Card><span>Outreach Messages</span><strong>{outreachCount}</strong><small>{contactedCount} confirmed sent / replied</small></Card>
        <Card><span>Overdue Follow-ups</span><strong>{overdueFollowUps}</strong><small>{data.campaigns.length} active/draft campaigns</small></Card>
      </div>
      <div className="content-columns">
        <Card>
          <div className="card-title">
            <h3>Stage Breakdown</h3>
            <button type="button" className="text-action" onClick={() => onNavigate("Revenue", "Sales pipeline")}>Pipeline Board <ArrowRight size={13} /></button>
          </div>
          <div style={{ display: "grid", gap: "6px" }}>
            {PIPELINE_STAGES.map((st) => {
              const count = data.leads.filter((l) => stageBackendToDisplay(l.stage) === st).length
              return (
                <div key={st} className="linked-row static-row">
                  <span><b>{st}</b></span>
                  <span className="row-status">{count}</span>
                </div>
              )
            })}
          </div>
        </Card>
        <Card>
          <div className="card-title">
            <h3>Recent Campaigns</h3>
            <button type="button" className="text-action" onClick={() => onNavigate("Revenue", "Communication centre")}>Communication Centre <ArrowRight size={13} /></button>
          </div>
          <div style={{ display: "grid", gap: "6px" }}>
            {data.campaigns.map((c) => (
              <div key={c.id} className="linked-row static-row">
                <span><b>{c.name}</b><small>{c.channel} · {c.recipientCount || c.leadIds.length} recipients</small></span>
                <span className="row-status">{c.status}</span>
              </div>
            ))}
            {data.campaigns.length === 0 && <p style={{ fontSize: "12px", color: "#8daab9" }}>No outreach campaigns created yet.</p>}
          </div>
        </Card>
      </div>
    </div>
  )
}
