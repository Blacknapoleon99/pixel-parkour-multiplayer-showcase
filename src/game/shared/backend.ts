import {
  AUTH_SESSION_STORAGE_KEY,
  AUTH_UPDATED_EVENT,
  readAuthState,
  type SignUpAccountInput,
  signInMockAccount,
  signOutMockAccount,
  signUpMockAccount,
  updateAuthenticatedDisplayName,
  type AuthMutationResult,
  type AuthProviderTarget,
  type AuthState,
  type AuthUser,
} from './account';
import {
  completeLevelAndUnlockNext,
  persistCampaignProgress,
  readCampaignProgress,
  sanitizeCampaignProgress,
  type CampaignProgress,
} from './progression';
import {
  DEFAULT_PLAYER_ABILITY_LOADOUT,
  DEFAULT_PLAYER_UI_PREFERENCES,
  persistPlayerAbilityLoadout,
  persistPlayerUiPreferences,
  readPlayerAbilityLoadout,
  readPlayerUiPreferences,
  sanitizeAbilityLoadout,
  sanitizeUiPreferences,
  syncUnlockedAbilities,
  type PlayerAbilityLoadout,
  type PlayerUiPreferences,
} from './abilities';
import {
  LEADERBOARD_STORAGE_KEY,
  persistLeaderboard,
  recordLeaderboardClear,
  readLeaderboard,
  type LeaderboardEntry,
  type LeaderboardSnapshot,
} from './leaderboard';
import {
  persistPlayerProfile,
  readPlayerProfile,
  sanitizePlayerProfile,
  type PlayerProfile,
} from './profile';
import {
  DEFAULT_PLAYER_PROGRESSION,
  PROGRESSION_CONFIG,
  persistPlayerProgression,
  readPlayerProgression,
  sanitizePlayerProgression,
  type PlayerProgression,
} from './playerProgression';
import {
  deriveTalentStats,
  persistTalentRanks,
  purchaseTalent,
  readTalentRanks,
  resetTalents,
  sanitizeTalentRanks,
  TRUMP_COIN_TALENT_RESET_COST,
  type TalentId,
  type TalentRanks,
} from './talents';
import { getPublicBackendConfig, type BackendMode } from './backendConfig';
import type { Session, User } from '@supabase/supabase-js';
import type { LevelAuthoring } from './levelAuthoring';
import {
  canAccessGameplay,
  DEFAULT_SUPPORT_EMAIL,
  DONATION_MAX_USD,
  DONATION_MIN_USD,
  normalizeAccessPreference,
  normalizeDonationAmount,
  ONE_TIME_ACCESS_PRICE_USD,
  type AccessPreference,
} from './billing';

export type BackendSnapshot = {
  mode: BackendMode;
  target: AuthProviderTarget;
  requiresAccount: boolean;
  requestedMode: BackendMode;
  liveReady: boolean;
};

const PUBLIC_BACKEND_CONFIG = getPublicBackendConfig();

const BACKEND_SNAPSHOT: BackendSnapshot = {
  mode: PUBLIC_BACKEND_CONFIG.mode === 'live'
    && PUBLIC_BACKEND_CONFIG.target === 'supabase'
    && PUBLIC_BACKEND_CONFIG.supabaseConfigured
      ? 'live'
      : 'mock',
  target: PUBLIC_BACKEND_CONFIG.target,
  requiresAccount: true,
  requestedMode: PUBLIC_BACKEND_CONFIG.mode,
  liveReady: PUBLIC_BACKEND_CONFIG.target === 'supabase' && PUBLIC_BACKEND_CONFIG.supabaseConfigured,
};

type BackendHydration = {
  authState: AuthState;
  authToken: string | null;
  profile: PlayerProfile;
  progress: CampaignProgress;
  leaderboard: LeaderboardSnapshot;
  playerProgression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
};

type LiveProfileRow = {
  id: string;
  email: string;
  display_name: string;
  access_tier?: PlayerProfile['accessTier'];
  billing_status?: PlayerProfile['billingStatus'];
  needs_financial_assistance?: boolean;
  support_email?: string;
};

type LiveCampaignProgressRow = {
  user_id: string;
  unlocked_level_ids: string[];
  completed_level_ids: string[];
};

type LiveLeaderboardSnapshotResponse = {
  history?: LeaderboardEntry[];
};

type LivePlayerProgressionRow = {
  user_id: string;
  level: number;
  current_xp: number;
  total_xp: number;
  unspent_talent_points: number;
  trump_coin_count: number;
};

type LivePlayerTalentRow = {
  user_id: string;
  talent_id: string;
  rank: number;
};

type LivePlayerAbilityLoadoutRow = {
  user_id: string;
  slot_index: number;
  ability_id: string | null;
  keybind: string;
  is_enabled: boolean;
};

type LivePlayerUiPreferencesRow = {
  user_id: string;
  ability_bar_position: string;
  visible_slot_count: number;
  compact_mode: boolean;
};

let displayNameFlushTimer: number | null = null;
let hasHydratedLiveAuthState = false;
let liveAuthInitializationPromise: Promise<void> | null = null;
let liveSessionMirror: Session | null = null;
let lastValidatedAccessToken: string | null = null;
let lastValidatedUser: User | null = null;
let lastValidatedSessionAt = 0;

async function getSupabaseClientModule() {
  return import('./supabaseClient');
}

async function getLiveSupabaseBrowserClient() {
  const { getSupabaseBrowserClient } = await getSupabaseClientModule();
  return getSupabaseBrowserClient();
}

function clearLiveSessionValidation() {
  lastValidatedAccessToken = null;
  lastValidatedUser = null;
  lastValidatedSessionAt = 0;
}

function hasLiveAuthRedirectParams() {
  if (typeof window === 'undefined') {
    return false;
  }

  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return search.has('code')
    || search.has('token_hash')
    || search.has('type')
    || hash.has('access_token')
    || hash.has('refresh_token')
    || hash.has('type');
}

function getLiveAuthRedirectType() {
  if (typeof window === 'undefined') {
    return '';
  }

  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return (search.get('type') || hash.get('type') || '').toLowerCase();
}

