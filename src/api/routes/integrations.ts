import { Router, type Request, type Response } from 'express';
import { body, param, validationResult } from 'express-validator';
import * as supabaseModule from '../../lib/supabase.js';
import { encryptCredential, maskCredential } from '../../lib/vault.js';
import { audit } from '../../lib/audit.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  resolveProviderCredentialInfo,
  sanitizeProviderError,
  testIntegrationConnection,
  type ErrorCategory,
  type TestResult,
} from '../../integrations/connectionTester.js';
import {
  config,
  isSupabaseConfigured,
  saveEncryptedVaultSecret,
  updateSettingsFile,
  validateSupabaseProjectUrl,
} from '../../lib/config.js';
import {
  AVAILABLE_MODELS,
  DEFAULT_PROVIDER_MODELS,
  discoverLiveModels,
  getProviderModelConfig,
  type ModelInfo,
} from '../../intelligence/llmClient.js';

const getSupabase = () => supabaseModule.getSupabase();
const resetSupabase = () => {
  try {
    supabaseModule.resetSupabase?.();
  } catch {
    // Partial unit test mocks of supabase.js may not export resetSupabase
  }
};

const router = Router();

const DEFAULT_INTEGRATIONS = [
  { integration_id: 'supabase', display_name: 'Supabase Database & Storage', provider_type: 'database', priority: 0 },
  { integration_id: 'groq', display_name: 'Groq Cloud', provider_type: 'llm', primary_model: 'openai/gpt-oss-120b', fallback_model: 'openai/gpt-oss-20b', is_primary: true, priority: 1 },
  { integration_id: 'gemini', display_name: 'Google Gemini', provider_type: 'llm', primary_model: 'gemini-2.5-flash', fallback_model: 'gemini-1.5-pro', is_primary: false, priority: 2 },
  { integration_id: 'openai', display_name: 'OpenAI', provider_type: 'llm', primary_model: 'gpt-4o-mini', fallback_model: 'gpt-4o', is_primary: false, priority: 3 },
  { integration_id: 'cloudflare', display_name: 'Cloudflare Workers AI', provider_type: 'llm', primary_model: '@cf/meta/llama-3.1-8b-instruct', priority: 4 },
  { integration_id: 'tavily', display_name: 'Tavily Search', provider_type: 'search', priority: 5 },
  { integration_id: 'resend', display_name: 'Resend Email', provider_type: 'email', priority: 6 },
  { integration_id: 'searxng', display_name: 'SearXNG (Self-Hosted)', provider_type: 'search', priority: 7 },
];

export interface ProviderHealthSummary {
  provider: string;
  displayName: string;
  configured: boolean;
  connected: boolean;
  status: 'connected' | 'disconnected' | 'not_configured' | 'error';
  hint?: string;
  primaryModel?: string;
  fastModel?: string;
  fallbackModel?: string;
  isPrimary?: boolean;
  isFallback?: boolean;
  lastCheckedAt?: string | null;
  lastSuccessAt?: string | null;
  latencyMs?: number | null;
  errorSummary?: string | null;
  errorCategory?: ErrorCategory | null;
  source?: string;
}

const inMemoryCheckCache: Record<string, TestResult> = {};

async function syncToolReadinessForIntegration(integrationId: string, ready: boolean): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const supabase = getSupabase();
    await supabase
      .from('tools')
      .update({
        status: ready ? 'available' : 'needs_configuration',
        unavailable_reason: ready ? null : `Requires ${integrationId} integration configuration`,
      })
      .eq('integration_id', integrationId);

    // web_search uses SearXNG primary or Tavily fallback, even though 002 seeds integration_id='searxng'
    if (integrationId === 'tavily' && ready) {
      await supabase
        .from('tools')
        .update({
          status: 'available',
          unavailable_reason: null,
        })
        .eq('tool_id', 'web_search');
    }
  } catch {
    // Non-fatal if DB or tools table unavailable
  }
}

