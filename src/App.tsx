import { Suspense, lazy, startTransition, useEffect, useMemo, useRef, useState } from 'react';
import {
  CAMPAIGN_PROGRESS_UPDATED_EVENT,
  canAccessCampaignLevel,
  type CampaignProgress,
} from './game/shared/progression';
import {
  PLAYER_ABILITY_LOADOUT_UPDATED_EVENT,
  PLAYER_UI_PREFERENCES_UPDATED_EVENT,
  MIN_VISIBLE_ABILITY_SLOTS,
  MAX_VISIBLE_ABILITY_SLOTS,
  DEFAULT_ABILITY_KEYBINDS,
  ABILITY_DEFINITIONS,
  type AbilityId,
  type AbilityKeybind,
  type PlayerAbilityLoadout,
  type PlayerUiPreferences,
} from './game/shared/abilities';
import {
  LEADERBOARD_UPDATED_EVENT,
  type LeaderboardSnapshot,
} from './game/shared/leaderboard';
import {
  PLAYER_PROFILE_UPDATED_EVENT,
  type PlayerProfile,
} from './game/shared/profile';
import { AUTH_UPDATED_EVENT, type AuthState } from './game/shared/account';
import {
  bootstrapSoloBackendSession,
  cacheBackendProgressionSnapshot,
  consumePendingBackendNotice,
  canCurrentProfilePlay,
  createBackendCheckoutSession,
  getBackendAuthorizedHeaders,
  getBackendBillingConfig,
  hydrateBackendState,
  purchaseBackendTalent,
  readBackendAbilityLoadout,
  readBackendAuthState,
  readBackendCampaignProgress,
  readBackendLeaderboard,
  readBackendPlayerProgression,
  readBackendProfile,
  readBackendTalentRanks,
  readBackendUiPreferences,
  resendBackendConfirmationEmail,
  resetBackendTalents,
  saveBackendAbilityLoadout,
  saveBackendUiPreferences,
  shouldPrioritizeImmediateBackendHydration,
  commitBackendDisplayName,
  signInBackendAccount,
  signOutBackendAccount,
  signUpBackendAccount,
  subscribeBackendAuthState,
  updateBackendDisplayName,
} from './game/shared/backend';
import {
  PLAYER_PROGRESSION_UPDATED_EVENT,
  getXpProgressPercent,
  type PlayerProgression,
} from './game/shared/playerProgression';
import {
  PLAYER_TALENTS_UPDATED_EVENT,
  TALENT_DEFINITIONS,
  deriveTalentStats,
  TRUMP_COIN_TALENT_RESET_COST,
  type TalentCategory,
  type TalentId,
  type TalentRanks,
} from './game/shared/talents';
import { getLocalLevelAuthoring, listLocalLevels } from './game/shared/localLevelCatalog';
import type { SessionInfo, SessionMode, SessionTransport } from './game/shared/session';
import { normalizeDonationAmount, type AccessPreference } from './game/shared/billing';
import { BOTTOM_COMBAT_UI_HIDDEN_STORAGE_KEY, canAccessDebugTools } from './game/shared/debug';

const loadGameContainer = () => import('./components/GameContainer');
const loadLevelEditor = () => import('./editor/LevelEditor');
const LazyGameContainer = lazy(loadGameContainer);
const LazyLevelEditor = lazy(loadLevelEditor);

const DEFAULT_VOLUME = 0.55;
const OFFICIAL_LOGO_URL = '/branding/iranrunner-logo.webp';
const MAIN_MENU_VIDEO_DESKTOP_URL = '/video/main-menu-background-desktop.mp4';
const MAIN_MENU_VIDEO_MOBILE_URL = '/video/main-menu-background-mobile.mp4';
const MAIN_MENU_VIDEO_POSTER_URL = '/video/main-menu-background-poster.jpg';
const DEPLOYMENT_SCAN_VIDEO_URL = '/motion/deployment-console-scan.webm';
const PROFILE_IMAGE_URL = '/profile-card-avatar.webp';
const MAIN_MENU_THEME_URL = '/audio/main-menu-theme-stream.mp3';
const ONLINE_ROOM_CODE_PATTERN = /^[A-Z0-9]{5}$/;
const PUBLIC_ONLINE_ENABLED = false;

type SessionResponse = Omit<SessionInfo, 'transport'> & {
  playerCount: number;
  capacity: number;
};

type MenuMediaMode = 'poster' | 'video-mobile' | 'video-desktop';
type BrowserConnection = {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
};

