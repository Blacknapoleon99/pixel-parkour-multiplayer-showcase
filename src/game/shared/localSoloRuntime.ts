import {
  AirstrikeBeaconState,
  BulletState,
  EnemyState,
  GameState,
  PickupType,
  PlayerInput,
  PlayerState,
  PredatorExplosionState,
  PredatorStrikeSessionState,
  Vector2,
} from './types';
import {
  ABILITY_DEFINITIONS,
  DEFAULT_PLAYER_ABILITY_LOADOUT,
  DEFAULT_PLAYER_UI_PREFERENCES,
  type AbilityId,
  type AbilityRuntimeState,
  type PlayerAbilityLoadout,
  type PlayerUiPreferences,
} from './abilities';
import type { PlayerProgressionState } from './progressionState';
import {
  DEFAULT_PLAYER_PROGRESSION,
  PROGRESSION_CONFIG,
  TRUMP_COIN_DROP_CHANCE,
  awardTrumpCoins,
  gainXp,
  type PlayerProgression,
} from './playerProgression';
import {
  withCompletedLevel,
  withUnlockedLevel,
  type CampaignProgress,
} from './progression';
import {
  deriveTalentStats,
  type TalentRanks,
} from './talents';
import {
  applyMovingPlatformSupport,
  checkCollision,
  getGoalArea,
  getMapColliders,
  getSpawnPoints,
  simulatePlayer,
  type MovingPlatformSurface,
} from './physics';
import { PLAYER_SIZE, TILE_SIZE } from './constants';
import {
  FISH_HATCH_LAUNCHER_WORLD_SINK,
  LEVEL_1_MAP_INDEX,
  getLevelEnemyPlacements,
  getLevelSurfaceZones,
  getMovingHazards,
} from './map';
import { DEFAULT_DEBUG_OPTIONS, areDebugToolsEnabled, canAccessDebugTools, mergeDebugOptions, type DebugOptions } from './debug';
import { cloneLevelAuthoring, isNorthernTheme, type LevelAuthoring, type LevelTheme } from './levelAuthoring';
import { getLocalLevelAuthoring, listLocalLevels } from './localLevelCatalog';
import type { SessionMode } from './session';
import type {
  BulletRuntimePatch,
  EnemyRuntimePatch,
  EntityKind,
  EntityRemovePayload,
  EntitySpawnPayload,
  MetaStateChangedPayload,
  PlayerRuntimePatch,
  RealtimeMetaVersions,
  StateCheckpointPayload,
  StateDeltaPayload,
} from './realtime';
import { readPlayerAbilityLoadout, readPlayerUiPreferences } from './abilities';
import { readPlayerProgression } from './playerProgression';
import { readTalentRanks } from './talents';
import { readCampaignProgress } from './progression';
import { readPlayerProfile } from './profile';

type PersistedPlayerState = {
  progression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
  campaignProgress: CampaignProgress;
};

type LocalClientEventHandler = (...args: any[]) => void;
type LocalServerEventHandler = (...args: any[]) => void;

export class LocalClientSocket {
  public connected = true;
  private readonly listeners = new Map<string, Set<LocalClientEventHandler>>();
  private serverSocket: LocalServerSocket | null = null;

  public bindServerSocket(serverSocket: LocalServerSocket) {
    this.serverSocket = serverSocket;
  }

  public on(event: string, handler: LocalClientEventHandler) {
    const handlers = this.listeners.get(event) ?? new Set<LocalClientEventHandler>();
    handlers.add(handler);
    this.listeners.set(event, handlers);
    return this;
  }

  public emit(event: string, ...args: any[]) {
    this.serverSocket?.receiveFromClient(event, ...args);
    return this;
  }

  public disconnect() {
    if (!this.connected) {
      return this;
    }

    this.connected = false;
    this.serverSocket?.forceDisconnect();
    this.dispatch('disconnect');
    return this;
  }

  public receiveFromServer(event: string, ...args: any[]) {
    this.dispatch(event, ...args);
    return this;
  }

  public dispatch(event: string, ...args: any[]) {
    const handlers = this.listeners.get(event);
    if (!handlers) {
      return;
    }

    for (const handler of handlers) {
      handler(...args);
    }
  }
}

class LocalBroadcastChannel {
  constructor(private readonly sockets: Set<LocalServerSocket>) {}

  public compress(_enabled: boolean) {
    return this;
  }

  public get volatile() {
    return this;
  }

  public emit(event: string, ...args: any[]) {
    for (const socket of this.sockets) {
      socket.emit(event, ...args);
    }
    return this;
  }
}

class LocalServerTransport {
  private readonly rooms = new Map<string, Set<LocalServerSocket>>();

  public addSocket(roomCode: string, socket: LocalServerSocket) {
    const sockets = this.rooms.get(roomCode) ?? new Set<LocalServerSocket>();
    sockets.add(socket);
    this.rooms.set(roomCode, sockets);
  }

  public removeSocket(roomCode: string, socket: LocalServerSocket) {
    const sockets = this.rooms.get(roomCode);
    if (!sockets) {
      return;
    }
    sockets.delete(socket);
    if (sockets.size === 0) {
      this.rooms.delete(roomCode);
    }
  }

  public to(roomCode: string) {
    return new LocalBroadcastChannel(this.rooms.get(roomCode) ?? new Set<LocalServerSocket>());
  }
}

class LocalServerSocket {
  public readonly data: Record<string, unknown> = {};
  public readonly handshake: { auth: Record<string, unknown> };
  private readonly serverListeners = new Map<string, Set<LocalServerEventHandler>>();
  private joinedRoomCode: string | null = null;

  constructor(
    private readonly server: LocalServerTransport,
    private readonly clientSocket: LocalClientSocket,
    public readonly id: string,
    roomCode: string,
    displayName: string,
    authUserId?: string,
    authEmail?: string,
  ) {
    this.handshake = {
      auth: {
        roomCode,
        displayName,
      },
    };
    if (authUserId) {
      this.data.authUserId = authUserId;
    }
    if (authEmail) {
      this.data.authEmail = authEmail;
    }
    this.clientSocket.bindServerSocket(this);
  }

  public join(roomCode: string) {
    if (this.joinedRoomCode === roomCode) {
      return;
    }

    if (this.joinedRoomCode) {
      this.server.removeSocket(this.joinedRoomCode, this);
    }
    this.joinedRoomCode = roomCode;
    this.server.addSocket(roomCode, this);
  }

  public on(event: string, handler: LocalServerEventHandler) {
    const handlers = this.serverListeners.get(event) ?? new Set<LocalServerEventHandler>();
    handlers.add(handler);
    this.serverListeners.set(event, handlers);
    return this;
  }

  public emit(event: string, ...args: any[]) {
    this.clientSocket.receiveFromServer(event, ...args);
    return this;
  }

  public compress(_enabled: boolean) {
    return this;
  }

  public disconnect(_close?: boolean) {
    this.forceDisconnect();
    return this;
  }

  public receiveFromClient(event: string, ...args: any[]) {
    const handlers = this.serverListeners.get(event);
    if (!handlers) {
      return;
    }

    for (const handler of handlers) {
      handler(...args);
    }
  }

  public forceDisconnect() {
    if (this.joinedRoomCode) {
      this.server.removeSocket(this.joinedRoomCode, this);
    }
    this.receiveFromClient('disconnect');
  }
}

const TICK_RATE = 60;
const TICK_DT = 1 / TICK_RATE;
const DEFAULT_MAP_INDEX = LEVEL_1_MAP_INDEX;
const AIRSTRIKE_PICKUP_RADIUS = 40;
const AIRSTRIKE_BEACON_TRIGGER_TIME = 1.1;
const AIRSTRIKE_BEACON_RADIUS = 360;
const AIRSTRIKE_BEACON_THROW_TIME = 0.55;
const AIRSTRIKE_BEACON_GRAVITY = 1800;
const AIRSTRIKE_BOSS_DAMAGE_RATIO = 0.15;
const PREDATOR_STRIKE_PICKUP_RADIUS = 42;
const PREDATOR_STRIKE_DROP_CHANCE = 0.02;
const PREDATOR_STRIKE_RADIUS = 260;
const PREDATOR_STRIKE_MAX_TARGETS = 2;
const PREDATOR_IMPACT_DELAY_MS = 180;
const PREDATOR_IMPACT_STUN_MS = 1120;
const LEVEL_TRANSITION_DURATION_MS = 2500;
const PREDATOR_BOSS_DAMAGE_RATIO = 0.15;
const PLAYER_SHOOT_COOLDOWN = 0.5;
const RAPID_FIRE_MULTIPLIER = 1.7;
const RAPID_FIRE_DURATION = 12;
const SCOPED_RIFLE_FIRE_RATE_MULTIPLIER = 4;
const SCOPED_RIFLE_SHOT_LIMIT = 120;
const AIRCRAFT_PICKUP_RADIUS = 58;
const AIRCRAFT_DROP_CHANCE = 0.015;
const TRUMP_COIN_PICKUP_RADIUS = 30;
const AIRCRAFT_DURATION = 20;
const AIRCRAFT_CANNON_COOLDOWN = 0.15;
const AIRCRAFT_CANNON_BULLET_SPEED = 588;
const AIRCRAFT_MISSILE_COOLDOWN = 3;
const AIRCRAFT_MISSILE_SPEED = 616;
const AIRCRAFT_MISSILE_LIFE = 4.8;
const AIRCRAFT_MISSILE_DAMAGE = 35;
const AIRCRAFT_MISSILE_BOSS_DAMAGE = 20;
const AIRCRAFT_MISSILE_TURN_SPEED = 0.58;
const AIRCRAFT_SAFE_SNAP_STEP = 8;
const AIRCRAFT_SAFE_SNAP_ATTEMPTS = 18;
const SCOPED_RIFLE_BULLET_SPEED = 480;
const HEALTH_PICKUP_HEAL = 35;
const HAZARD_DAMAGE = 45;
const HAZARD_HIT_COOLDOWN = 0.85;
const VENEZUELA_TRAP_AURA_RADIUS = 58;
const VENEZUELA_TRAP_TRIGGER_RADIUS = 34;
const VENEZUELA_TRAP_AURA_DAMAGE = 48;
const VENEZUELA_TRAP_HIT_COOLDOWN = 0.72;
const VENEZUELA_TRAP_TRIGGER_DURATION = 1.82;
const DEFAULT_AIRSTRIKE_VIDEO_DURATION_MS = 11200;
const DEFAULT_LEVEL2_INTRO_VIDEO_DURATION_MS = 64040;
const DEFAULT_LEVEL3_INTRO_VIDEO_DURATION_MS = 5376;
const DEFAULT_PREDATOR_EXPLOSION_DURATION_MS = 8000;
const BOSS_MAX_HEALTH = 450;
const BOSS_TRIGGER_DISTANCE = 920;
const BOSS_PISTOL_BURST_DURATION = 0.34;
const BOSS_DESIGNATOR_DURATION = 1.02;
const BOSS_BARRAGE_RECOVERY = 0.84;
const BOSS_BARRAGE_SHOT_INTERVAL = 0.16;
const JETPLANE_SPAWN_INTERVAL = 4.2;
const JETPLANE_ACTIVE_LIMIT = 2;
const JETPLANE_SPAWN_DISTANCE = 1500;
const JETPLANE_RETIRE_DISTANCE = 2200;
const JETPLANE_ALTITUDE_ABOVE_GROUND = 320;
const JETPLANE_HORIZONTAL_SPEED = 378;
const JETPLANE_VERTICAL_SPEED = 210;
const JETPLANE_ROCKET_SPEED = 840;
const LAUNCHER_ROCKET_SPEED = 714;
const ENEMY_SCREEN_FIRE_RANGE_X = 920;
const ENEMY_SCREEN_FIRE_RANGE_Y = 520;
const ARCTIC_FISH_MISSILE_LAUNCH_DELAY = 0.48;
const ARCTIC_FISH_MISSILE_SPLIT_TIME = 0.92;
const ARCTIC_FISH_MISSILE_SPEED = 693;
const ARCTIC_FISH_MISSILE_TURN_SPEED = 0.18;
const ARCTIC_FISH_MISSILE_LIFE = 4.2;
const ARCTIC_FISH_MINI_MISSILE_SPEED = 630;
const ARCTIC_FISH_MINI_MISSILE_TURN_SPEED = 2.4;
const ARCTIC_FISH_MINI_MISSILE_LIFE = 3.2;
const ARCTIC_FISH_MINI_MISSILE_SPREAD = 0.54;
const PRETZEL_BOMB_DAMAGE = 80;
const PRETZEL_BOMB_FUSE_SECONDS = 5;
const PRETZEL_BOMB_LIFE = 8.6;
const PRETZEL_BOMB_GRAVITY = 960;
const PRETZEL_BOMB_EXPLOSION_RADIUS = 210;
const PRETZEL_BOMB_GROUND_OFFSET = 18;
const PRETZEL_BOMB_TRAVEL_TIME = 0.9;
const PRETZEL_BOMB_DETONATION_DURATION = 1.25;
const PRETZEL_BOMB_EXPLOSION_DAMAGE_DELAY = 0.62;
const ICE_TRAP_LIFE = 6;
const ICE_TRAP_FOLLOW_SPEED = 255;
const ICE_TRAP_FREEZE_DURATION = 1.8;
const ICE_TRAP_RECOVERY_COOLDOWN = 1.25;
const BEAR_RIDER_SHOT_RANGE = 560;
const BEAR_RIDER_LANCER_RANGE = 360;
const BEAR_RIDER_SHOOT_COOLDOWN = 0.72;
const BEAR_RIDER_BURST_COOLDOWN = 10;
const BEAR_RIDER_BURST_SPREAD = 0.34;
const BEAR_RIDER_SEPARATION_DISTANCE = 112;
const BEAR_RIDER_JUMP_VELOCITY = -736;
const BOSS_SUMMONED_LAUNCHER_LIMIT = 2;
const PLAYER_BASE_MAX_HEALTH = 100;
const GUARDIAN_SHELL_BASE_DURATION = 4.5;
const GUARDIAN_SHELL_BASE_STRENGTH = 35;
const GUARDIAN_SHELL_STRENGTH_PER_RANK = 18;
const EMBER_SHOT_BASE_DURATION = 7;
const FROST_BOLT_BASE_DURATION = 7;
const TIME_BUBBLE_BASE_DURATION = 5.5;
const TIME_BUBBLE_RADIUS = 210;
const TIME_BUBBLE_SLOW_FACTOR = 0.42;
const TIME_BUBBLE_TICK_DAMAGE = 4;
const TIME_BUBBLE_TICK_INTERVAL = 0.5;
const OVERCHARGE_NOVA_RADIUS = 280;
const OVERCHARGE_NOVA_DAMAGE = 38;
const CHAIN_SPARK_DAMAGE = 12;
const CHAIN_SPARK_RADIUS = 210;
const CHAIN_SPARK_CHANCE = 0.22;
const PHOENIX_PACT_REVIVE_RATIO = 0.38;
const PHOENIX_PACT_COOLDOWN_SECONDS = 75;
const BURN_TICK_DAMAGE = 3;
const BURN_TICK_INTERVAL = 0.5;
const BURN_DURATION = 3.4;
const SLOW_DURATION = 2.6;
const ONLINE_STATE_BROADCAST_INTERVAL_MS = 1000 / 30;
const SOLO_STATE_BROADCAST_INTERVAL_MS = 1000 / 60;
const ONLINE_STATE_CHECKPOINT_INTERVAL_MS = 1000;
const SOLO_STATE_CHECKPOINT_INTERVAL_MS = 500;
const PROGRESSION_STATE_BROADCAST_INTERVAL_MS = 1000;
const PROGRESSION_STATE_HEARTBEAT_INTERVAL_MS = 4000;
const PERSISTENCE_FLUSH_INTERVAL_MS = 30_000;
const RECONNECT_GRACE_WINDOW_MS = 15_000;
const DEBUG_FEATURES_ENABLED = areDebugToolsEnabled();

type PickupSpawnConfig = {
  id?: string;
  type: PickupType;
  radius: number;
  amount?: number;
};

const PICKUP_DROP_TABLE: ReadonlyArray<PickupSpawnConfig & { chance: number }> = [
  { type: 'airstrike', chance: 0.06, radius: AIRSTRIKE_PICKUP_RADIUS },
  { type: 'predatorStrike', chance: PREDATOR_STRIKE_DROP_CHANCE, radius: PREDATOR_STRIKE_PICKUP_RADIUS },
  { type: 'health', chance: 0.08, radius: 36 },
  { type: 'rapidFire', chance: 0.07, radius: 38 },
  { type: 'scopedRifle', chance: 0.02, radius: 44 },
  { type: 'aircraft', chance: AIRCRAFT_DROP_CHANCE, radius: AIRCRAFT_PICKUP_RADIUS },
  { type: 'trumpCoin', chance: TRUMP_COIN_DROP_CHANCE, radius: TRUMP_COIN_PICKUP_RADIUS },
];

function sanitizeDisplayName(value: unknown) {
  if (typeof value !== 'string') {
    return 'IranRunner';
  }

  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, 18) : 'IranRunner';
}

function loadAirstrikeVideoConfig() {
  return {
    videoUrl: '/video/bombplaneairstrikeeffcet.mp4',
    durationMs: DEFAULT_AIRSTRIKE_VIDEO_DURATION_MS,
  };
}

const AIRSTRIKE_VIDEO_CONFIG = loadAirstrikeVideoConfig();

function loadLevelIntroVideoConfig(metadataFileName: string, fallbackVideoUrl: string, fallbackDurationMs: number) {
  void metadataFileName;
  return {
    videoUrl: fallbackVideoUrl,
    durationMs: fallbackDurationMs,
  };
}

const LEVEL_INTRO_VIDEO_CONFIGS = {
  '2': loadLevelIntroVideoConfig('level2-intro-video-meta.json', '/video/level2introdanishgreenland.mp4', DEFAULT_LEVEL2_INTRO_VIDEO_DURATION_MS),
  '3': loadLevelIntroVideoConfig('level3-intro-video-meta.json', '/video/level3-intro.mp4', DEFAULT_LEVEL3_INTRO_VIDEO_DURATION_MS),
} as const;

function getLevelIntroVideoConfig(levelId: string) {
  return LEVEL_INTRO_VIDEO_CONFIGS[levelId as keyof typeof LEVEL_INTRO_VIDEO_CONFIGS] ?? null;
}

function loadPredatorExplosionConfig() {
  return {
    durationMs: DEFAULT_PREDATOR_EXPLOSION_DURATION_MS,
  };
}

const PREDATOR_EXPLOSION_CONFIG = loadPredatorExplosionConfig();

export class LocalSoloRuntime {
  private io: LocalServerTransport;
  private roomCode: string;
  private mode: SessionMode;
  private currentLevelId: string;
  private currentLevelLabel: string;
  private currentLevelAuthoring: LevelAuthoring;
  private currentTheme: LevelTheme;
  private currentOperationTitle: string;
  private currentSurfaceZones: ReturnType<typeof getLevelSurfaceZones>;
  private state: GameState;
  private inputs: Record<string, PlayerInput> = {};
  private colliders: ReturnType<typeof getMapColliders>;
  private spawnPoints: ReturnType<typeof getSpawnPoints>;
  private intervalId: NodeJS.Timeout | null = null;
  private customMapLayout: number[][] | null = null;
  private selectedGreenlandLauncherIds: Set<string> | null = null;
  private destroyedHazardIds = new Set<string>();
  private barricadeTrapCooldowns = new Map<string, number>();
  private dashHitRegistry: Record<string, Set<string>> = {};
  private pauseTimeoutId: NodeJS.Timeout | null = null;
  private levelTransitionTimeoutId: NodeJS.Timeout | null = null;
  private predatorSessionTimeoutIds: NodeJS.Timeout[] = [];
  private predatorExplosionTimeoutIds: NodeJS.Timeout[] = [];
  private jetSpawnTimer = JETPLANE_SPAWN_INTERVAL * 0.55;
  private nextJetSpawnDirection: -1 | 1 = 1;
  private jetSpawnPatternIndex = 0;
  private readonly playerPersistedState = new Map<string, PersistedPlayerState>();
  private readonly playerSocketRefs = new Map<string, LocalServerSocket>();
  private readonly socketPlayerIds = new Map<string, string>();
  private readonly playerAuthUserIds = new Map<string, string>();
  private readonly playerAuthEmails = new Map<string, string>();
  private readonly playerAbilityInputState = new Map<string, [boolean, boolean, boolean, boolean, boolean, boolean]>();
  private readonly awardedLevelClearKeys = new Set<string>();
  private readonly dirtyPersistedPlayerIds = new Set<string>();
  private readonly reconnectTimeoutIds = new Map<string, NodeJS.Timeout>();
  private readonly reconnectCounts = new Map<string, number>();
  private readonly playerLastInputAt = new Map<string, number>();
  private readonly lastProgressionStateSignatures = new Map<string, string>();
  private readonly lastProgressionStateSentAt = new Map<string, number>();
  private readonly lastPlayerRuntimeSignatures = new Map<string, string>();
  private readonly lastBulletRuntimeSignatures = new Map<string, string>();
  private readonly lastEnemyRuntimeSignatures = new Map<string, string>();
  private readonly metaVersions: RealtimeMetaVersions = {
    pickups: 0,
    hazards: 0,
    predator: 0,
    meta: 0,
  };
  private lastPickupsSignature = '';
  private lastHazardsSignature = '';
  private lastPredatorSignature = '';
  private lastMetaSignature = '';
  private lastStateBroadcastAt = 0;
  private lastCheckpointBroadcastAt = 0;
  private lastProgressionStateBroadcastAt = 0;
  private lastPersistenceFlushAt = 0;
  private lastSuccessfulBroadcastAt = 0;
  private snapshotSeq = 0;
  private readonly createdAt = Date.now();
  private isDraining = false;
  private drainReason: string | null = null;

  private readonly localClientSocket: LocalClientSocket;
  private readonly localServerSocket: LocalServerSocket;
  private shouldPlayLevelIntroOnStart: boolean;

  constructor(options: {
    levelId?: string;
    displayName?: string;
    authUserId?: string;
    authEmail?: string;
    playLevelIntroOnStart?: boolean;
  }) {
    const levelId = options.levelId ?? '1';
    const displayName = sanitizeDisplayName(options.displayName ?? readPlayerProfile().displayName);
    this.io = new LocalServerTransport();
    this.roomCode = 'LOCAL-SOLO';
    this.mode = 'single';
    this.localClientSocket = new LocalClientSocket();
    this.localServerSocket = new LocalServerSocket(
      this.io,
      this.localClientSocket,
      'local-solo-server-socket',
      this.roomCode,
      displayName,
      options.authUserId,
      options.authEmail,
    );
    this.shouldPlayLevelIntroOnStart = Boolean(options.playLevelIntroOnStart);
    this.currentLevelId = levelId;
    this.currentLevelLabel = listLocalLevels().find((entry) => entry.id === levelId)?.label ?? `Level ${levelId}`;
    this.currentLevelAuthoring = cloneLevelAuthoring(getLocalLevelAuthoring(levelId));
    this.currentTheme = this.currentLevelAuthoring.theme;
    this.currentOperationTitle = this.currentLevelAuthoring.operationTitle;
    this.currentSurfaceZones = getLevelSurfaceZones(DEFAULT_MAP_INDEX, undefined, this.currentLevelAuthoring);
    this.colliders = getMapColliders(DEFAULT_MAP_INDEX, undefined, this.currentLevelAuthoring);
    this.spawnPoints = getSpawnPoints(DEFAULT_MAP_INDEX, undefined, this.currentLevelAuthoring);
    this.state = {
      players: {},
      bullets: {},
      enemies: {},
      pickups: {},
      hazards: getMovingHazards(DEFAULT_MAP_INDEX, 0, undefined, this.currentLevelAuthoring),
      airstrikeBeacon: null,
      predatorSession: null,
      predatorExplosions: {},
      state: 'LOBBY',
      timer: 0,
      levelId: this.currentLevelId,
      levelLabel: this.currentLevelLabel,
      operationTitle: this.currentOperationTitle,
      theme: this.currentTheme,
      mapIndex: DEFAULT_MAP_INDEX,
      bossSpawned: false,
      bossDefeated: false,
      pausedReason: null,
      transition: null,
    };
    this.state.hazards = this.buildMovingHazards(0, {});
    const playerId = this.getStablePlayerId(this.localServerSocket);
    this.playerPersistedState.set(playerId, {
      progression: readPlayerProgression(),
      talentRanks: readTalentRanks(),
      abilityLoadout: readPlayerAbilityLoadout(),
      uiPreferences: readPlayerUiPreferences(),
      campaignProgress: readCampaignProgress(),
    });
  }

  public getPlayerCount() {
    return Object.keys(this.state.players).length;
  }

  public getCapacity() {
    return 2;
  }

  public getLevelAuthoringSnapshot() {
    return cloneLevelAuthoring(this.currentLevelAuthoring);
  }

  public getLevelId() {
    return this.currentLevelId;
  }

  public getLevelLabel() {
    return this.currentLevelLabel;
  }

  public getCurrentTheme() {
    return this.currentTheme;
  }

  public getCurrentOperationTitle() {
    return this.currentOperationTitle;
  }

  public getClientSocket() {
    return this.localClientSocket;
  }

  private isSoloRoom() {
    return this.mode === 'single';
  }

  private getStateBroadcastIntervalMs() {
    return this.isSoloRoom() ? SOLO_STATE_BROADCAST_INTERVAL_MS : ONLINE_STATE_BROADCAST_INTERVAL_MS;
  }

  private getStateCheckpointIntervalMs() {
    return this.isSoloRoom() ? SOLO_STATE_CHECKPOINT_INTERVAL_MS : ONLINE_STATE_CHECKPOINT_INTERVAL_MS;
  }

  private markPersistedPlayerStateDirty(playerId: string) {
    if (this.playerAuthUserIds.has(playerId)) {
      this.dirtyPersistedPlayerIds.add(playerId);
    }
  }

  private async flushDirtyPlayerStates(playerIds?: Iterable<string>) {
    const pendingIds = Array.from(new Set(playerIds ? Array.from(playerIds) : Array.from(this.dirtyPersistedPlayerIds)))
      .filter((playerId) => this.dirtyPersistedPlayerIds.has(playerId) || this.playerAuthUserIds.has(playerId));
    if (pendingIds.length === 0) {
      return;
    }

    await Promise.all(pendingIds.map(async (playerId) => {
      await this.persistPlayerState(playerId);
    }));
    this.lastPersistenceFlushAt = Date.now();
  }

