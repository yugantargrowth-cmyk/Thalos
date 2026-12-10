import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

export const DEFAULT_DEV_JWT_SECRET = 'thalos-default-development-jwt-secret-key-32-chars';
export const DEFAULT_DEV_PIN_HASH = '$2b$10$oyDvkHdiVuqw.Ghzr.DTDuT7OAbovKJ1LppoZ4/x6lDWr.CdQVnM2'; // PIN: 1234
export const DEFAULT_DEV_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
export const DEFAULT_DEV_SUPABASE_URL = 'https://placeholder.supabase.co';
export const DEFAULT_DEV_SUPABASE_KEY = 'placeholder-service-role-key';
export const DEFAULT_EXPECTED_SUPABASE_PROJECT_REF = 'bsrwfaltzhrqyjatojgc';

export class ConfigValidationError extends Error {
  constructor(public errors: string[]) {
    super(`Configuration validation failed:\n - ${errors.join('\n - ')}`);
    this.name = 'ConfigValidationError';
  }
}

export interface SettingsFile {
  supabase?: {
    url?: string;
    serviceRoleKey?: string;
    anonKey?: string;
  };
  auth?: {
    pin?: string;
    ownerPinHash?: string;
    jwtSecret?: string;
    tokenExpirySeconds?: number;
  };
  encryption?: {
    masterKey?: string;
  };
  integrations?: {
    groq?: { apiKey?: string; primaryModel?: string };
    gemini?: { apiKey?: string; primaryModel?: string };
    openai?: { apiKey?: string; primaryModel?: string };
    cloudflare?: { accountId?: string; apiKey?: string; primaryModel?: string };
    tavily?: { apiKey?: string };
    resend?: { apiKey?: string; fromEmail?: string };
    searxng?: { baseUrl?: string; secret?: string };
    [key: string]: unknown;
  };
  runtime?: {
    nodeEnv?: string;
    port?: number;
    workerPort?: number;
    workerPollIntervalMs?: number;
    workerMaxConcurrency?: number;
    workerLeaseSeconds?: number;
    allowedOrigins?: string[];
    logLevel?: string;
  };
}

interface EncryptedVaultFile {
  supabaseServiceRoleKeyEnc?: string;
  providers?: Record<string, { enc: string; hint: string; updatedAt: string }>;
}

const VAULT_FILE_PATH = () =>
  process.env.THALOS_VAULT_PATH
    ? path.resolve(process.env.THALOS_VAULT_PATH)
    : path.resolve(process.cwd(), '.thalos.vault.json');

const SETTINGS_FILE_PATH = () =>
  process.env.THALOS_SETTINGS_PATH
    ? path.resolve(process.env.THALOS_SETTINGS_PATH)
    : path.resolve(process.cwd(), 'settings.json');

let loadedSettings: SettingsFile = {};
try {
  const settingsPath = SETTINGS_FILE_PATH();
  if (fs.existsSync(settingsPath)) {
    const raw = fs.readFileSync(settingsPath, 'utf-8');
    loadedSettings = JSON.parse(raw);
  }
} catch {
  // If parsing fails or file doesn't exist, proceed with env vars & safe defaults
}

function resolveString(envKey: string, settingsVal?: string, fallback: string = ''): string {
  if (process.env[envKey] && process.env[envKey]!.trim() !== '') {
    return process.env[envKey]!.trim();
  }
  if (settingsVal && settingsVal.trim() !== '') {
    return settingsVal.trim();
  }
  return fallback;
}

function resolveNumber(envKey: string, settingsVal?: number, fallback: number = 0): number {
  const envVal = process.env[envKey];
  if (envVal && envVal.trim() !== '') {
    const n = parseInt(envVal, 10);
    if (!isNaN(n)) return n;
  }
  if (typeof settingsVal === 'number' && !isNaN(settingsVal)) {
    return settingsVal;
  }
  return fallback;
}

