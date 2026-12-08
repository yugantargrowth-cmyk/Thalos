import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import express from 'express';

// ── Mocks for isolated deterministic verification ─────────────
const mockSupabaseFrom = vi.fn();
const mockSupabaseRpc = vi.fn();

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: mockSupabaseFrom,
    rpc: mockSupabaseRpc,
  }),
  resetSupabase: vi.fn(),
}));

vi.mock('../../src/lib/audit.js', () => ({
  audit: vi.fn().mockResolvedValue(undefined),
}));

import { executeTool } from '../../src/execution/toolDispatcher.js';
import { executeApprovedAction } from '../../src/execution/approvalExecutor.js';
import { getAvailableProviders, llmCall } from '../../src/intelligence/llmClient.js';
import { validateToolInput } from '../../src/intelligence/toolRegistry.js';
import { processIngestionJob } from '../../src/persistence/ingestionQueue.js';
import { reportingService } from '../../src/business/reportingService.js';
import { portfolioService } from '../../src/business/portfolioService.js';
import { PROJECT_STATUSES, TASK_STATUSES, PROPOSAL_STATUSES } from '../../src/business/entities.js';
import { config, validateConfig, DEFAULT_DEV_PIN_HASH, DEFAULT_DEV_JWT_SECRET, DEFAULT_DEV_MASTER_KEY } from '../../src/lib/config.js';
import { createApp } from '../../src/api/app.js';
import { issueToken } from '../../src/api/middleware/auth.js';
import { errorHandler } from '../../src/api/middleware/errorHandler.js';
// @ts-expect-error migrate.js is an executable JS module
import { validateMigrationPlan, verifyAppliedChecksums } from '../../scripts/migrate.js';

