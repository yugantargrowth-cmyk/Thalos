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
import { config, isSupabaseConfigured } from '../lib/config.js';
import { logger } from '../lib/logger.js';

export const OUTREACH_ATTACHMENTS_BUCKET = 'outreach-attachments';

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
    const safeWorkspace = workspaceId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default';
    const objectPath = `${safeWorkspace}/${storedFilename}`;
    const sanitizedName = sanitizeFilename(params.originalFilename);
    const category = params.category ?? (params.mimeType === 'application/pdf' ? 'document' : 'flyer');

    const storageClient = (supabase as unknown as { storage?: { from: (bucket: string) => any } }).storage;
    const canTrySupabaseStorage = isSupabaseConfigured() && typeof storageClient?.from === 'function';

    let storageProvider: 'supabase' | 'local' = 'local';
    let storageBucket: string | null = null;
    let relativeStoragePath = objectPath;
    let localDiskPath: string | null = null;

    if (canTrySupabaseStorage) {
      const { error: uploadErr } = await storageClient!
        .from(OUTREACH_ATTACHMENTS_BUCKET)
        .upload(objectPath, params.buffer, {
          contentType: params.mimeType,
          upsert: false,
        });

      if (!uploadErr) {
        storageProvider = 'supabase';
        storageBucket = OUTREACH_ATTACHMENTS_BUCKET;
      } else if (config.isProd()) {
        throw new Error(
          `Durable attachment upload to Supabase Storage failed (${uploadErr.message}). Ensure migration 011 created bucket "${OUTREACH_ATTACHMENTS_BUCKET}".`
        );
      } else {
        logger.warn('Supabase Storage upload failed in non-production mode; falling back to local disk', {
          error: uploadErr.message,
        });
      }
    }

    if (storageProvider === 'local') {
      localDiskPath = resolveSafeAttachmentPath(workspaceId, storedFilename);
      fs.mkdirSync(path.dirname(localDiskPath), { recursive: true });
      fs.writeFileSync(localDiskPath, params.buffer);
      relativeStoragePath = path.relative(STORAGE_ROOT, localDiskPath).replace(/\\/g, '/');
    }

    const baseInsert = {
      owner_id: ownerId,
      workspace_id: workspaceId,
      filename: storedFilename,
      original_filename: sanitizedName,
      mime_type: params.mimeType,
      file_size_bytes: params.buffer.length,
      checksum_sha256: checksum,
      storage_path: relativeStoragePath,
      storage_provider: storageProvider,
      storage_bucket: storageBucket,
      category,
      uploaded_by: actor,
    };

    let { data, error } = await supabase
      .from('outreach_attachments')
      .insert(baseInsert)
      .select()
      .single();

    // Compatibility fallback if migration 011 storage_provider/storage_bucket columns are not yet applied in DB
    if (error && (error.message?.includes('storage_provider') || error.message?.includes('storage_bucket'))) {
      const { storage_provider: _sp, storage_bucket: _sb, ...legacyInsert } = baseInsert;
      const retry = await supabase
        .from('outreach_attachments')
        .insert(legacyInsert)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      if (localDiskPath) {
        try { fs.unlinkSync(localDiskPath); } catch {}
      }
      if (storageProvider === 'supabase' && canTrySupabaseStorage) {
        try { await storageClient!.from(OUTREACH_ATTACHMENTS_BUCKET).remove([objectPath]); } catch {}
      }
      throw new Error(`saveAttachment failed: ${error?.message || 'database insert error'}`);
    }

    await audit({
      event_type: 'outreach.attachment_uploaded',
      entity_type: 'outreach_attachment',
      entity_id: data.id,
      actor,
      description: `Uploaded outreach attachment ${sanitizedName} (${params.mimeType}, ${params.buffer.length} bytes)`,
      metadata: {
        checksum_sha256: checksum,
        category,
        workspace_id: workspaceId,
        storage_provider: storageProvider,
      },
    });

    const signedUrl = storageProvider === 'supabase'
      ? await this.createSignedAttachmentUrl(storageClient!, storageBucket!, relativeStoragePath)
      : undefined;

    return {
      ...(data as Record<string, unknown>),
      ...(signedUrl ? { signed_url: signedUrl } : {}),
    };
  }

  private async createSignedAttachmentUrl(
    storageClient: { from: (bucket: string) => any },
    bucket: string,
    objectPath: string
  ): Promise<string | undefined> {
    try {
      const res = await storageClient.from(bucket).createSignedUrl(objectPath, 3600);
      return res?.data?.signedUrl;
    } catch {
      return undefined;
    }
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
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const storageClient = (supabase as unknown as { storage?: { from: (bucket: string) => any } }).storage;

    if (typeof storageClient?.from === 'function') {
      return Promise.all(
        rows.map(async (row) => {
          if ((row.storage_provider === 'supabase' || row.storage_provider === 'supabase_storage') && row.storage_path) {
            const signedUrl = await this.createSignedAttachmentUrl(
              storageClient,
              String(row.storage_bucket || OUTREACH_ATTACHMENTS_BUCKET),
              String(row.storage_path)
            );
            return signedUrl ? { ...row, signed_url: signedUrl } : row;
          }
          return row;
        })
      );
    }

    return rows;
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
    const supabase = getSupabase();
    const storageClient = (supabase as unknown as { storage?: { from: (bucket: string) => any } }).storage;

    if (
      (attachment.storage_provider === 'supabase' || attachment.storage_provider === 'supabase_storage' || attachment.storage_bucket) &&
      typeof storageClient?.from === 'function' &&
      attachment.storage_path
    ) {
      const bucket = String(attachment.storage_bucket || OUTREACH_ATTACHMENTS_BUCKET);
      const { data: blob, error } = await storageClient.from(bucket).download(String(attachment.storage_path));
      if (!error && blob) {
        const buffer = Buffer.isBuffer(blob)
          ? blob
          : Buffer.from(await blob.arrayBuffer());
        return { attachment, buffer };
      }
    }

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

    const storageClient = (supabase as unknown as { storage?: { from: (bucket: string) => any } }).storage;
    if (
      (attachment.storage_provider === 'supabase' || attachment.storage_provider === 'supabase_storage' || attachment.storage_bucket) &&
      typeof storageClient?.from === 'function' &&
      attachment.storage_path
    ) {
      try {
        const bucket = String(attachment.storage_bucket || OUTREACH_ATTACHMENTS_BUCKET);
        await storageClient.from(bucket).remove([String(attachment.storage_path)]);
      } catch {
        // Non-fatal storage cleanup
      }
    }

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
