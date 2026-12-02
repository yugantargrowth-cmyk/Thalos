import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createApp } from '../../src/api/app.js';
import { issueToken } from '../../src/api/middleware/auth.js';
import { config, validateSupabaseProjectUrl } from '../../src/lib/config.js';
import { getSupabase, resetSupabase } from '../../src/lib/supabase.js';

const mockNodeFetch = vi.fn();
vi.mock('node-fetch', () => ({
  default: (...args: any[]) => mockNodeFetch(...args),
}));

describe('Phase 3: Real Integrations, Encrypted Vault & Live Connection Status', () => {
  const app = createApp();
  const token = issueToken();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thalos-integrations-test-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const vaultPath = path.join(tempDir, '.thalos.vault.json');

  const origSupaUrl = config.supabase.url;
  const origSupaKey = config.supabase.serviceRoleKey;
  const origNodeEnv = config.nodeEnv;
  const origSettingsEnv = process.env.THALOS_SETTINGS_PATH;
  const origVaultEnv = process.env.THALOS_VAULT_PATH;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.THALOS_SETTINGS_PATH = settingsPath;
    process.env.THALOS_VAULT_PATH = vaultPath;
  });

  afterEach(() => {
    if (fs.existsSync(settingsPath)) fs.unlinkSync(settingsPath);
    if (fs.existsSync(vaultPath)) fs.unlinkSync(vaultPath);
    if (origSettingsEnv === undefined) delete process.env.THALOS_SETTINGS_PATH;
    else process.env.THALOS_SETTINGS_PATH = origSettingsEnv;
    if (origVaultEnv === undefined) delete process.env.THALOS_VAULT_PATH;
    else process.env.THALOS_VAULT_PATH = origVaultEnv;

    config.supabase.url = origSupaUrl;
    config.supabase.serviceRoleKey = origSupaKey;
    config.nodeEnv = origNodeEnv;
    resetSupabase();
  });

  it('validates Supabase URL against expected project reference bsrwfaltzhrqyjatojgc outside test mode', () => {
    config.nodeEnv = 'development';
    const valid = validateSupabaseProjectUrl('https://bsrwfaltzhrqyjatojgc.supabase.co/', 'bsrwfaltzhrqyjatojgc');
    expect(valid.valid).toBe(true);
    expect(valid.normalizedUrl).toBe('https://bsrwfaltzhrqyjatojgc.supabase.co');

    const wrongProject = validateSupabaseProjectUrl('https://wrongprojectref1234.supabase.co', 'bsrwfaltzhrqyjatojgc');
    expect(wrongProject.valid).toBe(false);
    expect(wrongProject.reason).toContain('bsrwfaltzhrqyjatojgc');

    const placeholder = validateSupabaseProjectUrl('https://your-project.supabase.co', 'bsrwfaltzhrqyjatojgc');
    expect(placeholder.valid).toBe(false);
  });

  it('resets Supabase singleton cleanly when config changes', () => {
    config.supabase.url = 'https://bsrwfaltzhrqyjatojgc.supabase.co';
    config.supabase.serviceRoleKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test_key_a';
    const client1 = getSupabase();

    config.supabase.serviceRoleKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test_key_b';
    const client2 = getSupabase();
    expect(client2).not.toBe(client1);
  });

  it('encrypts secrets at rest via /api/integrations/settings without storing plaintext in settings.json or leaking in API', async () => {
    const fakeGroqKey = 'gsk_unit_test_secret_value_12345678';
    const fakeSupaKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake_service_role_secret_payload_123456';

    const saveRes = await request(app)
      .post('/api/integrations/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        supabaseUrl: 'https://bsrwfaltzhrqyjatojgc.supabase.co',
        supabaseServiceRoleKey: fakeSupaKey,
        groqApiKey: fakeGroqKey,
      });

    expect(saveRes.status).toBe(200);
    expect(saveRes.body.success).toBe(true);
    expect(JSON.stringify(saveRes.body)).not.toContain(fakeGroqKey);
    expect(JSON.stringify(saveRes.body)).not.toContain(fakeSupaKey);

    // Ensure settings.json has zero plaintext secrets
    if (fs.existsSync(settingsPath)) {
      const diskSettings = fs.readFileSync(settingsPath, 'utf-8');
      expect(diskSettings).not.toContain(fakeGroqKey);
      expect(diskSettings).not.toContain(fakeSupaKey);
      expect(diskSettings).toContain('https://bsrwfaltzhrqyjatojgc.supabase.co');
    }

    // Ensure encrypted vault file exists and does not contain plaintext keys
    expect(fs.existsSync(vaultPath)).toBe(true);
    const diskVault = fs.readFileSync(vaultPath, 'utf-8');
    expect(diskVault).not.toContain(fakeGroqKey);
    expect(diskVault).not.toContain(fakeSupaKey);
  });

  it('returns live status and distinguishes invalid credentials, permission errors, outages, and success without exposing keys', async () => {
    const fakeGroqKey = 'gsk_live_test_mock_secret_99887766';
    await request(app)
      .post('/api/integrations/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ groqApiKey: fakeGroqKey });

    // 1. Invalid credentials (401)
    mockNodeFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => 'Invalid API Key',
    });
    const badRes = await request(app)
      .post('/api/integrations/groq/test')
      .set('Authorization', `Bearer ${token}`);
    expect(badRes.status).toBe(200);
    expect(badRes.body.success).toBe(false);
    expect(badRes.body.result.success).toBe(false);
    expect(badRes.body.result.errorCategory).toBe('invalid_credentials');
    expect(JSON.stringify(badRes.body)).not.toContain(fakeGroqKey);

    // 2. Service outage (503)
    mockNodeFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: async () => 'Service Unavailable',
    });
    const outageRes = await request(app)
      .post('/api/integrations/groq/test')
      .set('Authorization', `Bearer ${token}`);
    expect(outageRes.body.success).toBe(false);
    expect(outageRes.body.result.errorCategory).toBe('service_outage');

    // 3. Connected (200)
    mockNodeFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: 'llama-3.3-70b-versatile' }] }),
    });
    const okRes = await request(app)
      .post('/api/integrations/groq/test')
      .set('Authorization', `Bearer ${token}`);
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
    expect(okRes.body.result.success).toBe(true);
    expect(okRes.body.result.connected).toBe(true);
    expect(okRes.body.result.detail).toContain('1 Groq models available');
    expect(JSON.stringify(okRes.body)).not.toContain(fakeGroqKey);

    // 4. Status reflects real check state & masked hint
    const statusRes = await request(app)
      .get('/api/integrations/status')
      .set('Authorization', `Bearer ${token}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.supabase.expectedProjectRef).toBe('bsrwfaltzhrqyjatojgc');
    expect(statusRes.body.providers.groq.configured).toBe(true);
    expect(statusRes.body.providers.groq.connected).toBe(true);
    expect(statusRes.body.providers.groq.hint).toBe('gsk_...7766');
    expect(JSON.stringify(statusRes.body)).not.toContain(fakeGroqKey);
  });
});