async function persistIntegrationTestResult(integrationId: string, result: TestResult): Promise<void> {
  inMemoryCheckCache[integrationId] = result;
  if (!isSupabaseConfigured()) return;
  try {
    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('integrations')
      .select('metadata')
      .eq('integration_id', integrationId)
      .maybeSingle();

    const prevMeta = (existing?.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}) as Record<string, unknown>;
    const nextMeta: Record<string, unknown> = {
      ...prevMeta,
      last_error_category: result.success ? null : (result.errorCategory ?? 'unknown'),
      ...(result.success ? { last_success_at: result.checkedAt } : {}),
    };

    await supabase.from('integrations').update({
      last_tested_at: result.checkedAt,
      last_test_result: result.success ? 'success' : 'failure',
      last_test_latency_ms: result.latencyMs,
      last_test_error: result.error ? sanitizeProviderError(result.error) : null,
      status: result.success ? 'operational' : (result.configured ? 'error' : 'not_configured'),
      metadata: nextMeta,
    }).eq('integration_id', integrationId);

    await supabase.from('integration_health_tests').insert({
      integration_id: integrationId,
      test_type: 'connection',
      result: result.success ? 'success' : 'failure',
      latency_ms: result.latencyMs,
      error_message: result.error ? sanitizeProviderError(result.error) : null,
      initiated_by: 'founder',
    });
  } catch {
    // Non-fatal if migration 010 isn't applied yet or DB offline
  }
}

async function upsertEncryptedProviderSecret(
  integrationId: string,
  plaintextKey: string,
  modelUpdate?: { primaryModel?: string; fallbackModel?: string }
): Promise<{ hint: string; persistedToDb: boolean }> {
  const trimmed = plaintextKey.trim();
  const encrypted = encryptCredential(trimmed);
  const hint = maskCredential(trimmed);
  const credRef = `thalos_${integrationId}_v${Date.now()}`;

  // Store encrypted secret in server-side vault file (never plaintext settings.json)
  saveEncryptedVaultSecret(integrationId, trimmed);

  let persistedToDb = false;
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      const { data: existing } = await supabase
        .from('integrations')
        .select('id, metadata')
        .eq('integration_id', integrationId)
        .maybeSingle();

      const prevMeta = (existing?.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}) as Record<string, unknown>;
      const nextMeta = { ...prevMeta, _enc: encrypted };

      if (existing) {
        const { error } = await supabase
          .from('integrations')
          .update({
            credential_ref: credRef,
            credential_hint: hint,
            credential_set_at: new Date().toISOString(),
            status: 'configured',
            ...(modelUpdate?.primaryModel ? { primary_model: modelUpdate.primaryModel } : {}),
            ...(modelUpdate?.fallbackModel ? { fallback_model: modelUpdate.fallbackModel } : {}),
            metadata: nextMeta,
          })
          .eq('integration_id', integrationId);
        persistedToDb = !error;
      } else {
        const metaDef = DEFAULT_INTEGRATIONS.find(i => i.integration_id === integrationId);
        const { error } = await supabase.from('integrations').insert({
          integration_id: integrationId,
          display_name: metaDef?.display_name ?? integrationId,
          provider_type: metaDef?.provider_type ?? 'llm',
          credential_ref: credRef,
          credential_hint: hint,
          credential_set_at: new Date().toISOString(),
          status: 'configured',
          primary_model: modelUpdate?.primaryModel ?? metaDef?.primary_model ?? null,
          fallback_model: modelUpdate?.fallbackModel ?? metaDef?.fallback_model ?? null,
          priority: metaDef?.priority ?? 10,
          metadata: nextMeta,
        });
        persistedToDb = !error;
      }
    } catch {
      persistedToDb = false;
    }
  }

  return { hint, persistedToDb };
}

