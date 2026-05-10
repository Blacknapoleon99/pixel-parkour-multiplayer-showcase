export type AccessTier = 'pending' | 'assistance' | 'paid' | 'supporter';
export type BillingStatus = 'pending' | 'waived' | 'active';
export type AccessPreference = 'assistance' | 'paid' | 'supporter';

export const DEFAULT_SUPPORT_EMAIL = 'Blacknapoleon99@gmail.com';
export const ONE_TIME_ACCESS_PRICE_USD = 2.99;
export const DONATION_MIN_USD = 3;
export const DONATION_MAX_USD = 999999;

export function normalizeAccessTier(value: unknown): AccessTier {
  return value === 'assistance' || value === 'paid' || value === 'supporter' || value === 'pending'
    ? value
    : 'pending';
}

export function normalizeBillingStatus(value: unknown): BillingStatus {
  return value === 'waived' || value === 'active' || value === 'pending'
    ? value
    : 'pending';
}

export function normalizeAccessPreference(value: unknown): AccessPreference {
  return value === 'assistance' || value === 'supporter' ? value : value === 'paid' ? value : 'assistance';
}

export function normalizeDonationAmount(value: unknown) {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return DONATION_MIN_USD;
  }

  return Math.max(DONATION_MIN_USD, Math.min(DONATION_MAX_USD, Math.round(numeric)));
}

export function canAccessGameplay(input: {
  accessTier: AccessTier;
  billingStatus: BillingStatus;
}) {
  return input.billingStatus === 'waived' || input.billingStatus === 'active';
}