function clearLiveAuthRedirectParams() {
  if (typeof window === 'undefined' || !hasLiveAuthRedirectParams()) {
    return;
  }

  const url = new URL(window.location.href);
  ['code', 'token_hash', 'type'].forEach((key) => url.searchParams.delete(key));

  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  ['access_token', 'refresh_token', 'expires_at', 'expires_in', 'token_type', 'type'].forEach((key) => hash.delete(key));
  url.hash = hash.toString() ? `#${hash.toString()}` : '';
  window.history.replaceState({}, document.title, url.toString());
}

function delay(ms: number) {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined') {
      window.setTimeout(resolve, ms);
      return;
    }

    setTimeout(resolve, ms);
  });
}

async function ensureLiveSupabaseAuthReady() {
  const client = await getLiveSupabaseBrowserClient();
  if (!client) {
    return null;
  }

  if (!liveAuthInitializationPromise) {
    liveAuthInitializationPromise = client.auth.initialize()
      .then(() => undefined)
      .catch(() => undefined);
  }

  await liveAuthInitializationPromise;
  return client;
}

async function waitForLiveSession(options?: {
  timeoutMs?: number;
  requireConfirmedUser?: boolean;
}) {
  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return null;
  }

  const timeoutMs = options?.timeoutMs
    ?? (hasLiveAuthRedirectParams() ? 4000 : 800);
  const deadline = Date.now() + timeoutMs;
  let lastSession: Session | null = null;

  while (Date.now() <= deadline) {
    const { data } = await client.auth.getSession();
    const session = data.session ?? liveSessionMirror;
    lastSession = session ?? null;

    if (session?.access_token) {
      const validatedSession = await validateLiveSession(client, session, options?.requireConfirmedUser ?? false);
      if (validatedSession) {
        const redirectType = getLiveAuthRedirectType();
        if (redirectType === 'signup' || redirectType === 'email') {
          persistPendingAuthNotice('Email confirmed. Sign in to deploy.');
          await client.auth.signOut();
          liveSessionMirror = null;
          clearLiveSessionValidation();
          clearLiveAuthRedirectParams();
          await syncLiveSessionState(null);
          return null;
        }
        liveSessionMirror = validatedSession;
        clearLiveAuthRedirectParams();
        return validatedSession;
      }
    }

    if (!hasLiveAuthRedirectParams()) {
      break;
    }

    await delay(120);
  }

  return null;
}

async function validateLiveSession(
  client: Awaited<ReturnType<typeof getLiveSupabaseBrowserClient>>,
  session: Session | null,
  requireConfirmedUser: boolean,
) {
  if (!client || !session?.access_token) {
    return null;
  }

  const canReuseValidatedUser =
    lastValidatedAccessToken === session.access_token &&
    lastValidatedUser &&
    Date.now() - lastValidatedSessionAt < 5000;

  const validatedUser = canReuseValidatedUser
    ? lastValidatedUser
    : await (async () => {
        const { data, error } = await client.auth.getUser(session.access_token);
        if (error || !data.user) {
          return null;
        }

        lastValidatedAccessToken = session.access_token;
        lastValidatedUser = data.user;
        lastValidatedSessionAt = Date.now();
        return data.user;
      })();

  if (!validatedUser || (requireConfirmedUser && !isLiveUserEmailConfirmed(validatedUser))) {
    await client.auth.signOut();
    liveSessionMirror = null;
    clearLiveSessionValidation();
    await syncLiveSessionState(null);
    return null;
  }

  return {
    ...session,
    user: validatedUser,
  } satisfies Session;
}

async function getLiveSupabaseAccessToken() {
  const session = await waitForLiveSession({ requireConfirmedUser: true });
  return session?.access_token ?? null;
}

type BillingCheckoutKind = 'one_time_access' | 'donation';

type BillingConfig = {
  supportEmail: string;
  checkoutEnabled: boolean;
  oneTimeAccessPriceUsd: number;
  donationMinUsd: number;
  donationMaxUsd: number;
};

type AuthEmailActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

export type SoloBootstrapResponse = {
  runToken: string;
  runTokenExpiresAtMs: number;
  allowLeaderboardSubmission: false;
  userId: string;
  email: string;
  displayName: string;
  accessTier: PlayerProfile['accessTier'];
  billingStatus: PlayerProfile['billingStatus'];
  levelId: string;
  levelLabel: string;
  theme: LevelAuthoring['theme'];
  operationTitle: string;
  levelAuthoring: LevelAuthoring;
  campaignProgress: CampaignProgress;
  progression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
};

export type SoloCompletionResponse = {
  ok: boolean;
  allowLeaderboardSubmission: false;
  levelId: string;
  result: 'cleared' | 'failed';
  elapsedSeconds: number | null;
  campaignProgress: CampaignProgress;
  progression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
};

export type TalentResetResponse =
  | {
      ok: true;
      progression: PlayerProgression;
      talentRanks: TalentRanks;
      abilityLoadout: PlayerAbilityLoadout;
    }
  | {
      ok: false;
      reason: string;
      progression: PlayerProgression;
      talentRanks: TalentRanks;
    };

const EMPTY_LEADERBOARD_SNAPSHOT: LeaderboardSnapshot = {
  latestRuns: [],
  fastestClears: [],
};

const NOOP_LEADERBOARD_STORAGE: Pick<Storage, 'setItem'> = {
  setItem: (_key: string, _value: string) => {},
};
const PENDING_AUTH_NOTICE_STORAGE_KEY = 'iranrunner-pending-auth-notice';

let hasHydratedLiveLeaderboard = false;
let liveLeaderboardSnapshot: LeaderboardSnapshot = EMPTY_LEADERBOARD_SNAPSHOT;

function isLiveBackendEnabled() {
  return BACKEND_SNAPSHOT.mode === 'live' && BACKEND_SNAPSHOT.target === 'supabase' && BACKEND_SNAPSHOT.liveReady;
}

function getLiveEmailRedirectTo() {
  return typeof window !== 'undefined'
    ? `${window.location.origin}/`
    : undefined;
}

