import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnvConfig, isSupabaseConfigured } from '@/config/env';

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    const { supabaseUrl, supabaseAnonKey } = getEnvConfig();
    client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return client;
}
