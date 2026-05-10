import {
  DEFAULT_SUPPORT_EMAIL,
  normalizeAccessTier,
  normalizeBillingStatus,
  type AccessTier,
  type BillingStatus,
} from './billing';

export const PLAYER_PROFILE_STORAGE_KEY = 'iranrunner-player-profile';
export const PLAYER_PROFILE_UPDATED_EVENT = 'iranrunner-player-profile-updated';

export type PlayerProfile = {
  displayName: string;
  accessTier: AccessTier;
  billingStatus: BillingStatus;
  needsFinancialAssistance: boolean;
  supportEmail: string;
};

const DEFAULT_PLAYER_PROFILE: PlayerProfile = {
  displayName: 'IranRunner',
  accessTier: 'pending',
  billingStatus: 'pending',
  needsFinancialAssistance: false,
  supportEmail: DEFAULT_SUPPORT_EMAIL,
};

function sanitizeDisplayName(value: unknown) {
  if (typeof value !== 'string') {
    return DEFAULT_PLAYER_PROFILE.displayName;
  }

  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    return DEFAULT_PLAYER_PROFILE.displayName;
  }

  return trimmed.slice(0, 18);
}

export function sanitizePlayerProfile(value: unknown): PlayerProfile {
  const candidate = value && typeof value === 'object' ? value as Partial<PlayerProfile> : {};
  return {
    displayName: sanitizeDisplayName(candidate.displayName),
    accessTier: normalizeAccessTier(candidate.accessTier),
    billingStatus: normalizeBillingStatus(candidate.billingStatus),
    needsFinancialAssistance: candidate.needsFinancialAssistance === true,
    supportEmail:
      typeof candidate.supportEmail === 'string' && candidate.supportEmail.trim()
        ? candidate.supportEmail.trim()
        : DEFAULT_SUPPORT_EMAIL,
  };
}

export function readPlayerProfile(storage?: Pick<Storage, 'getItem'> | null): PlayerProfile {
  const safeStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!safeStorage) {
    return { ...DEFAULT_PLAYER_PROFILE };
  }

  try {
    const rawValue = safeStorage.getItem(PLAYER_PROFILE_STORAGE_KEY);
    if (!rawValue) {
      return { ...DEFAULT_PLAYER_PROFILE };
    }

    return sanitizePlayerProfile(JSON.parse(rawValue));
  } catch {
    return { ...DEFAULT_PLAYER_PROFILE };
  }
}

export function persistPlayerProfile(profile: PlayerProfile, storage?: Pick<Storage, 'setItem'> | null) {
  const normalized = sanitizePlayerProfile(profile);
  const safeStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);

  if (safeStorage) {
    safeStorage.setItem(PLAYER_PROFILE_STORAGE_KEY, JSON.stringify(normalized));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PLAYER_PROFILE_UPDATED_EVENT, { detail: normalized }));
  }

  return normalized;
}