function isLiveUserEmailConfirmed(user: User | null | undefined) {
  if (!user) {
    return false;
  }

  return Boolean(user.email_confirmed_at || user.confirmed_at);
}

async function hydrateAnonymousLiveState() {
  hasHydratedLiveAuthState = true;
  hasHydratedLiveLeaderboard = false;
  const state = buildAnonymousLiveState();
  persistMirroredAuthState(state);
  persistPlayerProfile(sanitizePlayerProfile({ displayName: 'IranRunner' }));
  persistCampaignProgress({ unlockedLevelIds: ['1'], completedLevelIds: [] });
  persistPlayerProgression(DEFAULT_PLAYER_PROGRESSION);
  persistTalentRanks({});
  persistPlayerAbilityLoadout(DEFAULT_PLAYER_ABILITY_LOADOUT);
  persistPlayerUiPreferences(DEFAULT_PLAYER_UI_PREFERENCES);
  writeLiveLeaderboardSnapshot([]);
  await refreshLiveLeaderboard();
  return state;
}

function clearPersistedLeaderboardMirror() {
  const storage = getStorage();
  storage?.removeItem(LEADERBOARD_STORAGE_KEY);
}

function writeLiveLeaderboardSnapshot(entries: LeaderboardEntry[]) {
  clearPersistedLeaderboardMirror();
  liveLeaderboardSnapshot = persistLeaderboard(entries, NOOP_LEADERBOARD_STORAGE);
  return liveLeaderboardSnapshot;
}

function readSyncedLeaderboardSnapshot() {
  if (isLiveBackendEnabled()) {
    clearPersistedLeaderboardMirror();
    return liveLeaderboardSnapshot;
  }

  return readLeaderboard();
}

function getStorage() {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function persistPendingAuthNotice(message: string) {
  getStorage()?.setItem(PENDING_AUTH_NOTICE_STORAGE_KEY, message);
}

export function consumePendingBackendNotice() {
  const storage = getStorage();
  const message = storage?.getItem(PENDING_AUTH_NOTICE_STORAGE_KEY) ?? '';
  if (message) {
    storage?.removeItem(PENDING_AUTH_NOTICE_STORAGE_KEY);
  }
  return message;
}

function readStoredAuthState(): AuthState {
  return readAuthState();
}

function buildAnonymousLiveState(): AuthState {
  return {
    mode: 'live',
    target: 'supabase',
    requiresAccount: true,
    user: null,
  };
}

function persistMirroredAuthState(nextState: AuthState) {
  const storage = getStorage();
  if (storage) {
    storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(nextState));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_UPDATED_EVENT, { detail: nextState }));
  }
}

function toAuthUser(user: User, displayName: string): AuthUser {
  return {
    id: user.id,
    email: user.email || '',
    displayName: sanitizePlayerProfile({ displayName }).displayName,
  };
}

async function ensureLiveProfileAndProgress(user: User) {
  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return null;
  }

  const fallbackDisplayName = sanitizePlayerProfile({
    displayName:
      typeof user.user_metadata?.display_name === 'string'
        ? user.user_metadata.display_name
        : (user.email?.split('@')[0] || 'IranRunner'),
  }).displayName;

  const [profileResult, progressResult] = await Promise.all([
    client
      .from('profiles')
      .select('id,email,display_name,access_tier,billing_status,needs_financial_assistance,support_email')
      .eq('id', user.id)
      .maybeSingle(),
    client
      .from('campaign_progress')
      .select('user_id,unlocked_level_ids,completed_level_ids')
      .eq('user_id', user.id)
      .maybeSingle(),
  ]);

  let profileRow = (profileResult.data ?? null) as LiveProfileRow | null;
  let progressRow = (progressResult.data ?? null) as LiveCampaignProgressRow | null;

  if (!profileRow) {
    await client.from('profiles').insert({
      id: user.id,
      email: user.email || `${user.id}@placeholder.local`,
      display_name: fallbackDisplayName,
    });
    profileRow = {
      id: user.id,
      email: user.email || `${user.id}@placeholder.local`,
      display_name: fallbackDisplayName,
    };
  }

  if (!progressRow) {
    await client.from('campaign_progress').insert({
      user_id: user.id,
      unlocked_level_ids: ['1'],
      completed_level_ids: [],
    });
    progressRow = {
      user_id: user.id,
      unlocked_level_ids: ['1'],
      completed_level_ids: [],
    };
  }

  return { profileRow, progressRow };
}

async function readLiveProfileAndProgress(user: User) {
  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return null;
  }

  const ensured = await ensureLiveProfileAndProgress(user);
  const profileRow = ensured?.profileRow ?? null;
  let progressRow = ensured?.progressRow ?? null;

  const canonicalDisplayName = sanitizePlayerProfile({
    displayName:
      profileRow?.display_name
      || (typeof user.user_metadata?.display_name === 'string' ? user.user_metadata.display_name : undefined)
      || user.email?.split('@')[0]
      || 'IranRunner',
  }).displayName;

  if (profileRow && canonicalDisplayName !== profileRow.display_name) {
    await client.from('profiles').update({
      display_name: canonicalDisplayName,
    }).eq('id', user.id);
    profileRow.display_name = canonicalDisplayName;
  }

  const remoteProgressRow = {
    unlockedLevelIds: progressRow?.unlocked_level_ids ?? ['1'],
    completedLevelIds: progressRow?.completed_level_ids ?? [],
  };
  const remoteProgress = sanitizeCampaignProgress({
    unlockedLevelIds: remoteProgressRow.unlockedLevelIds,
    completedLevelIds: remoteProgressRow.completedLevelIds,
  });
  const progressChanged =
    remoteProgressRow.unlockedLevelIds.join(',') !== remoteProgress.unlockedLevelIds.join(',') ||
    remoteProgressRow.completedLevelIds.join(',') !== remoteProgress.completedLevelIds.join(',');

  if (progressChanged) {
    await client.from('campaign_progress').upsert({
      user_id: user.id,
      unlocked_level_ids: remoteProgress.unlockedLevelIds,
      completed_level_ids: remoteProgress.completedLevelIds,
    }, { onConflict: 'user_id' });
    progressRow = {
      user_id: user.id,
      unlocked_level_ids: remoteProgress.unlockedLevelIds,
      completed_level_ids: remoteProgress.completedLevelIds,
    };
  }

  return {
    profile: persistPlayerProfile({
      displayName: sanitizePlayerProfile({
        displayName: canonicalDisplayName,
      }).displayName,
      accessTier: profileRow?.access_tier,
      billingStatus: profileRow?.billing_status,
      needsFinancialAssistance: profileRow?.needs_financial_assistance,
      supportEmail: profileRow?.support_email ?? PUBLIC_BACKEND_CONFIG.supportEmail,
    }),
    progress: persistCampaignProgress({
      unlockedLevelIds: progressRow?.unlocked_level_ids ?? remoteProgress.unlockedLevelIds,
      completedLevelIds: progressRow?.completed_level_ids ?? remoteProgress.completedLevelIds,
    }),
  };
}

