/**
 * LLM Client — Provider Abstraction and Tool-Call Normalization
 * ─────────────────────────────────────────────────────────────
 * Normalizes chat and tool-calling across providers:
 * Priority: Groq (fast) → Gemini (quality) → Cloudflare (last resort)
 *
 * Implements:
 * - Provider capability discovery (L09-AC-01)
 * - Model routing & fallback policy (L09-AC-02)
 * - Normalized tool calling across Groq and Gemini (L09-AC-03)
 * - Timeout enforcement & abort controllers (L09-AC-07)
 * - Sensitive payload protection & credential redaction (L09-AC-09)
 */

import Groq from 'groq-sdk';
import { getSupabase } from '../lib/supabase.js';
import { decryptCredential } from '../lib/vault.js';
import { logger } from '../lib/logger.js';
import { config, getEncryptedVaultSecret, isPlaceholderProviderKey } from '../lib/config.js';

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LLMToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: LLMToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface LLMResponse {
  content: string;
  model: string;
  provider: string;
  tokens_used: number;
  tool_calls?: LLMToolCall[];
  finish_reason?: string;
}

export interface LLMOptions {
  model?: string;
  provider?: string;
  capability?: 'fast' | 'quality'; // fast=groq, quality=gemini
  max_tokens?: number;
  temperature?: number;
  tools?: ToolDefinition[];
  tool_choice?: 'auto' | 'none' | 'required';
  timeout_ms?: number;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: 'gemini' | 'groq' | 'openai' | 'cloudflare';
  recommended?: boolean;
  contextWindow?: string;
  speed?: 'Ultra Fast' | 'Fast' | 'Balanced' | 'Deep Reasoning';
  capabilities?: string[];
}

export const DEFAULT_PROVIDER_MODELS: Record<
  'groq' | 'gemini' | 'openai' | 'cloudflare',
  { quality: string; fast: string; fallback: string }
> = {
  groq: { quality: 'openai/gpt-oss-120b', fast: 'openai/gpt-oss-20b', fallback: 'openai/gpt-oss-20b' },
  gemini: { quality: 'gemini-2.5-flash', fast: 'gemini-2.5-flash', fallback: 'gemini-1.5-pro' },
  openai: { quality: 'gpt-4o-mini', fast: 'gpt-4o-mini', fallback: 'gpt-4o' },
  cloudflare: {
    quality: '@cf/meta/llama-3.1-8b-instruct',
    fast: '@cf/meta/llama-3.1-8b-instruct',
    fallback: '@cf/meta/llama-3.1-8b-instruct',
  },
};

