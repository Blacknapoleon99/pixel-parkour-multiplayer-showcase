import type { AuthProviderTarget } from './account';

export type BackendMode = 'mock' | 'live';

export type PublicBackendConfig = {
  mode: BackendMode;
  target: AuthProviderTarget;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseConfigured: boolean;
  supportEmail: string;
  stripeCheckoutConfigured: boolean;
};

function normalizeBackendMode(value: string | undefined): BackendMode {
  return value === 'live' ? 'live' : 'mock';
}

function normalizeBackendTarget(value: string | undefined): AuthProviderTarget {
  return value === 'cloudflare' ? 'cloudflare' : 'supabase';
}

let cachedConfig: PublicBackendConfig | null = null;

export function getPublicBackendConfig(): PublicBackendConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  const supabaseUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
  const supabaseAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const supportEmail = String(import.meta.env.VITE_SUPPORT_EMAIL || 'Blacknapoleon99@gmail.com').trim() || 'Blacknapoleon99@gmail.com';

  cachedConfig = {
    mode: normalizeBackendMode(import.meta.env.VITE_BACKEND_MODE),
    target: normalizeBackendTarget(import.meta.env.VITE_BACKEND_TARGET),
    supabaseUrl,
    supabaseAnonKey,
    supabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
    supportEmail,
    stripeCheckoutConfigured: String(import.meta.env.VITE_STRIPE_CHECKOUT_ENABLED || '').trim() === 'true',
  };

  return cachedConfig;
}

export function isSupabasePublicConfigReady() {
  const config = getPublicBackendConfig();
  return config.target === 'supabase' && config.supabaseConfigured;
}