// ── Models catalogue & active model info ─────────────────────
router.get('/models', async (req: Request, res: Response): Promise<void> => {
  const [groqCfg, geminiCfg, openaiCfg] = await Promise.all([
    getProviderModelConfig('groq'),
    getProviderModelConfig('gemini'),
    getProviderModelConfig('openai'),
  ]);

  let primaryProvider = 'groq';
  let fallbackProvider = 'gemini';
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      const { data } = await supabase
        .from('integrations')
        .select('integration_id, is_primary, is_fallback')
        .eq('provider_type', 'llm');
      if (Array.isArray(data)) {
        const prim = data.find(r => r.is_primary);
        const fall = data.find(r => r.is_fallback);
        if (prim?.integration_id) primaryProvider = String(prim.integration_id);
        if (fall?.integration_id) fallbackProvider = String(fall.integration_id);
      }
    } catch {
      // Fallback to defaults
    }
  }

  const runLiveDiscovery = req.query.live === 'true';
  const discoverySummary: Record<string, { discovered: boolean; count: number; error?: string }> = {};
  let models: Array<ModelInfo & { accessible?: boolean }> = AVAILABLE_MODELS.map(m => ({ ...m }));

  if (runLiveDiscovery) {
    const discoveries = await Promise.all(
      (['groq', 'gemini', 'openai'] as const).map(async p => ({
        provider: p,
        result: await discoverLiveModels(p),
      }))
    );

    for (const { provider, result } of discoveries) {
      discoverySummary[provider] = {
        discovered: result.discovered,
        count: result.models.length,
        ...(result.error ? { error: result.error } : {}),
      };
      if (result.discovered && result.models.length > 0) {
        const liveSet = new Set(result.models);
        models = models.map(m => (m.provider === provider ? { ...m, accessible: liveSet.has(m.id) } : m));
        for (const liveId of result.models) {
          if (!models.some(m => m.provider === provider && m.id === liveId)) {
            models.push({
              id: liveId,
              name: liveId,
              provider,
              capabilities: ['chat'],
              accessible: true,
            });
          }
        }
      }
    }
  }

  res.json({
    models,
    activeModels: {
      groq: groqCfg.quality,
      gemini: geminiCfg.quality,
      openai: openaiCfg.quality,
    },
    fastModels: {
      groq: groqCfg.fast,
      gemini: geminiCfg.fast,
      openai: openaiCfg.fast,
    },
    fallbackModels: {
      groq: groqCfg.fallback,
      gemini: geminiCfg.fallback,
      openai: openaiCfg.fallback,
    },
    primaryProvider,
    fallbackProvider,
    discovery: discoverySummary,
  });
});

