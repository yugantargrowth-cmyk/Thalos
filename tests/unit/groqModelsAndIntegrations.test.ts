import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import {
  AVAILABLE_MODELS,
  DEFAULT_PROVIDER_MODELS,
  classifyLlmError,
  getProviderModelConfig,
  llmCall,
} from '../../src/intelligence/llmClient.js';
import { generateDailyBrief } from '../../src/intelligence/brief.js';
import { createApp } from '../../src/api/app.js';
import { issueToken } from '../../src/api/middleware/auth.js';
import * as configModule from '../../src/lib/config.js';

const mockSupabaseFrom = vi.fn();

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: (...args: any[]) => mockSupabaseFrom(...args),
  }),
  resetSupabase: vi.fn(),
}));

vi.mock('../../src/lib/vault.js', () => ({
  decryptCredential: vi.fn((val: string) => `decrypted_${val}`),
  encryptCredential: vi.fn((val: string) => `enc_${val}`),
  maskCredential: vi.fn((val: string) => `${val.slice(0, 4)}...${val.slice(-4)}`),
  validateVaultConfig: vi.fn(),
}));

const mockGroqCreate = vi.fn();
vi.mock('groq-sdk', () => ({
  default: class {
    chat = {
      completions: {
        create: (...args: any[]) => mockGroqCreate(...args),
      },
    };
  },
}));

const mockFetch = vi.fn();
vi.mock('node-fetch', () => ({
  default: (...args: any[]) => mockFetch(...args),
}));