async function ensureLiveProgressionBundle(user: User) {
  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return null;
  }

  await client.from('player_progression').upsert({
    user_id: user.id,
    level: DEFAULT_PLAYER_PROGRESSION.level,
    current_xp: DEFAULT_PLAYER_PROGRESSION.currentXp,
    total_xp: DEFAULT_PLAYER_PROGRESSION.totalXpEarned,
    unspent_talent_points: DEFAULT_PLAYER_PROGRESSION.unspentTalentPoints,
    trump_coin_count: DEFAULT_PLAYER_PROGRESSION.trumpCoins,
  }, { onConflict: 'user_id', ignoreDuplicates: true });

  await client.from('player_ui_preferences').upsert({
    user_id: user.id,
    ability_bar_position: DEFAULT_PLAYER_UI_PREFERENCES.abilityBarPosition,
    visible_slot_count: DEFAULT_PLAYER_UI_PREFERENCES.visibleSlotCount,
    compact_mode: DEFAULT_PLAYER_UI_PREFERENCES.compactMode,
  }, { onConflict: 'user_id', ignoreDuplicates: true });

  return client;
}

async function readLiveProgressionBundle(user: User) {
  const client = await ensureLiveProgressionBundle(user);
  if (!client) {
    return null;
  }

  const [progressionResult, talentResult, loadoutResult, preferencesResult] = await Promise.all([
    client
      .from('player_progression')
      .select('user_id,level,current_xp,total_xp,unspent_talent_points,trump_coin_count')
      .eq('user_id', user.id)
      .single<LivePlayerProgressionRow>(),
    client
      .from('player_talents')
      .select('user_id,talent_id,rank')
      .eq('user_id', user.id)
      .returns<LivePlayerTalentRow[]>(),
    client
      .from('player_ability_loadout')
      .select('user_id,slot_index,ability_id,keybind,is_enabled')
      .eq('user_id', user.id)
      .returns<LivePlayerAbilityLoadoutRow[]>(),
    client
      .from('player_ui_preferences')
      .select('user_id,ability_bar_position,visible_slot_count,compact_mode')
      .eq('user_id', user.id)
      .single<LivePlayerUiPreferencesRow>(),
  ]);

  const remoteProgression = sanitizePlayerProgression({
    level: progressionResult.data?.level,
    currentXp: progressionResult.data?.current_xp,
    totalXpEarned: progressionResult.data?.total_xp,
    unspentTalentPoints: progressionResult.data?.unspent_talent_points,
    trumpCoins: progressionResult.data?.trump_coin_count,
  });
  const remoteTalentRanks = sanitizeTalentRanks(
    Object.fromEntries((talentResult.data ?? []).map((row) => [row.talent_id, row.rank])),
  );
  const unlockedAbilities = deriveTalentStats(remoteTalentRanks).unlockedAbilities;
  const remoteLoadout = syncUnlockedAbilities(sanitizeAbilityLoadout({
    unlockedAbilities,
    equippedAbilities: (loadoutResult.data ?? []).map((slot) => ({
      slotIndex: slot.slot_index,
      abilityId: slot.ability_id,
      keybind: slot.keybind,
      isEnabled: slot.is_enabled,
    })),
  }), unlockedAbilities);
  const remotePreferences = sanitizeUiPreferences({
    abilityBarPosition: preferencesResult.data?.ability_bar_position,
    visibleSlotCount: preferencesResult.data?.visible_slot_count,
    compactMode: preferencesResult.data?.compact_mode,
  });
  const nextProgression = remoteProgression;
  const nextTalentRanks = remoteTalentRanks;
  const nextUnlockedAbilities = deriveTalentStats(nextTalentRanks).unlockedAbilities;
  const nextLoadout = syncUnlockedAbilities(
    sanitizeAbilityLoadout({
      unlockedAbilities: nextUnlockedAbilities,
      equippedAbilities: remoteLoadout.equippedAbilities,
    }),
    nextUnlockedAbilities,
  );
  const nextPreferences = remotePreferences;

  if (loadoutResult.data?.length === 0 || JSON.stringify(nextLoadout.equippedAbilities) !== JSON.stringify(remoteLoadout.equippedAbilities)) {
    await client.from('player_ability_loadout').delete().eq('user_id', user.id);
    const slotRows = nextLoadout.equippedAbilities.map((slot) => ({
      user_id: user.id,
      slot_index: slot.slotIndex,
      ability_id: slot.abilityId,
      keybind: slot.keybind,
      is_enabled: slot.isEnabled,
    }));
    if (slotRows.length > 0) {
      await client.from('player_ability_loadout').insert(slotRows);
    }
  }

  return {
    playerProgression: persistPlayerProgression(nextProgression),
    talentRanks: persistTalentRanks(nextTalentRanks),
    abilityLoadout: persistPlayerAbilityLoadout(nextLoadout),
    uiPreferences: persistPlayerUiPreferences(nextPreferences),
  };
}

