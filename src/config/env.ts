export interface AppEnvConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

export function getEnvConfig(): AppEnvConfig {
  return {
    supabaseUrl: (import.meta.env.VITE_SUPABASE_URL ?? '').trim(),
    supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim(),
  };
}

export function isSupabaseConfigured(): boolean {
  const { supabaseUrl, supabaseAnonKey } = getEnvConfig();
  return Boolean(
    supabaseUrl &&
      supabaseAnonKey &&
      !supabaseUrl.includes('your-project-ref') &&
      !supabaseAnonKey.includes('your-supabase-anon-key')
  );
}