export const AVAILABLE_MODELS: ModelInfo[] = [
  // Google Gemini
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', provider: 'gemini', recommended: true, contextWindow: '1M tokens', speed: 'Ultra Fast', capabilities: ['chat', 'tools', 'vision'] },
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', provider: 'gemini', contextWindow: '2M tokens', speed: 'Deep Reasoning', capabilities: ['chat', 'tools', 'code'] },
  { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', provider: 'gemini', contextWindow: '1M tokens', speed: 'Ultra Fast', capabilities: ['chat', 'tools'] },
  { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', provider: 'gemini', contextWindow: '1M tokens', speed: 'Fast', capabilities: ['chat', 'tools'] },
  { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', provider: 'gemini', contextWindow: '2M tokens', speed: 'Balanced', capabilities: ['chat', 'tools'] },

  // Groq (confirmed accessible catalog)
  { id: 'openai/gpt-oss-120b', name: 'OpenAI GPT-OSS 120B (Groq)', provider: 'groq', recommended: true, contextWindow: '128K tokens', speed: 'Balanced', capabilities: ['chat', 'tools'] },
  { id: 'openai/gpt-oss-20b', name: 'OpenAI GPT-OSS 20B (Groq)', provider: 'groq', recommended: true, contextWindow: '128K tokens', speed: 'Ultra Fast', capabilities: ['chat', 'tools'] },
  { id: 'openai/gpt-oss-safeguard-20b', name: 'OpenAI GPT-OSS Safeguard 20B (Groq)', provider: 'groq', contextWindow: '128K tokens', speed: 'Ultra Fast', capabilities: ['chat', 'tools'] },
  { id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (Groq)', provider: 'groq', contextWindow: '128K tokens', speed: 'Fast', capabilities: ['chat', 'tools'] },

  // OpenAI
  { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai', contextWindow: '128K tokens', speed: 'Deep Reasoning', capabilities: ['chat', 'tools', 'vision'] },
  { id: 'gpt-4o-mini', name: 'GPT-4o Mini', provider: 'openai', recommended: true, contextWindow: '128K tokens', speed: 'Ultra Fast', capabilities: ['chat', 'tools'] },
  { id: 'o3-mini', name: 'o3-mini', provider: 'openai', contextWindow: '200K tokens', speed: 'Deep Reasoning', capabilities: ['chat', 'reasoning'] },

  // Cloudflare Workers AI
  { id: '@cf/meta/llama-3.1-8b-instruct', name: 'Cloudflare Llama 3.1 8B', provider: 'cloudflare', contextWindow: '8K tokens', speed: 'Balanced', capabilities: ['chat'] },
];

export interface ProviderCapability {
  provider: string;
  configured: boolean;
  chat: boolean;
  toolCalling: boolean;
  embeddings: boolean;
  primaryModel: string;
  fallbackModel?: string;
}

const PROVIDER_ENV_KEYS: Record<string, string> = {
  groq: 'GROQ_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  cloudflare: 'CLOUDFLARE_API_KEY',
};

/** Retrieve and decrypt a provider API key from encrypted DB integrations, server vault, or env */
async function getProviderKey(integrationId: string): Promise<string> {
  try {
    const supabase = getSupabase();
    const { data } = await supabase
      .from('integrations')
      .select('metadata, status')
      .eq('integration_id', integrationId)
      .single();

    if (data && ['configured', 'connected', 'tested', 'operational'].includes(data.status)) {
      const enc = (data.metadata as Record<string, string>)?._enc;
      if (enc) {
        const dec = decryptCredential(enc);
        if (dec && !isPlaceholderProviderKey(dec)) {
          return dec;
        }
      }
    }
  } catch {
    // Fall through to encrypted server vault, env, or in-memory override
  }

  const vaultKey = getEncryptedVaultSecret(integrationId);
  if (vaultKey && vaultKey.trim() && !isPlaceholderProviderKey(vaultKey)) {
    return vaultKey.trim();
  }

  const envName = PROVIDER_ENV_KEYS[integrationId];
  const envKey = envName ? process.env[envName]?.trim() : '';
  if (envKey && !isPlaceholderProviderKey(envKey)) {
    return envKey;
  }

  const settingsKey = (config.integrations as Record<string, { apiKey?: string }>)?.[integrationId]?.apiKey;
  if (settingsKey && typeof settingsKey === 'string' && settingsKey.trim() && !isPlaceholderProviderKey(settingsKey)) {
    return settingsKey.trim();
  }

  throw new Error(`Integration '${integrationId}' is not configured in server environment or encrypted vault`);
}

/** Resolve user-selected primary/quality, fast, and fallback models for a provider (DB > settings > defaults) */
export async function getProviderModelConfig(
  integrationId: 'groq' | 'gemini' | 'openai' | 'cloudflare'
): Promise<{ quality: string; fast: string; fallback: string }> {
  const defaults = DEFAULT_PROVIDER_MODELS[integrationId];
  const settingsEntry = (config.integrations as Record<string, { primaryModel?: string; fastModel?: string; fallbackModel?: string }>)?.[integrationId];

  let dbPrimary: string | undefined;
  let dbFallback: string | undefined;
  let dbFast: string | undefined;

  try {
    const supabase = getSupabase();
    const { data } = await supabase
      .from('integrations')
      .select('primary_model, fallback_model, metadata')
      .eq('integration_id', integrationId)
      .single();

    if (data) {
      if (typeof data.primary_model === 'string' && data.primary_model.trim()) {
        dbPrimary = data.primary_model.trim();
      }
      if (typeof data.fallback_model === 'string' && data.fallback_model.trim()) {
        dbFallback = data.fallback_model.trim();
      }
      const metaFast = (data.metadata as Record<string, unknown> | null)?.fast_model;
      if (typeof metaFast === 'string' && metaFast.trim()) {
        dbFast = metaFast.trim();
      }
    }
  } catch {
    // Fall back to config.integrations and defaults
  }

  const quality = dbPrimary || settingsEntry?.primaryModel?.trim() || defaults.quality;
  const fallback = dbFallback || settingsEntry?.fallbackModel?.trim() || defaults.fallback;
  const fast = dbFast || settingsEntry?.fastModel?.trim() || dbFallback || settingsEntry?.fallbackModel?.trim() || defaults.fast;

  return { quality, fast, fallback };
}

/** Discover live accessible models from a configured provider */
export async function discoverLiveModels(
  provider: 'groq' | 'gemini' | 'openai'
): Promise<{ discovered: boolean; models: string[]; error?: string }> {
  try {
    const key = await getProviderKey(provider);
    const { default: nodeFetch } = await import('node-fetch');

    if (provider === 'groq') {
      const resp = await nodeFetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5000) as any,
      });
      if (!resp.ok) {
        return { discovered: false, models: [], error: `Groq API HTTP ${resp.status}` };
      }
      const data = (await resp.json()) as { data?: Array<{ id?: string }> };
      const ids = (data.data ?? [])
        .map(m => m.id)
        .filter((id): id is string => Boolean(id && !id.startsWith('whisper-') && !id.includes('prompt-guard') && !id.includes('orpheus')));
      return { discovered: true, models: ids };
    }

    if (provider === 'gemini') {
      const resp = await nodeFetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(5000) as any,
      });
      if (!resp.ok) {
        return { discovered: false, models: [], error: `Gemini API HTTP ${resp.status}` };
      }
      const data = (await resp.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
      const ids = (data.models ?? [])
        .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
        .map(m => (m.name ?? '').replace(/^models\//, ''))
        .filter(Boolean);
      return { discovered: true, models: ids };
    }

    if (provider === 'openai') {
      const resp = await nodeFetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5000) as any,
      });
      if (!resp.ok) {
        return { discovered: false, models: [], error: `OpenAI API HTTP ${resp.status}` };
      }
      const data = (await resp.json()) as { data?: Array<{ id?: string }> };
      const ids = (data.data ?? [])
        .map(m => m.id)
        .filter((id): id is string => Boolean(id && (id.startsWith('gpt-') || id.startsWith('o'))));
      return { discovered: true, models: ids };
    }

    return { discovered: false, models: [] };
  } catch (err) {
    const safeMsg = (err instanceof Error ? err.message : String(err)).replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
    return { discovered: false, models: [], error: safeMsg };
  }
}