function encryptWithMasterKey(plaintext: string, masterKeyHex: string): string {
  if (!masterKeyHex || !/^[0-9a-fA-F]{64}$/.test(masterKeyHex)) {
    throw new Error('CREDENTIAL_MASTER_KEY must be a 64-character hex string');
  }
  const key = Buffer.from(masterKeyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

function decryptWithMasterKey(envelope: string, masterKeyHex: string): string {
  if (!masterKeyHex || !/^[0-9a-fA-F]{64}$/.test(masterKeyHex)) {
    throw new Error('CREDENTIAL_MASTER_KEY must be a 64-character hex string');
  }
  const buf = Buffer.from(envelope, 'base64');
  if (buf.length < 29) {
    throw new Error('Invalid encrypted vault envelope');
  }
  const key = Buffer.from(masterKeyHex, 'hex');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function readEncryptedVaultFile(): EncryptedVaultFile {
  try {
    const p = VAULT_FILE_PATH();
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf-8')) as EncryptedVaultFile;
  } catch {
    return {};
  }
}

function writeEncryptedVaultFile(data: EncryptedVaultFile): void {
  const p = VAULT_FILE_PATH();
  fs.writeFileSync(p, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

const masterKeyAtBoot = resolveString('CREDENTIAL_MASTER_KEY', loadedSettings.encryption?.masterKey, DEFAULT_DEV_MASTER_KEY);
const bootVault = readEncryptedVaultFile();
let vaultSupabaseKey = '';
if (bootVault.supabaseServiceRoleKeyEnc) {
  try {
    vaultSupabaseKey = decryptWithMasterKey(bootVault.supabaseServiceRoleKeyEnc, masterKeyAtBoot);
  } catch {
    vaultSupabaseKey = '';
  }
}

export function buildAllowedOrigins(
  envOrigins?: string,
  frontendUrl?: string,
  settingsOrigins: string[] = []
): string[] {
  const defaultOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:3002',
  ];
  const explicitFromEnv = (envOrigins || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const normalizedFrontend = frontendUrl
    ? [frontendUrl.trim().replace(/\/+$/, '')].filter(Boolean)
    : [];

  return Array.from(
    new Set([
      ...explicitFromEnv,
      ...normalizedFrontend,
      ...settingsOrigins.map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean),
      ...defaultOrigins,
    ])
  );
}

const rawAllowedOriginsEnv = process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN || '';
const rawAllowedOrigins = buildAllowedOrigins(
  rawAllowedOriginsEnv,
  process.env.FRONTEND_URL,
  loadedSettings.runtime?.allowedOrigins ?? []
);

const expectedProjectRef = resolveString(
  'EXPECTED_SUPABASE_PROJECT_REF',
  undefined,
  DEFAULT_EXPECTED_SUPABASE_PROJECT_REF
);

export const config = {
  nodeEnv: resolveString('NODE_ENV', loadedSettings.runtime?.nodeEnv, 'development'),
  port: resolveNumber('PORT', loadedSettings.runtime?.port, 3000),
  workerPort: resolveNumber('WORKER_PORT', loadedSettings.runtime?.workerPort, 3001),

  supabase: {
    url: resolveString('SUPABASE_URL', loadedSettings.supabase?.url, DEFAULT_DEV_SUPABASE_URL),
    serviceRoleKey: resolveString(
      'SUPABASE_SERVICE_ROLE_KEY',
      vaultSupabaseKey || loadedSettings.supabase?.serviceRoleKey,
      DEFAULT_DEV_SUPABASE_KEY
    ),
    anonKey: resolveString('SUPABASE_ANON_KEY', loadedSettings.supabase?.anonKey, ''),
    expectedProjectRef,
  } as {
    url: string;
    serviceRoleKey: string;
    anonKey: string;
    expectedProjectRef?: string;
  },

  auth: {
    jwtSecret: resolveString('JWT_SECRET', loadedSettings.auth?.jwtSecret, DEFAULT_DEV_JWT_SECRET),
    ownerPinHash: resolveString('OWNER_PIN_HASH', loadedSettings.auth?.ownerPinHash, DEFAULT_DEV_PIN_HASH),
    tokenExpirySeconds: resolveNumber('JWT_EXPIRY_SECONDS', loadedSettings.auth?.tokenExpirySeconds, 86400), // 24h
  },

  encryption: {
    masterKey: masterKeyAtBoot,
  },

  cors: {
    allowedOrigins: rawAllowedOrigins,
  },

  searxng: {
    baseUrl: resolveString('SEARXNG_BASE_URL', loadedSettings.integrations?.searxng?.baseUrl, ''),
    secret: resolveString('SEARXNG_SECRET', loadedSettings.integrations?.searxng?.secret, ''),
  },

  worker: {
    pollIntervalMs: resolveNumber('WORKER_POLL_INTERVAL_MS', loadedSettings.runtime?.workerPollIntervalMs, 5000),
    maxConcurrency: resolveNumber('WORKER_MAX_CONCURRENCY', loadedSettings.runtime?.workerMaxConcurrency, 3),
    leaseSeconds: resolveNumber('WORKER_LEASE_SECONDS', loadedSettings.runtime?.workerLeaseSeconds, 300),
    embedded: process.env.ENABLE_EMBEDDED_WORKER === 'true',
  },

  logging: {
    level: resolveString('LOG_LEVEL', loadedSettings.runtime?.logLevel, 'info'),
  },

  integrations: loadedSettings.integrations ?? {},

  isProd: () =>
    (process.env.NODE_ENV || loadedSettings.runtime?.nodeEnv || config.nodeEnv) === 'production' ||
    Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PUBLIC_DOMAIN),
  isDev: () =>
    (process.env.NODE_ENV || loadedSettings.runtime?.nodeEnv || config.nodeEnv) !== 'production' &&
    !process.env.RAILWAY_ENVIRONMENT &&
    !process.env.RAILWAY_PUBLIC_DOMAIN,
};

export function isPlaceholderSupabaseUrl(url?: string): boolean {
  if (!url || !url.trim()) return true;
  const lower = url.toLowerCase();
  return (
    lower === DEFAULT_DEV_SUPABASE_URL ||
    lower.includes('placeholder') ||
    lower.includes('your-project')
  );
}

export function isPlaceholderSupabaseKey(key?: string): boolean {
  if (!key || !key.trim()) return true;
  const lower = key.toLowerCase();
  return (
    lower === DEFAULT_DEV_SUPABASE_KEY ||
    lower.includes('placeholder') ||
    lower.includes('your-service-role')
  );
}

export function isPlaceholderProviderKey(key?: string): boolean {
  if (!key || !key.trim()) return true;
  const trimmed = key.trim();
  const lower = trimmed.toLowerCase();
  if (trimmed.length < 8) return true;
  return (
    lower.includes('yourkey') ||
    lower.includes('your_key') ||
    lower.includes('your-key') ||
    lower.includes('your_api_key') ||
    lower.includes('your-api-key') ||
    lower.includes('placeholder') ||
    lower.includes('changeme') ||
    lower.includes('replace-with')
  );
}

export function isSupabaseConfigured(targetCfg: typeof config = config): boolean {
  return !isPlaceholderSupabaseUrl(targetCfg.supabase.url) && !isPlaceholderSupabaseKey(targetCfg.supabase.serviceRoleKey);
}

export function validateSupabaseProjectUrl(
  rawUrl: string,
  expectedRef: string = config.supabase.expectedProjectRef || DEFAULT_EXPECTED_SUPABASE_PROJECT_REF
): { valid: boolean; reason?: string; normalizedUrl?: string; projectRef?: string } {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || isPlaceholderSupabaseUrl(trimmed)) {
    return { valid: false, reason: 'Supabase URL is missing or still set to a placeholder' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Supabase URL must be a valid HTTPS URL (e.g. https://bsrwfaltzhrqyjatojgc.supabase.co)' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Supabase URL must use https://' };
  }

  const host = parsed.hostname.toLowerCase();
  const refMatch = host.match(/^([a-z0-9-]+)\.supabase\.(co|in)$/);
  const projectRef = refMatch?.[1];

  if (expectedRef && config.nodeEnv !== 'test') {
    if (!projectRef || projectRef !== expectedRef.toLowerCase()) {
      return {
        valid: false,
        projectRef,
        reason: `Supabase URL must point to expected project "${expectedRef}" (https://${expectedRef}.supabase.co)`,
      };
    }
  }

  return {
    valid: true,
    normalizedUrl: `${parsed.protocol}//${parsed.host}`,
    projectRef: projectRef || expectedRef,
  };
}

export function maskSecret(plaintext: string): string {
  if (!plaintext) return '****';
  if (plaintext.length <= 8) return '****';
  return `${plaintext.slice(0, 4)}...${plaintext.slice(-4)}`;
}

/**
 * Encrypt and persist a secret in the server-side encrypted vault file (.thalos.vault.json).
 * Never writes plaintext secrets to settings.json or localStorage.
 */
export function saveEncryptedVaultSecret(kind: 'supabase_service_role' | string, plaintext: string): { hint: string } {
  const trimmed = plaintext.trim();
  const enc = encryptWithMasterKey(trimmed, config.encryption.masterKey);
  const hint = maskSecret(trimmed);
  const current = readEncryptedVaultFile();

  if (kind === 'supabase_service_role') {
    current.supabaseServiceRoleKeyEnc = enc;
    config.supabase.serviceRoleKey = trimmed;
  } else {
    current.providers = current.providers ?? {};
    current.providers[kind] = { enc, hint, updatedAt: new Date().toISOString() };
  }

  writeEncryptedVaultFile(current);
  return { hint };
}

export function getEncryptedVaultSecret(kind: 'supabase_service_role' | string): string | null {
  const current = readEncryptedVaultFile();
  const enc = kind === 'supabase_service_role'
    ? current.supabaseServiceRoleKeyEnc
    : current.providers?.[kind]?.enc;
  if (!enc) return null;
  try {
    return decryptWithMasterKey(enc, config.encryption.masterKey);
  } catch {
    return null;
  }
}

export function getEncryptedVaultHint(kind: string): string | undefined {
  const current = readEncryptedVaultFile();
  return current.providers?.[kind]?.hint;
}

// Zod schema for general runtime validation
export const runtimeConfigSchema = z.object({
  nodeEnv: z.enum(['development', 'test', 'production']),
  port: z.number().int().min(1).max(65535),
  workerPort: z.number().int().min(1).max(65535),
  supabase: z.object({
    url: z.string().min(1),
    serviceRoleKey: z.string().min(1),
    anonKey: z.string().optional(),
  }),
  auth: z.object({
    jwtSecret: z.string().min(16),
    ownerPinHash: z.string().min(10),
    tokenExpirySeconds: z.number().int().positive(),
  }),
  encryption: z.object({
    masterKey: z.string().regex(/^[0-9a-fA-F]{64}$/, 'Master key must be a 64-character hex string (32 bytes)'),
  }),
  cors: z.object({
    allowedOrigins: z.array(z.string().min(1)).min(1),
  }),
  worker: z.object({
    pollIntervalMs: z.number().int().min(500),
    maxConcurrency: z.number().int().min(1),
    leaseSeconds: z.number().int().min(10),
  }),
  logging: z.object({
    level: z.enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly', 'silent']),
  }),
});

/**
 * Validates configuration against production guards and schema.
 * Throws ConfigValidationError if in production and any required secrets are missing,
 * weak, or set to placeholder/development defaults (addresses R-001).
 */
export function validateConfig(targetEnv?: string, targetCfg: typeof config = config): void {
  const isHostedRailway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PUBLIC_DOMAIN);
  const activeEnv = targetEnv ?? ((targetCfg.isProd() || isHostedRailway) ? 'production' : (targetCfg.nodeEnv || 'development'));
  const errors: string[] = [];

  const schemaResult = runtimeConfigSchema.safeParse({
    nodeEnv: activeEnv === 'production' ? 'production' : (activeEnv === 'test' ? 'test' : 'development'),
    port: targetCfg.port,
    workerPort: targetCfg.workerPort,
    supabase: targetCfg.supabase,
    auth: targetCfg.auth,
    encryption: targetCfg.encryption,
    cors: targetCfg.cors,
    worker: targetCfg.worker,
    logging: targetCfg.logging,
  });

  if (!schemaResult.success) {
    for (const issue of schemaResult.error.issues) {
      errors.push(`${issue.path.join('.')}: ${issue.message}`);
    }
  }

  if (activeEnv === 'production') {
    const { url, serviceRoleKey } = targetCfg.supabase;
    if (!url || isPlaceholderSupabaseUrl(url) || url.includes('your-project-ref')) {
      errors.push('SUPABASE_URL must be configured with a valid, non-placeholder production URL');
    }
    if (!serviceRoleKey || isPlaceholderSupabaseKey(serviceRoleKey)) {
      errors.push('SUPABASE_SERVICE_ROLE_KEY must be configured with a valid production key');
    }

    const { jwtSecret, ownerPinHash } = targetCfg.auth;
    if (!jwtSecret || jwtSecret === DEFAULT_DEV_JWT_SECRET || jwtSecret.length < 32 || jwtSecret.includes('generate-')) {
      errors.push('JWT_SECRET must be at least 32 characters and cannot use default/placeholder development secret');
    }
    if (!ownerPinHash || ownerPinHash === DEFAULT_DEV_PIN_HASH || ownerPinHash.includes('bcrypt-hash')) {
      errors.push('OWNER_PIN_HASH must be configured with a custom bcrypt hash and cannot use the default PIN 1234');
    }

    const { masterKey } = targetCfg.encryption;
    if (!masterKey || masterKey === DEFAULT_DEV_MASTER_KEY || masterKey.includes('generate-')) {
      errors.push('CREDENTIAL_MASTER_KEY must be configured with a unique 32-byte hex key and cannot use the development default');
    }
  }

  if (errors.length > 0) {
    throw new ConfigValidationError(errors);
  }
}

/**
 * Strip plaintext secret fields from settings.json payloads before writing to disk.
 * Provider API keys and Supabase serviceRoleKey must never be persisted in plaintext settings.json.
 */
function sanitizeSettingsForDisk(settings: SettingsFile): SettingsFile {
  const clean: SettingsFile = { ...settings };
  if (clean.supabase) {
    const { serviceRoleKey: _omitKey, ...restSupa } = clean.supabase;
    clean.supabase = restSupa;
  }
  if (clean.integrations) {
    const sanitizedIntegrations: Record<string, unknown> = {};
    for (const [provider, val] of Object.entries(clean.integrations)) {
      if (val && typeof val === 'object') {
        const { apiKey: _omitApiKey, secret: _omitSecret, ...nonSecret } = val as Record<string, unknown>;
        sanitizedIntegrations[provider] = nonSecret;
      } else {
        sanitizedIntegrations[provider] = val;
      }
    }
    clean.integrations = sanitizedIntegrations as SettingsFile['integrations'];
  }
  return clean;
}

/** Update non-secret settings.json and synchronize in-memory config immediately */
export function updateSettingsFile(updates: Partial<SettingsFile>): SettingsFile {
  const settingsPath = SETTINGS_FILE_PATH();
  let current: SettingsFile = {};
  if (fs.existsSync(settingsPath)) {
    try {
      current = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
    } catch {
      current = {};
    }
  }

  const mergedIntegrations: Record<string, unknown> = { ...(current.integrations ?? {}) };
  if (updates.integrations) {
    for (const [k, v] of Object.entries(updates.integrations)) {
      const prev = mergedIntegrations[k];
      mergedIntegrations[k] =
        prev && typeof prev === 'object' && v && typeof v === 'object'
          ? { ...(prev as Record<string, unknown>), ...(v as Record<string, unknown>) }
          : v;
    }
  }

  const mergedForMemory: SettingsFile = {
    ...current,
    ...updates,
    supabase: { ...current.supabase, ...updates.supabase },
    auth: { ...current.auth, ...updates.auth },
    encryption: { ...current.encryption, ...updates.encryption },
    integrations: mergedIntegrations as SettingsFile['integrations'],
    runtime: { ...current.runtime, ...updates.runtime },
  };

  // Never write plaintext provider API keys or serviceRoleKey to settings.json
  const diskSafe = sanitizeSettingsForDisk(mergedForMemory);
  fs.writeFileSync(settingsPath, JSON.stringify(diskSafe, null, 2), 'utf-8');
  loadedSettings = diskSafe;

  if (mergedForMemory.integrations) {
    config.integrations = { ...config.integrations, ...mergedForMemory.integrations };
  }
  if (updates.supabase?.url) {
    config.supabase.url = updates.supabase.url;
  }
  if (updates.supabase?.serviceRoleKey) {
    config.supabase.serviceRoleKey = updates.supabase.serviceRoleKey;
  }
  if (updates.supabase?.anonKey !== undefined) {
    config.supabase.anonKey = updates.supabase.anonKey;
  }

  return diskSafe;
}