  public isInDrainMode() {
    return this.isDraining;
  }

  public beginDrain(reason: string) {
    this.isDraining = true;
    this.drainReason = reason;
    this.emitToRoom('serverDraining', {
      reason,
      message: 'Server update in progress. New joins are temporarily paused while active runs drain safely.',
    });
  }

  public getRuntimeDiagnostics(now: number = Date.now()) {
    const lastInputAgeByPlayerMs = Object.fromEntries(
      Object.keys(this.state.players).map((playerId) => [
        playerId,
        this.playerLastInputAt.has(playerId)
          ? Math.max(0, now - (this.playerLastInputAt.get(playerId) ?? now))
          : null,
      ]),
    );
    const authLookupLatencyByPlayerMs = Object.fromEntries(
      Object.keys(this.state.players).map((playerId) => [
        playerId,
        Number.isFinite(this.playerSocketRefs.get(playerId)?.data?.authLookupLatencyMs)
          ? Number(this.playerSocketRefs.get(playerId)?.data?.authLookupLatencyMs)
          : null,
      ]),
    );

    return {
      levelId: this.currentLevelId,
      levelLabel: this.currentLevelLabel,
      theme: this.currentTheme,
      operationTitle: this.currentOperationTitle,
      ageMs: Math.max(0, now - this.createdAt),
      lastBroadcastAgeMs: this.lastSuccessfulBroadcastAt > 0 ? Math.max(0, now - this.lastSuccessfulBroadcastAt) : null,
      lastInputAgeByPlayerMs,
      authLookupLatencyByPlayerMs,
      reconnectCount: Array.from(this.reconnectCounts.values()).reduce((sum, value) => sum + value, 0),
      draining: this.isDraining,
      drainReason: this.drainReason,
    };
  }

  private loadLevelData(levelId: string) {
    const summary = listLocalLevels().find((entry) => entry.id === levelId);
    const levelLabel = summary?.label ?? `Level ${levelId}`;
    const levelAuthoring = cloneLevelAuthoring(getLocalLevelAuthoring(levelId));
    return {
      levelId,
      levelLabel,
      levelAuthoring,
      theme: levelAuthoring.theme,
      operationTitle: levelAuthoring.operationTitle,
    };
  }

  private applyLevelData(levelId: string) {
    const loaded = this.loadLevelData(levelId);
    this.currentLevelId = loaded.levelId;
    this.currentLevelLabel = loaded.levelLabel;
    this.currentLevelAuthoring = loaded.levelAuthoring;
    this.currentTheme = loaded.theme;
    this.currentOperationTitle = loaded.operationTitle;
    this.currentSurfaceZones = getLevelSurfaceZones(DEFAULT_MAP_INDEX, undefined, this.currentLevelAuthoring);
    this.selectedGreenlandLauncherIds = null;
    this.destroyedHazardIds.clear();
    this.barricadeTrapCooldowns.clear();
    this.awardedLevelClearKeys.clear();
    this.state.levelId = this.currentLevelId;
    this.state.levelLabel = this.currentLevelLabel;
    this.state.theme = this.currentTheme;
    this.state.operationTitle = this.currentOperationTitle;
    this.state.mapIndex = DEFAULT_MAP_INDEX;
    this.customMapLayout = null;
    this.colliders = getMapColliders(DEFAULT_MAP_INDEX, undefined, this.currentLevelAuthoring);
    this.spawnPoints = getSpawnPoints(DEFAULT_MAP_INDEX, undefined, this.currentLevelAuthoring);
    this.state.hazards = this.buildMovingHazards(0, {});
  }

  private preparePlayersForLevelLoad() {
    Object.keys(this.state.players).forEach((id, index) => {
      const player = this.state.players[id];
      const persistedState = this.getPersistedPlayerState(id);
      const spawn = this.getSpawnForSlot(index);
      player.position = { ...spawn };
      player.velocity = { x: 0, y: 0 };
      player.finished = false;
      player.health = player.maxHealth;
      player.shootCooldown = 0;
      player.dashTimer = 0;
      player.dashCooldown = 0;
      player.airDashesLeft = 1;
      player.airComboPrimed = false;
      player.airComboGranted = false;
      player.isGrounded = false;
      player.isWallSliding = false;
      player.wallDirection = 0;
      player.lastJumpInput = false;
      player.lastDashInput = false;
      player.jumpsLeft = 1;
      player.isDead = false;
      player.lastAirstrikeInput = false;
      player.fireRateMultiplier = 1;
      player.fireRateBuffTimer = 0;
      player.weaponType = 'default';
      player.scopedRifleShotsRemaining = 0;
      player.aircraftTimer = 0;
      player.aircraftMissileCooldown = 0;
      player.hazardHitCooldown = 0;
      player.freezeTimer = 0;
      player.guardianShellTimer = 0;
      player.guardianShellStrength = 0;
      player.guardianShellCooldown = 0;
      player.emberShotTimer = 0;
      player.emberShotCooldown = 0;
      player.frostBoltTimer = 0;
      player.frostBoltCooldown = 0;
      player.timeBubbleTimer = 0;
      player.timeBubbleCooldown = 0;
      player.novaPulseTimer = 0;
      player.overchargeNovaCooldown = 0;
      player.phoenixPactCooldown = 0;
      player.phoenixPactReady = deriveTalentStats(persistedState.talentRanks).phoenixPactReady;
      this.applyDerivedTalentStatsToPlayer(player, persistedState);
      this.playerAbilityInputState.set(id, [false, false, false, false, false, false]);
    });
  }

  private clearLevelCombatState(options?: { preserveTransition?: boolean; preserveBossFlags?: boolean }) {
    this.state.bullets = {};
    this.state.enemies = {};
    this.state.pickups = {};
    this.state.airstrikeBeacon = null;
    this.state.predatorSession = null;
    this.state.predatorExplosions = {};
    this.state.pausedReason = null;
    if (!options?.preserveTransition) {
      this.state.transition = null;
    }
    if (!options?.preserveBossFlags) {
      this.state.bossSpawned = false;
      this.state.bossDefeated = false;
    }
    this.dashHitRegistry = {};
    this.destroyedHazardIds.clear();
    this.barricadeTrapCooldowns.clear();
    this.jetSpawnTimer = JETPLANE_SPAWN_INTERVAL * 0.55;
    this.nextJetSpawnDirection = 1;
    this.jetSpawnPatternIndex = 0;
    this.awardedLevelClearKeys.clear();
    if (this.pauseTimeoutId) {
      clearTimeout(this.pauseTimeoutId);
      this.pauseTimeoutId = null;
    }
    if (this.levelTransitionTimeoutId) {
      clearTimeout(this.levelTransitionTimeoutId);
      this.levelTransitionTimeoutId = null;
    }
    this.clearPredatorSessionTimeouts();
    this.clearPredatorExplosionTimeouts();
    for (const timeoutId of this.reconnectTimeoutIds.values()) {
      clearTimeout(timeoutId);
    }
    this.reconnectTimeoutIds.clear();
  }

  private startLevelTransition(nextLevelId: string) {
    if (this.state.transition) {
      return;
    }

    const nextLevelSummary = listLocalLevels().find((entry) => entry.id === nextLevelId);
    const nextLevelLabel = nextLevelSummary?.label ?? `Level ${nextLevelId}`;
    try {
      this.loadLevelData(nextLevelId);
    } catch (error) {
      console.error(`[solo] Unable to prepare level transition to ${nextLevelId}:`, error);
      this.localClientSocket.receiveFromServer(
        'roomError',
        `Unable to deploy to ${nextLevelLabel} right now. Returning to the deployment console.`,
      );
      return;
    }
    const transitionEndsAt = Date.now() + LEVEL_TRANSITION_DURATION_MS;
    this.state.transition = {
      phase: 'levelTransition',
      nextLevelId,
      nextLevelLabel,
      remainingSeconds: LEVEL_TRANSITION_DURATION_MS / 1000,
    };
    this.state.bossDefeated = true;
    this.state.bossSpawned = true;
    this.clearLevelCombatState({ preserveTransition: true, preserveBossFlags: true });
    void this.flushDirtyPlayerStates(Object.keys(this.state.players));
    this.broadcastState();

    this.levelTransitionTimeoutId = setTimeout(() => {
      this.levelTransitionTimeoutId = null;
      try {
        this.applyLevelData(nextLevelId);
        this.state.timer = 0;
        this.clearLevelCombatState();
        this.preparePlayersForLevelLoad();
        this.spawnAuthoredEnemies();
        this.state.state = 'PLAYING';
        const introConfig = getLevelIntroVideoConfig(nextLevelId);
        if (introConfig) {
          this.state.pausedReason = 'levelIntro';
        }
        const snapshotSeq = ++this.snapshotSeq;
        const serverTimeMs = Date.now();
        this.emitToRoom('gameReset', this.buildCheckpointPayload(snapshotSeq, serverTimeMs, undefined, true));
        if (introConfig) {
          this.startLevelIntroCinematic(nextLevelId);
        }
        this.broadcastState();
      } catch (error) {
        console.error(`[solo] Failed to complete level transition to ${nextLevelId}:`, error);
        this.state.state = 'LOBBY';
        this.state.timer = 0;
        this.clearLevelCombatState();
        this.localClientSocket.receiveFromServer(
          'roomError',
          `Unable to deploy to ${nextLevelLabel} right now. Returning to the deployment console.`,
        );
      }
    }, LEVEL_TRANSITION_DURATION_MS);

    const syncTransitionState = () => {
      if (!this.state.transition) {
        return;
      }

      const remainingSeconds = Math.max(0, (transitionEndsAt - Date.now()) / 1000);
      this.state.transition.remainingSeconds = remainingSeconds;
    };

    syncTransitionState();
  }

  private getSpawnForSlot(slotIndex: number) {
    const baseSpawn = this.spawnPoints[slotIndex % Math.max(1, this.spawnPoints.length)] || { x: 100, y: 100 };
    return {
      x: baseSpawn.x + slotIndex * (PLAYER_SIZE.width + 28),
      y: baseSpawn.y,
    };
  }

  private createDefaultInputState(seq: number = 0): PlayerInput {
    return {
      seq,
      up: false,
      down: false,
      left: false,
      right: false,
      jump: false,
      dash: false,
      shoot: false,
      useAirstrike: false,
      ability1: false,
      ability2: false,
      ability3: false,
      ability4: false,
      ability5: false,
      ability6: false,
      aimX: NaN,
      aimY: NaN,
    };
  }

  private getStablePlayerId(socket: LocalServerSocket) {
    const authUserId = typeof socket.data.authUserId === 'string' ? socket.data.authUserId.trim() : '';
    if (authUserId) {
      return `user:${authUserId}`;
    }

    return `guest:${socket.id}`;
  }

  private clearReconnectTimer(playerId: string) {
    const timeoutId = this.reconnectTimeoutIds.get(playerId);
    if (!timeoutId) {
      return;
    }

    clearTimeout(timeoutId);
    this.reconnectTimeoutIds.delete(playerId);
  }

  private trackSocketForPlayer(socket: LocalServerSocket, playerId: string) {
    this.socketPlayerIds.set(socket.id, playerId);
    this.playerSocketRefs.set(playerId, socket);
  }

  private attachSocketHandlers(socket: LocalServerSocket, playerId: string) {
    socket.on('input', (input: PlayerInput) => {
      this.inputs[playerId] = input;
      this.playerLastInputAt.set(playerId, Date.now());
    });

    socket.on('setDebugOptions', (nextDebugOptions: Partial<DebugOptions>) => {
      if (!this.canPlayerUseDebugTools(playerId)) {
        return;
      }

      this.setPlayerDebugOptions(playerId, nextDebugOptions);
      this.broadcastState();
    });

    socket.on('setDisplayName', (nextDisplayName: string) => {
      const player = this.state.players[playerId];
      if (!player) {
        return;
      }

      player.displayName = sanitizeDisplayName(nextDisplayName);
      this.broadcastState();
    });

    socket.on('setCustomMap', (layout: number[][]) => {
      if (process.env.NODE_ENV === 'production') {
        return;
      }
      this.customMapLayout = layout;
      this.state.mapIndex = -1;
      this.resetGame(-1, layout);
    });

    socket.on('activatePredatorStrike', () => {
      this.activatePredatorStrike(playerId);
    });

    socket.on('predatorAim', (payload: { cursorWorld?: Vector2; cameraCenter?: Vector2 }) => {
      this.updatePredatorAim(playerId, payload);
    });

    socket.on('predatorConfirm', () => {
      this.confirmPredatorStrikeTarget(playerId);
    });

    socket.on('predatorUndo', () => {
      this.undoPredatorStrikeTarget(playerId);
    });

    socket.on('predatorCancel', () => {
      this.cancelPredatorStrike(playerId, true);
    });

    socket.on('requestResync', () => {
      this.emitStateUpdateToSocket(socket, playerId);
    });

    socket.on('skipLevelIntro', () => {
      this.finishLevelIntroCinematic();
    });

    socket.on('disconnect', () => {
      this.handleSocketDisconnect(socket.id);
    });
  }

  private createDefaultPlayerState(playerId: string, displayName: string, spawn: Vector2, playerSlot: number, persistedState: PersistedPlayerState): PlayerState {
    const player: PlayerState = {
      id: playerId,
      displayName,
      position: { ...spawn },
      velocity: { x: 0, y: 0 },
      isGrounded: false,
      isWallSliding: false,
      wallDirection: 0,
      dashTimer: 0,
      dashCooldown: 0,
      airDashesLeft: 1,
      airComboPrimed: false,
      airComboGranted: false,
      color: '#' + Math.floor(Math.random() * 16777215).toString(16),
      score: 0,
      finished: false,
      lastProcessedSeq: 0,
      facingRight: true,
      shootCooldown: 0,
      health: PLAYER_BASE_MAX_HEALTH,
      maxHealth: PLAYER_BASE_MAX_HEALTH,
      isDead: false,
      jumpsLeft: 1,
      lastJumpInput: false,
      lastDashInput: false,
      lastAirstrikeInput: false,
      airstrikeCharges: 1,
      predatorStrikeCharges: DEBUG_FEATURES_ENABLED ? 1 : 0,
      fireRateMultiplier: 1,
      fireRateBuffTimer: 0,
      weaponType: 'default',
      scopedRifleShotsRemaining: 0,
      aircraftTimer: 0,
      aircraftMissileCooldown: 0,
      hazardHitCooldown: 0,
      freezeTimer: 0,
      moveSpeedMultiplier: 1,
      jumpForceMultiplier: 1,
      extraJumpCount: 1,
      talentFireRateMultiplier: 1,
      projectileSpeedMultiplier: 1,
      critChance: 0,
      cooldownRecoveryMultiplier: 1,
      lifestealOnHit: 0,
      berserkThreshold: 0.35,
      berserkFireRateMultiplier: 1,
      dashCooldownMultiplier: 1,
      dashStrikeMultiplier: 1,
      guardianShellTimer: 0,
      guardianShellStrength: 0,
      guardianShellCooldown: 0,
      emberShotTimer: 0,
      emberShotCooldown: 0,
      frostBoltTimer: 0,
      frostBoltCooldown: 0,
      timeBubbleTimer: 0,
      timeBubbleCooldown: 0,
      novaPulseTimer: 0,
      overchargeNovaCooldown: 0,
      phoenixPactReady: false,
      phoenixPactCooldown: 0,
      characterType: 'iranrunner',
      debug: { ...DEFAULT_DEBUG_OPTIONS },
    };

    this.applyDerivedTalentStatsToPlayer(player, persistedState);
    player.health = player.maxHealth;
    player.jumpsLeft = Math.max(0, player.extraJumpCount);
    return player;
  }

  private applyDerivedTalentStatsToPlayer(player: PlayerState, persistedState: PersistedPlayerState) {
    const derived = deriveTalentStats(persistedState.talentRanks);
    const previousMaxHealth = Math.max(1, player.maxHealth || PLAYER_BASE_MAX_HEALTH);
    const previousHealthRatio = Math.max(0, Math.min(1, player.health / previousMaxHealth));
    player.maxHealth = PLAYER_BASE_MAX_HEALTH + derived.maxHealthBonus;
    player.health = Math.min(player.maxHealth, Math.max(1, Math.round(player.maxHealth * previousHealthRatio)));
    player.moveSpeedMultiplier = derived.moveSpeedMultiplier;
    player.jumpForceMultiplier = derived.jumpForceMultiplier;
    player.extraJumpCount = derived.extraJumps;
    player.talentFireRateMultiplier = derived.talentFireRateMultiplier;
    player.projectileSpeedMultiplier = derived.projectileSpeedMultiplier;
    player.critChance = derived.critChance;
    player.cooldownRecoveryMultiplier = derived.cooldownRecoveryMultiplier;
    player.lifestealOnHit = derived.lifestealOnHit;
    player.berserkThreshold = derived.berserkThreshold;
    player.berserkFireRateMultiplier = derived.berserkFireRateMultiplier;
    player.dashCooldownMultiplier = derived.dashCooldownMultiplier;
    player.dashStrikeMultiplier = derived.dashStrikeMultiplier;
    player.phoenixPactReady = derived.phoenixPactReady && player.phoenixPactCooldown <= 0;
    player.jumpsLeft = Math.max(0, player.extraJumpCount);
  }

  private buildAbilityRuntimeState(player: PlayerState, persistedState: PersistedPlayerState): PlayerProgressionState['abilityRuntime'] {
    const unlockedAbilities = deriveTalentStats(persistedState.talentRanks).unlockedAbilities;
    const equippedIds = new Set(
      persistedState.abilityLoadout.equippedAbilities
        .filter((slot) => slot.isEnabled && slot.abilityId)
        .map((slot) => slot.abilityId as AbilityId),
    );

    const runtime: PlayerProgressionState['abilityRuntime'] = {};
    const setRuntime = (abilityId: AbilityId, cooldownRemaining: number, activeSecondsRemaining: number, rank: number) => {
      runtime[abilityId] = {
        cooldownRemaining: Math.max(0, cooldownRemaining),
        cooldownSeconds: ABILITY_DEFINITIONS[abilityId].cooldownSeconds,
        unlocked: unlockedAbilities.includes(abilityId),
        equipped: equippedIds.has(abilityId),
        rank,
        activeSecondsRemaining: Math.max(0, activeSecondsRemaining),
      };
    };

    setRuntime('guardian_shell', player.guardianShellCooldown, player.guardianShellTimer, persistedState.talentRanks.guardian_shell ?? 0);
    setRuntime('ember_shot', player.emberShotCooldown, player.emberShotTimer, persistedState.talentRanks.ember_shot ?? 0);
    setRuntime('frost_bolt', player.frostBoltCooldown, player.frostBoltTimer, persistedState.talentRanks.frost_bolt ?? 0);
    setRuntime('time_bubble', player.timeBubbleCooldown, player.timeBubbleTimer, persistedState.talentRanks.time_bubble ?? 0);
    setRuntime('overcharge_nova', player.overchargeNovaCooldown, player.novaPulseTimer, persistedState.talentRanks.overcharge_nova ?? 0);

    return runtime;
  }

  private buildPlayerProgressionState(playerId: string): PlayerProgressionState | null {
    const persistedState = this.playerPersistedState.get(playerId);
    const player = this.state.players[playerId];
    if (!persistedState || !player) {
      return null;
    }

    return {
      progression: persistedState.progression,
      talentRanks: persistedState.talentRanks,
      abilityLoadout: persistedState.abilityLoadout,
      uiPreferences: persistedState.uiPreferences,
      abilityRuntime: this.buildAbilityRuntimeState(player, persistedState),
      campaignProgress: persistedState.campaignProgress,
    };
  }

  private getPersistedPlayerState(playerId: string): PersistedPlayerState {
    return this.playerPersistedState.get(playerId) ?? {
      progression: { ...DEFAULT_PLAYER_PROGRESSION },
      talentRanks: {},
      abilityLoadout: { ...DEFAULT_PLAYER_ABILITY_LOADOUT },
      uiPreferences: { ...DEFAULT_PLAYER_UI_PREFERENCES },
      campaignProgress: { unlockedLevelIds: ['1'], completedLevelIds: [] },
    };
  }

  private emitProgressionState(playerId: string, force: boolean = false) {
    const socket = this.playerSocketRefs.get(playerId);
    const progressionState = this.buildPlayerProgressionState(playerId);
    if (!socket || !progressionState) {
      return;
    }

    const signature = this.stringifySignature(progressionState);
    const now = Date.now();
    const lastSignature = this.lastProgressionStateSignatures.get(playerId);
    const lastSentAt = this.lastProgressionStateSentAt.get(playerId) ?? 0;
    if (!force && lastSignature === signature && now - lastSentAt < PROGRESSION_STATE_HEARTBEAT_INTERVAL_MS) {
      return;
    }

    this.lastProgressionStateSignatures.set(playerId, signature);
    this.lastProgressionStateSentAt.set(playerId, now);
    socket.emit('progressionState', progressionState);
  }

  private updatePersistedPlayerState(playerId: string, updater: (state: PersistedPlayerState) => PersistedPlayerState) {
    const current = this.playerPersistedState.get(playerId);
    if (!current) {
      return null;
    }

    const nextState = updater(current);
    this.playerPersistedState.set(playerId, nextState);
    this.markPersistedPlayerStateDirty(playerId);
    const player = this.state.players[playerId];
    if (player) {
      this.applyDerivedTalentStatsToPlayer(player, nextState);
    }
    this.emitProgressionState(playerId);
    return nextState;
  }

  private async persistPlayerState(playerId: string) {
    void this.playerPersistedState.get(playerId);
    this.dirtyPersistedPlayerIds.delete(playerId);
  }

  private awardXpToPlayer(playerId: string, amount: number) {
    if (amount <= 0) {
      return;
    }

    this.updatePersistedPlayerState(playerId, (persistedState) => {
      const gained = gainXp(persistedState.progression, amount);
      return {
        ...persistedState,
        progression: gained.progression,
      };
    });
  }

  private awardXpToActivePlayers(amount: number) {
    for (const [playerId, player] of Object.entries(this.state.players)) {
      if (player.isDead) {
        continue;
      }
      this.awardXpToPlayer(playerId, amount);
    }
  }

  private completeLevelForPlayer(playerId: string, currentLevelId: string, nextLevelId?: string) {
    const key = `${playerId}:${currentLevelId}`;
    if (this.awardedLevelClearKeys.has(key)) {
      return;
    }

    this.awardedLevelClearKeys.add(key);
    this.awardXpToPlayer(playerId, PROGRESSION_CONFIG.levelClearXp);
    this.updatePersistedPlayerState(playerId, (persistedState) => ({
      ...persistedState,
      campaignProgress: nextLevelId
        ? withUnlockedLevel(withCompletedLevel(persistedState.campaignProgress, currentLevelId), nextLevelId)
        : withCompletedLevel(persistedState.campaignProgress, currentLevelId),
    }));
  }

  private completeLevelForActivePlayers(currentLevelId: string, nextLevelId?: string) {
    for (const [playerId, player] of Object.entries(this.state.players)) {
      if (player.isDead) {
        continue;
      }
      this.completeLevelForPlayer(playerId, currentLevelId, nextLevelId);
    }
  }

  private getAbilitySlotIdForIndex(playerId: string, slotIndex: number) {
    const persistedState = this.playerPersistedState.get(playerId);
    if (!persistedState) {
      return null;
    }

    const slot = persistedState.abilityLoadout.equippedAbilities.find((entry) => entry.slotIndex === slotIndex);
    return slot && slot.isEnabled ? slot.abilityId : null;
  }

  private getAbilityCooldownSeconds(player: PlayerState, abilityId: AbilityId) {
    return ABILITY_DEFINITIONS[abilityId].cooldownSeconds / Math.max(0.25, player.cooldownRecoveryMultiplier || 1);
  }

  private tickPlayerAbilityState(player: PlayerState, persistedState: PersistedPlayerState) {
    const decrement = (value: number) => Math.max(0, value - TICK_DT);
    player.guardianShellTimer = decrement(player.guardianShellTimer);
    player.guardianShellCooldown = decrement(player.guardianShellCooldown);
    if (player.guardianShellTimer <= 0) {
      player.guardianShellStrength = 0;
    }

    player.emberShotTimer = decrement(player.emberShotTimer);
    player.emberShotCooldown = decrement(player.emberShotCooldown);
    player.frostBoltTimer = decrement(player.frostBoltTimer);
    player.frostBoltCooldown = decrement(player.frostBoltCooldown);
    player.timeBubbleTimer = decrement(player.timeBubbleTimer);
    player.timeBubbleCooldown = decrement(player.timeBubbleCooldown);
    player.novaPulseTimer = decrement(player.novaPulseTimer);
    player.overchargeNovaCooldown = decrement(player.overchargeNovaCooldown);
    player.phoenixPactCooldown = decrement(player.phoenixPactCooldown);
    if (player.phoenixPactCooldown <= 0 && deriveTalentStats(persistedState.talentRanks).phoenixPactReady) {
      player.phoenixPactReady = true;
    }

    if (player.timeBubbleTimer > 0) {
      this.applyTimeBubbleField(player);
    }
  }