export type LlmFailureCategory =
  | 'configuration_needed'
  | 'invalid_credentials'
  | 'unsupported_model'
  | 'rate_limited'
  | 'provider_outage'
  | 'provider_error';

/** Classify an aggregated LLM failure without misreporting configured providers as unconfigured */
export function classifyLlmError(err: unknown): {
  category: LlmFailureCategory;
  message: string;
  sanitizedDetail: string;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const sanitizedDetail = raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]')
    .replace(/gsk_[A-Za-z0-9_-]+/g, 'gsk_[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]+/g, 'AIza[REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]+/g, 'sk-[REDACTED]');

  const lines = sanitizedDetail
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('All LLM providers failed'));

  const providerLines = lines.length > 0 ? lines : [sanitizedDetail];
  const isMissingConfigLine = (line: string): boolean => {
    const low = line.toLowerCase();
    const hasApiFailure =
      low.includes('401') ||
      low.includes('403') ||
      low.includes('404') ||
      low.includes('429') ||
      low.includes('500') ||
      low.includes('502') ||
      low.includes('503') ||
      low.includes('model_not_found') ||
      low.includes('invalid_api_key') ||
      low.includes('rate_limit') ||
      low.includes('timeout');
    if (hasApiFailure) return false;
    return (
      low.includes('not configured') ||
      low.includes('no key configured') ||
      low.includes('missing api key')
    );
  };
  const configuredFailures = providerLines.filter(l => !isMissingConfigLine(l));

  if (configuredFailures.length === 0) {
    return {
      category: 'configuration_needed',
      message:
        'No live LLM provider API key is configured yet. Please open **Execution & Settings → Integrations** to enter your Groq or Gemini API key.',
      sanitizedDetail,
    };
  }

  const joined = configuredFailures.join(' | ');
  const lower = joined.toLowerCase();

  if (lower.includes('401') || lower.includes('403') || lower.includes('invalid_api_key') || lower.includes('api_key_invalid') || lower.includes('unauthorized')) {
    return {
      category: 'invalid_credentials',
      message: `Configured AI provider rejected the API credentials (${joined.slice(0, 220)}). Verify or update your key in **Execution & Settings → Integrations**.`,
      sanitizedDetail,
    };
  }

  if (lower.includes('model_not_found') || lower.includes('does not exist or you do not have access') || lower.includes('404')) {
    return {
      category: 'unsupported_model',
      message: `Selected AI model is unavailable or not enabled for your provider key (${joined.slice(0, 220)}). Choose an accessible model in **Execution & Settings → Integrations**.`,
      sanitizedDetail,
    };
  }

  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('rate_limit') || lower.includes('quota')) {
    return {
      category: 'rate_limited',
      message: `AI provider rate limit or quota exceeded (${joined.slice(0, 220)}). Retry shortly or select a fallback provider in **Execution & Settings → Integrations**.`,
      sanitizedDetail,
    };
  }

  if (lower.includes('500') || lower.includes('502') || lower.includes('503') || lower.includes('504') || lower.includes('timeout') || lower.includes('econnrefused') || lower.includes('etimedout')) {
    return {
      category: 'provider_outage',
      message: `AI provider is temporarily unavailable (${joined.slice(0, 220)}).`,
      sanitizedDetail,
    };
  }

  return {
    category: 'provider_error',
    message: `AI provider request failed (${joined.slice(0, 220)}).`,
    sanitizedDetail,
  };
}

