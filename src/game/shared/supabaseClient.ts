import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getPublicBackendConfig } from './backendConfig';

let cachedClient: SupabaseClient | null | undefined;

export function getSupabaseBrowserClient() {
  if (cachedClient !== undefined) {
    return cachedClient;
  }

  const config = getPublicBackendConfig();
  if (config.target !== 'supabase' || !config.supabaseConfigured) {
    cachedClient = null;
    return cachedClient;
  }

  cachedClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      persistSession: true,
    },
  });

  return cachedClient;
}

export async function getSupabaseAccessToken() {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return null;
  }

  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}
