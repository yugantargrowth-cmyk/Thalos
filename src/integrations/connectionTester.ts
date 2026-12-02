import { decryptCredential } from '../lib/vault.js';
import {
  config,
  getEncryptedVaultHint,
  getEncryptedVaultSecret,
  isPlaceholderProviderKey,
  isPlaceholderSupabaseKey,
  isPlaceholderSupabaseUrl,
  isSupabaseConfigured,
  maskSecret,
  validateSupabaseProjectUrl,
} from '../lib/config.js';
import { getSupabase } from '../lib/supabase.js';

export type ErrorCategory =
  | 'missing_config'
  | 'invalid_project'
  | 'invalid_credentials'
  | 'permission_error'
  | 'network_error'
  | 'service_outage'
  | 'unknown';

interface IntegrationRow {
  integration_id: string;
  status?: string;
  metadata?: Record<string, unknown>;
}

export interface TestResult {
  provider: string;
  success: boolean;
  configured: boolean;
  connected: boolean;
  status: 'connected' | 'disconnected' | 'not_configured' | 'error';
  errorCategory?: ErrorCategory;
  latencyMs: number;
  error?: string;
  detail?: string;
  checkedAt: string;
}

const PROVIDER_ENV_MAP: Record<string, string> = {
  groq: 'GROQ_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  tavily: 'TAVILY_API_KEY',
  resend: 'RESEND_API_KEY',
  cloudflare: 'CLOUDFLARE_API_KEY',
};

export function sanitizeProviderError(message: string, secrets: string[] = []): string {
  let clean = (message || 'Unknown error')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]')
    .replace(/api_key=[^&\s]+/gi, 'api_key=[REDACTED]')
    .replace(/gsk_[A-Za-z0-9_-]+/g, 'gsk_[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]+/g, 'AIza[REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]+/g, 'sk-[REDACTED]')
    .replace(/eyJ[A-Za-z0-9._-]+/g, 'eyJ[REDACTED]');

  for (const s of secrets) {
    if (s && s.length >= 6) {
      clean = clean.split(s).join('[REDACTED]');
    }
  }
  return clean.slice(0, 300);
}

function classifyHttpStatus(status: number, bodyText: string): { category: ErrorCategory; message: string } {
  const lower = (bodyText || '').toLowerCase();
  if (status === 401 || lower.includes('invalid api key') || lower.includes('invalid_api_key') || lower.includes('api_key_invalid')) {
    return { category: 'invalid_credentials', message: `Invalid credentials (HTTP ${status})` };
  }
  if (status === 403 || lower.includes('permission') || lower.includes('forbidden')) {
    return { category: 'permission_error', message: `Permission denied by provider (HTTP ${status})` };
  }
  if (status === 400 && (lower.includes('api key') || lower.includes('key not valid'))) {
    return { category: 'invalid_credentials', message: `Invalid API key rejected by provider (HTTP 400)` };
  }
  if (status === 429 || status >= 500) {
    return {
      category: 'service_outage',
      message: status === 429 ? 'Provider rate limited (HTTP 429)' : `Provider service unavailable (HTTP ${status})`,
    };
  }
  return { category: 'unknown', message: `Provider returned HTTP ${status}` };
}

function classifyThrownError(err: unknown, secrets: string[] = []): { category: ErrorCategory; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const safe = sanitizeProviderError(raw, secrets);
  const lower = safe.toLowerCase();

  if (
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return { category: 'network_error', message: safe };
  }

  return { category: 'unknown', message: safe };
}

/**
 * Resolve credential for a provider in strict priority:
 * 1) Encrypted Supabase integrations table metadata._enc (live UI updates)
 * 2) Server-side encrypted vault file (.thalos.vault.json)
 * 3) Valid non-placeholder server environment variable
 * 4) In-memory config.integrations (e.g. unit test overrides)
 */