/** Discover configured LLM providers and their capabilities (L09-AC-01) */
export async function getAvailableProviders(): Promise<ProviderCapability[]> {
  const [groqCfg, geminiCfg, openaiCfg] = await Promise.all([
    getProviderModelConfig('groq'),
    getProviderModelConfig('gemini'),
    getProviderModelConfig('openai'),
  ]);

  const providers: ProviderCapability[] = [
    {
      provider: 'groq',
      configured: false,
      chat: true,
      toolCalling: true,
      embeddings: false,
      primaryModel: groqCfg.quality,
      fallbackModel: groqCfg.fallback,
    },
    {
      provider: 'gemini',
      configured: false,
      chat: true,
      toolCalling: true,
      embeddings: true,
      primaryModel: geminiCfg.quality,
      fallbackModel: geminiCfg.fallback,
    },
    {
      provider: 'openai',
      configured: false,
      chat: true,
      toolCalling: true,
      embeddings: false,
      primaryModel: openaiCfg.quality,
      fallbackModel: openaiCfg.fallback,
    },
    {
      provider: 'cloudflare',
      configured: false,
      chat: true,
      toolCalling: false, // Explicit: Cloudflare Workers AI does not normalize function calling in this tier
      embeddings: false,
      primaryModel: DEFAULT_PROVIDER_MODELS.cloudflare.quality,
    },
  ];

  for (const p of providers) {
    try {
      const key = await getProviderKey(p.provider);
      p.configured = Boolean(key && key.trim().length > 0);
    } catch {
      p.configured = false;
    }
  }

  return providers;
}

function injectRuntimeIdentity(messages: LLMMessage[], provider: string, model: string): LLMMessage[] {
  const note = `\n\n[Runtime Model Identity: provider=${provider}, model=${model}. If asked which AI model or provider is responding, state this exact provider (${provider}) and model ID (${model}). Never claim to be GPT-4, GPT-4-turbo, ChatGPT, or any model that did not generate this response.]`;
  let injected = false;
  return messages.map((m) => {
    if (!injected && m.role === 'system') {
      injected = true;
      return { ...m, content: `${m.content}${note}` };
    }
    return m;
  });
}

