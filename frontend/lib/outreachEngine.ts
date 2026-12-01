// lib/outreachEngine.ts — Client-side Template Variable Rendering, Attachment Validation, & Truthful WhatsApp Helpers
import type { Lead } from "./thalos-data"
import { cleanIndianPhone } from "./leadTriageEngine"

export const PIPELINE_STAGES = [
  "New",
  "Contacted",
  "Interested",
  "Qualified",
  "Demo Scheduled",
  "Proposal Sent",
  "Won",
  "Lost",
] as const

export const SUPPORTED_TEMPLATE_VARIABLES = [
  "business_name",
  "contact_name",
  "city",
  "service_name",
  "phone",
  "whatsapp_number",
  "email",
  "website",
  "industry",
  "stage",
] as const

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const

export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024 // 10 MB

export function stageLabelToBackend(stage: string): string {
  const s = (stage || "new").trim().toLowerCase().replace(/\s+/g, "_")
  if (s === "proposal") return "proposal_sent"
  if (s === "discovery") return "researching"
  return s
}

export function stageBackendToDisplay(stage: string): string {
  const map: Record<string, string> = {
    new: "New",
    researching: "New",
    outreach_drafted: "New",
    contacted: "Contacted",
    interested: "Interested",
    follow_up: "Contacted",
    qualified: "Qualified",
    demo_scheduled: "Demo Scheduled",
    proposal_sent: "Proposal Sent",
    proposal: "Proposal Sent",
    negotiating: "Proposal Sent",
    won: "Won",
    lost: "Lost",
    unqualified: "Lost",
  }
  return map[(stage || "").toLowerCase()] || stage || "New"
}

export function extractTemplateVariables(body: string): string[] {
  const matches = body.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)
  const set = new Set<string>()
  for (const m of matches) {
    if (m[1]) set.add(m[1])
  }
  return Array.from(set)
}

export function renderMessageForLead(
  rawBody: string,
  lead: Partial<Lead>,
  customVars: Record<string, string> = {}
): {
  renderedBody: string
  missingVariables: string[]
  unknownVariables: string[]
  charCount: number
} {
  const used = extractTemplateVariables(rawBody)
  const missingVariables: string[] = []
  const unknownVariables: string[] = []

  const lookup: Record<string, string> = {
    business_name: (lead.company || "").trim(),
    contact_name: (lead.contact || "").trim(),
    city: (lead.city || "").trim(),
    service_name: (customVars.service_name || lead.category || "").trim(),
    phone: (lead.phone || "").trim(),
    whatsapp_number: (lead.whatsappNumber || lead.phone || "").trim(),
    email: (lead.email || "").trim(),
    website: (lead.website || "").trim(),
    industry: (lead.category || "").trim(),
    stage: (lead.stage || "").trim(),
    ...customVars,
  }

  for (const v of used) {
    const isKnown =
      (SUPPORTED_TEMPLATE_VARIABLES as readonly string[]).includes(v) ||
      Object.prototype.hasOwnProperty.call(customVars, v)

    if (!isKnown) {
      unknownVariables.push(v)
      missingVariables.push(v)
      continue
    }
    if (!lookup[v] || !lookup[v].trim()) {
      missingVariables.push(v)
    }
  }

  const renderedBody = rawBody.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, v: string) => {
    const val = lookup[v]
    return val && val.trim() ? val.trim() : full
  })

  return {
    renderedBody,
    missingVariables: Array.from(new Set(missingVariables)),
    unknownVariables: Array.from(new Set(unknownVariables)),
    charCount: renderedBody.length,
  }
}

export function buildWhatsAppClickToChatLink(phone: string, message: string): string {
  const clean = cleanIndianPhone(phone || "").replace(/\D/g, "")
  if (clean.length < 10) return ""
  return `https://wa.me/${clean}?text=${encodeURIComponent((message || "").trim())}`
}

export function validateAttachmentFile(file: File): { valid: boolean; error?: string } {
  const lower = file.name.toLowerCase()
  const mimeAllowed = (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type)
  const extAllowed =
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".png") ||
    lower.endsWith(".webp") ||
    lower.endsWith(".pdf")

  if (!mimeAllowed && !extAllowed) {
    return {
      valid: false,
      error: `Unsupported file type (${file.type || file.name}). Only JPG/JPEG, PNG, WebP images and PDF documents are supported.`,
    }
  }
  if (file.size <= 0) {
    return { valid: false, error: "File is empty." }
  }
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      valid: false,
      error: `File exceeds the 10 MB limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`,
    }
  }
  return { valid: true }
}
