// lib/csvParser.ts — Delimited Text Parser, Auto-Detect Column Mapper, Multi-Factor Deduplication, & CSV Exporter
import { cleanIndianPhone, triageLead } from "./leadTriageEngine";

export interface ParsedCsvLead {
  company: string;
  contact: string;
  phone: string;
  whatsappNumber?: string;
  email: string;
  website: string;
  city: string;
  category: string;
  source?: string;
  priority?: "low" | "medium" | "high" | "urgent";
  tags?: string[];
  notes: string;
  value: number;
  stage: string;
  tier: "A" | "B" | "C" | "D";
  fitScore: number;
  triageReasons: string[];
}

export interface InvalidCsvRow {
  rowNumber: number;
  company: string;
  phone: string;
  errors: string[];
}

export interface DedupeReport {
  totalParsed: number;
  newLeads: ParsedCsvLead[];
  duplicates: Array<{ lead: ParsedCsvLead; reason: string; existingCompany?: string }>;
  invalidRows: InvalidCsvRow[];
}

export const MAPPABLE_LEAD_FIELDS: Array<{ value: string; label: string }> = [
  { value: "company", label: "Business Name *" },
  { value: "contact", label: "Contact Person" },
  { value: "phone", label: "Phone Number *" },
  { value: "whatsappNumber", label: "WhatsApp Number" },
  { value: "email", label: "Email" },
  { value: "website", label: "Website" },
  { value: "category", label: "Category / Industry" },
  { value: "city", label: "Location / City" },
  { value: "source", label: "Source" },
  { value: "stage", label: "Stage" },
  { value: "priority", label: "Priority" },
  { value: "value", label: "Deal Value (INR)" },
  { value: "tags", label: "Tags" },
  { value: "notes", label: "Notes" },
  { value: "ignore", label: "— Ignore Column —" },
];

export function parseDelimitedText(text: string, delimiter: string = ","): string[][] {
  const lines: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let insideQuote = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (insideQuote && nextChar === '"') {
        currentField += '"';
        i++;
      } else {
        insideQuote = !insideQuote;
      }
    } else if (char === delimiter && !insideQuote) {
      currentRow.push(currentField.trim());
      currentField = "";
    } else if ((char === "\r" || char === "\n") && !insideQuote) {
      if (char === "\r" && nextChar === "\n") i++;
      currentRow.push(currentField.trim());
      if (currentRow.some((f) => f.length > 0)) {
        lines.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else {
      currentField += char;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((f) => f.length > 0)) {
      lines.push(currentRow);
    }
  }

  return lines;
}

export function detectDelimiter(headerLine: string): string {
  const tabs = (headerLine.match(/\t/g) || []).length;
  const semicolons = (headerLine.match(/;/g) || []).length;
  const commas = (headerLine.match(/,/g) || []).length;
  if (tabs > commas && tabs > semicolons) return "\t";
  if (semicolons > commas && semicolons > tabs) return ";";
  return ",";
}

export function identifyColumnField(header: string): string | null {
  const h = header.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (h.includes("whatsapp") || h === "wa" || h === "wanumber") return "whatsappNumber";
  if (h.includes("email") || h.includes("mail")) return "email";
  if (h.includes("phone") || h.includes("mobile") || h.includes("tel") || h === "contactno" || h === "contactnumber") return "phone";
  if (h.includes("website") || h.includes("url") || h.includes("site") || h.includes("link") || h.includes("domain")) return "website";
  if (h.includes("city") || h.includes("town") || h.includes("location") || h.includes("area") || h.includes("address")) return "city";
  if (h.includes("category") || h.includes("industry") || h.includes("sector") || h.includes("niche")) return "category";
  if (h.includes("contact") || h.includes("person") || h.includes("founder") || h.includes("owner") || h.includes("doctor")) {
    if (!h.includes("company") && !h.includes("business") && !h.includes("firm") && !h.includes("clinic")) return "contact";
  }
  if (h.includes("company") || h.includes("business") || h.includes("clinic") || h.includes("firm") || h.includes("brand") || h.includes("title") || h === "name") return "company";
  if (h.includes("notes") || h.includes("comment") || h.includes("remark") || h.includes("desc")) return "notes";
  if (h.includes("value") || h.includes("budget") || h.includes("amount") || h.includes("deal")) return "value";
  if (h.includes("priority")) return "priority";
  if (h.includes("tag")) return "tags";
  if (h.includes("stage") || h.includes("status")) return "stage";
  if (h === "source" || h === "leadsource") return "source";
  return null;
}