describe('Master E2E Audit Remediation Acceptance Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── F-01: Approval Queue False Success & Idempotency ────────
  describe('F-01: Approval queue error handling and duplicate prevention', () => {
    it('returns failure (never queued_for_approval: true) when approval_queue insertion fails', async () => {
      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === 'tools') {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    tool_id: 'send_email',
                    display_name: 'Send Email',
                    status: 'available',
                    permission_level: 3,
                    requires_approval: true,
                    idempotent: false,
                    integration_id: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'agents') {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    allowed_tools: ['send_email'],
                    prohibited_actions: [],
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'tool_executions') {
          return {
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 'exec-1' }, error: null }),
              }),
            }),
            update: () => ({
              eq: async () => ({ error: null }),
            }),
          };
        }
        if (table === 'approval_queue') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                  }),
                }),
              }),
            }),
            insert: () => ({
              select: () => ({
                single: async () => ({
                  data: null,
                  error: { message: 'insert into approval_queue failed: connection reset' },
                }),
              }),
            }),
          };
        }
        return {};
      });

      const result = await executeTool({
        tool_id: 'send_email',
        agent_id: 'publisher',
        inputs: { to: 'founder@example.com', subject: 'Test', html: '<p>Hello</p>' },
      });

      expect(result.success).toBe(false);
      expect(result.queued_for_approval).toBeUndefined();
      expect(result.approval_id).toBeUndefined();
      expect(result.error).toContain('Failed to queue approval');
    });

    it('reuses existing pending approval_id when identical payload_hash is already pending', async () => {
      const insertSpy = vi.fn();
      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === 'tools') {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    tool_id: 'send_email',
                    display_name: 'Send Email',
                    status: 'available',
                    permission_level: 3,
                    requires_approval: true,
                    idempotent: false,
                    integration_id: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'agents') {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: { allowed_tools: ['send_email'], prohibited_actions: [] },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'tool_executions') {
          return {
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 'exec-2' }, error: null }),
              }),
            }),
            update: () => ({ eq: async () => ({ error: null }) }),
          };
        }
        if (table === 'approval_queue') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: 'existing-approval-uuid',
                        expires_at: new Date(Date.now() + 60_000).toISOString(),
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
            insert: insertSpy,
          };
        }
        return {};
      });

      const result = await executeTool({
        tool_id: 'send_email',
        agent_id: 'publisher',
        inputs: { to: 'founder@example.com', subject: 'Test', html: '<p>Hello</p>' },
      });

      expect(result.success).toBe(true);
      expect(result.queued_for_approval).toBe(true);
      expect(result.approval_id).toBe('existing-approval-uuid');
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it('executeApprovedAction rejects tampered payload hashes honestly', async () => {
      const res = await executeApprovedAction({
        id: 'app-tamper-1',
        action: 'Send Email',
        agent: 'publisher',
        payload_hash: '0'.repeat(64),
        payload: {
          tool_id: 'send_email',
          inputs: { to: 'attacker@example.com', subject: 'Tampered', body: 'Bad' },
        },
      });
      expect(res.success).toBe(false);
      expect(res.error).toBe('Integrity check failed');
    });
  });

  // ── B-02: Missing integration row is not treated as ready ───
  describe('B-02: Integration readiness enforcement', () => {
    it('fails when integration row is missing and no env/vault credential exists', async () => {
      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === 'tools') {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    tool_id: 'send_email',
                    display_name: 'Send Email',
                    status: 'available',
                    permission_level: 3,
                    requires_approval: true,
                    idempotent: false,
                    integration_id: 'resend',
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'integrations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          };
        }
        return {};
      });

      const result = await executeTool({
        tool_id: 'send_email',
        agent_id: 'publisher',
        inputs: { to: 'a@b.com', subject: 'Hi', body: 'Hello' },
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("requires integration 'resend'");
    });
  });

  // ── F-02: Migration runner validation & checksum mismatch ───
  describe('F-02: Migration plan & checksum verification', () => {
    it('rejects duplicate migration versions in plan validation', () => {
      expect(() =>
        validateMigrationPlan([
          { version: '001', file: '001_a.sql', sql: 'SELECT 1;' },
          { version: '001', file: '001_b.sql', sql: 'SELECT 2;' },
        ])
      ).toThrow(/Duplicate migration version/);
    });

    it('detects checksum mismatch between applied DB record and local migration file', () => {
      const mismatches = verifyAppliedChecksums(
        [{ version: '010', file: '010_operational_schema_fixes.sql', checksum: 'local_abc' }],
        [{ version: '010', checksum: 'db_xyz' }]
      );
      expect(mismatches).toHaveLength(1);
      expect(mismatches[0].version).toBe('010');
    });
  });

  // ── F-03: Auth edge cases & production guardrails ───────────
  describe('F-03: Auth PIN verification edge cases & production guards', () => {
    it('returns 503 when OWNER_PIN_HASH is missing or malformed, 401 on wrong PIN, 200 on valid PIN', async () => {
      const app = createApp();
      const originalHash = config.auth.ownerPinHash;

      try {
        config.auth.ownerPinHash = '';
        const missingRes = await request(app).post('/api/auth/login').send({ pin: '9999' });
        expect(missingRes.status).toBe(503);

        config.auth.ownerPinHash = 'not-a-valid-bcrypt-hash';
        const malformedRes = await request(app).post('/api/auth/login').send({ pin: '9999' });
        expect(malformedRes.status).toBe(503);

        config.auth.ownerPinHash = await bcrypt.hash('4321', 4);
        const wrongRes = await request(app).post('/api/auth/login').send({ pin: '1234' });
        expect(wrongRes.status).toBe(401);

        const okRes = await request(app).post('/api/auth/login').send({ pin: '4321' });
        expect(okRes.status).toBe(200);
        expect(typeof okRes.body.token).toBe('string');
      } finally {
        config.auth.ownerPinHash = originalHash;
      }
    });

    it('blocks default dev secrets in production validateConfig()', () => {
      expect(() =>
        validateConfig('production', {
          ...config,
          supabase: { url: 'https://abc.supabase.co', serviceRoleKey: 'real-key', anonKey: '' },
          auth: { jwtSecret: DEFAULT_DEV_JWT_SECRET, ownerPinHash: DEFAULT_DEV_PIN_HASH, tokenExpirySeconds: 3600 },
          encryption: { masterKey: DEFAULT_DEV_MASTER_KEY },
        })
      ).toThrow(/Configuration validation failed/);
    });
  });

  // ── F-04: AI provider discovery & capability gating ─────────
  describe('F-04: Provider discovery and capability gating', () => {
    it('includes openai in getAvailableProviders()', async () => {
      mockSupabaseFrom.mockImplementation(() => ({
        select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }),
      }));
      const providers = await getAvailableProviders();
      const names = providers.map(p => p.provider);
      expect(names).toContain('groq');
      expect(names).toContain('gemini');
      expect(names).toContain('openai');
      expect(names).toContain('cloudflare');
    });

    it('rejects explicit cloudflare provider when tools are required', async () => {
      await expect(
        llmCall(
          [{ role: 'user', content: 'Run tool' }],
          {
            provider: 'cloudflare',
            tools: [{ type: 'function', function: { name: 'web_search', description: 'Search', parameters: {} } }],
          }
        )
      ).rejects.toThrow(/does not support tool calling/);
    });
  });

  // ── B-03 & B-05: Tool schema & RAG embedding failure honesty ──
  describe('B-03 & B-05: Tool schema & RAG embedding honesty', () => {
    it('validates social_lookup with platform + handle without requiring url', () => {
      const res = validateToolInput('social_lookup', { platform: 'instagram', handle: 'yugantar' });
      expect(res.valid).toBe(true);
    });

    it('records embedding_model as fts_only when embedding generation fails', async () => {
      const updateStatusSpy = vi.fn().mockResolvedValue(undefined);
      const { documentRepository } = await import('../../src/persistence/repositories/documentRepository.js');
      const origUpdate = documentRepository.updateStatus;
      const origInsert = documentRepository.insertChunk;
      const origByChecksum = documentRepository.getByChecksum;
      const origById = documentRepository.getById;

      documentRepository.updateStatus = updateStatusSpy;
      documentRepository.insertChunk = vi.fn().mockResolvedValue(undefined);
      documentRepository.getByChecksum = vi.fn().mockResolvedValue(null);
      documentRepository.getById = vi.fn().mockResolvedValue(null);

      mockSupabaseFrom.mockImplementation(() => ({
        select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }),
      }));

      try {
        const text = 'THALOS knowledge document content that is long enough to produce at least one valid chunk for FTS indexing.';
        await processIngestionJob({
          document_id: 'doc-fts-only',
          filename: 'notes.txt',
          mime_type: 'text/plain',
          content_b64: Buffer.from(text, 'utf8').toString('base64'),
        });

        expect(updateStatusSpy).toHaveBeenCalledWith(
          'doc-fts-only',
          'indexed',
          expect.objectContaining({ embedding_model: 'fts_only' })
        );
      } finally {
        documentRepository.updateStatus = origUpdate;
        documentRepository.insertChunk = origInsert;
        documentRepository.getByChecksum = origByChecksum;
        documentRepository.getById = origById;
      }
    });
  });

  // ── B-06, B-07, B-08, B-09: Routes, Multer, Services & Entities ──
  describe('B-06, B-07, B-08, B-09: Route validation, Multer, Services & Entities', () => {
    it('returns 400 on invalid UUIDs in clients, knowledge, and outreach routes', async () => {
      const app = createApp();
      const token = issueToken();

      const cRes = await request(app).get('/api/clients/not-a-uuid').set('Authorization', `Bearer ${token}`);
      expect(cRes.status).toBe(400);

      const kRes = await request(app).get('/api/knowledge/documents/not-a-uuid').set('Authorization', `Bearer ${token}`);
      expect(kRes.status).toBe(400);

      const oRes = await request(app).post('/api/outreach/messages/not-a-uuid/approve').set('Authorization', `Bearer ${token}`);
      expect(oRes.status).toBe(400);
    });

    it('maps MulterError LIMIT_FILE_SIZE to HTTP 413 instead of 500', async () => {
      const testApp = express();
      testApp.get('/boom', () => {
        const err = new Error('File too large');
        err.name = 'MulterError';
        (err as unknown as { code: string }).code = 'LIMIT_FILE_SIZE';
        throw err;
      });
      testApp.use(errorHandler);

      const res = await request(testApp).get('/boom');
      expect(res.status).toBe(413);
    });

    it('throws DB errors in reportingService and portfolioService instead of returning silent zeros', async () => {
      mockSupabaseFrom.mockImplementation(() => ({
        select: () => ({
          eq: async () => ({ data: null, error: { message: 'db down' } }),
          neq: () => ({ neq: async () => ({ data: null, error: { message: 'db down' } }) }),
          then: undefined,
        }),
      }));

      await expect(reportingService.getRevenueReport()).rejects.toThrow(/Failed to load/);

      mockSupabaseFrom.mockImplementation(() => ({
        select: async () => ({ data: null, error: { message: 'db down' } }),
      }));
      await expect(portfolioService.getPortfolioSummary()).rejects.toThrow(/Failed to load/);
    });

    it('aligns entity status enums with Postgres CHECK constraints', () => {
      expect(PROJECT_STATUSES).toEqual(['planning', 'active', 'on_hold', 'completed', 'cancelled']);
      expect(TASK_STATUSES).toContain('review');
      expect(TASK_STATUSES).toContain('cancelled');
      expect(PROPOSAL_STATUSES).toContain('invoiced');
    });
  });
});