export async function resolveProviderCredentialInfo(
  integrationId: string,
  integrationRow?: IntegrationRow | null
): Promise<{ key: string | null; hint?: string; source: 'env' | 'db_vault' | 'local_vault' | 'memory' | 'none' }> {
  if (integrationId === 'searxng') {
    const baseUrl = config.searxng.baseUrl?.trim();
    if (!baseUrl) {
      return { key: null, source: 'none' };
    }
    return {
      key: baseUrl,
      hint: baseUrl,
      source: process.env.SEARXNG_BASE_URL ? 'env' : 'memory',
    };
  }

  if (integrationId === 'supabase') {
    if (!isSupabaseConfigured()) {
      return { key: null, source: 'none' };
    }
    return {
      key: config.supabase.serviceRoleKey,
      hint: maskSecret(config.supabase.serviceRoleKey),
      source: process.env.SUPABASE_SERVICE_ROLE_KEY ? 'env' : 'local_vault',
    };
  }

  // 1. Try row passed in or query DB if configured
  let row = integrationRow;
  if (!row && isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      const { data } = await supabase
        .from('integrations')
        .select('integration_id, status, metadata, credential_hint')
        .eq('integration_id', integrationId)
        .maybeSingle();
      row = data as IntegrationRow | null;
    } catch {
      row = null;
    }
  }

  const enc = (row?.metadata as Record<string, string> | undefined)?._enc;
  if (enc) {
    try {
      const decrypted = decryptCredential(enc);
      if (decrypted && decrypted.trim() && !isPlaceholderProviderKey(decrypted)) {
        return { key: decrypted.trim(), hint: maskSecret(decrypted.trim()), source: 'db_vault' };
      }
    } catch {
      // Fall through to local encrypted vault
    }
  }

  // 2. Local server-side encrypted vault (.thalos.vault.json)
  const vaultSecret = getEncryptedVaultSecret(integrationId);
  if (vaultSecret && vaultSecret.trim() && !isPlaceholderProviderKey(vaultSecret)) {
    return {
      key: vaultSecret.trim(),
      hint: getEncryptedVaultHint(integrationId) || maskSecret(vaultSecret.trim()),
      source: 'local_vault',
    };
  }

  // 3. Valid non-placeholder server environment variable
  const envName = PROVIDER_ENV_MAP[integrationId];
  const envVal = envName ? process.env[envName]?.trim() : '';
  if (envVal && !isPlaceholderProviderKey(envVal)) {
    return { key: envVal, hint: maskSecret(envVal), source: 'env' };
  }

  // 4. In-memory override
  const memVal = (config.integrations as Record<string, { apiKey?: string }> | undefined)?.[integrationId]?.apiKey;
  if (memVal && typeof memVal === 'string' && memVal.trim() && !isPlaceholderProviderKey(memVal)) {
    return { key: memVal.trim(), hint: maskSecret(memVal.trim()), source: 'memory' };
  }

  return { key: null, source: 'none' };
}

export async function testIntegrationConnection(integration: IntegrationRow): Promise<TestResult> {
  const start = Date.now();
  const checkedAt = new Date().toISOString();
  const provider = integration.integration_id;

  if (provider === 'supabase') {
    const url = config.supabase.url;
    const key = config.supabase.serviceRoleKey;

    if (isPlaceholderSupabaseUrl(url) || isPlaceholderSupabaseKey(key)) {
      return {
        provider,
        success: false,
        configured: false,
        connected: false,
        status: 'not_configured',
        errorCategory: 'missing_config',
        latencyMs: Date.now() - start,
        error: 'Supabase URL or Service Role Key is not configured',
        checkedAt,
      };
    }

    const urlCheck = validateSupabaseProjectUrl(url);
    if (!urlCheck.valid) {
      return {
        provider,
        success: false,
        configured: true,
        connected: false,
        status: 'error',
        errorCategory: 'invalid_project',
        latencyMs: Date.now() - start,
        error: urlCheck.reason || 'Supabase URL does not match expected project',
        checkedAt,
      };
    }

    try {
      const { default: nodeFetch } = await import('node-fetch');
      const restResp = await nodeFetch(`${urlCheck.normalizedUrl}/rest/v1/`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(5000),
      });

      if (!restResp.ok) {
        const bodyText = await restResp.text().catch(() => '');
        const classified = classifyHttpStatus(restResp.status, bodyText);
        return {
          provider,
          success: false,
          configured: true,
          connected: false,
          status: 'error',
          errorCategory: classified.category,
          latencyMs: Date.now() - start,
          error: sanitizeProviderError(classified.message, [key]),
          checkedAt,
        };
      }

      // Check whether THALOS core schema tables are applied
      const schemaResp = await nodeFetch(`${urlCheck.normalizedUrl}/rest/v1/integrations?select=integration_id&limit=1`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(5000),
      });

      const schemaReady = schemaResp.ok;
      return {
        provider,
        success: true,
        configured: true,
        connected: true,
        status: 'connected',
        latencyMs: Date.now() - start,
        detail: schemaReady
          ? `Connected to project ${urlCheck.projectRef} (schema ready)`
          : `Authenticated to project ${urlCheck.projectRef}; apply SQL migrations 001–011 in Supabase SQL Editor`,
        checkedAt,
      };
    } catch (err) {
      const classified = classifyThrownError(err, [key]);
      return {
        provider,
        success: false,
        configured: true,
        connected: false,
        status: 'error',
        errorCategory: classified.category,
        latencyMs: Date.now() - start,
        error: classified.message,
        checkedAt,
      };
    }
  }

  if (provider === 'searxng') {
    if (!config.searxng.baseUrl) {
      return {
        provider,
        success: false,
        configured: false,
        connected: false,
        status: 'not_configured',
        errorCategory: 'missing_config',
        latencyMs: Date.now() - start,
        error: 'SEARXNG_BASE_URL is not configured',
        checkedAt,
      };
    }
    try {
      const { default: nodeFetch } = await import('node-fetch');
      const resp = await nodeFetch(`${config.searxng.baseUrl}/healthz`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) {
        const classified = classifyHttpStatus(resp.status, '');
        return {
          provider,
          success: false,
          configured: true,
          connected: false,
          status: 'error',
          errorCategory: classified.category,
          latencyMs: Date.now() - start,
          error: classified.message,
          checkedAt,
        };
      }
      return {
        provider,
        success: true,
        configured: true,
        connected: true,
        status: 'connected',
        latencyMs: Date.now() - start,
        detail: `SearXNG healthy (HTTP ${resp.status})`,
        checkedAt,
      };
    } catch (err) {
      const classified = classifyThrownError(err);
      return {
        provider,
        success: false,
        configured: true,
        connected: false,
        status: 'error',
        errorCategory: classified.category,
        latencyMs: Date.now() - start,
        error: classified.message,
        checkedAt,
      };
    }
  }

  const credInfo = await resolveProviderCredentialInfo(provider, integration);
  if (!credInfo.key) {
    return {
      provider,
      success: false,
      configured: false,
      connected: false,
      status: 'not_configured',
      errorCategory: 'missing_config',
      latencyMs: Date.now() - start,
      error: `No credential configured for ${provider}`,
      checkedAt,
    };
  }

  try {
    const result = await runAuthenticatedLiveTest(provider, credInfo.key);
    return {
      provider,
      ...result,
      configured: true,
      connected: result.success,
      status: result.success ? 'connected' : 'error',
      latencyMs: Date.now() - start,
      checkedAt,
    };
  } catch (err) {
    const classified = classifyThrownError(err, [credInfo.key]);
    return {
      provider,
      success: false,
      configured: true,
      connected: false,
      status: 'error',
      errorCategory: classified.category,
      latencyMs: Date.now() - start,
      error: classified.message,
      checkedAt,
    };
  }
}