// ── Overall integration and database connectivity status ────
// Runs real server-side checks; optional ?live=true tests all configured providers live.
router.get('/status', async (req: Request, res: Response): Promise<void> => {
  const runLiveProviders = req.query.live === 'true' || req.query.recheck === 'true';

  // 1. Live Supabase check (never fabricated)
  const supabaseTest = await testIntegrationConnection({ integration_id: 'supabase' });
  const prevSupaCache = inMemoryCheckCache.supabase;
  const supaLastSuccessAt = supabaseTest.success
    ? supabaseTest.checkedAt
    : (prevSupaCache?.success ? prevSupaCache.checkedAt : null);
  if (supabaseTest.success) {
    inMemoryCheckCache.supabase = supabaseTest;
  }

  let dbRows: Array<Record<string, unknown>> = [];
  if (supabaseTest.connected) {
    try {
      const supabase = getSupabase();
      const { data } = await supabase
        .from('integrations')
        .select('integration_id, display_name, status, credential_hint, primary_model, fallback_model, is_primary, is_fallback, last_tested_at, last_test_result, last_test_latency_ms, last_test_error, metadata');
      dbRows = (data ?? []) as Array<Record<string, unknown>>;
    } catch {
      dbRows = [];
    }
  }

  const dbMap = new Map(dbRows.map(r => [String(r.integration_id), r]));
  const integrationsConfig = (config.integrations as Record<string, { primaryModel?: string; fastModel?: string; fallbackModel?: string }>) ?? {};
  const providersStatus: Record<string, ProviderHealthSummary> = {};

  const supaDbRow = dbMap.get('supabase');
  const supaDbMeta = (supaDbRow?.metadata && typeof supaDbRow.metadata === 'object' ? supaDbRow.metadata : {}) as Record<string, unknown>;

  providersStatus.supabase = {
    provider: 'supabase',
    displayName: 'Supabase Database & Storage',
    configured: supabaseTest.configured,
    connected: supabaseTest.connected,
    status: supabaseTest.status,
    hint: supabaseTest.configured ? maskCredential(config.supabase.serviceRoleKey) : undefined,
    lastCheckedAt: supabaseTest.checkedAt,
    lastSuccessAt: (supaDbMeta.last_success_at as string | undefined) ?? supaLastSuccessAt,
    latencyMs: supabaseTest.latencyMs,
    errorSummary: supabaseTest.error ?? null,
    errorCategory: supabaseTest.errorCategory ?? null,
    source: process.env.SUPABASE_SERVICE_ROLE_KEY ? 'env' : (supabaseTest.configured ? 'vault' : 'none'),
  };

  for (const item of ['groq', 'gemini', 'openai', 'cloudflare', 'tavily', 'resend', 'searxng']) {
    const dbRow = dbMap.get(item);
    const metaDef = DEFAULT_INTEGRATIONS.find(d => d.integration_id === item);
    const credInfo = await resolveProviderCredentialInfo(item, dbRow as { integration_id: string; metadata?: Record<string, unknown> } | undefined);
    const isConfigured = item === 'searxng' ? Boolean(config.searxng.baseUrl) : Boolean(credInfo.key);

    let cached = inMemoryCheckCache[item];
    if (runLiveProviders && isConfigured) {
      cached = await testIntegrationConnection({
        integration_id: item,
        status: (dbRow?.status as string) ?? 'configured',
        metadata: (dbRow?.metadata as Record<string, unknown>) ?? {},
      });
      await persistIntegrationTestResult(item, cached);
      if (cached.success) await syncToolReadinessForIntegration(item, true);
    }

    const dbMeta = (dbRow?.metadata && typeof dbRow.metadata === 'object' ? dbRow.metadata : {}) as Record<string, unknown>;
    const lastTestedAt = cached?.checkedAt ?? (dbRow?.last_tested_at as string | undefined) ?? null;
    const lastTestResult = cached ? (cached.success ? 'success' : 'failure') : (dbRow?.last_test_result as string | undefined);
    const lastSuccessAt = (cached?.success ? cached.checkedAt : null)
      ?? (dbMeta.last_success_at as string | undefined)
      ?? (lastTestResult === 'success' ? lastTestedAt : null);
    const latencyMs = cached?.latencyMs ?? (dbRow?.last_test_latency_ms as number | undefined) ?? null;
    const errorSummary = cached ? (cached.error ?? null) : ((dbRow?.last_test_error as string | undefined) ?? null);
    const errorCategory = cached?.errorCategory ?? (dbMeta.last_error_category as ErrorCategory | undefined) ?? null;

    const connected = isConfigured && lastTestResult === 'success';
    const status: ProviderHealthSummary['status'] = !isConfigured
      ? 'not_configured'
      : connected
      ? 'connected'
      : lastTestResult === 'failure'
      ? 'error'
      : 'disconnected';

    const defModels = DEFAULT_PROVIDER_MODELS[item as keyof typeof DEFAULT_PROVIDER_MODELS];
    const resolvedPrimaryModel = (dbRow?.primary_model as string | undefined) ?? integrationsConfig[item]?.primaryModel ?? defModels?.quality ?? metaDef?.primary_model;
    const resolvedFallbackModel = (dbRow?.fallback_model as string | undefined) ?? integrationsConfig[item]?.fallbackModel ?? defModels?.fallback ?? metaDef?.fallback_model;
    const resolvedFastModel = (dbMeta.fast_model as string | undefined) ?? integrationsConfig[item]?.fastModel ?? resolvedFallbackModel ?? defModels?.fast;

    providersStatus[item] = {
      provider: item,
      displayName: (dbRow?.display_name as string | undefined) ?? metaDef?.display_name ?? item,
      configured: isConfigured,
      connected,
      status,
      hint: isConfigured ? (credInfo.hint || (dbRow?.credential_hint as string | undefined)) : undefined,
      primaryModel: resolvedPrimaryModel,
      fastModel: resolvedFastModel,
      fallbackModel: resolvedFallbackModel,
      isPrimary: Boolean(dbRow?.is_primary ?? (item === 'groq')),
      isFallback: Boolean(dbRow?.is_fallback ?? (item === 'gemini')),
      lastCheckedAt: lastTestedAt,
      lastSuccessAt,
      latencyMs,
      errorSummary,
      errorCategory: isConfigured ? errorCategory : 'missing_config',
      source: credInfo.source,
    };
  }

  const urlValidation = isSupabaseConfigured() ? validateSupabaseProjectUrl(config.supabase.url) : { valid: false };

  res.json({
    supabase: {
      configured: supabaseTest.configured,
      connected: supabaseTest.connected,
      status: supabaseTest.status,
      url: config.supabase.url,
      expectedProjectRef: config.supabase.expectedProjectRef,
      projectRefMatches: Boolean(urlValidation.valid),
      hasServiceRoleKey: supabaseTest.configured,
      serviceRoleHint: supabaseTest.configured ? maskCredential(config.supabase.serviceRoleKey) : undefined,
      message: supabaseTest.detail || supabaseTest.error || 'Not configured',
      errorCategory: supabaseTest.errorCategory ?? null,
      latencyMs: supabaseTest.latencyMs,
      lastCheckedAt: supabaseTest.checkedAt,
      lastSuccessAt: providersStatus.supabase.lastSuccessAt,
    },
    providers: providersStatus,
    checkedAt: new Date().toISOString(),
  });
});