export function getCSVPreview(rawContent: string, maxRows: number = 6): {
  headers: string[];
  previewRows: string[][];
  detectedMapping: Record<string, string>;
  totalRows: number;
} {
  if (!rawContent || !rawContent.trim()) {
    return { headers: [], previewRows: [], detectedMapping: {}, totalRows: 0 };
  }

  const delimiter = detectDelimiter(rawContent.split(/\r?\n/)[0] || "");
  const allRows = parseDelimitedText(rawContent.trim(), delimiter);
  if (allRows.length === 0) {
    return { headers: [], previewRows: [], detectedMapping: {}, totalRows: 0 };
  }

  const headers = allRows[0];
  const detectedMapping: Record<string, string> = {};

  headers.forEach((h) => {
    const id = identifyColumnField(h);
    if (id) detectedMapping[h] = id;
  });

  return {
    headers,
    previewRows: allRows.slice(1, maxRows + 1),
    detectedMapping,
    totalRows: Math.max(0, allRows.length - 1),
  };
}

export function parseAndTriageCSV(
  rawContent: string,
  existingLeads: Array<{ company: string; phone?: string; email?: string }>,
  customMapping?: Record<string, string>
): DedupeReport {
  if (!rawContent || !rawContent.trim()) {
    return { totalParsed: 0, newLeads: [], duplicates: [], invalidRows: [] };
  }

  const delimiter = detectDelimiter(rawContent.split(/\r?\n/)[0] || "");
  const rows = parseDelimitedText(rawContent.trim(), delimiter);
  if (rows.length < 2) {
    return { totalParsed: 0, newLeads: [], duplicates: [], invalidRows: [] };
  }

  const headers = rows[0];
  const colMap: Record<number, string> = {};

  headers.forEach((h, i) => {
    const field = customMapping?.[h] ?? identifyColumnField(h);
    if (field && field !== "ignore") colMap[i] = field;
  });

  const parsedLeads: ParsedCsvLead[] = [];
  const duplicates: Array<{ lead: ParsedCsvLead; reason: string; existingCompany?: string }> = [];
  const invalidRows: InvalidCsvRow[] = [];

  const existingPhoneMap = new Map<string, string>();
  existingLeads.forEach((l) => {
    const digits = (l.phone || "").replace(/[^0-9]/g, "");
    if (digits.length >= 10) existingPhoneMap.set(digits.slice(-10), l.company);
  });
  const existingCompanyMap = new Map<string, string>();
  existingLeads.forEach((l) => {
    if (l.company) existingCompanyMap.set(l.company.toLowerCase().trim(), l.company);
  });

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const item: Record<string, any> = {};

    headers.forEach((_, idx) => {
      const field = colMap[idx];
      if (field && !item[field]) {
        item[field] = row[idx] || "";
      }
    });

    const companyName = (item.company || "").trim();
    const rawPhone = (item.phone || item.whatsappNumber || "").trim();
    const cleanPhone = cleanIndianPhone(rawPhone);
    const numericPhone = cleanPhone.replace(/[^0-9]/g, "");
    const email = (item.email || "").trim().toLowerCase();

    const rowErrors: string[] = [];
    if (!companyName || companyName.length < 2) {
      rowErrors.push("Missing business name");
    }
    if (!numericPhone || numericPhone.length < 7 || numericPhone.length > 15) {
      rowErrors.push("Missing or invalid phone number (7-15 digits)");
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      rowErrors.push(`Invalid email: ${email}`);
    }

    if (rowErrors.length > 0) {
      invalidRows.push({
        rowNumber: r + 1,
        company: companyName || "(blank)",
        phone: rawPhone,
        errors: rowErrors,
      });
      continue;
    }

    const whatsappClean = item.whatsappNumber ? cleanIndianPhone(item.whatsappNumber) : cleanPhone;

    const triage = triageLead({
      company: companyName,
      contact: item.contact,
      phone: cleanPhone,
      website: item.website,
      city: item.city,
      category: item.category,
      notes: item.notes,
    });

    const valNumber = Number(String(item.value || "").replace(/[^0-9]/g, "")) || (triage.tier === "A" ? 25000 : triage.tier === "B" ? 15000 : 8000);
    const prioRaw = (item.priority || "medium").trim().toLowerCase();
    const priority = (["low", "medium", "high", "urgent"].includes(prioRaw) ? prioRaw : "medium") as "low" | "medium" | "high" | "urgent";
    const tags = item.tags
      ? String(item.tags).split(/[|,]/).map((t) => t.trim()).filter(Boolean)
      : [];

    const lead: ParsedCsvLead = {
      company: companyName,
      contact: item.contact || "Business Owner",
      phone: cleanPhone,
      whatsappNumber: whatsappClean,
      email,
      website: item.website || "",
      city: item.city || "Ahmedabad",
      category: item.category || "General Commercial",
      source: item.source || "CSV Import",
      priority,
      tags,
      notes: item.notes || "",
      value: valNumber,
      stage: item.stage || "New",
      tier: triage.tier,
      fitScore: triage.fitScore,
      triageReasons: triage.reasons,
    };

    const phoneKey = numericPhone.slice(-10);
    let dupReason = "";
    let existingCompany: string | undefined;
    if (phoneKey.length >= 10 && existingPhoneMap.has(phoneKey)) {
      existingCompany = existingPhoneMap.get(phoneKey);
      dupReason = `Phone number ${cleanPhone} already exists (${existingCompany}).`;
    } else if (existingCompanyMap.has(companyName.toLowerCase())) {
      existingCompany = existingCompanyMap.get(companyName.toLowerCase());
      dupReason = `Business name '${companyName}' already exists in CRM.`;
    }

    if (dupReason) {
      duplicates.push({ lead, reason: dupReason, existingCompany });
    } else {
      parsedLeads.push(lead);
      if (phoneKey.length >= 10) existingPhoneMap.set(phoneKey, companyName);
      existingCompanyMap.set(companyName.toLowerCase(), companyName);
    }
  }

  return {
    totalParsed: parsedLeads.length + duplicates.length + invalidRows.length,
    newLeads: parsedLeads,
    duplicates,
    invalidRows,
  };
}