async function refreshLiveLeaderboard() {
  if (!isLiveBackendEnabled()) {
    return readLeaderboard();
  }

  try {
    const response = await fetch('/api/leaderboard');
    if (!response.ok) {
      throw new Error(`Leaderboard request failed with status ${response.status}.`);
    }

    const payload = await response.json() as LiveLeaderboardSnapshotResponse;
    if (!Array.isArray(payload.history)) {
      throw new Error('Leaderboard response did not contain a history array.');
    }

    hasHydratedLiveLeaderboard = true;
    return writeLiveLeaderboardSnapshot(payload.history);
  } catch {
    return readSyncedLeaderboardSnapshot();
  }
}

async function syncLiveSessionState(user: User | null): Promise<AuthState> {
  if (!isLiveBackendEnabled()) {
    return readAuthState();
  }

  if (!user) {
    liveSessionMirror = null;
    clearLiveSessionValidation();
    return hydrateAnonymousLiveState();
  }

  if (!isLiveUserEmailConfirmed(user)) {
    const client = await getLiveSupabaseBrowserClient();
    if (client) {
      await client.auth.signOut();
    }
    liveSessionMirror = null;
    clearLiveSessionValidation();
    return hydrateAnonymousLiveState();
  }

  const synced = await readLiveProfileAndProgress(user);
  await readLiveProgressionBundle(user);
  const displayName = synced?.profile.displayName ?? user.email?.split('@')[0] ?? 'IranRunner';
  const nextState: AuthState = {
    mode: 'live',
    target: 'supabase',
    requiresAccount: true,
    user: toAuthUser(user, displayName),
  };
  hasHydratedLiveAuthState = true;
  clearLiveSessionValidation();
  lastValidatedAccessToken = liveSessionMirror?.access_token ?? lastValidatedAccessToken;
  lastValidatedUser = user;
  lastValidatedSessionAt = Date.now();
  persistMirroredAuthState(nextState);
  await refreshLiveLeaderboard();
  return nextState;
}

async function flushLiveDisplayName(displayName: string) {
  const client = await ensureLiveSupabaseAuthReady();
  const authState = readStoredAuthState();
  if (!client || !authState.user) {
    return;
  }

  await client.from('profiles').update({
    display_name: displayName,
  }).eq('id', authState.user.id);

  await client.auth.updateUser({
    data: {
      display_name: displayName,
    },
  });

  await client.from('leaderboard_entries').update({
    display_name: displayName,
  }).eq('user_id', authState.user.id);

  await refreshLiveLeaderboard();
}

async function commitLiveDisplayName(displayName: string) {
  if (displayNameFlushTimer && typeof window !== 'undefined') {
    window.clearTimeout(displayNameFlushTimer);
    displayNameFlushTimer = null;
  }

  await flushLiveDisplayName(displayName);
}

export async function hydrateBackendState(): Promise<BackendHydration> {
  if (!isLiveBackendEnabled()) {
    return {
      authState: readAuthState(),
      authToken: null,
      profile: readPlayerProfile(),
      progress: readCampaignProgress(),
      leaderboard: readSyncedLeaderboardSnapshot(),
      playerProgression: readPlayerProgression(),
      talentRanks: readTalentRanks(),
      abilityLoadout: readPlayerAbilityLoadout(),
      uiPreferences: readPlayerUiPreferences(),
    };
  }

  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return {
      authState: buildAnonymousLiveState(),
      authToken: null,
      profile: readPlayerProfile(),
      progress: readCampaignProgress(),
      leaderboard: readSyncedLeaderboardSnapshot(),
      playerProgression: readPlayerProgression(),
      talentRanks: readTalentRanks(),
      abilityLoadout: readPlayerAbilityLoadout(),
      uiPreferences: readPlayerUiPreferences(),
    };
  }

  const session = await waitForLiveSession({ requireConfirmedUser: true });
  const authState = await syncLiveSessionState(session?.user ?? null);

  return {
    authState,
    authToken: session?.access_token ?? null,
    profile: readPlayerProfile(),
    progress: readCampaignProgress(),
    leaderboard: readSyncedLeaderboardSnapshot(),
    playerProgression: readPlayerProgression(),
    talentRanks: readTalentRanks(),
    abilityLoadout: readPlayerAbilityLoadout(),
    uiPreferences: readPlayerUiPreferences(),
  };
}

export async function subscribeBackendAuthState() {
  if (!isLiveBackendEnabled()) {
    return () => {};
  }

  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return () => {};
  }

  const { data } = client.auth.onAuthStateChange((_event, session) => {
    liveSessionMirror = session ?? null;
    void syncLiveSessionState(session?.user ?? null);
  });

  return () => {
    data.subscription.unsubscribe();
  };
}

export function getBackendSnapshot() {
  return BACKEND_SNAPSHOT;
}

export function readBackendAuthState(): AuthState {
  const storedState = readStoredAuthState();
  if (!isLiveBackendEnabled()) {
    return storedState;
  }

  if (!hasHydratedLiveAuthState) {
    return buildAnonymousLiveState();
  }

  return storedState.mode === 'live' ? storedState : buildAnonymousLiveState();
}

export async function signUpBackendAccount(input: SignUpAccountInput): Promise<AuthMutationResult> {
  if (!isLiveBackendEnabled()) {
    return signUpMockAccount(input);
  }

  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }

  await client.auth.signOut();
  liveSessionMirror = null;
  clearLiveSessionValidation();
  clearLiveAuthRedirectParams();
  await syncLiveSessionState(null);

  const accessPreference = normalizeAccessPreference(input.accessPreference);
  const nextProfile = sanitizePlayerProfile({ displayName: input.displayName });
  const emailRedirectTo = getLiveEmailRedirectTo();
  const { data, error } = await client.auth.signUp({
    email: input.email.trim(),
    password: input.password,
    options: {
      emailRedirectTo,
      data: {
        display_name: nextProfile.displayName,
        access_tier: accessPreference === 'assistance' ? 'assistance' : 'pending',
        billing_status: accessPreference === 'assistance' ? 'waived' : 'pending',
        needs_financial_assistance: accessPreference === 'assistance',
        support_email: PUBLIC_BACKEND_CONFIG.supportEmail || DEFAULT_SUPPORT_EMAIL,
      },
    },
  });

  if (error) {
    liveSessionMirror = null;
    clearLiveSessionValidation();
    await syncLiveSessionState(null);
    return { ok: false, error: error.message };
  }

  const nextUser = data.user ?? null;
  const requiresConfirmation = !nextUser || !isLiveUserEmailConfirmed(nextUser);
  await client.auth.signOut();
  liveSessionMirror = null;
  clearLiveSessionValidation();
  clearLiveAuthRedirectParams();
  await syncLiveSessionState(null);

  return {
    ok: false,
    error: requiresConfirmation
      ? 'Account created. Confirm your email, then sign in to deploy.'
      : 'Account created. Sign in to deploy.',
  };
}

