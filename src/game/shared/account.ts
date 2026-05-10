import { persistPlayerProfile, sanitizePlayerProfile, type PlayerProfile } from './profile';
import { normalizeAccessPreference, type AccessPreference } from './billing';

export const MOCK_ACCOUNT_STORAGE_KEY = 'iranrunner-mock-accounts';
export const AUTH_SESSION_STORAGE_KEY = 'iranrunner-auth-session';
export const AUTH_UPDATED_EVENT = 'iranrunner-auth-updated';

export type AuthProviderTarget = 'supabase' | 'cloudflare';

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
};

export type AuthState = {
  mode: 'mock' | 'live';
  target: AuthProviderTarget;
  requiresAccount: true;
  user: AuthUser | null;
};

type StoredMockAccount = {
  id: string;
  email: string;
  password: string;
  profile: PlayerProfile;
  createdAt: string;
};

export type AuthMutationResult =
  | { ok: true; user: AuthUser }
  | { ok: false; error: string };

export type SignUpAccountInput = {
  email: string;
  password: string;
  displayName: string;
  accessPreference: AccessPreference;
  donationAmountUsd?: number;
};

const ACTIVE_AUTH_TARGET: AuthProviderTarget = 'supabase';

function getStorage() {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function sanitizeAccountRecord(value: unknown): StoredMockAccount | null {
  const candidate = value && typeof value === 'object' ? value as Partial<StoredMockAccount> : null;
  if (!candidate || typeof candidate.id !== 'string' || typeof candidate.email !== 'string' || typeof candidate.password !== 'string') {
    return null;
  }

  const email = normalizeEmail(candidate.email);
  if (!email.includes('@')) {
    return null;
  }

  return {
    id: candidate.id,
    email,
    password: candidate.password,
    profile: sanitizePlayerProfile(candidate.profile),
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
  };
}

function readStoredAccounts() {
  const storage = getStorage();
  if (!storage) {
    return [] as StoredMockAccount[];
  }

  try {
    const rawValue = storage.getItem(MOCK_ACCOUNT_STORAGE_KEY);
    if (!rawValue) {
      return [] as StoredMockAccount[];
    }

    const parsed = JSON.parse(rawValue);
    if (!Array.isArray(parsed)) {
      return [] as StoredMockAccount[];
    }

    return parsed
      .map(sanitizeAccountRecord)
      .filter((account): account is StoredMockAccount => Boolean(account));
  } catch {
    return [] as StoredMockAccount[];
  }
}

function persistStoredAccounts(accounts: StoredMockAccount[]) {
  const storage = getStorage();
  if (!storage) {
    return;
  }

  storage.setItem(MOCK_ACCOUNT_STORAGE_KEY, JSON.stringify(accounts));
}

function toAuthUser(account: StoredMockAccount): AuthUser {
  return {
    id: account.id,
    email: account.email,
    displayName: account.profile.displayName,
  };
}

function persistAuthUser(user: AuthUser | null) {
  const storage = getStorage();
  if (storage) {
    if (user) {
      storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(user));
    } else {
      storage.removeItem(AUTH_SESSION_STORAGE_KEY);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_UPDATED_EVENT, { detail: readAuthState() }));
  }
}

export function readAuthState(): AuthState {
  const storage = getStorage();
  if (!storage) {
    return {
      mode: 'mock',
      target: ACTIVE_AUTH_TARGET,
      requiresAccount: true,
      user: null,
    };
  }

  try {
    const rawSession = storage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!rawSession) {
      return {
        mode: 'mock',
        target: ACTIVE_AUTH_TARGET,
        requiresAccount: true,
        user: null,
      };
    }

    const parsed = JSON.parse(rawSession) as
      | (Partial<AuthState> & { user?: Partial<AuthUser> | null })
      | Partial<AuthUser>
      | null;
    const stateCandidate = parsed && typeof parsed === 'object' && 'user' in parsed
      ? parsed as Partial<AuthState> & { user?: Partial<AuthUser> | null }
      : null;
    const userCandidate = stateCandidate
      ? stateCandidate.user
      : parsed as Partial<AuthUser> | null;

    if (!userCandidate || typeof userCandidate.id !== 'string' || typeof userCandidate.email !== 'string' || typeof userCandidate.displayName !== 'string') {
      return {
        mode: 'mock',
        target: ACTIVE_AUTH_TARGET,
        requiresAccount: true,
        user: null,
      };
    }

    return {
      mode: stateCandidate?.mode === 'live' ? 'live' : 'mock',
      target: stateCandidate?.target === 'cloudflare' ? 'cloudflare' : ACTIVE_AUTH_TARGET,
      requiresAccount: true,
      user: {
        id: userCandidate.id,
        email: normalizeEmail(userCandidate.email),
        displayName: sanitizePlayerProfile({ displayName: userCandidate.displayName }).displayName,
      },
    };
  } catch {
    return {
      mode: 'mock',
      target: ACTIVE_AUTH_TARGET,
      requiresAccount: true,
      user: null,
    };
  }
}

export function signUpMockAccount(input: SignUpAccountInput): AuthMutationResult {
  const email = normalizeEmail(input.email);
  const password = input.password.trim();
  const accessPreference = normalizeAccessPreference((input as Partial<SignUpAccountInput>).accessPreference);
  const profile = sanitizePlayerProfile({
    displayName: input.displayName,
    accessTier: accessPreference === 'assistance' ? 'assistance' : 'pending',
    billingStatus: accessPreference === 'assistance' ? 'waived' : 'pending',
    needsFinancialAssistance: accessPreference === 'assistance',
  });

  if (!email.includes('@') || email.length < 5) {
    return { ok: false, error: 'Enter a valid email address.' };
  }

  if (password.length < 6) {
    return { ok: false, error: 'Use a password with at least 6 characters.' };
  }

  const accounts = readStoredAccounts();
  if (accounts.some((account) => account.email === email)) {
    return { ok: false, error: 'That account already exists. Sign in instead.' };
  }

  const nextAccount: StoredMockAccount = {
    id: `mock_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    email,
    password,
    profile,
    createdAt: new Date().toISOString(),
  };

  persistStoredAccounts([...accounts, nextAccount]);
  persistPlayerProfile(profile);
  const user = toAuthUser(nextAccount);
  persistAuthUser(user);
  return { ok: true, user };
}

export function signInMockAccount(input: {
  email: string;
  password: string;
}): AuthMutationResult {
  const email = normalizeEmail(input.email);
  const password = input.password.trim();
  const account = readStoredAccounts().find((candidate) => candidate.email === email);

  if (!account || account.password !== password) {
    return { ok: false, error: 'Incorrect email or password.' };
  }

  persistPlayerProfile(account.profile);
  const user = toAuthUser(account);
  persistAuthUser(user);
  return { ok: true, user };
}

export function signOutMockAccount() {
  persistAuthUser(null);
}

export function updateAuthenticatedDisplayName(nextDisplayName: string) {
  const authState = readAuthState();
  const normalizedProfile = sanitizePlayerProfile({ displayName: nextDisplayName });

  if (authState.user) {
    const accounts = readStoredAccounts();
    const nextAccounts = accounts.map((account) =>
      account.id === authState.user?.id
        ? { ...account, profile: normalizedProfile }
        : account,
    );
    persistStoredAccounts(nextAccounts);
    persistAuthUser({
      ...authState.user,
      displayName: normalizedProfile.displayName,
    });
  }

  return persistPlayerProfile(normalizedProfile);
}
