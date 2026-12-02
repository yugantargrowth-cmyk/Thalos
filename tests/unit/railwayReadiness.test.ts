import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildAllowedOrigins } from '../../src/lib/config.js';
import { WorkerService } from '../../src/worker/worker.js';

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockResolvedValue({ data: [], error: null }),
    }),
  }),
}));

describe('Phase 6: Railway & Vercel Split Cloud Architecture Readiness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds deduplicated CORS allowed origins including Vercel FRONTEND_URL, CORS_ORIGIN, and local dev ports', () => {
    const origins = buildAllowedOrigins(
      'https://custom.example.com/, https://preview.vercel.app',
      'https://thalos-app.vercel.app/',
      ['http://localhost:8080']
    );

    expect(origins).toContain('https://custom.example.com');
    expect(origins).toContain('https://preview.vercel.app');
    expect(origins).toContain('https://thalos-app.vercel.app');
    expect(origins).toContain('http://localhost:8080');
    expect(origins).toContain('http://localhost:3000');
    expect(origins).toContain('http://localhost:3002');
  });

  it('allows WorkerService to start without binding a separate HTTP port when healthPort is 0 (embedded mode)', async () => {
    const worker = new WorkerService('test-embedded-worker');
    await worker.start({ healthPort: 0, skipLoop: true });
    expect(worker.getStatus().running).toBe(true);
    expect(worker.getSchedules().length).toBe(4);
    await worker.stop();
    expect(worker.getStatus().running).toBe(false);
  });
});