export async function signInBackendAccount(input: {
  email: string;
  password: string;
}): Promise<AuthMutationResult> {
  if (!isLiveBackendEnabled()) {
    return signInMockAccount(input);
  }

  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }

  await client.auth.signOut();
  liveSessionMirror = null;
  clearLiveSessionValidation();
  clearLiveAuthRedirectParams();
  await syncLiveSessionState(null);

  const { data, error } = await client.auth.signInWithPassword({
    email: input.email.trim(),
    password: input.password,
  });

  if (error) {
    liveSessionMirror = null;
    clearLiveSessionValidation();
    await syncLiveSessionState(null);
    if (error.code === 'email_not_confirmed') {
      return { ok: false, error: 'Confirm your email first, then sign in.' };
    }
    return { ok: false, error: error.message };
  }

  if (!data.user) {
    await client.auth.signOut();
    liveSessionMirror = null;
    clearLiveSessionValidation();
    await syncLiveSessionState(null);
    return { ok: false, error: 'Sign-in did not return a user.' };
  }
  if (!data.session?.access_token) {
    await client.auth.signOut();
    liveSessionMirror = null;
    clearLiveSessionValidation();
    await syncLiveSessionState(null);
    return { ok: false, error: 'Sign-in did not return a live session. Refresh and sign in again.' };
  }
  liveSessionMirror = data.session ?? liveSessionMirror;
  clearLiveSessionValidation();
  if (!isLiveUserEmailConfirmed(data.user)) {
    await client.auth.signOut();
    liveSessionMirror = null;
    clearLiveSessionValidation();
    await syncLiveSessionState(null);
    return { ok: false, error: 'Confirm your email first, then sign in.' };
  }

  await syncLiveSessionState(data.user);
  const nextAuthState = readStoredAuthState();
  if (!nextAuthState.user) {
    return { ok: false, error: 'Unable to hydrate the live account state.' };
  }

  return { ok: true, user: nextAuthState.user };
}

export async function resendBackendConfirmationEmail(email: string): Promise<AuthEmailActionResult> {
  const normalizedEmail = email.trim();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    return { ok: false, error: 'Enter your account email first, then resend the confirmation link.' };
  }

  if (!isLiveBackendEnabled()) {
    return { ok: false, error: 'Email confirmation resend is only available on the live backend.' };
  }

  const client = await ensureLiveSupabaseAuthReady();
  if (!client) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }

  const { error } = await client.auth.resend({
    type: 'signup',
    email: normalizedEmail,
    options: {
      emailRedirectTo: getLiveEmailRedirectTo(),
    },
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  return {
    ok: true,
    message: 'Confirmation email sent. Check your inbox or spam, open the link, then sign in.',
  };
}

export async function signOutBackendAccount() {
  if (!isLiveBackendEnabled()) {
    signOutMockAccount();
    return;
  }

  const client = await ensureLiveSupabaseAuthReady();
  if (client) {
    await client.auth.signOut();
  }

  liveSessionMirror = null;
  clearLiveSessionValidation();
  await syncLiveSessionState(null);
}

export function shouldPrioritizeImmediateBackendHydration() {
  return isLiveBackendEnabled() && hasLiveAuthRedirectParams();
}

export function readBackendProfile(): PlayerProfile {
  return readPlayerProfile();
}

export async function getBackendAccessToken() {
  if (!isLiveBackendEnabled()) {
    return null;
  }

  return getLiveSupabaseAccessToken();
}

export function canCurrentProfilePlay(profile: PlayerProfile = readPlayerProfile()) {
  return canAccessGameplay(profile);
}

export function getBackendBillingConfig(): BillingConfig {
  return {
    supportEmail: PUBLIC_BACKEND_CONFIG.supportEmail || DEFAULT_SUPPORT_EMAIL,
    checkoutEnabled: PUBLIC_BACKEND_CONFIG.stripeCheckoutConfigured,
    oneTimeAccessPriceUsd: ONE_TIME_ACCESS_PRICE_USD,
    donationMinUsd: DONATION_MIN_USD,
    donationMaxUsd: DONATION_MAX_USD,
  };
}

export async function createBackendCheckoutSession(input: {
  kind: BillingCheckoutKind;
  donationAmountUsd?: number;
}) {
  const authHeaders = await getBackendAuthorizedHeaders();
  const response = await fetch('/api/billing/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      kind: input.kind,
      donationAmountUsd: input.kind === 'donation' ? normalizeDonationAmount(input.donationAmountUsd) : undefined,
    }),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(payload?.message || 'Unable to start billing checkout.');
  }

  return response.json() as Promise<{ url: string }>;
}

export async function getBackendAuthorizedHeaders() {
  const accessToken = await getBackendAccessToken();
  return accessToken
    ? { Authorization: `Bearer ${accessToken}` }
    : {};
}

export async function bootstrapSoloBackendSession(levelId: string) {
  const authHeaders = await getBackendAuthorizedHeaders();
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  const timeout = typeof window === 'undefined'
    ? null
    : window.setTimeout(() => {
        controller?.abort();
      }, 8000);

  let response: Response;
  try {
    response = await fetch('/api/solo/bootstrap', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ levelId }),
      signal: controller?.signal,
    });
  } catch (error) {
    if (timeout !== null) {
      window.clearTimeout(timeout);
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Solo launch timed out while opening the session.');
    }
    throw error;
  }

  if (timeout !== null) {
    window.clearTimeout(timeout);
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(payload?.message || 'Unable to start a solo run right now.');
  }

  return response.json() as Promise<SoloBootstrapResponse>;
}