// ── Save global / integration settings securely ──────────────
// Never stores plaintext secrets in settings.json or returns secrets in responses.
router.post('/settings', async (req: Request, res: Response): Promise<void> => {
  const {
    supabaseUrl,
    supabaseServiceRoleKey,
    supabaseAnonKey,
    groqApiKey,
    geminiApiKey,
    openaiApiKey,
    tavilyApiKey,
    resendApiKey,
    groqPrimaryModel,
    groqFastModel,
    groqFallbackModel,
    geminiPrimaryModel,
    geminiFastModel,
    geminiFallbackModel,
    openaiPrimaryModel,
    openaiFastModel,
    openaiFallbackModel,
    primaryProvider,
    fallbackProvider,
  } = req.body ?? {};

  const nonSecretUpdates: Record<string, unknown> = {};
  const updatedItems: string[] = [];

  // 1. Validate & store Supabase URL + encrypted Service Role Key
  if (supabaseUrl !== undefined && String(supabaseUrl).trim() !== '') {
    const urlCheck = validateSupabaseProjectUrl(String(supabaseUrl));
    if (!urlCheck.valid) {
      res.status(400).json({ error: urlCheck.reason || 'Invalid Supabase URL' });
      return;
    }
    nonSecretUpdates.supabase = {
      url: urlCheck.normalizedUrl,
      ...(supabaseAnonKey !== undefined ? { anonKey: String(supabaseAnonKey).trim() } : {}),
    };
    config.supabase.url = urlCheck.normalizedUrl!;
    updatedItems.push('supabase_url');
  } else if (supabaseAnonKey !== undefined) {
    nonSecretUpdates.supabase = { anonKey: String(supabaseAnonKey).trim() };
  }

  if (supabaseServiceRoleKey !== undefined && String(supabaseServiceRoleKey).trim() !== '') {
    const rawKey = String(supabaseServiceRoleKey).trim();
    if (rawKey.length < 20) {
      res.status(400).json({ error: 'Supabase service_role credential appears too short' });
      return;
    }
    saveEncryptedVaultSecret('supabase_service_role', rawKey);
    updatedItems.push('supabase_service_role');
  }

  const modelConfigsToSave: Array<{
    id: 'groq' | 'gemini' | 'openai';
    primaryModel?: string;
    fastModel?: string;
    fallbackModel?: string;
  }> = [
    {
      id: 'groq',
      primaryModel: groqPrimaryModel ? String(groqPrimaryModel).trim() : undefined,
      fastModel: groqFastModel ? String(groqFastModel).trim() : undefined,
      fallbackModel: groqFallbackModel ? String(groqFallbackModel).trim() : undefined,
    },
    {
      id: 'gemini',
      primaryModel: geminiPrimaryModel ? String(geminiPrimaryModel).trim() : undefined,
      fastModel: geminiFastModel ? String(geminiFastModel).trim() : undefined,
      fallbackModel: geminiFallbackModel ? String(geminiFallbackModel).trim() : undefined,
    },
    {
      id: 'openai',
      primaryModel: openaiPrimaryModel ? String(openaiPrimaryModel).trim() : undefined,
      fastModel: openaiFastModel ? String(openaiFastModel).trim() : undefined,
      fallbackModel: openaiFallbackModel ? String(openaiFallbackModel).trim() : undefined,
    },
  ];

  // Validate explicitly selected models against live provider catalog when discoverable
  for (const cfg of modelConfigsToSave) {
    const selectedModels = [cfg.primaryModel, cfg.fastModel, cfg.fallbackModel].filter((m): m is string => Boolean(m));
    if (selectedModels.length === 0) continue;
    const discovery = await discoverLiveModels(cfg.id);
    if (discovery.discovered && discovery.models.length > 0) {
      const accessibleSet = new Set(discovery.models);
      const invalid = selectedModels.find(m => !accessibleSet.has(m));
      if (invalid) {
        res.status(400).json({
          error: `Model '${invalid}' is not accessible for ${cfg.id}. Accessible models: ${discovery.models.slice(0, 12).join(', ')}`,
        });
        return;
      }
    }
  }

  // Update settings.json with non-secret URL/model preferences first and reset Supabase singleton
  const integrationModelUpdates: Record<string, Record<string, unknown>> = {};
  for (const cfg of modelConfigsToSave) {
    if (cfg.primaryModel || cfg.fastModel || cfg.fallbackModel) {
      integrationModelUpdates[cfg.id] = {
        ...((config.integrations as Record<string, Record<string, unknown>>)?.[cfg.id] ?? {}),
        ...(cfg.primaryModel ? { primaryModel: cfg.primaryModel } : {}),
        ...(cfg.fastModel ? { fastModel: cfg.fastModel } : {}),
        ...(cfg.fallbackModel ? { fallbackModel: cfg.fallbackModel } : {}),
      };
      updatedItems.push(`${cfg.id}_models`);
    }
  }
  if (Object.keys(integrationModelUpdates).length > 0) {
    nonSecretUpdates.integrations = integrationModelUpdates;
  }

  if (Object.keys(nonSecretUpdates).length > 0) {
    updateSettingsFile(nonSecretUpdates);
  }
  resetSupabase();

  // 2. Encrypt and store provider API keys in Supabase integrations + server vault
  const keyPairs: Array<{ id: string; key?: unknown; model?: string; fallbackModel?: string }> = [
    { id: 'groq', key: groqApiKey, model: groqPrimaryModel ? String(groqPrimaryModel).trim() : undefined, fallbackModel: groqFallbackModel ? String(groqFallbackModel).trim() : undefined },
    { id: 'gemini', key: geminiApiKey, model: geminiPrimaryModel ? String(geminiPrimaryModel).trim() : undefined, fallbackModel: geminiFallbackModel ? String(geminiFallbackModel).trim() : undefined },
    { id: 'openai', key: openaiApiKey, model: openaiPrimaryModel ? String(openaiPrimaryModel).trim() : undefined, fallbackModel: openaiFallbackModel ? String(openaiFallbackModel).trim() : undefined },
    { id: 'tavily', key: tavilyApiKey },
    { id: 'resend', key: resendApiKey },
  ];

  for (const entry of keyPairs) {
    if (entry.key !== undefined && String(entry.key).trim() !== '') {
      await upsertEncryptedProviderSecret(entry.id, String(entry.key), {
        primaryModel: entry.model,
        fallbackModel: entry.fallbackModel,
      });
      await syncToolReadinessForIntegration(entry.id, true);
      updatedItems.push(entry.id);
    }
  }

  // 3. Persist model selections & provider routing roles to Supabase integrations even without a key update
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      for (const cfg of modelConfigsToSave) {
        if (!cfg.primaryModel && !cfg.fastModel && !cfg.fallbackModel && primaryProvider !== cfg.id && fallbackProvider !== cfg.id) {
          continue;
        }
        const { data: existingRow } = await supabase
          .from('integrations')
          .select('id, metadata')
          .eq('integration_id', cfg.id)
          .maybeSingle();

        const prevMeta = (existingRow?.metadata && typeof existingRow.metadata === 'object' ? existingRow.metadata : {}) as Record<string, unknown>;
        const nextMeta = cfg.fastModel ? { ...prevMeta, fast_model: cfg.fastModel } : prevMeta;

        if (existingRow) {
          await supabase
            .from('integrations')
            .update({
              ...(cfg.primaryModel ? { primary_model: cfg.primaryModel } : {}),
              ...(cfg.fallbackModel ? { fallback_model: cfg.fallbackModel } : {}),
              ...(primaryProvider ? { is_primary: primaryProvider === cfg.id } : {}),
              ...(fallbackProvider ? { is_fallback: fallbackProvider === cfg.id } : {}),
              metadata: nextMeta,
            })
            .eq('integration_id', cfg.id);
        } else if (cfg.primaryModel || cfg.fastModel || cfg.fallbackModel) {
          const metaDef = DEFAULT_INTEGRATIONS.find(i => i.integration_id === cfg.id);
          await supabase.from('integrations').insert({
            integration_id: cfg.id,
            display_name: metaDef?.display_name ?? cfg.id,
            provider_type: 'llm',
            status: 'not_configured',
            primary_model: cfg.primaryModel ?? metaDef?.primary_model ?? null,
            fallback_model: cfg.fallbackModel ?? metaDef?.fallback_model ?? null,
            is_primary: primaryProvider ? primaryProvider === cfg.id : Boolean(metaDef?.is_primary),
            is_fallback: fallbackProvider ? fallbackProvider === cfg.id : false,
            priority: metaDef?.priority ?? 10,
            metadata: nextMeta,
          });
        }
      }
    } catch {
      // Non-fatal if DB unreachable
    }
  }

  // Update supabase row hint if DB reachable
  if ((supabaseUrl || supabaseServiceRoleKey) && isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      await supabase.from('integrations').update({
        base_url: config.supabase.url,
        credential_hint: maskCredential(config.supabase.serviceRoleKey),
        credential_set_at: new Date().toISOString(),
        status: 'configured',
      }).eq('integration_id', 'supabase');
    } catch {
      // Non-fatal if migrations not yet applied
    }
  }

  await audit({
    event_type: 'settings.updated',
    actor: req.auth?.sub ?? 'founder',
    description: `Updated integration settings securely (${updatedItems.join(', ') || 'preferences'})`,
  });

  res.json({
    message: 'Credentials encrypted and saved securely on server',
    ok: true,
    success: true,
    updated: updatedItems,
  });
});