export function exportLeadsToCSV(leads: Array<Record<string, any>>): string {
  const headers = ["Company", "Contact", "Phone", "Email", "Website", "City", "Category", "Stage", "Value (INR)", "Tier", "Fit Score", "Notes"];
  const rows: string[] = [headers.join(",")];

  leads.forEach((l) => {
    const row = [
      `"${(l.company || "").replace(/"/g, '""')}"`,
      `"${(l.contact || "").replace(/"/g, '""')}"`,
      `"${(l.phone || "").replace(/"/g, '""')}"`,
      `"${(l.email || "").replace(/"/g, '""')}"`,
      `"${(l.website || "").replace(/"/g, '""')}"`,
      `"${(l.city || "").replace(/"/g, '""')}"`,
      `"${(l.category || "").replace(/"/g, '""')}"`,
      `"${(l.stage || "New").replace(/"/g, '""')}"`,
      `"${l.value || 0}"`,
      `"${l.tier || "B"}"`,
      `"${l.fitScore || 50}"`,
      `"${(l.notes || "").replace(/"/g, '""')}"`,
    ];
    rows.push(row.join(","));
  });

  return rows.join("\n");
}

export function triggerDownload(content: string, fileName: string, mimeType: string = "text/csv;charset=utf-8;"): void {
  const g = globalThis as Record<string, any>;
  if (!g.window || !g.document) return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = g.document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", fileName);
  g.document.body.appendChild(link);
  link.click();
  g.document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