export async function completeSoloBackendSession(input: {
  runToken: string;
  levelId: string;
  result: 'cleared' | 'failed';
  elapsedSeconds: number;
  progression?: PlayerProgression;
  uiPreferences?: PlayerUiPreferences;
  abilityLoadout?: PlayerAbilityLoadout;
}) {
  const authHeaders = await getBackendAuthorizedHeaders();
  const response = await fetch('/api/solo/complete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      runToken: input.runToken,
      levelId: input.levelId,
      result: input.result,
      elapsedSeconds: input.elapsedSeconds,
      progression: input.progression,
      uiPreferences: input.uiPreferences,
      abilityLoadout: input.abilityLoadout,
    }),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(payload?.message || 'Unable to finish the solo run right now.');
  }

  return response.json() as Promise<SoloCompletionResponse>;
}

export function saveBackendProfile(profile: PlayerProfile): PlayerProfile {
  const nextProfile = persistPlayerProfile(profile);
  if (!isLiveBackendEnabled()) {
    return nextProfile;
  }

  if (displayNameFlushTimer && typeof window !== 'undefined') {
    window.clearTimeout(displayNameFlushTimer);
  }

  if (typeof window !== 'undefined') {
    displayNameFlushTimer = window.setTimeout(() => {
      void flushLiveDisplayName(nextProfile.displayName);
    }, 260);
  }

  return nextProfile;
}

export function updateBackendDisplayName(nextDisplayName: string): PlayerProfile {
  if (!isLiveBackendEnabled()) {
    return updateAuthenticatedDisplayName(nextDisplayName);
  }

  const nextProfile = saveBackendProfile(sanitizePlayerProfile({
    ...readPlayerProfile(),
    displayName: nextDisplayName,
  }));
  const currentAuthState = readStoredAuthState();
  if (currentAuthState.user) {
    persistMirroredAuthState({
      ...currentAuthState,
      user: {
        ...currentAuthState.user,
        displayName: nextProfile.displayName,
      },
    });
  }
  return nextProfile;
}

export async function commitBackendDisplayName(nextDisplayName: string): Promise<PlayerProfile> {
  const nextProfile = updateBackendDisplayName(nextDisplayName);
  if (isLiveBackendEnabled()) {
    await commitLiveDisplayName(nextProfile.displayName);
  }
  return nextProfile;
}

async function persistLiveProgressionState(input: {
  progression?: PlayerProgression;
  talentRanks?: TalentRanks;
  abilityLoadout?: PlayerAbilityLoadout;
  uiPreferences?: PlayerUiPreferences;
  campaignProgress?: CampaignProgress;
}) {
  if (!isLiveBackendEnabled()) {
    return;
  }

  const client = await getLiveSupabaseBrowserClient();
  const authState = readStoredAuthState();
  if (!client || !authState.user) {
    return;
  }

  if (input.progression) {
    const progression = sanitizePlayerProgression(input.progression);
    await client.from('player_progression').upsert({
      user_id: authState.user.id,
      level: progression.level,
      current_xp: progression.currentXp,
      total_xp: progression.totalXpEarned,
      unspent_talent_points: progression.unspentTalentPoints,
      trump_coin_count: progression.trumpCoins,
    }, { onConflict: 'user_id' });
  }

  if (input.talentRanks) {
    const talentRanks = sanitizeTalentRanks(input.talentRanks);
    await client.from('player_talents').delete().eq('user_id', authState.user.id);
    const rows = Object.entries(talentRanks).map(([talentId, rank]) => ({
      user_id: authState.user.id,
      talent_id: talentId,
      rank,
    }));
    if (rows.length > 0) {
      await client.from('player_talents').insert(rows);
    }
  }

  if (input.abilityLoadout) {
    const loadout = sanitizeAbilityLoadout(input.abilityLoadout);
    await client.from('player_ability_loadout').delete().eq('user_id', authState.user.id);
    const rows = loadout.equippedAbilities.map((slot) => ({
      user_id: authState.user.id,
      slot_index: slot.slotIndex,
      ability_id: slot.abilityId,
      keybind: slot.keybind,
      is_enabled: slot.isEnabled,
    }));
    if (rows.length > 0) {
      await client.from('player_ability_loadout').insert(rows);
    }
  }

  if (input.uiPreferences) {
    const preferences = sanitizeUiPreferences(input.uiPreferences);
    await client.from('player_ui_preferences').upsert({
      user_id: authState.user.id,
      ability_bar_position: preferences.abilityBarPosition,
      visible_slot_count: preferences.visibleSlotCount,
      compact_mode: preferences.compactMode,
    }, { onConflict: 'user_id' });
  }

  // Campaign progression is server-authored in live mode. The browser keeps a
  // local mirror for responsive UI, but it should not be able to upsert level
  // completion directly into the production database.
}

export function readBackendPlayerProgression() {
  return readPlayerProgression();
}

export async function saveBackendPlayerProgression(progression: PlayerProgression) {
  const nextProgression = persistPlayerProgression(progression);
  await persistLiveProgressionState({ progression: nextProgression });
  return nextProgression;
}

export function readBackendTalentRanks() {
  return readTalentRanks();
}

export async function saveBackendTalentRanks(talentRanks: TalentRanks) {
  const nextTalentRanks = persistTalentRanks(talentRanks);
  const nextLoadout = persistPlayerAbilityLoadout(
    syncUnlockedAbilities(readPlayerAbilityLoadout(), deriveTalentStats(nextTalentRanks).unlockedAbilities),
  );
  await persistLiveProgressionState({
    talentRanks: nextTalentRanks,
    abilityLoadout: nextLoadout,
  });
  return nextTalentRanks;
}

