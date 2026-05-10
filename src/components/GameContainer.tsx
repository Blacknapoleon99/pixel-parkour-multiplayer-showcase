import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { GameClient, type ControlPromptMode } from '../game/client/GameClient';
import AudioControls from './AudioControls';
import {
  canAccessDebugTools,
  CONTROLS_BAR_COLLAPSED_STORAGE_KEY,
  DEFAULT_DEBUG_OPTIONS,
  type DebugOptions,
} from '../game/shared/debug';
import {
  bootstrapSoloBackendSession,
  cacheBackendProgressionSnapshot,
  commitBackendDisplayName,
  completeSoloBackendSession,
  recordBackendLeaderboardClear,
  updateBackendDisplayName,
} from '../game/shared/backend';
import { ABILITY_DEFINITIONS, DEFAULT_PLAYER_ABILITY_LOADOUT, DEFAULT_PLAYER_UI_PREFERENCES } from '../game/shared/abilities';
import { DEFAULT_PLAYER_PROGRESSION, getXpProgressPercent } from '../game/shared/playerProgression';
import type { PlayerProgressionState } from '../game/shared/progressionState';
import type { StateCheckpointPayload } from '../game/shared/realtime';
import type { SessionInfo } from '../game/shared/session';
import { listLocalLevels } from '../game/shared/localLevelCatalog';

type PredatorStrikeStatus = {
  phase?: 'targeting' | 'locked' | 'impacting';
  targets?: number;
  maxTargets?: number;
  remainingSeconds?: number | null;
  message?: string;
} | null;

function areBossStatusesEqual(
  left: { health: number; maxHealth: number; phase: number } | null,
  right: { health: number; maxHealth: number; phase: number } | null,
) {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return left.health === right.health
    && left.maxHealth === right.maxHealth
    && left.phase === right.phase;
}

function areAircraftStatusesEqual(
  left: { remainingSeconds: number; missileCooldown: number } | null,
  right: { remainingSeconds: number; missileCooldown: number } | null,
) {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return left.remainingSeconds === right.remainingSeconds
    && left.missileCooldown === right.missileCooldown;
}

function arePredatorStatusesEqual(left: PredatorStrikeStatus, right: PredatorStrikeStatus) {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return left.phase === right.phase
    && left.targets === right.targets
    && left.maxTargets === right.maxTargets
    && left.remainingSeconds === right.remainingSeconds
    && left.message === right.message;
}

function areLevelMetadataEqual(
  left: { levelId: string; levelLabel: string; theme: string; operationTitle: string },
  right: { levelId: string; levelLabel: string; theme: string; operationTitle: string },
) {
  return left.levelId === right.levelId
    && left.levelLabel === right.levelLabel
    && left.theme === right.theme
    && left.operationTitle === right.operationTitle;
}

function areLevelTransitionsEqual(
  left: { nextLevelId: string; nextLevelLabel: string; remainingSeconds: number } | null,
  right: { nextLevelId: string; nextLevelLabel: string; remainingSeconds: number } | null,
) {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return left.nextLevelId === right.nextLevelId
    && left.nextLevelLabel === right.nextLevelLabel
    && left.remainingSeconds === right.remainingSeconds;
}

function roundHudSeconds(value: number, step: number = 0.25) {
  return Math.max(0, Math.round(value / step) * step);
}

function getLevelIntroVideoUrl(levelId: string) {
  switch (levelId) {
    case '2':
      return '/video/level2introdanishgreenland.mp4';
    case '3':
      return '/video/level3-intro.mp4';
    default:
      return null;
  }
}