// ── List all integrations (never returns credential values) ──
router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('integrations')
      .select([
        'id', 'integration_id', 'display_name', 'provider_type', 'status',
        'credential_hint', 'credential_set_at', 'primary_model', 'fallback_model',
        'is_primary', 'is_fallback', 'priority', 'last_tested_at', 'last_test_result',
        'last_test_latency_ms', 'last_test_error', 'capabilities', 'metadata', 'created_at', 'updated_at',
      ].join(','))
      .order('priority', { ascending: true });

    if (!error && data && data.length > 0) {
      // Strip _enc ciphertext from metadata before returning to API consumers
      const sanitized = (data as unknown as Array<Record<string, unknown>>).map((row) => {
        const meta = (row.metadata && typeof row.metadata === 'object' ? { ...(row.metadata as Record<string, unknown>) } : {});
        delete meta._enc;
        return { ...row, metadata: meta };
      });
      res.json({ integrations: sanitized });
      return;
    }
  } catch {
    // Supabase unavailable; proceed to fallback below
  }

  const integrationsConfig = (config.integrations as Record<string, { primaryModel?: string }>) ?? {};
  const integrations = await Promise.all(
    DEFAULT_INTEGRATIONS.map(async (item) => {
      const cred = await resolveProviderCredentialInfo(item.integration_id);
      const isConfigured = item.integration_id === 'searxng' ? Boolean(config.searxng.baseUrl) : Boolean(cred.key);
      return {
        ...item,
        id: `local-${item.integration_id}`,
        status: isConfigured ? 'configured' : 'not_configured',
        credential_hint: isConfigured ? cred.hint ?? null : null,
        primary_model: integrationsConfig[item.integration_id]?.primaryModel || item.primary_model,
      };
    })
  );

  res.json({ integrations });
});