export async function purchaseBackendTalent(talentId: TalentId) {
  const currentTalentRanks = readTalentRanks();
  const currentProgression = readPlayerProgression();
  const result = purchaseTalent(currentTalentRanks, currentProgression, talentId);
  if (!result.ok) {
    return result;
  }

  const unlockedAbilities = deriveTalentStats(result.talentRanks).unlockedAbilities;
  const nextLoadout = persistPlayerAbilityLoadout(
    syncUnlockedAbilities(readPlayerAbilityLoadout(), unlockedAbilities),
  );
  const nextProgression = persistPlayerProgression(result.progression);
  const nextTalentRanks = persistTalentRanks(result.talentRanks);
  await persistLiveProgressionState({
    progression: nextProgression,
    talentRanks: nextTalentRanks,
    abilityLoadout: nextLoadout,
  });

  return {
    ok: true as const,
    progression: nextProgression,
    talentRanks: nextTalentRanks,
    abilityLoadout: nextLoadout,
  };
}

export function readBackendAbilityLoadout() {
  return syncUnlockedAbilities(readPlayerAbilityLoadout(), deriveTalentStats(readTalentRanks()).unlockedAbilities);
}

export async function saveBackendAbilityLoadout(loadout: PlayerAbilityLoadout) {
  const nextLoadout = persistPlayerAbilityLoadout(
    syncUnlockedAbilities(loadout, deriveTalentStats(readTalentRanks()).unlockedAbilities),
  );
  await persistLiveProgressionState({ abilityLoadout: nextLoadout });
  return nextLoadout;
}

export function readBackendUiPreferences() {
  return readPlayerUiPreferences();
}

export async function saveBackendUiPreferences(preferences: PlayerUiPreferences) {
  const nextPreferences = persistPlayerUiPreferences(preferences);
  await persistLiveProgressionState({ uiPreferences: nextPreferences });
  return nextPreferences;
}

export async function cacheBackendProgressionSnapshot(input: {
  progression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
  campaignProgress?: CampaignProgress;
}) {
  const unlockedAbilities = deriveTalentStats(input.talentRanks).unlockedAbilities;
  persistPlayerProgression(input.progression);
  persistTalentRanks(input.talentRanks);
  persistPlayerAbilityLoadout(syncUnlockedAbilities(input.abilityLoadout, unlockedAbilities));
  persistPlayerUiPreferences(input.uiPreferences);
  if (input.campaignProgress) {
    persistCampaignProgress(input.campaignProgress);
  }
  // Live gameplay keeps an immediate local mirror for responsive HUD/menu state,
  // but authoritative persistence should happen at controlled server-side sync
  // points instead of on each in-session progression update.
}

export async function resetBackendTalents(): Promise<TalentResetResponse> {
  const currentTalentRanks = readTalentRanks();
  const currentProgression = readPlayerProgression();
  const result = resetTalents(currentTalentRanks, currentProgression);
  if (!result.ok) {
    return result;
  }

  if (!isLiveBackendEnabled()) {
    const nextLoadout = persistPlayerAbilityLoadout(
      syncUnlockedAbilities(readPlayerAbilityLoadout(), []),
    );
    const nextProgression = persistPlayerProgression(result.progression);
    const nextTalentRanks = persistTalentRanks(result.talentRanks);
    return {
      ok: true,
      progression: nextProgression,
      talentRanks: nextTalentRanks,
      abilityLoadout: nextLoadout,
    };
  }

  const authHeaders = await getBackendAuthorizedHeaders();
  const response = await fetch('/api/talents/reset', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      requiredTrumpCoinCost: TRUMP_COIN_TALENT_RESET_COST,
    }),
  });

  const payload = await response.json().catch(() => null) as TalentResetResponse | { message?: string } | null;
  if (!response.ok || !payload || !('ok' in payload)) {
    return {
      ok: false,
      reason: payload && 'message' in payload && typeof payload.message === 'string'
        ? payload.message
        : 'Unable to reset talents right now.',
      progression: currentProgression,
      talentRanks: currentTalentRanks,
    };
  }

  if (!payload.ok) {
    return payload;
  }

  const syncedLoadout = persistPlayerAbilityLoadout(
    syncUnlockedAbilities(payload.abilityLoadout, deriveTalentStats(payload.talentRanks).unlockedAbilities),
  );
  const syncedProgression = persistPlayerProgression(payload.progression);
  const syncedTalentRanks = persistTalentRanks(payload.talentRanks);

  return {
    ok: true,
    progression: syncedProgression,
    talentRanks: syncedTalentRanks,
    abilityLoadout: syncedLoadout,
  };
}

export function readBackendCampaignProgress(): CampaignProgress {
  return readCampaignProgress();
}

export async function saveBackendCampaignProgress(progress: CampaignProgress): Promise<CampaignProgress> {
  if (!isLiveBackendEnabled()) {
    return persistCampaignProgress(progress);
  }

  return readCampaignProgress();
}

export async function completeBackendLevelAndUnlockNext(levelId: string, nextLevelId?: string): Promise<CampaignProgress> {
  if (!isLiveBackendEnabled()) {
    return completeLevelAndUnlockNext(levelId, nextLevelId);
  }

  return readCampaignProgress();
}

export function readBackendLeaderboard(): LeaderboardSnapshot {
  return readSyncedLeaderboardSnapshot();
}

export async function recordBackendLeaderboardClear(input: {
  playerName: string;
  levelId: string;
  levelLabel: string;
  timeSeconds: number;
}) {
  const authState = readStoredAuthState();
  if (!isLiveBackendEnabled()) {
    return recordLeaderboardClear({
      ...input,
      playerId: authState.user?.id,
    });
  }

  const client = await getLiveSupabaseBrowserClient();
  if (!client || !authState.user) {
    return readLeaderboard();
  }

  await client.from('leaderboard_entries').insert({
    user_id: authState.user.id,
    display_name: sanitizePlayerProfile({ displayName: input.playerName }).displayName,
    level_id: input.levelId,
    level_label: input.levelLabel,
    time_seconds: Math.max(0, Number(input.timeSeconds)),
  });

  return refreshLiveLeaderboard();
}
