import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config, isSupabaseConfigured } from './config.js';

let instance: SupabaseClient | null = null;
let instanceUrl = '';
let instanceKey = '';

export function getSupabase(): SupabaseClient {
  const url = config.supabase.url;
  const key = config.supabase.serviceRoleKey;

  if (!instance || instanceUrl !== url || instanceKey !== key) {
    instance = createClient(url, key, {
      auth: { persistSession: false },
    });
    instanceUrl = url;
    instanceKey = key;
  }
  return instance;
}

export function resetSupabase(): void {
  instance = null;
  instanceUrl = '';
  instanceKey = '';
}

export { isSupabaseConfigured };

// Lazy proxy export so module evaluation never throws if unconfigured
export const supabase = new Proxy({} as SupabaseClient, {
  get(_target, prop: string | symbol) {
    return (getSupabase() as unknown as Record<string | symbol, unknown>)[prop];
  },
});