/** Call Groq — fast tier, native tool calling */
async function callGroq(messages: LLMMessage[], options: LLMOptions): Promise<LLMResponse> {
  const key = await getProviderKey('groq');
  const timeoutMs = options.timeout_ms ?? 30000;
  const groq = new Groq({ apiKey: key, timeout: timeoutMs });

  const modelCfg = await getProviderModelConfig('groq');
  const model = options.model ?? (options.capability === 'fast' ? modelCfg.fast : modelCfg.quality);

  const formatForGroq = (msgs: LLMMessage[]): Groq.Chat.ChatCompletionMessageParam[] =>
    msgs.map(m => {
      if (m.role === 'tool') {
        return {
          role: 'tool',
          tool_call_id: m.tool_call_id || 'unknown_call',
          content: m.content,
        } as Groq.Chat.ChatCompletionToolMessageParam;
      }
      if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.tool_calls.map(tc => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.function.name,
              arguments: tc.function.arguments,
            },
          })),
        } as Groq.Chat.ChatCompletionAssistantMessageParam;
      }
      return {
        role: m.role as 'system' | 'user' | 'assistant',
        content: m.content,
      };
    });

  const tools = options.tools && options.tools.length > 0
    ? (options.tools as Groq.Chat.ChatCompletionTool[])
    : undefined;

  let activeModel = model;
  let response;
  try {
    response = await groq.chat.completions.create({
      model: activeModel,
      messages: formatForGroq(injectRuntimeIdentity(messages, 'groq', activeModel)),
      tools,
      tool_choice: tools ? (options.tool_choice ?? 'auto') : undefined,
      max_tokens: options.max_tokens ?? 2048,
      temperature: options.temperature ?? 0.3,
    });
  } catch (err) {
    if (!options.model && modelCfg.fallback && modelCfg.fallback !== activeModel) {
      activeModel = modelCfg.fallback;
      response = await groq.chat.completions.create({
        model: activeModel,
        messages: formatForGroq(injectRuntimeIdentity(messages, 'groq', activeModel)),
        tools,
        tool_choice: tools ? (options.tool_choice ?? 'auto') : undefined,
        max_tokens: options.max_tokens ?? 2048,
        temperature: options.temperature ?? 0.3,
      });
    } else {
      throw err;
    }
  }

  const resolvedModel = (response as { model?: string }).model || activeModel;
  const choice = response.choices[0];
  const toolCalls: LLMToolCall[] | undefined = choice.message.tool_calls?.map(tc => ({
    id: tc.id,
    type: 'function',
    function: {
      name: tc.function.name,
      arguments: tc.function.arguments,
    },
  }));

  return {
    content: choice.message.content ?? '',
    model: resolvedModel,
    provider: 'groq',
    tokens_used: response.usage?.total_tokens ?? 0,
    tool_calls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
    finish_reason: choice.finish_reason ?? undefined,
  };
}