function setupSupabaseMock(overrides: {
  groqRow?: Record<string, unknown> | null;
  allRows?: Array<Record<string, unknown>>;
  updateSpy?: ReturnType<typeof vi.fn>;
} = {}) {
  const groqRow = overrides.groqRow ?? {
    integration_id: 'groq',
    display_name: 'Groq Cloud',
    provider_type: 'llm',
    status: 'operational',
    primary_model: null,
    fallback_model: null,
    is_primary: true,
    is_fallback: false,
    metadata: { _enc: 'groq_enc' },
  };
  const allRows = overrides.allRows ?? [groqRow];
  const updateSpy = overrides.updateSpy ?? vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });

  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'integrations') {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockImplementation((col: string, val: string) => {
            if (col === 'provider_type') {
              return Promise.resolve({ data: allRows, error: null });
            }
            const matched = val === 'groq' ? groqRow : null;
            return {
              single: vi.fn().mockResolvedValue({ data: matched, error: matched ? null : { message: 'not found' } }),
              maybeSingle: vi.fn().mockResolvedValue({ data: matched, error: null }),
            };
          }),
          then: (resolve: any) => resolve({ data: allRows, error: null }),
        }),
        update: updateSpy,
        insert: vi.fn().mockResolvedValue({ error: null }),
      };
    }
    if (table === 'conversations') {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
        upsert: vi.fn().mockResolvedValue({ error: null }),
      };
    }
    if (table === 'agents') {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { system_instructions: 'Test agent', allowed_tools: [], approval_policy: 'notify', model_capability: 'fast' },
              error: null,
            }),
          }),
        }),
      };
    }
    if (table === 'tools') {
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
        update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
      };
    }
    return {
      select: vi.fn().mockReturnValue({
        neq: vi.fn().mockReturnValue({
          neq: vi.fn().mockReturnValue({
            neq: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
        eq: vi.fn().mockReturnValue({
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: any) => resolve({ data: [], error: null }),
        }),
        in: vi.fn().mockReturnValue({
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
      insert: vi.fn().mockResolvedValue({ error: null }),
    };
  });

  return { updateSpy };
}

describe('Groq Model Compatibility, Routing, Error Classification & Integrations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses confirmed accessible Groq defaults and removes inaccessible Llama defaults', () => {
    expect(DEFAULT_PROVIDER_MODELS.groq.quality).toBe('openai/gpt-oss-120b');
    expect(DEFAULT_PROVIDER_MODELS.groq.fast).toBe('openai/gpt-oss-20b');
    expect(DEFAULT_PROVIDER_MODELS.groq.fallback).toBe('openai/gpt-oss-20b');

    const groqIds = AVAILABLE_MODELS.filter(m => m.provider === 'groq').map(m => m.id);
    expect(groqIds).toContain('openai/gpt-oss-120b');
    expect(groqIds).toContain('openai/gpt-oss-20b');
    expect(groqIds).toContain('openai/gpt-oss-safeguard-20b');
    expect(groqIds).toContain('qwen/qwen3.8-27b');
    expect(groqIds).not.toContain('llama-3.1-8b-instant');
    expect(groqIds).not.toContain('llama-3.3-70b-versatile');
  });

  it('preserves user-selected models from Supabase integrations over defaults', async () => {
    setupSupabaseMock({
      groqRow: {
        integration_id: 'groq',
        primary_model: 'qwen/qwen3.8-27b',
        fallback_model: 'openai/gpt-oss-safeguard-20b',
        metadata: { _enc: 'groq_enc', fast_model: 'openai/gpt-oss-20b' },
      },
    });

    const cfg = await getProviderModelConfig('groq');
    expect(cfg.quality).toBe('qwen/qwen3.8-27b');
    expect(cfg.fast).toBe('openai/gpt-oss-20b');
    expect(cfg.fallback).toBe('openai/gpt-oss-safeguard-20b');
  });

  it('routes fast capability to fast model and falls back within provider when primary model fails', async () => {
    setupSupabaseMock({
      groqRow: {
        integration_id: 'groq',
        status: 'operational',
        primary_model: 'openai/gpt-oss-120b',
        fallback_model: 'openai/gpt-oss-20b',
        metadata: { _enc: 'groq_enc', fast_model: 'openai/gpt-oss-20b' },
      },
    });

    mockGroqCreate.mockResolvedValueOnce({
      choices: [{ message: { content: 'Fast ok', role: 'assistant' }, finish_reason: 'stop' }],
      usage: { total_tokens: 15 },
    });

    const fastRes = await llmCall([{ role: 'user', content: 'hi' }], { capability: 'fast' });
    expect(fastRes.model).toBe('openai/gpt-oss-20b');
    expect(mockGroqCreate).toHaveBeenCalledWith(expect.objectContaining({ model: 'openai/gpt-oss-20b' }));

    // Simulate primary quality model failure -> fallback to openai/gpt-oss-20b
    mockGroqCreate
      .mockRejectedValueOnce(new Error('404 model_not_found'))
      .mockResolvedValueOnce({
        choices: [{ message: { content: 'Fallback ok', role: 'assistant' }, finish_reason: 'stop' }],
        usage: { total_tokens: 21 },
      });

    const fallbackRes = await llmCall([{ role: 'user', content: 'analyze' }], {
      provider: 'groq',
      capability: 'quality',
    });
    expect(fallbackRes.model).toBe('openai/gpt-oss-20b');
    expect(fallbackRes.content).toBe('Fallback ok');
  });

  it('classifies provider errors accurately without falsely reporting configuration_needed', () => {
    const unconfigured = classifyLlmError(
      new Error("All LLM providers failed:\ngroq: Integration 'groq' is not configured in server environment or encrypted vault")
    );
    expect(unconfigured.category).toBe('configuration_needed');

    const unsupported = classifyLlmError(
      new Error('All LLM providers failed:\ngroq: 404 {"error":{"code":"model_not_found"}}')
    );
    expect(unsupported.category).toBe('unsupported_model');

    const invalidCreds = classifyLlmError(
      new Error('All LLM providers failed:\ngroq: 401 invalid_api_key Bearer gsk_secret123456')
    );
    expect(invalidCreds.category).toBe('invalid_credentials');
    expect(invalidCreds.message).not.toContain('gsk_secret123456');

    const rateLimited = classifyLlmError(
      new Error('All LLM providers failed:\ngroq: 429 rate_limit_exceeded')
    );
    expect(rateLimited.category).toBe('rate_limited');

    const outage = classifyLlmError(
      new Error('All LLM providers failed:\ngroq: 503 service unavailable')
    );
    expect(outage.category).toBe('provider_outage');
  });

  it('generates Daily Brief using configured fast model and surfaces classified errors on failure', async () => {
    setupSupabaseMock();
    mockGroqCreate.mockResolvedValueOnce({
      choices: [{ message: { content: '## Good morning, Shlok\n\nAll systems go.', role: 'assistant' }, finish_reason: 'stop' }],
      usage: { total_tokens: 50 },
    });

    const okBrief = await generateDailyBrief('2026-12-09');
    expect(okBrief.model_used).toBe('groq/openai/gpt-oss-20b');
    expect(okBrief.content).toContain('Good morning');

    mockGroqCreate.mockRejectedValue(new Error('429 rate_limit_exceeded'));
    const failedBrief = await generateDailyBrief('2026-12-09');
    expect(failedBrief.model_used).toBe('none');
    expect(failedBrief.content).toContain('rate_limited');
  });

  it('validates and persists model selections via Integrations API and serves full model contract', async () => {
    vi.spyOn(configModule, 'isSupabaseConfigured').mockReturnValue(true);
    const { updateSpy } = setupSupabaseMock();
    const app = createApp();
    const token = issueToken();

    // Live discovery returns accessible Groq models
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({
        data: [{ id: 'openai/gpt-oss-120b' }, { id: 'openai/gpt-oss-20b' }, { id: 'qwen/qwen3.8-27b' }],
      }),
    });

    // Rejects inaccessible model
    const badRes = await request(app)
      .post('/api/integrations/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ groqPrimaryModel: 'llama-3.3-70b-versatile' });
    expect(badRes.status).toBe(400);
    expect(badRes.body.error).toContain('not accessible');

    // Accepts and persists accessible models without requiring API key re-entry
    const goodRes = await request(app)
      .post('/api/integrations/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        primaryProvider: 'groq',
        fallbackProvider: 'gemini',
        groqPrimaryModel: 'qwen/qwen3.8-27b',
        groqFastModel: 'openai/gpt-oss-20b',
        groqFallbackModel: 'openai/gpt-oss-20b',
      });
    expect(goodRes.status).toBe(200);
    expect(updateSpy).toHaveBeenCalled();

    const modelsRes = await request(app)
      .get('/api/integrations/models?live=true')
      .set('Authorization', `Bearer ${token}`);
    expect(modelsRes.status).toBe(200);
    expect(modelsRes.body).toHaveProperty('activeModels');
    expect(modelsRes.body).toHaveProperty('fastModels');
    expect(modelsRes.body).toHaveProperty('fallbackModels');
    expect(modelsRes.body).toHaveProperty('primaryProvider');
    expect(modelsRes.body).toHaveProperty('fallbackProvider');

    // Verify Integrations UI renders primary, fast, and fallback model selectors
    const uiSrc = fs.readFileSync(path.join(process.cwd(), 'frontend/components/workspace-content.tsx'), 'utf8');
    expect(uiSrc).toContain('Primary / Quality Model');
    expect(uiSrc).toContain('Fast Model');
    expect(uiSrc).toContain('Fallback Model');
    expect(uiSrc).toContain('Save Model Configuration');
  });
});