async function runAuthenticatedLiveTest(
  integrationId: string,
  key: string
): Promise<{ success: boolean; errorCategory?: ErrorCategory; error?: string; detail?: string }> {
  const { default: nodeFetch } = await import('node-fetch');

  switch (integrationId) {
    case 'groq': {
      const resp = await nodeFetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const classified = classifyHttpStatus(resp.status, bodyText);
        return { success: false, errorCategory: classified.category, error: sanitizeProviderError(classified.message, [key]) };
      }
      const data = (await resp.json()) as { data?: unknown[] };
      if (!Array.isArray(data?.data)) {
        return { success: false, errorCategory: 'unknown', error: 'Unexpected response payload from Groq API' };
      }
      return { success: true, detail: `${data.data.length} Groq models available` };
    }

    case 'gemini': {
      const resp = await nodeFetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const classified = classifyHttpStatus(resp.status, bodyText);
        return { success: false, errorCategory: classified.category, error: sanitizeProviderError(classified.message, [key]) };
      }
      const data = (await resp.json()) as { models?: unknown[] };
      if (!Array.isArray(data?.models)) {
        return { success: false, errorCategory: 'unknown', error: 'Unexpected response payload from Gemini API' };
      }
      return { success: true, detail: `${data.models.length} Gemini models available` };
    }

    case 'openai': {
      const resp = await nodeFetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const classified = classifyHttpStatus(resp.status, bodyText);
        return { success: false, errorCategory: classified.category, error: sanitizeProviderError(classified.message, [key]) };
      }
      const data = (await resp.json()) as { data?: unknown[] };
      return { success: true, detail: `${data.data?.length ?? 0} OpenAI models available` };
    }

    case 'tavily': {
      const resp = await nodeFetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: key, query: 'test', max_results: 1 }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const classified = classifyHttpStatus(resp.status, bodyText);
        return { success: false, errorCategory: classified.category, error: sanitizeProviderError(classified.message, [key]) };
      }
      return { success: true, detail: 'Tavily search API verified' };
    }

    case 'resend': {
      const resp = await nodeFetch('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const classified = classifyHttpStatus(resp.status, bodyText);
        return { success: false, errorCategory: classified.category, error: sanitizeProviderError(classified.message, [key]) };
      }
      return { success: true, detail: 'Resend email API verified' };
    }

    case 'cloudflare': {
      const resp = await nodeFetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const classified = classifyHttpStatus(resp.status, bodyText);
        return { success: false, errorCategory: classified.category, error: sanitizeProviderError(classified.message, [key]) };
      }
      return { success: true, detail: 'Cloudflare API token verified' };
    }

    default:
      return { success: false, errorCategory: 'unknown', error: `No test implemented for integration: ${integrationId}` };
  }
}