export default function GameContainer({
  onExit,
  onRestart,
  onRoomError,
  session,
  debugAccessEmail,
  isMobileUi,
  performanceMode,
  hideBottomCombatUi,
  onToggleBottomCombatUi,
  volume,
  isMuted,
  onVolumeChange,
  onToggleMute,
}: {
  onExit: () => void;
  onRestart: (levelId?: string, options?: { playLevelIntroOnStart?: boolean }) => void;
  onRoomError: (message: string) => void;
  session: SessionInfo;
  debugAccessEmail?: string | null;
  isMobileUi: boolean;
  performanceMode: 'normal' | 'reduced';
  hideBottomCombatUi: boolean;
  onToggleBottomCombatUi: () => void;
  volume: number;
  isMuted: boolean;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const gameClientRef = useRef<GameClient | null>(null);
  const [time, setTime] = useState(0);
  const [winner, setWinner] = useState<string | null>(null);
  const [isMe, setIsMe] = useState(false);
  const [health, setHealth] = useState(100);
  const [maxHealth, setMaxHealth] = useState(100);
  const [bossStatus, setBossStatus] = useState<{ health: number; maxHealth: number; phase: number } | null>(null);
  const [airstrikeCharges, setAirstrikeCharges] = useState(0);
  const [predatorStrikeCharges, setPredatorStrikeCharges] = useState(0);
  const [rapidFireSeconds, setRapidFireSeconds] = useState(0);
  const [scopedRifleShots, setScopedRifleShots] = useState(0);
  const [aircraftStatus, setAircraftStatus] = useState<{ remainingSeconds: number; missileCooldown: number } | null>(null);
  const [predatorStrikeStatus, setPredatorStrikeStatus] = useState<PredatorStrikeStatus>(null);
  const [airstrikeVideo, setAirstrikeVideo] = useState<{ url: string; nonce: number } | null>(null);
  const [levelIntroVideo, setLevelIntroVideo] = useState<{ url: string; nonce: number; phase: 'enter' | 'active' | 'exit' } | null>(null);
  const [levelIntroPlaybackState, setLevelIntroPlaybackState] = useState<'loading' | 'playing' | 'fallback'>('loading');
  const [levelIntroVolumeScale, setLevelIntroVolumeScale] = useState(1);
  const [debugOptions, setDebugOptions] = useState<DebugOptions>({ ...DEFAULT_DEBUG_OPTIONS });
  const [displayName, setDisplayName] = useState(session.displayName ?? 'IranRunner');
  const [levelMeta, setLevelMeta] = useState({
    levelId: session.levelId ?? '1',
    levelLabel: session.levelLabel ?? `Level ${session.levelId ?? '1'}`,
    theme: session.theme ?? session.levelAuthoring.theme,
    operationTitle: session.operationTitle ?? session.levelAuthoring.operationTitle,
  });
  const [levelTransition, setLevelTransition] = useState<{
    nextLevelId: string;
    nextLevelLabel: string;
    remainingSeconds: number;
  } | null>(null);
  const [progressionState, setProgressionState] = useState<PlayerProgressionState | null>(null);
  const [levelUpToast, setLevelUpToast] = useState<string | null>(null);
  const [controlPromptMode, setControlPromptMode] = useState<ControlPromptMode>('keyboardMouse');
  const [isControlsCollapsed, setIsControlsCollapsed] = useState(() => {
    if (typeof window === 'undefined') {
      return false;
    }

    return window.localStorage.getItem(CONTROLS_BAR_COLLAPSED_STORAGE_KEY) === 'true';
  });
  const [isAudioPanelCollapsed, setIsAudioPanelCollapsed] = useState(false);
  const [isDebugPanelCollapsed, setIsDebugPanelCollapsed] = useState(false);
  const airstrikeVideoRef = useRef<HTMLVideoElement | null>(null);
  const levelIntroVideoRef = useRef<HTMLVideoElement | null>(null);
  const levelIntroDismissTimeoutRef = useRef<number | null>(null);
  const levelUpToastTimeoutRef = useRef<number | null>(null);
  const recordedClearsRef = useRef<Set<string>>(new Set());
  const soloRunTokenRef = useRef(session.soloRunToken ?? '');
  const levelTransitionRef = useRef<{
    nextLevelId: string;
    nextLevelLabel: string;
    remainingSeconds: number;
  } | null>(null);
  const localTransitionRecoveryQueuedRef = useRef(false);
  const previousLevelIdRef = useRef(levelMeta.levelId);
  const previousLevelRef = useRef<number | null>(null);
  const showDebugPanel = canAccessDebugTools(debugAccessEmail);
  const isCanadaIntro = levelMeta.theme === 'canada' || levelMeta.levelId === '3';
  const isLocalSoloSession = session.transport === 'local' && session.mode === 'single';
  const isExperimentalCoopSession = session.transport === 'socket' && session.mode === 'online';

  const handleClientRoomError = useEffectEvent((message: string) => {
    if (isLocalSoloSession && !localTransitionRecoveryQueuedRef.current && message.startsWith('Unable to deploy to ')) {
      const fallbackLevelId =
        levelTransitionRef.current?.nextLevelId
        ?? listLocalLevels().find((entry) => message.includes(entry.label))?.id;
      if (fallbackLevelId) {
        localTransitionRecoveryQueuedRef.current = true;
        onRestart(fallbackLevelId, { playLevelIntroOnStart: true });
        return;
      }
    }

    onRoomError(message);
  });

  useEffect(() => {
    soloRunTokenRef.current = session.soloRunToken ?? '';
  }, [session.soloRunToken]);

  useEffect(() => {
    levelTransitionRef.current = levelTransition;
    if (!levelTransition) {
      localTransitionRecoveryQueuedRef.current = false;
    }
  }, [levelTransition]);

  useEffect(() => {
    if (!containerRef.current) return;

    const client = new GameClient(containerRef.current, {
      session,
      audio: { volume, isMuted },
      performanceMode,
    });

    client.onTimeUpdate = (t) => {
      const roundedTime = roundHudSeconds(t, 0.25);
      setTime((current) => (current === roundedTime ? current : roundedTime));
    };
    client.onRoomError = handleClientRoomError;
    client.onHealthUpdate = (h, maxH) => {
      setHealth((current) => (current === h ? current : h));
      setMaxHealth((current) => (current === maxH ? current : maxH));
    };
    client.onBossHealthUpdate = (boss) =>
      setBossStatus((current) => (areBossStatusesEqual(current, boss) ? current : boss));
    client.onAirstrikeChargesUpdate = (count) => setAirstrikeCharges((current) => (current === count ? current : count));
    client.onPredatorStrikeChargesUpdate = (count) => setPredatorStrikeCharges((current) => (current === count ? current : count));
    client.onPredatorStrikeStatusUpdate = (status) =>
      setPredatorStrikeStatus((current) => {
        const roundedStatus = status
          ? {
              ...status,
              remainingSeconds: typeof status.remainingSeconds === 'number'
                ? roundHudSeconds(status.remainingSeconds, 0.25)
                : status.remainingSeconds,
            }
          : null;
        return arePredatorStatusesEqual(current, roundedStatus) ? current : roundedStatus;
      });
    client.onRapidFireStatusUpdate = (seconds) => {
      const roundedSeconds = roundHudSeconds(seconds, 0.25);
      setRapidFireSeconds((current) => (current === roundedSeconds ? current : roundedSeconds));
    };
    client.onScopedRifleAmmoUpdate = (remainingShots) => setScopedRifleShots((current) => (current === remainingShots ? current : remainingShots));
    client.onAircraftStatusUpdate = (status) => {
      const roundedStatus = status
        ? {
            remainingSeconds: roundHudSeconds(status.remainingSeconds, 0.25),
            missileCooldown: roundHudSeconds(status.missileCooldown, 0.25),
          }
        : null;
      setAircraftStatus((current) => (areAircraftStatusesEqual(current, roundedStatus) ? current : roundedStatus));
    };
    client.onDebugOptionsUpdate = (nextDebugOptions) =>
      setDebugOptions((current) => (
        current.godMode === nextDebugOptions.godMode && current.unlimitedJump === nextDebugOptions.unlimitedJump
          ? current
          : nextDebugOptions
      ));
    client.onLevelMetaUpdate = (metadata) =>
      setLevelMeta((current) => (areLevelMetadataEqual(current, metadata) ? current : metadata));
    client.onLevelTransitionUpdate = (transition) =>
      setLevelTransition(
        (current) => {
          const nextTransition = transition
            ? {
                nextLevelId: transition.nextLevelId,
                nextLevelLabel: transition.nextLevelLabel,
                remainingSeconds: transition.remainingSeconds,
              }
            : null;
          return areLevelTransitionsEqual(current, nextTransition) ? current : nextTransition;
        },
      );
    client.onInputModeChanged = (mode) => setControlPromptMode(mode);
    client.onProgressionStateUpdate = (nextProgressionState) => {
      setProgressionState(nextProgressionState);

      const nextLevel = nextProgressionState.progression.level;
      if (previousLevelRef.current !== null && nextLevel > previousLevelRef.current) {
        setLevelUpToast(`Level ${nextLevel} reached`);
        if (levelUpToastTimeoutRef.current) {
          window.clearTimeout(levelUpToastTimeoutRef.current);
        }
        levelUpToastTimeoutRef.current = window.setTimeout(() => {
          setLevelUpToast(null);
          levelUpToastTimeoutRef.current = null;
        }, 2600);
      }
      previousLevelRef.current = nextLevel;
    };
    client.onAirstrikeCinematicStart = (videoUrl) => {
      setAirstrikeVideo({ url: videoUrl, nonce: Date.now() });
    };
    client.onAirstrikeCinematicEnd = () => {
      setAirstrikeVideo(null);
    };
    const beginLevelIntro = (videoUrl: string) => {
      if (levelIntroDismissTimeoutRef.current) {
        window.clearTimeout(levelIntroDismissTimeoutRef.current);
        levelIntroDismissTimeoutRef.current = null;
      }
      const nonce = Date.now();
      setLevelIntroPlaybackState('loading');
      setLevelIntroVideo({ url: videoUrl, nonce, phase: 'enter' });
      window.requestAnimationFrame(() => {
        setLevelIntroVideo((current) => (current && current.nonce === nonce ? { ...current, phase: 'active' } : current));
      });
    };
    client.onLevelIntroCinematicStart = (videoUrl) => {
      beginLevelIntro(videoUrl);
    };
    client.onLevelIntroCinematicEnd = () => {
      setLevelIntroVideo((current) => (current ? { ...current, phase: 'exit' } : null));
      levelIntroDismissTimeoutRef.current = window.setTimeout(() => {
        setLevelIntroVideo(null);
        levelIntroDismissTimeoutRef.current = null;
      }, 320);
    };
    client.onPlayerFinished = (id, me) => {
      setWinner(id);
      setIsMe(me);
    };
    client.onGameReset = (resetState: StateCheckpointPayload) => {
      if (levelIntroDismissTimeoutRef.current) {
        window.clearTimeout(levelIntroDismissTimeoutRef.current);
        levelIntroDismissTimeoutRef.current = null;
      }
      setWinner(null);
      setIsMe(false);
      setTime(0);
      setAirstrikeCharges(0);
      setPredatorStrikeCharges(0);
      setRapidFireSeconds(0);
      setScopedRifleShots(0);
      setAircraftStatus(null);
      setPredatorStrikeStatus(null);
      setBossStatus(null);
      setAirstrikeVideo(null);
      const resetLevelIntroUrl =
        resetState.pausedReason === 'levelIntro'
          ? getLevelIntroVideoUrl(resetState.levelId ?? levelMeta.levelId)
          : null;
      if (resetLevelIntroUrl) {
        beginLevelIntro(resetLevelIntroUrl);
      } else {
        setLevelIntroVideo(null);
        setLevelIntroPlaybackState('loading');
      }
      setLevelTransition(null);
      setProgressionState(null);
      recordedClearsRef.current.clear();
    };

    client.start();
    gameClientRef.current = client;

    return () => {
      if (levelIntroDismissTimeoutRef.current) {
        window.clearTimeout(levelIntroDismissTimeoutRef.current);
        levelIntroDismissTimeoutRef.current = null;
      }
      if (levelUpToastTimeoutRef.current) {
        window.clearTimeout(levelUpToastTimeoutRef.current);
        levelUpToastTimeoutRef.current = null;
      }
      client.stop();
      gameClientRef.current = null;
    };
  }, [performanceMode, session]);

  useEffect(() => {
    gameClientRef.current?.updateAudioSettings(volume, isMuted);
  }, [volume, isMuted]);

  useEffect(() => {
    setDisplayName(session.displayName ?? 'IranRunner');
  }, [session.displayName]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    window.localStorage.setItem(CONTROLS_BAR_COLLAPSED_STORAGE_KEY, String(isControlsCollapsed));
  }, [isControlsCollapsed]);

  useEffect(() => {
    if (gameClientRef.current) {
      gameClientRef.current.onRoomError = handleClientRoomError;
    }
  }, [onRoomError]);

  useEffect(() => {
    if (!airstrikeVideoRef.current) {
      return;
    }

    const video = airstrikeVideoRef.current;
    let cancelled = false;
    let playbackStarted = false;
    const effectiveVolume = Math.max(0, Math.min(1, volume));

    const applyAirstrikeVideoAudioState = (forceMuted: boolean = false) => {
      const shouldMute = forceMuted || isMuted || effectiveVolume <= 0.001;
      video.muted = shouldMute;
      video.defaultMuted = shouldMute;
      video.volume = shouldMute ? 0 : effectiveVolume;
    };

    const attemptPlayback = (forceMuted: boolean = false) => {
      if (playbackStarted) {
        return;
      }

      playbackStarted = true;
      applyAirstrikeVideoAudioState(forceMuted);
      const playResult = video.play();
      if (playResult && typeof playResult.then === 'function') {
        playResult.catch(() => {
          playbackStarted = false;
          if (!cancelled && !forceMuted && !isMuted && effectiveVolume > 0.001) {
            attemptPlayback(true);
          }
        });
      }
    };

    const handleCanPlay = () => {
      attemptPlayback();
    };

    applyAirstrikeVideoAudioState();
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('loadeddata', handleCanPlay);

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      attemptPlayback();
    } else {
      video.load();
    }

    return () => {
      cancelled = true;
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('loadeddata', handleCanPlay);
    };
  }, [airstrikeVideo, isMuted, volume]);

  useEffect(() => {
    if (typeof document === 'undefined' || !levelTransition) {
      return;
    }

    const introVideoUrl = getLevelIntroVideoUrl(levelTransition.nextLevelId);
    if (!introVideoUrl) {
      return;
    }

    const preloadVideo = document.createElement('video');
    preloadVideo.preload = 'auto';
    preloadVideo.muted = true;
    preloadVideo.defaultMuted = true;
    preloadVideo.src = introVideoUrl;
    preloadVideo.load();

    return () => {
      preloadVideo.removeAttribute('src');
      preloadVideo.load();
    };
  }, [levelTransition]);

  useEffect(() => {
    if (!levelIntroVideoRef.current) return;

    const video = levelIntroVideoRef.current;
    let cancelled = false;
    let playbackStarted = false;
    const effectiveIntroVolume = Math.max(0, Math.min(1, volume * levelIntroVolumeScale));

    const applyIntroVideoAudioState = (forceMuted: boolean = false) => {
      const shouldMute = forceMuted || isMuted || effectiveIntroVolume <= 0.001;
      video.muted = shouldMute;
      video.defaultMuted = shouldMute;
      video.volume = shouldMute ? 0 : effectiveIntroVolume;
      return shouldMute;
    };

    const markFallback = () => {
      if (!cancelled) {
        setLevelIntroPlaybackState('fallback');
      }
    };

    const attemptPlayback = (forceMuted: boolean = false) => {
      if (playbackStarted) {
        return;
      }

      playbackStarted = true;
      applyIntroVideoAudioState(forceMuted);
      const playResult = video.play();
      if (playResult && typeof playResult.then === 'function') {
        playResult.then(() => {
          if (cancelled) {
            return;
          }
          setLevelIntroPlaybackState('playing');
          applyIntroVideoAudioState(forceMuted);
        }).catch(() => {
          playbackStarted = false;
          if (!forceMuted && !isMuted && effectiveIntroVolume > 0.001) {
            attemptPlayback(true);
            return;
          }
          markFallback();
        });
      } else {
        setLevelIntroPlaybackState('playing');
        applyIntroVideoAudioState(forceMuted);
      }
    };

    const handleCanPlay = () => {
      attemptPlayback();
    };
    const handleError = () => {
      markFallback();
    };

    applyIntroVideoAudioState();
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('error', handleError);

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      attemptPlayback();
    } else {
      video.load();
    }

    return () => {
      cancelled = true;
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('error', handleError);
    };
  }, [levelIntroVideo, isMuted, levelIntroVolumeScale, volume]);

  useEffect(() => {
    if (!levelIntroVideoRef.current) {
      return;
    }

    const video = levelIntroVideoRef.current;
    const effectiveIntroVolume = Math.max(0, Math.min(1, volume * levelIntroVolumeScale));
    const shouldMute = isMuted || effectiveIntroVolume <= 0.001;
    video.muted = shouldMute;
    video.defaultMuted = shouldMute;
    video.volume = shouldMute ? 0 : effectiveIntroVolume;
  }, [isMuted, levelIntroVideo, levelIntroVolumeScale, volume]);

  useEffect(() => {
    const previousLevelId = previousLevelIdRef.current;
    if (previousLevelId !== levelMeta.levelId) {
      recordedClearsRef.current.clear();
    }

    previousLevelIdRef.current = levelMeta.levelId;
  }, [levelMeta.levelId]);

  useEffect(() => {
    if (!levelTransition && !winner) {
      recordedClearsRef.current.clear();
    }
  }, [levelTransition, winner]);

  useEffect(() => {
    const recordKey = levelTransition
      ? `transition:${levelMeta.levelId}:${levelTransition.nextLevelId}`
      : winner && isMe
        ? `finish:${levelMeta.levelId}:${winner}`
        : null;
    if (!recordKey) {
      return;
    }
    if (recordedClearsRef.current.has(recordKey)) {
      return;
    }

    if (isLocalSoloSession) {
      recordedClearsRef.current.add(recordKey);
      const currentRunToken = soloRunTokenRef.current;
      if (!currentRunToken) {
        return;
      }

      void completeSoloBackendSession({
        runToken: currentRunToken,
        levelId: levelMeta.levelId,
        result: 'cleared',
        elapsedSeconds: time,
        progression: progressionState?.progression,
        uiPreferences: progressionState?.uiPreferences,
        abilityLoadout: progressionState?.abilityLoadout,
      }).then(async (result) => {
        await cacheBackendProgressionSnapshot({
          progression: result.progression ?? progressionState?.progression ?? DEFAULT_PLAYER_PROGRESSION,
          talentRanks: result.talentRanks ?? progressionState?.talentRanks ?? {},
          abilityLoadout: result.abilityLoadout ?? progressionState?.abilityLoadout ?? DEFAULT_PLAYER_ABILITY_LOADOUT,
          uiPreferences: result.uiPreferences ?? progressionState?.uiPreferences ?? DEFAULT_PLAYER_UI_PREFERENCES,
          campaignProgress: result.campaignProgress,
        });

        if (levelTransition) {
          const nextBootstrap = await bootstrapSoloBackendSession(levelTransition.nextLevelId);
          soloRunTokenRef.current = nextBootstrap.runToken;
        } else {
          soloRunTokenRef.current = '';
        }
      }).catch((error) => {
        console.error('Solo completion persistence failed', error);
      });
      return;
    }

    if (!isExperimentalCoopSession) {
      return;
    }

    recordedClearsRef.current.add(recordKey);
    void recordBackendLeaderboardClear({
      playerName: displayName,
      levelId: levelMeta.levelId,
      levelLabel: levelMeta.levelLabel,
      timeSeconds: time,
    });
  }, [displayName, isExperimentalCoopSession, isLocalSoloSession, isMe, levelMeta.levelId, levelMeta.levelLabel, levelTransition, progressionState, time, winner]);

  const toggleDebugOption = (key: keyof DebugOptions) => {
    const nextValue = !debugOptions[key];
    const nextOptions = { ...debugOptions, [key]: nextValue };
    setDebugOptions(nextOptions);
    gameClientRef.current?.setDebugOptions({ [key]: nextValue });
  };

  const updateDisplayName = (nextDisplayName: string) => {
    const nextProfile = updateBackendDisplayName(nextDisplayName);
    setDisplayName(nextProfile.displayName);
    gameClientRef.current?.setDisplayName(nextProfile.displayName);
  };

  const healthPercent = Math.max(0, Math.min(100, (health / Math.max(1, maxHealth)) * 100));
  const bossHealthPercent = bossStatus
    ? Math.max(0, Math.min(100, (bossStatus.health / Math.max(1, bossStatus.maxHealth)) * 100))
    : 0;
  const predatorStatusLabel =
    predatorStrikeStatus?.message ??
    (predatorStrikeStatus?.phase === 'locked'
      ? 'Target Locked'
      : predatorStrikeStatus?.phase === 'impacting'
        ? 'Impacting'
        : 'Targeting');
  const predatorTargetCount = predatorStrikeStatus?.targets ?? 0;
  const predatorTargetMax = predatorStrikeStatus?.maxTargets ?? 2;
  const xpProgressPercent = progressionState ? getXpProgressPercent(progressionState.progression) : 0;
  const abilityBarSlots = useMemo(() => {
    if (!progressionState) {
      return [];
    }

    return progressionState.abilityLoadout.equippedAbilities
      .filter((slot) => slot.isEnabled)
      .sort((left, right) => left.slotIndex - right.slotIndex)
      .slice(0, progressionState.uiPreferences.visibleSlotCount)
      .map((slot) => ({
        slot,
        definition: slot.abilityId ? ABILITY_DEFINITIONS[slot.abilityId] : null,
        runtime: slot.abilityId ? progressionState.abilityRuntime[slot.abilityId] : null,
      }));
  }, [progressionState]);
  const abilityBarAtTop = progressionState?.uiPreferences.abilityBarPosition === 'top';
  const abilityBarCompact = progressionState?.uiPreferences.compactMode === true;
  const controlsPromptItems = controlPromptMode === 'controller'
    ? [
        'Move Left Stick',
        'Jump A',
        'Dash B',
        'Shoot RT',
        'Airstrike LT',
        'Predator Y',
        'Abilities D-Pad 1-4 / LB-RB 5-6',
      ]
    : [
        'Move WASD / Arrows',
        'Jump Space',
        'Dash Shift',
        'Shoot Click / F / Enter',
        'Airstrike Q',
        'Predator E',
      ];
  const formatKeybindLabel = (keybind: string) => keybind.replace('Digit', '');

  return (
    <div className={`game-shell relative h-screen w-full overflow-hidden bg-[radial-gradient(circle_at_top,_rgba(37,99,235,0.16),_transparent_45%),linear-gradient(180deg,_#040b16_0%,_#081325_58%,_#04070d_100%)] ${isMobileUi ? 'game-shell--mobile' : ''}`}>
      <div ref={containerRef} className="absolute inset-0" />

      <div className="game-hud-top pointer-events-none absolute inset-x-0 top-0 z-10 px-4 py-4 sm:px-6">
        {bossStatus && (
          <div className="absolute left-1/2 top-4 w-full max-w-xl -translate-x-1/2 px-4 sm:px-0">
            <div className="hud-panel hud-panel--red px-4 py-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="hud-label">{levelMeta.levelLabel} Boss</div>
                  <div className="text-sm font-black uppercase tracking-[0.26em] text-red-100">
                    Boss Phase {bossStatus.phase}
                  </div>
                </div>
                <div className="min-w-[10ch] text-right text-sm font-black tabular-nums text-white">
                  {Math.max(0, Math.ceil(bossStatus.health))}/{bossStatus.maxHealth}
                </div>
              </div>
              <div className="mt-3 h-4 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,_#f59e0b_0%,_#ef4444_55%,_#7f1d1d_100%)] transition-all duration-200"
                  style={{ width: `${bossHealthPercent}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {predatorStrikeStatus && (
          <div className="absolute left-1/2 top-28 w-full max-w-xl -translate-x-1/2 px-4 sm:px-0">
            <div className="hud-panel hud-panel--red px-4 py-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="hud-label">Predator Strike</div>
                  <div className="text-sm font-black uppercase tracking-[0.26em] text-red-100">
                    {predatorStatusLabel}
                  </div>
                </div>
                <div className="text-right text-xs font-black uppercase tracking-[0.24em] text-white/75">
                  <div>
                    {predatorTargetCount}/{predatorTargetMax} Circles
                  </div>
                  {typeof predatorStrikeStatus.remainingSeconds === 'number' &&
                    predatorStrikeStatus.remainingSeconds > 0 && (
                      <div className="mt-1 min-w-[6ch] tabular-nums text-red-100">
                        {predatorStrikeStatus.remainingSeconds.toFixed(1)}s
                      </div>
                    )}
                </div>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,_#7f1d1d_0%,_#ef4444_52%,_#fca5a5_100%)] transition-all duration-200"
                  style={{ width: `${Math.min(100, (predatorTargetCount / Math.max(1, predatorTargetMax)) * 100)}%` }}
                />
              </div>
              <p className="mt-3 text-xs uppercase tracking-[0.26em] text-red-50/70">
                Aim, place two strike circles, then lock the tactical strike.
              </p>
            </div>
          </div>
        )}

        <div className="game-hud-header flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="game-hud-primary flex flex-col gap-3">
            <div className="hud-panel flex items-center gap-4 px-4 py-3">
              <div>
                <div className="hud-label">Mission Clock</div>
                <div className="ir-display min-w-[8ch] text-4xl tabular-nums text-white">{time.toFixed(2)}s</div>
              </div>
              <div className="h-12 w-px bg-white/10" />
              <div>
                <div className="hud-label">Operation</div>
                <div className="text-sm font-semibold uppercase tracking-[0.32em] text-sky-100/90">
                  {levelMeta.operationTitle}
                </div>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-[minmax(0,260px)]">
              <div className="hud-panel hud-panel--red p-4">
                <div className="flex items-center justify-between">
                  <span className="hud-label">Vital Integrity</span>
                  <span className="min-w-[8ch] text-right text-sm font-black tabular-nums text-white">
                    {health}/{maxHealth}
                  </span>
                </div>
                <div className="mt-3 h-4 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,_#dc2626_0%,_#f8fafc_48%,_#2563eb_100%)] transition-all duration-200"
                    style={{ width: `${healthPercent}%` }}
                  />
                </div>
              </div>
              {progressionState && (
                <div className="hud-panel hud-panel--cyan p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="hud-label">Progression</span>
                    <span className="text-xs font-black uppercase tracking-[0.24em] text-cyan-50 tabular-nums">
                      Lv {progressionState.progression.level} · {progressionState.progression.unspentTalentPoints} TP
                    </span>
                  </div>
                  <div className="mt-3 h-3 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-[linear-gradient(90deg,_#22d3ee_0%,_#f8fafc_48%,_#2563eb_100%)] transition-all duration-200"
                      style={{ width: `${xpProgressPercent}%` }}
                    />
                  </div>
                  <div className="mt-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/60 tabular-nums">
                    {progressionState.progression.currentXp}/{progressionState.progression.xpToNextLevel} XP
                  </div>
                  <div className="mt-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/45 tabular-nums">
                    {progressionState.progression.trumpCoins} Trump Coin
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="game-hud-actions flex flex-col items-start gap-3 xl:items-end">
            <div className="game-mission-status hud-panel hud-panel--cyan flex items-center gap-3 px-4 py-3">
              <div>
                <div className="hud-label">Mission Status</div>
                <div className="text-sm font-semibold uppercase tracking-[0.3em] text-red-100">
                  {isExperimentalCoopSession ? 'IranRunner Experimental Co-op' : 'IranRunner Solo'}
                </div>
                <input
                  value={displayName}
                  onChange={(event) => updateDisplayName(event.target.value)}
                  onBlur={() => {
                    void commitBackendDisplayName(displayName).then((profile) => {
                      setDisplayName(profile.displayName);
                      gameClientRef.current?.setDisplayName(profile.displayName);
                    });
                  }}
                  className="menu-profile-card__input mt-2 min-h-10 w-full max-w-[13rem] text-xs"
                  aria-label="In-game display name"
                />
                <div className="mt-2 text-xs font-semibold uppercase tracking-[0.22em] text-white/55">
                  {isExperimentalCoopSession ? `Room ${session.roomCode}` : 'Solo operation'}
                </div>
              </div>
              <button onClick={onExit} className="pointer-events-auto stitch-button stitch-button--danger">
                Leave Run
              </button>
            </div>

            {isExperimentalCoopSession && (
              <div className="hud-panel hud-panel--cyan px-4 py-3 text-xs font-semibold uppercase tracking-[0.22em] text-white/60">
                {session.isHost
                  ? `Experimental co-op: share room code ${session.roomCode}.`
                  : `Connected to experimental co-op room ${session.roomCode}.`}
              </div>
            )}

            <button
              onClick={onToggleBottomCombatUi}
              className="pointer-events-auto stitch-button stitch-button--ghost self-end"
            >
              {hideBottomCombatUi ? 'Show Combat UI' : 'Hide Combat UI'}
            </button>

            {isAudioPanelCollapsed ? (
              <button
                onClick={() => setIsAudioPanelCollapsed(false)}
                className="pointer-events-auto stitch-button stitch-button--ghost self-end"
              >
                Audio Command
              </button>
            ) : (
              <div className="pointer-events-auto relative w-full max-w-sm">
                <button
                  onClick={() => setIsAudioPanelCollapsed(true)}
                  className="absolute right-3 top-3 z-10 stitch-mini-button"
                  aria-label="Hide audio command"
                >
                  _
                </button>
                <AudioControls
                  volume={volume}
                  isMuted={isMuted}
                  onVolumeChange={onVolumeChange}
                  onToggleMute={onToggleMute}
                  className="w-full max-w-sm pr-12"
                />
              </div>
            )}

            {showDebugPanel && (
              isDebugPanelCollapsed ? (
                <button
                  onClick={() => setIsDebugPanelCollapsed(false)}
                  className="pointer-events-auto stitch-button stitch-button--ghost self-end"
                >
                  Debug Console
                </button>
              ) : (
                <div className="hud-panel hud-panel--cyan pointer-events-auto relative w-full max-w-sm p-4">
                  <button
                    onClick={() => setIsDebugPanelCollapsed(true)}
                    className="absolute right-3 top-3 stitch-mini-button"
                    aria-label="Hide debug console"
                  >
                    _
                  </button>
                  <div className="hud-label">Debug Console</div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <button
                      onClick={() => toggleDebugOption('godMode')}
                      className={`stitch-toggle-button ${
                        debugOptions.godMode ? 'stitch-toggle-button--active-red' : 'stitch-toggle-button--idle'
                      }`}
                    >
                      God Mode
                    </button>
                    <button
                      onClick={() => toggleDebugOption('unlimitedJump')}
                      className={`stitch-toggle-button ${
                        debugOptions.unlimitedJump
                          ? 'stitch-toggle-button--active-cyan'
                          : 'stitch-toggle-button--idle'
                      }`}
                    >
                      Unlimited Jump
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      </div>

      {progressionState && abilityBarSlots.length > 0 && !hideBottomCombatUi && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4 ${
            abilityBarAtTop ? 'top-36 sm:top-40' : 'bottom-28 sm:bottom-32'
          }`}
        >
          <div className="game-ability-bar pointer-events-auto flex w-full max-w-3xl flex-wrap items-stretch justify-center gap-1.5 sm:gap-2">
            {abilityBarSlots.map(({ slot, definition, runtime }) => {
              const cooldownPercent = runtime && runtime.cooldownSeconds > 0
                ? Math.max(0, Math.min(100, (runtime.cooldownRemaining / runtime.cooldownSeconds) * 100))
                : 0;
              const isReady = !runtime || runtime.cooldownRemaining <= 0;

              return (
                <div
                  key={slot.slotIndex}
                  className={`game-ability-slot relative min-w-[92px] overflow-hidden rounded-[18px] border border-cyan-100/20 bg-transparent shadow-[0_0_18px_rgba(34,211,238,0.14)] ${
                    abilityBarCompact ? 'px-2 py-1.5' : 'px-2.5 py-2'
                  }`}
                >
                  {!isReady && (
                    <div
                      className="absolute inset-x-0 bottom-0 rounded-b-[18px] bg-cyan-100/10 transition-all duration-100"
                      style={{ height: `${cooldownPercent}%` }}
                    />
                  )}
                  <div className="relative flex items-center justify-between gap-2">
                    <div className="flex h-5 w-5 items-center justify-center rounded-full border border-white/20 bg-black/20 text-[10px] font-black uppercase tracking-[0.12em] text-white/85">
                      {slot.slotIndex + 1}
                    </div>
                    <div className="text-[9px] font-black uppercase tracking-[0.18em] text-cyan-100/65">
                      {formatKeybindLabel(slot.keybind)}
                    </div>
                  </div>
                  <div className="relative mt-1 text-[11px] font-black uppercase tracking-[0.14em] text-white">
                    {definition?.name ?? 'Empty'}
                  </div>
                  <div className="relative mt-0.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-white/55">
                    {definition
                      ? isReady
                        ? 'Ready'
                        : `${runtime?.cooldownRemaining.toFixed(1)}s`
                      : 'Unequipped'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!hideBottomCombatUi && (
        <div className="game-support-inventory pointer-events-none absolute bottom-0 left-0 z-10 p-4 sm:p-6">
        <div className="game-support-card hud-panel hud-panel--cyan pointer-events-auto min-w-[280px] max-w-[320px] p-4">
          <div className="hud-label">Support Inventory</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="inline-flex stitch-chip stitch-chip--red">Airstrike x{airstrikeCharges}</span>
            <span className="inline-flex stitch-chip stitch-chip--cyan">Predator x{predatorStrikeCharges}</span>
          </div>

          <div className="mt-4 space-y-2 text-xs font-semibold uppercase tracking-[0.22em] text-white/65">
            <div>Press Q to deploy the strike beacon.</div>
            <div>Press E to deploy predator strike.</div>
          </div>

          {rapidFireSeconds > 0 && (
            <div className="mt-3 inline-flex stitch-chip stitch-chip--red tabular-nums">
              Rapid Fire {rapidFireSeconds.toFixed(1)}s
            </div>
          )}

          {scopedRifleShots > 0 && (
            <div className="mt-3 inline-flex stitch-chip stitch-chip--cyan tabular-nums">
              Scoped Rifle {scopedRifleShots} shots
            </div>
          )}

          {aircraftStatus && (
            <div className="mt-3 inline-flex stitch-chip stitch-chip--cyan tabular-nums">
              F-35 Air Support {aircraftStatus.remainingSeconds.toFixed(1)}s ·{' '}
              {aircraftStatus.missileCooldown <= 0.15
                ? 'Missile Ready'
                : `Missile ${aircraftStatus.missileCooldown.toFixed(1)}s`}
            </div>
          )}
        </div>
      </div>

      )}

      {isControlsCollapsed ? (
        <div className="game-controls-bar pointer-events-none absolute inset-x-0 bottom-0 z-10 p-4 sm:p-6">
          <div className="mx-auto flex max-w-6xl justify-center">
            <button
              onClick={() => setIsControlsCollapsed(false)}
              className="game-controls-panel hud-panel hud-panel--cyan pointer-events-auto stitch-button stitch-button--ghost"
            >
              Show Controls
            </button>
          </div>
        </div>
      ) : (
        <div className="game-controls-bar pointer-events-none absolute inset-x-0 bottom-0 z-10 p-4 sm:p-6">
          <div className="game-controls-panel hud-panel hud-panel--cyan pointer-events-auto relative mx-auto max-w-3xl px-5 py-4 text-center text-xs font-semibold uppercase tracking-[0.24em] text-white/70">
            <button
              onClick={() => setIsControlsCollapsed(true)}
              className="absolute right-3 top-3 stitch-mini-button"
              aria-label="Hide controls"
            >
              Hide
            </button>
            <div className="flex flex-wrap items-center justify-center gap-4 pr-8">
              {controlsPromptItems.map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
          </div>
        </div>
      )}

      {airstrikeVideo && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/95">
          <div className="absolute left-1/2 top-5 -translate-x-1/2 rounded-full border border-red-200/25 bg-red-600/15 px-5 py-2 text-xs font-black uppercase tracking-[0.36em] text-red-100 shadow-[0_0_30px_rgba(220,38,38,0.24)]">
            Airstrike Inbound
          </div>
          <video
            ref={airstrikeVideoRef}
            key={airstrikeVideo.nonce}
            src={airstrikeVideo.url}
            autoPlay
            playsInline
            preload="auto"
            className="h-full w-full object-contain"
          />
        </div>
      )}

      {levelIntroVideo && (
        <div
          className={`pointer-events-none absolute inset-0 z-[21] flex items-center justify-center bg-black transition-opacity duration-300 ${
            levelIntroVideo.phase === 'exit' ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/90 via-black/45 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-black/95 via-black/55 to-transparent" />
          <div className="absolute left-1/2 top-6 -translate-x-1/2 rounded-full border border-cyan-200/25 bg-cyan-500/12 px-5 py-2 text-xs font-black uppercase tracking-[0.36em] text-cyan-50 shadow-[0_0_30px_rgba(34,211,238,0.18)]">
            {isCanadaIntro ? 'Canada Deployment' : 'Greenland Deployment'}
          </div>
          <div className="pointer-events-auto absolute bottom-3 right-3 flex items-center gap-2 rounded-full border border-white/8 bg-black/14 px-2 py-1.5 shadow-[0_0_18px_rgba(0,0,0,0.24)]">
            <label className="flex items-center gap-1 text-[7px] font-black uppercase tracking-[0.22em] text-white/22">
              <span>Vol</span>
              <input
                aria-label="Level intro volume"
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={levelIntroVolumeScale}
                onChange={(event) => setLevelIntroVolumeScale(Number(event.target.value))}
                className="h-1 w-16 cursor-pointer accent-cyan-200/70"
              />
            </label>
            <button
              type="button"
              onClick={() => gameClientRef.current?.skipLevelIntroCinematic()}
              className="rounded-full border border-white/10 bg-black/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.24em] text-white/24 transition hover:border-white/20 hover:bg-black/24 hover:text-white/55"
            >
              Skip
            </button>
          </div>
          <video
            ref={levelIntroVideoRef}
            key={levelIntroVideo.nonce}
            src={levelIntroVideo.url}
            autoPlay
            playsInline
            preload="metadata"
            className={`h-full w-full object-cover transition-opacity duration-300 ${
              levelIntroPlaybackState === 'fallback' ? 'opacity-0' : 'opacity-100'
            }`}
          />
          {levelIntroPlaybackState === 'fallback' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
              <div className="hero-card hud-panel--cyan max-w-2xl px-8 py-8 text-center">
                <div className="hud-label mb-3">Video Feed Unavailable</div>
                <h2 className="ir-display text-4xl text-white sm:text-5xl">
                  {isCanadaIntro ? 'Canada Deployment Briefing' : 'Greenland Deployment Briefing'}
                </h2>
                <p className="mt-4 text-base text-white/70">
                  The intro video failed to load, so the mission is continuing with the fallback deployment overlay.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {levelTransition && (
        <div className="absolute inset-0 z-[19] flex items-center justify-center bg-[#04070d]/78 backdrop-blur-sm">
          <div className="hero-card hud-panel--cyan max-w-xl px-8 py-10 text-center">
            <div className="hud-label mb-3">Level Cleared</div>
            <h2 className="ir-display text-5xl text-white sm:text-6xl">Deploying To {levelTransition.nextLevelLabel}</h2>
            <p className="mt-4 text-base text-white/70">
              {levelTransition.nextLevelLabel} in {Math.max(0.1, levelTransition.remainingSeconds).toFixed(1)}s
            </p>
          </div>
        </div>
      )}

      {winner && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#04070d]/82 backdrop-blur-md">
          <div className="hero-card hud-panel--cyan max-w-xl px-8 py-10 text-center">
            <div className="hud-label mb-3">Mission Result</div>
            <h2 className="ir-display text-6xl text-white sm:text-7xl">{isMe ? 'Victory' : 'Run Complete'}</h2>
            <p className="mt-4 text-base text-white/70">
              {isLocalSoloSession
                ? 'The operation is complete. Redeploy this mission or return to the command deck.'
                : 'Preparing the next launch window.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {isLocalSoloSession && (
                <button
                  type="button"
                  onClick={() => onRestart(levelMeta.levelId, { playLevelIntroOnStart: false })}
                  className="pointer-events-auto stitch-button"
                >
                  Redeploy Mission
                </button>
              )}
              <button
                type="button"
                onClick={onExit}
                className="pointer-events-auto stitch-button stitch-button--danger"
              >
                Back To Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {health <= 0 && !winner && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-red-950/72 backdrop-blur-sm">
          <div className="hero-card hud-panel--red max-w-lg px-8 py-10 text-center">
            <div className="hud-label mb-3">Status Critical</div>
            <h2 className="ir-display text-6xl text-white sm:text-7xl">Down</h2>
            <p className="mt-4 text-base text-red-100/80">
              {isLocalSoloSession
                ? 'The solo run failed. Redeploy immediately or return to the menu.'
                : 'Holding position until the next round starts.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {isLocalSoloSession && (
                <button
                  type="button"
                  onClick={() => onRestart(levelMeta.levelId, { playLevelIntroOnStart: false })}
                  className="pointer-events-auto stitch-button"
                >
                  Redeploy Mission
                </button>
              )}
              <button
                type="button"
                onClick={onExit}
                className="pointer-events-auto stitch-button stitch-button--danger"
              >
                Back To Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {levelUpToast && (
        <div className="pointer-events-none absolute left-1/2 top-24 z-[22] -translate-x-1/2">
          <div className="hud-panel hud-panel--cyan px-5 py-3 text-center shadow-[0_0_30px_rgba(34,211,238,0.18)]">
            <div className="hud-label">Level Up</div>
            <div className="mt-1 text-sm font-black uppercase tracking-[0.26em] text-cyan-50">
              {levelUpToast}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
