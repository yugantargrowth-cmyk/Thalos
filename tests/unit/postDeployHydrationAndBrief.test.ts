import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  EMPTY_LIVE_STATE,
  THALOS_MODE_STORAGE_KEY,
  THALOS_STATE_STORAGE_KEY,
  loadSavedState,
} from '../../frontend/lib/thalos-data.js';

const ROOT = process.cwd();

describe('Post-deployment P0 & P2 fixes: Hydration, Brief Auth, Analytics & Favicon', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;

  beforeEach(() => {
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).localStorage;
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  });

  it('preserves saved localStorage leads and mode without overwriting during loadSavedState', () => {
    const store = new Map<string, string>();
    const importedLead = {
      id: 'lead-imported-1',
      company: 'Acme Exports',
      contact: 'Aarav Patel',
      channel: 'WhatsApp',
      stage: 'New',
      value: 45000,
      owner: 'agent-scout',
      updated: '2026-12-09T00:00:00.000Z',
    };
    const savedPayload = JSON.stringify({
      ...EMPTY_LIVE_STATE,
      leads: [importedLead],
    });
    store.set(THALOS_STATE_STORAGE_KEY, savedPayload);
    store.set(THALOS_MODE_STORAGE_KEY, 'clean');

    const storageMock = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        throw new Error(`Unexpected write to localStorage during load: ${key}=${val}`);
      },
    };

    (globalThis as Record<string, unknown>).window = {};
    (globalThis as Record<string, unknown>).localStorage = storageMock;

    const loaded = loadSavedState();
    expect(loaded.leads).toHaveLength(1);
    expect(loaded.leads[0].id).toBe('lead-imported-1');
    expect(loaded.leads[0].company).toBe('Acme Exports');
    expect(store.get(THALOS_STATE_STORAGE_KEY)).toBe(savedPayload);
    expect(store.get(THALOS_MODE_STORAGE_KEY)).toBe('clean');
  });

  it('defers client-only hydration (saved state, date, and auth token) in ThalosApp', () => {
    const src = fs.readFileSync(path.join(ROOT, 'frontend/components/thalos-app.tsx'), 'utf8');

    expect(src).toContain('useReducer(reducer, EMPTY_LIVE_STATE)');
    expect(src).not.toContain('useReducer(reducer, undefined, loadSavedState)');
    expect(src).toContain('if (action.type === "hydrate-saved-state")');
    expect(src).toContain('dispatch({ type: "hydrate-saved-state", state: saved })');
    expect(src).toContain('Ahmedabad (IST){mounted ? <> <span>·</span>');
    expect(src).toContain('title={mounted && hasAuthToken ? "Owner Authenticated to Express API" : "Enter Owner PIN to Authenticate"}');
    expect(src).toContain('{mounted && hasAuthToken ? <Unlock');
  });

  it('gates OverviewDailyBriefCard on auth token and auto-fetches after loginWithPin', () => {
    const wsSrc = fs.readFileSync(path.join(ROOT, 'frontend/components/workspace-content.tsx'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(ROOT, 'frontend/lib/api.ts'), 'utf8');

    expect(wsSrc).toMatch(/if \(getStoredToken\(\)\)\s*\{\s*loadBrief\(false\)\s*\}/);
    expect(wsSrc).toContain('window.addEventListener("thalos_auth_authenticated", onAuthenticated)');
    expect(apiSrc).toContain('window.dispatchEvent(new CustomEvent("thalos_auth_authenticated"))');
  });

  it('removes Vercel Analytics from layout.tsx and provides valid favicon.ico', () => {
    const layoutSrc = fs.readFileSync(path.join(ROOT, 'frontend/app/layout.tsx'), 'utf8');
    expect(layoutSrc).not.toContain('@vercel/analytics');
    expect(layoutSrc).not.toContain('<Analytics');

    for (const rel of ['frontend/public/favicon.ico', 'public/favicon.ico']) {
      const icoPath = path.join(ROOT, rel);
      expect(fs.existsSync(icoPath)).toBe(true);
      const buf = fs.readFileSync(icoPath);
      expect(buf.length).toBeGreaterThan(22);
      expect(buf.readUInt16LE(0)).toBe(0);
      expect(buf.readUInt16LE(2)).toBe(1);
      expect(buf.readUInt16LE(4)).toBe(1);
    }
  });

  it('produces hydration-safe static export in public/index.html', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    expect(html).not.toContain('/_vercel/insights/script.js');
    expect(html).toContain('<span class="topbar-date">Ahmedabad (IST)</span>');
    expect(html).toContain('title="Enter Owner PIN to Authenticate"');
  });
});
