/**
 * Outreach Attachment Service
 * ─────────────────────────────────────────────────────────────
 * Securely validates, deduplicates, stores, and serves outreach
 * flyer images (JPG/JPEG, PNG, WebP) and supported documents (PDF).
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getSupabase } from '../lib/supabase.js';
import { audit } from '../lib/audit.js';

export const ALLOWED_ATTACHMENT_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const STORAGE_ROOT = path.resolve(process.cwd(), 'uploads', 'outreach_attachments');

export function sanitizeFilename(name: string): string {
  const base = path.basename(name || 'attachment');
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'attachment';
}

export function verifyMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (!buffer || buffer.length < 4) return false;

  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  return false;
}

export function validateAttachmentInput(params: {
  originalFilename: string;
  mimeType: string;
  buffer: Buffer;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!ALLOWED_ATTACHMENT_MIMES.includes(params.mimeType as any)) {
    errors.push(`Unsupported attachment type: ${params.mimeType}. Allowed: JPG/JPEG, PNG, WebP, PDF.`);
  }
  if (!params.buffer || params.buffer.length === 0) {
    errors.push('Uploaded file is empty.');
  } else if (params.buffer.length > MAX_ATTACHMENT_SIZE_BYTES) {
    errors.push(`File exceeds 10 MB limit (${(params.buffer.length / (1024 * 1024)).toFixed(2)} MB).`);
  }
  if (
    errors.length === 0 &&
    !verifyMagicBytes(params.buffer, params.mimeType)
  ) {
    errors.push(`File contents do not match declared type ${params.mimeType}.`);
  }

  return { valid: errors.length === 0, errors };
}

function resolveSafeAttachmentPath(workspaceId: string, storedFilename: string): string {
  const safeWorkspace = workspaceId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default';
  const safeFile = path.basename(storedFilename);
  const fullPath = path.resolve(STORAGE_ROOT, safeWorkspace, safeFile);
  if (!fullPath.startsWith(STORAGE_ROOT + path.sep) && fullPath !== STORAGE_ROOT) {
    throw new Error('Path traversal blocked');
  }
  return fullPath;
}

export class AttachmentService {
  async saveAttachment(params: {
    originalFilename: string;
    mimeType: string;
    buffer: Buffer;
    category?: 'flyer' | 'brochure' | 'document';
    workspaceId?: string;
    ownerId?: string;
    actor?: string;
  }): Promise<Record<string, unknown>> {
    const workspaceId = params.workspaceId ?? 'default';
    const ownerId = params.ownerId ?? 'owner';
    const actor = params.actor ?? 'founder';

    const validation = validateAttachmentInput(params);
    if (!validation.valid) {
      throw new Error(validation.errors.join(' '));
    }

    const checksum = crypto.createHash('sha256').update(params.buffer).digest('hex');
    const supabase = getSupabase();

    // Reuse existing attachment in same workspace if identical checksum exists
    const { data: existing } = await supabase
      .from('outreach_attachments')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('checksum_sha256', checksum)
      .maybeSingle();

    if (existing) {
      return existing as Record<string, unknown>;
    }

    const ext = MIME_EXTENSION_MAP[params.mimeType] || 'bin';
    const storedFilename = `${crypto.randomUUID()}.${ext}`;
    const safePath = resolveSafeAttachmentPath(workspaceId, storedFilename);
    fs.mkdirSync(path.dirname(safePath), { recursive: true });
    fs.writeFileSync(safePath, params.buffer);

    const relativeStoragePath = path.relative(STORAGE_ROOT, safePath).replace(/\\/g, '/');
    const sanitizedName = sanitizeFilename(params.originalFilename);
    const category = params.category ?? (params.mimeType === 'application/pdf' ? 'document' : 'flyer');

    const { data, error } = await supabase
      .from('outreach_attachments')
      .insert({
        owner_id: ownerId,
        workspace_id: workspaceId,
        filename: storedFilename,
        original_filename: sanitizedName,
        mime_type: params.mimeType,
        file_size_bytes: params.buffer.length,
        checksum_sha256: checksum,
        storage_path: relativeStoragePath,
        category,
        uploaded_by: actor,
      })
      .select()
      .single();

    if (error || !data) {
      // Clean up orphan file if DB insert fails
      try { fs.unlinkSync(safePath); } catch {}
      throw new Error(`saveAttachment failed: ${error?.message || 'database insert error'}`);
    }

    await audit({
      event_type: 'outreach.attachment_uploaded',
      entity_type: 'outreach_attachment',
      entity_id: data.id,
      actor,
      description: `Uploaded outreach attachment ${sanitizedName} (${params.mimeType}, ${params.buffer.length} bytes)`,
      metadata: { checksum_sha256: checksum, category, workspace_id: workspaceId },
    });

    return data as Record<string, unknown>;
  }

  async listAttachments(workspaceId = 'default'): Promise<Array<Record<string, unknown>>> {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('outreach_attachments')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new Error(`listAttachments failed: ${error.message}`);
    return (data ?? []) as Array<Record<string, unknown>>;
  }

  async getAttachment(attachmentId: string, workspaceId = 'default'): Promise<Record<string, unknown>> {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('outreach_attachments')
      .select('*')
      .eq('id', attachmentId)
      .eq('workspace_id', workspaceId)
      .single();

    if (error || !data) throw new Error(`Attachment not found: ${attachmentId}`);
    return data as Record<string, unknown>;
  }

  async readAttachmentFile(attachmentId: string, workspaceId = 'default'): Promise<{
    attachment: Record<string, unknown>;
    buffer: Buffer;
  }> {
    const attachment = await this.getAttachment(attachmentId, workspaceId);
    const fullPath = resolveSafeAttachmentPath(workspaceId, String(attachment.filename));
    if (!fs.existsSync(fullPath)) {
      throw new Error('Attachment file missing from storage');
    }
    const buffer = fs.readFileSync(fullPath);
    return { attachment, buffer };
  }

  async deleteAttachment(attachmentId: string, workspaceId = 'default', actor = 'founder'): Promise<void> {
    const attachment = await this.getAttachment(attachmentId, workspaceId);
    const supabase = getSupabase();
    const { error } = await supabase
      .from('outreach_attachments')
      .delete()
      .eq('id', attachmentId)
      .eq('workspace_id', workspaceId);
    if (error) throw new Error(`deleteAttachment failed: ${error.message}`);

    try {
      const fullPath = resolveSafeAttachmentPath(workspaceId, String(attachment.filename));
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // Non-fatal cleanup
    }

    await audit({
      event_type: 'outreach.attachment_deleted',
      entity_type: 'outreach_attachment',
      entity_id: attachmentId,
      actor,
      description: `Deleted outreach attachment ${attachment.original_filename}`,
    });
  }
}

export const attachmentService = new AttachmentService();