// ── Get single integration ────────────────────────────────────
router.get(
  '/:id',
  param('id').isString().trim(),
  async (req: Request, res: Response): Promise<void> => {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('integrations')
      .select([
        'id', 'integration_id', 'display_name', 'provider_type', 'status',
        'credential_hint', 'credential_set_at', 'primary_model', 'fallback_model',
        'is_primary', 'is_fallback', 'priority', 'last_tested_at', 'last_test_result',
        'last_test_latency_ms', 'last_test_error', 'capabilities', 'metadata',
        'quota_used', 'quota_limit', 'quota_reset_at', 'created_at', 'updated_at',
      ].join(','))
      .eq('integration_id', req.params.id)
      .single();

    if (error || !data) throw new AppError(404, 'Integration not found');
    const row = data as unknown as Record<string, unknown>;
    const meta = (row.metadata && typeof row.metadata === 'object' ? { ...(row.metadata as Record<string, unknown>) } : {});
    delete meta._enc;
    res.json({ integration: { ...row, metadata: meta } });
  }
);

// ── Set / rotate credential ───────────────────────────────────
// NEVER logs the key value or stores plaintext in settings.json.
router.post(
  '/:integrationId/credential',
  param('integrationId').isString().trim().isLength({ min: 2, max: 50 }),
  body('key').isString().trim().isLength({ min: 8, max: 500 }).withMessage('API key must be 8–500 chars'),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const integrationId = String(req.params.integrationId);
    const { key } = req.body as { key: string };

    if (integrationId === 'supabase') {
      if (req.body.url) {
        const urlCheck = validateSupabaseProjectUrl(String(req.body.url));
        if (!urlCheck.valid) {
          res.status(400).json({ error: urlCheck.reason || 'Invalid Supabase URL' });
          return;
        }
        updateSettingsFile({ supabase: { url: urlCheck.normalizedUrl } });
        config.supabase.url = urlCheck.normalizedUrl!;
      }
      const { hint } = saveEncryptedVaultSecret('supabase_service_role', key);
      resetSupabase();
      res.json({
        message: 'Supabase credential encrypted and stored securely',
        integration_id: integrationId,
        hint,
        status: 'configured',
      });
      return;
    }

    const { hint } = await upsertEncryptedProviderSecret(integrationId, key);
    await syncToolReadinessForIntegration(integrationId, true);

    await audit({
      event_type: 'integration.credential_set',
      entity_type: 'integration',
      entity_id: integrationId,
      actor: req.auth?.sub ?? 'system',
      description: `Credential set for ${integrationId} (hint: ${hint})`,
    });

    res.json({
      message: 'Credential encrypted and stored securely',
      integration_id: integrationId,
      hint,
      status: 'configured',
    });
  }
);