/** Call Gemini via REST — quality tier, function declarations */
async function callGemini(messages: LLMMessage[], options: LLMOptions): Promise<LLMResponse> {
  const key = await getProviderKey('gemini');
  const timeoutMs = options.timeout_ms ?? 30000;
  const modelCfg = await getProviderModelConfig('gemini');
  const model = options.model ?? (options.capability === 'fast' ? modelCfg.fast : modelCfg.quality);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const identMessages = injectRuntimeIdentity(messages, 'gemini', model);
  // Format contents for Gemini
  const contents = identMessages
    .filter(m => m.role !== 'system')
    .map(m => {
      if (m.role === 'tool') {
        return {
          role: 'user',
          parts: [{ text: `[Tool Result (${m.name || 'tool'})]: ${m.content}` }],
        };
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content || '' }],
      };
    });

  const systemMsg = identMessages.find(m => m.role === 'system');

  // Map tools to Gemini functionDeclarations if provided
  let geminiTools: Array<{ functionDeclarations: Array<Record<string, unknown>> }> | undefined;
  if (options.tools && options.tools.length > 0) {
    geminiTools = [
      {
        functionDeclarations: options.tools.map(t => ({
          name: t.function.name,
          description: t.function.description,
          parameters: t.function.parameters,
        })),
      },
    ];
  }

  const body = {
    contents,
    ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg.content }] } } : {}),
    ...(geminiTools ? { tools: geminiTools } : {}),
    generationConfig: {
      maxOutputTokens: options.max_tokens ?? 2048,
      temperature: options.temperature ?? 0.3,
    },
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const { default: nodeFetch } = await import('node-fetch');
    const resp = await nodeFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal: controller.signal as any,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Gemini API error ${resp.status}: ${errText.slice(0, 200)}`);
    }

    const data = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args: Record<string, unknown> };
          }>;
        };
        finishReason?: string;
      }>;
      usageMetadata?: { totalTokenCount: number };
    };

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    let textContent = '';
    const toolCalls: LLMToolCall[] = [];

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.text) {
        textContent += part.text;
      }
      if (part.functionCall) {
        toolCalls.push({
          id: `call_gemini_${Date.now()}_${i}`,
          type: 'function',
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args ?? {}),
          },
        });
      }
    }

    return {
      content: textContent,
      model,
      provider: 'gemini',
      tokens_used: data.usageMetadata?.totalTokenCount ?? 0,
      tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
      finish_reason: candidate?.finishReason ?? 'STOP',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Call Cloudflare Workers AI — fallback text-only tier */
async function callCloudflare(messages: LLMMessage[], options: LLMOptions): Promise<LLMResponse> {
  if (options.tools && options.tools.length > 0) {
    throw new Error('Cloudflare Workers AI does not support tool calling in this tier');
  }

  const key = await getProviderKey('cloudflare');
  let accountId = (config.integrations as Record<string, any>)?.cloudflare?.accountId;
  if (!accountId) {
    const supabase = getSupabase();
    const { data } = await supabase.from('integrations').select('metadata').eq('integration_id', 'cloudflare').single();
    accountId = (data?.metadata as Record<string, string>)?.account_id;
  }
  if (!accountId) throw new Error('Cloudflare account_id not configured in settings.json or integration metadata');

  const timeoutMs = options.timeout_ms ?? 30000;
  const model = '@cf/meta/llama-3.1-8b-instruct';
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const { default: nodeFetch } = await import('node-fetch');
    const resp = await nodeFetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, max_tokens: options.max_tokens ?? 2048 }),
      signal: controller.signal as any,
    });

    if (!resp.ok) throw new Error(`Cloudflare AI error: ${resp.status}`);
    const data2 = (await resp.json()) as { result: { response: string } };

    return {
      content: data2.result.response,
      model,
      provider: 'cloudflare',
      tokens_used: 0,
      finish_reason: 'stop',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Call OpenAI / Compatible API */
async function callOpenAI(messages: LLMMessage[], options: LLMOptions): Promise<LLMResponse> {
  const key = await getProviderKey('openai');
  const timeoutMs = options.timeout_ms ?? 30000;
  const modelCfg = await getProviderModelConfig('openai');
  const model = options.model ?? (options.capability === 'fast' ? modelCfg.fast : modelCfg.quality);

  const formattedMessages = injectRuntimeIdentity(messages, 'openai', model).map(m => {
    if (m.role === 'tool') {
      return { role: 'tool', tool_call_id: m.tool_call_id || 'unknown_call', content: m.content };
    }
    if (m.role === 'assistant' && m.tool_calls) {
      return { role: 'assistant', content: m.content || null, tool_calls: m.tool_calls };
    }
    return { role: m.role, content: m.content };
  });

  const body: Record<string, unknown> = {
    model,
    messages: formattedMessages,
    max_tokens: options.max_tokens ?? 2048,
    temperature: options.temperature ?? 0.3,
  };
  if (options.tools && options.tools.length > 0) {
    body.tools = options.tools;
    if (options.tool_choice) body.tool_choice = options.tool_choice;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { default: nodeFetch } = await import('node-fetch');
    const resp = await nodeFetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal as any,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`OpenAI API error ${resp.status}: ${errText.slice(0, 200)}`);
    }

    const data = (await resp.json()) as any;
    const choice = data.choices?.[0];
    const toolCalls = choice?.message?.tool_calls?.map((tc: any) => ({
      id: tc.id,
      type: 'function',
      function: {
        name: tc.function.name,
        arguments: tc.function.arguments,
      },
    }));

    return {
      content: choice?.message?.content ?? '',
      model: (data.model as string | undefined) || model,
      provider: 'openai',
      tokens_used: data.usage?.total_tokens ?? 0,
      tool_calls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
      finish_reason: choice?.finish_reason,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Resolve preferred primary & fallback LLM providers (DB integrations > settings > capability default) */
export async function getPreferredProviderOrder(capability?: 'fast' | 'quality'): Promise<string[]> {
  const defaultOrder = capability === 'quality'
    ? ['gemini', 'groq', 'openai']
    : ['groq', 'gemini', 'openai'];

  let primary: string | undefined;
  let fallback: string | undefined;

  try {
    const supabase = getSupabase();
    const { data } = await supabase
      .from('integrations')
      .select('integration_id, is_primary, is_fallback')
      .eq('provider_type', 'llm');
    if (Array.isArray(data)) {
      const pRow = data.find((r) => r.is_primary);
      const fRow = data.find((r) => r.is_fallback);
      if (pRow?.integration_id) primary = String(pRow.integration_id);
      if (fRow?.integration_id) fallback = String(fRow.integration_id);
    }
  } catch {
    // Fall back to config.integrations
  }

  const cfgIntegrations = config.integrations as Record<string, unknown>;
  if (!primary && typeof cfgIntegrations?.primaryProvider === 'string' && cfgIntegrations.primaryProvider.trim()) {
    primary = cfgIntegrations.primaryProvider.trim();
  }
  if (!fallback && typeof cfgIntegrations?.fallbackProvider === 'string' && cfgIntegrations.fallbackProvider.trim()) {
    fallback = cfgIntegrations.fallbackProvider.trim();
  }

  const ordered: string[] = [];
  for (const candidate of [primary, fallback, ...defaultOrder]) {
    if (candidate && ['groq', 'gemini', 'openai'].includes(candidate) && !ordered.includes(candidate)) {
      ordered.push(candidate);
    }
  }
  return ordered;
}

/**
 * Main LLM call with normalized capability routing and provider fallback chain.
 * Satisfies L09-AC-01, L09-AC-02, L09-AC-03, L09-AC-07.
 */
export async function llmCall(messages: LLMMessage[], options: LLMOptions = {}): Promise<LLMResponse> {
  const requiresTools = Boolean(options.tools && options.tools.length > 0);
  const providers: Array<{ name: string; fn: () => Promise<LLMResponse> }> = [];

  const optionsForProvider = (providerName: string): LLMOptions => {
    if (!options.model) return options;
    const knownModel = AVAILABLE_MODELS.find(m => m.id === options.model);
    if (knownModel && knownModel.provider !== providerName) {
      return { ...options, model: undefined };
    }
    return options;
  };

  const providerMap: Record<string, () => Promise<LLMResponse>> = {
    groq: () => callGroq(messages, optionsForProvider('groq')),
    gemini: () => callGemini(messages, optionsForProvider('gemini')),
    openai: () => callOpenAI(messages, optionsForProvider('openai')),
    cloudflare: () => callCloudflare(messages, optionsForProvider('cloudflare')),
  };

  // If user requested a specific provider explicitly
  if (options.provider && providerMap[options.provider]) {
    if (requiresTools && options.provider === 'cloudflare') {
      throw new Error("Provider 'cloudflare' does not support tool calling");
    }
    providers.push({ name: options.provider, fn: providerMap[options.provider] });
  }

  // Routing matrix based on persisted provider preferences & capabilities
  const preferredOrder = await getPreferredProviderOrder(options.capability);
  for (const name of preferredOrder) {
    if (!providers.some(p => p.name === name) && providerMap[name]) {
      providers.push({ name, fn: providerMap[name] });
    }
  }
  if (!requiresTools && !providers.some(p => p.name === 'cloudflare')) {
    providers.push({ name: 'cloudflare', fn: providerMap.cloudflare });
  }

  const errors: string[] = [];
  for (const { name, fn } of providers) {
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Redact any credential traces in error messages
      const safeMsg = msg.replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
      logger.warn(`LLM provider '${name}' failed, attempting fallback`, { error: safeMsg });
      errors.push(`${name}: ${safeMsg}`);
    }
  }

  throw new Error(`All LLM providers failed:\n${errors.join('\n')}`);
}

/** Generate embeddings — Gemini primary, returns float[] */
export async function generateEmbedding(text: string, timeoutMs: number = 15000): Promise<{ embedding: number[]; model: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const key = await getProviderKey('gemini');
    const model = 'text-embedding-004';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`;
    const { default: nodeFetch } = await import('node-fetch');

    const resp = await nodeFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ model: `models/${model}`, content: { parts: [{ text }] } }),
      signal: controller.signal as any,
    });

    if (!resp.ok) throw new Error(`Gemini embeddings error: ${resp.status}`);
    const data = (await resp.json()) as { embedding: { values: number[] } };
    return { embedding: data.embedding.values, model };
  } catch (err) {
    logger.warn('Embedding generation failed', { err });
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}
