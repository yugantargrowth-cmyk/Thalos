import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/api/app.js';
import {
  config,
  validateConfig,
  ConfigValidationError,
  DEFAULT_DEV_JWT_SECRET,
  DEFAULT_DEV_PIN_HASH,
  DEFAULT_DEV_MASTER_KEY,
  DEFAULT_DEV_SUPABASE_URL,
  DEFAULT_DEV_SUPABASE_KEY,
} from '../../src/lib/config.js';
import { parseWorkbookToMatrix } from '../../src/lib/safeSpreadsheet.js';

describe('Phase 2: Security & Production Safety', () => {
  const originalRailwayEnv = process.env.RAILWAY_ENVIRONMENT;

  afterEach(() => {
    if (originalRailwayEnv === undefined) {
      delete process.env.RAILWAY_ENVIRONMENT;
    } else {
      process.env.RAILWAY_ENVIRONMENT = originalRailwayEnv;
    }
  });

  it('GET /api/auth/status does not expose default-PIN telemetry', async () => {
    const app = createApp();
    const res = await request(app).get('/api/auth/status');
    expect(res.status).toBe(200);
    expect(res.body.requiresAuth).toBe(true);
    expect(res.body).not.toHaveProperty('usingDefaultPin');
    expect(res.body).not.toHaveProperty('pinHash');
    expect(res.body).not.toHaveProperty('jwtSecret');
  });

  it('enables Express trust proxy=1 for Railway reverse proxy IP & rate limiting', () => {
    const app = createApp();
    expect(app.get('trust proxy')).toBe(1);
  });

  it('enforces production secret guards when RAILWAY_ENVIRONMENT is set even if NODE_ENV=development', () => {
    process.env.RAILWAY_ENVIRONMENT = 'production';
    const misconfigured: typeof config = {
      ...config,
      nodeEnv: 'development',
      supabase: {
        url: DEFAULT_DEV_SUPABASE_URL,
        serviceRoleKey: DEFAULT_DEV_SUPABASE_KEY,
        anonKey: '',
      },
      auth: {
        jwtSecret: DEFAULT_DEV_JWT_SECRET,
        ownerPinHash: DEFAULT_DEV_PIN_HASH,
        tokenExpirySeconds: 86400,
      },
      encryption: {
        masterKey: DEFAULT_DEV_MASTER_KEY,
      },
      isProd: () => false,
      isDev: () => true,
    };

    expect(() => validateConfig(undefined, misconfigured)).toThrow(ConfigValidationError);
  });

  it('safeSpreadsheet rejects empty and oversized (>5MB) buffers', async () => {
    await expect(parseWorkbookToMatrix(Buffer.alloc(0))).rejects.toThrow('empty');
    await expect(parseWorkbookToMatrix(Buffer.alloc(5 * 1024 * 1024 + 1))).rejects.toThrow('maximum allowed size');
  });
});