// ── Update integration primary / fallback model ──────────────
router.patch(
  '/:integrationId/model',
  param('integrationId').isString().trim(),
  body('primaryModel').isString().trim().notEmpty(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }
    const integrationId = String(req.params.integrationId);
    const { primaryModel, fallbackModel } = req.body;

    updateSettingsFile({
      integrations: {
        [integrationId]: {
          ...((config.integrations as Record<string, Record<string, unknown>>)?.[integrationId] ?? {}),
          primaryModel,
          ...(fallbackModel ? { fallbackModel } : {}),
        },
      },
    });

    try {
      const supabase = getSupabase();
      await supabase
        .from('integrations')
        .update({
          primary_model: primaryModel,
          ...(fallbackModel ? { fallback_model: fallbackModel } : {}),
        })
        .eq('integration_id', integrationId);
    } catch {
      // Supabase write skipped if offline
    }

    res.json({
      message: 'Model updated successfully',
      integration_id: integrationId,
      primary_model: primaryModel,
    });
  }
);

// ── Test connection ───────────────────────────────────────────
router.post(
  '/:integrationId/test',
  param('integrationId').isString().trim(),
  async (req: Request, res: Response): Promise<void> => {
    const integrationId = String(req.params.integrationId);
    let integrationRow: Record<string, unknown> | null = null;

    if (isSupabaseConfigured()) {
      try {
        const supabase = getSupabase();
        const { data } = await supabase
          .from('integrations')
          .select('*')
          .eq('integration_id', integrationId)
          .maybeSingle();
        integrationRow = data as Record<string, unknown> | null;
      } catch {
        integrationRow = null;
      }
    }

    const result = await testIntegrationConnection({
      integration_id: integrationId,
      status: (integrationRow?.status as string | undefined) ?? 'not_configured',
      metadata: (integrationRow?.metadata as Record<string, unknown> | undefined) ?? {},
    });

    await persistIntegrationTestResult(integrationId, result);
    if (result.success) {
      await syncToolReadinessForIntegration(integrationId, true);
    }

    await audit({
      event_type: 'integration.tested',
      entity_type: 'integration',
      entity_id: integrationId,
      actor: req.auth?.sub ?? 'system',
      description: `Connection test for ${integrationId}: ${result.success ? 'PASSED' : 'FAILED'} (${result.latencyMs}ms)`,
    });

    // Return unified contract compatible with both `data.success` and `data.result.success`
    res.json({
      success: result.success,
      connected: result.connected,
      configured: result.configured,
      status: result.status,
      latencyMs: result.latencyMs,
      detail: result.detail,
      error: result.error,
      errorCategory: result.errorCategory,
      checkedAt: result.checkedAt,
      message: result.detail || result.error || (result.success ? 'Connected' : 'Connection check failed'),
      result,
    });
  }
);

// ── Enable / disable integration ─────────────────────────────
router.patch(
  '/:integrationId/status',
  param('integrationId').isString().trim(),
  body('enabled').isBoolean(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Validation failed', details: errors.array() });
      return;
    }

    const { integrationId } = req.params;
    const { enabled } = req.body as { enabled: boolean };
    const supabase = getSupabase();

    const { data: integration } = await supabase
      .from('integrations')
      .select('id, status, display_name')
      .eq('integration_id', integrationId)
      .single();

    if (!integration) throw new AppError(404, 'Integration not found');

    const newStatus = enabled
      ? (integration.status === 'disabled' ? 'configured' : integration.status)
      : 'disabled';

    await supabase.from('integrations')
      .update({ status: newStatus })
      .eq('integration_id', integrationId);

    await audit({
      event_type: enabled ? 'integration.enabled' : 'integration.disabled',
      entity_type: 'integration',
      entity_id: integrationId,
      actor: req.auth?.sub ?? 'system',
      description: `${integration.display_name} ${enabled ? 'enabled' : 'disabled'}`,
    });

    res.json({ integration_id: integrationId, status: newStatus });
  }
);

export default router;