  private applyTimeBubbleField(player: PlayerState) {
    const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
    const playerCenterY = player.position.y + PLAYER_SIZE.height / 2;

    for (const enemy of Object.values(this.state.enemies)) {
      const enemyCenterX = enemy.position.x + enemy.width / 2;
      const enemyCenterY = enemy.position.y + enemy.height / 2;
      const distance = Math.hypot(enemyCenterX - playerCenterX, enemyCenterY - playerCenterY);
      if (distance > TIME_BUBBLE_RADIUS) {
        continue;
      }

      enemy.slowTimer = Math.max(enemy.slowTimer ?? 0, 0.35);
      enemy.velocity.x *= 1 - Math.min(0.7, TIME_BUBBLE_SLOW_FACTOR * TICK_DT * 2.2);
      enemy.auraTickTimer = Math.max(0, (enemy.auraTickTimer ?? 0) - TICK_DT);
      if ((enemy.auraTickTimer ?? 0) <= 0) {
        enemy.life -= TIME_BUBBLE_TICK_DAMAGE;
        enemy.lastDamagedByPlayerId = player.id;
        enemy.auraTickTimer = TIME_BUBBLE_TICK_INTERVAL;
        if (enemy.life <= 0) {
          this.handleEnemyDefeated(enemy, true, player.id);
        }
      }
    }

    for (const bulletId of Object.keys(this.state.bullets)) {
      const bullet = this.state.bullets[bulletId];
      if (!bullet.isEnemy || bullet.type !== 'rocket') {
        continue;
      }

      const distance = Math.hypot(bullet.position.x - playerCenterX, bullet.position.y - playerCenterY);
      if (distance > TIME_BUBBLE_RADIUS) {
        continue;
      }

      bullet.velocity.x *= 1 - Math.min(0.82, TIME_BUBBLE_SLOW_FACTOR * TICK_DT * 1.8);
      bullet.velocity.y *= 1 - Math.min(0.82, TIME_BUBBLE_SLOW_FACTOR * TICK_DT * 1.8);
    }
  }

  private processAbilityInputs(playerId: string, input: PlayerInput) {
    const currentInputs: [boolean, boolean, boolean, boolean, boolean, boolean] = [
      input.ability1,
      input.ability2,
      input.ability3,
      input.ability4,
      input.ability5,
      input.ability6,
    ];
    const previousInputs = this.playerAbilityInputState.get(playerId) ?? [false, false, false, false, false, false];

    currentInputs.forEach((isPressed, slotIndex) => {
      if (isPressed && !previousInputs[slotIndex]) {
        this.tryActivateEquippedAbility(playerId, slotIndex);
      }
    });

    this.playerAbilityInputState.set(playerId, currentInputs);
  }

  private tryActivateEquippedAbility(playerId: string, slotIndex: number) {
    const player = this.state.players[playerId];
    const persistedState = this.playerPersistedState.get(playerId);
    if (!player || !persistedState || player.isDead || player.freezeTimer > 0 || this.state.pausedReason) {
      return;
    }

    const abilityId = this.getAbilitySlotIdForIndex(playerId, slotIndex);
    if (!abilityId) {
      return;
    }

    switch (abilityId) {
      case 'guardian_shell':
        if (player.guardianShellCooldown > 0) {
          return;
        }
        player.guardianShellTimer = GUARDIAN_SHELL_BASE_DURATION + (persistedState.talentRanks.guardian_shell ?? 1) * 0.45;
        player.guardianShellStrength =
          GUARDIAN_SHELL_BASE_STRENGTH + (persistedState.talentRanks.guardian_shell ?? 1) * GUARDIAN_SHELL_STRENGTH_PER_RANK;
        player.guardianShellCooldown = this.getAbilityCooldownSeconds(player, abilityId);
        break;
      case 'ember_shot':
        if (player.emberShotCooldown > 0) {
          return;
        }
        player.emberShotTimer = EMBER_SHOT_BASE_DURATION + (persistedState.talentRanks.ember_shot ?? 1) * 0.8;
        player.emberShotCooldown = this.getAbilityCooldownSeconds(player, abilityId);
        break;
      case 'frost_bolt':
        if (player.frostBoltCooldown > 0) {
          return;
        }
        player.frostBoltTimer = FROST_BOLT_BASE_DURATION + (persistedState.talentRanks.frost_bolt ?? 1) * 0.8;
        player.frostBoltCooldown = this.getAbilityCooldownSeconds(player, abilityId);
        break;
      case 'time_bubble':
        if (player.timeBubbleCooldown > 0) {
          return;
        }
        player.timeBubbleTimer = TIME_BUBBLE_BASE_DURATION + (persistedState.talentRanks.time_bubble ?? 1) * 0.6;
        player.timeBubbleCooldown = this.getAbilityCooldownSeconds(player, abilityId);
        break;
      case 'overcharge_nova':
        if (player.overchargeNovaCooldown > 0) {
          return;
        }
        this.triggerOverchargeNova(player, persistedState.talentRanks);
        player.novaPulseTimer = 0.45;
        player.overchargeNovaCooldown = this.getAbilityCooldownSeconds(player, abilityId);
        break;
      default:
        return;
    }

    this.emitProgressionState(playerId);
  }

  private triggerOverchargeNova(player: PlayerState, talentRanks: TalentRanks) {
    const playerCenter = {
      x: player.position.x + PLAYER_SIZE.width / 2,
      y: player.position.y + PLAYER_SIZE.height / 2,
    };
    const bonusDamage = (talentRanks.overcharge_nova ?? 1) * 4;

    for (const enemy of Object.values(this.state.enemies)) {
      const enemyCenter = {
        x: enemy.position.x + enemy.width / 2,
        y: enemy.position.y + enemy.height / 2,
      };
      if (Math.hypot(enemyCenter.x - playerCenter.x, enemyCenter.y - playerCenter.y) > OVERCHARGE_NOVA_RADIUS) {
        continue;
      }

      enemy.life -= OVERCHARGE_NOVA_DAMAGE + bonusDamage;
      enemy.velocity.x += enemyCenter.x < playerCenter.x ? -260 : 260;
      enemy.velocity.y = Math.min(enemy.velocity.y, -180);
      if (enemy.life <= 0) {
        this.handleEnemyDefeated(enemy, true, player.id);
      }
    }

    for (const bulletId of Object.keys(this.state.bullets)) {
      const bullet = this.state.bullets[bulletId];
      if (!bullet.isEnemy || bullet.type !== 'rocket') {
        continue;
      }
      if (Math.hypot(bullet.position.x - playerCenter.x, bullet.position.y - playerCenter.y) <= OVERCHARGE_NOVA_RADIUS) {
        delete this.state.bullets[bulletId];
      }
    }
  }

  public start() {
    if (this.intervalId) return;

    this.localClientSocket.receiveFromServer('connect');
    void this.addPlayer(this.localServerSocket).then((joinError) => {
      if (joinError) {
        this.localClientSocket.receiveFromServer('roomError', joinError);
        return;
      }

      this.intervalId = setInterval(() => this.tick(), TICK_DT * 1000);
    });
  }