function getBrowserConnection() {
  if (typeof navigator === 'undefined') {
    return null;
  }

  const nav = navigator as Navigator & {
    connection?: BrowserConnection;
    mozConnection?: BrowserConnection;
    webkitConnection?: BrowserConnection;
    deviceMemory?: number;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection ?? null;
}

function prefersReducedMotion() {
  if (typeof window === 'undefined') {
    return false;
  }

  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isLowPowerDevice() {
  if (typeof navigator === 'undefined') {
    return false;
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  const lowCpu = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4;
  return lowMemory || lowCpu;
}

function readMenuMediaMode(isMobileUi: boolean): MenuMediaMode {
  const connection = getBrowserConnection();
  const saveData = connection?.saveData === true;
  const effectiveType = String(connection?.effectiveType ?? '').toLowerCase();
  const slowConnection = effectiveType === 'slow-2g' || effectiveType === '2g' || effectiveType === '3g';

  if (prefersReducedMotion() || saveData || (isMobileUi && (slowConnection || isLowPowerDevice()))) {
    return 'poster';
  }

  return isMobileUi ? 'video-mobile' : 'video-desktop';
}

function shouldUseReducedPerformanceMode(isMobileUi: boolean) {
  const connection = getBrowserConnection();
  const saveData = connection?.saveData === true;
  const effectiveType = String(connection?.effectiveType ?? '').toLowerCase();
  const constrainedConnection = effectiveType === 'slow-2g' || effectiveType === '2g' || effectiveType === '3g';
  return prefersReducedMotion() || saveData || (isMobileUi && (constrainedConnection || isLowPowerDevice()));
}

function shouldUseMobileUi() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  const coarsePointer = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const narrowViewport = window.matchMedia('(max-width: 1024px)').matches;
  const mobileUserAgent = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent);
  return narrowViewport && (coarsePointer || mobileUserAgent);
}

export default function App() {
  const isEditorRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/editor');
  const [activeSession, setActiveSession] = useState<SessionInfo | null>(null);
  const [launchError, setLaunchError] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [activePanel, setActivePanel] = useState<'deploy' | 'join' | 'arsenal' | 'store' | 'intel'>('deploy');
  const [expandedMenuPanel, setExpandedMenuPanel] = useState<'feed' | 'leaderboard' | 'arsenal' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(() => typeof document !== 'undefined' && !!document.fullscreenElement);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [isMobileUi, setIsMobileUi] = useState(() => shouldUseMobileUi());
  const [menuMediaMode, setMenuMediaMode] = useState<MenuMediaMode>(() => readMenuMediaMode(shouldUseMobileUi()));
  const [isReducedPerformanceMode, setIsReducedPerformanceMode] = useState(() => shouldUseReducedPerformanceMode(shouldUseMobileUi()));
  const [isLaunching, setIsLaunching] = useState(false);
  const [campaignProgress, setCampaignProgress] = useState<CampaignProgress>(() => readBackendCampaignProgress());
  const [playerProfile, setPlayerProfile] = useState<PlayerProfile>(() => readBackendProfile());
  const [leaderboard, setLeaderboard] = useState<LeaderboardSnapshot>(() => readBackendLeaderboard());
  const [playerProgression, setPlayerProgression] = useState<PlayerProgression>(() => readBackendPlayerProgression());
  const [talentRanks, setTalentRanks] = useState<TalentRanks>(() => readBackendTalentRanks());
  const [abilityLoadout, setAbilityLoadout] = useState<PlayerAbilityLoadout>(() => readBackendAbilityLoadout());
  const [uiPreferences, setUiPreferences] = useState<PlayerUiPreferences>(() => readBackendUiPreferences());
  const [authState, setAuthState] = useState<AuthState>(() => readBackendAuthState());
  const [authMode, setAuthMode] = useState<'signup' | 'signin'>('signup');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authDisplayName, setAuthDisplayName] = useState('IranRunner');
  const [authAccessPreference, setAuthAccessPreference] = useState<AccessPreference>('assistance');
  const [authDonationAmount, setAuthDonationAmount] = useState(5);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [talentError, setTalentError] = useState('');
  const [volume, setVolume] = useState(() => {
    if (typeof window === 'undefined') return DEFAULT_VOLUME;
    const savedVolume = Number(window.localStorage.getItem('iranrunner-volume'));
    return Number.isFinite(savedVolume) ? Math.max(0, Math.min(1, savedVolume)) : DEFAULT_VOLUME;
  });
  const [isMuted, setIsMuted] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('iranrunner-muted') === 'true';
  });
  const [isBottomCombatUiHidden, setIsBottomCombatUiHidden] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(BOTTOM_COMBAT_UI_HIDDEN_STORAGE_KEY) === 'true';
  });
  const menuMusicRef = useRef<HTMLAudioElement | null>(null);
  const joinInputRef = useRef<HTMLInputElement | null>(null);
  const billingConfig = useMemo(() => getBackendBillingConfig(), []);
  const canUseLaunchOnline = PUBLIC_ONLINE_ENABLED || canAccessDebugTools(authState.user?.email ?? null);
  const menuVideoSource = menuMediaMode === 'video-mobile'
    ? MAIN_MENU_VIDEO_MOBILE_URL
    : MAIN_MENU_VIDEO_DESKTOP_URL;
  const shouldShowMenuVideo = menuMediaMode !== 'poster';
  const shouldShowMenuConsoleMotion = menuMediaMode !== 'poster';

  useEffect(() => {
    const audio = new Audio(MAIN_MENU_THEME_URL);
    audio.loop = true;
    audio.preload = 'metadata';
    menuMusicRef.current = audio;

    return () => {
      audio.pause();
      audio.src = '';
      menuMusicRef.current = null;
    };
  }, []);

  useEffect(() => {
    const audio = menuMusicRef.current;
    if (!audio) return;

    audio.volume = volume;
    audio.muted = isMuted;
    window.localStorage.setItem('iranrunner-volume', String(volume));
    window.localStorage.setItem('iranrunner-muted', String(isMuted));
  }, [volume, isMuted]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    window.localStorage.setItem(BOTTOM_COMBAT_UI_HIDDEN_STORAGE_KEY, String(isBottomCombatUiHidden));
  }, [isBottomCombatUiHidden]);

  useEffect(() => {
    const audio = menuMusicRef.current;
    if (!audio) return;

    if (activeSession) {
      audio.pause();
      return;
    }

    const tryPlay = () => {
      audio.play().catch(() => {});
    };

    tryPlay();
    window.addEventListener('pointerdown', tryPlay);
    window.addEventListener('keydown', tryPlay);

    return () => {
      window.removeEventListener('pointerdown', tryPlay);
      window.removeEventListener('keydown', tryPlay);
    };
  }, [activeSession]);

  useEffect(() => {
    const roomCode = new URLSearchParams(window.location.search).get('autojoin');
    if (!roomCode || activeSession) {
      return;
    }

    let cancelled = false;
    setLaunchError('');
    setIsLaunching(true);
    void loadGameContainer();

    void getBackendAuthorizedHeaders()
      .then((authHeaders) =>
        fetch(`/api/session/${encodeURIComponent(roomCode)}`, {
          headers: authHeaders,
        }).then(async (response) => {
          if (!response.ok) {
            throw new Error('That editor playtest room was not found.');
          }
          return {
            authToken: authHeaders.Authorization?.replace('Bearer ', ''),
            session: await response.json() as SessionResponse,
          };
        }))
      .then(({ authToken, session }) => {
        if (cancelled) {
          return;
        }

        startTransition(() => {
          setActiveSession({
            roomCode: session.roomCode,
            mode: session.mode,
            transport: 'socket',
            isHost: false,
            levelId: session.levelId,
            levelLabel: session.levelLabel,
            theme: session.theme,
            operationTitle: session.operationTitle,
            levelAuthoring: session.levelAuthoring,
            authToken,
            joinTicket: session.joinTicket,
          });
        });
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete('autojoin');
        window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}`);
      })
      .catch((error) => {
        if (!cancelled) {
          setLaunchError(error instanceof Error ? error.message : 'Unable to join that editor playtest.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLaunching(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeSession]);

  useEffect(() => {
    const pendingNotice = consumePendingBackendNotice();
    if (pendingNotice) {
      setAuthError('');
      setAuthNotice(pendingNotice);
      setAuthMode('signin');
      setActivePanel('intel');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let timeoutId: number | null = null;
    let idleId: number | null = null;
    const idleWindow = typeof window === 'undefined'
      ? null
      : window as Window & {
          requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
          cancelIdleCallback?: (handle: number) => void;
        };

    const hydrate = () => {
      void subscribeBackendAuthState().then((nextUnsubscribe) => {
        if (cancelled) {
          nextUnsubscribe();
          return;
        }
        unsubscribe = nextUnsubscribe;
      });

      void hydrateBackendState().then((snapshot) => {
        if (cancelled) {
          return;
        }

        setAuthState(snapshot.authState);
        setPlayerProfile(snapshot.profile);
        setCampaignProgress(snapshot.progress);
        setLeaderboard(snapshot.leaderboard);
        setPlayerProgression(snapshot.playerProgression);
        setTalentRanks(snapshot.talentRanks);
        setAbilityLoadout(snapshot.abilityLoadout);
        setUiPreferences(snapshot.uiPreferences);
      });
    };

    if (shouldPrioritizeImmediateBackendHydration()) {
      hydrate();
    } else if (idleWindow?.requestIdleCallback) {
      idleId = idleWindow.requestIdleCallback(() => {
        hydrate();
      }, { timeout: 1200 });
    } else if (typeof window !== 'undefined') {
      timeoutId = window.setTimeout(() => {
        hydrate();
      }, 180);
    } else {
      hydrate();
    }

    return () => {
      cancelled = true;
      if (timeoutId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
      if (idleId !== null) {
        idleWindow?.cancelIdleCallback?.(idleId);
      }
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    const syncProgress = () => {
      setCampaignProgress(readBackendCampaignProgress());
    };

    window.addEventListener('storage', syncProgress);
    window.addEventListener(CAMPAIGN_PROGRESS_UPDATED_EVENT, syncProgress);
    return () => {
      window.removeEventListener('storage', syncProgress);
      window.removeEventListener(CAMPAIGN_PROGRESS_UPDATED_EVENT, syncProgress);
    };
  }, []);

  useEffect(() => {
    const syncProfile = () => {
      setPlayerProfile(readBackendProfile());
    };

    const syncLeaderboard = () => {
      setLeaderboard(readBackendLeaderboard());
    };

    const syncPlayerProgression = () => {
      setPlayerProgression(readBackendPlayerProgression());
    };

    const syncTalentRanks = () => {
      setTalentRanks(readBackendTalentRanks());
    };

    const syncAbilityLoadout = () => {
      setAbilityLoadout(readBackendAbilityLoadout());
    };

    const syncUiPreferences = () => {
      setUiPreferences(readBackendUiPreferences());
    };

    const syncAuth = () => {
      setAuthState(readBackendAuthState());
      setPlayerProfile(readBackendProfile());
      setPlayerProgression(readBackendPlayerProgression());
      setTalentRanks(readBackendTalentRanks());
      setAbilityLoadout(readBackendAbilityLoadout());
      setUiPreferences(readBackendUiPreferences());
      setCampaignProgress(readBackendCampaignProgress());
    };

    window.addEventListener('storage', syncProfile);
    window.addEventListener('storage', syncLeaderboard);
    window.addEventListener('storage', syncAuth);
    window.addEventListener('storage', syncPlayerProgression);
    window.addEventListener('storage', syncTalentRanks);
    window.addEventListener('storage', syncAbilityLoadout);
    window.addEventListener('storage', syncUiPreferences);
    window.addEventListener(PLAYER_PROFILE_UPDATED_EVENT, syncProfile);
    window.addEventListener(LEADERBOARD_UPDATED_EVENT, syncLeaderboard);
    window.addEventListener(AUTH_UPDATED_EVENT, syncAuth);
    window.addEventListener(PLAYER_PROGRESSION_UPDATED_EVENT, syncPlayerProgression);
    window.addEventListener(PLAYER_TALENTS_UPDATED_EVENT, syncTalentRanks);
    window.addEventListener(PLAYER_ABILITY_LOADOUT_UPDATED_EVENT, syncAbilityLoadout);
    window.addEventListener(PLAYER_UI_PREFERENCES_UPDATED_EVENT, syncUiPreferences);

    return () => {
      window.removeEventListener('storage', syncProfile);
      window.removeEventListener('storage', syncLeaderboard);
      window.removeEventListener('storage', syncAuth);
      window.removeEventListener('storage', syncPlayerProgression);
      window.removeEventListener('storage', syncTalentRanks);
      window.removeEventListener('storage', syncAbilityLoadout);
      window.removeEventListener('storage', syncUiPreferences);
      window.removeEventListener(PLAYER_PROFILE_UPDATED_EVENT, syncProfile);
      window.removeEventListener(LEADERBOARD_UPDATED_EVENT, syncLeaderboard);
      window.removeEventListener(AUTH_UPDATED_EVENT, syncAuth);
      window.removeEventListener(PLAYER_PROGRESSION_UPDATED_EVENT, syncPlayerProgression);
      window.removeEventListener(PLAYER_TALENTS_UPDATED_EVENT, syncTalentRanks);
      window.removeEventListener(PLAYER_ABILITY_LOADOUT_UPDATED_EVENT, syncAbilityLoadout);
      window.removeEventListener(PLAYER_UI_PREFERENCES_UPDATED_EVENT, syncUiPreferences);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const updateMobileUi = () => {
      setIsMobileUi(shouldUseMobileUi());
    };
    const updatePerformancePreferences = () => {
      const nextIsMobileUi = shouldUseMobileUi();
      setMenuMediaMode(readMenuMediaMode(nextIsMobileUi));
      setIsReducedPerformanceMode(shouldUseReducedPerformanceMode(nextIsMobileUi));
    };
    const widthQuery = window.matchMedia('(max-width: 1024px)');
    const pointerQuery = window.matchMedia('(hover: none) and (pointer: coarse)');
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const connection = getBrowserConnection();
    const bindQuery = (query: MediaQueryList) => {
      if ('addEventListener' in query) {
        query.addEventListener('change', updateMobileUi);
        return () => query.removeEventListener('change', updateMobileUi);
      }

      query.addListener(updateMobileUi);
      return () => query.removeListener(updateMobileUi);
    };
    updateMobileUi();
    updatePerformancePreferences();
    const unbindWidthQuery = bindQuery(widthQuery);
    const unbindPointerQuery = bindQuery(pointerQuery);
    window.addEventListener('resize', updateMobileUi);
    if ('addEventListener' in reducedMotionQuery) {
      reducedMotionQuery.addEventListener('change', updatePerformancePreferences);
    } else {
      reducedMotionQuery.addListener(updatePerformancePreferences);
    }
    connection?.addEventListener?.('change', updatePerformancePreferences);
    window.addEventListener('resize', updatePerformancePreferences);

    return () => {
      unbindWidthQuery();
      unbindPointerQuery();
      window.removeEventListener('resize', updateMobileUi);
      if ('removeEventListener' in reducedMotionQuery) {
        reducedMotionQuery.removeEventListener('change', updatePerformancePreferences);
      } else {
        reducedMotionQuery.removeListener(updatePerformancePreferences);
      }
      connection?.removeEventListener?.('change', updatePerformancePreferences);
      window.removeEventListener('resize', updatePerformancePreferences);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }

    const unlockMobileMenuScroll = isMobileUi && !activeSession && !isEditorRoute;
    document.documentElement.classList.toggle('mobile-scroll-unlocked', unlockMobileMenuScroll);
    document.body.classList.toggle('mobile-scroll-unlocked', unlockMobileMenuScroll);

    return () => {
      document.documentElement.classList.remove('mobile-scroll-unlocked');
      document.body.classList.remove('mobile-scroll-unlocked');
    };
  }, [isEditorRoute, isMobileUi, activeSession]);

  useEffect(() => {
    const syncFullscreen = () => {
      const active = !!document.fullscreenElement;
      setIsFullscreen(active);
      if (active) {
        setIsPseudoFullscreen(false);
      }
    };

    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
    };
  }, []);

  useEffect(() => {
    if (!isPseudoFullscreen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) {
        setIsPseudoFullscreen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isPseudoFullscreen]);

  const createSession = async (
    mode: SessionMode,
    isHost: boolean,
    levelId: string = '1',
    transport: SessionTransport = 'socket',
  ) => {
    setLaunchError('');
    setIsLaunching(true);
    void loadGameContainer();

    try {
      const hydrated = await hydrateBackendState();
      setAuthState(hydrated.authState);
      setPlayerProfile(hydrated.profile);
      setCampaignProgress(hydrated.progress);
      setLeaderboard(hydrated.leaderboard);
      setPlayerProgression(hydrated.playerProgression);
      setTalentRanks(hydrated.talentRanks);
      setAbilityLoadout(hydrated.abilityLoadout);
      setUiPreferences(hydrated.uiPreferences);

      if (!hydrated.authState.user) {
        setActivePanel('intel');
        throw new Error('Your sign-in session is not ready yet. Sign in again before deploying.');
      }

      if (!canCurrentProfilePlay(hydrated.profile)) {
        setActivePanel('intel');
        throw new Error('This account does not have gameplay access yet. Use free access, paid unlock, or support for help.');
      }

      if (!hydrated.authToken) {
        setActivePanel('intel');
        throw new Error('Your sign-in session is still syncing. Refresh and sign in again before hosting.');
      }
      const authHeaders = { Authorization: `Bearer ${hydrated.authToken}` };
      const authToken = hydrated.authToken;
      const response = await fetch('/api/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ mode, levelId, campaignProgress: hydrated.progress }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(payload?.message || 'Unable to start that session right now.');
      }

      const session = await response.json() as SessionResponse;
      startTransition(() => {
        setActiveSession({
          roomCode: session.roomCode,
          mode: session.mode,
          transport,
          isHost,
          displayName: hydrated.profile.displayName,
          levelId: session.levelId,
          levelLabel: session.levelLabel,
          theme: session.theme,
          operationTitle: session.operationTitle,
          levelAuthoring: session.levelAuthoring,
          authToken,
          joinTicket: session.joinTicket,
        });
      });
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : 'Unable to start that session right now.');
    } finally {
      setIsLaunching(false);
    }
  };

  const joinOnlineSession = async () => {
    const normalizedCode = joinCode.trim().toUpperCase();
    if (!normalizedCode) {
      setLaunchError('Enter a room code to join your host.');
      setActivePanel('join');
      return;
    }

    if (!ONLINE_ROOM_CODE_PATTERN.test(normalizedCode)) {
      setLaunchError('Squad room codes use 5 letters or numbers.');
      setActivePanel('join');
      return;
    }

    setLaunchError('');
    setIsLaunching(true);
    void loadGameContainer();

    try {
      const hydrated = await hydrateBackendState();
      setAuthState(hydrated.authState);
      setPlayerProfile(hydrated.profile);
      setCampaignProgress(hydrated.progress);
      setLeaderboard(hydrated.leaderboard);
      setPlayerProgression(hydrated.playerProgression);
      setTalentRanks(hydrated.talentRanks);
      setAbilityLoadout(hydrated.abilityLoadout);
      setUiPreferences(hydrated.uiPreferences);

      if (!hydrated.authState.user) {
        setActivePanel('intel');
        throw new Error('Your sign-in session is not ready yet. Sign in again before joining a squad.');
      }

      if (!hydrated.authToken) {
        setActivePanel('intel');
        throw new Error('Your sign-in session is still syncing. Refresh and sign in again before joining.');
      }
      const authHeaders = { Authorization: `Bearer ${hydrated.authToken}` };
      const authToken = hydrated.authToken;
      const response = await fetch(`/api/session/${encodeURIComponent(normalizedCode)}`, {
        headers: authHeaders,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(payload?.message || 'That room code was not found.');
      }

      const session = await response.json() as SessionResponse;
      if (session.playerCount >= session.capacity) {
        throw new Error('That room is already full.');
      }

      startTransition(() => {
        setActiveSession({
          roomCode: session.roomCode,
          mode: 'online',
          transport: 'socket',
          isHost: false,
          displayName: hydrated.profile.displayName,
          levelId: session.levelId,
          levelLabel: session.levelLabel,
          theme: session.theme,
          operationTitle: session.operationTitle,
          levelAuthoring: session.levelAuthoring,
          authToken,
          joinTicket: session.joinTicket,
        });
      });
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : 'Unable to join that room.');
    } finally {
      setIsLaunching(false);
    }
  };

  const isLevel2Unlocked = canAccessCampaignLevel(campaignProgress, '2');
  const isLevel3Unlocked = canAccessCampaignLevel(campaignProgress, '3');
  const continueCampaignLevelId = isLevel3Unlocked ? '3' : '2';
  const canContinueCampaign = isLevel2Unlocked;
  const continueCampaignTitle = isLevel3Unlocked
    ? 'Continue Level 3'
    : isLevel2Unlocked
      ? 'Continue Level 2'
      : 'Level 2 Locked';
  const campaignChipLabel = isLevel3Unlocked
    ? 'Canada Unlocked'
    : isLevel2Unlocked
      ? 'Greenland Unlocked'
      : 'Greenland Locked';
  const nextCampaignTarget = !isLevel2Unlocked
    ? 'Beat Level 1 boss to unlock Greenland'
    : !isLevel3Unlocked
      ? 'Beat Level 2 boss to unlock Canada'
      : 'Canada operation available';
  const xpProgressPercent = getXpProgressPercent(playerProgression);
  const derivedTalentStats = useMemo(() => deriveTalentStats(talentRanks), [talentRanks]);
  const purchasedTalentCount = useMemo(
    () => Object.values(talentRanks).reduce((total, rank) => total + Math.max(0, rank ?? 0), 0),
    [talentRanks],
  );
  const canResetTalents =
    purchasedTalentCount > 0 &&
    playerProgression.trumpCoins >= TRUMP_COIN_TALENT_RESET_COST;
  const unlockedAbilityOptions = useMemo(
    () => derivedTalentStats.unlockedAbilities.map((abilityId) => ABILITY_DEFINITIONS[abilityId]),
    [derivedTalentStats],
  );
  const talentDefinitionsByTier = useMemo(
    () =>
      [1, 2, 3].map((tier) => ({
        tier,
        definitions: TALENT_DEFINITIONS.filter((definition) => definition.tier === tier),
      })),
    [],
  );
  const talentCategoryLabels: Record<TalentCategory, string> = {
    survival: 'Survival',
    mobility: 'Mobility',
    offense: 'Offense',
    ability: 'Ability',
  };
  const updateDisplayName = (nextDisplayName: string) => {
    const nextProfile = updateBackendDisplayName(nextDisplayName);
    setPlayerProfile(nextProfile);
  };

  const updateUiPreference = async (patch: Partial<PlayerUiPreferences>) => {
    const nextPreferences: PlayerUiPreferences = {
      ...uiPreferences,
      ...patch,
    };
    const savedPreferences = await saveBackendUiPreferences(nextPreferences);
    setUiPreferences(savedPreferences);
  };

  const updateAbilitySlot = async (slotIndex: number, patch: Partial<PlayerAbilityLoadout['equippedAbilities'][number]>) => {
    const nextLoadout: PlayerAbilityLoadout = {
      ...abilityLoadout,
      equippedAbilities: abilityLoadout.equippedAbilities.map((slot) =>
        slot.slotIndex === slotIndex
          ? { ...slot, ...patch }
          : slot,
      ),
    };
    const savedLoadout = await saveBackendAbilityLoadout(nextLoadout);
    setAbilityLoadout(savedLoadout);
  };

  const handleTalentPurchase = async (talentId: TalentId) => {
    setTalentError('');
    const result = await purchaseBackendTalent(talentId);
    if (result.ok === false) {
      setTalentError(result.reason);
      return;
    }
    if (!('abilityLoadout' in result)) {
      return;
    }

    setPlayerProgression(result.progression);
    setTalentRanks(result.talentRanks);
    setAbilityLoadout(result.abilityLoadout);
  };

  const handleTalentReset = async () => {
    setTalentError('');
    const result = await resetBackendTalents();
    if (!result.ok) {
      setTalentError(result.reason);
      return;
    }

    setPlayerProgression(result.progression);
    setTalentRanks(result.talentRanks);
    setAbilityLoadout(result.abilityLoadout);
    setTalentError(`Talents reset. ${TRUMP_COIN_TALENT_RESET_COST} Trump Coin spent.`);
  };

  const submitAuthForm = async () => {
    setAuthError('');
    setAuthNotice('');
    const result = authMode === 'signup'
      ? await signUpBackendAccount({
          email: authEmail,
          password: authPassword,
          displayName: authDisplayName,
          accessPreference: authAccessPreference,
          donationAmountUsd: authAccessPreference === 'supporter' ? normalizeDonationAmount(authDonationAmount) : undefined,
        })
      : await signInBackendAccount({
          email: authEmail,
          password: authPassword,
        });

    if (!result.ok) {
      const message = 'error' in result ? result.error : 'Unable to authenticate right now.';
      setAuthState(readBackendAuthState());
      setPlayerProfile(readBackendProfile());
      if (message.startsWith('Account created. Confirm your email')) {
        setAuthMode('signin');
        setAuthPassword('');
        setAuthNotice(message);
      } else {
        setAuthError(message);
      }
      return;
    }

    const hydrated = await hydrateBackendState();
    setAuthState(hydrated.authState);
    setPlayerProfile(hydrated.profile);
    setCampaignProgress(hydrated.progress);
    setLeaderboard(hydrated.leaderboard);
    setPlayerProgression(hydrated.playerProgression);
    setTalentRanks(hydrated.talentRanks);
    setAbilityLoadout(hydrated.abilityLoadout);
    setUiPreferences(hydrated.uiPreferences);
    setAuthPassword('');
    if (authMode === 'signin' && !hydrated.authToken) {
      setAuthError('Your sign-in session is not ready yet. Refresh and sign in again.');
      return;
    }
    if (authMode === 'signup' && result.ok) {
      setAuthDisplayName(result.user.displayName);
    }
  };

  const launchSoloLocally = async (
    levelId: string = '1',
    options?: { playLevelIntroOnStart?: boolean },
  ) => {
    setLaunchError('');
    setIsLaunching(true);

    try {
      void loadGameContainer();
      const hydrated = await hydrateBackendState();
      setAuthState(hydrated.authState);
      setPlayerProfile(hydrated.profile);
      setCampaignProgress(hydrated.progress);
      setLeaderboard(hydrated.leaderboard);
      setPlayerProgression(hydrated.playerProgression);
      setTalentRanks(hydrated.talentRanks);
      setAbilityLoadout(hydrated.abilityLoadout);
      setUiPreferences(hydrated.uiPreferences);

      if (!hydrated.authState.user) {
        setActivePanel('intel');
        throw new Error('Your sign-in session is not ready yet. Sign in again before deploying.');
      }

      if (!canCurrentProfilePlay(hydrated.profile)) {
        setActivePanel('intel');
        throw new Error('This account does not have gameplay access yet. Use free access, paid unlock, or support for help.');
      }

      if (!hydrated.authToken) {
        setActivePanel('intel');
        throw new Error('Your sign-in session is still syncing. Refresh and sign in again before hosting.');
      }

      const launchLocalSession = (input: {
        displayName: string;
        authUserId: string;
        authEmail: string;
        levelId: string;
        levelLabel: string;
        theme: SessionInfo['theme'];
        operationTitle: string;
        levelAuthoring: SessionInfo['levelAuthoring'];
        soloRunToken?: string;
        soloRunTokenExpiresAtMs?: number;
        allowLeaderboardSubmission: boolean;
      }) => {
        const shouldPlayLevelIntroOnStart = Boolean(options?.playLevelIntroOnStart);
        setActiveSession({
          roomCode: 'LOCAL-SOLO',
          mode: 'single',
          transport: 'local',
          isHost: true,
          displayName: input.displayName,
          authUserId: input.authUserId,
          authEmail: input.authEmail,
          authToken: hydrated.authToken,
          soloRunToken: input.soloRunToken,
          soloRunTokenExpiresAtMs: input.soloRunTokenExpiresAtMs,
          allowLeaderboardSubmission: input.allowLeaderboardSubmission,
          levelId: input.levelId,
          levelLabel: input.levelLabel,
          theme: input.theme,
          operationTitle: input.operationTitle,
          playLevelIntroOnStart: shouldPlayLevelIntroOnStart,
          levelAuthoring: input.levelAuthoring,
        });
      };

      try {
        const bootstrap = await bootstrapSoloBackendSession(levelId);
        await cacheBackendProgressionSnapshot({
          progression: bootstrap.progression,
          talentRanks: bootstrap.talentRanks,
          abilityLoadout: bootstrap.abilityLoadout,
          uiPreferences: bootstrap.uiPreferences,
          campaignProgress: bootstrap.campaignProgress,
        });
        setCampaignProgress(bootstrap.campaignProgress);
        setPlayerProgression(bootstrap.progression);
        setTalentRanks(bootstrap.talentRanks);
        setAbilityLoadout(bootstrap.abilityLoadout);
        setUiPreferences(bootstrap.uiPreferences);
        setPlayerProfile((current) => ({
          ...current,
          displayName: bootstrap.displayName,
          accessTier: bootstrap.accessTier,
          billingStatus: bootstrap.billingStatus,
        }));

        launchLocalSession({
          displayName: bootstrap.displayName,
          authUserId: bootstrap.userId,
          authEmail: bootstrap.email,
          levelId: bootstrap.levelId,
          levelLabel: bootstrap.levelLabel,
          theme: bootstrap.theme,
          operationTitle: bootstrap.operationTitle,
          levelAuthoring: bootstrap.levelAuthoring,
          soloRunToken: bootstrap.runToken,
          soloRunTokenExpiresAtMs: bootstrap.runTokenExpiresAtMs,
          allowLeaderboardSubmission: bootstrap.allowLeaderboardSubmission,
        });
      } catch (bootstrapError) {
        const fallbackLevel = listLocalLevels().find((entry) => entry.id === levelId) ?? listLocalLevels()[0];
        if (!fallbackLevel) {
          throw bootstrapError;
        }
        if (!canAccessCampaignLevel(hydrated.progress, fallbackLevel.id)) {
          throw bootstrapError;
        }

        console.error('Solo bootstrap failed. Launching local-only fallback session.', bootstrapError);
        await cacheBackendProgressionSnapshot({
          progression: hydrated.playerProgression,
          talentRanks: hydrated.talentRanks,
          abilityLoadout: hydrated.abilityLoadout,
          uiPreferences: hydrated.uiPreferences,
          campaignProgress: hydrated.progress,
        });

        launchLocalSession({
          displayName: hydrated.profile.displayName,
          authUserId: hydrated.authState.user.id,
          authEmail: hydrated.authState.user.email,
          levelId: fallbackLevel.id,
          levelLabel: fallbackLevel.label,
          theme: fallbackLevel.theme,
          operationTitle: fallbackLevel.operationTitle,
          levelAuthoring: getLocalLevelAuthoring(fallbackLevel.id),
          allowLeaderboardSubmission: false,
        });
      }
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : 'Unable to start a local solo run right now.');
    } finally {
      setIsLaunching(false);
    }
  };

  const createOnlineSession = async (levelId: string = '1') => {
    if (!canUseLaunchOnline) {
      setLaunchError('Online co-op is experimental and temporarily unavailable during the solo-first launch.');
      setActivePanel('deploy');
      return;
    }

    await createSession('online', true, levelId, 'socket');
  };

  const resendConfirmationEmail = async () => {
    setAuthError('');
    setAuthNotice('');
    const result = await resendBackendConfirmationEmail(authEmail);
    if (!result.ok) {
      setAuthError(result.error);
      return;
    }

    setAuthNotice(result.message);
  };

  const beginCheckout = async (kind: 'one_time_access' | 'donation') => {
    setAuthError('');
    setAuthNotice('');
    try {
      const session = await createBackendCheckoutSession({
        kind,
        donationAmountUsd: kind === 'donation' ? normalizeDonationAmount(authDonationAmount) : undefined,
      });
      window.location.href = session.url;
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Unable to start checkout.');
    }
  };

  const toggleFullscreen = async () => {
    if (isPseudoFullscreen && !document.fullscreenElement) {
      setIsPseudoFullscreen(false);
      return;
    }

    const documentElement = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
      msRequestFullscreen?: () => Promise<void> | void;
    };
    const requestFullscreen =
      documentElement.requestFullscreen?.bind(documentElement)
      ?? documentElement.webkitRequestFullscreen?.bind(documentElement)
      ?? documentElement.msRequestFullscreen?.bind(documentElement);
    const exitFullscreen =
      document.exitFullscreen?.bind(document)
      ?? (document as Document & {
        webkitExitFullscreen?: () => Promise<void> | void;
        msExitFullscreen?: () => Promise<void> | void;
      }).webkitExitFullscreen?.bind(document)
      ?? (document as Document & {
        webkitExitFullscreen?: () => Promise<void> | void;
        msExitFullscreen?: () => Promise<void> | void;
      }).msExitFullscreen?.bind(document);

    try {
      if (document.fullscreenElement) {
        if (exitFullscreen) {
          await exitFullscreen();
        }
        return;
      }

      setIsPseudoFullscreen(true);
      if (requestFullscreen) {
        await requestFullscreen();
      }
    } catch {
      setIsPseudoFullscreen(true);
      return;
    }

    window.setTimeout(() => {
      if (!document.fullscreenElement) {
        setIsPseudoFullscreen(true);
      }
    }, 180);
  };

  const isImmersiveMenu = isFullscreen || isPseudoFullscreen;

  const renderArsenalPanel = (expanded = false) => (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="hud-label">Arsenal Brief</div>
          <div className="menu-console-title">Progression</div>
        </div>
        <button
          type="button"
          className="stitch-mini-button"
          onClick={() => setExpandedMenuPanel(expanded ? null : 'arsenal')}
        >
          {expanded ? 'Close' : 'Fullscreen'}
        </button>
      </div>
      <div className="space-y-4">
        <div className="menu-intel-list">
          <div className="menu-intel-row">
            <span>Level</span>
            <strong>{playerProgression.level}</strong>
          </div>
          <div className="menu-intel-row">
            <span>XP</span>
            <strong>
              {playerProgression.currentXp}/{playerProgression.xpToNextLevel} ({xpProgressPercent.toFixed(0)}%)
            </strong>
          </div>
          <div className="menu-intel-row">
            <span>Total XP</span>
            <strong>{playerProgression.totalXpEarned}</strong>
          </div>
          <div className="menu-intel-row">
            <span>Talent Points</span>
            <strong>{playerProgression.unspentTalentPoints}</strong>
          </div>
        </div>

        <div className="h-3 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[linear-gradient(90deg,_#22d3ee_0%,_#f8fafc_45%,_#2563eb_100%)] transition-all duration-200"
            style={{ width: `${xpProgressPercent}%` }}
          />
        </div>

        <div className={`grid gap-4 ${expanded ? '2xl:grid-cols-[1.6fr_1fr]' : 'xl:grid-cols-[1.5fr_1fr]'}`}>
          <div className="space-y-4">
            {talentDefinitionsByTier.map(({ tier, definitions }) => (
              <div key={tier} className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <div className="hud-label">Tier {tier}</div>
                <div className="mt-3 space-y-3">
                  {definitions.map((definition) => {
                    const currentRank = talentRanks[definition.id] ?? 0;
                    const isLocked = definition.requires?.some((requiredId) => (talentRanks[requiredId] ?? 0) <= 0) ?? false;
                    const canAfford = playerProgression.unspentTalentPoints >= definition.cost;
                    const isMaxed = currentRank >= definition.maxRank;
                    const purchaseDisabled = isLocked || !canAfford || isMaxed;
                    return (
                      <div key={definition.id} className="rounded-xl border border-white/10 bg-[#081325]/70 p-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-3">
                            <img
                              src={definition.iconUrl}
                              alt={`${definition.name} talent icon`}
                              className="h-14 w-14 shrink-0 rounded-xl border border-white/10 bg-black/30 object-cover p-1"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-black uppercase tracking-[0.18em] text-white">
                                {definition.name}
                              </div>
                              <div className="mt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                                {talentCategoryLabels[definition.category]} - Rank {currentRank}/{definition.maxRank}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleTalentPurchase(definition.id)}
                            disabled={purchaseDisabled}
                            className="menu-pixel-button menu-pixel-button--secondary disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {isMaxed ? 'Maxed' : `Spend ${definition.cost}`}
                          </button>
                        </div>
                        <p className="mt-2 text-sm text-white/72">{definition.description}</p>
                        {definition.requires?.length ? (
                          <div className="mt-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/50">
                            Requires {definition.requires.map((requiredId) => TALENT_DEFINITIONS.find((entry) => entry.id === requiredId)?.name ?? requiredId).join(', ')}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {talentError && (
              <div className="menu-locked-note">{talentError}</div>
            )}
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="hud-label">Derived Stats</div>
              <div className="menu-intel-list mt-3">
                <div className="menu-intel-row">
                  <span>Health Bonus</span>
                  <strong>+{derivedTalentStats.maxHealthBonus}</strong>
                </div>
                <div className="menu-intel-row">
                  <span>Move Speed</span>
                  <strong>{Math.round((derivedTalentStats.moveSpeedMultiplier - 1) * 100)}%</strong>
                </div>
                <div className="menu-intel-row">
                  <span>Extra Jumps</span>
                  <strong>{Math.max(0, derivedTalentStats.extraJumps - 1)}</strong>
                </div>
                <div className="menu-intel-row">
                  <span>Fire Rate</span>
                  <strong>{Math.round((derivedTalentStats.talentFireRateMultiplier - 1) * 100)}%</strong>
                </div>
                <div className="menu-intel-row">
                  <span>Projectile Speed</span>
                  <strong>{Math.round((derivedTalentStats.projectileSpeedMultiplier - 1) * 100)}%</strong>
                </div>
                <div className="menu-intel-row">
                  <span>Crit Chance</span>
                  <strong>{Math.round(derivedTalentStats.critChance * 100)}%</strong>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="hud-label">Ability Loadout</div>
              <div className="mt-3 space-y-3">
                {abilityLoadout.equippedAbilities.map((slot) => (
                  <div key={slot.slotIndex} className="rounded-xl border border-white/10 bg-[#081325]/70 p-3">
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                      Slot {slot.slotIndex + 1}
                    </div>
                    <div className="grid gap-2">
                      <select
                        value={slot.abilityId ?? ''}
                        onChange={(event) => void updateAbilitySlot(slot.slotIndex, { abilityId: (event.target.value || null) as AbilityId | null })}
                        className="menu-profile-card__input min-h-10 text-xs"
                      >
                        <option value="">Unequipped</option>
                        {unlockedAbilityOptions.map((ability) => (
                          <option key={ability.id} value={ability.id}>
                            {ability.name}
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
                        <select
                          value={slot.keybind}
                          onChange={(event) => void updateAbilitySlot(slot.slotIndex, { keybind: event.target.value as AbilityKeybind })}
                          className="menu-profile-card__input min-h-10 text-xs"
                        >
                          {DEFAULT_ABILITY_KEYBINDS.map((keybind) => (
                            <option key={keybind} value={keybind}>
                              {keybind.replace('Digit', 'Key ')}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void updateAbilitySlot(slot.slotIndex, { isEnabled: !slot.isEnabled })}
                          className={`menu-pixel-button ${slot.isEnabled ? 'menu-pixel-button--secondary' : 'menu-pixel-button--danger'}`}
                        >
                          {slot.isEnabled ? 'Shown' : 'Hidden'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void updateAbilitySlot(slot.slotIndex, { abilityId: null })}
                          className="menu-pixel-button menu-pixel-button--danger"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="hud-label">HUD Preferences</div>
              <div className="mt-3 grid gap-3">
                <label className="grid gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                  Ability Bar Position
                  <select
                    value={uiPreferences.abilityBarPosition}
                    onChange={(event) => void updateUiPreference({ abilityBarPosition: event.target.value as PlayerUiPreferences['abilityBarPosition'] })}
                    className="menu-profile-card__input min-h-10 text-xs"
                  >
                    <option value="top">Top</option>
                    <option value="bottom">Bottom</option>
                  </select>
                </label>
                <label className="grid gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                  Visible Slots
                  <select
                    value={uiPreferences.visibleSlotCount}
                    onChange={(event) => void updateUiPreference({ visibleSlotCount: Number(event.target.value) })}
                    className="menu-profile-card__input min-h-10 text-xs"
                  >
                    {Array.from(
                      { length: MAX_VISIBLE_ABILITY_SLOTS - MIN_VISIBLE_ABILITY_SLOTS + 1 },
                      (_, index) => MIN_VISIBLE_ABILITY_SLOTS + index,
                    ).map((count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => void updateUiPreference({ compactMode: !uiPreferences.compactMode })}
                  className={`menu-pixel-button ${uiPreferences.compactMode ? 'menu-pixel-button--secondary' : 'menu-pixel-button--danger'}`}
                >
                  {uiPreferences.compactMode ? 'Compact HUD On' : 'Compact HUD Off'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsBottomCombatUiHidden((current) => !current)}
                  className={`menu-pixel-button ${isBottomCombatUiHidden ? 'menu-pixel-button--secondary' : 'menu-pixel-button--danger'}`}
                >
                  {isBottomCombatUiHidden ? 'Bottom Combat UI Hidden' : 'Bottom Combat UI Visible'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );

  const renderStorePanel = () => (
    <>
      <div className="hud-label">Candy Store</div>
      <div className="menu-console-title">Operator Store</div>
      <div className="space-y-4">
        <div className="menu-locked-note">
          Store preview mode is active. Purchases and cosmetic changes require a signed-in player profile.
        </div>
        <div className="menu-intel-list">
          <div className="menu-intel-row">
            <span>Profile</span>
            <strong>{authState.user ? authState.user.displayName : 'Sign in required'}</strong>
          </div>
          <div className="menu-intel-row">
            <span>Access</span>
            <strong>{playerProfile.accessTier.toUpperCase()} / {playerProfile.billingStatus.toUpperCase()}</strong>
          </div>
          <div className="menu-intel-row">
            <span>Support</span>
            <strong>{billingConfig.supportEmail}</strong>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-2xl border border-amber-300/20 bg-black/20 p-4">
            <div className="hud-label">Campaign Access</div>
            <div className="mt-2 text-xl font-black uppercase tracking-[0.18em] text-amber-200">
              Unlock
            </div>
            <p className="mt-2 text-sm text-white/70">
              One-time gameplay access checkout for the current account.
            </p>
            <button
              type="button"
              onClick={() => void beginCheckout('one_time_access')}
              disabled={!authState.user || !billingConfig.checkoutEnabled}
              className="menu-pixel-button mt-4 w-full menu-pixel-button--secondary disabled:cursor-not-allowed disabled:opacity-45"
            >
              Unlock ${billingConfig.oneTimeAccessPriceUsd.toFixed(2)}
            </button>
          </div>
          <div className="rounded-2xl border border-cyan-300/20 bg-black/20 p-4">
            <div className="hud-label">Supporter Drop</div>
            <div className="mt-2 text-xl font-black uppercase tracking-[0.18em] text-cyan-200">
              Donate
            </div>
            <p className="mt-2 text-sm text-white/70">
              Support development and keep campaign services online. Donations start at {`$${billingConfig.donationMinUsd}`}.
            </p>
            <input
              value={authDonationAmount}
              onChange={(event) => setAuthDonationAmount(Number(event.target.value))}
              className="menu-profile-card__input mt-4"
              name="supporterDonationAmount"
              aria-label="Donation amount"
              type="number"
              min={billingConfig.donationMinUsd}
              step="1"
              placeholder={`DONATION ${billingConfig.donationMinUsd}+ USD`}
            />
            <button
              type="button"
              onClick={() => void beginCheckout('donation')}
              disabled={!authState.user || !billingConfig.checkoutEnabled}
              className="menu-pixel-button mt-3 w-full menu-pixel-button--secondary disabled:cursor-not-allowed disabled:opacity-45"
            >
              Donate ${normalizeDonationAmount(authDonationAmount).toFixed(0)}
            </button>
          </div>
          <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
            <div className="hud-label">Profile Sync</div>
            <div className="mt-2 text-xl font-black uppercase tracking-[0.18em] text-white">
              Save State
            </div>
            <p className="mt-2 text-sm text-white/70">
              Talents, XP, and campaign progress save against the signed-in website account.
            </p>
            <button
              type="button"
              onClick={() => setActivePanel('arsenal')}
              className="menu-pixel-button mt-4 w-full menu-pixel-button--secondary"
            >
              Open Arsenal
            </button>
            <a
              href={`mailto:${playerProfile.supportEmail}?subject=IranRunner%20store%20support`}
              className="stitch-mini-button mt-3 inline-flex"
            >
              Contact Support
            </a>
          </div>
        </div>
      </div>
    </>
  );

  const renderConsoleBody = () => {
    if (activePanel === 'join') {
      if (!canUseLaunchOnline) {
        return (
          <>
            <div className="hud-label">Experimental Co-op</div>
            <div className="menu-console-title">Unavailable for Launch</div>
            <div className="menu-locked-note mt-4">
              Online co-op is temporarily hidden while we stabilize the solo-first launch path.
            </div>
            <button
              type="button"
              onClick={() => setActivePanel('deploy')}
              className="menu-pixel-button menu-pixel-button--secondary mt-4"
            >
              Back to Solo Deploy
            </button>
          </>
        );
      }

      return (
        <>
          <div className="hud-label">Experimental Co-op</div>
          <div className="menu-console-title">Join Room</div>
          <div className="feature-card menu-join-card mt-4">
            <div className="hud-label">Experimental Co-op Room</div>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <input
                ref={joinInputRef}
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    void joinOnlineSession();
                  }
                }}
                placeholder="ROOM CODE"
                className="menu-room-input min-h-14 flex-1 px-5 text-sm font-black uppercase tracking-[0.32em] text-white outline-none"
                name="joinRoomCode"
              />
              <button
                onClick={() => void joinOnlineSession()}
                disabled={isLaunching}
                className="menu-pixel-button menu-pixel-button--danger disabled:cursor-not-allowed disabled:opacity-60"
              >
                Join Room
              </button>
            </div>
          </div>
        </>
      );
    }

    if (activePanel === 'arsenal') {
      return renderArsenalPanel();
      return (
        <>
          <div className="hud-label">Arsenal Brief</div>
          <div className="menu-console-title">Progression</div>
          <div className="space-y-4">
            <div className="menu-intel-list">
              <div className="menu-intel-row">
                <span>Level</span>
                <strong>{playerProgression.level}</strong>
              </div>
              <div className="menu-intel-row">
                <span>XP</span>
                <strong>
                  {playerProgression.currentXp}/{playerProgression.xpToNextLevel} ({xpProgressPercent.toFixed(0)}%)
                </strong>
              </div>
              <div className="menu-intel-row">
                <span>Total XP</span>
                <strong>{playerProgression.totalXpEarned}</strong>
              </div>
              <div className="menu-intel-row">
                <span>Talent Points</span>
                <strong>{playerProgression.unspentTalentPoints}</strong>
              </div>
              <div className="menu-intel-row">
                <span>Trump Coin</span>
                <strong>{playerProgression.trumpCoins}</strong>
              </div>
            </div>

            <div className="h-3 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[linear-gradient(90deg,_#22d3ee_0%,_#f8fafc_45%,_#2563eb_100%)] transition-all duration-200"
                style={{ width: `${xpProgressPercent}%` }}
              />
            </div>

            <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
              <div className="space-y-4">
                <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                  <div className="hud-label">Trump Coin</div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xl font-black uppercase tracking-[0.18em] text-white">
                        {playerProgression.trumpCoins} Available
                      </div>
                      <div className="mt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                        Spend {TRUMP_COIN_TALENT_RESET_COST} to reset all chosen talents
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleTalentReset()}
                      disabled={!canResetTalents}
                      className="menu-pixel-button menu-pixel-button--secondary disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Reset Talents
                    </button>
                  </div>
                  <p className="mt-3 text-sm text-white/70">
                    Trump Coin can drop from defeated enemies and enemy objects. A reset refunds spent talent points, clears chosen talents, and wipes the current ability loadout.
                  </p>
                </div>
                {talentDefinitionsByTier.map(({ tier, definitions }) => (
                  <div key={tier} className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <div className="hud-label">Tier {tier}</div>
                    <div className="mt-3 space-y-3">
                      {definitions.map((definition) => {
                        const currentRank = talentRanks[definition.id] ?? 0;
                        const isLocked = definition.requires?.some((requiredId) => (talentRanks[requiredId] ?? 0) <= 0) ?? false;
                        const canAfford = playerProgression.unspentTalentPoints >= definition.cost;
                        const isMaxed = currentRank >= definition.maxRank;
                        const purchaseDisabled = isLocked || !canAfford || isMaxed;
                        return (
                          <div key={definition.id} className="rounded-xl border border-white/10 bg-[#081325]/70 p-3">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <div className="text-sm font-black uppercase tracking-[0.18em] text-white">
                                  {definition.name}
                                </div>
                                <div className="mt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                                  {talentCategoryLabels[definition.category]} - Rank {currentRank}/{definition.maxRank}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleTalentPurchase(definition.id)}
                                disabled={purchaseDisabled}
                                className="menu-pixel-button menu-pixel-button--secondary disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                {isMaxed ? 'Maxed' : `Spend ${definition.cost}`}
                              </button>
                            </div>
                            <p className="mt-2 text-sm text-white/72">{definition.description}</p>
                            {definition.requires?.length ? (
                              <div className="mt-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/50">
                                Requires {definition.requires.map((requiredId) => TALENT_DEFINITIONS.find((entry) => entry.id === requiredId)?.name ?? requiredId).join(', ')}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {talentError && (
                  <div className="menu-locked-note">{talentError}</div>
                )}
              </div>

              <div className="space-y-4">
                <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                  <div className="hud-label">Derived Stats</div>
                  <div className="menu-intel-list mt-3">
                    <div className="menu-intel-row">
                      <span>Health Bonus</span>
                      <strong>+{derivedTalentStats.maxHealthBonus}</strong>
                    </div>
                    <div className="menu-intel-row">
                      <span>Move Speed</span>
                      <strong>{Math.round((derivedTalentStats.moveSpeedMultiplier - 1) * 100)}%</strong>
                    </div>
                    <div className="menu-intel-row">
                      <span>Extra Jumps</span>
                      <strong>{Math.max(0, derivedTalentStats.extraJumps - 1)}</strong>
                    </div>
                    <div className="menu-intel-row">
                      <span>Fire Rate</span>
                      <strong>{Math.round((derivedTalentStats.talentFireRateMultiplier - 1) * 100)}%</strong>
                    </div>
                    <div className="menu-intel-row">
                      <span>Projectile Speed</span>
                      <strong>{Math.round((derivedTalentStats.projectileSpeedMultiplier - 1) * 100)}%</strong>
                    </div>
                    <div className="menu-intel-row">
                      <span>Crit Chance</span>
                      <strong>{Math.round(derivedTalentStats.critChance * 100)}%</strong>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                  <div className="hud-label">Ability Loadout</div>
                  <div className="mt-3 space-y-3">
                    {abilityLoadout.equippedAbilities.map((slot) => (
                      <div key={slot.slotIndex} className="rounded-xl border border-white/10 bg-[#081325]/70 p-3">
                        <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                          Slot {slot.slotIndex + 1}
                        </div>
                        <div className="grid gap-2">
                          <select
                            value={slot.abilityId ?? ''}
                            onChange={(event) => void updateAbilitySlot(slot.slotIndex, { abilityId: (event.target.value || null) as AbilityId | null })}
                            className="menu-profile-card__input min-h-10 text-xs"
                          >
                            <option value="">Unequipped</option>
                            {unlockedAbilityOptions.map((ability) => (
                              <option key={ability.id} value={ability.id}>
                                {ability.name}
                              </option>
                            ))}
                          </select>
                          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
                            <select
                              value={slot.keybind}
                              onChange={(event) => void updateAbilitySlot(slot.slotIndex, { keybind: event.target.value as AbilityKeybind })}
                              className="menu-profile-card__input min-h-10 text-xs"
                            >
                              {DEFAULT_ABILITY_KEYBINDS.map((keybind) => (
                                <option key={keybind} value={keybind}>
                                  {keybind.replace('Digit', 'Key ')}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => void updateAbilitySlot(slot.slotIndex, { isEnabled: !slot.isEnabled })}
                              className={`menu-pixel-button ${slot.isEnabled ? 'menu-pixel-button--secondary' : 'menu-pixel-button--danger'}`}
                            >
                              {slot.isEnabled ? 'Shown' : 'Hidden'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateAbilitySlot(slot.slotIndex, { abilityId: null })}
                              className="menu-pixel-button menu-pixel-button--danger"
                            >
                              Clear
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                  <div className="hud-label">HUD Preferences</div>
                  <div className="mt-3 grid gap-3">
                    <label className="grid gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                      Ability Bar Position
                      <select
                        value={uiPreferences.abilityBarPosition}
                        onChange={(event) => void updateUiPreference({ abilityBarPosition: event.target.value as PlayerUiPreferences['abilityBarPosition'] })}
                        className="menu-profile-card__input min-h-10 text-xs"
                      >
                        <option value="top">Top</option>
                        <option value="bottom">Bottom</option>
                      </select>
                    </label>
                    <label className="grid gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                      Visible Slots
                      <select
                        value={uiPreferences.visibleSlotCount}
                        onChange={(event) => void updateUiPreference({ visibleSlotCount: Number(event.target.value) })}
                        className="menu-profile-card__input min-h-10 text-xs"
                      >
                        {Array.from(
                          { length: MAX_VISIBLE_ABILITY_SLOTS - MIN_VISIBLE_ABILITY_SLOTS + 1 },
                          (_, index) => MIN_VISIBLE_ABILITY_SLOTS + index,
                        ).map((count) => (
                          <option key={count} value={count}>
                            {count}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => void updateUiPreference({ compactMode: !uiPreferences.compactMode })}
                      className={`menu-pixel-button ${uiPreferences.compactMode ? 'menu-pixel-button--secondary' : 'menu-pixel-button--danger'}`}
                    >
                      {uiPreferences.compactMode ? 'Compact HUD On' : 'Compact HUD Off'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsBottomCombatUiHidden((current) => !current)}
                      className={`menu-pixel-button ${isBottomCombatUiHidden ? 'menu-pixel-button--secondary' : 'menu-pixel-button--danger'}`}
                    >
                      {isBottomCombatUiHidden ? 'Bottom Combat UI Hidden' : 'Bottom Combat UI Visible'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      );
    }

    if (activePanel === 'store') {
      return renderStorePanel();
    }

    if (activePanel === 'intel') {
      return (
        <>
          <div className="hud-label">Intel Brief</div>
          <div className="menu-console-title">Campaign</div>
          <div className="menu-intel-list">
            <div className="menu-intel-row">
              <span>Access</span>
              <strong>{authState.user ? `${authState.user.displayName} authenticated` : 'Account required to deploy'}</strong>
            </div>
            <div className="menu-intel-row">
              <span>Access</span>
              <strong>{playerProfile.accessTier.toUpperCase()} / {playerProfile.billingStatus.toUpperCase()}</strong>
            </div>
            <div className="menu-intel-row">
              <span>Unlocked</span>
              <strong>{campaignProgress.unlockedLevelIds.join(', ')}</strong>
            </div>
            <div className="menu-intel-row">
              <span>Completed</span>
              <strong>{campaignProgress.completedLevelIds.length ? campaignProgress.completedLevelIds.join(', ') : 'None'}</strong>
            </div>
            <div className="menu-intel-row">
              <span>Next Target</span>
              <strong>{nextCampaignTarget}</strong>
            </div>
            <div className="menu-intel-row">
              <span>Trump Coin</span>
              <strong>{playerProgression.trumpCoins}</strong>
            </div>
            <div className="menu-intel-row">
              <span>Account</span>
              <strong>{authState.user ? 'Website account connected' : 'Sign in to deploy and save progress'}</strong>
            </div>
          </div>
        </>
      );
    }

    return (
      <>
        <div className="hud-label">Deployment Console</div>
        <div className="menu-console-title">Deployment</div>
        <div className="menu-console-status">
            <span className={`menu-console-chip ${authState.user ? 'menu-console-chip--ok' : 'menu-console-chip--warn'}`}>
              {authState.user ? 'Authenticated' : 'Account Required'}
            </span>
          {authState.user && (
            <span className={`menu-console-chip ${canCurrentProfilePlay(playerProfile) ? 'menu-console-chip--ok' : 'menu-console-chip--warn'}`}>
              {canCurrentProfilePlay(playerProfile) ? 'Access Granted' : 'Access Pending'}
            </span>
          )}
          <span className={`menu-console-chip ${canContinueCampaign ? 'menu-console-chip--ok' : 'menu-console-chip--cold'}`}>
            {campaignChipLabel}
          </span>
          <span className="menu-console-chip menu-console-chip--neutral">
            Campaign Network
          </span>
        </div>
        <div className="menu-action-grid">
          <button
            onClick={() => void launchSoloLocally()}
            disabled={isLaunching || !authState.user}
            className="menu-action-tile menu-action-tile--primary disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="menu-action-tile__eyebrow">Operation</span>
            <span className="menu-action-tile__title">{isLaunching ? 'Opening Session...' : 'Launch Solo'}</span>
          </button>

          <button
            onClick={() => void launchSoloLocally(continueCampaignLevelId, { playLevelIntroOnStart: continueCampaignLevelId === '2' })}
            disabled={isLaunching || !authState.user || !canContinueCampaign}
            className="menu-action-tile menu-action-tile--secondary disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span className="menu-action-tile__eyebrow">Campaign</span>
            <span className="menu-action-tile__title">{continueCampaignTitle}</span>
          </button>
        </div>

        {!authState.user && (
          <div className="menu-locked-note">
            Create an account to deploy solo and save your progress.
          </div>
        )}

        {authState.user && !canCurrentProfilePlay(playerProfile) && (
          <div className="menu-locked-note">
            Access is pending. Use free access, unlock for ${billingConfig.oneTimeAccessPriceUsd.toFixed(2)}, or contact support.
          </div>
        )}

        {!isLevel2Unlocked && (
          <div className="menu-locked-note">
            Beat the Level 1 boss to unlock Greenland.
          </div>
        )}

        {isLevel2Unlocked && !isLevel3Unlocked && (
          <div className="menu-locked-note">
            Beat the Level 2 boss to unlock Canada.
          </div>
        )}

        {canUseLaunchOnline ? (
          <div className="menu-utility-grid">
            <button
              onClick={() => void createOnlineSession()}
              disabled={isLaunching || !authState.user}
              className="menu-pixel-button menu-pixel-button--secondary w-full disabled:cursor-not-allowed disabled:opacity-60"
            >
              Experimental Co-op
            </button>

            <div className="feature-card menu-join-card">
              <div className="hud-label">Experimental Co-op Room</div>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                <input
                  ref={joinInputRef}
                  value={joinCode}
                  onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      void joinOnlineSession();
                    }
                  }}
                  placeholder="ROOM CODE"
                  className="menu-room-input min-h-14 flex-1 px-5 text-sm font-black uppercase tracking-[0.32em] text-white outline-none"
                  name="deployRoomCode"
                />
                <button
                  onClick={() => void joinOnlineSession()}
                  disabled={isLaunching || !authState.user}
                  className="menu-pixel-button menu-pixel-button--danger disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Join Room
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="menu-locked-note">
            Online co-op is experimental and temporarily hidden while we stabilize the solo-first launch.
          </div>
        )}
      </>
    );
  };

  const renderFeedCard = (expanded = false) => (
    <section className={`hud-panel hud-panel--cyan menu-feed-card ${expanded ? 'menu-feed-card--expanded' : ''}`}>
      <div className="menu-feed-card__header">
        <div className="hud-label">Global Feed</div>
        <button
          type="button"
          className="stitch-mini-button"
          onClick={() => setExpandedMenuPanel(expanded ? null : 'feed')}
        >
          {expanded ? 'Close' : 'Fullscreen'}
        </button>
      </div>
      <div className="menu-feed-list">
        {(expanded ? leaderboard.latestRuns : leaderboard.latestRuns.slice(0, 5)).length
          ? (expanded ? leaderboard.latestRuns : leaderboard.latestRuns.slice(0, 5)).map((entry) => (
              <div key={entry.id} className="menu-feed-row">
                <strong>{entry.playerName}</strong>
                <span>{entry.levelLabel}</span>
                <em>{entry.timeSeconds.toFixed(2)}s</em>
              </div>
            ))
          : <div className="menu-feed-empty">No clears recorded yet.</div>}
      </div>
    </section>
  );

  const renderLeaderboardCard = (expanded = false) => (
    <section className={`hud-panel hud-panel--red menu-feed-card ${expanded ? 'menu-feed-card--expanded' : ''}`}>
      <div className="menu-feed-card__header">
        <div className="hud-label">Fastest Clears</div>
        <button
          type="button"
          className="stitch-mini-button"
          onClick={() => setExpandedMenuPanel(expanded ? null : 'leaderboard')}
        >
          {expanded ? 'Close' : 'Fullscreen'}
        </button>
      </div>
      <div className="menu-leaderboard-list">
        {(expanded ? leaderboard.fastestClears : leaderboard.fastestClears.slice(0, 5)).length
          ? (expanded ? leaderboard.fastestClears : leaderboard.fastestClears.slice(0, 5)).map((entry, index) => (
              <div key={entry.id} className="menu-leaderboard-row">
                <span className="menu-leaderboard-rank">{String(index + 1).padStart(2, '0')}</span>
                <div className="menu-leaderboard-meta">
                  <strong>{entry.playerName}</strong>
                  <span>{entry.levelLabel}</span>
                </div>
                <em>{entry.timeSeconds.toFixed(2)}s</em>
              </div>
            ))
          : <div className="menu-feed-empty">Finish a level to seed the board.</div>}
      </div>
    </section>
  );

  const renderRouteLoadingState = (label: string, title: string, description: string) => (
    <div className="flex min-h-screen items-center justify-center bg-[#04070d] px-6 text-white">
      <div className="hero-card hud-panel--cyan max-w-xl px-8 py-9 text-center">
        <div className="hud-label mb-3">{label}</div>
        <div className="ir-display text-4xl text-white sm:text-5xl">{title}</div>
        <p className="mt-4 text-sm font-medium leading-7 text-white/68">{description}</p>
      </div>
    </div>
  );

  if (isEditorRoute) {
    if (!canAccessDebugTools(authState.user?.email ?? null)) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#03060a] px-6 text-white">
          <div className="max-w-xl rounded-[30px] border border-red-300/20 bg-red-500/10 px-8 py-7 text-center">
            <div className="text-[11px] font-black uppercase tracking-[0.36em] text-red-100/70">Editor Locked</div>
            <div className="mt-3 text-3xl font-black uppercase tracking-[0.18em] text-white">Admin Only</div>
            <p className="mt-4 text-sm font-medium leading-7 text-white/65">
              Sign in with an administrator account to access the live level editor.
            </p>
            <button
              type="button"
              onClick={() => { window.location.href = '/'; }}
              className="mt-6 rounded-full border border-white/15 bg-white/10 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-white"
            >
              Back To Menu
            </button>
          </div>
        </div>
      );
    }

    return (
      <Suspense fallback={renderRouteLoadingState('Editor Boot', 'Loading Editor', 'Preparing the live mission authoring workspace.')}>
        <LazyLevelEditor />
      </Suspense>
    );
  }

  if (activeSession) {
    const handleRestartSession = (levelId?: string, options?: { playLevelIntroOnStart?: boolean }) => {
      const nextLevelId = levelId ?? activeSession.levelId ?? '1';
      const sessionToRestart = activeSession;
      setActiveSession(null);

      window.setTimeout(() => {
        if (sessionToRestart.transport === 'local' && sessionToRestart.mode === 'single') {
          void launchSoloLocally(nextLevelId, options);
          return;
        }

        if (sessionToRestart.transport === 'socket' && sessionToRestart.mode === 'online' && sessionToRestart.isHost) {
          void createOnlineSession(nextLevelId);
          return;
        }

        if (sessionToRestart.transport === 'socket' && sessionToRestart.mode === 'single') {
          void createSession('single', true, nextLevelId, 'socket');
          return;
        }

        setLaunchError('Restart is not available for this session type. Return to the menu and deploy again.');
      }, 0);
    };

    return (
      <Suspense fallback={renderRouteLoadingState('Deployment Sync', 'Loading Combat Stack', 'Streaming the mission client and stabilizing local render systems.')}>
        <LazyGameContainer
          onExit={() => setActiveSession(null)}
          onRestart={handleRestartSession}
          onRoomError={(message) => {
            setActiveSession(null);
            setLaunchError(message);
          }}
          session={activeSession}
          debugAccessEmail={authState.user?.email ?? null}
          isMobileUi={isMobileUi}
          performanceMode={activeSession.mode === 'single' ? (isReducedPerformanceMode ? 'reduced' : 'normal') : 'reduced'}
          hideBottomCombatUi={isBottomCombatUiHidden}
          onToggleBottomCombatUi={() => setIsBottomCombatUiHidden((current) => !current)}
          volume={volume}
          isMuted={isMuted}
          onVolumeChange={setVolume}
          onToggleMute={() => setIsMuted((current) => !current)}
        />
      </Suspense>
    );
  }

  return (
    <div className={`menu-shell ${isImmersiveMenu ? 'menu-shell--immersive' : ''} ${isMobileUi ? 'menu-shell--mobile' : ''}`}>
      {shouldShowMenuVideo ? (
        <video
          className="menu-video"
          src={menuVideoSource}
          poster={MAIN_MENU_VIDEO_POSTER_URL}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
        />
      ) : (
        <img
          className="menu-video"
          src={MAIN_MENU_VIDEO_POSTER_URL}
          alt=""
          loading="eager"
          decoding="async"
        />
      )}
      <div className="menu-overlay" />
      <div className="menu-stars" />

      <div className="menu-floating-header">
        <div className="menu-tech-strip menu-tech-strip--floating">
          <span>System Status: Combat Ready</span>
        </div>
        <nav className="menu-top-nav">
          <button
            type="button"
            className={`menu-top-nav__button ${activePanel === 'deploy' ? 'menu-top-nav__button--active' : ''}`}
            onClick={() => setActivePanel('deploy')}
          >
            Deploy
          </button>
          {canUseLaunchOnline && (
            <button
              type="button"
              className={`menu-top-nav__button ${activePanel === 'join' ? 'menu-top-nav__button--active' : ''}`}
              onClick={() => setActivePanel('join')}
            >
              Co-op
            </button>
          )}
          <button
            type="button"
            className={`menu-top-nav__button ${activePanel === 'arsenal' ? 'menu-top-nav__button--active' : ''}`}
            onClick={() => setActivePanel('arsenal')}
          >
            Arsenal
          </button>
          <button
            type="button"
            className={`menu-top-nav__button ${activePanel === 'store' ? 'menu-top-nav__button--active' : ''}`}
            onClick={() => setActivePanel('store')}
          >
            Store
          </button>
          <button
            type="button"
            className={`menu-top-nav__button ${activePanel === 'intel' ? 'menu-top-nav__button--active' : ''}`}
            onClick={() => setActivePanel('intel')}
          >
            Intel
          </button>
        </nav>

        <div className="menu-profile-stack">
          <div className="menu-profile-toolbar">
            <div className="menu-top-audio">
              <button
                type="button"
                onClick={() => setIsMuted((current) => !current)}
                className="stitch-mini-button"
              >
                {isMuted ? 'Unmute' : 'Mute'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={volume}
                onChange={(event) => setVolume(Number(event.target.value))}
                className="audio-slider menu-top-audio__slider"
                name="menuVolume"
                aria-label="Menu volume"
              />
            </div>
            <button
              type="button"
              className="stitch-mini-button"
              onClick={() => void toggleFullscreen()}
            >
              {isImmersiveMenu ? 'Windowed' : 'Fullscreen'}
            </button>
            <button
              type="button"
              className="stitch-mini-button"
              onClick={() => setActivePanel('intel')}
            >
              <span>Settings</span>
              <span className="menu-soon-badge">Soon</span>
            </button>
          </div>

          <div className={`hud-panel hud-panel--cyan menu-profile-card ${authState.user ? '' : 'menu-profile-card--auth-gate'}`}>
            <img
              src={PROFILE_IMAGE_URL}
              alt="Player profile"
              className="menu-profile-card__avatar"
              loading="lazy"
              decoding="async"
            />
            <div className="menu-profile-card__body">
              <div className="hud-label">
                {authState.user ? 'Commander Profile' : 'Account Access'}
              </div>
              {authState.user ? (
                <>
                  <input
                    value={playerProfile.displayName}
                    onChange={(event) => updateDisplayName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.currentTarget.blur();
                      }
                    }}
                    onBlur={() => {
                      void commitBackendDisplayName(playerProfile.displayName).then((profile) => {
                        setPlayerProfile(profile);
                      });
                    }}
                    className="menu-profile-card__input"
                    name="profileDisplayName"
                    aria-label="Display name"
                    autoComplete="nickname"
                  />
                  <div className="menu-profile-card__subline">
                    <span>Website Account</span>
                    <span>Display name saves automatically</span>
                  </div>
                  {!canCurrentProfilePlay(playerProfile) && (
                    <div className="menu-auth-billing">
                      <div className="menu-profile-card__subline">
                        <span>Access tier: {playerProfile.accessTier}</span>
                        <span>Status: {playerProfile.billingStatus}</span>
                      </div>
                      {billingConfig.checkoutEnabled ? (
                        <>
                          <div className="menu-auth-toggle">
                            <button
                              type="button"
                              className="menu-auth-toggle__button menu-auth-toggle__button--active"
                              onClick={() => void beginCheckout('one_time_access')}
                            >
                              Unlock ${billingConfig.oneTimeAccessPriceUsd.toFixed(2)}
                            </button>
                            <button
                              type="button"
                              className="menu-auth-toggle__button menu-auth-toggle__button--active"
                              onClick={() => void beginCheckout('donation')}
                            >
                              Donate
                            </button>
                          </div>
                          <input
                            value={authDonationAmount}
                            onChange={(event) => setAuthDonationAmount(Number(event.target.value))}
                            className="menu-profile-card__input"
                            name="accessDonationAmount"
                            aria-label="Donation amount"
                            type="number"
                            min={billingConfig.donationMinUsd}
                            step="1"
                            placeholder={`DONATION ${billingConfig.donationMinUsd}+ USD`}
                          />
                        </>
                      ) : (
                        <div className="menu-profile-card__error">
                          Billing checkout is not configured in this environment.
                        </div>
                      )}
                      <a
                        href={`mailto:${playerProfile.supportEmail}?subject=IranRunner%20support`}
                        className="stitch-mini-button menu-profile-card__button"
                      >
                        Contact Support
                      </a>
                    </div>
                  )}
                  <button
                    type="button"
                    className="stitch-mini-button menu-profile-card__button"
                    onClick={async () => {
                      await signOutBackendAccount();
                      setAuthState(readBackendAuthState());
                      setPlayerProfile(readBackendProfile());
                    }}
                  >
                    Sign Out
                  </button>
                </>
              ) : (
                <>
                  <div className="menu-auth-toggle">
                      <button
                        type="button"
                        className={`menu-auth-toggle__button ${authMode === 'signup' ? 'menu-auth-toggle__button--active' : ''}`}
                        onClick={() => {
                          setAuthMode('signup');
                          setAuthError('');
                          setAuthNotice('');
                        }}
                      >
                        Create Account
                      </button>
                      <button
                        type="button"
                        className={`menu-auth-toggle__button ${authMode === 'signin' ? 'menu-auth-toggle__button--active' : ''}`}
                        onClick={() => {
                          setAuthMode('signin');
                          setAuthError('');
                          setAuthNotice('');
                        }}
                      >
                        Sign In
                      </button>
                  </div>
                  <input
                    value={authEmail}
                    onChange={(event) => setAuthEmail(event.target.value)}
                    className="menu-profile-card__input"
                    name="email"
                    aria-label="Email"
                    placeholder="EMAIL"
                    type="email"
                    autoComplete="email"
                  />
                  <input
                    value={authPassword}
                    onChange={(event) => setAuthPassword(event.target.value)}
                    className="menu-profile-card__input"
                    name="password"
                    aria-label="Password"
                    placeholder="PASSWORD"
                    type="password"
                    autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                  />
                  {authMode === 'signup' && (
                    <>
                      <input
                        value={authDisplayName}
                        onChange={(event) => setAuthDisplayName(event.target.value)}
                        className="menu-profile-card__input"
                        name="displayName"
                        aria-label="Display name"
                        placeholder="DISPLAY NAME"
                        autoComplete="nickname"
                      />
                      <div className="menu-auth-billing">
                        <label className="menu-auth-choice">
                          <input
                            type="radio"
                            name="accessPreference"
                            checked={authAccessPreference === 'assistance'}
                            onChange={() => setAuthAccessPreference('assistance')}
                          />
                          <span>I need financial assistance. Let me play for free.</span>
                        </label>
                        <label className="menu-auth-choice">
                          <input
                            type="radio"
                            name="accessPreference"
                            checked={authAccessPreference === 'paid'}
                            onChange={() => setAuthAccessPreference('paid')}
                          />
                          <span>I will unlock access for ${billingConfig.oneTimeAccessPriceUsd.toFixed(2)} after sign-in.</span>
                        </label>
                        <label className="menu-auth-choice">
                          <input
                            type="radio"
                            name="accessPreference"
                            checked={authAccessPreference === 'supporter'}
                            onChange={() => setAuthAccessPreference('supporter')}
                          />
                          <span>I want to support the project with a donation.</span>
                        </label>
                        {authAccessPreference === 'supporter' && (
                          <input
                            value={authDonationAmount}
                            onChange={(event) => setAuthDonationAmount(Number(event.target.value))}
                            className="menu-profile-card__input"
                            name="signupDonationAmount"
                            aria-label="Donation amount"
                            type="number"
                            min={billingConfig.donationMinUsd}
                            step="1"
                            placeholder={`DONATION ${billingConfig.donationMinUsd}+ USD`}
                          />
                        )}
                        <div className="menu-profile-card__subline">
                          <span>Support: {billingConfig.supportEmail}</span>
                          <span>No device fingerprinting</span>
                        </div>
                      </div>
                    </>
                  )}
                  {authNotice && <div className="menu-profile-card__notice">{authNotice}</div>}
                  {authError && <div className="menu-profile-card__error">{authError}</div>}
                  <button
                    type="button"
                    className="stitch-button menu-profile-card__button"
                    onClick={() => void submitAuthForm()}
                  >
                    {authMode === 'signup' ? 'Create Account' : 'Sign In'}
                  </button>
                  <button
                    type="button"
                    className="stitch-mini-button menu-profile-card__button"
                    onClick={() => void resendConfirmationEmail()}
                    disabled={!authEmail.trim()}
                  >
                    Resend Confirmation Email
                  </button>
                  <div className="menu-profile-card__subline">
                    <span>Website Account</span>
                    <span>Confirm your email before you can deploy and play</span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="menu-floating-stage">
        <div className="menu-logo-column">
          <img
            src={OFFICIAL_LOGO_URL}
            alt="IranRunner logo"
            className="menu-logo menu-logo--floating"
            decoding="async"
          />
          <section className="hero-card menu-console menu-console--floating">
            {shouldShowMenuConsoleMotion && (
              <div className="menu-console-video-overlay" aria-hidden="true">
                <video
                  src={DEPLOYMENT_SCAN_VIDEO_URL}
                  className="menu-console-video-overlay__video"
                  autoPlay
                  loop
                  muted
                  playsInline
                  preload="none"
                />
              </div>
            )}
            {renderConsoleBody()}
            {launchError && (
              <div className="menu-error-box mt-4">
                {launchError}
              </div>
            )}
            {isPseudoFullscreen && !isFullscreen && (
              <div className="menu-immersive-note">
                Immersive mode enabled. Press Escape or Windowed to exit.
              </div>
            )}
          </section>
        </div>
      </div>

      <aside className="menu-feed-dock">
        {renderFeedCard()}
        {renderLeaderboardCard()}
      </aside>

      {expandedMenuPanel && (
        <div className="menu-feed-overlay" onClick={() => setExpandedMenuPanel(null)}>
          <div
            className={`menu-feed-overlay__panel ${expandedMenuPanel === 'arsenal' ? 'menu-feed-overlay__panel--wide' : ''}`}
            onClick={(event) => event.stopPropagation()}
          >
            {expandedMenuPanel === 'feed'
              ? renderFeedCard(true)
              : expandedMenuPanel === 'leaderboard'
                ? renderLeaderboardCard(true)
                : (
                  <section className="hero-card menu-console menu-console--overlay">
                    {renderArsenalPanel(true)}
                  </section>
                )}
          </div>
        </div>
      )}
    </div>
  );
}