  public stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.pauseTimeoutId) {
      clearTimeout(this.pauseTimeoutId);
      this.pauseTimeoutId = null;
    }
    if (this.levelTransitionTimeoutId) {
      clearTimeout(this.levelTransitionTimeoutId);
      this.levelTransitionTimeoutId = null;
    }
    this.clearPredatorSessionTimeouts();
    this.clearPredatorExplosionTimeouts();
    this.localClientSocket.disconnect();
  }

  public async addPlayer(socket: LocalServerSocket) {
    if (this.isDraining) {
      return 'A server update is draining active rooms right now. Please rejoin in a moment.';
    }

    const playerId = this.getStablePlayerId(socket);
    const existingPlayer = this.state.players[playerId];
    if (!existingPlayer && this.getPlayerCount() >= this.getCapacity()) {
      return 'That room is already full.';
    }

    socket.join(this.roomCode);

    const authUserId = typeof socket.data.authUserId === 'string' ? socket.data.authUserId : undefined;
    const authEmail = typeof socket.data.authEmail === 'string' ? socket.data.authEmail : undefined;
    const existingSocket = this.playerSocketRefs.get(playerId);
    if (existingSocket && existingSocket.id !== socket.id) {
      existingSocket.disconnect(true);
    }

    const isReconnect = Boolean(existingPlayer);
    const persistedState = this.playerPersistedState.get(playerId) ?? {
      progression: readPlayerProgression(),
      talentRanks: readTalentRanks(),
      abilityLoadout: readPlayerAbilityLoadout(),
      uiPreferences: readPlayerUiPreferences(),
      campaignProgress: readCampaignProgress(),
    };
    this.playerPersistedState.set(playerId, persistedState);
    this.trackSocketForPlayer(socket, playerId);
    this.playerAbilityInputState.set(playerId, this.playerAbilityInputState.get(playerId) ?? [false, false, false, false, false, false]);
    if (authUserId) {
      this.playerAuthUserIds.set(playerId, authUserId);
    }
    if (authEmail) {
      this.playerAuthEmails.set(playerId, authEmail);
    }

    this.clearReconnectTimer(playerId);

    if (!existingPlayer) {
      const playerSlot = this.getPlayerCount();
      const spawn = this.getSpawnForSlot(playerSlot);
      this.state.players[playerId] = this.createDefaultPlayerState(
        playerId,
        sanitizeDisplayName(socket.handshake.auth?.displayName),
        spawn,
        playerSlot,
        persistedState,
      );
      this.inputs[playerId] = this.createDefaultInputState();
      this.spawnAuthoredEnemies();
    } else {
      existingPlayer.displayName = sanitizeDisplayName(socket.handshake.auth?.displayName ?? existingPlayer.displayName);
      this.inputs[playerId] = this.createDefaultInputState(existingPlayer.lastProcessedSeq);
      this.reconnectCounts.set(playerId, (this.reconnectCounts.get(playerId) ?? 0) + 1);
    }

    this.playerLastInputAt.set(playerId, Date.now());
    this.attachSocketHandlers(socket, playerId);

    if (!isReconnect) {
      this.emitToRoom('playerJoined', this.state.players[playerId]);
    }
    this.emitCheckpointToSocket(socket, playerId);
    this.emitProgressionState(playerId);
    return null;
  }

  private handleSocketDisconnect(socketId: string) {
    const playerId = this.socketPlayerIds.get(socketId);
    if (!playerId) {
      return;
    }

    this.socketPlayerIds.delete(socketId);
    const activeSocket = this.playerSocketRefs.get(playerId);
    if (activeSocket?.id === socketId) {
      this.playerSocketRefs.delete(playerId);
    }

    const player = this.state.players[playerId];
    if (!player) {
      return;
    }

    this.inputs[playerId] = this.createDefaultInputState(player.lastProcessedSeq);
    this.playerAbilityInputState.set(playerId, [false, false, false, false, false, false]);
    this.playerLastInputAt.set(playerId, Date.now());

    void this.removePlayer(playerId);
  }

  public async removePlayer(playerId: string) {
    this.clearReconnectTimer(playerId);
    if (this.state.predatorSession?.ownerId === playerId) {
      this.cancelPredatorStrike(playerId, false);
    }
    await this.persistPlayerState(playerId);
    delete this.dashHitRegistry[playerId];
    delete this.state.players[playerId];
    delete this.inputs[playerId];
    this.playerPersistedState.delete(playerId);
    this.playerSocketRefs.delete(playerId);
    this.playerAuthUserIds.delete(playerId);
    this.playerAuthEmails.delete(playerId);
    this.playerAbilityInputState.delete(playerId);
    this.playerLastInputAt.delete(playerId);
    this.lastProgressionStateSignatures.delete(playerId);
    this.lastProgressionStateSentAt.delete(playerId);
    this.lastPlayerRuntimeSignatures.delete(playerId);
    for (const [socketId, mappedPlayerId] of Array.from(this.socketPlayerIds.entries())) {
      if (mappedPlayerId === playerId) {
        this.socketPlayerIds.delete(socketId);
      }
    }
    this.emitToRoom('playerLeft', playerId);

    if (Object.keys(this.state.players).length === 0) {
      this.resetGame(DEFAULT_MAP_INDEX);
    }
  }

  private emitToRoom(event: string, payload?: unknown) {
    if (typeof payload === 'undefined') {
      this.io.to(this.roomCode).emit(event);
      return;
    }

    this.io.to(this.roomCode).emit(event, payload);
  }

  private spawnAuthoredEnemies() {
    const placements = getLevelEnemyPlacements(
      this.state.mapIndex ?? DEFAULT_MAP_INDEX,
      this.customMapLayout || undefined,
      this.currentLevelAuthoring,
    );
    const selectedPlacements =
      isNorthernTheme(this.currentTheme)
        ? this.selectGreenlandEnemyPlacements(placements)
        : placements;

    for (const placement of selectedPlacements) {
      if (this.state.enemies[placement.id]) {
        continue;
      }

      const groundedPlacementY =
        placement.type === 'bearRider'
          ? this.getGroundFloorTopYAtX(placement.position.x + placement.width / 2) - placement.height
          : placement.position.y;

      this.state.enemies[placement.id] = {
        id: placement.id,
        type: placement.type,
        position: {
          ...placement.position,
          y: groundedPlacementY,
        },
        velocity: { x: 0, y: 0 },
        facingRight: placement.facingRight,
        life: placement.maxLife,
        maxLife: placement.maxLife,
        width: placement.width,
        height: placement.height,
        attackCooldown: placement.attackCooldown,
        abilityCooldown: placement.type === 'bearRider' ? BEAR_RIDER_BURST_COOLDOWN : undefined,
        variant: placement.variant,
        patrolOriginX: placement.position.x,
        patrolRange: (placement.patrolTiles ?? 8) * TILE_SIZE,
        bossSummonedById: null,
      };
    }

  }

  private selectGreenlandEnemyPlacements(placements: ReturnType<typeof getLevelEnemyPlacements>) {
    const launchers = placements.filter((placement) => placement.type === 'launcher');
    const bearRiders = placements.filter((placement) => placement.type === 'bearRider');
    const otherPlacements = placements.filter((placement) => placement.type !== 'launcher' && placement.type !== 'bearRider');
    const maxX = Math.max(TILE_SIZE, this.currentLevelAuthoring.width * TILE_SIZE - TILE_SIZE * 2);
    const occupiedLauncherXs = launchers.map((placement) => placement.position.x);
    const duplicateLaunchers = launchers
      .map((placement, index) => {
        const minimumSpacing = Math.max(placement.width + 48, 160);
        const candidateOffsets = index % 2 === 0
          ? [192, -192, 288, -288, 384, -384]
          : [-192, 192, -288, 288, -384, 384];
        const shiftedX = candidateOffsets
          .map((offset) => this.clamp(placement.position.x + offset, TILE_SIZE, maxX))
          .find((candidateX) => occupiedLauncherXs.every((occupiedX) => Math.abs(candidateX - occupiedX) >= minimumSpacing));

        if (shiftedX === undefined) {
          return null;
        }

        occupiedLauncherXs.push(shiftedX);
        return {
          ...placement,
          id: `${placement.id}_wave2`,
          position: {
            ...placement.position,
            x: shiftedX,
          },
          attackCooldown: Math.max(0.4, placement.attackCooldown * 0.86),
        };
      })
      .filter((placement): placement is NonNullable<typeof placement> => placement !== null);

    const duplicateBearRiders = bearRiders.map((placement, index) => {
      const offset = index % 2 === 0 ? 96 : -96;
      const shiftedX = this.clamp(placement.position.x + offset, TILE_SIZE, maxX);
      return {
        ...placement,
        id: `${placement.id}_wave2`,
        position: {
          ...placement.position,
          x: shiftedX,
        },
        attackCooldown: Math.max(0.25, placement.attackCooldown * 0.82),
      };
    });

    return [
      ...otherPlacements,
      ...launchers,
      ...bearRiders,
      ...duplicateLaunchers,
      ...duplicateBearRiders,
    ];
  }

  private startLevelIntroCinematic(levelId: string = this.currentLevelId) {
    const introConfig = getLevelIntroVideoConfig(levelId);
    if (!introConfig) {
      return;
    }

    this.state.pausedReason = 'levelIntro';
    this.emitToRoom('levelIntroStarted', {
      videoUrl: introConfig.videoUrl,
      durationMs: introConfig.durationMs,
    });

    if (this.pauseTimeoutId) {
      clearTimeout(this.pauseTimeoutId);
    }

    this.pauseTimeoutId = setTimeout(() => {
      this.finishLevelIntroCinematic();
    }, introConfig.durationMs);
  }

  private finishLevelIntroCinematic() {
    if (this.pauseTimeoutId) {
      clearTimeout(this.pauseTimeoutId);
      this.pauseTimeoutId = null;
    }
    if (this.state.pausedReason !== 'levelIntro') {
      return;
    }
    this.state.pausedReason = null;
    this.emitToRoom('levelIntroEnded');
    this.broadcastState();
  }

  private tick() {
    if (this.state.state === 'LOBBY') {
      // Wait for at least 1 player to start
      if (Object.keys(this.state.players).length > 0) {
        this.state.state = 'PLAYING';
        this.state.timer = 0;
        this.state.hazards = this.buildMovingHazards(this.state.timer, this.state.hazards);
        this.spawnAuthoredEnemies();
        this.emitToRoom('gameStarted');
        if (this.shouldPlayLevelIntroOnStart && getLevelIntroVideoConfig(this.currentLevelId)) {
          this.shouldPlayLevelIntroOnStart = false;
          this.startLevelIntroCinematic(this.currentLevelId);
        }
      }
    } else if (this.state.state === 'PLAYING') {
      if (this.state.transition) {
        this.state.transition.remainingSeconds = Math.max(0, this.state.transition.remainingSeconds - TICK_DT);
        this.broadcastState();
        return;
      }

      if (this.state.pausedReason) {
        if (!this.isSoloRoom()) {
          this.broadcastState();
        }
        return;
      }

      this.state.timer += TICK_DT;
      this.updateBarricadeTrapCooldowns();

      // Apply inputs and simulate physics
      let levelTransitionTriggered = false;
      for (const id in this.state.players) {
        const player = this.state.players[id];
        const input = this.inputs[id];
        const persistedState = this.getPersistedPlayerState(id);
        if (input && !player.finished) {
          if (player.hazardHitCooldown > 0) {
            player.hazardHitCooldown = Math.max(0, player.hazardHitCooldown - TICK_DT);
          }
          if (player.freezeTimer > 0) {
            player.freezeTimer = Math.max(0, player.freezeTimer - TICK_DT);
          }
          if (player.fireRateBuffTimer > 0) {
            player.fireRateBuffTimer = Math.max(0, player.fireRateBuffTimer - TICK_DT);
            if (player.fireRateBuffTimer === 0) {
              player.fireRateMultiplier = 1;
            }
          }
          if (player.weaponType === 'aircraft' && player.aircraftTimer > 0) {
            player.aircraftTimer = Math.max(0, player.aircraftTimer - TICK_DT);
            player.aircraftMissileCooldown = Math.max(0, player.aircraftMissileCooldown - TICK_DT);
            if (player.aircraftTimer === 0) {
              this.endAircraftMode(player);
            }
          }
          if (player.weaponType === 'scopedRifle' && player.scopedRifleShotsRemaining <= 0) {
            player.weaponType = 'default';
            player.scopedRifleShotsRemaining = 0;
          }
          this.tickPlayerAbilityState(player, persistedState);

          const activeInput =
            player.isDead || player.freezeTimer > 0
              ? {
                  ...input,
                  left: false,
                  right: false,
                  up: false,
                  down: false,
                  jump: false,
                  dash: false,
                  shoot: false,
                  useAirstrike: false,
                  ability1: false,
                  ability2: false,
                  ability3: false,
                  ability4: false,
                  ability5: false,
                  ability6: false,
                }
              : input;
          if (player.freezeTimer > 0) {
            player.velocity.x = 0;
            player.velocity.y = 0;
            player.dashTimer = 0;
            player.lastJumpInput = input.jump;
            player.lastDashInput = input.dash;
            player.lastAirstrikeInput = input.useAirstrike;
            player.lastProcessedSeq = input.seq;
          } else {
            simulatePlayer(player, activeInput, TICK_DT, this.colliders, this.currentSurfaceZones);
            this.applyDashStrike(player);
            player.lastProcessedSeq = input.seq;
          }

          this.processAbilityInputs(id, activeInput);
          
          if (activeInput.shoot && player.shootCooldown <= 0) {
            if (player.weaponType === 'aircraft' && player.aircraftTimer > 0) {
              player.shootCooldown = AIRCRAFT_CANNON_COOLDOWN;
              this.spawnPlayerProjectile(player, activeInput, {
                life: 1.15,
                speed: AIRCRAFT_CANNON_BULLET_SPEED,
                type: 'bullet',
                projectileSkin: 'aircraftBullet',
                noseOffset: 54,
              });
            } else {
              const fireRateMultiplier = this.getPlayerFireRateMultiplier(player);
              const projectileSkin =
                player.weaponType === 'scopedRifle' && player.scopedRifleShotsRemaining > 0
                  ? 'aircraftBullet'
                  : 'golfBall';
              player.shootCooldown = Math.max(0.08, PLAYER_SHOOT_COOLDOWN / fireRateMultiplier);
              this.spawnPlayerProjectile(player, activeInput, {
                life: 1.0,
                speed: (projectileSkin === 'aircraftBullet' ? SCOPED_RIFLE_BULLET_SPEED : 800) * Math.max(0.5, player.projectileSpeedMultiplier || 1),
                type: 'bullet',
                projectileSkin,
              });

              if (player.weaponType === 'scopedRifle' && player.scopedRifleShotsRemaining > 0) {
                player.scopedRifleShotsRemaining = Math.max(0, player.scopedRifleShotsRemaining - 1);
                if (player.scopedRifleShotsRemaining === 0) {
                  player.weaponType = 'default';
                }
              }
            }
          }

          if (
            player.weaponType === 'aircraft' &&
            player.aircraftTimer > 0 &&
            !player.isDead &&
            player.aircraftMissileCooldown <= 0
          ) {
            this.spawnAircraftMissile(player, activeInput);
            player.aircraftMissileCooldown = AIRCRAFT_MISSILE_COOLDOWN;
          }

          if (
            activeInput.useAirstrike &&
            !player.lastAirstrikeInput &&
            player.airstrikeCharges > 0 &&
            !this.state.airstrikeBeacon
          ) {
            player.airstrikeCharges--;
            this.state.airstrikeBeacon = this.createAirstrikeBeacon(player, activeInput);
          }
          player.lastAirstrikeInput = activeInput.useAirstrike;

          // Check win condition (goal area)
          const goalArea = getGoalArea(this.state.mapIndex, this.customMapLayout || undefined, this.currentLevelAuthoring);
          
          // Check if boss is dead (if it was spawned)
          let bossIsDead = true;
          if (this.state.bossSpawned) {
            bossIsDead = !Object.values(this.state.enemies).some(e => e.type === 'boss');
          }

          if (
            !player.isDead &&
            this.currentLevelId !== '1' &&
            bossIsDead &&
            player.position.x < goalArea.x + goalArea.width &&
            player.position.x + PLAYER_SIZE.width > goalArea.x &&
            player.position.y < goalArea.y + goalArea.height &&
            player.position.y + PLAYER_SIZE.height > goalArea.y
          ) {
            if (this.currentLevelId === '2') {
              this.completeLevelForActivePlayers('2', '3');
              this.startLevelTransition('3');
              levelTransitionTriggered = true;
              break;
            }

            player.finished = true;
            this.completeLevelForPlayer(id, this.currentLevelId);
            this.state.state = 'FINISHED';
            this.emitToRoom('playerFinished', id);
            void this.flushDirtyPlayerStates([id]);
            
            // Reset after 5 seconds
            setTimeout(() => {
              this.resetGame();
            }, 5000);
          }
        }
      }

      if (levelTransitionTriggered) {
        this.broadcastState();
        return;
      }

      // Check if all players are dead
      const playerIds = Object.keys(this.state.players);
      if (playerIds.length > 0 && playerIds.every(id => this.state.players[id].isDead)) {
        this.state.state = 'FINISHED';
        setTimeout(() => {
          this.resetGame();
        }, 3000);
      }

      this.state.hazards = this.buildMovingHazards(this.state.timer, this.state.hazards);
      this.applyHazardCollisions();
      this.collectPickups();
      this.updateAirstrikeBeacon();
      if (this.state.pausedReason) {
        if (!this.isSoloRoom()) {
          this.broadcastState();
        }
        return;
      }

      this.updateJetplaneSpawns();

      // Spawn boss if player reaches near the goal and boss hasn't spawned yet
      if (!this.state.transition && !this.state.bossSpawned && !this.state.bossDefeated) {
        const goalArea = getGoalArea(this.state.mapIndex, this.customMapLayout || undefined, this.currentLevelAuthoring);
        for (const id in this.state.players) {
          if (this.state.players[id].position.x > goalArea.x - BOSS_TRIGGER_DISTANCE) {
            this.state.bossSpawned = true;
            this.state.bossDefeated = false;
            const bossId = `boss_${this.currentLevelId}`;
            const bossWidth = 128;
            const bossHeight = 128;
            const isNorthernBoss = isNorthernTheme(this.currentTheme);
            const bossMaxHealth = isNorthernBoss ? 540 : BOSS_MAX_HEALTH;
            const bossSpawnPosition = this.findGroundCombatSpawnPosition(
              goalArea.x - 260,
              bossWidth,
              bossHeight,
              goalArea.x - 980,
              goalArea.x - 150,
            );
            this.clearJetplaneThreats();
            this.state.enemies[bossId] = {
              id: bossId,
              type: 'boss',
              position: bossSpawnPosition,
              velocity: { x: -80, y: 0 },
              facingRight: false,
              life: bossMaxHealth,
              maxLife: bossMaxHealth,
              width: bossWidth,
              height: bossHeight,
              attackCooldown: isNorthernBoss ? 2.1 : 2.4,
              spawnCooldown: isNorthernBoss ? 4.8 : 5.6,
              abilityCooldown: isNorthernBoss ? 4.1 : 4.8,
              phase: 1,
              attackStyle: 'idle',
              designatorTarget: null,
              designatorTimer: 0,
              attackStyleTimer: 0,
              barrageTarget: null,
              barrageShotsRemaining: 0,
              barrageTotalShots: 0,
              barrageShotTimer: 0,
              barrageSpreadRadians: 0,
              barrageSpeed: 0,
              barrageLife: 0,
              variant: isNorthernBoss ? 'arcticInspector' : 'dictatorCommander',
              supportSummonCooldown: isNorthernBoss ? undefined : 5.4,
              bossSummonedById: null,
            };
            break;
          }
        }
      }

      // Simulate enemies
      for (const id in this.state.enemies) {
        const enemy = this.state.enemies[id];
        enemy.slowTimer = Math.max(0, (enemy.slowTimer ?? 0) - TICK_DT);
        enemy.burnTimer = Math.max(0, (enemy.burnTimer ?? 0) - TICK_DT);
        enemy.burnTickTimer = Math.max(0, (enemy.burnTickTimer ?? 0) - TICK_DT);
        if ((enemy.burnTimer ?? 0) > 0 && (enemy.burnTickTimer ?? 0) <= 0) {
          enemy.life -= BURN_TICK_DAMAGE;
          enemy.burnTickTimer = BURN_TICK_INTERVAL;
          if (enemy.life <= 0) {
            this.handleEnemyDefeated(enemy, true, enemy.lastDamagedByPlayerId);
            continue;
          }
        }
        
        if (enemy.type === 'jetplane') {
          enemy.position.x += enemy.velocity.x * TICK_DT;
          const waveAmplitude = 88;
          const waveOffset = Math.sin(this.state.timer * 0.92 + this.getJetplaneWavePhase(enemy.id)) * waveAmplitude;
          const desiredY = this.getJetplaneFlightY(waveOffset);
          const previousY = enemy.position.y;
          const maxVerticalStep = JETPLANE_VERTICAL_SPEED * TICK_DT;
          enemy.position.y += this.clamp(desiredY - enemy.position.y, -maxVerticalStep, maxVerticalStep);
          enemy.velocity.y = (enemy.position.y - previousY) / TICK_DT;
          enemy.attackCooldown -= TICK_DT;
          
          if (enemy.attackCooldown <= 0) {
            const closestPlayer = this.getClosestPlayerWithinScreenRange({
              x: enemy.position.x + enemy.width / 2,
              y: enemy.position.y + enemy.height / 2,
            });

            if (!closestPlayer) {
              enemy.attackCooldown = 0;
            } else {
              enemy.attackCooldown = 2.6;

              // Shoot rocket towards player
              let vx = enemy.velocity.x * 0.5;
              let vy = -300;
              const dx = (closestPlayer.position.x + PLAYER_SIZE.width / 2) - (enemy.position.x + enemy.width / 2);
              const dy = (closestPlayer.position.y + PLAYER_SIZE.height / 2) - enemy.position.y;
              const dist = Math.sqrt(dx * dx + dy * dy);
              if (dist > 0) {
                vx = (dx / dist) * JETPLANE_ROCKET_SPEED;
                vy = (dy / dist) * JETPLANE_ROCKET_SPEED;
              }
              const bulletId = 'rocket_' + Math.random().toString(36).substring(7);
              this.state.bullets[bulletId] = {
                id: bulletId,
                position: { x: enemy.position.x + enemy.width / 2, y: enemy.position.y },
                velocity: { x: vx, y: vy },
                ownerId: enemy.id,
                life: 12.0,
                type: 'rocket',
                isEnemy: true,
                projectileSkin: 'guidedRocket',
              };
              this.emitToRoom('playSound', 'guidedRocketSpawn');
            }
          }

          if (this.shouldRetireJetplane(enemy)) {
            delete this.state.enemies[id];
          }
        } else if (enemy.type === 'boss') {
          this.updateBossEnemy(enemy);
        } else if (enemy.type === 'minion' || enemy.type === 'bearRider') {
          this.updateGroundHunterEnemy(enemy);
        } else if (enemy.type === 'launcher') {
          const usesFishHatchLauncher = enemy.variant === 'fishHatch';
          const usesMobileLauncherPatrol =
            !usesFishHatchLauncher &&
            !enemy.bossSummonedById &&
            enemy.patrolOriginX !== undefined &&
            enemy.patrolRange !== undefined &&
            enemy.patrolRange > 0;

          if (usesMobileLauncherPatrol) {
            const patrolLeft = enemy.patrolOriginX - enemy.patrolRange / 2;
            const patrolRight = enemy.patrolOriginX + enemy.patrolRange / 2;
            const launcherPatrolSpeed = 72;
            let patrolDirection =
              enemy.velocity.x === 0 ? (enemy.position.x >= enemy.patrolOriginX ? -1 : 1) : Math.sign(enemy.velocity.x);

            if (enemy.position.x <= patrolLeft + 2) {
              patrolDirection = 1;
            } else if (enemy.position.x >= patrolRight - 2) {
              patrolDirection = -1;
            }

            enemy.velocity.x = patrolDirection * launcherPatrolSpeed;
            const nextPatrolX = this.clamp(enemy.position.x + enemy.velocity.x * TICK_DT, patrolLeft, patrolRight);
            if (nextPatrolX === patrolLeft || nextPatrolX === patrolRight) {
              enemy.velocity.x *= -1;
            }
            enemy.position.x = nextPatrolX;
          } else {
            enemy.velocity.x = 0;
          }

          enemy.velocity.y = 0;
          enemy.attackCooldown -= TICK_DT;

          const closestPlayer = this.getClosestPlayerWithinScreenRange({
            x: enemy.position.x + enemy.width / 2,
            y: enemy.position.y + enemy.height / 2,
          });

          if (closestPlayer) {
            enemy.facingRight = closestPlayer.position.x > enemy.position.x + enemy.width / 2;
          } else if (usesMobileLauncherPatrol && enemy.velocity.x !== 0) {
            enemy.facingRight = enemy.velocity.x > 0;
          }

          if (enemy.attackCooldown <= 0 && closestPlayer) {
            enemy.attackCooldown = usesFishHatchLauncher
              ? (5.4 / 3) * 1.25
              : ((isNorthernTheme(this.currentTheme) ? 4.8 : 4.9) / 3) * 1.25;

            const originX = enemy.position.x + (enemy.facingRight ? enemy.width * 0.78 : enemy.width * 0.22);
            const originY = usesFishHatchLauncher
              ? enemy.position.y + enemy.height - FISH_HATCH_LAUNCHER_WORLD_SINK - 2
              : enemy.position.y + enemy.height - 4;
            const targetX = closestPlayer.position.x + PLAYER_SIZE.width / 2;
            const targetY = closestPlayer.position.y + PLAYER_SIZE.height / 2;

            if (usesFishHatchLauncher) {
              this.spawnFishLauncherMissile(enemy, { x: originX, y: originY }, { x: targetX, y: targetY });
            } else {
              const dx = targetX - originX;
              const dy = targetY - originY;
              const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
              const bulletId = 'rocket_' + Math.random().toString(36).substring(7);

              this.state.bullets[bulletId] = {
                id: bulletId,
                position: { x: originX, y: originY },
                velocity: {
                  x: (dx / dist) * LAUNCHER_ROCKET_SPEED,
                  y: (dy / dist) * LAUNCHER_ROCKET_SPEED - 135,
                },
                ownerId: enemy.id,
                life: 6.8,
                type: 'rocket',
                isEnemy: true,
                projectileSkin: 'guidedRocket',
              };
              this.emitToRoom('playSound', 'guidedRocketSpawn');
            }
          } else if (enemy.attackCooldown <= 0) {
            enemy.attackCooldown = 0;
          }
        }

        if ((enemy.slowTimer ?? 0) > 0) {
          enemy.velocity.x *= 0.82;
          enemy.velocity.y *= 0.92;
        }
      }

      const jetplanePlatforms = this.getJetplanePlatformSurfaces();
      if (jetplanePlatforms.length > 0) {
        for (const playerId in this.state.players) {
          const player = this.state.players[playerId];
          if (player.isDead || player.finished || player.weaponType === 'aircraft' || player.freezeTimer > 0) {
            continue;
          }

          applyMovingPlatformSupport(player, jetplanePlatforms, TICK_DT);
        }
      }

      // Simulate bullets
      for (const id in this.state.bullets) {
        const bullet = this.state.bullets[id];
        bullet.life -= TICK_DT;
        if (bullet.life <= 0) {
          delete this.state.bullets[id];
          continue;
        }
        if ((bullet.launchDelay ?? 0) > 0) {
          bullet.launchDelay = Math.max(0, (bullet.launchDelay ?? 0) - TICK_DT);
          if ((bullet.launchDelay ?? 0) > 0) {
            continue;
          }
        }
        if (bullet.projectileSkin === 'pretzelBomb') {
          if (this.updatePretzelBombState(bullet)) {
            delete this.state.bullets[id];
          }
          continue;
        }
        // Homing logic for rockets
        if (bullet.type === 'rocket') {
          if (bullet.isEnemy && bullet.projectileSkin !== 'fishMissile') {
            const closestPlayer = this.getClosestActivePlayer(bullet.position);
            if (closestPlayer) {
              const dx = closestPlayer.position.x + PLAYER_SIZE.width / 2 - bullet.position.x;
              const dy = closestPlayer.position.y + PLAYER_SIZE.height / 2 - bullet.position.y;
              const dist = Math.sqrt(dx * dx + dy * dy);
              if (dist > 0) {
                const speed = bullet.homingSpeed ?? 400;
                const targetVx = (dx / dist) * speed;
                const targetVy = (dy / dist) * speed;
                const turnSpeed = bullet.homingTurnSpeed ?? 1.05;
                bullet.velocity.x += (targetVx - bullet.velocity.x) * turnSpeed * TICK_DT;
                bullet.velocity.y += (targetVy - bullet.velocity.y) * turnSpeed * TICK_DT;

                const currentSpeed = Math.sqrt(bullet.velocity.x * bullet.velocity.x + bullet.velocity.y * bullet.velocity.y);
                if (currentSpeed > 0) {
                  bullet.velocity.x = (bullet.velocity.x / currentSpeed) * speed;
                  bullet.velocity.y = (bullet.velocity.y / currentSpeed) * speed;
                }
              }
            }
          } else if (bullet.projectileSkin === 'aircraftMissile') {
            this.homeAircraftMissileTowardEnemy(bullet);
          }
        }

        if (bullet.projectileSkin === 'fishMissile' && (bullet.splitTimer ?? 0) > 0) {
          bullet.splitTimer = Math.max(0, (bullet.splitTimer ?? 0) - TICK_DT);
          if ((bullet.splitTimer ?? 0) <= 0) {
            this.splitFishMissile(bullet);
            delete this.state.bullets[id];
            continue;
          }
        }

        bullet.position.x += bullet.velocity.x * TICK_DT;
        bullet.position.y += bullet.velocity.y * TICK_DT;
        
        let bulletDestroyed = false;

        // Check if rocket hits the ground
        if (bullet.type === 'rocket' && bullet.position.y <= 0) {
          bulletDestroyed = true;
          // AoE explosion
          for (const playerId in this.state.players) {
            const p = this.state.players[playerId];
            if (p.isDead || this.isPlayerInvulnerable(p)) continue;
            const dx = p.position.x + PLAYER_SIZE.width / 2 - bullet.position.x;
            const dy = p.position.y + PLAYER_SIZE.height / 2 - bullet.position.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < 200) { // 200 radius AoE
              this.damagePlayer(p, bullet.damage ?? 30, Math.sign(dx) * 400, 300);
            }
          }
        }

        // Collision with players
        if (bullet.isEnemy && !bulletDestroyed) {
          for (const playerId in this.state.players) {
            const p = this.state.players[playerId];
            if (p.isDead || this.isPlayerInvulnerable(p)) continue;
            
            // Simple AABB collision
            const bulletSize = bullet.type === 'rocket' ? 32 : 16;
            if (
              bullet.position.x > p.position.x && bullet.position.x < p.position.x + PLAYER_SIZE.width &&
              bullet.position.y > p.position.y && bullet.position.y < p.position.y + PLAYER_SIZE.height
            ) {
              // Hit player!
              if (bullet.type === 'rocket') {
                // AoE explosion on direct hit
                for (const otherPlayerId in this.state.players) {
                  const op = this.state.players[otherPlayerId];
                  if (op.isDead || this.isPlayerInvulnerable(op)) continue;
                  const dx = op.position.x + PLAYER_SIZE.width / 2 - bullet.position.x;
                  const dy = op.position.y + PLAYER_SIZE.height / 2 - bullet.position.y;
                  const dist = Math.sqrt(dx * dx + dy * dy);
                  if (dist < 200) {
                    this.damagePlayer(op, bullet.damage ?? 30, Math.sign(dx) * 400, 300);
                  }
                }
              } else {
                const damage = 10;
                this.damagePlayer(p, damage, Math.sign(bullet.velocity.x) * 300, 200);
                if (bullet.projectileSkin === 'fishBullet') {
                  this.emitToRoom('playSound', 'fishProjectileHit');
                }
              }
              
              bulletDestroyed = true;
              break;
            }
          }
        }

        // Collision with enemies
        if (!bullet.isEnemy && !bulletDestroyed) {
          for (const enemyId in this.state.enemies) {
            const enemy = this.state.enemies[enemyId];
            if (
              bullet.position.x > enemy.position.x && bullet.position.x < enemy.position.x + enemy.width &&
              bullet.position.y > enemy.position.y && bullet.position.y < enemy.position.y + enemy.height
            ) {
              const damage = this.getPlayerProjectileDamage(bullet, enemy);
              enemy.life -= damage;
              this.applyProjectileStatusEffects(bullet, enemy);
              if (this.state.players[bullet.ownerId]?.lifestealOnHit) {
                this.healPlayer(bullet.ownerId, this.state.players[bullet.ownerId].lifestealOnHit);
              }
              this.maybeTriggerChainSpark(bullet.ownerId, enemy.id);
              if (enemy.life <= 0) {
                this.handleEnemyDefeated(enemy, true, bullet.ownerId);
                if ((this.state.players[bullet.ownerId]?.lifestealOnHit ?? 0) > 0) {
                  this.healPlayer(bullet.ownerId, Math.max(3, (this.state.players[bullet.ownerId]?.lifestealOnHit ?? 0) * 2));
                }
              }
              bulletDestroyed = true;
              break;
            }
          }

          if (!bulletDestroyed) {
            for (const hazardId in this.state.hazards) {
              const hazard = this.state.hazards[hazardId];
              if (hazard.kind !== 'iceTrap') {
                continue;
              }

              const hazardRect = {
                x: hazard.position.x - hazard.width / 2,
                y: hazard.position.y - hazard.height / 2,
                width: hazard.width,
                height: hazard.height,
              };

              if (
                bullet.position.x > hazardRect.x && bullet.position.x < hazardRect.x + hazardRect.width &&
                bullet.position.y > hazardRect.y && bullet.position.y < hazardRect.y + hazardRect.height
              ) {
                hazard.life = Math.max(0, (hazard.life ?? ICE_TRAP_LIFE) - 1);
                hazard.maxLife = hazard.maxLife ?? ICE_TRAP_LIFE;
                if ((hazard.life ?? 0) <= 0) {
                  this.destroyedHazardIds.add(hazard.id);
                  delete this.state.hazards[hazardId];
                }
                bulletDestroyed = true;
                break;
              }
            }
          }

          // Check collision with enemy rockets
          if (!bulletDestroyed) {
            for (const otherBulletId in this.state.bullets) {
              const otherBullet = this.state.bullets[otherBulletId];
              if (otherBullet.isEnemy && otherBullet.type === 'rocket') {
              const dx = bullet.position.x - otherBullet.position.x;
              const dy = bullet.position.y - otherBullet.position.y;
              const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist < 24) { // Rocket hitbox size
                  delete this.state.bullets[otherBulletId]; // Destroy rocket
                  bulletDestroyed = true; // Destroy player bullet
                  break;
                }
              }
            }
          }
        }

        if (bulletDestroyed) {
          delete this.state.bullets[id];
        }
      }

      this.updateBarricadeTrapTriggers();
    }

    this.broadcastState();
  }

  private updateBossEnemy(enemy: EnemyState) {
    const targetPlayer = this.getClosestActivePlayer(enemy.position);
    const goalArea = getGoalArea(this.state.mapIndex, this.customMapLayout || undefined, this.currentLevelAuthoring);
    const arenaLeft = goalArea.x - 980;
    const arenaRight = goalArea.x - 150;
    const phase = this.getBossPhase(enemy);
    const isArctic = enemy.variant === 'arcticInspector';
    const groundedPosition = this.findGroundCombatSpawnPosition(
      enemy.position.x,
      enemy.width,
      enemy.height,
      arenaLeft,
      arenaRight,
    );
    const groundY = groundedPosition.y;
    const pacingWave = Math.sin(this.state.timer * ((isArctic ? 0.7 : 0.82) + phase * 0.1));
    const enemyCenterX = groundedPosition.x + enemy.width / 2;

    enemy.phase = phase;
    enemy.attackStyleTimer = Math.max(0, (enemy.attackStyleTimer ?? 0) - TICK_DT);
    if (targetPlayer) {
      enemy.facingRight = targetPlayer.position.x > enemy.position.x;
    }
    if (enemy.attackStyle === 'designator') {
      enemy.designatorTimer = Math.max(0, (enemy.designatorTimer ?? 0) - TICK_DT);
    } else {
      enemy.designatorTimer = 0;
    }

    const targetCenterX = targetPlayer
      ? targetPlayer.position.x + PLAYER_SIZE.width / 2
      : goalArea.x - 320;
    const desiredBaseX = targetCenterX + (targetCenterX >= enemyCenterX ? -220 : 220);
    const desiredX = this.clamp(
      desiredBaseX + pacingWave * (phase === 1 ? 44 : phase === 2 ? 62 : 78),
      arenaLeft,
      arenaRight,
    );
    const designating = enemy.attackStyle === 'designator' && Boolean(enemy.designatorTarget);
    const barraging = enemy.attackStyle === 'barrage' && Boolean(enemy.barrageTarget);
    const recovering = barraging && (enemy.barrageShotsRemaining ?? 0) <= 0 && (enemy.attackStyleTimer ?? 0) > 0;
    const movePull = designating ? 0.03 : recovering ? 0.05 : (isArctic ? 0.07 : 0.09) + phase * 0.01;
    const drag = designating ? 0.72 : isArctic ? 0.9 : 0.84;
    const maxSpeed = designating ? 74 : barraging ? 58 : (isArctic ? 155 : 175) + phase * 28;

    enemy.velocity.x = this.clamp(
      enemy.velocity.x * drag + (desiredX - enemy.position.x) * movePull,
      -maxSpeed,
      maxSpeed,
    );

    enemy.position.x += enemy.velocity.x * TICK_DT;
    enemy.position.x = this.findGroundCombatSpawnPosition(
      this.clamp(enemy.position.x, arenaLeft, arenaRight),
      enemy.width,
      enemy.height,
      arenaLeft,
      arenaRight,
    ).x;
    enemy.position.y = groundY;
    enemy.velocity.y = 0;

    if (!designating && !barraging && (enemy.attackStyleTimer ?? 0) <= 0) {
      enemy.attackStyle = Math.abs(enemy.velocity.x) > 42 ? 'reposition' : 'idle';
    }

    if (designating && enemy.designatorTarget) {
      const clampedTargetX = this.clamp(enemy.designatorTarget.x, arenaLeft + 40, goalArea.x - 40);
      const targetFloorTop = this.getGroundFloorTopYAtX(clampedTargetX);
      enemy.designatorTarget = {
        x: clampedTargetX,
        y: targetFloorTop - 24,
      };
      enemy.velocity.x *= 0.7;

      if ((enemy.designatorTimer ?? 0) <= 0) {
        if (isArctic) {
          this.spawnArcticPretzelBombVolley(enemy, enemy.designatorTarget, arenaLeft, goalArea.x - 40, phase);
          enemy.attackStyle = 'reposition';
          enemy.attackStyleTimer = 0.62;
          enemy.designatorTimer = 0;
          enemy.abilityCooldown = phase === 1 ? 6.8 : phase === 2 ? 5.9 : 5.1;
          enemy.designatorTarget = null;
          return;
        }

        const rocketCount = phase === 1 ? 4 : phase === 2 ? 5 : 6;
        const spread = 0.32 + phase * 0.05;
        const speed = 420 + phase * 26;
        const life = 6.4;
        enemy.attackStyle = 'barrage';
        enemy.attackStyleTimer = BOSS_BARRAGE_RECOVERY + rocketCount * BOSS_BARRAGE_SHOT_INTERVAL;
        enemy.barrageTarget = { ...enemy.designatorTarget };
        enemy.barrageShotsRemaining = rocketCount;
        enemy.barrageTotalShots = rocketCount;
        enemy.barrageShotTimer = 0;
        enemy.barrageSpreadRadians = spread;
        enemy.barrageSpeed = speed;
        enemy.barrageLife = life;
        enemy.designatorTimer = 0;
        enemy.abilityCooldown = phase === 1 ? 6.9 : phase === 2 ? 6.0 : 5.2;
        enemy.designatorTarget = null;
      }
    }

    if (barraging && enemy.barrageTarget) {
      enemy.velocity.x *= 0.76;
      enemy.barrageShotTimer = Math.max(0, (enemy.barrageShotTimer ?? 0) - TICK_DT);

      if ((enemy.barrageShotsRemaining ?? 0) > 0 && (enemy.barrageShotTimer ?? 0) <= 0) {
        this.spawnBossVolleyShot(
          enemy,
          enemy.barrageTarget,
          (enemy.barrageTotalShots ?? 1) - (enemy.barrageShotsRemaining ?? 1),
          enemy.barrageTotalShots ?? 1,
          enemy.barrageSpreadRadians ?? 0,
          enemy.barrageSpeed ?? 420,
          enemy.barrageLife ?? 6.4,
        );
        enemy.barrageShotsRemaining = Math.max(0, (enemy.barrageShotsRemaining ?? 0) - 1);
        enemy.barrageShotTimer = BOSS_BARRAGE_SHOT_INTERVAL;
      }

      if ((enemy.barrageShotsRemaining ?? 0) <= 0 && (enemy.attackStyleTimer ?? 0) <= 0) {
        enemy.attackStyle = 'idle';
        enemy.barrageTarget = null;
        enemy.barrageShotTimer = 0;
        enemy.barrageTotalShots = 0;
        enemy.barrageSpreadRadians = 0;
        enemy.barrageSpeed = 0;
        enemy.barrageLife = 0;
      }
    }

    enemy.attackCooldown -= TICK_DT;
    if (!isArctic && enemy.attackCooldown <= 0 && targetPlayer && !designating && !barraging) {
      const burstShots = isArctic ? (phase === 1 ? 3 : phase === 2 ? 4 : 5) : phase === 1 ? 3 : 4;
      const spread = isArctic ? (phase === 1 ? 0.08 : phase === 2 ? 0.11 : 0.14) : phase === 1 ? 0.1 : phase === 2 ? 0.14 : 0.18;
      this.spawnBossPistolBurst(enemy, targetPlayer, burstShots, spread, (isArctic ? 520 : 560) + phase * 30, 1.3);
      enemy.attackStyle = 'pistol';
      enemy.attackStyleTimer = BOSS_PISTOL_BURST_DURATION;
      enemy.velocity.x += enemy.facingRight ? -22 : 22;
      enemy.attackCooldown = isArctic
        ? phase === 1 ? 1.75 : phase === 2 ? 1.42 : 1.14
        : phase === 1 ? 1.55 : phase === 2 ? 1.28 : 1.05;
    }

    enemy.spawnCooldown = (enemy.spawnCooldown ?? 5.8) - TICK_DT;
    if (enemy.spawnCooldown <= 0 && targetPlayer) {
      const minionPosition = this.findMinionSpawnPosition(targetPlayer, enemy);
      if (minionPosition) {
        const minionId = `${isArctic ? 'bear_rider' : 'minion'}_${Math.random().toString(36).substring(7)}`;
        if (isArctic) {
          const variant = phase >= 3 ? 'lancer' : 'rifle';
          this.state.enemies[minionId] = {
            id: minionId,
            type: 'bearRider',
            variant,
            position: minionPosition,
            velocity: { x: targetPlayer.position.x >= minionPosition.x ? 160 : -160, y: 0 },
            facingRight: targetPlayer.position.x >= minionPosition.x,
            life: 42 + phase * 8,
            maxLife: 42 + phase * 8,
            width: 104,
            height: 88,
            attackCooldown: variant === 'lancer' ? 1.1 : 1.2,
            abilityCooldown: BEAR_RIDER_BURST_COOLDOWN,
            patrolOriginX: minionPosition.x,
            patrolRange: 18 * TILE_SIZE,
            bossSummonedById: enemy.id,
          };
          enemy.spawnCooldown = phase === 1 ? 6.8 : phase === 2 ? 5.5 : 4.4;
        } else {
          this.state.enemies[minionId] = {
            id: minionId,
            type: 'minion',
            position: minionPosition,
            velocity: { x: targetPlayer.position.x >= minionPosition.x ? 160 : -160, y: 0 },
            facingRight: targetPlayer.position.x >= minionPosition.x,
            life: 30 + (phase - 1) * 5,
            maxLife: 30 + (phase - 1) * 5,
            width: 48,
            height: 48,
            attackCooldown: Math.max(1.4, 2.1 - phase * 0.12),
            bossSummonedById: enemy.id,
          };
          enemy.spawnCooldown = phase === 1 ? 6.1 : phase === 2 ? 5.1 : 4.3;
        }
      } else {
        enemy.spawnCooldown = 1.1;
      }
    }

    if (!isArctic && targetPlayer) {
      enemy.supportSummonCooldown = Math.max(0, (enemy.supportSummonCooldown ?? 5.4) - TICK_DT);
      const activeSummonedLaunchers = Object.values(this.state.enemies).filter(
        (candidate) => candidate.type === 'launcher' && candidate.bossSummonedById === enemy.id,
      ).length;
      if (
        (enemy.supportSummonCooldown ?? 0) <= 0 &&
        activeSummonedLaunchers < BOSS_SUMMONED_LAUNCHER_LIMIT &&
        this.spawnBossSummonedLauncher(enemy, targetPlayer, phase, arenaLeft, arenaRight)
      ) {
        enemy.supportSummonCooldown = phase === 1 ? 8.4 : phase === 2 ? 7.1 : 5.8;
      } else if ((enemy.supportSummonCooldown ?? 0) <= 0) {
        enemy.supportSummonCooldown = 1.2;
      }
    }

    if (!designating && !barraging) {
      enemy.abilityCooldown = (enemy.abilityCooldown ?? 4.8) - TICK_DT;
    }
    if (!designating && !barraging && enemy.abilityCooldown <= 0 && targetPlayer) {
      const markerX = this.clamp(
        targetPlayer.position.x + PLAYER_SIZE.width / 2 + targetPlayer.velocity.x * 0.3,
        arenaLeft + 40,
        goalArea.x - 40,
      );
      const markerFloorTop = this.getGroundFloorTopYAtX(markerX);
      enemy.attackStyle = 'designator';
      enemy.designatorTarget = {
        x: markerX,
        y: markerFloorTop - 24,
      };
      enemy.designatorTimer = Math.max(
        isArctic ? 0.68 : 0.56,
        (isArctic ? BOSS_DESIGNATOR_DURATION + 0.16 : BOSS_DESIGNATOR_DURATION) - (phase - 1) * 0.08,
      );
      enemy.attackStyleTimer = enemy.designatorTimer;
      enemy.velocity.x *= 0.35;
    }
  }

  private getArcticPretzelBombCount(phase: number) {
    if (phase <= 1) {
      return 1;
    }

    if (phase === 2) {
      return 1 + Math.floor(Math.random() * 3);
    }

    return 5 + Math.floor(Math.random() * 2);
  }

  private spawnArcticPretzelBombVolley(
    enemy: EnemyState,
    targetPosition: Vector2,
    arenaLeft: number,
    arenaRight: number,
    phase: number,
  ) {
    const bombCount = this.getArcticPretzelBombCount(phase);
    const totalSpread = bombCount <= 1 ? 0 : Math.min(280, 74 * (bombCount - 1));
    const spreadStart = -totalSpread / 2;
    const spreadStep = bombCount <= 1 ? 0 : totalSpread / (bombCount - 1);

    for (let index = 0; index < bombCount; index += 1) {
      const offsetX = spreadStart + spreadStep * index + (Math.random() * 28 - 14);
      this.spawnArcticPretzelBomb(
        enemy,
        {
          ...targetPosition,
          x: targetPosition.x + offsetX,
        },
        arenaLeft,
        arenaRight,
      );
    }
  }

  private spawnArcticPretzelBomb(
    enemy: EnemyState,
    targetPosition: Vector2,
    arenaLeft: number,
    arenaRight: number,
  ) {
    const landingX = this.clamp(
      targetPosition.x + (Math.random() > 0.5 ? 54 : -54),
      arenaLeft + 56,
      arenaRight - 56,
    );
    const landingY = this.getGroundFloorTopYAtX(landingX) - PRETZEL_BOMB_GROUND_OFFSET;
    const bossCenterX = enemy.position.x + enemy.width / 2;
    const bossCenterY = enemy.position.y + enemy.height * 0.34;
    const dx = landingX - bossCenterX;
    const dy = landingY - bossCenterY;
    const travelTime = PRETZEL_BOMB_TRAVEL_TIME;
    const bulletId = `pretzel_${Math.random().toString(36).substring(7)}`;

    this.state.bullets[bulletId] = {
      id: bulletId,
      position: { x: bossCenterX, y: bossCenterY },
      velocity: {
        x: dx / travelTime,
        y: (dy - 0.5 * PRETZEL_BOMB_GRAVITY * travelTime * travelTime) / travelTime,
      },
      ownerId: enemy.id,
      life: PRETZEL_BOMB_LIFE,
      type: 'rocket',
      isEnemy: true,
      projectileSkin: 'pretzelBomb',
      damage: PRETZEL_BOMB_DAMAGE,
      pretzelLanded: false,
      pretzelGroundY: landingY,
      pretzelGravity: PRETZEL_BOMB_GRAVITY,
      pretzelFuseRemaining: PRETZEL_BOMB_FUSE_SECONDS,
      pretzelDetonating: false,
      pretzelDetonationElapsed: 0,
      pretzelExplosionApplied: false,
    };
  }

  private spawnArcticFishMissile(enemy: EnemyState, targetPosition: Vector2) {
    const bulletId = `fish_rocket_${Math.random().toString(36).substring(7)}`;
    const closestPlayer = this.getClosestActivePlayer(targetPosition);
    const origin = {
      x: targetPosition.x,
      y: this.getGroundFloorTopYAtX(targetPosition.x) - 18,
    };
    const targetCenterX = closestPlayer
      ? closestPlayer.position.x + PLAYER_SIZE.width / 2
      : targetPosition.x + (enemy.facingRight ? 120 : -120);
    const horizontalDirection = Math.sign(targetCenterX - origin.x) || (enemy.facingRight ? 1 : -1);

    this.state.bullets[bulletId] = {
      id: bulletId,
      position: origin,
      velocity: {
        x: horizontalDirection * 210,
        y: -ARCTIC_FISH_MISSILE_SPEED,
      },
      ownerId: enemy.id,
      life: ARCTIC_FISH_MISSILE_LIFE,
      type: 'rocket',
      isEnemy: true,
      projectileSkin: 'fishMissile',
      launchDelay: ARCTIC_FISH_MISSILE_LAUNCH_DELAY,
      splitTimer: ARCTIC_FISH_MISSILE_SPLIT_TIME,
    };
    this.emitToRoom('playSound', 'fishMissileFlight');
  }

  private splitFishMissile(bullet: BulletState) {
    const closestPlayer = this.getClosestActivePlayer(bullet.position);
    const baseAngle = closestPlayer
      ? Math.atan2(
          closestPlayer.position.y + PLAYER_SIZE.height / 2 - bullet.position.y,
          closestPlayer.position.x + PLAYER_SIZE.width / 2 - bullet.position.x,
        )
      : Math.atan2(bullet.velocity.y, bullet.velocity.x);
    const splitAngles = [
      baseAngle - ARCTIC_FISH_MINI_MISSILE_SPREAD,
      baseAngle + ARCTIC_FISH_MINI_MISSILE_SPREAD,
    ];

    for (const angle of splitAngles) {
      const bulletId = `fish_split_${Math.random().toString(36).substring(7)}`;
      this.state.bullets[bulletId] = {
        id: bulletId,
        position: { ...bullet.position },
        velocity: {
          x: Math.cos(angle) * ARCTIC_FISH_MINI_MISSILE_SPEED,
          y: Math.sin(angle) * ARCTIC_FISH_MINI_MISSILE_SPEED,
        },
        ownerId: bullet.ownerId,
        life: ARCTIC_FISH_MINI_MISSILE_LIFE,
        type: 'rocket',
        isEnemy: true,
        projectileSkin: 'fishMiniMissile',
        homingTurnSpeed: ARCTIC_FISH_MINI_MISSILE_TURN_SPEED,
        homingSpeed: ARCTIC_FISH_MINI_MISSILE_SPEED,
      };
    }
  }

  private applyArcticArtilleryStrike(position: Vector2, radius: number, damage: number) {
    this.spawnPredatorExplosion(position, radius);

    for (const playerId in this.state.players) {
      const player = this.state.players[playerId];
      if (player.isDead || player.finished || this.isPlayerInvulnerable(player)) {
        continue;
      }

      const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
      const playerCenterY = player.position.y + PLAYER_SIZE.height / 2;
      const dx = playerCenterX - position.x;
      const dy = playerCenterY - position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > radius) {
        continue;
      }

      this.damagePlayer(player, damage, Math.sign(dx || 1) * 360, 280);
    }
  }

  private getBossPhase(enemy: EnemyState) {
    const lifeRatio = enemy.maxLife > 0 ? enemy.life / enemy.maxLife : 0;
    if (lifeRatio <= 0.33) {
      return 3;
    }

    if (lifeRatio <= 0.66) {
      return 2;
    }

    return 1;
  }

  private updateGroundHunterEnemy(enemy: EnemyState) {
    const closestPlayer = this.getClosestActivePlayer(enemy.position);
    const isBearRider = enemy.type === 'bearRider';
    const isLancer = enemy.variant === 'lancer';
    const moveSpeed = isBearRider ? (isLancer ? 195 : 150) : 150;
    const attackRange = isBearRider ? (isLancer ? BEAR_RIDER_LANCER_RANGE : BEAR_RIDER_SHOT_RANGE) : 420;

    if (closestPlayer) {
      const dxToPlayer = closestPlayer.position.x - enemy.position.x;
      const dyToPlayer = closestPlayer.position.y - enemy.position.y;
      const distanceToPlayer = Math.sqrt(dxToPlayer * dxToPlayer + dyToPlayer * dyToPlayer);
      const playerInRange = distanceToPlayer <= attackRange;
      const horizontalDistance = Math.abs(dxToPlayer);
      const verticalDistance = Math.abs(dyToPlayer);

      if (playerInRange) {
        if (isLancer) {
          const shouldCharge = horizontalDistance < 220 && verticalDistance < 120;
          enemy.velocity.x = dxToPlayer >= 0
            ? shouldCharge ? 320 : moveSpeed * 0.92
            : shouldCharge ? -320 : -moveSpeed * 0.92;
        } else {
          const desiredSpacing = 190;
          if (horizontalDistance < desiredSpacing && verticalDistance < 140) {
            enemy.velocity.x *= 0.42;
          } else {
            enemy.velocity.x = dxToPlayer >= 0 ? moveSpeed : -moveSpeed;
          }
        }
      } else if (enemy.patrolOriginX !== undefined && enemy.patrolRange !== undefined) {
        const patrolLeft = enemy.patrolOriginX - enemy.patrolRange / 2;
        const patrolRight = enemy.patrolOriginX + enemy.patrolRange / 2;
        if (enemy.position.x <= patrolLeft) {
          enemy.facingRight = true;
        } else if (enemy.position.x >= patrolRight) {
          enemy.facingRight = false;
        }
        enemy.velocity.x = enemy.facingRight ? moveSpeed * 0.65 : -moveSpeed * 0.65;
      } else {
        enemy.velocity.x = dxToPlayer >= 0 ? moveSpeed : -moveSpeed;
      }

      enemy.facingRight = enemy.velocity.x >= 0;
    }

    if (isBearRider) {
      enemy.velocity.x += this.getBearRiderSeparationVelocity(enemy);
      enemy.velocity.x = this.clamp(enemy.velocity.x, isLancer ? -340 : -220, isLancer ? 340 : 220);
    }

    const nextX = enemy.position.x + enemy.velocity.x * TICK_DT;
    const probeRect = { x: nextX, y: enemy.position.y, width: enemy.width, height: enemy.height };
    let hitWall = false;
    for (const collider of this.colliders) {
      if (checkCollision(probeRect, collider)) {
        hitWall = true;
        break;
      }
    }

    enemy.velocity.y += 1200 * TICK_DT;

    if (hitWall && enemy.velocity.y >= 0 && this.isEnemyGrounded(enemy)) {
      enemy.velocity.y = isBearRider ? BEAR_RIDER_JUMP_VELOCITY : -600;
      if (enemy.patrolOriginX !== undefined && enemy.patrolRange !== undefined) {
        enemy.facingRight = !enemy.facingRight;
        enemy.velocity.x = enemy.facingRight ? moveSpeed : -moveSpeed;
      }
    }

    if (!hitWall) {
      enemy.position.x = nextX;
    }

    enemy.position.y += enemy.velocity.y * TICK_DT;
    const yRect = { x: enemy.position.x, y: enemy.position.y, width: enemy.width, height: enemy.height };
    for (const collider of this.colliders) {
      if (!checkCollision(yRect, collider)) {
        continue;
      }

      if (enemy.velocity.y > 0) {
        enemy.position.y = collider.y - enemy.height;
      } else if (enemy.velocity.y < 0) {
        enemy.position.y = collider.y + collider.height;
      }
      enemy.velocity.y = 0;
      break;
    }

    if (isBearRider) {
      this.resolveBearRiderOverlap(enemy);
    }

    enemy.attackCooldown -= TICK_DT;
    if (isBearRider && enemy.abilityCooldown !== undefined) {
      enemy.abilityCooldown = Math.max(0, enemy.abilityCooldown - TICK_DT);
    }
    if (enemy.attackCooldown > 0 || !closestPlayer) {
      return;
    }

    if (isLancer) {
      const dxToPlayer = closestPlayer.position.x - enemy.position.x;
      const dyToPlayer = closestPlayer.position.y - enemy.position.y;
      const horizontalDistance = Math.abs(dxToPlayer);
      const verticalDistance = Math.abs(dyToPlayer);
      enemy.attackCooldown =
        horizontalDistance < 220 && verticalDistance < 120
          ? 1.8
          : 0.45;
      return;
    }

    const dx = (closestPlayer.position.x + PLAYER_SIZE.width / 2) - (enemy.position.x + enemy.width / 2);
    const dy = (closestPlayer.position.y + PLAYER_SIZE.height / 2) - (enemy.position.y + enemy.height / 2);
    if (isBearRider && Math.abs(dy) > 150) {
      enemy.attackCooldown = 0.35;
      return;
    }
    const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
    const speed = isBearRider ? 380 : 400;
    const origin = { x: enemy.position.x + enemy.width / 2, y: enemy.position.y + enemy.height * 0.45 };
    const baseAngle = Math.atan2(dy, dx);

    if (isBearRider && (enemy.abilityCooldown ?? 0) <= 0) {
      for (const angleOffset of [-BEAR_RIDER_BURST_SPREAD, 0, BEAR_RIDER_BURST_SPREAD]) {
        const bulletId = `ebullet_${Math.random().toString(36).substring(7)}`;
        this.state.bullets[bulletId] = {
          id: bulletId,
          position: { ...origin },
          velocity: { x: Math.cos(baseAngle + angleOffset) * speed, y: Math.sin(baseAngle + angleOffset) * speed },
          ownerId: enemy.id,
          life: 2.45,
          type: 'bullet',
          isEnemy: true,
          projectileSkin: 'fishBullet',
        };
      }
      enemy.abilityCooldown = BEAR_RIDER_BURST_COOLDOWN;
      enemy.attackCooldown = BEAR_RIDER_SHOOT_COOLDOWN;
    } else {
      const bulletId = `ebullet_${Math.random().toString(36).substring(7)}`;
      this.state.bullets[bulletId] = {
        id: bulletId,
        position: { ...origin },
        velocity: { x: (dx / dist) * speed, y: (dy / dist) * speed },
        ownerId: enemy.id,
        life: isBearRider ? 2.45 : 2.0,
        type: 'bullet',
        isEnemy: true,
        projectileSkin: isBearRider ? 'fishBullet' : 'default',
      };
      enemy.attackCooldown = isBearRider ? BEAR_RIDER_SHOOT_COOLDOWN : 2.0;
    }
    if (isBearRider) {
      enemy.velocity.x *= 0.35;
    }
  }

  private getBearRiderSeparationVelocity(enemy: EnemyState) {
    let separationVelocity = 0;
    const enemyCenterX = enemy.position.x + enemy.width / 2;
    const enemyCenterY = enemy.position.y + enemy.height / 2;

    for (const other of Object.values(this.state.enemies)) {
      if (other.id === enemy.id || other.type !== 'bearRider') {
        continue;
      }

      const otherCenterX = other.position.x + other.width / 2;
      const otherCenterY = other.position.y + other.height / 2;
      const horizontalDelta = enemyCenterX - otherCenterX;
      const verticalDelta = Math.abs(enemyCenterY - otherCenterY);
      if (verticalDelta > 40) {
        continue;
      }

      const horizontalDistance = Math.abs(horizontalDelta);
      if (horizontalDistance >= BEAR_RIDER_SEPARATION_DISTANCE) {
        continue;
      }

      const pushDirection = horizontalDistance > 0.1
        ? Math.sign(horizontalDelta)
        : (enemy.id < other.id ? -1 : 1);
      separationVelocity += pushDirection * (BEAR_RIDER_SEPARATION_DISTANCE - horizontalDistance) * 3.2;
    }

    return this.clamp(separationVelocity, -180, 180);
  }

  private resolveBearRiderOverlap(enemy: EnemyState) {
    const maxWorldX = this.currentLevelAuthoring.width * TILE_SIZE - enemy.width;
    for (const other of Object.values(this.state.enemies)) {
      if (other.id === enemy.id || other.type !== 'bearRider') {
        continue;
      }

      if (
        enemy.position.y + enemy.height <= other.position.y ||
        other.position.y + other.height <= enemy.position.y
      ) {
        continue;
      }

      const enemyCenterX = enemy.position.x + enemy.width / 2;
      const otherCenterX = other.position.x + other.width / 2;
      const minimumGap = (enemy.width + other.width) * 0.48;
      const overlap = minimumGap - Math.abs(enemyCenterX - otherCenterX);
      if (overlap <= 0) {
        continue;
      }

      const direction = enemyCenterX >= otherCenterX ? 1 : -1;
      enemy.position.x = this.clamp(enemy.position.x + direction * overlap * 0.52, 0, maxWorldX);
    }
  }

  private isEnemyGrounded(enemy: EnemyState) {
    const groundRect = {
      x: enemy.position.x,
      y: enemy.position.y + 1,
      width: enemy.width,
      height: enemy.height,
    };

    return this.colliders.some((collider) => checkCollision(groundRect, collider));
  }

  private getClosestActivePlayer(origin: Vector2) {
    let closestPlayer: PlayerState | null = null;
    let minDistance = Infinity;

    for (const playerId in this.state.players) {
      const player = this.state.players[playerId];
      if (player.isDead || player.finished) {
        continue;
      }

      const dx = player.position.x - origin.x;
      const dy = player.position.y - origin.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < minDistance) {
        minDistance = dist;
        closestPlayer = player;
      }
    }

    return closestPlayer;
  }

  private buildMovingHazards(timer: number, previousHazards: Record<string, GameState['hazards'][string]>) {
    const baseHazards = getMovingHazards(
      this.state.mapIndex ?? DEFAULT_MAP_INDEX,
      timer,
      this.customMapLayout || undefined,
      this.currentLevelAuthoring,
    );

    const nextHazards: Record<string, GameState['hazards'][string]> = {};
    for (const hazardId in baseHazards) {
      const baseHazard = baseHazards[hazardId];
      if (this.destroyedHazardIds.has(hazardId)) {
        continue;
      }

      const previousHazard = previousHazards[hazardId];
      const nextHazard = {
        ...baseHazard,
        life: previousHazard?.life,
        maxLife: previousHazard?.maxLife,
        freezeCooldown: previousHazard?.freezeCooldown,
        frozenPlayerId: previousHazard?.frozenPlayerId,
      };

      if (baseHazard.kind === 'iceTrap' && isNorthernTheme(this.currentTheme)) {
        nextHazard.life = previousHazard?.life ?? ICE_TRAP_LIFE;
        nextHazard.maxLife = previousHazard?.maxLife ?? ICE_TRAP_LIFE;
        nextHazard.freezeCooldown = Math.max(0, (previousHazard?.freezeCooldown ?? 0) - TICK_DT);
        if ((nextHazard.freezeCooldown ?? 0) > 0) {
          nextHazard.position = { ...baseHazard.position };
        } else {
          nextHazard.freezeCooldown = 0;
          nextHazard.frozenPlayerId = null;
          const currentPosition = previousHazard?.position ?? baseHazard.position;
          const targetPlayer = this.getClosestActivePlayer(currentPosition);
          if (targetPlayer) {
            const targetPosition = {
              x: targetPlayer.position.x + PLAYER_SIZE.width / 2,
              y: targetPlayer.position.y + PLAYER_SIZE.height / 2,
            };
            const dx = targetPosition.x - currentPosition.x;
            const dy = targetPosition.y - currentPosition.y;
            const distance = Math.hypot(dx, dy);
            if (distance > 0.001) {
              const step = Math.min(distance, ICE_TRAP_FOLLOW_SPEED * TICK_DT);
              nextHazard.position = {
                x: currentPosition.x + (dx / distance) * step,
                y: currentPosition.y + (dy / distance) * step,
              };
            } else {
              nextHazard.position = { ...currentPosition };
            }
          } else {
            nextHazard.position = { ...currentPosition };
          }
        }
      }

      nextHazards[hazardId] = nextHazard;
    }

    return nextHazards;
  }

  private getClosestPlayerWithinScreenRange(origin: Vector2) {
    let closestPlayer: PlayerState | null = null;
    let minDistance = Infinity;

    for (const playerId in this.state.players) {
      const player = this.state.players[playerId];
      if (player.isDead || player.finished) {
        continue;
      }

      const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
      const playerCenterY = player.position.y + PLAYER_SIZE.height / 2;
      const dx = playerCenterX - origin.x;
      const dy = playerCenterY - origin.y;
      if (Math.abs(dx) > ENEMY_SCREEN_FIRE_RANGE_X || Math.abs(dy) > ENEMY_SCREEN_FIRE_RANGE_Y) {
        continue;
      }

      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance < minDistance) {
        minDistance = distance;
        closestPlayer = player;
      }
    }

    return closestPlayer;
  }

  private getJetplanePlatformSurfaces(): MovingPlatformSurface[] {
    return Object.values(this.state.enemies)
      .filter((enemy) => enemy.type === 'jetplane')
      .map((enemy) => ({
        x: enemy.position.x + 14,
        y: enemy.position.y + enemy.height * 0.46,
        width: enemy.width - 28,
        height: 12,
        velocity: { ...enemy.velocity },
      }));
  }

  private spawnBossVolley(
    enemy: EnemyState,
    targetPlayer: PlayerState,
    rocketCount: number,
    totalSpreadRadians: number,
    speed: number,
    life: number,
  ) {
    this.spawnBossVolleyAtPosition(
      enemy,
      {
        x: targetPlayer.position.x + PLAYER_SIZE.width / 2,
        y: targetPlayer.position.y + PLAYER_SIZE.height / 2,
      },
      rocketCount,
      totalSpreadRadians,
      speed,
      life,
    );
  }

  private spawnBossVolleyAtPosition(
    enemy: EnemyState,
    targetPosition: Vector2,
    rocketCount: number,
    totalSpreadRadians: number,
    speed: number,
    life: number,
  ) {
    const bossCenterX = enemy.position.x + enemy.width / 2;
    const bossCenterY = enemy.position.y + enemy.height / 2;
    const originX = bossCenterX + (enemy.facingRight ? -8 : 8);
    const originY = bossCenterY - 12;
    const baseAngle = Math.atan2(targetPosition.y - originY, targetPosition.x - originX);
    const spreadStart = -totalSpreadRadians / 2;
    const spreadStep = rocketCount <= 1 ? 0 : totalSpreadRadians / (rocketCount - 1);

    for (let index = 0; index < rocketCount; index++) {
      const angle = baseAngle + spreadStart + spreadStep * index;
      this.spawnEnemyRocket(
        enemy,
        { x: originX, y: originY },
        { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        life,
        enemy.variant === 'arcticInspector'
          ? { projectileSkin: 'pretzelBomb', damage: PRETZEL_BOMB_DAMAGE }
          : undefined,
      );
    }
  }

  private spawnBossVolleyShot(
    enemy: EnemyState,
    targetPosition: Vector2,
    shotIndex: number,
    rocketCount: number,
    totalSpreadRadians: number,
    speed: number,
    life: number,
  ) {
    const bossCenterX = enemy.position.x + enemy.width / 2;
    const bossCenterY = enemy.position.y + enemy.height / 2;
    const origin = {
      x: bossCenterX + (enemy.facingRight ? -8 : 8),
      y: bossCenterY - 12,
    };
    const baseAngle = Math.atan2(targetPosition.y - origin.y, targetPosition.x - origin.x);
    const spreadStart = -totalSpreadRadians / 2;
    const spreadStep = rocketCount <= 1 ? 0 : totalSpreadRadians / (rocketCount - 1);
    const angle = baseAngle + spreadStart + spreadStep * shotIndex;
    this.spawnEnemyRocket(
      enemy,
      origin,
      { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
      life,
      enemy.variant === 'arcticInspector'
        ? { projectileSkin: 'pretzelBomb', damage: PRETZEL_BOMB_DAMAGE }
        : undefined,
    );
  }

  private spawnBossPistolBurst(
    enemy: EnemyState,
    targetPlayer: PlayerState,
    shotCount: number,
    totalSpreadRadians: number,
    speed: number,
    life: number,
  ) {
    const bossCenterX = enemy.position.x + enemy.width / 2;
    const bossCenterY = enemy.position.y + enemy.height / 2;
    const originX = bossCenterX + (enemy.facingRight ? 24 : -24);
    const originY = bossCenterY + 18;
    const targetX = targetPlayer.position.x + PLAYER_SIZE.width / 2;
    const targetY = targetPlayer.position.y + PLAYER_SIZE.height * 0.45;
    const baseAngle = Math.atan2(targetY - originY, targetX - originX);
    const spreadStart = -totalSpreadRadians / 2;
    const spreadStep = shotCount <= 1 ? 0 : totalSpreadRadians / (shotCount - 1);

    for (let index = 0; index < shotCount; index++) {
      const angle = baseAngle + spreadStart + spreadStep * index;
      const bulletId = 'ebullet_' + Math.random().toString(36).substring(7);
      this.state.bullets[bulletId] = {
        id: bulletId,
        position: { x: originX, y: originY },
        velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        ownerId: enemy.id,
        life,
        type: 'bullet',
        isEnemy: true,
        projectileSkin: 'aircraftBullet',
      };
    }
  }

  private spawnEnemyRocket(
    enemy: EnemyState,
    position: Vector2,
    velocity: Vector2,
    life: number,
    options?: { projectileSkin?: BulletState['projectileSkin']; damage?: number },
  ) {
    const bulletId = 'rocket_' + Math.random().toString(36).substring(7);
    this.state.bullets[bulletId] = {
      id: bulletId,
      position,
      velocity,
      ownerId: enemy.id,
      life,
      type: 'rocket',
      isEnemy: true,
      projectileSkin: options?.projectileSkin ?? 'guidedRocket',
      damage: options?.damage,
    };
  }

  private updatePretzelBombState(bullet: BulletState) {
    if (!bullet.pretzelLanded) {
      bullet.velocity.y += (bullet.pretzelGravity ?? PRETZEL_BOMB_GRAVITY) * TICK_DT;
      bullet.position.x += bullet.velocity.x * TICK_DT;
      bullet.position.y += bullet.velocity.y * TICK_DT;

      const landingY = bullet.pretzelGroundY ?? (this.getGroundFloorTopYAtX(bullet.position.x) - PRETZEL_BOMB_GROUND_OFFSET);
      if (bullet.position.y < landingY) {
        return false;
      }

      bullet.position.y = landingY;
      bullet.velocity.x = 0;
      bullet.velocity.y = 0;
      bullet.pretzelLanded = true;
      bullet.pretzelFuseRemaining = PRETZEL_BOMB_FUSE_SECONDS;
      bullet.pretzelDetonating = false;
      bullet.pretzelDetonationElapsed = 0;
      return false;
    }

    if (!bullet.pretzelDetonating) {
      bullet.position.y = bullet.pretzelGroundY ?? bullet.position.y;
      bullet.pretzelFuseRemaining = Math.max(0, (bullet.pretzelFuseRemaining ?? PRETZEL_BOMB_FUSE_SECONDS) - TICK_DT);
      if ((bullet.pretzelFuseRemaining ?? 0) > 0) {
        return false;
      }

      bullet.pretzelDetonating = true;
      bullet.pretzelDetonationElapsed = 0;
    }

    bullet.pretzelDetonationElapsed = (bullet.pretzelDetonationElapsed ?? 0) + TICK_DT;
    if (
      !bullet.pretzelExplosionApplied &&
      (bullet.pretzelDetonationElapsed ?? 0) >= PRETZEL_BOMB_EXPLOSION_DAMAGE_DELAY
    ) {
      this.applyPretzelBombExplosion(bullet);
      bullet.pretzelExplosionApplied = true;
    }

    return (bullet.pretzelDetonationElapsed ?? 0) >= PRETZEL_BOMB_DETONATION_DURATION;
  }

  private applyPretzelBombExplosion(bullet: BulletState) {
    for (const player of Object.values(this.state.players)) {
      if (player.isDead || this.isPlayerInvulnerable(player)) {
        continue;
      }

      const dx = player.position.x + PLAYER_SIZE.width / 2 - bullet.position.x;
      const dy = player.position.y + PLAYER_SIZE.height / 2 - bullet.position.y;
      if (Math.hypot(dx, dy) > PRETZEL_BOMB_EXPLOSION_RADIUS) {
        continue;
      }

      this.damagePlayer(player, bullet.damage ?? PRETZEL_BOMB_DAMAGE, Math.sign(dx || 1) * 420, 320);
    }
  }

  private findMinionSpawnPosition(targetPlayer: PlayerState, boss: EnemyState) {
    const isArctic = boss.variant === 'arcticInspector';
    const minionWidth = isArctic ? 104 : 48;
    const minionHeight = isArctic ? 88 : 48;
    const fallbackX = targetPlayer.position.x + (Math.random() > 0.5 ? -96 : 96);
    const candidateXs = [
      fallbackX,
      targetPlayer.position.x,
      targetPlayer.position.x - 128,
      targetPlayer.position.x + 128,
      boss.position.x - 96,
    ];

    for (const candidateX of candidateXs) {
      const candidate = this.findGroundCombatSpawnPosition(candidateX, minionWidth, minionHeight);
      if (this.isGroundSpawnPositionVacant(candidate.x, candidate.y, minionWidth, minionHeight, 20, [boss.id])) {
        return candidate;
      }
    }

    const fallbackPosition = this.findGroundCombatSpawnPosition(boss.position.x, minionWidth, minionHeight);
    return this.isGroundSpawnPositionVacant(fallbackPosition.x, fallbackPosition.y, minionWidth, minionHeight, 20, [boss.id])
      ? fallbackPosition
      : null;
  }

  private isGroundFloorTileX(tileX: number) {
    return this.currentLevelAuthoring.groundSegments.some((segment) => tileX >= segment.startX && tileX <= segment.endX);
  }

  private isGroundFloorRectSupported(worldX: number, width: number) {
    const minTileX = Math.floor((worldX + 2) / TILE_SIZE);
    const maxTileX = Math.floor((worldX + width - 2) / TILE_SIZE);
    for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
      if (!this.isGroundFloorTileX(tileX)) {
        return false;
      }
    }
    return true;
  }

  private isGroundSpawnPositionClear(worldX: number, worldY: number, width: number, height: number) {
    const rect = { x: worldX, y: worldY, width, height };
    return !this.colliders.some((collider) => checkCollision(rect, collider));
  }

  private isGroundSpawnPositionVacant(
    worldX: number,
    worldY: number,
    width: number,
    height: number,
    padding: number = 0,
    ignoreEnemyIds: string[] = [],
  ) {
    if (!this.isGroundSpawnPositionClear(worldX, worldY, width, height)) {
      return false;
    }

    const paddedRect = {
      x: worldX - padding,
      y: worldY,
      width: width + padding * 2,
      height,
    };
    const ignoredIds = new Set(ignoreEnemyIds);
    return !Object.values(this.state.enemies).some((enemy) => {
      if (ignoredIds.has(enemy.id) || enemy.type === 'jetplane') {
        return false;
      }

      return checkCollision(paddedRect, {
        x: enemy.position.x,
        y: enemy.position.y,
        width: enemy.width,
        height: enemy.height,
      });
    });
  }

  private findBossSummonedLauncherSpawnPosition(
    boss: EnemyState,
    targetPlayer: PlayerState,
    arenaLeft: number,
    arenaRight: number,
  ) {
    const launcherWidth = 92;
    const launcherHeight = 74;
    const candidateXs = [
      targetPlayer.position.x - 196,
      targetPlayer.position.x + 116,
      boss.position.x - 240,
      boss.position.x + 160,
      targetPlayer.position.x - 320,
      targetPlayer.position.x + 252,
    ];

    for (const candidateX of candidateXs) {
      const candidate = this.findGroundCombatSpawnPosition(candidateX, launcherWidth, launcherHeight, arenaLeft, arenaRight);
      if (this.isGroundSpawnPositionVacant(candidate.x, candidate.y, launcherWidth, launcherHeight, 28, [boss.id])) {
        return candidate;
      }
    }

    return null;
  }

  private spawnBossSummonedLauncher(
    boss: EnemyState,
    targetPlayer: PlayerState,
    phase: number,
    arenaLeft: number,
    arenaRight: number,
  ) {
    const position = this.findBossSummonedLauncherSpawnPosition(boss, targetPlayer, arenaLeft, arenaRight);
    if (!position) {
      return false;
    }

    const launcherId = `boss_launcher_${Math.random().toString(36).substring(7)}`;
    this.state.enemies[launcherId] = {
      id: launcherId,
      type: 'launcher',
      position,
      velocity: { x: 0, y: 0 },
      facingRight: targetPlayer.position.x >= position.x + 46,
      life: 44 + phase * 10,
      maxLife: 44 + phase * 10,
      width: 92,
      height: 74,
      attackCooldown: Math.max(0.9, 1.8 - phase * 0.16),
      variant: 'standard',
      bossSummonedById: boss.id,
    };
    return true;
  }

  private findGroundCombatSpawnPosition(
    preferredX: number,
    width: number,
    height: number,
    minX: number = 0,
    maxX: number = this.currentLevelAuthoring.width * TILE_SIZE - width,
  ) {
    const worldMaxX = this.currentLevelAuthoring.width * TILE_SIZE - width;
    const clampedMinX = this.clamp(minX, 0, worldMaxX);
    const clampedMaxX = this.clamp(maxX, clampedMinX, worldMaxX);
    const baseX = this.clamp(preferredX, clampedMinX, clampedMaxX);
    const scanStep = Math.max(8, Math.floor(TILE_SIZE / 4));
    const offsets: number[] = [0];
    for (let step = scanStep; step <= 16 * TILE_SIZE; step += scanStep) {
      offsets.push(-step, step);
    }

    for (const offset of offsets) {
      const candidateX = this.clamp(baseX + offset, clampedMinX, clampedMaxX);
      const groundY = this.getGroundFloorTopYAtX(candidateX + width / 2) - height;
      if (!this.isGroundFloorRectSupported(candidateX, width)) {
        continue;
      }
      if (!this.isGroundSpawnPositionClear(candidateX, groundY, width, height)) {
        continue;
      }
      return { x: candidateX, y: groundY };
    }

    let bestFallbackX: number | null = null;
    let bestFallbackY = this.getGroundFloorTopYAtX(baseX + width / 2) - height;
    let bestFallbackDistance = Infinity;
    for (const segment of this.currentLevelAuthoring.groundSegments) {
      const segmentMinX = this.clamp(segment.startX * TILE_SIZE, clampedMinX, clampedMaxX);
      const segmentMaxX = this.clamp((segment.endX + 1) * TILE_SIZE - width, segmentMinX, clampedMaxX);
      for (let candidateX = segmentMinX; candidateX <= segmentMaxX; candidateX += scanStep) {
        const groundY = this.getGroundFloorTopYAtX(candidateX + width / 2) - height;
        if (!this.isGroundFloorRectSupported(candidateX, width)) {
          continue;
        }
        if (!this.isGroundSpawnPositionClear(candidateX, groundY, width, height)) {
          continue;
        }
        const distance = Math.abs(candidateX - baseX);
        if (distance < bestFallbackDistance) {
          bestFallbackDistance = distance;
          bestFallbackX = candidateX;
          bestFallbackY = groundY;
        }
      }
    }

    if (bestFallbackX !== null) {
      return { x: bestFallbackX, y: bestFallbackY };
    }

    return { x: baseX, y: this.getGroundFloorTopYAtX(baseX + width / 2) - height };
  }

  private spawnFishLauncherMissile(enemy: EnemyState, origin: Vector2, targetPosition: Vector2) {
    const bulletId = `fish_launcher_${Math.random().toString(36).substring(7)}`;
    const horizontalDirection = Math.sign(targetPosition.x - origin.x) || (enemy.facingRight ? 1 : -1);

    this.state.bullets[bulletId] = {
      id: bulletId,
      position: { ...origin },
      velocity: {
        x: horizontalDirection * 120,
        y: -ARCTIC_FISH_MISSILE_SPEED,
      },
      ownerId: enemy.id,
      life: ARCTIC_FISH_MISSILE_LIFE,
      type: 'rocket',
      isEnemy: true,
      projectileSkin: 'fishMissile',
      launchDelay: ARCTIC_FISH_MISSILE_LAUNCH_DELAY,
      splitTimer: ARCTIC_FISH_MISSILE_SPLIT_TIME,
    };
    this.emitToRoom('playSound', 'fishMissileFlight');
  }

  private updateJetplaneSpawns() {
    if (
      this.state.state !== 'PLAYING' ||
      this.state.bossSpawned ||
      this.state.bossDefeated ||
      this.currentTheme !== 'venezuela'
    ) {
      return;
    }

    const activePlayers = this.getActivePlayers();
    if (activePlayers.length === 0) {
      return;
    }

    const leadPlayerX = Math.max(...activePlayers.map((player) => player.position.x));
    if (leadPlayerX < TILE_SIZE * 12) {
      return;
    }

    const activeJetCount = Object.values(this.state.enemies).filter((enemy) => enemy.type === 'jetplane').length;
    if (activeJetCount >= JETPLANE_ACTIVE_LIMIT) {
      this.jetSpawnTimer = Math.min(this.jetSpawnTimer, 1.25);
      return;
    }

    this.jetSpawnTimer -= TICK_DT;
    if (this.jetSpawnTimer > 0) {
      return;
    }

    this.spawnJetplane(activePlayers);
    this.jetSpawnTimer = JETPLANE_SPAWN_INTERVAL;
  }

  private spawnJetplane(activePlayers: PlayerState[]) {
    if (activePlayers.length === 0) {
      return;
    }

    const leadPlayerX = Math.max(...activePlayers.map((player) => player.position.x));
    const backPlayerX = Math.min(...activePlayers.map((player) => player.position.x));
    const direction = this.nextJetSpawnDirection;
    this.nextJetSpawnDirection = direction === 1 ? -1 : 1;

    const altitudeOffsets = [-24, 12, 42, -8];
    const altitudeOffset = altitudeOffsets[this.jetSpawnPatternIndex % altitudeOffsets.length];
    this.jetSpawnPatternIndex += 1;
    const jetY = this.getJetplaneFlightY(altitudeOffset);
    const jetId = 'jet_' + Math.random().toString(36).substring(7);

    this.state.enemies[jetId] = {
      id: jetId,
      type: 'jetplane',
      position: {
        x: direction === 1 ? leadPlayerX + JETPLANE_SPAWN_DISTANCE : backPlayerX - JETPLANE_SPAWN_DISTANCE,
        y: jetY,
      },
      velocity: { x: direction === 1 ? -JETPLANE_HORIZONTAL_SPEED : JETPLANE_HORIZONTAL_SPEED, y: 0 },
      facingRight: direction !== 1,
      life: 20,
      maxLife: 20,
      width: 128,
      height: 64,
      attackCooldown: 1.25,
    };
  }

  private shouldRetireJetplane(enemy: EnemyState) {
    const activePlayers = this.getActivePlayers();
    if (activePlayers.length === 0) {
      return true;
    }

    const leadPlayerX = Math.max(...activePlayers.map((player) => player.position.x));
    const backPlayerX = Math.min(...activePlayers.map((player) => player.position.x));
    return (
      enemy.position.x < backPlayerX - JETPLANE_RETIRE_DISTANCE ||
      enemy.position.x > leadPlayerX + JETPLANE_RETIRE_DISTANCE
    );
  }

  private clearJetplaneThreats() {
    for (const enemyId of Object.keys(this.state.enemies)) {
      if (this.state.enemies[enemyId]?.type === 'jetplane') {
        delete this.state.enemies[enemyId];
      }
    }

    for (const bulletId of Object.keys(this.state.bullets)) {
      const bullet = this.state.bullets[bulletId];
      if (bullet.type === 'rocket' && bullet.isEnemy && bullet.ownerId.startsWith('jet_')) {
        delete this.state.bullets[bulletId];
      }
    }
  }

  private getActivePlayers() {
    return Object.values(this.state.players).filter((player) => !player.isDead && !player.finished);
  }

  private getJetplaneFlightY(offset: number = 0) {
    const groundTopY = this.getGroundFloorTopY();
    const preferredY = groundTopY - JETPLANE_ALTITUDE_ABOVE_GROUND + offset;
    const minVisibleY = Math.max(80, groundTopY - 430);
    const maxVisibleY = groundTopY - 170;
    return this.clamp(preferredY, minVisibleY, maxVisibleY);
  }

  private getJetplaneWavePhase(enemyId: string) {
    let hash = 0;
    for (let index = 0; index < enemyId.length; index += 1) {
      hash = (hash * 31 + enemyId.charCodeAt(index)) % 4096;
    }
    return (hash / 4096) * Math.PI * 2;
  }

  private findFloorTopYAtX(worldX: number) {
    let topY: number | null = null;

    for (const collider of this.colliders) {
      if (worldX < collider.x || worldX > collider.x + collider.width) {
        continue;
      }

      topY = topY === null ? collider.y : Math.min(topY, collider.y);
    }

    return topY;
  }

  private getGroundFloorTopYAtX(worldX: number) {
    const tileX = Math.floor(worldX / TILE_SIZE);
    const floorRow = this.currentLevelAuthoring.height - 2;
    const segment =
      this.currentLevelAuthoring.groundSegments.find((entry) => tileX >= entry.startX && tileX <= entry.endX) ??
      this.currentLevelAuthoring.groundSegments.reduce((closest, entry) => {
        if (!closest) {
          return entry;
        }

        const closestDistance =
          tileX < closest.startX ? closest.startX - tileX : tileX > closest.endX ? tileX - closest.endX : 0;
        const entryDistance =
          tileX < entry.startX ? entry.startX - tileX : tileX > entry.endX ? tileX - entry.endX : 0;
        return entryDistance < closestDistance ? entry : closest;
      }, this.currentLevelAuthoring.groundSegments[0]);

    return (floorRow - ((segment?.depth ?? 2) - 1)) * TILE_SIZE;
  }

  private getGroundFloorTopY() {
    return Math.min(...this.currentLevelAuthoring.groundSegments.map((segment) => this.getGroundFloorTopYAtX(segment.startX * TILE_SIZE)));
  }

  private clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
  }

  private quantize(value: number, step: number = 0.01) {
    if (!Number.isFinite(value)) {
      return 0;
    }

    return Math.round(value / step) * step;
  }

  private quantizeVector(value: Vector2, step: number = 0.1): Vector2 {
    return {
      x: this.quantize(value.x, step),
      y: this.quantize(value.y, step),
    };
  }

  private stringifySignature(value: unknown) {
    return JSON.stringify(value);
  }

  private toPlayerRuntimePatch(player: PlayerState): PlayerRuntimePatch {
    return {
      id: player.id,
      displayName: player.displayName,
      position: this.quantizeVector(player.position, 0.1),
      velocity: this.quantizeVector(player.velocity, 0.1),
      isGrounded: player.isGrounded,
      isWallSliding: player.isWallSliding,
      wallDirection: player.wallDirection,
      dashTimer: this.quantize(player.dashTimer, 0.01),
      dashCooldown: this.quantize(player.dashCooldown, 0.01),
      airDashesLeft: player.airDashesLeft,
      airComboPrimed: player.airComboPrimed,
      airComboGranted: player.airComboGranted,
      score: player.score,
      finished: player.finished,
      lastProcessedSeq: player.lastProcessedSeq,
      facingRight: player.facingRight,
      shootCooldown: this.quantize(player.shootCooldown, 0.01),
      health: this.quantize(player.health, 1),
      maxHealth: this.quantize(player.maxHealth, 1),
      isDead: player.isDead,
      jumpsLeft: player.jumpsLeft,
      airstrikeCharges: player.airstrikeCharges,
      predatorStrikeCharges: player.predatorStrikeCharges,
      fireRateMultiplier: this.quantize(player.fireRateMultiplier, 0.01),
      fireRateBuffTimer: this.quantize(player.fireRateBuffTimer, 0.01),
      weaponType: player.weaponType,
      scopedRifleShotsRemaining: player.scopedRifleShotsRemaining,
      aircraftTimer: this.quantize(player.aircraftTimer, 0.01),
      aircraftMissileCooldown: this.quantize(player.aircraftMissileCooldown, 0.01),
      hazardHitCooldown: this.quantize(player.hazardHitCooldown, 0.01),
      freezeTimer: this.quantize(player.freezeTimer, 0.01),
      moveSpeedMultiplier: this.quantize(player.moveSpeedMultiplier, 0.01),
      jumpForceMultiplier: this.quantize(player.jumpForceMultiplier, 0.01),
      extraJumpCount: player.extraJumpCount,
      talentFireRateMultiplier: this.quantize(player.talentFireRateMultiplier, 0.01),
      projectileSpeedMultiplier: this.quantize(player.projectileSpeedMultiplier, 0.01),
      critChance: this.quantize(player.critChance, 0.01),
      cooldownRecoveryMultiplier: this.quantize(player.cooldownRecoveryMultiplier, 0.01),
      lifestealOnHit: this.quantize(player.lifestealOnHit, 0.01),
      berserkThreshold: this.quantize(player.berserkThreshold, 0.01),
      berserkFireRateMultiplier: this.quantize(player.berserkFireRateMultiplier, 0.01),
      dashCooldownMultiplier: this.quantize(player.dashCooldownMultiplier, 0.01),
      dashStrikeMultiplier: this.quantize(player.dashStrikeMultiplier, 0.01),
      guardianShellTimer: this.quantize(player.guardianShellTimer, 0.01),
      guardianShellStrength: this.quantize(player.guardianShellStrength, 0.1),
      guardianShellCooldown: this.quantize(player.guardianShellCooldown, 0.01),
      emberShotTimer: this.quantize(player.emberShotTimer, 0.01),
      emberShotCooldown: this.quantize(player.emberShotCooldown, 0.01),
      frostBoltTimer: this.quantize(player.frostBoltTimer, 0.01),
      frostBoltCooldown: this.quantize(player.frostBoltCooldown, 0.01),
      timeBubbleTimer: this.quantize(player.timeBubbleTimer, 0.01),
      timeBubbleCooldown: this.quantize(player.timeBubbleCooldown, 0.01),
      novaPulseTimer: this.quantize(player.novaPulseTimer, 0.01),
      overchargeNovaCooldown: this.quantize(player.overchargeNovaCooldown, 0.01),
      phoenixPactReady: player.phoenixPactReady,
      phoenixPactCooldown: this.quantize(player.phoenixPactCooldown, 0.01),
      characterType: player.characterType,
      debug: { ...player.debug },
    };
  }

  private toBulletRuntimePatch(bullet: BulletState): BulletRuntimePatch {
    return {
      id: bullet.id,
      position: this.quantizeVector(bullet.position, 0.1),
      velocity: this.quantizeVector(bullet.velocity, 0.1),
      life: this.quantize(bullet.life, 0.01),
      damage: typeof bullet.damage === 'number' ? this.quantize(bullet.damage, 0.1) : bullet.damage,
      launchDelay: typeof bullet.launchDelay === 'number' ? this.quantize(bullet.launchDelay, 0.01) : bullet.launchDelay,
      splitTimer: typeof bullet.splitTimer === 'number' ? this.quantize(bullet.splitTimer, 0.01) : bullet.splitTimer,
      homingTurnSpeed: typeof bullet.homingTurnSpeed === 'number' ? this.quantize(bullet.homingTurnSpeed, 0.01) : bullet.homingTurnSpeed,
      homingSpeed: typeof bullet.homingSpeed === 'number' ? this.quantize(bullet.homingSpeed, 0.1) : bullet.homingSpeed,
      pretzelLanded: bullet.pretzelLanded,
      pretzelGroundY: typeof bullet.pretzelGroundY === 'number' ? this.quantize(bullet.pretzelGroundY, 0.1) : bullet.pretzelGroundY,
      pretzelGravity: typeof bullet.pretzelGravity === 'number' ? this.quantize(bullet.pretzelGravity, 0.1) : bullet.pretzelGravity,
      pretzelFuseRemaining: typeof bullet.pretzelFuseRemaining === 'number' ? this.quantize(bullet.pretzelFuseRemaining, 0.01) : bullet.pretzelFuseRemaining,
      pretzelDetonating: bullet.pretzelDetonating,
      pretzelDetonationElapsed: typeof bullet.pretzelDetonationElapsed === 'number' ? this.quantize(bullet.pretzelDetonationElapsed, 0.01) : bullet.pretzelDetonationElapsed,
      pretzelExplosionApplied: bullet.pretzelExplosionApplied,
      statusEffect: bullet.statusEffect,
      sourceAbilityId: bullet.sourceAbilityId,
    };
  }

  private toEnemyRuntimePatch(enemy: EnemyState): EnemyRuntimePatch {
    return {
      id: enemy.id,
      position: this.quantizeVector(enemy.position, 0.1),
      velocity: this.quantizeVector(enemy.velocity, 0.1),
      facingRight: enemy.facingRight,
      life: this.quantize(enemy.life, 0.1),
      maxLife: this.quantize(enemy.maxLife, 0.1),
      attackCooldown: this.quantize(enemy.attackCooldown, 0.01),
      spawnCooldown: typeof enemy.spawnCooldown === 'number' ? this.quantize(enemy.spawnCooldown, 0.01) : enemy.spawnCooldown,
      abilityCooldown: typeof enemy.abilityCooldown === 'number' ? this.quantize(enemy.abilityCooldown, 0.01) : enemy.abilityCooldown,
      phase: enemy.phase,
      attackStyle: enemy.attackStyle,
      designatorTarget: enemy.designatorTarget ? this.quantizeVector(enemy.designatorTarget, 0.1) : enemy.designatorTarget,
      designatorTimer: typeof enemy.designatorTimer === 'number' ? this.quantize(enemy.designatorTimer, 0.01) : enemy.designatorTimer,
      attackStyleTimer: typeof enemy.attackStyleTimer === 'number' ? this.quantize(enemy.attackStyleTimer, 0.01) : enemy.attackStyleTimer,
      barrageTarget: enemy.barrageTarget ? this.quantizeVector(enemy.barrageTarget, 0.1) : enemy.barrageTarget,
      barrageShotsRemaining: enemy.barrageShotsRemaining,
      barrageTotalShots: enemy.barrageTotalShots,
      barrageShotTimer: typeof enemy.barrageShotTimer === 'number' ? this.quantize(enemy.barrageShotTimer, 0.01) : enemy.barrageShotTimer,
      barrageSpreadRadians: typeof enemy.barrageSpreadRadians === 'number' ? this.quantize(enemy.barrageSpreadRadians, 0.01) : enemy.barrageSpreadRadians,
      barrageSpeed: typeof enemy.barrageSpeed === 'number' ? this.quantize(enemy.barrageSpeed, 0.1) : enemy.barrageSpeed,
      barrageLife: typeof enemy.barrageLife === 'number' ? this.quantize(enemy.barrageLife, 0.01) : enemy.barrageLife,
      burnTimer: typeof enemy.burnTimer === 'number' ? this.quantize(enemy.burnTimer, 0.01) : enemy.burnTimer,
      burnTickTimer: typeof enemy.burnTickTimer === 'number' ? this.quantize(enemy.burnTickTimer, 0.01) : enemy.burnTickTimer,
      slowTimer: typeof enemy.slowTimer === 'number' ? this.quantize(enemy.slowTimer, 0.01) : enemy.slowTimer,
      auraTickTimer: typeof enemy.auraTickTimer === 'number' ? this.quantize(enemy.auraTickTimer, 0.01) : enemy.auraTickTimer,
      lastDamagedByPlayerId: enemy.lastDamagedByPlayerId,
      supportSummonCooldown: typeof enemy.supportSummonCooldown === 'number' ? this.quantize(enemy.supportSummonCooldown, 0.01) : enemy.supportSummonCooldown,
      bossSummonedById: enemy.bossSummonedById,
    };
  }

  private collectRuntimeDiff<TState extends { id: string }, TPatch extends { id: string }>(
    current: Record<string, TState>,
    lastSignatures: Map<string, string>,
    buildPatch: (state: TState) => TPatch,
  ) {
    const patches: Record<string, TPatch> = {};
    const spawned: Record<string, TState> = {};
    const removed: string[] = [];

    for (const id of Object.keys(current)) {
      const state = current[id];
      const patch = buildPatch(state);
      const nextSignature = this.stringifySignature(patch);
      if (!lastSignatures.has(id)) {
        spawned[id] = state;
        lastSignatures.set(id, nextSignature);
        continue;
      }

      if (lastSignatures.get(id) !== nextSignature) {
        patches[id] = patch;
        lastSignatures.set(id, nextSignature);
      }
    }

    for (const previousId of Array.from(lastSignatures.keys())) {
      if (current[previousId]) {
        continue;
      }

      removed.push(previousId);
      lastSignatures.delete(previousId);
    }

    return { patches, spawned, removed };
  }

  private buildCheckpointPayload(snapshotSeq: number, serverTimeMs: number, playerId?: string, includeAuthoring: boolean = false): StateCheckpointPayload {
    return {
      snapshotSeq,
      serverTimeMs,
      timer: this.quantize(this.state.timer, 0.01),
      playerId,
      metaVersions: { ...this.metaVersions },
      levelId: this.state.levelId,
      levelLabel: this.state.levelLabel,
      operationTitle: this.state.operationTitle,
      theme: this.state.theme,
      state: this.state.state,
      mapIndex: this.state.mapIndex,
      players: this.state.players,
      bullets: this.state.bullets,
      enemies: this.state.enemies,
      pickups: this.state.pickups,
      hazards: this.state.hazards,
      airstrikeBeacon: this.state.airstrikeBeacon,
      predatorSession: this.state.predatorSession,
      predatorExplosions: this.state.predatorExplosions,
      pausedReason: this.state.pausedReason,
      transition: this.state.transition,
      levelAuthoring: includeAuthoring ? this.currentLevelAuthoring : undefined,
      customLayout: includeAuthoring ? (this.customMapLayout ?? undefined) : undefined,
    };
  }

  private emitCheckpointToSocket(socket: LocalServerSocket, playerId?: string) {
    const snapshotSeq = ++this.snapshotSeq;
    const serverTimeMs = Date.now();
    const payload = this.buildCheckpointPayload(snapshotSeq, serverTimeMs, playerId, true);
    socket.compress(false).emit('gameState', payload);
  }

  private emitStateUpdateToSocket(socket: LocalServerSocket, playerId?: string) {
    const snapshotSeq = ++this.snapshotSeq;
    const serverTimeMs = Date.now();
    const payload = this.buildCheckpointPayload(snapshotSeq, serverTimeMs, playerId, true);
    socket.compress(false).emit('stateUpdate', payload);
  }

  private emitReliableCheckpointToRoom(snapshotSeq: number, serverTimeMs: number) {
    const reliableChannel = this.io.to(this.roomCode).compress(false);
    reliableChannel.emit('stateUpdate', this.buildCheckpointPayload(snapshotSeq, serverTimeMs));
  }

  private emitEntitySpawn(reliableChannel: { emit: (event: string, payload: EntitySpawnPayload) => void }, payload: EntitySpawnPayload) {
    reliableChannel.emit('entitySpawn', payload);
  }

  private emitEntityRemove(reliableChannel: { emit: (event: string, payload: EntityRemovePayload) => void }, payload: EntityRemovePayload) {
    reliableChannel.emit('entityRemove', payload);
  }

  private buildMetaStateChangedPayload(snapshotSeq: number, serverTimeMs: number): MetaStateChangedPayload | null {
    const payload: MetaStateChangedPayload = {
      snapshotSeq,
      serverTimeMs,
      timer: this.quantize(this.state.timer, 0.01),
      metaVersions: { ...this.metaVersions },
    };

    let changed = false;

    const pickupsSignature = this.stringifySignature(this.state.pickups);
    if (pickupsSignature !== this.lastPickupsSignature) {
      this.lastPickupsSignature = pickupsSignature;
      this.metaVersions.pickups += 1;
      payload.pickups = this.state.pickups;
      changed = true;
    }

    const hazardsSignature = this.stringifySignature(this.state.hazards);
    if (hazardsSignature !== this.lastHazardsSignature) {
      this.lastHazardsSignature = hazardsSignature;
      this.metaVersions.hazards += 1;
      payload.hazards = this.state.hazards;
      changed = true;
    }

    const predatorSignature = this.stringifySignature({
      predatorSession: this.state.predatorSession,
      predatorExplosions: this.state.predatorExplosions,
    });
    if (predatorSignature !== this.lastPredatorSignature) {
      this.lastPredatorSignature = predatorSignature;
      this.metaVersions.predator += 1;
      payload.predatorSession = this.state.predatorSession;
      payload.predatorExplosions = this.state.predatorExplosions;
      changed = true;
    }

    const metaSignature = this.stringifySignature({
      levelId: this.state.levelId,
      levelLabel: this.state.levelLabel,
      operationTitle: this.state.operationTitle,
      theme: this.state.theme,
      airstrikeBeacon: this.state.airstrikeBeacon,
      pausedReason: this.state.pausedReason,
      transition: this.state.transition,
    });
    if (metaSignature !== this.lastMetaSignature) {
      this.lastMetaSignature = metaSignature;
      this.metaVersions.meta += 1;
      payload.levelId = this.state.levelId;
      payload.levelLabel = this.state.levelLabel;
      payload.operationTitle = this.state.operationTitle;
      payload.theme = this.state.theme;
      payload.airstrikeBeacon = this.state.airstrikeBeacon;
      payload.pausedReason = this.state.pausedReason;
      payload.transition = this.state.transition;
      changed = true;
    }

    if (!changed) {
      return null;
    }

    payload.metaVersions = { ...this.metaVersions };
    return payload;
  }

  private broadcastState() {
    const now = Date.now();
    if (now - this.lastStateBroadcastAt >= this.getStateBroadcastIntervalMs()) {
      const snapshotSeq = ++this.snapshotSeq;
      const serverTimeMs = now;
      const realtimeChannel = this.io.to(this.roomCode).volatile.compress(false);
      const reliableChannel = this.io.to(this.roomCode).compress(false);
      const players = this.collectRuntimeDiff(this.state.players, this.lastPlayerRuntimeSignatures, (player) => this.toPlayerRuntimePatch(player));
      const bullets = this.collectRuntimeDiff(this.state.bullets, this.lastBulletRuntimeSignatures, (bullet) => this.toBulletRuntimePatch(bullet));
      const enemies = this.collectRuntimeDiff(this.state.enemies, this.lastEnemyRuntimeSignatures, (enemy) => this.toEnemyRuntimePatch(enemy));

      const deltaPayload: StateDeltaPayload = {
        snapshotSeq,
        serverTimeMs,
        timer: this.quantize(this.state.timer, 0.01),
        metaVersions: { ...this.metaVersions },
        players: players.patches,
        bullets: bullets.patches,
        enemies: enemies.patches,
      };

      if (Object.keys(players.spawned).length > 0) {
        this.emitEntitySpawn(reliableChannel, {
          snapshotSeq,
          serverTimeMs,
          kind: 'player',
          players: players.spawned,
        });
      }
      if (Object.keys(bullets.spawned).length > 0) {
        this.emitEntitySpawn(reliableChannel, {
          snapshotSeq,
          serverTimeMs,
          kind: 'bullet',
          bullets: bullets.spawned,
        });
      }
      if (Object.keys(enemies.spawned).length > 0) {
        this.emitEntitySpawn(reliableChannel, {
          snapshotSeq,
          serverTimeMs,
          kind: 'enemy',
          enemies: enemies.spawned,
        });
      }
      if (players.removed.length > 0) {
        this.emitEntityRemove(reliableChannel, { snapshotSeq, serverTimeMs, kind: 'player', ids: players.removed });
      }
      if (bullets.removed.length > 0) {
        this.emitEntityRemove(reliableChannel, { snapshotSeq, serverTimeMs, kind: 'bullet', ids: bullets.removed });
      }
      if (enemies.removed.length > 0) {
        this.emitEntityRemove(reliableChannel, { snapshotSeq, serverTimeMs, kind: 'enemy', ids: enemies.removed });
      }

      const metaPayload = this.buildMetaStateChangedPayload(snapshotSeq, serverTimeMs);
      if (metaPayload) {
        reliableChannel.emit('metaStateChanged', metaPayload);
        deltaPayload.metaVersions = { ...this.metaVersions };
      }

      if (Object.keys(deltaPayload.players).length > 0 || Object.keys(deltaPayload.bullets).length > 0 || Object.keys(deltaPayload.enemies).length > 0) {
        realtimeChannel.emit('stateDelta', deltaPayload);
      }

      if (now - this.lastCheckpointBroadcastAt >= this.getStateCheckpointIntervalMs()) {
        this.emitReliableCheckpointToRoom(snapshotSeq, serverTimeMs);
        this.lastCheckpointBroadcastAt = now;
      }

      this.lastStateBroadcastAt = now;
      this.lastSuccessfulBroadcastAt = now;
    }

    if (now - this.lastProgressionStateBroadcastAt >= PROGRESSION_STATE_BROADCAST_INTERVAL_MS) {
      for (const playerId of Object.keys(this.state.players)) {
        this.emitProgressionState(playerId);
      }
      this.lastProgressionStateBroadcastAt = now;
    }

    if (this.dirtyPersistedPlayerIds.size > 0 && now - this.lastPersistenceFlushAt >= PERSISTENCE_FLUSH_INTERVAL_MS) {
      void this.flushDirtyPlayerStates();
    }
  }

  private createAirstrikeBeacon(player: PlayerState, input: PlayerInput): AirstrikeBeaconState {
    const startX = player.position.x + PLAYER_SIZE.width / 2;
    const startY = player.position.y + PLAYER_SIZE.height / 2;
    const fallbackAimX = startX + (player.facingRight ? 420 : -420);
    const fallbackAimY = startY - 120;
    const targetX = Number.isFinite(input.aimX) ? input.aimX : fallbackAimX;
    const targetY = Number.isFinite(input.aimY) ? input.aimY : fallbackAimY;
    const throwTime = AIRSTRIKE_BEACON_THROW_TIME;

    return {
      id: `airstrike_${Math.random().toString(36).slice(2, 9)}`,
      ownerId: player.id,
      position: { x: startX, y: startY },
      velocity: {
        x: (targetX - startX) / throwTime,
        y: (targetY - startY - 0.5 * AIRSTRIKE_BEACON_GRAVITY * throwTime * throwTime) / throwTime,
      },
      landed: false,
      triggerTimer: AIRSTRIKE_BEACON_TRIGGER_TIME,
      radius: AIRSTRIKE_BEACON_RADIUS,
    };
  }

  private collectPickups() {
    for (const playerId in this.state.players) {
      const player = this.state.players[playerId];
      if (player.isDead) continue;

      const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
      const playerCenterY = player.position.y + PLAYER_SIZE.height / 2;

      for (const pickupId in this.state.pickups) {
        const pickup = this.state.pickups[pickupId];
        const dx = pickup.position.x - playerCenterX;
        const dy = pickup.position.y - playerCenterY;
        const distance = Math.sqrt(dx * dx + dy * dy);

        if (distance > pickup.radius + PLAYER_SIZE.width * 0.35) {
          continue;
        }

        if (pickup.type === 'airstrike') {
          player.airstrikeCharges++;
        } else if (pickup.type === 'predatorStrike') {
          player.predatorStrikeCharges++;
        } else if (pickup.type === 'health') {
          player.health = Math.min(player.maxHealth, player.health + HEALTH_PICKUP_HEAL);
        } else if (pickup.type === 'rapidFire') {
          player.fireRateMultiplier = RAPID_FIRE_MULTIPLIER;
          player.fireRateBuffTimer = RAPID_FIRE_DURATION;
        } else if (pickup.type === 'scopedRifle') {
          player.scopedRifleShotsRemaining = SCOPED_RIFLE_SHOT_LIMIT;
          if (player.weaponType !== 'aircraft') {
            player.weaponType = 'scopedRifle';
          }
        } else if (pickup.type === 'aircraft') {
          this.activateAircraftMode(player);
        } else if (pickup.type === 'trumpCoin') {
          this.updatePersistedPlayerState(playerId, (persistedState) => ({
            ...persistedState,
            progression: awardTrumpCoins(persistedState.progression, pickup.amount ?? 1),
          }));
        }

        delete this.state.pickups[pickupId];
      }
    }
  }

  private applyHazardCollisions() {
    for (const playerId in this.state.players) {
      const player = this.state.players[playerId];
      if (player.isDead || player.hazardHitCooldown > 0 || this.isPlayerInvulnerable(player)) {
        continue;
      }

      const playerRect = {
        x: player.position.x,
        y: player.position.y,
        width: PLAYER_SIZE.width,
        height: PLAYER_SIZE.height,
      };

      for (const hazardId in this.state.hazards) {
        const hazard = this.state.hazards[hazardId];
        if (hazard.kind === 'iceTrap' && (hazard.freezeCooldown ?? 0) > 0) {
          continue;
        }
        const hazardRect = {
          x: hazard.position.x - hazard.width / 2,
          y: hazard.position.y - hazard.height / 2,
          width: hazard.width,
          height: hazard.height,
        };

        if (!checkCollision(playerRect, hazardRect)) {
          continue;
        }

        if (hazard.kind === 'iceTrap') {
          this.damagePlayer(player, HAZARD_DAMAGE);
          player.freezeTimer = Math.max(player.freezeTimer, ICE_TRAP_FREEZE_DURATION);
          player.velocity.x = 0;
          player.velocity.y = 0;
          player.dashTimer = 0;
          player.hazardHitCooldown = Math.max(HAZARD_HIT_COOLDOWN, ICE_TRAP_FREEZE_DURATION);
          hazard.freezeCooldown = ICE_TRAP_FREEZE_DURATION + ICE_TRAP_RECOVERY_COOLDOWN;
          hazard.frozenPlayerId = player.id;
          this.emitToRoom('playSound', 'iceTrapFreeze');
        } else {
          const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
          this.damagePlayer(player, HAZARD_DAMAGE);
          player.velocity.x = playerCenterX < hazard.position.x ? -460 : 460;
          player.velocity.y = -420;
          player.hazardHitCooldown = HAZARD_HIT_COOLDOWN;
        }
        break;
      }

      if (player.hazardHitCooldown > 0) {
        continue;
      }
    }
  }

  private updateBarricadeTrapCooldowns() {
    if (this.barricadeTrapCooldowns.size === 0) {
      return;
    }

    for (const [trapId, cooldown] of this.barricadeTrapCooldowns.entries()) {
      const nextCooldown = cooldown - TICK_DT;
      if (nextCooldown <= 0) {
        this.barricadeTrapCooldowns.delete(trapId);
      } else {
        this.barricadeTrapCooldowns.set(trapId, nextCooldown);
      }
    }
  }

  private updateBarricadeTrapTriggers() {
    for (const placement of this.currentLevelAuthoring.artPlacements ?? []) {
      if (placement.assetId !== 'venezuela-warning-barricade' || this.barricadeTrapCooldowns.has(placement.id)) {
        continue;
      }

      const trapTrigger = this.getBarricadeTrapTriggerZone(placement);
      const triggeredByPlayer = Object.values(this.state.players).some((player) => {
        if (player.isDead || player.finished) {
          return false;
        }

        const playerTriggerRect = {
          x: player.position.x - 8,
          y: player.position.y + 6,
          width: PLAYER_SIZE.width + 16,
          height: PLAYER_SIZE.height + 12,
        };
        const playerFootPoint = {
          x: player.position.x + PLAYER_SIZE.width * 0.5,
          y: player.position.y + PLAYER_SIZE.height - 4,
        };
        const playerCorePoint = {
          x: player.position.x + PLAYER_SIZE.width * 0.5,
          y: player.position.y + PLAYER_SIZE.height * 0.58,
        };
        return this.pointInRect(playerFootPoint, trapTrigger.rect)
          || this.pointInRect(playerCorePoint, trapTrigger.rect)
          || this.rectIntersectsRect(playerTriggerRect, trapTrigger.rect)
          || this.circleIntersectsRect(trapTrigger.center, trapTrigger.radius, playerTriggerRect);
      });

      let consumedBulletId: string | null = null;
      if (!triggeredByPlayer) {
        for (const bullet of Object.values(this.state.bullets)) {
          if (bullet.isEnemy) {
            continue;
          }

          const projectileRadius = bullet.type === 'rocket' ? 20 : 10;
          const projectileRect = {
            x: bullet.position.x - projectileRadius,
            y: bullet.position.y - projectileRadius,
            width: projectileRadius * 2,
            height: projectileRadius * 2,
          };
          if (
            this.rectIntersectsRect(projectileRect, trapTrigger.rect)
            || Math.hypot(bullet.position.x - trapTrigger.center.x, bullet.position.y - trapTrigger.center.y) <= trapTrigger.radius + projectileRadius
          ) {
            consumedBulletId = bullet.id;
            break;
          }
        }
      }

      if (!triggeredByPlayer && !consumedBulletId) {
        continue;
      }

      if (consumedBulletId) {
        delete this.state.bullets[consumedBulletId];
      }

      this.triggerBarricadeTrap(placement.id, trapTrigger);
    }
  }

  private getBarricadeTrapTriggerZone(placement: NonNullable<LevelAuthoring['artPlacements']>[number]) {
    const width = placement.tileWidth * TILE_SIZE;
    const height = placement.tileHeight * TILE_SIZE;
    const placementLeft = placement.tileX * TILE_SIZE;
    const placementTop = placement.tileY * TILE_SIZE;
    const rect = {
      x: placementLeft - 28,
      y: placementTop - 8,
      width: width + 56,
      height: height + 34,
    };
    return {
      center: {
        x: placementLeft + width * 0.5,
        y: placementTop + height * 0.3,
      },
      rect,
      radius: Math.max(VENEZUELA_TRAP_TRIGGER_RADIUS + 54, Math.max(rect.width, rect.height) * 0.92),
    };
  }

  private circleIntersectsRect(center: Vector2, radius: number, rect: { x: number; y: number; width: number; height: number }) {
    const nearestX = this.clamp(center.x, rect.x, rect.x + rect.width);
    const nearestY = this.clamp(center.y, rect.y, rect.y + rect.height);
    return Math.hypot(center.x - nearestX, center.y - nearestY) <= radius;
  }

  private rectIntersectsRect(left: { x: number; y: number; width: number; height: number }, right: { x: number; y: number; width: number; height: number }) {
    return left.x < right.x + right.width
      && left.x + left.width > right.x
      && left.y < right.y + right.height
      && left.y + left.height > right.y;
  }

  private pointInRect(point: Vector2, rect: { x: number; y: number; width: number; height: number }) {
    return point.x >= rect.x
      && point.x <= rect.x + rect.width
      && point.y >= rect.y
      && point.y <= rect.y + rect.height;
  }

  private triggerBarricadeTrap(
    trapId: string,
    trapZone: {
      center: Vector2;
      rect: { x: number; y: number; width: number; height: number };
      radius: number;
    },
  ) {
    this.barricadeTrapCooldowns.set(trapId, VENEZUELA_TRAP_TRIGGER_DURATION);
    this.emitToRoom('barricadeTrapTriggered', {
      id: trapId,
      durationMs: Math.round(VENEZUELA_TRAP_TRIGGER_DURATION * 1000),
    });

    for (const player of Object.values(this.state.players)) {
      if (player.isDead || player.finished || player.hazardHitCooldown > 0 || this.isPlayerInvulnerable(player)) {
        continue;
      }

      const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
      const playerCenterY = player.position.y + PLAYER_SIZE.height * 0.55;
      const playerRect = {
        x: player.position.x - 6,
        y: player.position.y + 8,
        width: PLAYER_SIZE.width + 12,
        height: PLAYER_SIZE.height + 8,
      };
      if (
        Math.hypot(playerCenterX - trapZone.center.x, playerCenterY - trapZone.center.y) > Math.max(VENEZUELA_TRAP_AURA_RADIUS + 34, trapZone.radius)
        && !this.rectIntersectsRect(playerRect, trapZone.rect)
      ) {
        continue;
      }

      this.damagePlayer(player, VENEZUELA_TRAP_AURA_DAMAGE);
      player.velocity.x = playerCenterX < trapZone.center.x ? -240 : 240;
      player.velocity.y = -160;
      player.hazardHitCooldown = VENEZUELA_TRAP_HIT_COOLDOWN;
    }
  }

  private updateAirstrikeBeacon() {
    const beacon = this.state.airstrikeBeacon;
    if (!beacon) return;

    if (beacon.landed) {
      beacon.triggerTimer -= TICK_DT;
      if (beacon.triggerTimer <= 0) {
        this.triggerAirstrike(beacon);
      }
      return;
    }

    beacon.velocity.y += AIRSTRIKE_BEACON_GRAVITY * TICK_DT;
    beacon.position.x += beacon.velocity.x * TICK_DT;
    beacon.position.y += beacon.velocity.y * TICK_DT;

    const beaconRect = {
      x: beacon.position.x - 12,
      y: beacon.position.y - 12,
      width: 24,
      height: 24,
    };

    for (const collider of this.colliders) {
      if (!checkCollision(beaconRect, collider)) {
        continue;
      }

      beacon.position.y = collider.y - beaconRect.height / 2;
      beacon.velocity = { x: 0, y: 0 };
      beacon.landed = true;
      return;
    }
  }

  private triggerAirstrike(beacon: AirstrikeBeaconState) {
    this.state.airstrikeBeacon = null;
    this.resolveAirstrike(beacon.position, beacon.radius);
    this.state.pausedReason = 'airstrike';
    this.emitToRoom('airstrikeStarted', {
      videoUrl: AIRSTRIKE_VIDEO_CONFIG.videoUrl,
      durationMs: AIRSTRIKE_VIDEO_CONFIG.durationMs,
      target: beacon.position,
      radius: beacon.radius,
    });

    if (this.pauseTimeoutId) {
      clearTimeout(this.pauseTimeoutId);
    }

    this.pauseTimeoutId = setTimeout(() => {
      this.state.pausedReason = null;
      this.pauseTimeoutId = null;
      this.emitToRoom('airstrikeEnded');
      this.broadcastState();
    }, AIRSTRIKE_VIDEO_CONFIG.durationMs);
  }

  private activatePredatorStrike(playerId: string) {
    const player = this.state.players[playerId];
    if (
      !player ||
      player.isDead ||
      player.finished ||
      player.predatorStrikeCharges <= 0 ||
      this.state.pausedReason ||
      this.state.predatorSession ||
      this.state.airstrikeBeacon
    ) {
      return;
    }

    const playerCenter = {
      x: player.position.x + PLAYER_SIZE.width / 2,
      y: player.position.y + PLAYER_SIZE.height / 2,
    };

    player.predatorStrikeCharges = Math.max(0, player.predatorStrikeCharges - 1);
    this.clearPredatorSessionTimeouts();
    this.state.predatorSession = {
      ownerId: playerId,
      phase: 'targeting',
      cameraCenter: { ...playerCenter },
      cursorWorld: { ...playerCenter },
      targets: [],
      startedAt: Date.now(),
      maxTargets: PREDATOR_STRIKE_MAX_TARGETS,
      radius: PREDATOR_STRIKE_RADIUS,
    };
    this.state.pausedReason = 'predator';
    this.broadcastState();
  }

  private updatePredatorAim(playerId: string, payload?: { cursorWorld?: Vector2; cameraCenter?: Vector2 }) {
    const session = this.state.predatorSession;
    if (!session || session.ownerId !== playerId || session.phase !== 'targeting' || !payload) {
      return;
    }

    let didChange = false;

    if (this.isFiniteVector(payload.cursorWorld)) {
      session.cursorWorld = this.clampVectorToWorld(payload.cursorWorld);
      didChange = true;
    }

    if (this.isFiniteVector(payload.cameraCenter)) {
      session.cameraCenter = this.clampVectorToWorld(payload.cameraCenter);
      didChange = true;
    }

    if (didChange && !this.isSoloRoom()) {
      this.broadcastState();
    }
  }

  private confirmPredatorStrikeTarget(playerId: string) {
    const session = this.state.predatorSession;
    if (!session || session.ownerId !== playerId || session.phase !== 'targeting') {
      return;
    }

    if (session.targets.length >= session.maxTargets) {
      return;
    }

    session.targets = [
      ...session.targets,
      {
        x: session.cursorWorld.x,
        y: session.cursorWorld.y,
      },
    ];

    if (session.targets.length >= session.maxTargets) {
      this.lockPredatorStrike(session);
      return;
    }

    this.broadcastState();
  }

  private undoPredatorStrikeTarget(playerId: string) {
    const session = this.state.predatorSession;
    if (!session || session.ownerId !== playerId || session.phase !== 'targeting' || session.targets.length === 0) {
      return;
    }

    session.targets = session.targets.slice(0, -1);
    this.broadcastState();
  }

  private cancelPredatorStrike(playerId: string, refundCharge: boolean) {
    const session = this.state.predatorSession;
    if (!session || session.ownerId !== playerId || session.phase !== 'targeting') {
      return;
    }

    if (refundCharge && this.state.players[playerId]) {
      this.state.players[playerId].predatorStrikeCharges += 1;
    }

    this.clearPredatorSessionTimeouts();
    this.state.predatorSession = null;
    if (this.state.pausedReason === 'predator') {
      this.state.pausedReason = null;
    }
    this.broadcastState();
  }

  private lockPredatorStrike(session: PredatorStrikeSessionState) {
    const targets = session.targets.slice(0, session.maxTargets).map((target) => ({ ...target }));
    if (targets.length === 0) {
      this.cancelPredatorStrike(session.ownerId, true);
      return;
    }

    session.phase = 'locked';
    session.startedAt = Date.now();
    this.broadcastState();

    this.clearPredatorSessionTimeouts();

    targets.forEach((target, index) => {
      const timeoutId = setTimeout(() => {
        if (!this.state.predatorSession || this.state.predatorSession.ownerId !== session.ownerId) {
          return;
        }

        this.state.predatorSession.phase = 'impacting';
        this.applyPredatorStrikeImpact(target, this.state.predatorSession.radius);
        this.broadcastState();
      }, PREDATOR_IMPACT_DELAY_MS * (index + 1));

      this.predatorSessionTimeoutIds.push(timeoutId);
    });

    const releaseDelay = PREDATOR_IMPACT_DELAY_MS * Math.max(1, targets.length) + PREDATOR_IMPACT_STUN_MS;
    const releaseTimeoutId = setTimeout(() => {
      this.clearPredatorSessionTimeouts();
      if (this.state.pausedReason === 'predator') {
        this.state.pausedReason = null;
      }
      this.state.predatorSession = null;
      this.broadcastState();
    }, releaseDelay);

    this.predatorSessionTimeoutIds.push(releaseTimeoutId);
  }

  private applyPredatorStrikeImpact(position: Vector2, radius: number) {
    this.resolvePredatorStrike(position, radius);
    this.spawnPredatorExplosion(position, radius);
  }

  private resolvePredatorStrike(position: Vector2, radius: number) {
    for (const bulletId in this.state.bullets) {
      const bullet = this.state.bullets[bulletId];
      if (!bullet.isEnemy) {
        continue;
      }

      const dx = bullet.position.x - position.x;
      const dy = bullet.position.y - position.y;
      if (Math.sqrt(dx * dx + dy * dy) <= radius) {
        delete this.state.bullets[bulletId];
      }
    }

    for (const enemyId of Object.keys(this.state.enemies)) {
      const enemy = this.state.enemies[enemyId];
      const enemyCenterX = enemy.position.x + enemy.width / 2;
      const enemyCenterY = enemy.position.y + enemy.height / 2;
      const dx = enemyCenterX - position.x;
      const dy = enemyCenterY - position.y;

      if (Math.sqrt(dx * dx + dy * dy) > radius) {
        continue;
      }

      if (enemy.type === 'boss') {
        enemy.life = Math.max(0, enemy.life - enemy.maxLife * PREDATOR_BOSS_DAMAGE_RATIO);
        if (enemy.life <= 0) {
          this.handleEnemyDefeated(enemy, false);
        }
        continue;
      }

      this.handleEnemyDefeated(enemy, false);
    }
  }

  private spawnPredatorExplosion(position: Vector2, radius: number) {
    const explosionId = `predator_${Math.random().toString(36).slice(2, 9)}`;
    const explosion: PredatorExplosionState = {
      id: explosionId,
      position: { ...position },
      radius,
      durationMs: PREDATOR_EXPLOSION_CONFIG.durationMs,
    };

    this.state.predatorExplosions[explosionId] = explosion;

    const timeoutId = setTimeout(() => {
      delete this.state.predatorExplosions[explosionId];
      this.broadcastState();
    }, explosion.durationMs);

    this.predatorExplosionTimeoutIds.push(timeoutId);
  }

  private clearPredatorSessionTimeouts() {
    for (const timeoutId of this.predatorSessionTimeoutIds) {
      clearTimeout(timeoutId);
    }
    this.predatorSessionTimeoutIds = [];
  }

  private clearPredatorExplosionTimeouts() {
    for (const timeoutId of this.predatorExplosionTimeoutIds) {
      clearTimeout(timeoutId);
    }
    this.predatorExplosionTimeoutIds = [];
  }

  private isFiniteVector(vector?: Vector2) {
    return Boolean(vector) && Number.isFinite(vector?.x) && Number.isFinite(vector?.y);
  }

  private clampVectorToWorld(vector: Vector2) {
    const bounds = this.getWorldBounds();
    return {
      x: this.clamp(vector.x, 0, bounds.maxX),
      y: this.clamp(vector.y, 0, bounds.maxY),
    };
  }

  private getWorldBounds() {
    let maxX = 0;
    let maxY = 0;

    for (const collider of this.colliders) {
      maxX = Math.max(maxX, collider.x + collider.width);
      maxY = Math.max(maxY, collider.y + collider.height);
    }

    return {
      maxX: Math.max(maxX, 1),
      maxY: Math.max(maxY, 1),
    };
  }

  private resolveAirstrike(position: Vector2, radius: number) {
    for (const bulletId in this.state.bullets) {
      const bullet = this.state.bullets[bulletId];
      const dx = bullet.position.x - position.x;
      const dy = bullet.position.y - position.y;
      if (Math.sqrt(dx * dx + dy * dy) <= radius) {
        delete this.state.bullets[bulletId];
      }
    }

    for (const enemyId of Object.keys(this.state.enemies)) {
      const enemy = this.state.enemies[enemyId];
      const enemyCenterX = enemy.position.x + enemy.width / 2;
      const enemyCenterY = enemy.position.y + enemy.height / 2;
      const dx = enemyCenterX - position.x;
      const dy = enemyCenterY - position.y;

      if (Math.sqrt(dx * dx + dy * dy) > radius) {
        continue;
      }

      if (enemy.type === 'boss') {
        enemy.life = Math.max(0, enemy.life - enemy.maxLife * AIRSTRIKE_BOSS_DAMAGE_RATIO);
        if (enemy.life <= 0) {
          this.handleEnemyDefeated(enemy, false);
        }
        continue;
      }

      this.handleEnemyDefeated(enemy, false);
    }
  }

  private handleEnemyDefeated(enemy: EnemyState, allowDrop: boolean = true, defeatedByPlayerId?: string) {
    delete this.state.enemies[enemy.id];

    if (defeatedByPlayerId && this.state.players[defeatedByPlayerId]) {
      this.state.players[defeatedByPlayerId].score += 1;
      this.awardXpToPlayer(defeatedByPlayerId, enemy.type === 'boss' ? PROGRESSION_CONFIG.bossKillXp : PROGRESSION_CONFIG.enemyKillXp);
    }

    if (enemy.type === 'boss') {
      this.state.bossDefeated = true;
      this.clearHostileThreatsAfterBossDefeat();
      if (this.currentLevelId === '1') {
        this.completeLevelForActivePlayers('1', '2');
        this.startLevelTransition('2');
      } else if (this.currentLevelId === '2') {
        this.completeLevelForActivePlayers('2', '3');
        this.startLevelTransition('3');
      }
      return;
    }

    if (!allowDrop) {
      return;
    }

    this.trySpawnPickupAt({
      x: enemy.position.x + enemy.width / 2,
      y: enemy.position.y + enemy.height / 2,
    });
  }

  private rollPickupDrop() {
    const roll = Math.random();
    let threshold = 0;

    for (const pickup of PICKUP_DROP_TABLE) {
      threshold += pickup.chance;
      if (roll <= threshold) {
        return pickup;
      }
    }

    return null;
  }

  private clearHostileThreatsAfterBossDefeat() {
    for (const bulletId in this.state.bullets) {
      const bullet = this.state.bullets[bulletId];
      if (bullet.isEnemy) {
        delete this.state.bullets[bulletId];
      }
    }

    for (const enemyId in this.state.enemies) {
      const enemy = this.state.enemies[enemyId];
      if (enemy.type !== 'boss') {
        delete this.state.enemies[enemyId];
      }
    }

    this.clearJetplaneThreats();
    this.state.airstrikeBeacon = null;
    this.state.predatorSession = null;
    this.state.predatorExplosions = {};
  }

  private spawnPickupAt(position: Vector2, pickupConfig: PickupSpawnConfig) {
    const pickupId = pickupConfig.id ?? `pickup_${Math.random().toString(36).slice(2, 9)}`;
    this.state.pickups[pickupId] = {
      id: pickupId,
      type: pickupConfig.type,
      position: { ...position },
      radius: pickupConfig.radius,
      amount: pickupConfig.amount,
    };
  }

  private trySpawnPickupAt(position: Vector2) {
    const pickupConfig = this.rollPickupDrop();
    if (!pickupConfig) {
      return;
    }

    this.spawnPickupAt(position, pickupConfig);
  }

  private getInputAimVector(player: PlayerState, input: PlayerInput) {
    const originX = player.position.x + PLAYER_SIZE.width / 2;
    const originY = player.position.y + PLAYER_SIZE.height / 2;
    let dx = input.aimX - originX;
    let dy = input.aimY - originY;

    if ((dx === 0 && dy === 0) || Number.isNaN(dx) || Number.isNaN(dy)) {
      dx = player.facingRight ? 1 : -1;
      dy = 0;
    }

    const distance = Math.max(1, Math.sqrt(dx * dx + dy * dy));
    return {
      x: dx / distance,
      y: dy / distance,
    };
  }

  private spawnPlayerProjectile(
    player: PlayerState,
    input: PlayerInput,
    options: {
      life: number;
      speed: number;
      type: BulletState['type'];
      projectileSkin: BulletState['projectileSkin'];
      noseOffset?: number;
    }
  ) {
    const direction = this.getInputAimVector(player, input);
    const originX = player.position.x + PLAYER_SIZE.width / 2 + direction.x * (options.noseOffset ?? 0);
    const originY = player.position.y + PLAYER_SIZE.height / 2 + direction.y * (options.noseOffset ?? 0);
    const bulletId = Math.random().toString(36).substring(7);
    const statusEffect =
      player.emberShotTimer > 0
        ? 'burn'
        : player.frostBoltTimer > 0
          ? 'slow'
          : null;
    const sourceAbilityId =
      player.emberShotTimer > 0
        ? 'ember_shot'
        : player.frostBoltTimer > 0
          ? 'frost_bolt'
          : null;

    this.state.bullets[bulletId] = {
      id: bulletId,
      position: { x: originX, y: originY },
      velocity: { x: direction.x * options.speed, y: direction.y * options.speed },
      ownerId: player.id,
      life: options.life,
      type: options.type,
      isEnemy: false,
      projectileSkin: options.projectileSkin,
      statusEffect,
      sourceAbilityId,
    };
  }

  private spawnAircraftMissile(player: PlayerState, input: PlayerInput) {
    this.spawnPlayerProjectile(player, input, {
      life: AIRCRAFT_MISSILE_LIFE,
      speed: AIRCRAFT_MISSILE_SPEED,
      type: 'rocket',
      projectileSkin: 'aircraftMissile',
      noseOffset: 68,
    });
    this.emitToRoom('playSound', 'guidedRocketSpawn');
  }

  private homeAircraftMissileTowardEnemy(bullet: BulletState) {
    const target = this.findAircraftMissileTarget(bullet);
    if (!target) {
      return;
    }

    const targetX = target.position.x + target.width / 2;
    const targetY = target.position.y + target.height / 2;
    const dx = targetX - bullet.position.x;
    const dy = targetY - bullet.position.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance <= 0) {
      return;
    }

    const targetVx = (dx / distance) * AIRCRAFT_MISSILE_SPEED;
    const targetVy = (dy / distance) * AIRCRAFT_MISSILE_SPEED;
    bullet.velocity.x += (targetVx - bullet.velocity.x) * AIRCRAFT_MISSILE_TURN_SPEED * TICK_DT;
    bullet.velocity.y += (targetVy - bullet.velocity.y) * AIRCRAFT_MISSILE_TURN_SPEED * TICK_DT;

    const currentSpeed = Math.sqrt(bullet.velocity.x * bullet.velocity.x + bullet.velocity.y * bullet.velocity.y);
    if (currentSpeed > 0) {
      bullet.velocity.x = (bullet.velocity.x / currentSpeed) * AIRCRAFT_MISSILE_SPEED;
      bullet.velocity.y = (bullet.velocity.y / currentSpeed) * AIRCRAFT_MISSILE_SPEED;
    }
  }

  private findAircraftMissileTarget(bullet: BulletState) {
    const speed = Math.sqrt(bullet.velocity.x * bullet.velocity.x + bullet.velocity.y * bullet.velocity.y);
    const forwardX = speed > 0 ? bullet.velocity.x / speed : 1;
    const forwardY = speed > 0 ? bullet.velocity.y / speed : 0;
    const coneThreshold = Math.cos(Math.PI / 4);
    let bestConeTarget: EnemyState | null = null;
    let bestConeDistance = Infinity;
    let bestFallbackTarget: EnemyState | null = null;
    let bestFallbackDistance = Infinity;

    for (const enemyId in this.state.enemies) {
      const enemy = this.state.enemies[enemyId];
      const dx = enemy.position.x + enemy.width / 2 - bullet.position.x;
      const dy = enemy.position.y + enemy.height / 2 - bullet.position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance <= 0) {
        continue;
      }

      const aimDot = (dx / distance) * forwardX + (dy / distance) * forwardY;
      if (aimDot >= coneThreshold && distance < bestConeDistance) {
        bestConeDistance = distance;
        bestConeTarget = enemy;
      }

      if (distance < bestFallbackDistance) {
        bestFallbackDistance = distance;
        bestFallbackTarget = enemy;
      }
    }

    return bestConeTarget ?? bestFallbackTarget;
  }

  private getPlayerProjectileDamage(bullet: BulletState, enemy: EnemyState) {
    if (bullet.projectileSkin === 'aircraftMissile') {
      return enemy.type === 'boss' ? AIRCRAFT_MISSILE_BOSS_DAMAGE : AIRCRAFT_MISSILE_DAMAGE;
    }

    const owner = this.state.players[bullet.ownerId];
    const baseDamage = 10;
    if (!owner) {
      return baseDamage;
    }

    return Math.random() < Math.max(0, owner.critChance) ? Math.round(baseDamage * 1.75) : baseDamage;
  }

  private applyProjectileStatusEffects(bullet: BulletState, enemy: EnemyState) {
    enemy.lastDamagedByPlayerId = bullet.ownerId;
    if (bullet.statusEffect === 'burn') {
      enemy.burnTimer = Math.max(enemy.burnTimer ?? 0, BURN_DURATION);
      enemy.burnTickTimer = 0;
    }
    if (bullet.statusEffect === 'slow') {
      enemy.slowTimer = Math.max(enemy.slowTimer ?? 0, SLOW_DURATION);
    }
  }

  private healPlayer(playerId: string, amount: number) {
    const player = this.state.players[playerId];
    if (!player || player.isDead || amount <= 0) {
      return;
    }

    player.health = Math.min(player.maxHealth, player.health + amount);
  }

  private maybeTriggerChainSpark(ownerId: string, sourceEnemyId: string) {
    const persistedState = this.playerPersistedState.get(ownerId);
    if (!persistedState || !deriveTalentStats(persistedState.talentRanks).hasChainSpark) {
      return;
    }
    if (Math.random() > CHAIN_SPARK_CHANCE) {
      return;
    }

    const sourceEnemy = this.state.enemies[sourceEnemyId];
    if (!sourceEnemy) {
      return;
    }

    const sourceCenter = {
      x: sourceEnemy.position.x + sourceEnemy.width / 2,
      y: sourceEnemy.position.y + sourceEnemy.height / 2,
    };

    let chainedEnemy: EnemyState | null = null;
    let minDistance = Infinity;
    for (const enemy of Object.values(this.state.enemies)) {
      if (enemy.id === sourceEnemyId) {
        continue;
      }
      const enemyCenter = {
        x: enemy.position.x + enemy.width / 2,
        y: enemy.position.y + enemy.height / 2,
      };
      const distance = Math.hypot(enemyCenter.x - sourceCenter.x, enemyCenter.y - sourceCenter.y);
      if (distance < CHAIN_SPARK_RADIUS && distance < minDistance) {
        minDistance = distance;
        chainedEnemy = enemy;
      }
    }

    if (!chainedEnemy) {
      return;
    }

    chainedEnemy.life -= CHAIN_SPARK_DAMAGE;
    chainedEnemy.lastDamagedByPlayerId = ownerId;
    if (chainedEnemy.life <= 0) {
      this.handleEnemyDefeated(chainedEnemy, true, ownerId);
    }
  }

  private activateAircraftMode(player: PlayerState) {
    player.weaponType = 'aircraft';
    player.aircraftTimer = AIRCRAFT_DURATION;
    player.aircraftMissileCooldown = AIRCRAFT_MISSILE_COOLDOWN;
    player.dashTimer = 0;
    player.lastJumpInput = false;
  }

  private endAircraftMode(player: PlayerState) {
    player.aircraftTimer = 0;
    player.aircraftMissileCooldown = 0;
    player.weaponType = player.scopedRifleShotsRemaining > 0 ? 'scopedRifle' : 'default';
    this.snapPlayerOutOfTerrain(player);
  }

  private snapPlayerOutOfTerrain(player: PlayerState) {
    if (!this.isPlayerInsideTerrain(player)) {
      return;
    }

    const originalY = player.position.y;
    for (let attempt = 1; attempt <= AIRCRAFT_SAFE_SNAP_ATTEMPTS; attempt++) {
      player.position.y = originalY - attempt * AIRCRAFT_SAFE_SNAP_STEP;
      if (!this.isPlayerInsideTerrain(player)) {
        player.velocity.y = Math.min(0, player.velocity.y);
        return;
      }
    }

    player.position.y = originalY;
  }

  private isPlayerInsideTerrain(player: PlayerState) {
    const playerRect = {
      x: player.position.x,
      y: player.position.y,
      width: PLAYER_SIZE.width,
      height: PLAYER_SIZE.height,
    };

    return this.colliders.some((collider) => checkCollision(playerRect, collider));
  }

  private setPlayerDebugOptions(playerId: string, nextDebugOptions?: Partial<DebugOptions>) {
    const player = this.state.players[playerId];
    if (!player) {
      return;
    }

    if (!this.canPlayerUseDebugTools(playerId)) {
      player.debug = { ...DEFAULT_DEBUG_OPTIONS };
      return;
    }

    player.debug = mergeDebugOptions(player.debug ?? DEFAULT_DEBUG_OPTIONS, nextDebugOptions);
  }

  private canPlayerUseDebugTools(playerId: string) {
    return canAccessDebugTools(this.playerAuthEmails.get(playerId));
  }

  private isPlayerInvulnerable(player: PlayerState) {
    return this.canPlayerUseDebugTools(player.id) && player.debug.godMode;
  }

  private getPlayerFireRateMultiplier(player: PlayerState) {
    const scopedRifleMultiplier =
      player.weaponType === 'scopedRifle' && player.scopedRifleShotsRemaining > 0
        ? SCOPED_RIFLE_FIRE_RATE_MULTIPLIER
        : 1;
    const berserkMultiplier =
      player.health > 0 &&
      player.health <= player.maxHealth * Math.max(0, player.berserkThreshold || 0)
        ? Math.max(1, player.berserkFireRateMultiplier || 1)
        : 1;

    return Math.max(player.fireRateMultiplier, scopedRifleMultiplier) * Math.max(1, player.talentFireRateMultiplier || 1) * berserkMultiplier;
  }

  private applyDashStrike(player: PlayerState) {
    if (player.isDead || player.finished || player.dashTimer <= 0.02) {
      delete this.dashHitRegistry[player.id];
      return;
    }

    const hitRegistry = this.dashHitRegistry[player.id] ?? new Set<string>();
    this.dashHitRegistry[player.id] = hitRegistry;

    const strikeRect = this.getDashStrikeRect(player);

    for (const enemyId of Object.keys(this.state.enemies)) {
      const enemy = this.state.enemies[enemyId];
      const enemyKey = `enemy:${enemyId}`;
      if (hitRegistry.has(enemyKey)) {
        continue;
      }

      const enemyRect = {
        x: enemy.position.x,
        y: enemy.position.y,
        width: enemy.width,
        height: enemy.height,
      };

      if (!checkCollision(strikeRect, enemyRect)) {
        continue;
      }

      hitRegistry.add(enemyKey);
      const dashDamageBase = enemy.type === 'boss' ? 12 : 24;
      const dashDamage = Math.round(dashDamageBase * Math.max(1, player.dashStrikeMultiplier || 1));
      enemy.life -= dashDamage;
      enemy.velocity.x += player.facingRight ? 240 : -240;
      enemy.velocity.y = Math.min(enemy.velocity.y, -140);

      if (enemy.life <= 0) {
        this.handleEnemyDefeated(enemy, true, player.id);
      }
    }

    for (const bulletId of Object.keys(this.state.bullets)) {
      const bullet = this.state.bullets[bulletId];
      const bulletKey = `bullet:${bulletId}`;
      if (
        hitRegistry.has(bulletKey) ||
        !bullet.isEnemy ||
        bullet.type !== 'rocket'
      ) {
        continue;
      }

      const bulletRect = {
        x: bullet.position.x - 18,
        y: bullet.position.y - 18,
        width: 36,
        height: 36,
      };

      if (!checkCollision(strikeRect, bulletRect)) {
        continue;
      }

      hitRegistry.add(bulletKey);
      delete this.state.bullets[bulletId];
    }
  }

  private getDashStrikeRect(player: PlayerState) {
    const trailWidth = 82;
    const trailHeight = PLAYER_SIZE.height - 10;
    const x = player.facingRight
      ? player.position.x - trailWidth + 18
      : player.position.x + PLAYER_SIZE.width - 18;

    return {
      x,
      y: player.position.y + 5,
      width: trailWidth,
      height: trailHeight,
    };
  }

  private damagePlayer(player: PlayerState, damage: number, impulseX: number = 0, impulseY: number = 0) {
    if (player.isDead || this.isPlayerInvulnerable(player)) {
      return false;
    }

    if (player.guardianShellStrength > 0) {
      const absorbedDamage = Math.min(player.guardianShellStrength, damage);
      player.guardianShellStrength = Math.max(0, player.guardianShellStrength - absorbedDamage);
      damage -= absorbedDamage;
      if (damage <= 0) {
        player.velocity.x += impulseX * 0.2;
        player.velocity.y += impulseY * 0.2;
        return true;
      }
    }

    player.health = Math.max(0, player.health - damage);
    player.velocity.x += impulseX;
    player.velocity.y += impulseY;

    if (player.health <= 0) {
      if (player.phoenixPactReady) {
        player.health = Math.max(1, Math.round(player.maxHealth * PHOENIX_PACT_REVIVE_RATIO));
        player.phoenixPactReady = false;
        player.phoenixPactCooldown = PHOENIX_PACT_COOLDOWN_SECONDS;
        player.freezeTimer = 0;
        player.guardianShellTimer = 0;
        player.guardianShellStrength = 0;
      } else {
        player.health = 0;
        player.isDead = true;
        player.freezeTimer = 0;
        if (player.weaponType === 'aircraft' || player.aircraftTimer > 0) {
          this.endAircraftMode(player);
        }
      }
    }

    return true;
  }

  private resetGame(newMapIndex?: number, customLayout?: number[][]) {
    this.state.state = 'LOBBY';
    this.state.timer = 0;
    this.state.pausedReason = null;
    this.state.predatorSession = null;
    this.state.predatorExplosions = {};

    if (this.pauseTimeoutId) {
      clearTimeout(this.pauseTimeoutId);
      this.pauseTimeoutId = null;
    }
    if (this.levelTransitionTimeoutId) {
      clearTimeout(this.levelTransitionTimeoutId);
      this.levelTransitionTimeoutId = null;
    }
    this.clearPredatorSessionTimeouts();
    this.clearPredatorExplosionTimeouts();
    
    if (newMapIndex !== undefined) {
      this.state.mapIndex = newMapIndex;
      if (newMapIndex === -1 && customLayout) {
        this.customMapLayout = customLayout;
        this.colliders = getMapColliders(-1, customLayout, this.currentLevelAuthoring);
        this.spawnPoints = getSpawnPoints(-1, customLayout, this.currentLevelAuthoring);
      } else {
        this.customMapLayout = null;
        this.colliders = getMapColliders(this.state.mapIndex, undefined, this.currentLevelAuthoring);
        this.spawnPoints = getSpawnPoints(this.state.mapIndex, undefined, this.currentLevelAuthoring);
      }
    } else {
      this.state.mapIndex = DEFAULT_MAP_INDEX;
      this.customMapLayout = null;
      this.colliders = getMapColliders(this.state.mapIndex, undefined, this.currentLevelAuthoring);
      this.spawnPoints = getSpawnPoints(this.state.mapIndex, undefined, this.currentLevelAuthoring);
    }

    Object.keys(this.state.players).forEach((id, index) => {
      const persistedState = this.getPersistedPlayerState(id);
      const spawn = this.getSpawnForSlot(index);
      this.state.players[id].position = { ...spawn };
      this.state.players[id].velocity = { x: 0, y: 0 };
      this.state.players[id].finished = false;
      this.applyDerivedTalentStatsToPlayer(this.state.players[id], persistedState);
      this.state.players[id].health = this.state.players[id].maxHealth;
      this.state.players[id].shootCooldown = 0;
      this.state.players[id].dashTimer = 0;
      this.state.players[id].dashCooldown = 0;
      this.state.players[id].airDashesLeft = 1;
      this.state.players[id].airComboPrimed = false;
      this.state.players[id].airComboGranted = false;
      this.state.players[id].isGrounded = false;
      this.state.players[id].isWallSliding = false;
      this.state.players[id].wallDirection = 0;
      this.state.players[id].lastJumpInput = false;
      this.state.players[id].lastDashInput = false;
      this.state.players[id].jumpsLeft = Math.max(0, this.state.players[id].extraJumpCount);
      this.state.players[id].isDead = false;
      this.state.players[id].airstrikeCharges = 1;
      this.state.players[id].predatorStrikeCharges = DEBUG_FEATURES_ENABLED ? 1 : 0;
      this.state.players[id].lastAirstrikeInput = false;
      this.state.players[id].fireRateMultiplier = 1;
      this.state.players[id].fireRateBuffTimer = 0;
      this.state.players[id].weaponType = 'default';
      this.state.players[id].scopedRifleShotsRemaining = 0;
      this.state.players[id].aircraftTimer = 0;
      this.state.players[id].aircraftMissileCooldown = 0;
      this.state.players[id].hazardHitCooldown = 0;
      this.state.players[id].freezeTimer = 0;
      this.state.players[id].guardianShellTimer = 0;
      this.state.players[id].guardianShellStrength = 0;
      this.state.players[id].guardianShellCooldown = 0;
      this.state.players[id].emberShotTimer = 0;
      this.state.players[id].emberShotCooldown = 0;
      this.state.players[id].frostBoltTimer = 0;
      this.state.players[id].frostBoltCooldown = 0;
      this.state.players[id].timeBubbleTimer = 0;
      this.state.players[id].timeBubbleCooldown = 0;
      this.state.players[id].novaPulseTimer = 0;
      this.state.players[id].overchargeNovaCooldown = 0;
      this.state.players[id].phoenixPactCooldown = 0;
      this.state.players[id].phoenixPactReady = deriveTalentStats(persistedState.talentRanks).phoenixPactReady;
      this.playerAbilityInputState.set(id, [false, false, false, false, false, false]);
      this.emitProgressionState(id);
    });

    // Clear enemies on reset
    this.state.enemies = {};
    this.state.pickups = {};
    this.state.hazards = this.buildMovingHazards(this.state.timer, {});
    this.state.airstrikeBeacon = null;
    this.state.predatorSession = null;
    this.state.predatorExplosions = {};
    this.state.bossSpawned = false;
    this.state.bossDefeated = false;
    this.dashHitRegistry = {};
    this.destroyedHazardIds.clear();
    this.barricadeTrapCooldowns.clear();
    this.jetSpawnTimer = JETPLANE_SPAWN_INTERVAL * 0.55;
    this.nextJetSpawnDirection = 1;
    this.jetSpawnPatternIndex = 0;
    this.awardedLevelClearKeys.clear();
    this.spawnedGuaranteedPickupKeys.clear();

    const snapshotSeq = ++this.snapshotSeq;
    const serverTimeMs = Date.now();
    this.emitToRoom('gameReset', this.buildCheckpointPayload(snapshotSeq, serverTimeMs, undefined, true));
  }
}

