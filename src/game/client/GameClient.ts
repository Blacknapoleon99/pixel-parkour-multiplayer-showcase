import * as THREE from 'three';
import { io, Socket } from 'socket.io-client';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  AirstrikeBeaconState,
  BulletState,
  CharacterType,
  EnemyState,
  GameState,
  MovingHazardState,
  PickupState,
  PlayerInput,
  PlayerState,
  PredatorExplosionState,
  PredatorStrikeSessionState,
  type PickupType,
  type ProjectileSkin,
  type WeaponType,
} from '../shared/types';
import {
  FISH_HATCH_LAUNCHER_VISUAL_EXTRA_SINK,
  LEVEL_1_MAP_INDEX,
  getLevelDecorations,
  getMapData,
  type LevelDecoration,
} from '../shared/map';
import { PLAYER_SIZE, TILE_SIZE } from '../shared/constants';
import { applyMovingPlatformSupport, getLevelSurfaceZoneSpecs, getMapColliders, simulatePlayer, type MovingPlatformSurface } from '../shared/physics';
import { DEFAULT_DEBUG_OPTIONS, mergeDebugOptions, normalizeDebugOptions, type DebugOptions } from '../shared/debug';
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
} from '../shared/realtime';
import type { SessionInfo } from '../shared/session';
import { isNorthernTheme, type LevelAuthoring, type LevelTheme } from '../shared/levelAuthoring';
import type { PlayerProgressionState } from '../shared/progressionState';
import { LocalSoloRuntime, type LocalClientSocket } from '../shared/localSoloRuntime';

const TICK_RATE = 60;
const TICK_DT = 1 / TICK_RATE;
const CAMERA_VIEW_SIZE = 640;
const DEFAULT_AUDIO_VOLUME = 0.55;
const MAX_RENDER_PIXEL_RATIO = 0.85;
const MAX_TEXTURE_ANISOTROPY = 4;
const REDUCED_RENDER_PIXEL_RATIO = 0.42;
const ADAPTIVE_REDUCED_RENDER_PIXEL_RATIO = 0.32;
const REDUCED_TEXTURE_ANISOTROPY = 1;
const REDUCED_DECORATIVE_UPDATE_INTERVAL_MS = 1000 / 12;
const OFFSCREEN_LOD_UPDATE_INTERVAL_MS = 1000 / 6;
const SNAPSHOT_INTERPOLATION_DELAY_MS = 100;
const SNAPSHOT_EXTRAPOLATION_LIMIT_MS = 50;
const MAX_SNAPSHOT_BUFFER_SIZE = 8;
const LOCAL_REPLAY_CAP_INPUTS = 12;
const LOCAL_REPLAY_CAP_MS = 200;
const LOCAL_CORRECTION_BLEND_FRAMES = 5;
const LOCAL_HARD_SNAP_DISTANCE = 24;
const LOCAL_HARD_SNAP_VELOCITY_DELTA = 180;
const AIRCRAFT_LOCAL_HARD_SNAP_DISTANCE = 54;
const AIRCRAFT_LOCAL_HARD_SNAP_VELOCITY_DELTA = 320;
const INPUT_KEEPALIVE_INTERVAL_MS = 75;
const INPUT_AIM_EPSILON = 2;
const RESYNC_REQUEST_IDLE_MS = 1500;
const SNAPSHOT_SEQ_GAP_TOLERANCE = 2;
const CAMERA_CULL_MARGIN = 180;
const ADAPTIVE_LOW_FPS_THRESHOLD = 26;
const ADAPTIVE_LOW_FPS_TRIGGER_MS = 900;
const PLAYER_DAMAGE_VOICE_COOLDOWN_MS = 6000;
const PLAYER_AMBIENT_VOICE_MIN_DELAY_MS = 18000;
const PLAYER_AMBIENT_VOICE_MAX_DELAY_MS = 24000;
const PLAYER_LOW_HEALTH_THRESHOLD = 0.3;
const LEVEL_MUSIC_VOLUME_MULTIPLIER = 0.585;
const VOICE_LINE_VOLUME_MULTIPLIER = 1.4;
const SOUND_EFFECT_VOLUME_MULTIPLIER = 0.7;
const WEAPON_SHOT_VOLUME_MULTIPLIER = 0.56;
const REGULAR_SHOT_VOLUME_MULTIPLIER = 0.62;
const SCOPED_RIFLE_SHOT_VOLUME_MULTIPLIER = 0.4;
const AIRCRAFT_CANNON_SHOT_VOLUME_MULTIPLIER = 0.34;
const MISSILE_LAUNCH_VOLUME_MULTIPLIER = 0.9;
const FISH_MISSILE_FLIGHT_VOLUME_MULTIPLIER = 0.54;
const MISSILE_DESTRUCTION_VOLUME_MULTIPLIER = 0.18;
const TRUMP_COIN_GLISTEN_VOLUME_MULTIPLIER = 1.1;
const TRUMP_COIN_PICKUP_VOLUME_MULTIPLIER = 0.92;
const DASH_BURST_DURATION_MS = 340;
const TERRAIN_Z = 8;
const TERRAIN_TRIM_Z = 10;
const PROP_Z = 18;
const HAZARD_Z = 42;
const ACTOR_Z = 54;
const PROJECTILE_Z = 66;
const PICKUP_Z = 70;
const AIRSTRIKE_Z = 76;
const CAMERA_FOLLOW_Y_OFFSET = 210;
const GROUND_VISIBILITY_MARGIN = 72;
const LAUNCHER_SHEET_COLUMNS = 4;
const LAUNCHER_SHEET_ROWS = 4;
const LAUNCHER_ANIMATION_FRAME_COUNT = 3;
const LAUNCHER_ACTIVE_FRAME_WINDOW = 0.9;
const BOSS_SHEET_COLUMNS = 4;
const BOSS_SHEET_ROWS = 4;
const BOSS_FRAME_DURATION_MS = 120;
const BOSS_PISTOL_SHEET_COLUMNS = 4;
const BOSS_PISTOL_SHEET_ROWS = 4;
const BOSS_ROCKET_POD_SHEET_COLUMNS = 4;
const BOSS_ROCKET_POD_SHEET_ROWS = 4;
const BOSS_PISTOL_WIDTH = 44;
const BOSS_PISTOL_HEIGHT = 44;
const BOSS_ROCKET_POD_WIDTH = 60;
const BOSS_ROCKET_POD_HEIGHT = 60;
const BOSS_PISTOL_FLASH_DURATION_MS = 240;
const BOSS_ROCKET_POD_FLASH_DURATION_MS = 520;
const BOSS_DESIGNATOR_MARKER_RADIUS = 36;
const BOSS_DESIGNATOR_PULSE_MS = 520;
const BOSS_VISUAL_GROUND_OFFSET = 0;
const BEAR_RIDER_SHEET_COLUMNS = 4;
const BEAR_RIDER_SHEET_ROWS = 4;
const BEAR_RIDER_FRAME_DURATION_MS = 120;
const JET_MISSILE_SHEET_COLUMNS = 4;
const JET_MISSILE_SHEET_ROWS = 4;
const JET_MISSILE_FRAME_DURATION_MS = 55;
const FISH_HATCH_MISSILE_SHEET_COLUMNS = 4;
const FISH_HATCH_MISSILE_SHEET_ROWS = 4;
const FISH_MISSILE_FRAME_DURATION_MS = 78;
const FISH_MINI_MISSILE_FRAME_DURATION_MS = 92;
const FISH_BULLET_SHEET_COLUMNS = 4;
const FISH_BULLET_SHEET_ROWS = 4;
const FISH_BULLET_FRAME_DURATION_MS = 72;
const FISH_BULLET_RENDER_SIZE = 48;
const TRUMP_COIN_MODEL_TARGET_SIZE = 53.2;
const GOLF_BALL_SHEET_COLUMNS = 4;
const GOLF_BALL_SHEET_ROWS = 4;
const GOLF_BALL_FRAME_DURATION_MS = 62;
const GOLF_BALL_RENDER_SIZE = 42;
const PRETZEL_BOMB_SHEET_COLUMNS = 4;
const PRETZEL_BOMB_SHEET_ROWS = 4;
const PRETZEL_BOMB_FRAME_DURATION_MS = 78;
const PRETZEL_BOMB_RENDER_SIZE = 64;
const PRETZEL_BOMB_FUSE_FRAME_INDEX = 0;
const PRETZEL_BOMB_EXPLOSION_START_FRAME_INDEX = 8;
const GAMEPAD_DEADZONE = 0.22;
const GAMEPAD_AIM_DEADZONE = 0.3;
const GAMEPAD_AIM_DISTANCE = 440;
const GOLF_BALL_LAUNCH_SHEET_COLUMNS = 4;
const GOLF_BALL_LAUNCH_SHEET_ROWS = 4;
const GOLF_BALL_LAUNCH_DURATION_MS = 260;
const GOLF_BALL_LAUNCH_FRAME_DURATION_MS = 65;
const FISH_IMPACT_SHEET_COLUMNS = 4;
const FISH_IMPACT_SHEET_ROWS = 4;
const FISH_IMPACT_FRAME_DURATION_MS = 48;
const FISH_IMPACT_DURATION_MS = 528;
const PREDATOR_EFFECT_SHEET_COLUMNS = 8;
const PREDATOR_EFFECT_SHEET_ROWS = 8;
const PREDATOR_EFFECT_FRAME_COUNT = 64;
const PREDATOR_EFFECT_FPS = 8;
const PREDATOR_EFFECT_FRAME_DURATION_MS = 1000 / PREDATOR_EFFECT_FPS;
const PREDATOR_EFFECT_ASPECT_RATIO = 256 / 144;
const PREDATOR_IMPACT_DELAY_MS = 180;
const PREDATOR_RELEASE_STUN_MS = 1120;
const PREDATOR_CAMERA_ZOOM = 0.48;
const PREDATOR_CAMERA_SMOOTHING = 0.18;
const PREDATOR_PAN_SPEED = 840;
const PREDATOR_RETICLE_RADIUS = 32;
const AIRCRAFT_SHEET_COLUMNS = 4;
const AIRCRAFT_SHEET_ROWS = 4;
const AIRCRAFT_MISSILE_SHEET_COLUMNS = 4;
const AIRCRAFT_MISSILE_SHEET_ROWS = 4;
const AIRCRAFT_MISSILE_FRAME_DURATION_MS = 60;
const AIRCRAFT_BULLET_SHEET_COLUMNS = 4;
const AIRCRAFT_BULLET_SHEET_ROWS = 4;
const AIRCRAFT_BULLET_FRAME_DURATION_MS = 45;
const AIRCRAFT_FLASH_DURATION_MS = 90;
const AIRCRAFT_RENDER_SCALE = 1.6;
const REMOTE_PLAYER_SMOOTHING = 0.18;
const REMOTE_PLAYER_SNAP_DISTANCE = 220;
const PLAYER_LANDING_SQUASH_DURATION_MS = 150;
const PLAYER_WEAPON_LAG_SMOOTHING = 0.24;
const SCOPED_RIFLE_SHEET_COLUMNS = 4;
const SCOPED_RIFLE_SHEET_ROWS = 4;
const SCOPED_RIFLE_FLASH_DURATION_MS = 120;
const SCOPED_RIFLE_FADE_DURATION_MS = 360;
const SCOPED_RIFLE_WIDTH = 96;
const SCOPED_RIFLE_HEIGHT = 48;
const TRUMP_PLAYER_SHEET_COLUMNS = 4;
const TRUMP_PLAYER_SHEET_ROWS = 4;
const TRUMP_PLAYER_IDLE_FRAME_DURATION_MS = 180;
const TRUMP_PLAYER_WALK_FRAME_DURATION_MS = 105;
const TRUMP_PLAYER_ATTACK_FRAME_DURATION_MS = 80;
const TRUMP_PLAYER_ATTACK_WINDOW_MS = TRUMP_PLAYER_ATTACK_FRAME_DURATION_MS * 4;
const ANIMATED_PROP_SHEET_COLUMNS = 4;
const ANIMATED_PROP_SHEET_ROWS = 4;
const ANIMATED_PROP_FRAME_COUNT = 16;
const VENEZUELA_BARRICADE_FRAME_DURATION_MS = 110;
const VENEZUELA_BARRICADE_IDLE_FRAME_INDEX = 12;
const GREENLAND_ICE_TRAP_FRAME_DURATION_MS = 90;
const PLAYER_FREEZE_OVERLAY_WIDTH = 92;
const PLAYER_FREEZE_OVERLAY_HEIGHT = 118;
const PLAYER_FREEZE_OVERLAY_FRAME_DURATION_MS = 120;
const LEVEL1_TRAP_EXPLOSION_ASSET_URL = '/props/animated/level1-trap-explosion-sheet.png';
const TRUMP_COIN_MODEL_URL = '/3dmodels/trumpcoin3dmodelglb.glb';
const TERRAIN_PANEL_VARIANTS = ['#18263b', '#1d2f45', '#213651', '#152338'] as const;
const TERRAIN_SURFACE_MARK_VARIANTS = ['#f8fafc', '#facc15', '#fb7185'] as const;

const PLAYER_VOICE_LINE_URLS = {
  ambientGoodPeople: '/audio/player/ambient-good-people.wav',
  ambientWatchingYou: '/audio/player/ambient-watching-you.wav',
  triggerDamage: '/audio/player/trigger-dont-think-so.wav',
  triggerLowHealth: '/audio/player/trigger-catastrophe.wav',
  triggerWin: '/audio/player/trigger-true.wav',
} as const;

const BACKGROUND_TEXTURE_ASSET_URLS: Record<string, string> = {
  backgroundBoatPanorama: '/backgrounds/venezuela-canaima-panorama.webp',
  backgroundGreenlandPanorama: '/backgrounds/greenland-panorama.webp',
  backgroundCanadaPanorama: '/backgrounds/canada-panorama.webp',
};

const BACKGROUND_LAYER_CONFIGS_BY_THEME: Record<LevelTheme, ReadonlyArray<{
  textureKey: string;
  distance: number;
  parallaxX: number;
  parallaxY: number;
  yOffset: number;
  opacity: number;
  color: string;
}>> = {
  venezuela: [
    {
      textureKey: 'backgroundBoatPanorama',
      distance: -250,
      parallaxX: 0.06,
      parallaxY: 0.025,
      yOffset: -96,
      opacity: 0.98,
      color: '#ffffff',
    },
  ],
  greenland: [
    {
      textureKey: 'backgroundGreenlandPanorama',
      distance: -250,
      parallaxX: 0.055,
      parallaxY: 0.02,
      yOffset: -110,
      opacity: 0.98,
      color: '#dbeafe',
    },
  ],
  canada: [
    {
      textureKey: 'backgroundCanadaPanorama',
      distance: -255,
      parallaxX: 0.05,
      parallaxY: 0.018,
      yOffset: -104,
      opacity: 0.98,
      color: '#fff7f7',
    },
  ],
};

function getThemeSceneBackgroundColor(theme: LevelTheme) {
  return theme === 'canada'
    ? '#7fb6eb'
    : theme === 'greenland'
      ? '#030915'
      : '#030915';
}

type BackgroundLayer = {
  mesh: THREE.Mesh;
  texture: THREE.Texture;
  distance: number;
  parallaxX: number;
  parallaxY: number;
  yOffset: number;
  mapWidthPx: number;
  imageAspect: number;
  opacity: number;
};

type ArtPlacementVisual = {
  id: string;
  assetId: string;
  group: THREE.Group;
  mesh: THREE.Mesh;
  texture?: THREE.Texture;
  overlayMesh?: THREE.Mesh;
  overlayTexture?: THREE.Texture;
  animation?: {
    columns: number;
    rows: number;
    frameCount: number;
    frameDurationMs: number;
  };
  disposed: boolean;
};

type PickupVisual = {
  mesh: THREE.Group;
  state: PickupState;
  glistenSoundPlayed: boolean;
  pendingGlistenAfterUnlock: boolean;
  wasVisibleLastFrame: boolean;
};

type AirstrikeBeaconVisual = {
  mesh: THREE.Mesh;
  light: THREE.PointLight;
  state: AirstrikeBeaconState;
};

type PredatorExplosionVisual = {
  mesh: THREE.Mesh;
  spriteTexture?: THREE.Texture;
  state: PredatorExplosionState;
  bornAt: number;
};

type FishImpactVisual = {
  mesh: THREE.Mesh;
  spriteTexture?: THREE.Texture;
  bornAt: number;
  durationMs: number;
};

type GolfLaunchVisual = {
  mesh: THREE.Mesh;
  spriteTexture?: THREE.Texture;
  bornAt: number;
  durationMs: number;
};

type HazardVisual = {
  group: THREE.Group;
  state: MovingHazardState;
  spriteTexture?: THREE.Texture;
  spriteMesh?: THREE.Mesh;
  fallbackMeshes?: THREE.Object3D[];
};

type TimedSnapshot<T> = {
  seq: number;
  serverTimeMs: number;
  state: T;
};

type SnapshotBuffer<T> = TimedSnapshot<T>[];

type EnemyVisual = {
  state: EnemyState;
  mesh: THREE.Mesh;
  spriteTexture?: THREE.Texture;
  bossPistolMesh?: THREE.Mesh;
  bossPistolTexture?: THREE.Texture;
  bossPistolFlashMesh?: THREE.Group;
  bossRocketPodMesh?: THREE.Mesh;
  bossRocketPodTexture?: THREE.Texture;
  bossDesignatorLine?: THREE.Line;
  bossDesignatorMarker?: THREE.Group;
  pistolFlashUntil?: number;
  rocketFlashUntil?: number;
  snapshots: SnapshotBuffer<EnemyState>;
  lastLodVisualUpdateAt: number;
};

type PlayerWeaponVisual = {
  mesh: THREE.Mesh;
  spriteTexture: THREE.Texture;
  weaponType: WeaponType;
  flashUntil: number;
  fadeStartedAt: number | null;
  renderPosition: { x: number; y: number };
  renderRotation: number;
};

type BulletVisual = {
  state: BulletState;
  mesh: THREE.Mesh;
  spriteTexture?: THREE.Texture;
  trailMesh?: THREE.Mesh;
  trailTexture?: THREE.Texture;
  projectileSkin: BulletState['projectileSkin'];
  bornAt: number;
  launchDelayMs?: number;
  spawnSoundPlayed?: boolean;
  destroySoundPlayed?: boolean;
  snapshots: SnapshotBuffer<BulletState>;
  lastLodVisualUpdateAt: number;
};

type GamepadButtonsSnapshot = {
  jump: boolean;
  dash: boolean;
  shoot: boolean;
  useAirstrike: boolean;
  activatePredator: boolean;
  ability1: boolean;
  ability2: boolean;
  ability3: boolean;
  ability4: boolean;
  ability5: boolean;
  ability6: boolean;
};

type DashBurst = {
  group: THREE.Group;
  createdAt: number;
  durationMs: number;
  direction: number;
};

type AudioOptions = {
  volume?: number;
  isMuted?: boolean;
};

type AudioElementOptions = {
  loop?: boolean;
  preload?: 'auto' | 'metadata' | 'none';
};

type AudioPool = HTMLAudioElement[];

export type ControlPromptMode = 'keyboardMouse' | 'controller';
export type GamePerformanceMode = 'normal' | 'reduced';

type GameClientOptions = {
  customLayout?: number[][];
  audio?: AudioOptions;
  session: SessionInfo;
  levelAuthoring?: LevelAuthoring;
  performanceMode?: GamePerformanceMode;
};

type LevelMetadata = {
  levelId: string;
  levelLabel: string;
  theme: LevelTheme;
  operationTitle: string;
};

type PlayerVisual = {
  state: PlayerState;
  mesh: THREE.Mesh;
  renderPosition: { x: number; y: number };
  playerSpriteTexture?: THREE.Texture;
  aircraftSpriteTexture?: THREE.Texture;
  freezeOverlayMesh?: THREE.Mesh;
  freezeOverlayTexture?: THREE.Texture;
  weapon?: PlayerWeaponVisual;
  aircraftFlare?: THREE.Mesh;
  flashUntil?: number;
  actionAnimationUntil?: number;
  lastGrounded: boolean;
  landingImpactUntil: number;
  snapshots: SnapshotBuffer<PlayerState>;
};

type PendingInputFrame = {
  ackSeq: number;
  capturedAtMs: number;
  input: PlayerInput;
};

type LocalCorrection = {
  offsetX: number;
  offsetY: number;
  framesRemaining: number;
  decay: number;
};

type CameraBounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

type AircraftStatus = {
  remainingSeconds: number;
  missileCooldown: number;
};

type MovementAudioSnapshot = {
  dashTimer: number;
  isGrounded: boolean;
  isWallSliding: boolean;
  jumpsLeft: number;
};

type PredatorStrikeStatus = {
  phase: 'targeting' | 'locked' | 'impacting';
  targets: number;
  maxTargets: number;
  remainingSeconds: number | null;
  message: string;
} | null;

type GameplaySocket = Pick<Socket, 'connected' | 'on' | 'emit' | 'disconnect'> | LocalClientSocket;

export class GameClient {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private renderer: THREE.WebGLRenderer;
  private socket: GameplaySocket;
  private localSoloRuntime: LocalSoloRuntime | null = null;
  private session: SessionInfo;
  
  private players: Record<string, PlayerVisual> = {};
  private mapMeshes: THREE.Object3D[] = [];
  private decorationMeshes: THREE.Object3D[] = [];
  private artPlacementMeshes: ArtPlacementVisual[] = [];
  private barricadeTrapAnimations = new Map<string, { startedAt: number; durationMs: number }>();
  private mapIndex = 0;
  private customLayout?: number[][];
  private levelAuthoring?: LevelAuthoring;
  private currentLevelId: string;
  private currentLevelLabel: string;
  private currentTheme: LevelTheme;
  private currentOperationTitle: string;
  private currentLevelTransition: GameState['transition'] = null;
  private lastLocalMovementAudioSnapshot: MovementAudioSnapshot | null = null;
  private colliders = getMapColliders(0);
  private bullets: Record<string, BulletVisual> = {};
  private enemies: Record<string, EnemyVisual> = {};
  private pickups: Record<string, PickupVisual> = {};
  private hazards: Record<string, HazardVisual> = {};
  private airstrikeBeacon: AirstrikeBeaconVisual | null = null;
  private predatorSession: PredatorStrikeSessionState | null = null;
  private predatorExplosions: Record<string, PredatorExplosionVisual> = {};
  private fishImpactEffects: FishImpactVisual[] = [];
  private golfLaunchEffects: GolfLaunchVisual[] = [];
  private backgroundLayers: BackgroundLayer[] = [];
  private dashBursts: DashBurst[] = [];
  private golfBallFallbackTexture: THREE.Texture | null = null;
  private textures: Record<string, THREE.Texture> = {};
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly gltfLoader = new GLTFLoader();
  private readonly backgroundTextureLoads = new Set<string>();
  private trumpCoinTemplatePromise: Promise<THREE.Object3D | null> | null = null;
  private trumpCoinTemplate: THREE.Object3D | null | undefined = undefined;
  private isGameplayPaused = false;
  private pausedReason: GameState['pausedReason'] = null;
  private cameraGroundCeilingY = 0;
  private currentMapWorldWidth = CAMERA_VIEW_SIZE;
  private currentMapWorldHeight = CAMERA_VIEW_SIZE;
  private localDebugOptions = { ...DEFAULT_DEBUG_OPTIONS };
  private predatorPanInput = { up: false, down: false, left: false, right: false };
  private predatorCursorWorld: { x: number; y: number } | null = null;
  private predatorCameraCenter: { x: number; y: number } | null = null;
  private predatorReticle: THREE.Group | null = null;
  private predatorTargetMarkers: THREE.Group[] = [];
  private progressionState: PlayerProgressionState | null = null;
  
  private input: PlayerInput = {
    seq: 0,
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
  
  private pendingInputs: PendingInputFrame[] = [];
  private currentInputAckSeq = 0;
  private lastSentInputSignature = '';
  private lastSentInputAt = 0;
  private lastNetworkInput: PlayerInput | null = null;
  private localCorrection: LocalCorrection | null = null;
  private latestSnapshotSeq = 0;
  private latestServerTimeMs = 0;
  private lastRealtimePacketAt = 0;
  private lastResyncRequestAt = 0;
  private metaVersions: RealtimeMetaVersions = {
    pickups: 0,
    hazards: 0,
    predator: 0,
    meta: 0,
  };
  private cachedSurfaceZoneSpecs = getLevelSurfaceZoneSpecs(0);
  private cachedJetplanePlatformSurfaces: MovingPlatformSurface[] = [];
  private isRunning = false;
  private myId: string | null = null;
  private lastTime = performance.now();
  private lastDecorativeUpdateAt = 0;
  private accumulator = 0;
  private performanceMode: GamePerformanceMode = 'normal';
  private adaptiveReducedMode = false;
  private adaptiveLowFpsAccumulatedMs = 0;
  private currentRendererPixelRatio = MAX_RENDER_PIXEL_RATIO;
  private volume = DEFAULT_AUDIO_VOLUME;
  private isMuted = false;
  private level1Music = this.createAudioElement('/audio/level1musiclevelnormal-stream.mp3', { loop: true, preload: 'metadata' });
  private bossMusic = this.createAudioElement('/audio/jefe-de-16-bits-stream.mp3', { loop: true, preload: 'metadata' });
  private level2Music = this.createAudioElement('/audio/danishlevel2music-stream.mp3', { loop: true, preload: 'metadata' });
  private level2BossMusic = this.createAudioElement('/audio/jefe-de-16-bits-stream.mp3', { loop: true, preload: 'metadata' });
  private bossVoiceLine1 = this.createAudioElement('/audio/boss-level1-line-1.mp3', { preload: 'none' });
  private bossVoiceLine2 = this.createAudioElement('/audio/boss-level1-line-2.mp3', { preload: 'none' });
  private greenlandBossVoiceLine1 = this.createAudioElement('/audio/greenland-boss-line-1.mp3', { preload: 'none' });
  private greenlandBossVoiceLine2 = this.createAudioElement('/audio/greenland-boss-line-2.mp3', { preload: 'none' });
  private greenlandAmbientVoiceLines = [
    this.createAudioElement('/audio/greenland-boss-line-1.mp3', { preload: 'none' }),
    this.createAudioElement('/audio/greenland-boss-line-2.mp3', { preload: 'none' }),
  ];
  private playerJumpSound = this.createAudioElement('/audio/sfx/player-jump.wav', { preload: 'auto' });
  private playerDashSound = this.createAudioElement('/audio/sfx/player-dash.wav', { preload: 'auto' });
  private scopedRifleShotSounds = this.createAudioPool('/audio/sfx/battle-rifle-shot.mp3', 8, { preload: 'auto' });
  private aircraftCannonShotSounds = this.createAudioPool('/audio/sfx/battle-rifle-shot.mp3', 8, { preload: 'auto' });
  private regularShotSounds = this.createAudioPool('/audio/sfx/golf-swing-shot.mp3', 8, { preload: 'auto' });
  private missileLaunchSounds = this.createAudioPool('/audio/sfx/rocket-launcher.mp3?v=20260327c', 6, { preload: 'auto' });
  private fishMissileFlightSounds = this.createAudioPool('/audio/sfx/fish-missile-flying.mp3', 4, { preload: 'auto' });
  private fishProjectileHitSounds = this.createAudioPool('/audio/sfx/fish-projectile-hit.mp3', 4, { preload: 'auto' });
  private trapExplosionSounds = this.createAudioPool('/audio/sfx/trap1xplosionsound.mp3', 4, { preload: 'auto' });
  private iceTrapFreezeSounds = this.createAudioPool('/audio/sfx/icetraplevel2soundeffect.mp3', 4, { preload: 'auto' });
  private trumpCoinGlistenSounds = this.createAudioPool('/audio/sfx/trump-coin-glisten.wav', 3, { preload: 'auto' });
  private trumpCoinPickupSounds = this.createAudioPool('/audio/sfx/trump-coin-pickup.wav', 4, { preload: 'auto' });
  private playerAmbientVoiceLines = [
    this.createAudioElement(PLAYER_VOICE_LINE_URLS.ambientGoodPeople, { preload: 'none' }),
    this.createAudioElement(PLAYER_VOICE_LINE_URLS.ambientWatchingYou, { preload: 'none' }),
  ];
  private playerDamageVoiceLine = this.createAudioElement(PLAYER_VOICE_LINE_URLS.triggerDamage, { preload: 'none' });
  private playerLowHealthVoiceLine = this.createAudioElement(PLAYER_VOICE_LINE_URLS.triggerLowHealth, { preload: 'none' });
  private playerWinVoiceLine = this.createAudioElement(PLAYER_VOICE_LINE_URLS.triggerWin, { preload: 'none' });
  private missileSoundContext: AudioContext | null = null;
  private hasPrimedGameplaySfx = false;
  private hasUnlockedGameplayAudio = false;
  private currentBossId: string | null = null;
  private bossAttackLinePlayed = false;
  private hasReceivedInitialGameState = false;
  private hasLevel1BossEncounterStarted = false;
  private isLevel1MusicStarting = false;
  private isBossMusicStarting = false;
  private pausedLevel2MusicTime: number | null = null;
  private voiceLinePlaybackToken = 0;
  private currentRoundFinished = false;
  private nextAmbientVoiceAt = 0;
  private lastDamageVoiceAt = -Infinity;
  private lastKnownHealth = 100;
  private wasLocalPlayerDead = false;
  private lowHealthVoicePlayed = false;
  private hasReportedConnectionFailure = false;
  private controlPromptMode: ControlPromptMode = 'keyboardMouse';
  private lastGamepadButtons: GamepadButtonsSnapshot = {
    jump: false,
    dash: false,
    shoot: false,
    useAirstrike: false,
    activatePredator: false,
    ability1: false,
    ability2: false,
    ability3: false,
    ability4: false,
    ability5: false,
    ability6: false,
  };

  public onTimeUpdate?: (time: number) => void;
  public onPlayerFinished?: (id: string, isMe: boolean) => void;
  public onGameReset?: (state: StateCheckpointPayload) => void;
  public onHealthUpdate?: (health: number, maxHealth: number) => void;
  public onBossHealthUpdate?: (boss: { health: number; maxHealth: number; phase: number } | null) => void;
  public onAirstrikeChargesUpdate?: (count: number) => void;
  public onPredatorStrikeChargesUpdate?: (count: number) => void;
  public onPredatorStrikeStatusUpdate?: (status: PredatorStrikeStatus) => void;
  public onRapidFireStatusUpdate?: (remainingSeconds: number) => void;
  public onScopedRifleAmmoUpdate?: (remainingShots: number) => void;
  public onAircraftStatusUpdate?: (status: AircraftStatus | null) => void;
  public onAirstrikeCinematicStart?: (videoUrl: string, durationMs: number) => void;
  public onAirstrikeCinematicEnd?: () => void;
  public onLevelIntroCinematicStart?: (videoUrl: string, durationMs: number) => void;
  public onLevelIntroCinematicEnd?: () => void;
  public onRoomError?: (message: string) => void;
  public onDebugOptionsUpdate?: (debugOptions: DebugOptions) => void;
  public onLevelMetaUpdate?: (metadata: LevelMetadata) => void;
  public onLevelTransitionUpdate?: (transition: GameState['transition']) => void;
  public onProgressionStateUpdate?: (state: PlayerProgressionState) => void;
  public onInputModeChanged?: (mode: ControlPromptMode) => void;

  constructor(container: HTMLElement, options: GameClientOptions) {
    this.container = container;
    this.session = options.session;
    this.customLayout = options.customLayout;
    this.levelAuthoring = options.levelAuthoring ?? options.session.levelAuthoring;
    this.performanceMode = options.performanceMode ?? 'normal';
    this.currentLevelId = options.session.levelId ?? '1';
    this.currentLevelLabel = options.session.levelLabel ?? `Level ${this.currentLevelId}`;
    this.currentTheme = options.session.theme ?? this.levelAuthoring?.theme ?? 'venezuela';
    this.currentOperationTitle = options.session.operationTitle ?? this.levelAuthoring?.operationTitle ?? (
      this.currentTheme === 'canada'
        ? 'Level 3 Canada Run'
        : this.currentTheme === 'greenland'
          ? 'Level 2 Greenland Run'
          : 'Level 1 Siege Run'
    );
    this.volume = options.audio?.volume ?? DEFAULT_AUDIO_VOLUME;
    this.isMuted = options.audio?.isMuted ?? false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(getThemeSceneBackgroundColor(this.currentTheme));

    // Add lights for 3D materials
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambientLight);
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(100, 200, 300);
    this.scene.add(dirLight);
    void this.loadTrumpCoinTemplate();

    const aspect = window.innerWidth / window.innerHeight;
    this.camera = new THREE.OrthographicCamera(
      -CAMERA_VIEW_SIZE * aspect / 2, CAMERA_VIEW_SIZE * aspect / 2,
      CAMERA_VIEW_SIZE / 2, -CAMERA_VIEW_SIZE / 2,
      0.1, 2000
    );
    this.camera.position.set(0, 0, 400);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.currentRendererPixelRatio = this.getTargetPixelRatio();
    this.renderer.setPixelRatio(this.currentRendererPixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.container.appendChild(this.renderer.domElement);

    if (this.isLocalSoloTransport()) {
      this.localSoloRuntime = new LocalSoloRuntime({
        levelId: this.session.levelId,
        displayName: this.session.displayName,
        authUserId: this.session.authUserId,
        authEmail: this.session.authEmail,
        playLevelIntroOnStart: this.session.playLevelIntroOnStart,
      });
      this.socket = this.localSoloRuntime.getClientSocket();
    } else {
      this.socket = io({
        transports: ['websocket'],
        upgrade: false,
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 500,
        reconnectionDelayMax: 2000,
        randomizationFactor: 0.25,
        timeout: 10000,
        auth: {
          roomCode: this.session.roomCode,
          displayName: this.session.displayName,
          authToken: this.session.authToken,
          joinTicket: this.session.joinTicket,
        },
      });
    }
    this.setupNetworking();
    this.setupInput();
    this.loadTextures();
    this.ensureCurrentBackgroundTexturesLoaded();
    this.buildMap();
    this.applyAudioSettings();

    window.addEventListener('resize', this.onWindowResize);
  }

  private isReducedPerformanceMode() {
    return this.performanceMode === 'reduced' || this.adaptiveReducedMode;
  }

  private isSoloSession() {
    return this.session.mode === 'single';
  }

  private isLocalSoloTransport() {
    return this.session.transport === 'local' && this.session.mode === 'single';
  }

  private getSnapshotInterpolationDelayMs() {
    if (this.isLocalSoloTransport()) {
      return 0;
    }
    return this.isSoloSession() ? 70 : SNAPSHOT_INTERPOLATION_DELAY_MS;
  }

  private getLocalReplayCapInputs() {
    return this.isSoloSession() ? 10 : LOCAL_REPLAY_CAP_INPUTS;
  }

  private getLocalReplayCapMs() {
    return this.isSoloSession() ? 160 : LOCAL_REPLAY_CAP_MS;
  }

  private getInputKeepaliveIntervalMs() {
    return this.isSoloSession() ? 50 : INPUT_KEEPALIVE_INTERVAL_MS;
  }

  private getResyncRequestIdleMs() {
    return this.isSoloSession() ? 1100 : RESYNC_REQUEST_IDLE_MS;
  }

  private getSnapshotSeqGapTolerance() {
    return this.isSoloSession() ? 1 : SNAPSHOT_SEQ_GAP_TOLERANCE;
  }

  private getTargetPixelRatio() {
    const devicePixelRatio = window.devicePixelRatio || 1;
    const cap = this.adaptiveReducedMode
      ? ADAPTIVE_REDUCED_RENDER_PIXEL_RATIO
      : this.performanceMode === 'reduced'
        ? REDUCED_RENDER_PIXEL_RATIO
        : MAX_RENDER_PIXEL_RATIO;
    return Math.min(devicePixelRatio, cap);
  }

  private getTargetTextureAnisotropy() {
    const rendererCap = this.renderer.capabilities.getMaxAnisotropy();
    const cap = this.isReducedPerformanceMode() ? REDUCED_TEXTURE_ANISOTROPY : MAX_TEXTURE_ANISOTROPY;
    return Math.min(rendererCap, cap);
  }

  private refreshRendererPerformanceProfile() {
    const nextPixelRatio = this.getTargetPixelRatio();
    if (Math.abs(nextPixelRatio - this.currentRendererPixelRatio) <= 0.01) {
      return;
    }

    this.currentRendererPixelRatio = nextPixelRatio;
    this.renderer.setPixelRatio(nextPixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  private updateAdaptivePerformance(dt: number) {
    if (this.performanceMode === 'reduced' || this.adaptiveReducedMode) {
      return;
    }

    const frameMs = dt * 1000;
    if (frameMs >= 1000 / ADAPTIVE_LOW_FPS_THRESHOLD) {
      this.adaptiveLowFpsAccumulatedMs = Math.min(
        ADAPTIVE_LOW_FPS_TRIGGER_MS,
        this.adaptiveLowFpsAccumulatedMs + Math.min(frameMs, 120),
      );
    } else {
      this.adaptiveLowFpsAccumulatedMs = Math.max(
        0,
        this.adaptiveLowFpsAccumulatedMs - Math.max(8, frameMs * 0.75),
      );
    }

    if (this.adaptiveLowFpsAccumulatedMs < ADAPTIVE_LOW_FPS_TRIGGER_MS) {
      return;
    }

    this.adaptiveReducedMode = true;
    this.refreshRendererPerformanceProfile();
  }

  private shouldRunDecorativeUpdates(now: number) {
    if (!this.isReducedPerformanceMode()) {
      return true;
    }

    if (now - this.lastDecorativeUpdateAt >= REDUCED_DECORATIVE_UPDATE_INTERVAL_MS) {
      this.lastDecorativeUpdateAt = now;
      return true;
    }

    return false;
  }

  private refreshSurfaceZoneSpecs() {
    this.cachedSurfaceZoneSpecs = getLevelSurfaceZoneSpecs(this.mapIndex, this.customLayout ?? undefined, this.levelAuthoring);
  }

  private buildJetplanePlatformSurfaces(referenceServerTimeMs: number = this.getCurrentRenderServerTimeMs()) {
    return Object.values(this.enemies)
      .map((enemy) => (
        enemy.state.type === 'jetplane'
          ? this.applyInterpolatedTransform(enemy.state, enemy.snapshots, referenceServerTimeMs)
          : enemy.state
      ))
      .filter((enemy): enemy is EnemyState => enemy.type === 'jetplane')
      .map((enemy) => ({
        x: enemy.position.x + 14,
        y: enemy.position.y + enemy.height * 0.46,
        width: enemy.width - 28,
        height: 12,
        velocity: { ...enemy.velocity },
      }));
  }

  private refreshJetplanePlatformSurfaceCache(referenceServerTimeMs: number = this.getCurrentRenderServerTimeMs()) {
    this.cachedJetplanePlatformSurfaces = this.buildJetplanePlatformSurfaces(referenceServerTimeMs);
  }

  private getCurrentRenderServerTimeMs() {
    if (this.latestServerTimeMs <= 0) {
      return 0;
    }

    return this.latestServerTimeMs - this.getSnapshotInterpolationDelayMs();
  }

  private pushSnapshot<T>(buffer: SnapshotBuffer<T>, snapshot: TimedSnapshot<T>) {
    buffer.push(snapshot);
    if (buffer.length > MAX_SNAPSHOT_BUFFER_SIZE) {
      buffer.splice(0, buffer.length - MAX_SNAPSHOT_BUFFER_SIZE);
    }
  }

  private interpolateNumber(a: number, b: number, alpha: number) {
    return a + (b - a) * alpha;
  }

  private applyInterpolatedTransform<T extends { position: { x: number; y: number }; velocity: { x: number; y: number } }>(
    currentState: T,
    buffer: SnapshotBuffer<T>,
    renderServerTimeMs: number,
  ) {
    if (buffer.length === 0) {
      return currentState;
    }

    const latest = buffer[buffer.length - 1];
    if (renderServerTimeMs <= 0 || buffer.length === 1) {
      const ageMs = renderServerTimeMs > 0 ? renderServerTimeMs - latest.serverTimeMs : 0;
      if (ageMs > 0 && ageMs <= SNAPSHOT_EXTRAPOLATION_LIMIT_MS) {
        const dtSeconds = ageMs / 1000;
        return {
          ...latest.state,
          position: {
            x: latest.state.position.x + latest.state.velocity.x * dtSeconds,
            y: latest.state.position.y + latest.state.velocity.y * dtSeconds,
          },
        };
      }

      return latest.state;
    }

    let previous = buffer[0];
    let next = latest;
    for (let index = 1; index < buffer.length; index++) {
      if (buffer[index].serverTimeMs >= renderServerTimeMs) {
        next = buffer[index];
        previous = buffer[Math.max(0, index - 1)];
        break;
      }
      previous = buffer[index];
    }

    if (renderServerTimeMs >= latest.serverTimeMs) {
      const extrapolationMs = Math.min(renderServerTimeMs - latest.serverTimeMs, SNAPSHOT_EXTRAPOLATION_LIMIT_MS);
      const dtSeconds = extrapolationMs / 1000;
      return {
        ...latest.state,
        position: {
          x: latest.state.position.x + latest.state.velocity.x * dtSeconds,
          y: latest.state.position.y + latest.state.velocity.y * dtSeconds,
        },
      };
    }

    const spanMs = Math.max(1, next.serverTimeMs - previous.serverTimeMs);
    const alpha = THREE.MathUtils.clamp((renderServerTimeMs - previous.serverTimeMs) / spanMs, 0, 1);
    return {
      ...next.state,
      position: {
        x: this.interpolateNumber(previous.state.position.x, next.state.position.x, alpha),
        y: this.interpolateNumber(previous.state.position.y, next.state.position.y, alpha),
      },
      velocity: {
        x: this.interpolateNumber(previous.state.velocity.x, next.state.velocity.x, alpha),
        y: this.interpolateNumber(previous.state.velocity.y, next.state.velocity.y, alpha),
      },
    };
  }

  private getCameraBounds(margin: number = CAMERA_CULL_MARGIN): CameraBounds {
    return {
      left: this.camera.left + this.camera.position.x - margin,
      right: this.camera.right + this.camera.position.x + margin,
      top: this.camera.top + this.camera.position.y + margin,
      bottom: this.camera.bottom + this.camera.position.y - margin,
    };
  }

  private isWorldPointInBounds(x: number, y: number, bounds: CameraBounds) {
    return x >= bounds.left && x <= bounds.right && y <= bounds.top && y >= bounds.bottom;
  }

  private shouldRunOffscreenLodUpdate(lastUpdatedAt: number, now: number) {
    return now - lastUpdatedAt >= OFFSCREEN_LOD_UPDATE_INTERVAL_MS;
  }

  private configureTexture(key: string, texture: THREE.Texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.getTargetTextureAnisotropy();
    if (key === 'launcherSheet') {
      texture.minFilter = THREE.NearestFilter;
      texture.magFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
    } else if (
      key === 'jetMissileSheet' ||
      key === 'fishHatchMissileSheet' ||
      key === 'fishBulletSheet' ||
      key === 'fishImpactSheet' ||
      key === 'golfBallProjectileSheet' ||
      key === 'golfBallLaunchSheet' ||
      key === 'pretzelBombSheet' ||
      key === 'bossSheet' ||
      key === 'level2BossSheet' ||
      key === 'bearRiderSheet' ||
      key === 'bossPistolSheet' ||
      key === 'bossRocketPodSheet' ||
      key === 'predatorExplosionSheet' ||
      key === 'trumpPlayerSheet' ||
      key === 'greenlandIceTrapSheet' ||
      key === 'scopedRifleSheet' ||
      key === 'aircraftSheet' ||
      key === 'aircraftMissileSheet' ||
      key === 'aircraftBulletSheet'
    ) {
      texture.minFilter = THREE.NearestFilter;
      texture.magFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
    } else if (key.startsWith('background')) {
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
    } else {
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
    }
  }

  private ensureBackgroundTextureLoaded(textureKey: string) {
    if (this.getLoadedTexture(textureKey) || this.backgroundTextureLoads.has(textureKey)) {
      return;
    }

    const assetUrl = BACKGROUND_TEXTURE_ASSET_URLS[textureKey];
    if (!assetUrl) {
      return;
    }

    this.backgroundTextureLoads.add(textureKey);
    this.textures[textureKey] = this.textureLoader.load(assetUrl, (texture) => {
      this.configureTexture(textureKey, texture);
      this.backgroundTextureLoads.delete(textureKey);
      this.buildBackgroundLayers();
    }, undefined, () => {
      this.backgroundTextureLoads.delete(textureKey);
    });
  }

  private ensureCurrentBackgroundTexturesLoaded() {
    const backgroundConfigs = BACKGROUND_LAYER_CONFIGS_BY_THEME[this.currentTheme] ?? BACKGROUND_LAYER_CONFIGS_BY_THEME.venezuela;
    for (const config of backgroundConfigs) {
      this.ensureBackgroundTextureLoaded(config.textureKey);
    }
  }

  private loadTextures() {
    const loader = this.textureLoader;

    this.textures['player'] = loader.load('/spriteimage.png');
    this.textures['trumpPlayerSheet'] = loader.load('/characters/trump-starshot-sheet.png');
    this.textures['marciorubiu'] = loader.load('/characters/marciorubiu.png');
    this.textures['aircraftSheet'] = loader.load('/characters/f35-aircraft-sheet.png');

    // Enemy textures
    this.textures['jetplane'] = loader.load('/jetplane.png');
    this.textures['bossSheet'] = loader.load('/characters/level1boss-sheet.png');
    this.textures['level2BossSheet'] = loader.load('/characters/level2boss-sheet.png');
    this.textures['bearRiderSheet'] = loader.load('/characters/greenland-bearrider-sheet.png');
    this.textures['bossPistolSheet'] = loader.load('/weapons/boss-pistol-sheet.png');
    this.textures['bossRocketPodSheet'] = loader.load('/weapons/boss-rocketpod-sheet.png');
    this.textures['minion'] = loader.load('/level1bossspawnssmallenemies.png');
    this.textures['jetMissileSheet'] = loader.load('/projectiles/jet-missile-sheet.png');
    this.textures['fishHatchMissileSheet'] = loader.load('/projectiles/fish-hatch-missile-sheet.png');
    this.textures['fishBulletSheet'] = loader.load('/projectiles/fish-slingshot-bullet-sheet.png');
    this.textures['fishImpactSheet'] = loader.load('/projectiles/fish-slingshot-impact-sheet.png');
    this.textures['golfBallProjectileSheet'] = loader.load('/projectiles/golf-ball-projectile-sheet.png');
    this.textures['golfBallLaunchSheet'] = loader.load('/projectiles/golf-ball-launch-sheet.png');
    this.textures['pretzelBombSheet'] = loader.load('/projectiles/pretzel-bomb-sheet.png');
    this.textures['greenlandIceTrapSheet'] = loader.load('/props/animated/greenland-ice-trap-sheet.png');
    this.textures['predatorExplosionSheet'] = loader.load('/video/predator-missile-explosion-sheet.png');
    this.textures['aircraftMissileSheet'] = loader.load('/projectiles/aircraft-missile-sheet.png');
    this.textures['aircraftBulletSheet'] = loader.load('/projectiles/aircraft-bullet-sheet.png');
    this.textures['launcherSheet'] = loader.load('/props/missile-launcher-sheet.png');
    this.textures['scopedRifleSheet'] = loader.load('/weapons/scoped-rifle-sheet.png');
    for (const [textureKey, assetUrl] of Object.entries(BACKGROUND_TEXTURE_ASSET_URLS)) {
      this.backgroundTextureLoads.add(textureKey);
      this.textures[textureKey] = loader.load(assetUrl, (texture) => {
        this.configureTexture(textureKey, texture);
        this.backgroundTextureLoads.delete(textureKey);
        this.buildBackgroundLayers();
      }, undefined, () => {
        this.backgroundTextureLoads.delete(textureKey);
      });
    }
    
    for (const key in this.textures) {
      this.configureTexture(key, this.textures[key]);
    }
  }

  public start() {
    this.localSoloRuntime?.start();
    this.isRunning = true;
    this.lastTime = performance.now();
    this.scheduleNextAmbientVoiceLine(this.lastTime);
    this.syncLevelMusicPlayback();
    this.loop();
  }

  public stop() {
    this.isRunning = false;
    this.isGameplayPaused = false;
    if (this.localSoloRuntime) {
      this.localSoloRuntime.stop();
      this.localSoloRuntime = null;
    } else {
      this.socket.disconnect();
    }
    this.stopGameplayAudio();
    for (const id of Object.keys(this.players)) {
      this.removePlayer(id);
    }
    for (const id of Object.keys(this.enemies)) {
      const enemy = this.enemies[id];
      this.scene.remove(enemy.mesh);
      enemy.spriteTexture?.dispose();
      this.disposeObject3D(enemy.mesh);
      if (enemy.bossPistolMesh) {
        this.scene.remove(enemy.bossPistolMesh);
        enemy.bossPistolTexture?.dispose();
        this.disposeObject3D(enemy.bossPistolMesh);
      }
      if (enemy.bossPistolFlashMesh) {
        this.scene.remove(enemy.bossPistolFlashMesh);
        this.disposeObject3D(enemy.bossPistolFlashMesh);
      }
      if (enemy.bossRocketPodMesh) {
        this.scene.remove(enemy.bossRocketPodMesh);
        enemy.bossRocketPodTexture?.dispose();
        this.disposeObject3D(enemy.bossRocketPodMesh);
      }
      if (enemy.bossDesignatorLine) {
        this.scene.remove(enemy.bossDesignatorLine);
        this.disposeObject3D(enemy.bossDesignatorLine);
      }
      if (enemy.bossDesignatorMarker) {
        this.scene.remove(enemy.bossDesignatorMarker);
        this.disposeObject3D(enemy.bossDesignatorMarker);
      }
      delete this.enemies[id];
    }
    for (const id of Object.keys(this.bullets)) {
      const bullet = this.bullets[id];
      this.scene.remove(bullet.mesh);
      bullet.spriteTexture?.dispose();
      this.disposeObject3D(bullet.mesh);
      if (bullet.trailMesh) {
        this.scene.remove(bullet.trailMesh);
        this.disposeObject3D(bullet.trailMesh);
      }
      bullet.trailTexture?.dispose();
      delete this.bullets[id];
    }
    this.syncPickups({});
    this.syncHazards({});
    this.syncAirstrikeBeacon(null);
    this.syncPredatorSession(null);
    this.syncPredatorExplosions({});
    this.clearFishImpactEffects();
    this.clearGolfLaunchEffects();
    this.clearDashBursts();
    this.clearArtPlacements();
    for (const mesh of this.mapMeshes) {
      this.scene.remove(mesh);
      this.disposeObject3D(mesh);
    }
    this.mapMeshes = [];
    for (const mesh of this.decorationMeshes) {
      this.scene.remove(mesh);
      this.disposeObject3D(mesh);
    }
    this.decorationMeshes = [];
    for (const layer of this.backgroundLayers) {
      this.scene.remove(layer.mesh);
      this.disposeObject3D(layer.mesh);
    }
    this.backgroundLayers = [];
    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    Object.values(this.textures).forEach((texture) => texture.dispose());
    this.textures = {};
    this.missileSoundContext?.close().catch(() => {});
    this.missileSoundContext = null;
    this.renderer.forceContextLoss();
    this.renderer.dispose();
    this.golfBallFallbackTexture?.dispose();
    this.golfBallFallbackTexture = null;
    this.container.innerHTML = '';
  }

  public updateAudioSettings(volume: number, isMuted: boolean) {
    this.volume = volume;
    this.isMuted = isMuted;
    this.applyAudioSettings();
    this.syncLevelMusicPlayback();
  }

  public skipLevelIntroCinematic() {
    if (this.pausedReason !== 'levelIntro') {
      return;
    }
    this.socket.emit('skipLevelIntro');
  }

  public setDebugOptions(nextDebugOptions: Partial<DebugOptions>) {
    this.localDebugOptions = mergeDebugOptions(this.localDebugOptions, nextDebugOptions);

    if (this.myId && this.players[this.myId]) {
      this.players[this.myId].state.debug = { ...this.localDebugOptions };
    }

    if (this.onDebugOptionsUpdate) {
      this.onDebugOptionsUpdate(this.localDebugOptions);
    }

    this.socket.emit('setDebugOptions', normalizeDebugOptions(this.localDebugOptions));
  }

  public setDisplayName(nextDisplayName: string) {
    const normalizedName = nextDisplayName.trim().slice(0, 20);
    this.session.displayName = normalizedName || 'IranRunner';

    if (this.myId && this.players[this.myId]) {
      this.players[this.myId].state.displayName = this.session.displayName;
    }

    this.socket.emit('setDisplayName', this.session.displayName);
  }

  private syncLevelMetadataFromState(state: Pick<GameState, 'levelId' | 'levelLabel' | 'theme' | 'operationTitle' | 'transition'>) {
    const nextLevelId = state.levelId ?? this.currentLevelId;
    const nextLevelLabel = state.levelLabel ?? this.currentLevelLabel;
    const nextTheme = state.theme ?? this.currentTheme;
    const nextOperationTitle = state.operationTitle ?? this.currentOperationTitle;
    const didChange =
      nextLevelId !== this.currentLevelId ||
      nextLevelLabel !== this.currentLevelLabel ||
      nextTheme !== this.currentTheme ||
      nextOperationTitle !== this.currentOperationTitle;

    this.currentLevelId = nextLevelId;
    this.currentLevelLabel = nextLevelLabel;
    this.currentTheme = nextTheme;
    this.currentOperationTitle = nextOperationTitle;
    this.currentLevelTransition = state.transition ?? null;

    if (didChange) {
      this.scene.background = new THREE.Color(getThemeSceneBackgroundColor(this.currentTheme));
      this.ensureCurrentBackgroundTexturesLoaded();
      this.buildBackgroundLayers();
    }

    if (this.onLevelMetaUpdate) {
      this.onLevelMetaUpdate({
        levelId: this.currentLevelId,
        levelLabel: this.currentLevelLabel,
        theme: this.currentTheme,
        operationTitle: this.currentOperationTitle,
      });
    }

    this.onLevelTransitionUpdate?.(this.currentLevelTransition);
  }

  private noteRealtimePacket(snapshotSeq: number, serverTimeMs: number, timer?: number) {
    if (
      this.latestSnapshotSeq > 0 &&
      snapshotSeq - this.latestSnapshotSeq > this.getSnapshotSeqGapTolerance() &&
      performance.now() - this.lastResyncRequestAt >= this.getResyncRequestIdleMs()
    ) {
      this.socket.emit('requestResync');
      this.lastResyncRequestAt = performance.now();
    }

    this.latestSnapshotSeq = Math.max(this.latestSnapshotSeq, snapshotSeq);
    this.latestServerTimeMs = Math.max(this.latestServerTimeMs, serverTimeMs);
    this.lastRealtimePacketAt = performance.now();
    if (typeof timer === 'number') {
      this.onTimeUpdate?.(timer);
    }
  }

  private mergePlayerPatch(current: PlayerState, patch: PlayerRuntimePatch): PlayerState {
    return {
      ...current,
      ...patch,
      position: patch.position ? { ...current.position, ...patch.position } : current.position,
      velocity: patch.velocity ? { ...current.velocity, ...patch.velocity } : current.velocity,
      debug: patch.debug ? { ...patch.debug } : current.debug,
    };
  }

  private mergeBulletPatch(current: BulletState, patch: BulletRuntimePatch): BulletState {
    return {
      ...current,
      ...patch,
      position: patch.position ? { ...current.position, ...patch.position } : current.position,
      velocity: patch.velocity ? { ...current.velocity, ...patch.velocity } : current.velocity,
    };
  }

  private mergeEnemyPatch(current: EnemyState, patch: EnemyRuntimePatch): EnemyState {
    return {
      ...current,
      ...patch,
      position: patch.position ? { ...current.position, ...patch.position } : current.position,
      velocity: patch.velocity ? { ...current.velocity, ...patch.velocity } : current.velocity,
      designatorTarget: patch.designatorTarget
        ? { ...patch.designatorTarget }
        : patch.designatorTarget === null
          ? null
          : current.designatorTarget,
      barrageTarget: patch.barrageTarget
        ? { ...patch.barrageTarget }
        : patch.barrageTarget === null
          ? null
          : current.barrageTarget,
    };
  }

  private createBulletVisualState(bulletState: BulletState) {
    const projectileSkin = this.resolveProjectileSkin(bulletState);
    const { geometry, material, spriteTexture } = this.createProjectileVisualParts(projectileSkin, bulletState.type);
    const mesh = new THREE.Mesh(geometry, material);
    this.scene.add(mesh);
    let trailMesh: THREE.Mesh | undefined;
    let trailTexture: THREE.Texture | undefined;
    if (projectileSkin === 'golfBall') {
      trailTexture = this.createGolfBallTrailSpriteTexture();
      trailMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(52, 34),
        new THREE.MeshBasicMaterial({
          map: trailTexture || null,
          color: trailTexture ? '#ffffff' : '#f8fafc',
          transparent: true,
          opacity: trailTexture ? 0.92 : 0,
          alphaTest: trailTexture ? 0.05 : 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      this.scene.add(trailMesh);
    }

    return {
      state: { ...bulletState },
      mesh,
      spriteTexture,
      trailMesh,
      trailTexture,
      projectileSkin,
      bornAt: performance.now(),
      launchDelayMs: Math.max(0, (bulletState.launchDelay ?? 0) * 1000),
      spawnSoundPlayed: false,
      destroySoundPlayed: false,
      snapshots: [],
      lastLodVisualUpdateAt: 0,
    };
  }

  private createEnemyVisualState(enemyState: EnemyState): EnemyVisual {
    const geo = new THREE.PlaneGeometry(enemyState.width, enemyState.height);
    let spriteTexture: THREE.Texture | undefined;
    let mapTexture: THREE.Texture | null = null;
    let color = '#ff0000';

    if (enemyState.type === 'launcher') {
      spriteTexture = this.createLauncherSpriteTexture(enemyState.variant === 'fishHatch' ? 'fishHatch' : 'standard');
      mapTexture = spriteTexture ?? null;
      color = mapTexture ? '#ffffff' : '#d4b483';
    } else if (enemyState.type === 'boss') {
      spriteTexture = enemyState.variant === 'arcticInspector'
        ? this.createLevel2BossSpriteTexture()
        : this.createBossSpriteTexture();
      mapTexture = spriteTexture ?? null;
      color = mapTexture ? '#ffffff' : '#ff0000';
    } else if (enemyState.type === 'bearRider') {
      spriteTexture = this.createBearRiderSpriteTexture();
      mapTexture = spriteTexture ?? null;
      color = mapTexture ? '#ffffff' : '#ff0000';
    } else {
      const tex = this.getLoadedTexture(enemyState.type);
      mapTexture = tex || null;
      color = tex ? '#ffffff' : '#ff0000';
    }

    const mat = new THREE.MeshBasicMaterial({
      map: mapTexture,
      color,
      transparent: true,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    this.scene.add(mesh);
    const visual: EnemyVisual = {
      state: { ...enemyState },
      mesh,
      spriteTexture,
      snapshots: [],
      lastLodVisualUpdateAt: 0,
    };
    if (enemyState.type === 'boss' && enemyState.variant !== 'arcticInspector') {
      this.ensureBossWeaponVisuals(visual);
    }
    return visual;
  }

  private removeBulletVisual(id: string) {
    const removedBullet = this.bullets[id];
    if (!removedBullet) {
      return;
    }

    this.scene.remove(removedBullet.mesh);
    removedBullet.spriteTexture?.dispose();
    this.disposeObject3D(removedBullet.mesh);
    if (removedBullet.trailMesh) {
      this.scene.remove(removedBullet.trailMesh);
      this.disposeObject3D(removedBullet.trailMesh);
    }
    removedBullet.trailTexture?.dispose();
    delete this.bullets[id];
  }

  private removeEnemyVisual(id: string) {
    const enemy = this.enemies[id];
    if (!enemy) {
      return;
    }

    this.scene.remove(enemy.mesh);
    enemy.spriteTexture?.dispose();
    this.disposeObject3D(enemy.mesh);
    if (enemy.bossPistolMesh) {
      this.scene.remove(enemy.bossPistolMesh);
      enemy.bossPistolTexture?.dispose();
      this.disposeObject3D(enemy.bossPistolMesh);
    }
    if (enemy.bossPistolFlashMesh) {
      this.scene.remove(enemy.bossPistolFlashMesh);
      this.disposeObject3D(enemy.bossPistolFlashMesh);
    }
    if (enemy.bossRocketPodMesh) {
      this.scene.remove(enemy.bossRocketPodMesh);
      enemy.bossRocketPodTexture?.dispose();
      this.disposeObject3D(enemy.bossRocketPodMesh);
    }
    if (enemy.bossDesignatorLine) {
      this.scene.remove(enemy.bossDesignatorLine);
      this.disposeObject3D(enemy.bossDesignatorLine);
    }
    if (enemy.bossDesignatorMarker) {
      this.scene.remove(enemy.bossDesignatorMarker);
      this.disposeObject3D(enemy.bossDesignatorMarker);
    }
    delete this.enemies[id];
  }

  private ensureEnemyTexture(enemyVisual: EnemyVisual, enemyState: EnemyState) {
    if (enemyVisual.spriteTexture) {
      return;
    }

    let texture: THREE.Texture | undefined;
    if (enemyState.type === 'launcher') {
      texture = this.createLauncherSpriteTexture(enemyState.variant === 'fishHatch' ? 'fishHatch' : 'standard');
    } else if (enemyState.type === 'boss') {
      texture = enemyState.variant === 'arcticInspector'
        ? this.createLevel2BossSpriteTexture()
        : this.createBossSpriteTexture();
    } else if (enemyState.type === 'bearRider') {
      texture = this.createBearRiderSpriteTexture();
    }

    if (!texture) {
      return;
    }

    const material = enemyVisual.mesh.material;
    if (!(material instanceof THREE.MeshBasicMaterial)) {
      return;
    }

    material.map = texture;
    material.color.set('#ffffff');
    material.transparent = true;
    material.alphaTest = 0.5;
    material.needsUpdate = true;
    enemyVisual.spriteTexture = texture;

    if (enemyState.type === 'boss' && enemyState.variant !== 'arcticInspector') {
      this.ensureBossWeaponVisuals(enemyVisual);
    }
  }

  private applyLocalAuthoritativeState(serverState: PlayerState) {
    if (!this.myId || !this.players[this.myId]) {
      return;
    }

    const playerVisual = this.players[this.myId];
    const previousPredictedPosition = { ...playerVisual.state.position };
    const previousPredictedVelocity = { ...playerVisual.state.velocity };
    const previousState = playerVisual.state;
    playerVisual.state = { ...serverState };
    if (!previousState.isGrounded && serverState.isGrounded) {
      playerVisual.landingImpactUntil = performance.now() + PLAYER_LANDING_SQUASH_DURATION_MS;
    }
    playerVisual.lastGrounded = serverState.isGrounded;

    this.syncLocalHudState(serverState);
    this.localDebugOptions = { ...serverState.debug };
    this.onDebugOptionsUpdate?.(this.localDebugOptions);
    this.syncPlayerVoiceState(serverState);

    if (this.isLocalSoloTransport()) {
      this.resetPredictionBuffer();
      this.localCorrection = null;
      return;
    }

    const replayCutoff = performance.now() - this.getLocalReplayCapMs();
    this.pendingInputs = this.pendingInputs
      .filter((entry) => entry.ackSeq > serverState.lastProcessedSeq && entry.capturedAtMs >= replayCutoff)
      .slice(-this.getLocalReplayCapInputs());
    const jetplanePlatformSurfaces = this.cachedJetplanePlatformSurfaces;

    if (this.isGameplayPaused || serverState.freezeTimer > 0) {
      this.resetPredictionBuffer();
    } else {
      for (const pendingFrame of this.pendingInputs) {
        const pendingInput = pendingFrame.input;
        const activeInput = playerVisual.state.isDead
          ? {
              ...pendingInput,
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
          : pendingInput;
        simulatePlayer(
          playerVisual.state,
          activeInput,
          TICK_DT,
          this.colliders,
          this.cachedSurfaceZoneSpecs,
        );
        applyMovingPlatformSupport(playerVisual.state, jetplanePlatformSurfaces, TICK_DT);
      }
    }

    const positionError = Math.hypot(
      playerVisual.state.position.x - previousPredictedPosition.x,
      playerVisual.state.position.y - previousPredictedPosition.y,
    );
    const velocityError = Math.hypot(
      playerVisual.state.velocity.x - previousPredictedVelocity.x,
      playerVisual.state.velocity.y - previousPredictedVelocity.y,
    );

    const hardSnapDistance = this.isAircraftActive(serverState)
      ? AIRCRAFT_LOCAL_HARD_SNAP_DISTANCE
      : LOCAL_HARD_SNAP_DISTANCE;
    const hardSnapVelocityDelta = this.isAircraftActive(serverState)
      ? AIRCRAFT_LOCAL_HARD_SNAP_VELOCITY_DELTA
      : LOCAL_HARD_SNAP_VELOCITY_DELTA;
    if (positionError > hardSnapDistance || velocityError > hardSnapVelocityDelta) {
      this.localCorrection = null;
    } else if (positionError <= 1.5 && velocityError <= 18) {
      this.localCorrection = null;
    } else {
      this.localCorrection = {
        offsetX: previousPredictedPosition.x - playerVisual.state.position.x,
        offsetY: previousPredictedPosition.y - playerVisual.state.position.y,
        framesRemaining: this.isAircraftActive(serverState)
          ? LOCAL_CORRECTION_BLEND_FRAMES + 2
          : LOCAL_CORRECTION_BLEND_FRAMES,
        decay: this.isAircraftActive(serverState) ? 0.68 : 0.58,
      };
    }
  }

  private applyCheckpointSnapshot(data: StateCheckpointPayload) {
    this.noteRealtimePacket(data.snapshotSeq, data.serverTimeMs, data.timer);
    this.metaVersions = { ...data.metaVersions };
    const nextMapIndex = data.mapIndex ?? this.mapIndex ?? LEVEL_1_MAP_INDEX;
    const nextCustomLayout = typeof data.customLayout === 'undefined' ? this.customLayout : data.customLayout;
    if (data.playerId) {
      this.myId = data.playerId;
      this.session.playerId = data.playerId;
    }
    if (data.levelAuthoring) {
      this.levelAuthoring = data.levelAuthoring;
    }
    this.syncLevelMetadataFromState(data);
    const customLayoutChanged = JSON.stringify(this.customLayout ?? null) !== JSON.stringify(nextCustomLayout ?? null);
    if (this.mapIndex !== nextMapIndex || customLayoutChanged || Boolean(data.levelAuthoring)) {
      this.mapIndex = nextMapIndex;
      this.customLayout = nextCustomLayout;
      this.colliders = getMapColliders(this.mapIndex, this.customLayout, this.levelAuthoring);
      this.refreshSurfaceZoneSpecs();
      this.buildMap();
    }
    this.currentRoundFinished = data.state === 'FINISHED';
    this.pausedReason = data.pausedReason ?? null;
    this.isGameplayPaused = Boolean(this.pausedReason);
    this.syncPredatorSession(data.predatorSession ?? null);
    this.syncPredatorExplosions(data.predatorExplosions ?? {});
    this.syncBossVoiceState(data.enemies || {});
    this.syncPickups(data.pickups || {});
    this.syncHazards(data.hazards || {});
    this.syncAirstrikeBeacon(data.airstrikeBeacon || null);

    for (const id of Object.keys(this.players)) {
      if (!data.players[id]) {
        this.removePlayer(id);
      }
    }

    for (const id of Object.keys(data.players)) {
      if (!this.players[id]) {
        this.addPlayer(data.players[id]);
      }
      const nextState = { ...data.players[id] };
      const previousState = this.players[id].state;
      this.players[id].state = nextState;
      this.players[id].snapshots = [];
      this.pushSnapshot(this.players[id].snapshots, {
        seq: data.snapshotSeq,
        serverTimeMs: data.serverTimeMs,
        state: { ...nextState, position: { ...nextState.position }, velocity: { ...nextState.velocity }, debug: { ...nextState.debug } },
      });
      this.syncPlayerMaterial(this.players[id], nextState);
      this.syncScopedRifleVisual(this.players[id], previousState, nextState);
      if (
        nextState.weaponType === 'aircraft' &&
        nextState.aircraftTimer > 0 &&
        nextState.shootCooldown > previousState.shootCooldown + 0.02
      ) {
        this.players[id].flashUntil = performance.now() + AIRCRAFT_FLASH_DURATION_MS;
      }
      this.maybePlayPlayerWeaponShot(previousState, nextState);
    }

    const currentBulletIds = new Set(Object.keys(this.bullets));
    for (const bulletId of Object.keys(data.bullets)) {
      const bulletState = data.bullets[bulletId];
      if (!this.bullets[bulletId]) {
        this.bullets[bulletId] = this.createBulletVisualState(bulletState);
      }
      this.bullets[bulletId].state = { ...bulletState };
      this.bullets[bulletId].snapshots = [];
      this.pushSnapshot(this.bullets[bulletId].snapshots, {
        seq: data.snapshotSeq,
        serverTimeMs: data.serverTimeMs,
        state: { ...bulletState, position: { ...bulletState.position }, velocity: { ...bulletState.velocity } },
      });
      currentBulletIds.delete(bulletId);
    }
    for (const bulletId of currentBulletIds) {
      this.removeBulletVisual(bulletId);
    }

    const currentEnemyIds = new Set(Object.keys(this.enemies));
    for (const enemyId of Object.keys(data.enemies)) {
      const enemyState = data.enemies[enemyId];
      if (!this.enemies[enemyId]) {
        this.enemies[enemyId] = this.createEnemyVisualState(enemyState);
      }
      this.enemies[enemyId].state = { ...enemyState };
      this.enemies[enemyId].snapshots = [];
      this.pushSnapshot(this.enemies[enemyId].snapshots, {
        seq: data.snapshotSeq,
        serverTimeMs: data.serverTimeMs,
        state: { ...enemyState, position: { ...enemyState.position }, velocity: { ...enemyState.velocity } },
      });
      currentEnemyIds.delete(enemyId);
    }
    for (const enemyId of currentEnemyIds) {
      this.removeEnemyVisual(enemyId);
    }

    this.refreshJetplanePlatformSurfaceCache(data.serverTimeMs);
    this.syncBossVoiceState(Object.fromEntries(Object.entries(this.enemies).map(([id, enemy]) => [id, enemy.state])));
    if (this.myId && data.players[this.myId]) {
      this.applyLocalAuthoritativeState(data.players[this.myId]);
    }
    this.syncLevelMusicPlayback();
  }

  private applyStateDelta(data: StateDeltaPayload) {
    this.noteRealtimePacket(data.snapshotSeq, data.serverTimeMs, data.timer);
    this.metaVersions = { ...data.metaVersions };

    for (const id of Object.keys(data.players)) {
      const patch = data.players[id];
      if (!this.players[id]) {
        continue;
      }
      const previousState = this.players[id].state;
      const mergedState = this.mergePlayerPatch(this.players[id].state, patch);
      this.players[id].state = mergedState;
      this.pushSnapshot(this.players[id].snapshots, {
        seq: data.snapshotSeq,
        serverTimeMs: data.serverTimeMs,
        state: { ...mergedState, position: { ...mergedState.position }, velocity: { ...mergedState.velocity }, debug: { ...mergedState.debug } },
      });
      this.syncPlayerMaterial(this.players[id], mergedState);
      if (id === this.myId) {
        this.applyLocalAuthoritativeState(mergedState);
      } else {
        if (!previousState.isGrounded && mergedState.isGrounded) {
          this.players[id].landingImpactUntil = performance.now() + PLAYER_LANDING_SQUASH_DURATION_MS;
        }
        this.players[id].lastGrounded = mergedState.isGrounded;
        if (previousState.dashTimer <= 0 && mergedState.dashTimer > 0) {
          this.spawnDashBurst(
            new THREE.Vector3(
              mergedState.position.x + PLAYER_SIZE.width / 2,
              -mergedState.position.y - PLAYER_SIZE.height / 2,
              ACTOR_Z,
            ),
            mergedState.facingRight,
          );
        }
      }

      if (
        mergedState.weaponType === 'aircraft' &&
        mergedState.aircraftTimer > 0 &&
        mergedState.shootCooldown > previousState.shootCooldown + 0.02
      ) {
        this.players[id].flashUntil = performance.now() + AIRCRAFT_FLASH_DURATION_MS;
      }
      this.maybePlayPlayerWeaponShot(previousState, mergedState);
      this.syncScopedRifleVisual(this.players[id], previousState, mergedState);
    }

    for (const bulletId of Object.keys(data.bullets)) {
      const patch = data.bullets[bulletId];
      if (!this.bullets[bulletId]) {
        continue;
      }
      const mergedState = this.mergeBulletPatch(this.bullets[bulletId].state, patch);
      this.bullets[bulletId].state = mergedState;
      this.pushSnapshot(this.bullets[bulletId].snapshots, {
        seq: data.snapshotSeq,
        serverTimeMs: data.serverTimeMs,
        state: { ...mergedState, position: { ...mergedState.position }, velocity: { ...mergedState.velocity } },
      });
    }

    let shouldRefreshJetplanePlatforms = false;
    for (const enemyId of Object.keys(data.enemies)) {
      const patch = data.enemies[enemyId];
      if (!this.enemies[enemyId]) {
        continue;
      }
      const previousState = this.enemies[enemyId].state;
      const mergedState = this.mergeEnemyPatch(this.enemies[enemyId].state, patch);
      this.enemies[enemyId].state = mergedState;
      if (previousState.type === 'jetplane' || mergedState.type === 'jetplane') {
        shouldRefreshJetplanePlatforms = true;
      }
      this.pushSnapshot(this.enemies[enemyId].snapshots, {
        seq: data.snapshotSeq,
        serverTimeMs: data.serverTimeMs,
        state: { ...mergedState, position: { ...mergedState.position }, velocity: { ...mergedState.velocity } },
      });
      if (
        (previousState && mergedState.attackStyle === 'pistol' && previousState.attackStyle !== 'pistol') ||
        (previousState && mergedState.attackCooldown > (previousState.attackCooldown ?? mergedState.attackCooldown) + 0.45)
      ) {
        this.enemies[enemyId].pistolFlashUntil = performance.now() + BOSS_PISTOL_FLASH_DURATION_MS;
      }
      if (
        (previousState && mergedState.attackStyle === 'barrage' && previousState.attackStyle !== 'barrage') ||
        (previousState && (mergedState.abilityCooldown ?? 0) > ((previousState.abilityCooldown ?? mergedState.abilityCooldown) ?? 0) + 0.45)
      ) {
        this.enemies[enemyId].rocketFlashUntil = performance.now() + BOSS_ROCKET_POD_FLASH_DURATION_MS;
      }
    }

    if (shouldRefreshJetplanePlatforms) {
      this.refreshJetplanePlatformSurfaceCache(data.serverTimeMs);
    }
  }

  private handleEntitySpawn(payload: EntitySpawnPayload) {
    this.noteRealtimePacket(payload.snapshotSeq, payload.serverTimeMs);

    if (payload.kind === 'player' && payload.players) {
      for (const id of Object.keys(payload.players)) {
        const player = payload.players[id];
        if (!this.players[id]) {
          this.addPlayer(player);
        }
        this.players[id].state = { ...player };
        this.pushSnapshot(this.players[id].snapshots, {
          seq: payload.snapshotSeq,
          serverTimeMs: payload.serverTimeMs,
          state: { ...player, position: { ...player.position }, velocity: { ...player.velocity }, debug: { ...player.debug } },
        });
      }
      return;
    }

    if (payload.kind === 'bullet' && payload.bullets) {
      for (const id of Object.keys(payload.bullets)) {
        const bullet = payload.bullets[id];
        if (!this.bullets[id]) {
          this.bullets[id] = this.createBulletVisualState(bullet);
        }
        this.bullets[id].state = { ...bullet };
        this.pushSnapshot(this.bullets[id].snapshots, {
          seq: payload.snapshotSeq,
          serverTimeMs: payload.serverTimeMs,
          state: { ...bullet, position: { ...bullet.position }, velocity: { ...bullet.velocity } },
        });
      }
      return;
    }

    if (payload.kind === 'enemy' && payload.enemies) {
      let spawnedJetplane = false;
      for (const id of Object.keys(payload.enemies)) {
        const enemy = payload.enemies[id];
        if (!this.enemies[id]) {
          this.enemies[id] = this.createEnemyVisualState(enemy);
        }
        this.enemies[id].state = { ...enemy };
        if (enemy.type === 'jetplane') {
          spawnedJetplane = true;
        }
        this.pushSnapshot(this.enemies[id].snapshots, {
          seq: payload.snapshotSeq,
          serverTimeMs: payload.serverTimeMs,
          state: { ...enemy, position: { ...enemy.position }, velocity: { ...enemy.velocity } },
        });
      }
      if (spawnedJetplane) {
        this.refreshJetplanePlatformSurfaceCache(payload.serverTimeMs);
      }
      this.syncBossVoiceState(Object.fromEntries(Object.entries(this.enemies).map(([id, enemy]) => [id, enemy.state])));
    }
  }

  private handleEntityRemove(payload: EntityRemovePayload) {
    this.noteRealtimePacket(payload.snapshotSeq, payload.serverTimeMs);

    if (payload.kind === 'player') {
      for (const id of payload.ids) {
        this.removePlayer(id);
      }
      return;
    }

    if (payload.kind === 'bullet') {
      for (const id of payload.ids) {
        this.removeBulletVisual(id);
      }
      return;
    }

    let removedJetplane = false;
    for (const id of payload.ids) {
      if (this.enemies[id]?.state.type === 'jetplane') {
        removedJetplane = true;
      }
      this.removeEnemyVisual(id);
    }
    if (removedJetplane) {
      this.refreshJetplanePlatformSurfaceCache(payload.serverTimeMs);
    }
    this.syncBossVoiceState(Object.fromEntries(Object.entries(this.enemies).map(([id, enemy]) => [id, enemy.state])));
  }

  private applyMetaStateChanged(payload: MetaStateChangedPayload) {
    this.noteRealtimePacket(payload.snapshotSeq, payload.serverTimeMs, payload.timer);
    this.metaVersions = { ...payload.metaVersions };
    this.syncLevelMetadataFromState(payload);
    if (payload.pickups) {
      this.syncPickups(payload.pickups);
    }
    if (payload.hazards) {
      this.syncHazards(payload.hazards);
    }
    if (typeof payload.airstrikeBeacon !== 'undefined') {
      this.syncAirstrikeBeacon(payload.airstrikeBeacon);
    }
    if (typeof payload.predatorSession !== 'undefined') {
      this.syncPredatorSession(payload.predatorSession ?? null);
    }
    if (typeof payload.predatorExplosions !== 'undefined') {
      this.syncPredatorExplosions(payload.predatorExplosions ?? {});
    }
    if (typeof payload.pausedReason !== 'undefined') {
      this.pausedReason = payload.pausedReason ?? null;
      this.isGameplayPaused = Boolean(this.pausedReason);
    }
    this.syncLevelMusicPlayback();
  }

  private setupNetworking() {
    this.socket.on('connect', () => {
      this.hasReportedConnectionFailure = false;
      if (this.customLayout) {
        this.socket.emit('setCustomMap', this.customLayout);
      }
    });

    this.socket.on('connect_error', (error) => {
      if (this.onRoomError) {
        this.onRoomError(error.message || 'Unable to join that room.');
      }
    });

    this.socket.on('disconnect', (reason?: string) => {
      const message = reason === 'io server disconnect'
        ? 'The room connection was closed.'
        : 'Connection lost. The room may have crashed or the server may have stopped.';
      this.handleConnectionFailure(message);
    });

    const socketManager = 'io' in this.socket ? (this.socket as Socket).io : null;
    socketManager?.on('reconnect_failed', () => {
      this.handleConnectionFailure('Unable to reconnect to the room.');
    });

    this.socket.on('roomError', (message: string) => {
      if (this.onRoomError) {
        this.onRoomError(message);
      }
    });

    this.socket.on('progressionState', (state: PlayerProgressionState) => {
      this.progressionState = state;
      this.onProgressionStateUpdate?.(state);
    });

    this.socket.on('gameState', (state: StateCheckpointPayload) => {
      this.hasReceivedInitialGameState = true;
      this.resetPredictionBuffer();
      this.lastLocalMovementAudioSnapshot = null;
      this.applyCheckpointSnapshot(state);
    });

    this.socket.on('playerJoined', (player: PlayerState) => {
      this.addPlayer(player);
    });

    this.socket.on('playerLeft', (id: string) => {
      this.removePlayer(id);
    });

    this.socket.on('playSound', (sound: string) => {
      if (sound === 'maracas') {
        // Simple synth sound for maracas
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(100, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(800, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(this.isMuted ? 0 : 0.1 * this.volume, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.1);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.1);
      } else if (sound === 'guidedRocketSpawn') {
        this.playMissileLaunchSound();
      } else if (sound === 'guidedRocketDestroy') {
        this.playMissileDestructionSound();
      } else if (sound === 'fishMissileFlight') {
        this.playFishMissileFlightSound();
      } else if (sound === 'fishProjectileHit') {
        this.playFishProjectileHitSound();
      } else if (sound === 'iceTrapFreeze') {
        this.playIceTrapFreezeSound();
      } else if (sound === 'trumpCoinPickup') {
        this.playTrumpCoinPickupSound();
      }
    });

    this.socket.on('barricadeTrapTriggered', (data: { id: string; durationMs?: number }) => {
      this.barricadeTrapAnimations.set(data.id, {
        startedAt: performance.now(),
        durationMs: Math.max(200, data.durationMs ?? Math.round(ANIMATED_PROP_FRAME_COUNT * VENEZUELA_BARRICADE_FRAME_DURATION_MS)),
      });
      this.playTrapExplosionSound();
    });

    this.socket.on('stateUpdate', (data: StateCheckpointPayload) => {
      this.applyCheckpointSnapshot(data);
    });

    this.socket.on('stateDelta', (data: StateDeltaPayload) => {
      this.applyStateDelta(data);
    });

    this.socket.on('entitySpawn', (payload: EntitySpawnPayload) => {
      this.handleEntitySpawn(payload);
    });

    this.socket.on('entityRemove', (payload: EntityRemovePayload) => {
      this.handleEntityRemove(payload);
    });

    this.socket.on('metaStateChanged', (payload: MetaStateChangedPayload) => {
      this.applyMetaStateChanged(payload);
    });

    this.socket.on('playerFinished', (id: string) => {
      this.currentRoundFinished = true;
      this.syncLevelMusicPlayback();
      if (id === this.myId) {
        this.playVoiceLine(this.playerWinVoiceLine);
      }
      if (this.onPlayerFinished) this.onPlayerFinished(id, id === this.myId);
    });

    this.socket.on('gameReset', (data: StateCheckpointPayload) => {
      this.barricadeTrapAnimations.clear();
      this.resetPredictionBuffer();
      this.lastLocalMovementAudioSnapshot = null;
      this.clearGameplayInputState();
      this.resetRoundVoiceState();
      this.clearFishImpactEffects();
      this.clearGolfLaunchEffects();
      this.applyCheckpointSnapshot(data);
      if (this.onGameReset) this.onGameReset(data);
    });

    this.socket.on('airstrikeStarted', (data: { videoUrl: string; durationMs: number }) => {
      this.resetPredictionBuffer();
      this.pausedReason = 'airstrike';
      this.isGameplayPaused = true;
      this.clearGameplayInputState();
      this.syncLevelMusicPlayback();
      if (this.onAirstrikeCinematicStart) {
        this.onAirstrikeCinematicStart(data.videoUrl, data.durationMs);
      }
    });

    this.socket.on('airstrikeEnded', () => {
      this.resetPredictionBuffer();
      this.pausedReason = null;
      this.isGameplayPaused = false;
      this.syncLevelMusicPlayback();
      if (this.onAirstrikeCinematicEnd) {
        this.onAirstrikeCinematicEnd();
      }
    });

    this.socket.on('levelIntroStarted', (data: { videoUrl: string; durationMs: number }) => {
      this.resetPredictionBuffer();
      this.pausedReason = 'levelIntro';
      this.isGameplayPaused = true;
      this.clearGameplayInputState();
      this.syncLevelMusicPlayback();
      if (this.onLevelIntroCinematicStart) {
        this.onLevelIntroCinematicStart(data.videoUrl, data.durationMs);
      }
    });

    this.socket.on('levelIntroEnded', () => {
      this.resetPredictionBuffer();
      this.pausedReason = null;
      this.isGameplayPaused = false;
      this.syncLevelMusicPlayback();
      if (this.onLevelIntroCinematicEnd) {
        this.onLevelIntroCinematicEnd();
      }
    });
  }

  private addPlayer(player: PlayerState) {
    if (this.players[player.id]) return;

    const geometry = new THREE.PlaneGeometry(PLAYER_SIZE.width * 1.35, PLAYER_SIZE.height * 1.35);
    const aircraftSpriteTexture = this.isAircraftActive(player) ? this.createAircraftSpriteTexture() : undefined;
    const texture = aircraftSpriteTexture || this.getCharacterTexture(player.characterType);
    const material = new THREE.MeshBasicMaterial({
      map: texture || null,
      color: texture ? '#ffffff' : '#34d399',
      transparent: !!texture,
      alphaTest: texture ? 0.5 : 0,
      side: THREE.DoubleSide,
    });
    
    const mesh = new THREE.Mesh(geometry, material);
    
    mesh.position.x = player.position.x + PLAYER_SIZE.width / 2;
    mesh.position.y = -player.position.y - PLAYER_SIZE.height / 2;
    mesh.position.z = ACTOR_Z;
    
    this.scene.add(mesh);
    const flare = this.createAircraftFlareMesh();
    if (flare) {
      this.scene.add(flare);
    }
    this.players[player.id] = {
      state: { ...player },
      mesh,
      renderPosition: {
        x: player.position.x + PLAYER_SIZE.width / 2,
        y: -player.position.y - PLAYER_SIZE.height / 2,
      },
      aircraftSpriteTexture,
      aircraftFlare: flare,
      flashUntil: 0,
      actionAnimationUntil: 0,
      lastGrounded: player.isGrounded,
      landingImpactUntil: 0,
      snapshots: [],
    };
    this.syncScopedRifleVisual(this.players[player.id], player, player);
  }

  private removePlayer(id: string) {
    if (this.players[id]) {
      if (this.players[id].weapon) {
        this.scene.remove(this.players[id].weapon.mesh);
        this.players[id].weapon.spriteTexture.dispose();
        this.disposeObject3D(this.players[id].weapon.mesh);
      }
      if (this.players[id].freezeOverlayMesh) {
        this.scene.remove(this.players[id].freezeOverlayMesh);
        this.disposeObject3D(this.players[id].freezeOverlayMesh);
      }
      this.players[id].freezeOverlayTexture?.dispose();
      this.players[id].aircraftSpriteTexture?.dispose();
      if (this.players[id].aircraftFlare) {
        this.scene.remove(this.players[id].aircraftFlare);
        this.disposeObject3D(this.players[id].aircraftFlare);
      }
      this.scene.remove(this.players[id].mesh);
      this.disposeObject3D(this.players[id].mesh);
      delete this.players[id];
    }
  }

  private syncPickups(serverPickups: Record<string, PickupState>) {
    const currentPickupIds = new Set(Object.keys(this.pickups));

    for (const pickupId in serverPickups) {
      const pickup = serverPickups[pickupId];
      if (!this.pickups[pickupId]) {
        const mesh = this.createPickupVisual(pickup);
        this.scene.add(mesh);
        this.pickups[pickupId] = {
          mesh,
          state: pickup,
          glistenSoundPlayed: false,
          pendingGlistenAfterUnlock: false,
          wasVisibleLastFrame: false,
        };
      }

      this.pickups[pickupId].state = pickup;
      this.pickups[pickupId].mesh.position.set(pickup.position.x, -pickup.position.y, PICKUP_Z);
      currentPickupIds.delete(pickupId);
    }

    for (const pickupId of currentPickupIds) {
      const removedPickup = this.pickups[pickupId];
      if (removedPickup?.state.type === 'trumpCoin' && this.wasLocalPlayerCloseToPickup(removedPickup.state)) {
        this.playTrumpCoinPickupSound();
      }
      this.scene.remove(this.pickups[pickupId].mesh);
      this.disposeObject3D(this.pickups[pickupId].mesh);
      delete this.pickups[pickupId];
    }
  }

  private createPickupVisual(pickup: PickupState) {
    const group = new THREE.Group();
    let mainMaterial: THREE.MeshStandardMaterial;

    if (pickup.type === 'aircraft') {
      const spriteTexture = this.createAircraftSpriteTexture();
      const jet = new THREE.Mesh(
        new THREE.PlaneGeometry(110, 82),
        new THREE.MeshBasicMaterial({
          map: spriteTexture || null,
          color: spriteTexture ? '#ffffff' : '#f8fafc',
          transparent: true,
          alphaTest: spriteTexture ? 0.45 : 0,
          side: THREE.DoubleSide,
        })
      );
      jet.rotation.z = -0.16;
      jet.position.z = 18;
      group.add(jet);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(32, 4, 12, 24),
        new THREE.MeshStandardMaterial({
          color: '#f8fafc',
          emissive: '#60a5fa',
          emissiveIntensity: 0.82,
          metalness: 0.22,
          roughness: 0.16,
        })
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.z = 2;
      group.add(halo);

      const glow = new THREE.Mesh(
        new THREE.CircleGeometry(38, 28),
        new THREE.MeshBasicMaterial({
          color: '#93c5fd',
          transparent: true,
          opacity: 0.16,
        })
      );
      glow.position.z = -4;
      group.add(glow);
    } else if (pickup.type === 'predatorStrike') {
      const core = new THREE.Mesh(
        new THREE.CircleGeometry(18, 28),
        new THREE.MeshStandardMaterial({
          color: '#f8fafc',
          emissive: '#dc2626',
          emissiveIntensity: 0.95,
          metalness: 0.22,
          roughness: 0.18,
        })
      );
      core.position.z = 14;
      const reticleRing = new THREE.Mesh(
        new THREE.RingGeometry(24, 31, 36),
        new THREE.MeshBasicMaterial({
          color: '#ef4444',
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
        })
      );
      reticleRing.position.z = 10;
      const crossHorizontal = new THREE.Mesh(
        new THREE.PlaneGeometry(62, 4),
        new THREE.MeshBasicMaterial({
          color: '#fecaca',
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        })
      );
      crossHorizontal.position.z = 12;
      const crossVertical = crossHorizontal.clone();
      crossVertical.rotation.z = Math.PI / 2;
      group.add(core, reticleRing, crossHorizontal, crossVertical);
    } else if (pickup.type === 'scopedRifle') {
      const spriteTexture = this.createScopedRifleSpriteTexture();
      const rifle = new THREE.Mesh(
        new THREE.PlaneGeometry(90, 46),
        new THREE.MeshBasicMaterial({
          map: spriteTexture || null,
          color: spriteTexture ? '#ffffff' : '#f8fafc',
          transparent: true,
          alphaTest: spriteTexture ? 0.45 : 0,
          side: THREE.DoubleSide,
        })
      );
      rifle.rotation.z = -0.18;
      rifle.position.z = 16;
      group.add(rifle);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(26, 3.5, 12, 24),
        new THREE.MeshStandardMaterial({
          color: '#f8fafc',
          emissive: '#60a5fa',
          emissiveIntensity: 0.72,
          metalness: 0.25,
          roughness: 0.22,
        })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.z = 4;
      group.add(ring);

      const glow = new THREE.Mesh(
        new THREE.CircleGeometry(30, 24),
        new THREE.MeshBasicMaterial({
          color: '#93c5fd',
          transparent: true,
          opacity: 0.18,
        })
      );
      glow.position.z = -2;
      group.add(glow);
    } else if (pickup.type === 'health') {
      mainMaterial = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: '#16a34a',
        emissiveIntensity: 0.8,
        metalness: 0.2,
        roughness: 0.25,
      });
      const vertical = new THREE.Mesh(new THREE.BoxGeometry(14, 38, 12), mainMaterial);
      const horizontal = new THREE.Mesh(new THREE.BoxGeometry(38, 14, 12), mainMaterial);
      group.add(vertical, horizontal);
    } else if (pickup.type === 'rapidFire') {
      mainMaterial = new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        emissive: '#2563eb',
        emissiveIntensity: 0.7,
        metalness: 0.28,
        roughness: 0.2,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(46, 14, 14), mainMaterial);
      const muzzle = new THREE.Mesh(
        new THREE.CylinderGeometry(4, 4, 22, 16),
        new THREE.MeshStandardMaterial({
          color: '#dc2626',
          emissive: '#1d4ed8',
          emissiveIntensity: 0.65,
          metalness: 0.35,
          roughness: 0.2,
        })
      );
      muzzle.rotation.z = Math.PI / 2;
      muzzle.position.x = 18;
      group.add(body, muzzle);
    } else if (pickup.type === 'trumpCoin') {
      const spinRoot = new THREE.Group();
      spinRoot.position.z = 15;
      group.add(spinRoot);

      const fallbackCoin = new THREE.Mesh(
        new THREE.CylinderGeometry(25.2, 25.2, 7.7, 40),
        new THREE.MeshStandardMaterial({
          color: '#f8fafc',
          emissive: '#93c5fd',
          emissiveIntensity: 0.26,
          metalness: 0.88,
          roughness: 0.2,
          transparent: true,
          opacity: 0.7,
        })
      );
      fallbackCoin.rotation.x = Math.PI / 2;
      spinRoot.add(fallbackCoin);

      const glowSpecs = [
        { color: '#dc2626', radius: 36, opacity: 0.1, z: 10 },
        { color: '#f8fafc', radius: 30, opacity: 0.14, z: 13 },
        { color: '#2563eb', radius: 42, opacity: 0.08, z: 7 },
      ];
      const glowDiscs = glowSpecs.map((spec, index) => {
        const disc = new THREE.Mesh(
          new THREE.CircleGeometry(spec.radius, 40),
          new THREE.MeshBasicMaterial({
            color: spec.color,
            transparent: true,
            opacity: spec.opacity,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        disc.position.z = spec.z;
        disc.userData.baseOpacity = spec.opacity;
        disc.userData.baseScale = 1 + index * 0.08;
        group.add(disc);
        return disc;
      });

      const starLayouts = [
        { x: -24, y: 18, z: 14 },
        { x: -10, y: 24, z: 18 },
        { x: 8, y: 26, z: 12 },
        { x: 24, y: 14, z: 17 },
        { x: 24, y: -10, z: 15 },
        { x: -6, y: -24, z: 13 },
        { x: -22, y: -12, z: 19 },
      ];
      const starMeshes = starLayouts.map((layout, index) => {
        const star = new THREE.Mesh(
          new THREE.OctahedronGeometry(index % 3 === 0 ? 3.2 : 2.4, 0),
          new THREE.MeshBasicMaterial({
            color: index % 3 === 0 ? '#ffffff' : index % 3 === 1 ? '#93c5fd' : '#fca5a5',
            transparent: true,
            opacity: 0.85,
          })
        );
        star.userData.baseX = layout.x;
        star.userData.baseY = layout.y;
        star.userData.baseZ = layout.z;
        star.userData.phase = index * 0.86;
        star.position.set(layout.x, layout.y, layout.z);
        group.add(star);
        return star;
      });

      group.userData.trumpCoinGlowDiscs = glowDiscs;
      group.userData.trumpCoinStarMeshes = starMeshes;
      group.userData.trumpCoinFallback = fallbackCoin;
      group.userData.trumpCoinSpinRoot = spinRoot;
      const immediateTrumpCoinModel = this.instantiateTrumpCoinModel();
      if (immediateTrumpCoinModel) {
        spinRoot.add(immediateTrumpCoinModel);
        fallbackCoin.visible = false;
        group.userData.trumpCoinModel = immediateTrumpCoinModel;
        group.userData.trumpCoinModelAttached = true;
      } else {
        void this.attachTrumpCoinModel(group, fallbackCoin);
      }
    } else {
      mainMaterial = new THREE.MeshStandardMaterial({
        color: '#facc15',
        emissive: '#dc2626',
        emissiveIntensity: 0.55,
        metalness: 0.24,
        roughness: 0.3,
      });
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(18, 0), mainMaterial);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(22, 3.5, 12, 24),
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          emissive: '#2563eb',
          emissiveIntensity: 0.7,
          metalness: 0.2,
          roughness: 0.25,
        })
      );
      ring.rotation.x = Math.PI / 2;
      group.add(crystal, ring);
    }

    const lightColor =
      pickup.type === 'health'
        ? '#34d399'
        : pickup.type === 'predatorStrike'
          ? '#ef4444'
        : pickup.type === 'rapidFire'
          ? '#60a5fa'
          : pickup.type === 'trumpCoin'
            ? '#f8fafc'
          : pickup.type === 'scopedRifle'
            ? '#f97316'
            : '#f97316';
    const light = new THREE.PointLight(lightColor, 1.6, 150, 2);
    light.position.z = 28;
    group.add(light);
    return group;
  }

  private loadTrumpCoinTemplate() {
    if (!this.trumpCoinTemplatePromise) {
      this.trumpCoinTemplatePromise = new Promise((resolve) => {
        this.gltfLoader.load(
          TRUMP_COIN_MODEL_URL,
          (gltf) => {
            const template = gltf.scene;
            template.traverse((child) => {
              if (child instanceof THREE.Mesh) {
                child.castShadow = false;
                child.receiveShadow = false;
                const materials = Array.isArray(child.material) ? child.material : [child.material];
                for (const material of materials) {
                  if (material instanceof THREE.MeshStandardMaterial) {
                    material.color.set('#ffffff');
                    material.side = THREE.DoubleSide;
                    if (material.map) {
                      material.map.colorSpace = THREE.SRGBColorSpace;
                      material.map.needsUpdate = true;
                    }
                    material.emissive.set('#000000');
                    material.emissiveIntensity = 0;
                    material.needsUpdate = true;
                  }
                }
              }
            });
            this.trumpCoinTemplate = template;
            resolve(template);
          },
          undefined,
          () => {
            this.trumpCoinTemplate = null;
            resolve(null);
          },
        );
      });
    }

    return this.trumpCoinTemplatePromise;
  }

  private instantiateTrumpCoinModel() {
    if (!this.trumpCoinTemplate) {
      return null;
    }

    const model = this.trumpCoinTemplate.clone(true);
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const maxDimension = Math.max(size.x, size.y, size.z, 1);
    const scale = TRUMP_COIN_MODEL_TARGET_SIZE / maxDimension;
    model.scale.setScalar(scale);
    return model;
  }

  private async attachTrumpCoinModel(group: THREE.Group, fallbackCoin: THREE.Object3D) {
    if (group.userData.trumpCoinModelAttached) {
      return;
    }

    const template = this.trumpCoinTemplate ?? await this.loadTrumpCoinTemplate();
    if (!template || !group.parent || group.userData.trumpCoinModelAttached) {
      return;
    }

    const model = this.instantiateTrumpCoinModel();
    if (!model) {
      return;
    }
    const spinRoot = group.userData.trumpCoinSpinRoot as THREE.Group | undefined;
    (spinRoot ?? group).add(model);
    fallbackCoin.visible = false;
    group.userData.trumpCoinModel = model;
    group.userData.trumpCoinModelAttached = true;
  }

  private syncHazards(serverHazards: Record<string, MovingHazardState>) {
    const currentHazardIds = new Set(Object.keys(this.hazards));

    for (const hazardId in serverHazards) {
      const hazard = serverHazards[hazardId];
        if (!this.hazards[hazardId]) {
          const group = new THREE.Group();

        let spriteTexture: THREE.Texture | undefined;
        let spriteMesh: THREE.Mesh | undefined;

        if (hazard.kind === 'blade') {
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(Math.max(hazard.width, hazard.height) * 0.24, 5, 12, 24),
            new THREE.MeshStandardMaterial({
              color: '#f8fafc',
              emissive: '#dc2626',
              emissiveIntensity: 0.65,
              metalness: 0.55,
              roughness: 0.18,
            })
          );
          const spokeColors = ['#dc2626', '#f8fafc', '#2563eb', '#f8fafc'];
          group.add(ring);
          for (let index = 0; index < 4; index++) {
            const spoke = new THREE.Mesh(
              new THREE.BoxGeometry(hazard.width * 0.66, 10, 10),
              new THREE.MeshStandardMaterial({
                color: spokeColors[index],
                emissive: spokeColors[index],
                emissiveIntensity: 0.35,
                metalness: 0.2,
                roughness: 0.25,
              })
            );
            spoke.rotation.z = (Math.PI / 2) * index;
            group.add(spoke);
          }
        } else if (hazard.kind === 'barrier') {
          const bar = new THREE.Mesh(
            new THREE.BoxGeometry(hazard.width, hazard.height, 18),
            new THREE.MeshStandardMaterial({
              color: '#f8fafc',
              emissive: '#1d4ed8',
              emissiveIntensity: 0.55,
              metalness: 0.35,
              roughness: 0.18,
            })
          );
          const capLeft = new THREE.Mesh(
            new THREE.BoxGeometry(14, hazard.height + 8, 22),
            new THREE.MeshStandardMaterial({
              color: '#dc2626',
              emissive: '#dc2626',
              emissiveIntensity: 0.65,
              metalness: 0.2,
              roughness: 0.25,
            })
          );
          const capRight = capLeft.clone();
          capLeft.position.x = -hazard.width / 2 + 8;
          capRight.position.x = hazard.width / 2 - 8;
          const stripe = new THREE.Mesh(
            new THREE.BoxGeometry(hazard.width - 20, 10, 20),
            new THREE.MeshStandardMaterial({
              color: '#0f172a',
              emissive: '#0f172a',
              emissiveIntensity: 0.18,
              metalness: 0.08,
              roughness: 0.42,
            })
          );
          stripe.position.z = 10;
          group.add(bar, capLeft, capRight, stripe);
          } else if (hazard.kind === 'iceTrap') {
            spriteTexture = this.createSpriteSheetTexture(
              'greenlandIceTrapSheet',
              ANIMATED_PROP_SHEET_COLUMNS,
              ANIMATED_PROP_SHEET_ROWS,
            );
            if (spriteTexture) {
              spriteMesh = new THREE.Mesh(
                new THREE.PlaneGeometry(Math.max(76, hazard.width * 1.1), Math.max(76, hazard.height * 1.5)),
                new THREE.MeshBasicMaterial({
                  map: spriteTexture,
                  color: '#ffffff',
                  transparent: true,
                  alphaTest: 0.08,
                  side: THREE.DoubleSide,
                })
              );
              spriteMesh.position.z = 16;
              spriteMesh.position.y = hazard.height * 0.08;
              this.setSpriteFrameFromTopIndex(
                spriteTexture,
                ANIMATED_PROP_SHEET_COLUMNS,
                ANIMATED_PROP_SHEET_ROWS,
                0,
              );
              group.add(spriteMesh);
            } else {
              const core = new THREE.Mesh(
                new THREE.BoxGeometry(Math.max(18, hazard.width * 0.42), hazard.height, 18),
                new THREE.MeshStandardMaterial({
                  color: '#dbeafe',
                  emissive: '#7dd3fc',
                  emissiveIntensity: 0.55,
                  metalness: 0.18,
                  roughness: 0.2,
                  transparent: true,
                  opacity: 0.9,
                })
              );
              core.position.z = 12;
              const tell = new THREE.Mesh(
                new THREE.RingGeometry(12, 22, 24),
                new THREE.MeshBasicMaterial({
                  color: '#bfdbfe',
                  transparent: true,
                  opacity: 0.48,
                  side: THREE.DoubleSide,
                })
              );
              tell.position.y = hazard.height * 0.5;
              tell.position.z = 6;
              group.add(core, tell);
              group.userData.fallbackMeshes = [core, tell];
            }
          } else {
            const spikeCount = Math.max(3, Math.round(hazard.width / 20));
            const spacing = hazard.width / spikeCount;
            const spikeMaterial = new THREE.MeshStandardMaterial({
              color: isNorthernTheme(this.currentTheme) ? '#e0f2fe' : '#f8fafc',
              emissive: this.currentTheme === 'canada' ? '#ef4444' : isNorthernTheme(this.currentTheme) ? '#38bdf8' : '#dc2626',
              emissiveIntensity: isNorthernTheme(this.currentTheme) ? 0.42 : 0.55,
              metalness: 0.25,
              roughness: 0.2,
              side: THREE.DoubleSide,
            });
            const base = new THREE.Mesh(
              new THREE.BoxGeometry(hazard.width, 12, 14),
              new THREE.MeshStandardMaterial({
                color: this.currentTheme === 'canada' ? '#7f1d1d' : isNorthernTheme(this.currentTheme) ? '#0f172a' : '#1d4ed8',
                emissive: this.currentTheme === 'canada' ? '#fca5a5' : isNorthernTheme(this.currentTheme) ? '#7dd3fc' : '#1d4ed8',
                emissiveIntensity: 0.32,
                metalness: 0.18,
                roughness: 0.28,
              })
            );
            base.position.y = 6;
            base.position.z = 2;
            group.add(base);

            for (let index = 0; index < spikeCount; index++) {
              const spikeShape = new THREE.Shape();
              const spikeWidth = Math.max(10, spacing * 0.78);
              const spikeHeight = hazard.height * (0.84 + (index % 3) * 0.08);
              spikeShape.moveTo(-spikeWidth / 2, 0);
              spikeShape.lineTo(0, spikeHeight);
              spikeShape.lineTo(spikeWidth / 2, 0);
              spikeShape.closePath();
              const spike = new THREE.Mesh(
                new THREE.ShapeGeometry(spikeShape),
                spikeMaterial
              );
              spike.position.x = -hazard.width / 2 + spacing * (index + 0.5);
              spike.position.y = 12;
              spike.position.z = 12;
              const spikeShadow = new THREE.Mesh(
                new THREE.PlaneGeometry(spikeWidth - 4, 5),
                new THREE.MeshBasicMaterial({
                  color: '#020617',
                  transparent: true,
                  opacity: 0.38,
                })
              );
              spikeShadow.position.set(spike.position.x, 9, 10);
              group.add(spikeShadow);
              group.add(spike);
            }
          }

          const lightColor = hazard.kind === 'iceTrap'
            ? '#7dd3fc'
            : hazard.kind === 'spike' && isNorthernTheme(this.currentTheme)
              ? this.currentTheme === 'canada' ? '#fecaca' : '#93c5fd'
              : '#ff4d4d';
          const warningLight = new THREE.PointLight(lightColor, hazard.kind === 'spike' ? 1.7 : 2.3, Math.max(hazard.width, hazard.height) * 3, 2);
          warningLight.position.z = hazard.kind === 'spike' ? 28 : Math.max(hazard.width, hazard.height) * 0.45;
          if (hazard.kind === 'spike' || hazard.kind === 'iceTrap') {
            warningLight.position.y = hazard.height * 0.55;
          }
          group.add(warningLight);
            this.scene.add(group);
            this.hazards[hazardId] = this.hazards[hazardId] ?? {
              group,
              state: hazard,
              spriteTexture,
              spriteMesh,
              fallbackMeshes: group.userData.fallbackMeshes as THREE.Object3D[] | undefined,
            };
          }

        this.hazards[hazardId].state = hazard;
        this.hazards[hazardId].group.position.set(
          hazard.position.x,
          -hazard.position.y,
          hazard.kind === 'spike' || hazard.kind === 'iceTrap' ? HAZARD_Z : Math.max(HAZARD_Z, hazard.height * 0.5)
        );
      this.hazards[hazardId].group.rotation.z = hazard.rotation;
      currentHazardIds.delete(hazardId);
    }

    for (const hazardId of currentHazardIds) {
      this.hazards[hazardId].spriteTexture?.dispose();
      this.scene.remove(this.hazards[hazardId].group);
      this.disposeObject3D(this.hazards[hazardId].group);
      delete this.hazards[hazardId];
    }
  }

  private syncAirstrikeBeacon(serverBeacon: AirstrikeBeaconState | null) {
    if (!serverBeacon) {
      if (this.airstrikeBeacon) {
        this.scene.remove(this.airstrikeBeacon.mesh);
        this.scene.remove(this.airstrikeBeacon.light);
        this.disposeObject3D(this.airstrikeBeacon.mesh);
        this.airstrikeBeacon = null;
      }
      return;
    }

    if (!this.airstrikeBeacon) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(16, 20, 20),
        new THREE.MeshStandardMaterial({
          color: '#ef4444',
          emissive: '#dc2626',
          emissiveIntensity: 1.3,
          metalness: 0.05,
          roughness: 0.25,
        })
      );
      const light = new THREE.PointLight('#ff2d2d', 8, serverBeacon.radius * 1.6, 2);
      this.scene.add(mesh);
      this.scene.add(light);
      this.airstrikeBeacon = { mesh, light, state: serverBeacon };
    }

    this.airstrikeBeacon.state = serverBeacon;
      this.airstrikeBeacon.mesh.position.set(serverBeacon.position.x, -serverBeacon.position.y, AIRSTRIKE_Z);
      this.airstrikeBeacon.light.position.set(serverBeacon.position.x, -serverBeacon.position.y, AIRSTRIKE_Z + 58);
  }

  private syncPredatorSession(session: PredatorStrikeSessionState | null) {
    const becameActive = !this.predatorSession && session;
    this.predatorSession = session
      ? {
          ...session,
          cameraCenter: { ...session.cameraCenter },
          cursorWorld: { ...session.cursorWorld },
          targets: session.targets.map((target) => ({ ...target })),
        }
      : null;

    if (this.predatorSession) {
      this.ensurePredatorOverlay();
      this.predatorCursorWorld = { ...this.predatorSession.cursorWorld };
      this.predatorCameraCenter = { ...this.predatorSession.cameraCenter };
      if (becameActive) {
        this.clearGameplayInputState();
      }
    } else {
      this.clearPredatorPanInput();
      this.predatorCursorWorld = null;
      this.predatorCameraCenter = null;
    }

    this.updatePredatorStatus();
  }

  private syncPredatorExplosions(serverExplosions: Record<string, PredatorExplosionState>) {
    const currentIds = new Set(Object.keys(this.predatorExplosions));

    for (const explosionId in serverExplosions) {
      const explosion = serverExplosions[explosionId];
      if (!this.predatorExplosions[explosionId]) {
        const visual = this.createPredatorExplosionVisual(explosion);
        this.scene.add(visual.mesh);
        this.predatorExplosions[explosionId] = visual;
      }

      this.predatorExplosions[explosionId].state = explosion;
      this.predatorExplosions[explosionId].mesh.position.set(
        explosion.position.x,
        -explosion.position.y,
        AIRSTRIKE_Z + 18
      );
      currentIds.delete(explosionId);
    }

    for (const explosionId of currentIds) {
      this.scene.remove(this.predatorExplosions[explosionId].mesh);
      this.predatorExplosions[explosionId].spriteTexture?.dispose();
      this.disposeObject3D(this.predatorExplosions[explosionId].mesh);
      delete this.predatorExplosions[explosionId];
    }
  }

  private handleConnectionFailure(message: string) {
    if (!this.isRunning || this.hasReportedConnectionFailure) {
      return;
    }

    this.hasReportedConnectionFailure = true;
    this.pausedReason = null;
    this.isGameplayPaused = false;
    this.currentLevelTransition = null;
    this.syncPredatorSession(null);
    this.syncPredatorExplosions({});
    this.syncAirstrikeBeacon(null);
    this.clearGameplayInputState();
    this.resetPredictionBuffer();
    this.stopGameplayAudio();
    this.onLevelTransitionUpdate?.(null);
    this.onRoomError?.(message);
  }

  private updatePredatorStatus() {
    if (!this.onPredatorStrikeStatusUpdate) {
      return;
    }

    if (!this.predatorSession) {
      this.onPredatorStrikeStatusUpdate(null);
      return;
    }

    const phase = this.predatorSession.phase;
    const totalImpactWindowMs =
      this.predatorSession.maxTargets * PREDATOR_IMPACT_DELAY_MS +
      PREDATOR_RELEASE_STUN_MS;
    const remainingSeconds =
      phase === 'targeting'
        ? null
        : Math.max(0, (totalImpactWindowMs - (Date.now() - this.predatorSession.startedAt)) / 1000);

    this.onPredatorStrikeStatusUpdate({
      phase,
      targets: this.predatorSession.targets.length,
      maxTargets: this.predatorSession.maxTargets,
      remainingSeconds,
      message:
        phase === 'locked'
          ? 'Target Locked'
          : phase === 'impacting'
            ? 'Impacting'
            : 'Targeting',
    });
  }

  private clearGameplayInputState() {
    this.input.up = false;
    this.input.down = false;
    this.input.left = false;
    this.input.right = false;
    this.input.jump = false;
    this.input.dash = false;
    this.input.shoot = false;
    this.input.useAirstrike = false;
    this.input.ability1 = false;
    this.input.ability2 = false;
    this.input.ability3 = false;
    this.input.ability4 = false;
    this.input.ability5 = false;
    this.input.ability6 = false;
  }

  private setControlPromptMode(mode: ControlPromptMode) {
    if (this.controlPromptMode === mode) {
      return;
    }

    this.controlPromptMode = mode;
    this.onInputModeChanged?.(mode);
  }

  private markKeyboardMouseInput() {
    this.setControlPromptMode('keyboardMouse');
    this.unlockGameplayAudio();
  }

  private applyGamepadDeadzone(value: number, deadzone: number) {
    if (Math.abs(value) <= deadzone) {
      return 0;
    }

    const normalizedMagnitude = (Math.abs(value) - deadzone) / (1 - deadzone);
    return Math.sign(value) * normalizedMagnitude;
  }

  private pollGamepadInput() {
    const emptyButtons: GamepadButtonsSnapshot = {
      jump: false,
      dash: false,
      shoot: false,
      useAirstrike: false,
      activatePredator: false,
      ability1: false,
      ability2: false,
      ability3: false,
      ability4: false,
      ability5: false,
      ability6: false,
    };

    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return { buttons: emptyButtons, input: null as Partial<PlayerInput> | null };
    }

    const gamepad = Array.from(navigator.getGamepads()).find((candidate): candidate is Gamepad => Boolean(candidate?.connected));
    if (!gamepad) {
      return { buttons: emptyButtons, input: null as Partial<PlayerInput> | null };
    }

    const buttonPressed = (index: number) => (gamepad.buttons[index]?.value ?? 0) > 0.35;
    const leftX = this.applyGamepadDeadzone(gamepad.axes[0] ?? 0, GAMEPAD_DEADZONE);
    const leftY = this.applyGamepadDeadzone(gamepad.axes[1] ?? 0, GAMEPAD_DEADZONE);
    const rightX = this.applyGamepadDeadzone(gamepad.axes[2] ?? 0, GAMEPAD_AIM_DEADZONE);
    const rightY = this.applyGamepadDeadzone(gamepad.axes[3] ?? 0, GAMEPAD_AIM_DEADZONE);
    const rightMagnitude = Math.hypot(rightX, rightY);
    const player = this.myId ? this.players[this.myId]?.state : null;
    const buttons: GamepadButtonsSnapshot = {
      jump: buttonPressed(0),
      dash: buttonPressed(1),
      shoot: buttonPressed(7),
      useAirstrike: buttonPressed(6),
      activatePredator: buttonPressed(3),
      ability1: buttonPressed(12),
      ability2: buttonPressed(15),
      ability3: buttonPressed(13),
      ability4: buttonPressed(14),
      ability5: buttonPressed(4),
      ability6: buttonPressed(5),
    };
    const hasMeaningfulGamepadInput =
      Math.abs(leftX) > 0 ||
      Math.abs(leftY) > 0 ||
      rightMagnitude > 0 ||
      Object.values(buttons).some(Boolean);

    if (hasMeaningfulGamepadInput) {
      this.setControlPromptMode('controller');
      this.unlockGameplayAudio();
    }

    const input: Partial<PlayerInput> = {
      left: leftX < -0.34,
      right: leftX > 0.34,
      up: leftY < -0.34,
      down: leftY > 0.34,
      jump: buttons.jump,
      dash: buttons.dash,
      shoot: buttons.shoot,
      useAirstrike: buttons.useAirstrike,
      ability1: buttons.ability1,
      ability2: buttons.ability2,
      ability3: buttons.ability3,
      ability4: buttons.ability4,
      ability5: buttons.ability5,
      ability6: buttons.ability6,
    };

    if (player && rightMagnitude > 0.05) {
      const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
      const playerCenterY = player.position.y + PLAYER_SIZE.height / 2;
      input.aimX = playerCenterX + rightX * GAMEPAD_AIM_DISTANCE;
      input.aimY = playerCenterY + rightY * GAMEPAD_AIM_DISTANCE;
    }

    return { buttons, input };
  }

  private buildInputSignature(input: PlayerInput) {
    return JSON.stringify({
      up: input.up,
      down: input.down,
      left: input.left,
      right: input.right,
      jump: input.jump,
      dash: input.dash,
      shoot: input.shoot,
      useAirstrike: input.useAirstrike,
      ability1: input.ability1,
      ability2: input.ability2,
      ability3: input.ability3,
      ability4: input.ability4,
      ability5: input.ability5,
      ability6: input.ability6,
      aimX: Number.isFinite(input.aimX) ? Math.round(input.aimX) : null,
      aimY: Number.isFinite(input.aimY) ? Math.round(input.aimY) : null,
    });
  }

  private shouldSendInputToServer(nextInput: PlayerInput, now: number) {
    if (!this.lastNetworkInput) {
      return true;
    }

    const buttonsChanged =
      nextInput.up !== this.lastNetworkInput.up ||
      nextInput.down !== this.lastNetworkInput.down ||
      nextInput.left !== this.lastNetworkInput.left ||
      nextInput.right !== this.lastNetworkInput.right ||
      nextInput.jump !== this.lastNetworkInput.jump ||
      nextInput.dash !== this.lastNetworkInput.dash ||
      nextInput.shoot !== this.lastNetworkInput.shoot ||
      nextInput.useAirstrike !== this.lastNetworkInput.useAirstrike ||
      nextInput.ability1 !== this.lastNetworkInput.ability1 ||
      nextInput.ability2 !== this.lastNetworkInput.ability2 ||
      nextInput.ability3 !== this.lastNetworkInput.ability3 ||
      nextInput.ability4 !== this.lastNetworkInput.ability4 ||
      nextInput.ability5 !== this.lastNetworkInput.ability5 ||
      nextInput.ability6 !== this.lastNetworkInput.ability6;
    const aimChanged = Math.hypot(
      (Number.isFinite(nextInput.aimX) ? nextInput.aimX : 0) - (Number.isFinite(this.lastNetworkInput.aimX) ? this.lastNetworkInput.aimX : 0),
      (Number.isFinite(nextInput.aimY) ? nextInput.aimY : 0) - (Number.isFinite(this.lastNetworkInput.aimY) ? this.lastNetworkInput.aimY : 0),
    ) > INPUT_AIM_EPSILON;

    return buttonsChanged || aimChanged || now - this.lastSentInputAt >= this.getInputKeepaliveIntervalMs();
  }

  private resetPredictionBuffer() {
    this.pendingInputs = [];
    this.localCorrection = null;
    this.currentInputAckSeq = 0;
    this.lastSentInputSignature = '';
    this.lastSentInputAt = 0;
    this.lastNetworkInput = null;
  }

  private getAbilitySlotIndexForKey(code: string) {
    const equippedAbilities = this.progressionState?.abilityLoadout.equippedAbilities ?? [];
    const slot = equippedAbilities.find(
      (entry) => entry.isEnabled && entry.keybind === code && entry.slotIndex >= 0 && entry.slotIndex < 6,
    );
    return slot ? slot.slotIndex : null;
  }

  private setAbilityInput(slotIndex: number, pressed: boolean) {
    switch (slotIndex) {
      case 0:
        this.input.ability1 = pressed;
        break;
      case 1:
        this.input.ability2 = pressed;
        break;
      case 2:
        this.input.ability3 = pressed;
        break;
      case 3:
        this.input.ability4 = pressed;
        break;
      case 4:
        this.input.ability5 = pressed;
        break;
      case 5:
        this.input.ability6 = pressed;
        break;
      default:
        break;
    }
  }

  private clearPredatorPanInput() {
    this.predatorPanInput = { up: false, down: false, left: false, right: false };
  }

  private updatePickupVisuals(now: number, cameraBounds: CameraBounds) {
    for (const pickupId in this.pickups) {
      const pickup = this.pickups[pickupId];
      const pickupVisible = this.isWorldPointInBounds(pickup.mesh.position.x, pickup.mesh.position.y, cameraBounds);
      const becameVisible = pickupVisible && !pickup.wasVisibleLastFrame;
      pickup.wasVisibleLastFrame = pickupVisible;
      pickup.mesh.visible = pickupVisible;
      if (!pickupVisible) {
        continue;
      }
      if (pickup.state.type === 'trumpCoin') {
        if (becameVisible && !pickup.glistenSoundPlayed) {
          if (this.hasUnlockedGameplayAudio) {
            this.playTrumpCoinGlistenSound();
            pickup.glistenSoundPlayed = true;
            pickup.pendingGlistenAfterUnlock = false;
          } else {
            pickup.pendingGlistenAfterUnlock = true;
          }
        } else if (
          pickup.pendingGlistenAfterUnlock &&
          !pickup.glistenSoundPlayed &&
          this.hasUnlockedGameplayAudio
        ) {
          this.playTrumpCoinGlistenSound();
          pickup.glistenSoundPlayed = true;
          pickup.pendingGlistenAfterUnlock = false;
        }
        pickup.mesh.rotation.set(0, 0, 0);
        pickup.mesh.position.z = PICKUP_Z;
        const spinRoot = pickup.mesh.userData.trumpCoinSpinRoot as THREE.Group | undefined;
        if (spinRoot) {
          spinRoot.rotation.set(0, now * 0.002, 0);
        }
        const glowDiscs = (pickup.mesh.userData.trumpCoinGlowDiscs as THREE.Mesh[] | undefined) ?? [];
        glowDiscs.forEach((disc, index) => {
          const material = disc.material;
          const baseScale = Number(disc.userData.baseScale ?? 1);
          const pulse = 1 + Math.sin(now * 0.0032 + index * 0.8) * 0.08;
          disc.scale.setScalar(baseScale * pulse);
          if (material instanceof THREE.MeshBasicMaterial) {
            const baseOpacity = Number(disc.userData.baseOpacity ?? 0.1);
            material.opacity = baseOpacity + Math.abs(Math.sin(now * 0.0045 + index)) * 0.05;
          }
        });
        const starMeshes = (pickup.mesh.userData.trumpCoinStarMeshes as THREE.Mesh[] | undefined) ?? [];
        starMeshes.forEach((star) => {
          const baseX = Number(star.userData.baseX ?? 0);
          const baseY = Number(star.userData.baseY ?? 0);
          const baseZ = Number(star.userData.baseZ ?? 14);
          const phase = Number(star.userData.phase ?? 0);
          star.position.set(baseX, baseY, baseZ);
          star.rotation.x += 0.04;
          star.rotation.y += 0.06;
          star.scale.setScalar(0.85 + Math.abs(Math.sin(now * 0.004 + phase)) * 0.35);
          const material = star.material;
          if (material instanceof THREE.MeshBasicMaterial) {
            material.opacity = 0.45 + Math.abs(Math.sin(now * 0.006 + phase)) * 0.5;
          }
        });
        pickup.mesh.scale.setScalar(1);
      } else {
        pickup.mesh.rotation.y += 0.04;
        pickup.mesh.rotation.z += pickup.state.type === 'rapidFire' ? 0.02 : 0.01;
        pickup.mesh.position.z = PICKUP_Z + Math.sin(now * 0.006 + pickup.mesh.position.x * 0.01) * 6;
        const pulse = pickup.state.type === 'health'
          ? 1 + Math.sin(now * 0.01) * 0.08
          : 1 + Math.sin(now * 0.014) * 0.05;
        pickup.mesh.scale.setScalar(pulse);
      }
    }
  }

  private updateHazardVisuals(now: number, cameraBounds: CameraBounds) {
    for (const hazardId in this.hazards) {
      const hazard = this.hazards[hazardId];
      const hazardVisible = this.isWorldPointInBounds(hazard.group.position.x, hazard.group.position.y, cameraBounds);
      hazard.group.visible = hazardVisible;
      if (!hazardVisible) {
        continue;
      }
      hazard.group.rotation.z = hazard.state.rotation;

      if (hazard.state.kind === 'iceTrap' && !hazard.spriteTexture) {
        const spriteTexture = this.createSpriteSheetTexture(
          'greenlandIceTrapSheet',
          ANIMATED_PROP_SHEET_COLUMNS,
          ANIMATED_PROP_SHEET_ROWS,
        );
        if (spriteTexture) {
          const spriteMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(Math.max(76, hazard.state.width * 1.1), Math.max(76, hazard.state.height * 1.5)),
            new THREE.MeshBasicMaterial({
              map: spriteTexture,
              color: '#ffffff',
              transparent: true,
              alphaTest: 0.08,
              side: THREE.DoubleSide,
            })
          );
          spriteMesh.position.z = 16;
          spriteMesh.position.y = hazard.state.height * 0.08;
          this.setSpriteFrameFromTopIndex(
            spriteTexture,
            ANIMATED_PROP_SHEET_COLUMNS,
            ANIMATED_PROP_SHEET_ROWS,
            0,
          );
          for (const fallbackMesh of hazard.fallbackMeshes ?? []) {
            fallbackMesh.visible = false;
          }
          hazard.group.add(spriteMesh);
          hazard.spriteTexture = spriteTexture;
          hazard.spriteMesh = spriteMesh;
        }
      }

      if (hazard.state.kind === 'iceTrap' && hazard.spriteTexture) {
        const isAttachedToFrozenPlayer = (hazard.state.freezeCooldown ?? 0) > 0;
        hazard.group.visible = !isAttachedToFrozenPlayer;
        if (isAttachedToFrozenPlayer) {
          continue;
        }
        const cycle = ((hazard.state.cycle ?? now * 0.0015) / (Math.PI * 2)) % 1;
        const normalizedCycle = cycle < 0 ? cycle + 1 : cycle;
        let frameIndex = 0;
        let lift = 0;

        if (normalizedCycle < 0.36) {
          frameIndex = Math.floor((normalizedCycle / 0.36) * 4);
        } else if (normalizedCycle < 0.56) {
          frameIndex = 4 + Math.floor(((normalizedCycle - 0.36) / 0.2) * 4);
        } else if (normalizedCycle < 0.76) {
          const burstProgress = (normalizedCycle - 0.56) / 0.2;
          frameIndex = 8 + Math.floor(burstProgress * 4);
          lift = burstProgress * 8;
        } else {
          const resetProgress = (normalizedCycle - 0.76) / 0.24;
          frameIndex = 12 + Math.floor(resetProgress * 4);
          lift = (1 - resetProgress) * 5;
        }

        this.setSpriteFrameFromTopIndex(
          hazard.spriteTexture,
          ANIMATED_PROP_SHEET_COLUMNS,
          ANIMATED_PROP_SHEET_ROWS,
          Math.min(15, frameIndex),
        );
        if (hazard.spriteMesh) {
          hazard.spriteMesh.position.y = hazard.state.height * 0.08 + lift;
        }
        hazard.group.scale.setScalar(0.98 + Math.abs(Math.sin(now * 0.012 + hazard.group.position.x * 0.0011)) * 0.08);
        continue;
      }

      hazard.group.visible = true;

      const pulseBase = hazard.state.kind === 'spike' ? 0.98 : 0.92;
      const pulseRange = hazard.state.kind === 'spike' ? 0.08 : 0.18;
      const pulse = pulseBase + Math.abs(Math.sin(now * 0.01 + hazard.group.position.x * 0.0015)) * pulseRange;
      hazard.group.scale.setScalar(pulse);
    }
  }

  private updateAirstrikeBeaconVisual(now: number) {
    if (!this.airstrikeBeacon) {
      return;
    }

    const beacon = this.airstrikeBeacon;
    const pulse = beacon.state.landed ? 1.2 + Math.abs(Math.sin(now * 0.016)) * 5.5 : 1.5;
    beacon.mesh.rotation.y += 0.06;
      beacon.mesh.position.z = beacon.state.landed ? AIRSTRIKE_Z - 4 : AIRSTRIKE_Z;
    beacon.light.intensity = pulse;
    beacon.light.distance = beacon.state.radius * (beacon.state.landed ? 1.5 : 0.8);
  }

  private spawnDashBurst(position: THREE.Vector3, facingRight: boolean) {
    if (this.isReducedPerformanceMode()) {
      return;
    }

    const group = new THREE.Group();
    const colors = ['#dc2626', '#ffffff', '#2563eb'];

    for (let index = 0; index < colors.length; index++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(18 + index * 7, 3.5, 12, 28),
        new THREE.MeshBasicMaterial({
          color: colors[index],
          transparent: true,
          opacity: 0.7 - index * 0.15,
        })
      );
      ring.rotation.x = Math.PI / 2;
      ring.rotation.z = index * 0.35;
      ring.position.x = -index * 8 * (facingRight ? 1 : -1);
      group.add(ring);
    }

    const streak = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 20),
      new THREE.MeshBasicMaterial({
        color: '#f8fafc',
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
      })
    );
    streak.position.x = facingRight ? -24 : 24;
    streak.rotation.z = facingRight ? 0.08 : -0.08;
    group.add(streak);

    group.position.copy(position);
    group.position.z += 12;
    this.scene.add(group);
    this.dashBursts.push({
      group,
      createdAt: performance.now(),
      durationMs: DASH_BURST_DURATION_MS,
      direction: facingRight ? -1 : 1,
    });
  }

  private updateDashBursts(now: number) {
    this.dashBursts = this.dashBursts.filter((burst) => {
      const elapsed = now - burst.createdAt;
      const progress = elapsed / burst.durationMs;

      if (progress >= 1) {
        this.scene.remove(burst.group);
        return false;
      }

      burst.group.position.x += burst.direction * 7;
      burst.group.position.z += 0.8;
      burst.group.scale.setScalar(1 + progress * 0.9);
      burst.group.children.forEach((child) => {
        const material = (child as THREE.Mesh).material;
        if (!material) {
          return;
        }

        if (Array.isArray(material)) {
          material.forEach((entry) => {
            entry.transparent = true;
            entry.opacity = Math.max(0, 0.75 - progress * 0.75);
          });
          return;
        }

        material.transparent = true;
        material.opacity = Math.max(0, 0.75 - progress * 0.75);
      });

      return true;
    });
  }

  private clearDashBursts() {
    for (const burst of this.dashBursts) {
      this.scene.remove(burst.group);
      this.disposeObject3D(burst.group);
    }
    this.dashBursts = [];
  }

  private disposeMaterial(material: THREE.Material | THREE.Material[] | undefined) {
    if (!material) {
      return;
    }

    if (Array.isArray(material)) {
      for (const entry of material) {
        entry.dispose();
      }
      return;
    }

    material.dispose();
  }

  private disposeObject3D(object: THREE.Object3D | null | undefined) {
    if (!object) {
      return;
    }

    object.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) {
        mesh.geometry.dispose();
      }
      if ('material' in mesh) {
        this.disposeMaterial(mesh.material as THREE.Material | THREE.Material[] | undefined);
      }
    });
  }

  private buildMap() {
    for (const mesh of this.mapMeshes) {
      this.scene.remove(mesh);
      this.disposeObject3D(mesh);
    }
    for (const mesh of this.decorationMeshes) {
      this.scene.remove(mesh);
      this.disposeObject3D(mesh);
    }
    this.clearArtPlacements();
    this.mapMeshes = [];
    this.decorationMeshes = [];

    const goalMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: '#dc2626',
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.9,
      metalness: 0.08,
      roughness: 0.2,
    });
    const trimColors = this.currentTheme === 'canada'
      ? { top: '#fff7f7', mid: '#ef4444', low: '#991b1b' }
      : this.currentTheme === 'greenland'
        ? { top: '#eff6ff', mid: '#7dd3fc', low: '#38bdf8' }
        : { top: '#f2f5f9', mid: '#dc2626', low: '#2563eb' };
    const topTrimMat = new THREE.MeshBasicMaterial({ color: trimColors.top });
    const midTrimMat = new THREE.MeshBasicMaterial({ color: trimColors.mid });
    const lowTrimMat = new THREE.MeshBasicMaterial({ color: trimColors.low });

    const mapData = getMapData(this.mapIndex, this.customLayout, this.levelAuthoring);
    this.currentMapWorldWidth = (mapData[0]?.length ?? 0) * TILE_SIZE;
    this.currentMapWorldHeight = mapData.length * TILE_SIZE;
    this.cameraGroundCeilingY = this.calculateCameraGroundCeilingY(mapData);
    this.buildBackgroundLayers();

    for (let y = 0; y < mapData.length; y++) {
      for (let x = 0; x < mapData[y].length; x++) {
        const tile = mapData[y][x];
        if ((tile === 1 || tile === 3) && !this.isBoundaryVisualTile(mapData, x, y, tile)) {
          const tileVisuals = tile === 3
            ? this.createGoalTileVisual(x, y, goalMat)
            : this.createTerrainTileVisual(mapData, x, y);
          this.scene.add(...tileVisuals);
          this.mapMeshes.push(...tileVisuals);

          const tileAbove = y === 0 ? 0 : mapData[y - 1][x];
          if (tileAbove === 0) {
            const tileCenterX = x * TILE_SIZE + TILE_SIZE / 2;
            const trimY = -y * TILE_SIZE;
            const strip1 = new THREE.Mesh(new THREE.PlaneGeometry(TILE_SIZE + 2, 5), topTrimMat);
            strip1.position.set(tileCenterX, trimY - 3, TERRAIN_TRIM_Z + 2);
            const strip2 = new THREE.Mesh(new THREE.PlaneGeometry(TILE_SIZE + 2, 4), midTrimMat);
            strip2.position.set(tileCenterX, trimY - 7, TERRAIN_TRIM_Z + 1);
            const strip3 = new THREE.Mesh(new THREE.PlaneGeometry(TILE_SIZE + 2, 4), lowTrimMat);
            strip3.position.set(tileCenterX, trimY - 11, TERRAIN_TRIM_Z);
            this.scene.add(strip1, strip2, strip3);
            this.mapMeshes.push(strip1, strip2, strip3);
          }
        }
      }
    }

    for (const decoration of getLevelDecorations(this.mapIndex, this.customLayout, this.levelAuthoring)) {
      const visual = this.createDecorationVisual(decoration);
      if (!visual) {
        continue;
      }

      this.scene.add(visual);
      this.decorationMeshes.push(visual);
    }

    for (const zone of this.levelAuthoring?.surfaceZones ?? []) {
      const iceOverlay = new THREE.Mesh(
        new THREE.PlaneGeometry(zone.width * TILE_SIZE, Math.max(10, zone.height * TILE_SIZE)),
        new THREE.MeshBasicMaterial({
          color: '#dbeafe',
          transparent: true,
          opacity: 0.18,
        })
      );
      iceOverlay.position.set(
        zone.x * TILE_SIZE + (zone.width * TILE_SIZE) / 2,
        -(zone.y * TILE_SIZE + (zone.height * TILE_SIZE) / 2),
        TERRAIN_TRIM_Z + 3,
      );
      this.scene.add(iceOverlay);
      this.mapMeshes.push(iceOverlay);

      const shine = new THREE.Mesh(
        new THREE.PlaneGeometry(zone.width * TILE_SIZE, 6),
        new THREE.MeshBasicMaterial({
          color: '#f8fafc',
          transparent: true,
          opacity: 0.42,
        })
      );
      shine.position.set(
        zone.x * TILE_SIZE + (zone.width * TILE_SIZE) / 2,
        -(zone.y * TILE_SIZE) + 3,
        TERRAIN_TRIM_Z + 4,
      );
      this.scene.add(shine);
      this.mapMeshes.push(shine);
    }

    const artPlacements = this.levelAuthoring?.artPlacements ?? [];
    for (const placement of artPlacements) {
      const visual = this.createArtPlacementVisual(placement);
      if (!visual) {
        continue;
      }

      this.scene.add(visual.group);
      this.artPlacementMeshes.push(visual);
    }
  }

  private isBoundaryVisualTile(mapData: number[][], x: number, y: number, tile: number) {
    if (tile !== 1) {
      return false;
    }

    const lastColumn = mapData[0].length - 1;
    const lastRow = mapData.length - 1;
    return x === 0 || x === lastColumn || y === 0 || y === lastRow;
  }

  private calculateCameraGroundCeilingY(mapData: number[][]) {
    let widestSurface = { row: Math.max(1, mapData.length - 3), width: 0 };

    for (let y = Math.floor(mapData.length / 2); y < mapData.length - 1; y++) {
      let currentWidth = 0;
      let bestWidthThisRow = 0;

      for (let x = 1; x < mapData[y].length - 1; x++) {
        const isSurface = mapData[y][x] === 1 && mapData[y - 1][x] !== 1;
        if (isSurface) {
          currentWidth++;
          bestWidthThisRow = Math.max(bestWidthThisRow, currentWidth);
        } else {
          currentWidth = 0;
        }
      }

      if (bestWidthThisRow > widestSurface.width) {
        widestSurface = { row: y, width: bestWidthThisRow };
      }
    }

    const groundDisplayY = -widestSurface.row * TILE_SIZE;
    return groundDisplayY + CAMERA_VIEW_SIZE / 2 - GROUND_VISIBILITY_MARGIN;
  }

  private createDecorationVisual(decoration: LevelDecoration) {
    const group = new THREE.Group();
    group.position.set(decoration.position.x, -decoration.position.y, PROP_Z);
    group.scale.x = decoration.flipX ? -1 : 1;

    const steelMat = new THREE.MeshStandardMaterial({
      color: '#0f1727',
      emissive: '#050914',
      emissiveIntensity: 0.18,
      metalness: 0.18,
      roughness: 0.72,
    });
    const panelMat = new THREE.MeshStandardMaterial({
      color: '#243449',
      emissive: '#0a1423',
      emissiveIntensity: 0.2,
      metalness: 0.16,
      roughness: 0.64,
    });
    const accentWhite = new THREE.MeshBasicMaterial({ color: '#f8fafc' });
    const accentRed = new THREE.MeshBasicMaterial({ color: '#dc2626' });
    const accentBlue = new THREE.MeshBasicMaterial({ color: '#2563eb' });

    if (decoration.kind === 'backfill') {
      const body = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, decoration.height), steelMat);
      body.position.z = -14;
      group.add(body);

      const cap = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 10), accentWhite);
      cap.position.y = -decoration.height / 2 + 7;
      cap.position.z = -12;
      const stripeRed = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 5), accentRed);
      stripeRed.position.y = cap.position.y + 5;
      stripeRed.position.z = -11;
      const stripeBlue = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 5), accentBlue);
      stripeBlue.position.y = cap.position.y + 10;
      stripeBlue.position.z = -10;
      group.add(cap, stripeRed, stripeBlue);
      return group;
    }

    if (decoration.kind === 'support') {
      const beamLeft = new THREE.Mesh(new THREE.PlaneGeometry(8, decoration.height), panelMat);
      const beamRight = beamLeft.clone();
      beamLeft.position.x = -8;
      beamRight.position.x = 8;
      const brace = new THREE.Mesh(new THREE.PlaneGeometry(12, decoration.height * 0.95), steelMat);
      brace.rotation.z = Math.PI / 10;
      const base = new THREE.Mesh(new THREE.PlaneGeometry(28, 8), accentRed);
      base.position.y = decoration.height / 2 - 6;
      group.add(beamLeft, beamRight, brace, base);
      return group;
    }

    if (decoration.kind === 'trenchBrace') {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(18, decoration.height), panelMat);
      const lip = new THREE.Mesh(new THREE.PlaneGeometry(22, 8), accentRed);
      lip.position.y = -decoration.height / 2 + 6;
      const angle = new THREE.Mesh(new THREE.PlaneGeometry(18, decoration.height * 0.9), steelMat);
      angle.rotation.z = decoration.variant === 'left' ? -0.32 : 0.32;
      angle.position.x = decoration.variant === 'left' ? 8 : -8;
      group.add(wall, lip, angle);
      return group;
    }

    if (decoration.kind === 'launcherEmplacement') {
      const bunker = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, decoration.height), steelMat);
      bunker.position.z = -2;
      const roof = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width - 18, 12), accentWhite);
      roof.position.y = -decoration.height / 2 + 10;
      roof.position.z = 2;
      const flagRed = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width - 22, 5), accentRed);
      flagRed.position.y = roof.position.y + 7;
      const flagBlue = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width - 22, 5), accentBlue);
      flagBlue.position.y = roof.position.y + 12;
      group.add(bunker, roof, flagRed, flagBlue);
      return group;
    }

    if (decoration.kind === 'catwalk') {
      const deck = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 12), accentWhite);
      const support = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 8), accentBlue);
      support.position.y = 10;
      support.position.z = -2;
      group.add(deck, support);
      return group;
    }

    if (decoration.kind === 'bunkerPanel') {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, decoration.height), panelMat);
      const warning = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 6), accentRed);
      warning.position.y = -decoration.height / 2 + 6;
      const trim = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 4), accentWhite);
      trim.position.y = warning.position.y + 5;
      group.add(panel, warning, trim);
      return group;
    }

    if (decoration.kind === 'banner') {
      const mastLeft = new THREE.Mesh(new THREE.BoxGeometry(6, decoration.height + 18, 10), steelMat);
      const mastRight = mastLeft.clone();
      mastLeft.position.x = -decoration.width / 2 + 8;
      mastRight.position.x = decoration.width / 2 - 8;
      const cloth = new THREE.Mesh(
        new THREE.PlaneGeometry(decoration.width - 18, decoration.height + 6),
        new THREE.MeshBasicMaterial({
          color: '#dc2626',
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
        })
      );
      cloth.position.y = 4;
      cloth.position.z = 6;
      cloth.rotation.z = 0.03;
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width - 22, 6), accentWhite);
      stripe.position.y = 0;
      stripe.position.z = 7;
      group.add(mastLeft, mastRight, cloth, stripe);
      return group;
    }

    if (decoration.kind === 'pipeCluster') {
      const base = new THREE.Mesh(new THREE.PlaneGeometry(decoration.width, 14), panelMat);
      base.position.y = decoration.height / 2 - 7;
      const pipeWidths = [decoration.width * 0.92, decoration.width * 0.76, decoration.width * 0.58];
      pipeWidths.forEach((pipeWidth, index) => {
        const pipe = new THREE.Mesh(
          new THREE.CylinderGeometry(7 - index, 7 - index, pipeWidth, 18),
          new THREE.MeshStandardMaterial({
            color: index === 1 ? '#f8fafc' : '#2563eb',
            emissive: index === 1 ? '#64748b' : '#1d4ed8',
            emissiveIntensity: 0.22,
            metalness: 0.28,
            roughness: 0.34,
          })
        );
        pipe.rotation.z = Math.PI / 2;
        pipe.position.y = -decoration.height / 2 + 14 + index * 13;
        pipe.position.z = 2 + index * 2;
        group.add(pipe);
      });
      group.add(base);
      return group;
    }

    if (decoration.kind === 'signalBeacon') {
      const mast = new THREE.Mesh(new THREE.BoxGeometry(10, decoration.height, 12), steelMat);
      const node = new THREE.Mesh(
        new THREE.SphereGeometry(12, 18, 18),
        new THREE.MeshStandardMaterial({
          color: '#f8fafc',
          emissive: '#dc2626',
          emissiveIntensity: 1,
          metalness: 0.18,
          roughness: 0.22,
        })
      );
      node.position.y = -decoration.height / 2 + 12;
      node.position.z = 10;
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(18, 3, 12, 28),
        new THREE.MeshBasicMaterial({
          color: '#2563eb',
          transparent: true,
          opacity: 0.72,
        })
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.copy(node.position);
      halo.position.z = 4;
      group.add(mast, node, halo);
      return group;
    }

    return null;
  }

  private clearArtPlacements() {
    for (const visual of this.artPlacementMeshes) {
      const dispose = visual.group.userData?.disposeArtPlacement as (() => void) | undefined;
      dispose?.();
      this.scene.remove(visual.group);
    }

    this.artPlacementMeshes = [];
    this.barricadeTrapAnimations.clear();
  }

  private createArtPlacementVisual(placement: NonNullable<LevelAuthoring['artPlacements']>[number]) {
    const assetUrl = placement.assetUrl?.trim();
    if (!assetUrl) {
      return null;
    }

    const width = Math.max(1, placement.tileWidth * TILE_SIZE);
    const height = Math.max(1, placement.tileHeight * TILE_SIZE);
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
      return null;
    }

    const group = new THREE.Group();
    const zIndex = Number.isFinite(placement.zIndex) ? placement.zIndex : 0;
    const opacity = Number.isFinite(placement.opacity) ? placement.opacity : 1;
    const flipX = Boolean(placement.flipX);
    group.position.set(
      placement.tileX * TILE_SIZE + width / 2,
      -(placement.tileY * TILE_SIZE + height / 2),
      PROP_Z + zIndex * 0.01
    );
    if (placement.assetId === 'venezuela-warning-barricade') {
      group.position.y -= 12;
    }
    group.scale.x = flipX ? -1 : 1;
    group.renderOrder = zIndex;

    const geometry = new THREE.PlaneGeometry(width, height);
    const material = new THREE.MeshBasicMaterial({
      color: '#6b7280',
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity >= 1,
      side: THREE.DoubleSide,
    });
    material.alphaTest = 0.01;

    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = zIndex;
    group.add(mesh);

    if (placement.assetId === 'venezuela-warning-barricade') {
      const auraRing = new THREE.Mesh(
        new THREE.RingGeometry(Math.max(22, width * 0.34), Math.max(40, width * 0.58), 32),
        new THREE.MeshBasicMaterial({
          color: '#f472b6',
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      auraRing.position.set(0, -height * 0.32, -2);
      group.add(auraRing);

      const auraGlow = new THREE.Mesh(
        new THREE.CircleGeometry(Math.max(36, width * 0.42), 28),
        new THREE.MeshBasicMaterial({
          color: '#ec4899',
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }),
      );
      auraGlow.position.set(0, -height * 0.32, -3);
      group.add(auraGlow);
      group.userData.trapAuraRing = auraRing;
      group.userData.trapAuraGlow = auraGlow;
    }

    const visual: ArtPlacementVisual = {
      id: placement.id,
      assetId: placement.assetId,
      group,
      mesh,
      disposed: false,
    };

    let overlayGeometry: THREE.PlaneGeometry | null = null;
    let overlayMaterial: THREE.MeshBasicMaterial | null = null;

    group.userData.disposeArtPlacement = () => {
      if (visual.disposed) {
        return;
      }

      visual.disposed = true;
      this.scene.remove(group);
      geometry.dispose();
      material.map = null;
      material.dispose();
      visual.texture?.dispose();
      overlayGeometry?.dispose();
      if (overlayMaterial) {
        overlayMaterial.map = null;
        overlayMaterial.dispose();
      }
      visual.overlayTexture?.dispose();
    };

    const loader = this.textureLoader;
    const texture = loader.load(
      assetUrl,
      () => {
        if (visual.disposed) {
          return;
        }

        material.map = texture;
        material.color.set('#ffffff');
        material.needsUpdate = true;
      },
      undefined,
      () => {
        if (visual.disposed) {
          return;
        }

        material.map = null;
        material.color.set('#475569');
        material.needsUpdate = true;
      }
    );

    visual.texture = texture;
    texture.colorSpace = THREE.SRGBColorSpace;
    const animation = this.getAnimatedArtPlacementSpec(assetUrl);
    if (animation) {
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.minFilter = THREE.NearestFilter;
      texture.magFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
      this.setSpriteFrameFromTopIndex(texture, animation.columns, animation.rows, 0);
      visual.animation = animation;
    } else {
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
    }
    texture.anisotropy = this.getTargetTextureAnisotropy();
    material.map = texture;
    material.needsUpdate = true;

    if (placement.assetId === 'venezuela-warning-barricade') {
      overlayGeometry = new THREE.PlaneGeometry(width * 2.1, height * 2.1);
      overlayMaterial = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0,
        alphaTest: 0.04,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const overlayMesh = new THREE.Mesh(overlayGeometry, overlayMaterial);
      overlayMesh.position.set(0, -height * 0.28 + 5, 1.5);
      overlayMesh.scale.setScalar(1.08);
      overlayMesh.visible = false;
      overlayMesh.renderOrder = zIndex + 1;
      group.add(overlayMesh);
      visual.overlayMesh = overlayMesh;

      const overlayTexture = loader.load(
        LEVEL1_TRAP_EXPLOSION_ASSET_URL,
        () => {
          if (visual.disposed || !overlayMaterial) {
            return;
          }

          overlayMaterial.map = overlayTexture;
          overlayMaterial.color.set('#ffffff');
          overlayMaterial.needsUpdate = true;
        },
        undefined,
        () => {
          if (visual.disposed || !overlayMaterial) {
            return;
          }

          overlayMaterial.map = null;
          overlayMaterial.opacity = 0;
          overlayMaterial.needsUpdate = true;
        },
      );

      visual.overlayTexture = overlayTexture;
      overlayTexture.colorSpace = THREE.SRGBColorSpace;
      overlayTexture.wrapS = THREE.ClampToEdgeWrapping;
      overlayTexture.wrapT = THREE.ClampToEdgeWrapping;
      overlayTexture.minFilter = THREE.NearestFilter;
      overlayTexture.magFilter = THREE.NearestFilter;
      overlayTexture.generateMipmaps = false;
      overlayTexture.anisotropy = this.getTargetTextureAnisotropy();
      this.setSpriteFrameFromTopIndex(
        overlayTexture,
        ANIMATED_PROP_SHEET_COLUMNS,
        ANIMATED_PROP_SHEET_ROWS,
        0,
      );
      overlayMaterial.map = overlayTexture;
      overlayMaterial.needsUpdate = true;
    }

    return visual;
  }

  private updateArtPlacementVisuals(now: number, cameraBounds: CameraBounds) {
    for (const visual of this.artPlacementMeshes) {
      const visualVisible = this.isWorldPointInBounds(visual.group.position.x, visual.group.position.y, cameraBounds);
      visual.group.visible = visualVisible;
      if (!visualVisible) {
        continue;
      }
      if (!visual.texture || !visual.animation) {
        continue;
      }

      let frameIndex = 0;
      let barricadeActive = false;
      if (visual.assetId === 'venezuela-warning-barricade') {
        frameIndex = VENEZUELA_BARRICADE_IDLE_FRAME_INDEX;
        const activeAnimation = this.barricadeTrapAnimations.get(visual.id);
        if (activeAnimation) {
          const elapsed = now - activeAnimation.startedAt;
          if (elapsed >= activeAnimation.durationMs) {
            this.barricadeTrapAnimations.delete(visual.id);
          } else {
            barricadeActive = true;
            frameIndex = Math.min(
              visual.animation.frameCount - 1,
              Math.floor(elapsed / visual.animation.frameDurationMs),
            );
          }
        }
      } else {
        frameIndex = Math.floor(now / visual.animation.frameDurationMs) % visual.animation.frameCount;
      }

      this.setSpriteFrameFromTopIndex(
        visual.texture,
        visual.animation.columns,
        visual.animation.rows,
        frameIndex,
      );

      if (visual.overlayTexture) {
        this.setSpriteFrameFromTopIndex(
          visual.overlayTexture,
          visual.animation.columns,
          visual.animation.rows,
          frameIndex,
        );
      }

      if (visual.overlayMesh) {
        const material = visual.overlayMesh.material;
        if (!barricadeActive) {
          visual.overlayMesh.visible = false;
        } else {
          visual.overlayMesh.visible = true;
          const lateFrameProgress = frameIndex >= 8 ? (frameIndex - 8) / 7 : 0;
          const scale = frameIndex >= 8 ? 1.28 + lateFrameProgress * 1.18 : 1.02 + (frameIndex / 8) * 0.44;
          visual.overlayMesh.scale.setScalar(scale);
          if (material instanceof THREE.MeshBasicMaterial) {
            material.opacity = frameIndex >= 8 ? 0.9 + lateFrameProgress * 0.1 : 0.22 + (frameIndex / 8) * 0.5;
          }
        }
      }

      const auraRing = visual.group.userData.trapAuraRing as THREE.Mesh | undefined;
      const auraGlow = visual.group.userData.trapAuraGlow as THREE.Mesh | undefined;
      if (auraRing) {
        const material = auraRing.material;
        if (!barricadeActive) {
          auraRing.scale.setScalar(1);
          if (material instanceof THREE.MeshBasicMaterial) {
            material.opacity = 0;
          }
        } else {
          const pulse = 0.96 + Math.sin(now * 0.006 + visual.group.position.x * 0.01) * 0.06;
          auraRing.scale.setScalar(pulse);
          if (material instanceof THREE.MeshBasicMaterial) {
            material.opacity = 0.18 + Math.abs(Math.sin(now * 0.0045)) * 0.12;
          }
        }
      }
      if (auraGlow) {
        const material = auraGlow.material;
        if (!barricadeActive) {
          auraGlow.scale.setScalar(1);
          if (material instanceof THREE.MeshBasicMaterial) {
            material.opacity = 0;
          }
        } else {
          const pulse = 0.92 + Math.sin(now * 0.005 + visual.group.position.x * 0.008) * 0.08;
          auraGlow.scale.setScalar(pulse);
          if (material instanceof THREE.MeshBasicMaterial) {
            material.opacity = 0.08 + Math.abs(Math.sin(now * 0.0042)) * 0.08;
          }
        }
      }
    }
  }

  private createTerrainTileVisual(mapData: number[][], x: number, y: number) {
    const tileCenterX = x * TILE_SIZE + TILE_SIZE / 2;
    const tileCenterY = -y * TILE_SIZE - TILE_SIZE / 2;
    const group: THREE.Object3D[] = [];
    const variantIndex = Math.abs((x * 17 + y * 31) % TERRAIN_PANEL_VARIANTS.length);
    const tileColor = TERRAIN_PANEL_VARIANTS[variantIndex];
    const tileMaterial = new THREE.MeshStandardMaterial({
      color: tileColor,
      emissive: '#08111f',
      emissiveIntensity: 0.24,
      metalness: 0.18,
      roughness: 0.72,
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE), tileMaterial);
    face.position.set(tileCenterX, tileCenterY, TERRAIN_Z);
    group.push(face);

    const leftNeighbor = mapData[y]?.[x - 1] ?? 0;
    const rightNeighbor = mapData[y]?.[x + 1] ?? 0;
    const belowNeighbor = mapData[y + 1]?.[x] ?? 0;
    const aboveNeighbor = mapData[y - 1]?.[x] ?? 0;
    const isSurfaceTile = aboveNeighbor === 0;
    const isEdgeTile = leftNeighbor === 0 || rightNeighbor === 0;
    const isUndersideTile = belowNeighbor === 0;

    if ((x + y) % 3 === 0) {
      const inset = new THREE.Mesh(
        new THREE.PlaneGeometry(TILE_SIZE - 10, TILE_SIZE - 12),
        new THREE.MeshBasicMaterial({
          color: '#0b1321',
        })
      );
      inset.position.set(tileCenterX, tileCenterY + 1, TERRAIN_Z + 1);
      group.push(inset);
    }

    const seamVertical = new THREE.Mesh(
      new THREE.PlaneGeometry(2, TILE_SIZE - 8),
      new THREE.MeshBasicMaterial({
        color: '#0a1220',
        transparent: true,
        opacity: 0.48,
      })
    );
    seamVertical.position.set(tileCenterX + ((x + y) % 2 === 0 ? -6 : 6), tileCenterY, TERRAIN_Z + 1);
    group.push(seamVertical);

    const seamHorizontal = new THREE.Mesh(
      new THREE.PlaneGeometry(TILE_SIZE - 8, 2),
      new THREE.MeshBasicMaterial({
        color: '#26354d',
        transparent: true,
        opacity: 0.42,
      })
    );
    seamHorizontal.position.set(tileCenterX, tileCenterY + 5, TERRAIN_Z + 1);
    group.push(seamHorizontal);

    if (isSurfaceTile && x % 6 === 0) {
      const markingColor = TERRAIN_SURFACE_MARK_VARIANTS[Math.abs((x + y) % TERRAIN_SURFACE_MARK_VARIANTS.length)];
      const marking = new THREE.Mesh(
        new THREE.PlaneGeometry(TILE_SIZE - 8, 6),
        new THREE.MeshBasicMaterial({
          color: markingColor,
          transparent: true,
          opacity: 0.85,
        })
      );
      marking.position.set(tileCenterX, tileCenterY - TILE_SIZE / 2 + 14, TERRAIN_Z + 2);
      group.push(marking);
    }

    if (isSurfaceTile) {
      const lipShadow = new THREE.Mesh(
        new THREE.PlaneGeometry(TILE_SIZE - 4, 4),
        new THREE.MeshBasicMaterial({
          color: '#020617',
          transparent: true,
          opacity: 0.42,
        })
      );
      lipShadow.position.set(tileCenterX, tileCenterY - TILE_SIZE / 2 + 10, TERRAIN_Z + 2);
      group.push(lipShadow);
    }

    if (isEdgeTile) {
      const brace = new THREE.Mesh(
        new THREE.PlaneGeometry(6, TILE_SIZE - 6),
        new THREE.MeshBasicMaterial({
          color: '#0f172a',
        })
      );
      brace.position.set(
        tileCenterX + (leftNeighbor === 0 ? -TILE_SIZE / 2 + 4 : TILE_SIZE / 2 - 4),
        tileCenterY,
        TERRAIN_Z + 1
      );
      group.push(brace);
    }

    if (isUndersideTile) {
      const vent = new THREE.Mesh(
        new THREE.PlaneGeometry(TILE_SIZE - 12, 7),
        new THREE.MeshBasicMaterial({
          color: '#2563eb',
          transparent: true,
          opacity: 0.58,
        })
      );
      vent.position.set(tileCenterX, tileCenterY + TILE_SIZE / 2 - 9, TERRAIN_Z + 1);
      group.push(vent);
    }

    if (isEdgeTile || isUndersideTile) {
      for (const offsetX of [-9, 9]) {
        const rivet = new THREE.Mesh(
          new THREE.CircleGeometry(1.8, 12),
          new THREE.MeshBasicMaterial({
            color: '#f8fafc',
            transparent: true,
            opacity: 0.78,
          })
        );
        rivet.position.set(tileCenterX + offsetX, tileCenterY + TILE_SIZE / 2 - 8, TERRAIN_Z + 2);
        group.push(rivet);
      }
    }

    return group;
  }

  private createGoalTileVisual(x: number, y: number, goalMat: THREE.Material) {
    const tileCenterX = x * TILE_SIZE + TILE_SIZE / 2;
    const tileCenterY = -y * TILE_SIZE - TILE_SIZE / 2;
    const body = new THREE.Mesh(new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE), goalMat);
    body.position.set(tileCenterX, tileCenterY, TERRAIN_Z);
    const pulse = new THREE.Mesh(
      new THREE.PlaneGeometry(TILE_SIZE - 6, TILE_SIZE - 6),
      new THREE.MeshBasicMaterial({
        color: '#f8fafc',
        transparent: true,
        opacity: 0.45,
      })
    );
    pulse.position.set(tileCenterX, tileCenterY, TERRAIN_Z + 1);
    return [body, pulse];
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    this.markKeyboardMouseInput();
    if (this.isPredatorStrikeActive()) {
      if (!this.isPredatorOwner()) {
        return;
      }

      switch (e.code) {
        case 'Escape':
          if (this.predatorSession?.phase === 'targeting') {
            e.preventDefault();
            this.socket.emit('predatorCancel');
          }
          return;
        case 'KeyW':
        case 'ArrowUp':
          this.predatorPanInput.up = true;
          e.preventDefault();
          return;
        case 'KeyS':
        case 'ArrowDown':
          this.predatorPanInput.down = true;
          e.preventDefault();
          return;
        case 'KeyA':
        case 'ArrowLeft':
          this.predatorPanInput.left = true;
          e.preventDefault();
          return;
        case 'KeyD':
        case 'ArrowRight':
          this.predatorPanInput.right = true;
          e.preventDefault();
          return;
      }

      return;
    }

    if (this.isGameplayPaused) {
      return;
    }

    if (e.repeat) return;
    const abilitySlotIndex = this.getAbilitySlotIndexForKey(e.code);
    if (abilitySlotIndex !== null) {
      this.setAbilityInput(abilitySlotIndex, true);
      e.preventDefault();
      return;
    }

    switch (e.code) {
      case 'KeyW': case 'ArrowUp': this.input.up = true; break;
      case 'KeyS': case 'ArrowDown': this.input.down = true; break;
      case 'KeyA': case 'ArrowLeft': this.input.left = true; break;
      case 'KeyD': case 'ArrowRight': this.input.right = true; break;
      case 'Space': this.input.jump = true; break;
      case 'ShiftLeft': case 'ShiftRight': this.input.dash = true; break;
      case 'KeyQ': this.input.useAirstrike = true; break;
      case 'KeyE': this.socket.emit('activatePredatorStrike'); break;
      case 'KeyF': case 'Enter': this.input.shoot = true; break;
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.markKeyboardMouseInput();
    if (this.isPredatorStrikeActive()) {
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          this.predatorPanInput.up = false;
          return;
        case 'KeyS':
        case 'ArrowDown':
          this.predatorPanInput.down = false;
          return;
        case 'KeyA':
        case 'ArrowLeft':
          this.predatorPanInput.left = false;
          return;
        case 'KeyD':
        case 'ArrowRight':
          this.predatorPanInput.right = false;
          return;
      }
      return;
    }

    const abilitySlotIndex = this.getAbilitySlotIndexForKey(e.code);
    if (abilitySlotIndex !== null) {
      this.setAbilityInput(abilitySlotIndex, false);
      e.preventDefault();
      return;
    }

    switch (e.code) {
      case 'KeyW': case 'ArrowUp': this.input.up = false; break;
      case 'KeyS': case 'ArrowDown': this.input.down = false; break;
      case 'KeyA': case 'ArrowLeft': this.input.left = false; break;
      case 'KeyD': case 'ArrowRight': this.input.right = false; break;
      case 'Space': this.input.jump = false; break;
      case 'ShiftLeft': case 'ShiftRight': this.input.dash = false; break;
      case 'KeyQ': this.input.useAirstrike = false; break;
      case 'KeyF': case 'Enter': this.input.shoot = false; break;
    }
  };

  private handleMouseDown = (e: MouseEvent) => {
    this.markKeyboardMouseInput();
    if (this.isPredatorStrikeActive()) {
      if (this.isPredatorOwner() && this.predatorSession?.phase === 'targeting') {
        if (e.button === 0) {
          this.syncLocalPredatorAimToRuntime();
          this.socket.emit('predatorConfirm');
        } else if (e.button === 2) {
          e.preventDefault();
          this.socket.emit('predatorUndo');
        }
      }
      return;
    }

    if (this.isGameplayPaused) {
      return;
    }

    if (e.button === 0) { // Left click
      this.input.shoot = true;
    }
  };

  private handleMouseUp = (e: MouseEvent) => {
    this.markKeyboardMouseInput();
    if (this.isGameplayPaused) {
      return;
    }
    if (e.button === 0) {
      this.input.shoot = false;
    }
  };

  private handleMouseMove = (e: MouseEvent) => {
    this.markKeyboardMouseInput();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -PROJECTILE_Z);
    const target = new THREE.Vector3();
    raycaster.ray.intersectPlane(plane, target);
    
    if (target) {
      this.input.aimX = target.x;
      this.input.aimY = -target.y; // Convert back to server coordinates (positive down)
      if (this.isPredatorOwner() && this.predatorSession?.phase === 'targeting') {
        this.predatorCursorWorld = {
          x: target.x,
          y: -target.y,
        };
      }
    }
  };

  private handleContextMenu = (e: MouseEvent) => {
    if (this.isPredatorStrikeActive()) {
      e.preventDefault();
    }
  };

  private setupInput() {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('contextmenu', this.handleContextMenu);
  }

  private onWindowResize = () => {
    const aspect = window.innerWidth / window.innerHeight;
    this.camera.left = -CAMERA_VIEW_SIZE * aspect / 2;
    this.camera.right = CAMERA_VIEW_SIZE * aspect / 2;
    this.camera.top = CAMERA_VIEW_SIZE / 2;
    this.camera.bottom = -CAMERA_VIEW_SIZE / 2;
    this.camera.updateProjectionMatrix();
    this.refreshRendererPerformanceProfile();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.updateBackgroundLayers();
  }

  private updatePredatorAimState(dt: number) {
    if (!this.isPredatorOwner() || !this.predatorSession || this.predatorSession.phase !== 'targeting') {
      return;
    }

    const nextCameraCenter = this.predatorCameraCenter
      ? { ...this.predatorCameraCenter }
      : { ...this.predatorSession.cameraCenter };

    const panX = (this.predatorPanInput.right ? 1 : 0) - (this.predatorPanInput.left ? 1 : 0);
    const panY = (this.predatorPanInput.down ? 1 : 0) - (this.predatorPanInput.up ? 1 : 0);
    if (panX !== 0 || panY !== 0) {
      nextCameraCenter.x = THREE.MathUtils.clamp(
        nextCameraCenter.x + panX * PREDATOR_PAN_SPEED * dt,
        0,
        this.currentMapWorldWidth
      );
      nextCameraCenter.y = THREE.MathUtils.clamp(
        nextCameraCenter.y + panY * PREDATOR_PAN_SPEED * dt,
        0,
        this.currentMapWorldHeight
      );
    }

    const nextCursorWorld = this.predatorCursorWorld
      ? { ...this.predatorCursorWorld }
      : { ...this.predatorSession.cursorWorld };

    const sessionCamera = this.predatorSession.cameraCenter;
    const sessionCursor = this.predatorSession.cursorWorld;
    const didCameraChange =
      Math.abs(nextCameraCenter.x - sessionCamera.x) > 0.5 ||
      Math.abs(nextCameraCenter.y - sessionCamera.y) > 0.5;
    const didCursorChange =
      Math.abs(nextCursorWorld.x - sessionCursor.x) > 0.5 ||
      Math.abs(nextCursorWorld.y - sessionCursor.y) > 0.5;

    if (!didCameraChange && !didCursorChange) {
      return;
    }

    this.predatorCameraCenter = nextCameraCenter;
    this.predatorCursorWorld = nextCursorWorld;
    if (this.isLocalSoloTransport()) {
      return;
    }
    this.socket.emit('predatorAim', {
      cameraCenter: nextCameraCenter,
      cursorWorld: nextCursorWorld,
    });
  }

  private updateCamera() {
    const desiredZoom = this.isPredatorStrikeActive() ? PREDATOR_CAMERA_ZOOM : 1;
    if (Math.abs(this.camera.zoom - desiredZoom) > 0.001) {
      this.camera.zoom += (desiredZoom - this.camera.zoom) * 0.14;
      this.camera.updateProjectionMatrix();
    }

    if (this.isPredatorStrikeActive() && this.predatorSession) {
      const cameraCenter = this.predatorCameraCenter ?? this.predatorSession.cameraCenter;
      this.camera.position.x += (cameraCenter.x - this.camera.position.x) * PREDATOR_CAMERA_SMOOTHING;
      this.camera.position.y += (-cameraCenter.y - this.camera.position.y) * PREDATOR_CAMERA_SMOOTHING;
      this.camera.position.z = 400;
      this.camera.lookAt(this.camera.position.x, this.camera.position.y, 0);
      return;
    }

    if (!this.myId || !this.players[this.myId]) {
      this.camera.position.z = 400;
      this.camera.lookAt(this.camera.position.x, this.camera.position.y, 0);
      return;
    }

    const player = this.players[this.myId];
    const targetX = player.state.position.x + PLAYER_SIZE.width / 2;
    const targetY = -player.state.position.y - PLAYER_SIZE.height / 2;
    this.camera.position.x += (targetX - this.camera.position.x) * 0.12;
    const desiredCameraY = Math.min(targetY + CAMERA_FOLLOW_Y_OFFSET, this.cameraGroundCeilingY);
    this.camera.position.y += (desiredCameraY - this.camera.position.y) * 0.12;
    this.camera.position.z = 400;
    this.camera.lookAt(this.camera.position.x, this.camera.position.y, 0);
  }

  private tick() {
    if (this.pausedReason === 'predator') {
      this.updatePredatorAimState(TICK_DT);
      return;
    }

    if (this.isGameplayPaused || !this.myId || !this.players[this.myId]) return;

    if (this.players[this.myId].state.freezeTimer > 0) {
      this.players[this.myId].state.freezeTimer = Math.max(0, this.players[this.myId].state.freezeTimer - TICK_DT);
    }

    const gamepadSnapshot = this.pollGamepadInput();
    if (gamepadSnapshot.buttons.activatePredator && !this.lastGamepadButtons.activatePredator) {
      this.socket.emit('activatePredatorStrike');
    }
    this.lastGamepadButtons = gamepadSnapshot.buttons;

    const isFrozen = this.players[this.myId].state.freezeTimer > 0;
    const now = performance.now();
    const currentInput: PlayerInput = {
      ...this.input,
      up: this.input.up || Boolean(gamepadSnapshot.input?.up),
      down: this.input.down || Boolean(gamepadSnapshot.input?.down),
      left: this.input.left || Boolean(gamepadSnapshot.input?.left),
      right: this.input.right || Boolean(gamepadSnapshot.input?.right),
      jump: this.input.jump || Boolean(gamepadSnapshot.input?.jump),
      dash: this.input.dash || Boolean(gamepadSnapshot.input?.dash),
      shoot: this.input.shoot || Boolean(gamepadSnapshot.input?.shoot),
      useAirstrike: this.input.useAirstrike || Boolean(gamepadSnapshot.input?.useAirstrike),
      ability1: this.input.ability1 || Boolean(gamepadSnapshot.input?.ability1),
      ability2: this.input.ability2 || Boolean(gamepadSnapshot.input?.ability2),
      ability3: this.input.ability3 || Boolean(gamepadSnapshot.input?.ability3),
      ability4: this.input.ability4 || Boolean(gamepadSnapshot.input?.ability4),
      ability5: this.input.ability5 || Boolean(gamepadSnapshot.input?.ability5),
      ability6: this.input.ability6 || Boolean(gamepadSnapshot.input?.ability6),
      aimX: Number.isFinite(gamepadSnapshot.input?.aimX) ? Number(gamepadSnapshot.input?.aimX) : this.input.aimX,
      aimY: Number.isFinite(gamepadSnapshot.input?.aimY) ? Number(gamepadSnapshot.input?.aimY) : this.input.aimY,
      seq: this.currentInputAckSeq,
    };
    const predictionInput = isFrozen
      ? {
          ...currentInput,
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
      : currentInput;

    if (this.shouldSendInputToServer(currentInput, now)) {
      this.currentInputAckSeq += 1;
      currentInput.seq = this.currentInputAckSeq;
      predictionInput.seq = this.currentInputAckSeq;
      this.socket.emit('input', currentInput);
      this.lastNetworkInput = { ...currentInput };
      this.lastSentInputSignature = this.buildInputSignature(currentInput);
      this.lastSentInputAt = now;
    }

    if (this.isLocalSoloTransport()) {
      const nextMovementAudioSnapshot = this.captureMovementAudioSnapshot(this.players[this.myId].state);
      if (this.lastLocalMovementAudioSnapshot) {
        this.syncMovementSoundEffects(this.lastLocalMovementAudioSnapshot, this.players[this.myId].state, currentInput);
      }
      this.lastLocalMovementAudioSnapshot = nextMovementAudioSnapshot;
      return;
    }

    this.pendingInputs.push({
      ackSeq: this.currentInputAckSeq,
      capturedAtMs: now,
      input: { ...currentInput, seq: this.currentInputAckSeq },
    });
    const replayCutoff = now - this.getLocalReplayCapMs();
    this.pendingInputs = this.pendingInputs
      .filter((entry) => entry.capturedAtMs >= replayCutoff)
      .slice(-this.getLocalReplayCapInputs());

    const movementAudioSnapshot = this.captureMovementAudioSnapshot(this.players[this.myId].state);
    const activeInput = this.players[this.myId].state.isDead || isFrozen
      ? predictionInput
      : currentInput;
    const jetplanePlatformSurfaces = this.cachedJetplanePlatformSurfaces;
    if (!isFrozen) {
      simulatePlayer(
        this.players[this.myId].state,
        activeInput,
        TICK_DT,
        this.colliders,
        this.cachedSurfaceZoneSpecs,
      );
      applyMovingPlatformSupport(this.players[this.myId].state, jetplanePlatformSurfaces, TICK_DT);
    }
    this.syncMovementSoundEffects(movementAudioSnapshot, this.players[this.myId].state, activeInput);
  }

  private loop = () => {
    if (!this.isRunning) return;
    requestAnimationFrame(this.loop);

    const now = performance.now();
    const dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    this.updateAdaptivePerformance(dt);
    this.accumulator += dt;

    while (this.accumulator >= TICK_DT) {
      this.tick();
      this.accumulator -= TICK_DT;
    }

    if (
      !this.isLocalSoloTransport() &&
      this.hasReceivedInitialGameState &&
      this.socket.connected &&
      this.lastRealtimePacketAt > 0 &&
      now - this.lastRealtimePacketAt >= this.getResyncRequestIdleMs() &&
      now - this.lastResyncRequestAt >= this.getResyncRequestIdleMs()
    ) {
      this.socket.emit('requestResync');
      this.lastResyncRequestAt = now;
    }

    this.updateCamera();
    const shouldRunDecorativeUpdates = this.shouldRunDecorativeUpdates(now);
    const renderServerTimeMs = this.getCurrentRenderServerTimeMs();
    const cameraBounds = this.getCameraBounds();

    if (this.isGameplayPaused) {
      if (shouldRunDecorativeUpdates) {
        this.updateHazardVisuals(now, cameraBounds);
        this.updateArtPlacementVisuals(now, cameraBounds);
        this.updatePredatorOverlay(now);
        this.updatePredatorExplosionVisuals(now);
        this.updateFishImpactEffects(now);
        this.updateGolfLaunchEffects(now);
        this.updateBackgroundLayers();
      }
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // Update meshes
    for (const id in this.players) {
      const p = this.players[id];
      const renderState = id === this.myId
        ? p.state
        : this.applyInterpolatedTransform(p.state, p.snapshots, renderServerTimeMs);
      let targetWorldX = renderState.position.x;
      let targetWorldY = renderState.position.y;
      if (id === this.myId && this.localCorrection) {
        targetWorldX += this.localCorrection.offsetX;
        targetWorldY += this.localCorrection.offsetY;
      }
      const targetX = targetWorldX + PLAYER_SIZE.width / 2;
      const targetY = -targetWorldY - PLAYER_SIZE.height / 2;
      if (id === this.myId) {
        p.renderPosition.x = targetX;
        p.renderPosition.y = targetY;
      } else {
        const smoothing = 1 - Math.pow(1 - REMOTE_PLAYER_SMOOTHING, Math.max(1, dt * TICK_RATE));
        p.renderPosition.x += (targetX - p.renderPosition.x) * smoothing;
        p.renderPosition.y += (targetY - p.renderPosition.y) * smoothing;
      }

      p.mesh.position.x = p.renderPosition.x;
      p.mesh.position.y = p.renderPosition.y;

      const flipScale = renderState.facingRight ? -1 : 1;
      const speed = Math.abs(renderState.velocity.x);
      const motionLean = THREE.MathUtils.clamp((-renderState.velocity.x / 1300) * 0.08, -0.08, 0.08);
      const motionBob = renderState.isGrounded
        ? Math.sin(now * 0.01 + p.renderPosition.x * 0.01) * Math.min(2.2, speed / 70)
        : THREE.MathUtils.clamp(-renderState.velocity.y / 700, -2.4, 1.8);
      const landingImpactProgress = Math.max(0, (p.landingImpactUntil - now) / PLAYER_LANDING_SQUASH_DURATION_MS);
      const landingPulse = landingImpactProgress > 0
        ? Math.sin((1 - landingImpactProgress) * Math.PI)
        : 0;

      if (this.isAircraftActive(renderState)) {
        const forwardSpeed = Math.sqrt(renderState.velocity.x * renderState.velocity.x + renderState.velocity.y * renderState.velocity.y);
        const bank = THREE.MathUtils.clamp((-renderState.velocity.y / 420) * 0.38, -0.38, 0.38);
        const aircraftFlipScale = renderState.facingRight ? 1 : -1;
        if (p.aircraftSpriteTexture) {
          this.updateAircraftSpriteFrame(p.aircraftSpriteTexture, renderState.velocity);
        }
        p.mesh.position.z = ACTOR_Z + 4;
        p.mesh.rotation.z = bank + motionLean * 0.35;
        p.mesh.scale.x = aircraftFlipScale * AIRCRAFT_RENDER_SCALE;
        p.mesh.scale.y = 1.12 + Math.min(0.26, forwardSpeed / 2400) + Math.min(0.04, Math.abs(motionBob) * 0.004);
        this.updateAircraftFlare(p, now);
      } else if (!renderState.isGrounded) {
        p.mesh.position.z = ACTOR_Z;
        p.mesh.rotation.z = motionLean;
        p.mesh.scale.x = flipScale;
        
        if (renderState.velocity.y < 0) {
          p.mesh.scale.y = 1.15 + Math.min(0.05, Math.abs(motionBob) * 0.01);
          p.mesh.scale.x = flipScale * 0.85;
        } else {
          p.mesh.scale.y = 0.9 + Math.min(0.04, Math.abs(motionBob) * 0.008);
          p.mesh.scale.x = flipScale * 1.1;
        }
      } else if (speed > 10) {
        const waddleSpeed = 0.02;
        const waddleAmount = 0.15;
        p.mesh.position.z = ACTOR_Z;
        p.mesh.position.y += motionBob - landingPulse * 3;
        p.mesh.rotation.z = Math.sin(now * waddleSpeed) * waddleAmount * flipScale + motionLean;
        p.mesh.scale.y = 1.0 + Math.sin(now * waddleSpeed * 2) * 0.05 + Math.min(0.02, Math.abs(motionBob) * 0.004) - landingPulse * 0.12;
        p.mesh.scale.x = flipScale * (1.0 - Math.sin(now * waddleSpeed * 2) * 0.05 + landingPulse * 0.08);
        } else {
          p.mesh.position.z = ACTOR_Z;
          p.mesh.position.y += motionBob * 0.3 - landingPulse * 2.2;
          p.mesh.rotation.z = motionLean * 0.4;
          const breathSpeed = 0.003;
          p.mesh.scale.y = 1.0 + Math.sin(now * breathSpeed) * 0.02 - landingPulse * 0.1;
          p.mesh.scale.x = flipScale * (1.0 - Math.sin(now * breathSpeed) * 0.01 + landingPulse * 0.07);
          this.hideAircraftFlare(p);
        }

        if (p.playerSpriteTexture) {
          this.updateTrumpPlayerSpriteFrame(
            p.playerSpriteTexture,
            p.state,
            now,
            p.actionAnimationUntil ?? 0,
          );
        }

        this.updatePlayerWeaponVisual(p, now);
        this.updatePlayerFreezeOverlay(p, now);
      }

    for (const enemyId in this.enemies) {
      const enemy = this.enemies[enemyId];
      const sampledEnemy = this.applyInterpolatedTransform(enemy.state, enemy.snapshots, renderServerTimeMs);
      const enemyVisible = this.isWorldPointInBounds(sampledEnemy.position.x, -sampledEnemy.position.y, cameraBounds);
      enemy.mesh.visible = enemyVisible;
      this.ensureEnemyTexture(enemy, sampledEnemy);
      enemy.mesh.position.x = sampledEnemy.position.x + sampledEnemy.width / 2;
      enemy.mesh.position.y =
        -sampledEnemy.position.y -
        sampledEnemy.height / 2 -
        (sampledEnemy.type === 'boss' ? BOSS_VISUAL_GROUND_OFFSET : 0) -
        (sampledEnemy.type === 'launcher' && sampledEnemy.variant === 'fishHatch' ? FISH_HATCH_LAUNCHER_VISUAL_EXTRA_SINK : 0);
      enemy.mesh.position.z = ACTOR_Z;
      const usesNativeRightFacing = sampledEnemy.type === 'boss' || sampledEnemy.type === 'bearRider';
      enemy.mesh.scale.x = usesNativeRightFacing
        ? (sampledEnemy.facingRight ? 1 : -1)
        : (sampledEnemy.facingRight ? -1 : 1);
      if (enemyVisible || this.shouldRunOffscreenLodUpdate(enemy.lastLodVisualUpdateAt, now)) {
        enemy.lastLodVisualUpdateAt = now;
        if (sampledEnemy.type === 'launcher' && enemy.spriteTexture) {
          this.updateLauncherSpriteFrame(
            enemy.spriteTexture,
            sampledEnemy.attackCooldown,
            sampledEnemy.variant === 'fishHatch' ? 'fishHatch' : 'standard',
          );
        } else if (sampledEnemy.type === 'boss' && enemy.spriteTexture) {
          this.updateBossSpriteFrame(enemy.spriteTexture, sampledEnemy, now);
          this.updateBossWeaponVisuals(enemy, sampledEnemy, now);
        } else if (sampledEnemy.type === 'bearRider' && enemy.spriteTexture) {
          this.updateBearRiderSpriteFrame(enemy.spriteTexture, sampledEnemy, now);
        }
      }
    }

    for (const bulletId in this.bullets) {
      const bullet = this.bullets[bulletId];
      const sampledBullet = this.applyInterpolatedTransform(bullet.state, bullet.snapshots, renderServerTimeMs);
      const bulletVisible = this.isWorldPointInBounds(sampledBullet.position.x, -sampledBullet.position.y, cameraBounds);
      bullet.mesh.visible = bulletVisible;
      bullet.mesh.position.x = sampledBullet.position.x;
      bullet.mesh.position.y = -sampledBullet.position.y;
      bullet.mesh.position.z = PROJECTILE_Z;
      if (bullet.trailMesh) {
        bullet.trailMesh.visible = bulletVisible;
      }
      if (bulletVisible || this.shouldRunOffscreenLodUpdate(bullet.lastLodVisualUpdateAt, now)) {
        bullet.lastLodVisualUpdateAt = now;
        this.ensureProjectileTexture(bullet, sampledBullet.type);
        this.updateProjectileVisual(bullet, sampledBullet, now);
      }
    }

    if (this.localCorrection) {
      this.localCorrection.offsetX *= this.localCorrection.decay;
      this.localCorrection.offsetY *= this.localCorrection.decay;
      this.localCorrection.framesRemaining -= 1;
      if (this.localCorrection.framesRemaining <= 0) {
        this.localCorrection = null;
      }
    }

    if (shouldRunDecorativeUpdates) {
      this.updatePickupVisuals(now, cameraBounds);
      this.updateHazardVisuals(now, cameraBounds);
      this.updateArtPlacementVisuals(now, cameraBounds);
      this.updateAirstrikeBeaconVisual(now);
      this.updatePredatorOverlay(now);
      this.updatePredatorExplosionVisuals(now);
      this.updateFishImpactEffects(now);
      this.updateGolfLaunchEffects(now);
      this.updateDashBursts(now);
      this.maybePlayAmbientVoiceLine(now);
      this.updateBackgroundLayers();
    }

    this.renderer.render(this.scene, this.camera);
  }

  private buildBackgroundLayers() {
    for (const layer of this.backgroundLayers) {
      this.scene.remove(layer.mesh);
      this.disposeObject3D(layer.mesh);
    }
    this.backgroundLayers = [];

    const backgroundConfigs = BACKGROUND_LAYER_CONFIGS_BY_THEME[this.currentTheme] ?? BACKGROUND_LAYER_CONFIGS_BY_THEME.venezuela;
    for (const config of backgroundConfigs) {
      const texture = this.getLoadedTexture(config.textureKey);
      if (!texture) {
        this.ensureBackgroundTextureLoaded(config.textureKey);
        continue;
      }

      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.repeat.set(1, 1);

      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          map: texture,
          color: config.color,
          transparent: true,
          opacity: config.opacity,
          depthWrite: false,
        })
      );
      mesh.renderOrder = -100 - this.backgroundLayers.length;
      this.scene.add(mesh);
      this.backgroundLayers.push({
        mesh,
        texture,
        distance: config.distance,
        parallaxX: config.parallaxX,
        parallaxY: config.parallaxY,
        yOffset: config.yOffset,
        mapWidthPx: this.currentMapWorldWidth,
        imageAspect: (texture.image as { width?: number; height?: number }).width && (texture.image as { width?: number; height?: number }).height
          ? ((texture.image as { width: number; height: number }).width / (texture.image as { width: number; height: number }).height)
          : 16 / 9,
        opacity: config.opacity,
      });
    }

    this.updateBackgroundLayers();
  }

  private updateBackgroundLayers() {
    const viewWidth = this.camera.right - this.camera.left;
    const viewHeight = this.camera.top - this.camera.bottom;

    for (const layer of this.backgroundLayers) {
      const height = viewHeight * 1.08;
      const width = Math.max(viewWidth * 1.14, height * layer.imageAspect * 1.45);
      const repeatX = Math.max(1.15, width / Math.max(1, height * layer.imageAspect));
      layer.mesh.scale.set(width, height, 1);
      layer.texture.repeat.set(repeatX, 1);
      if (!this.isPredatorStrikeActive()) {
        layer.texture.offset.x = this.wrapTextureOffset(
          -(this.camera.position.x * layer.parallaxX) / Math.max(1, height * layer.imageAspect)
        );
      }
      layer.mesh.position.set(
        this.camera.position.x,
        this.cameraGroundCeilingY * (1 - layer.parallaxY) + this.camera.position.y * layer.parallaxY + layer.yOffset,
        layer.distance
      );
      const material = layer.mesh.material;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.opacity = this.isPredatorStrikeActive() ? layer.opacity * 0.22 : layer.opacity;
      }
    }
  }

  private wrapTextureOffset(value: number) {
    return ((value % 1) + 1) % 1;
  }

  private resolveProjectileSkin(bullet: BulletState): ProjectileSkin {
    if (bullet.projectileSkin) {
      return bullet.projectileSkin;
    }

    if (bullet.type === 'rocket' && bullet.isEnemy) {
      return 'guidedRocket';
    }

    return 'default';
  }

  private getCharacterTexture(characterType: CharacterType) {
    if (characterType === 'marciorubiu') {
      return this.textures['marciorubiu'];
    }

    return this.textures['player'];
  }

  private syncPlayerMaterial(player: PlayerVisual, playerState: PlayerState) {
    const material = player.mesh.material;
    if (!(material instanceof THREE.MeshBasicMaterial)) {
      return;
    }

    let texture = this.getCharacterTexture(playerState.characterType);
    if (this.isAircraftActive(playerState)) {
      if (!player.aircraftSpriteTexture) {
        player.aircraftSpriteTexture = this.createAircraftSpriteTexture();
      }
      texture = player.aircraftSpriteTexture;
    } else if (player.aircraftSpriteTexture) {
      player.aircraftSpriteTexture.dispose();
      delete player.aircraftSpriteTexture;
    }
    const nextMap = texture || null;
    const nextColor = texture ? 0xffffff : 0x34d399;
    const nextTransparent = !!texture;
    const nextAlphaTest = texture ? 0.5 : 0;
    const transparencyChanged =
      material.transparent !== nextTransparent ||
      Math.abs(material.alphaTest - nextAlphaTest) > 0.0001;
    if (material.map === nextMap && material.color.getHex() === nextColor && !transparencyChanged) {
      return;
    }

    material.map = nextMap;
    material.color.setHex(nextColor);
    material.transparent = nextTransparent;
    material.alphaTest = nextAlphaTest;
    material.needsUpdate = transparencyChanged;
  }

  private ensurePlayerFreezeOverlay(player: PlayerVisual) {
    if (player.freezeOverlayMesh && player.freezeOverlayTexture) {
      return;
    }

    const texture = this.createSpriteSheetTexture(
      'greenlandIceTrapSheet',
      ANIMATED_PROP_SHEET_COLUMNS,
      ANIMATED_PROP_SHEET_ROWS,
    );
    if (!texture) {
      return;
    }

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(PLAYER_FREEZE_OVERLAY_WIDTH, PLAYER_FREEZE_OVERLAY_HEIGHT),
      new THREE.MeshBasicMaterial({
        map: texture,
        color: '#ffffff',
        transparent: true,
        alphaTest: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    mesh.renderOrder = 44;
    this.scene.add(mesh);
    player.freezeOverlayMesh = mesh;
    player.freezeOverlayTexture = texture;
  }

  private updatePlayerFreezeOverlay(player: PlayerVisual, now: number) {
    const frozen = player.state.freezeTimer > 0;
    if (!frozen) {
      if (player.freezeOverlayMesh) {
        player.freezeOverlayMesh.visible = false;
      }
      return;
    }

    this.ensurePlayerFreezeOverlay(player);
    if (!player.freezeOverlayMesh || !player.freezeOverlayTexture) {
      return;
    }

    const freezeFrames = [4, 5, 6, 7];
    const frameIndex = freezeFrames[Math.floor(now / PLAYER_FREEZE_OVERLAY_FRAME_DURATION_MS) % freezeFrames.length];
    this.setSpriteFrameFromTopIndex(
      player.freezeOverlayTexture,
      ANIMATED_PROP_SHEET_COLUMNS,
      ANIMATED_PROP_SHEET_ROWS,
      frameIndex,
    );
    player.freezeOverlayMesh.visible = true;
    player.freezeOverlayMesh.position.set(
      player.mesh.position.x,
      player.mesh.position.y + 4,
      ACTOR_Z + 14,
    );
    player.freezeOverlayMesh.scale.x = player.state.facingRight ? 1 : -1;
  }

  private isAircraftActive(playerState: PlayerState) {
    return playerState.weaponType === 'aircraft' && playerState.aircraftTimer > 0;
  }

  private getJetplanePlatformSurfaces(): MovingPlatformSurface[] {
    return this.cachedJetplanePlatformSurfaces;
  }

  private isPredatorStrikeActive() {
    return this.pausedReason === 'predator' && Boolean(this.predatorSession);
  }

  private isPredatorOwner() {
    return this.isPredatorStrikeActive() && this.predatorSession?.ownerId === this.myId;
  }

  private ensurePredatorOverlay() {
    if (this.predatorReticle) {
      return;
    }

    const reticle = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(PREDATOR_RETICLE_RADIUS - 3, PREDATOR_RETICLE_RADIUS, 48),
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const horizontal = new THREE.Mesh(
      new THREE.PlaneGeometry(PREDATOR_RETICLE_RADIUS * 2.4, 3),
      new THREE.MeshBasicMaterial({
        color: '#fca5a5',
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const vertical = horizontal.clone();
    vertical.rotation.z = Math.PI / 2;
    reticle.add(ring, horizontal, vertical);
    reticle.visible = false;
    this.scene.add(reticle);
    this.predatorReticle = reticle;

    this.predatorTargetMarkers = Array.from({ length: 2 }, () => {
      const marker = this.createPredatorTargetMarker();
      marker.visible = false;
      this.scene.add(marker);
      return marker;
    });
  }

  private createPredatorTargetMarker() {
    const group = new THREE.Group();
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(256, 72),
      new THREE.MeshBasicMaterial({
        color: '#dc2626',
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(252, 260, 96),
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const crossHorizontal = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 4),
      new THREE.MeshBasicMaterial({
        color: '#fecaca',
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const crossVertical = crossHorizontal.clone();
    crossVertical.rotation.z = Math.PI / 2;
    group.add(fill, ring, crossHorizontal, crossVertical);
    return group;
  }

  private updatePredatorOverlay(now: number) {
    this.ensurePredatorOverlay();

    if (!this.predatorSession) {
      if (this.predatorReticle) {
        this.predatorReticle.visible = false;
      }
      this.predatorTargetMarkers.forEach((marker) => {
        marker.visible = false;
      });
      return;
    }

    if (this.predatorReticle) {
      this.predatorReticle.visible = this.predatorSession.phase === 'targeting';
      if (this.predatorReticle.visible) {
        const reticleCursor = this.isLocalSoloTransport()
          ? (this.predatorCursorWorld ?? this.predatorSession.cursorWorld)
          : this.predatorSession.cursorWorld;
        this.predatorReticle.position.set(
          reticleCursor.x,
          -reticleCursor.y,
          AIRSTRIKE_Z + 24
        );
        const pulse = 1 + Math.sin(now * 0.012) * 0.08;
        this.predatorReticle.scale.setScalar(pulse);
      }
    }

    this.predatorTargetMarkers.forEach((marker, index) => {
      const target = this.predatorSession?.targets[index];
      if (!target) {
        marker.visible = false;
        return;
      }

      marker.visible = true;
      marker.position.set(target.x, -target.y, AIRSTRIKE_Z + 12);
      const pulse = 1 + Math.sin(now * 0.008 + index) * 0.04;
      marker.scale.setScalar(pulse);
    });
  }

  private createPredatorExplosionSpriteTexture() {
    return this.createSpriteSheetTexture('predatorExplosionSheet', PREDATOR_EFFECT_SHEET_COLUMNS, PREDATOR_EFFECT_SHEET_ROWS);
  }

  private createPredatorExplosionVisual(explosion: PredatorExplosionState): PredatorExplosionVisual {
    const spriteTexture = this.createPredatorExplosionSpriteTexture();
    const width = explosion.radius * 2.25;
    const height = width / PREDATOR_EFFECT_ASPECT_RATIO;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        map: spriteTexture || null,
        color: spriteTexture ? '#ffffff' : '#ef4444',
        transparent: true,
        opacity: spriteTexture ? 1 : 0.55,
        alphaTest: spriteTexture ? 0.02 : 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    return {
      mesh,
      spriteTexture,
      state: explosion,
      bornAt: performance.now(),
    };
  }

  private updatePredatorExplosionVisuals(now: number) {
    for (const explosion of Object.values(this.predatorExplosions)) {
      const elapsedMs = now - explosion.bornAt;
      const progress = Math.min(1, elapsedMs / Math.max(1, explosion.state.durationMs));
      const material = explosion.mesh.material;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.opacity = progress > 0.82 ? Math.max(0, 1 - (progress - 0.82) / 0.18) : 1;
      }

      explosion.mesh.scale.setScalar(1 + progress * 0.18);
      explosion.mesh.position.z = AIRSTRIKE_Z + 18 + progress * 10;

      if (explosion.spriteTexture) {
        this.updatePredatorExplosionSpriteFrame(explosion.spriteTexture, elapsedMs, explosion.state.durationMs);
      }
    }
  }

  private updatePredatorExplosionSpriteFrame(texture: THREE.Texture, elapsedMs: number, durationMs: number) {
    const maxFrameCount = Math.min(
      PREDATOR_EFFECT_FRAME_COUNT,
      Math.max(1, Math.round(durationMs / PREDATOR_EFFECT_FRAME_DURATION_MS))
    );
    const frameIndex = Math.min(maxFrameCount - 1, Math.floor(elapsedMs / PREDATOR_EFFECT_FRAME_DURATION_MS));
    const column = frameIndex % PREDATOR_EFFECT_SHEET_COLUMNS;
    const rowFromTop = Math.floor(frameIndex / PREDATOR_EFFECT_SHEET_COLUMNS);
    const row = PREDATOR_EFFECT_SHEET_ROWS - 1 - rowFromTop;
    this.setSpriteFrame(texture, PREDATOR_EFFECT_SHEET_COLUMNS, PREDATOR_EFFECT_SHEET_ROWS, column, row);
  }

  private spawnFishImpactEffect(x: number, y: number) {
    if (this.isReducedPerformanceMode()) {
      return;
    }

    const spriteTexture = this.createFishImpactSpriteTexture();
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(76, 76),
      new THREE.MeshBasicMaterial({
        map: spriteTexture || null,
        color: spriteTexture ? '#ffffff' : '#bfdbfe',
        transparent: true,
        opacity: spriteTexture ? 1 : 0.8,
        alphaTest: spriteTexture ? 0.08 : 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.position.set(x, y, PROJECTILE_Z - 2);
    this.scene.add(mesh);
    this.fishImpactEffects.push({
      mesh,
      spriteTexture,
      bornAt: performance.now(),
      durationMs: FISH_IMPACT_DURATION_MS,
    });
  }

  private updateFishImpactEffects(now: number) {
    for (let index = this.fishImpactEffects.length - 1; index >= 0; index -= 1) {
      const effect = this.fishImpactEffects[index];
      const elapsedMs = now - effect.bornAt;
      const progress = Math.min(1, elapsedMs / effect.durationMs);
      const material = effect.mesh.material;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.opacity = progress >= 0.76 ? Math.max(0, 1 - (progress - 0.76) / 0.24) : 1;
      }

      if (effect.spriteTexture) {
        const frames = [
          { column: 0, row: 0 },
          { column: 1, row: 0 },
          { column: 2, row: 0 },
          { column: 3, row: 0 },
          { column: 0, row: 1 },
          { column: 1, row: 1 },
          { column: 2, row: 1 },
          { column: 3, row: 1 },
          { column: 0, row: 2 },
          { column: 1, row: 2 },
          { column: 2, row: 2 },
        ];
        const frameIndex = Math.min(frames.length - 1, Math.floor(elapsedMs / FISH_IMPACT_FRAME_DURATION_MS));
        const frame = frames[frameIndex];
        this.setSpriteFrame(
          effect.spriteTexture,
          FISH_IMPACT_SHEET_COLUMNS,
          FISH_IMPACT_SHEET_ROWS,
          frame.column,
          frame.row,
        );
      }

      if (elapsedMs < effect.durationMs) {
        continue;
      }

      this.scene.remove(effect.mesh);
      effect.spriteTexture?.dispose();
      this.disposeObject3D(effect.mesh);
      this.fishImpactEffects.splice(index, 1);
    }
  }

  private clearFishImpactEffects() {
    for (const effect of this.fishImpactEffects) {
      this.scene.remove(effect.mesh);
      effect.spriteTexture?.dispose();
      this.disposeObject3D(effect.mesh);
    }
    this.fishImpactEffects = [];
  }

  private createGolfLaunchSpriteTexture() {
    return this.createSpriteSheetTexture(
      'golfBallLaunchSheet',
      GOLF_BALL_LAUNCH_SHEET_COLUMNS,
      GOLF_BALL_LAUNCH_SHEET_ROWS,
    );
  }

  private createGolfBallFallbackTexture() {
    if (!this.golfBallFallbackTexture) {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const context = canvas.getContext('2d');
      if (context) {
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#ffffff';
        context.beginPath();
        context.arc(32, 32, 19, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = '#cbd5e1';
        context.lineWidth = 2;
        context.beginPath();
        context.arc(32, 32, 19, 0, Math.PI * 2);
        context.stroke();
        context.fillStyle = '#dbe4ef';
        for (let row = 0; row < 4; row += 1) {
          for (let column = 0; column < 4; column += 1) {
            context.beginPath();
            context.arc(20 + column * 8, 20 + row * 8, 1.5, 0, Math.PI * 2);
            context.fill();
          }
        }
        context.fillStyle = '#ef4444';
        context.fillRect(8, 28, 8, 2);
        context.fillStyle = '#3b82f6';
        context.fillRect(10, 34, 10, 2);
      }

      this.golfBallFallbackTexture = new THREE.CanvasTexture(canvas);
      this.golfBallFallbackTexture.needsUpdate = true;
      this.golfBallFallbackTexture.minFilter = THREE.NearestFilter;
      this.golfBallFallbackTexture.magFilter = THREE.NearestFilter;
      this.golfBallFallbackTexture.generateMipmaps = false;
      this.golfBallFallbackTexture.colorSpace = THREE.SRGBColorSpace;
    }

    const texture = this.golfBallFallbackTexture.clone();
    texture.needsUpdate = true;
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createGolfBallProjectileSpriteTexture() {
    const sheetTexture = this.createSpriteSheetTexture(
      'golfBallProjectileSheet',
      GOLF_BALL_SHEET_COLUMNS,
      GOLF_BALL_SHEET_ROWS,
    );
    if (sheetTexture) {
      this.setSpriteFrameFromTopIndex(sheetTexture, GOLF_BALL_SHEET_COLUMNS, GOLF_BALL_SHEET_ROWS, 0);
      return sheetTexture;
    }

    return this.createGolfBallFallbackTexture();
  }

  private createGolfBallTrailSpriteTexture() {
    return this.createSpriteSheetTexture(
      'golfBallLaunchSheet',
      GOLF_BALL_LAUNCH_SHEET_COLUMNS,
      GOLF_BALL_LAUNCH_SHEET_ROWS,
    );
  }

  private spawnGolfLaunchEffect(player: PlayerVisual) {
    if (this.isReducedPerformanceMode()) {
      return;
    }

    const spriteTexture = this.createGolfLaunchSpriteTexture();
    const facingRight = player.state.facingRight;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(76, 46),
      new THREE.MeshBasicMaterial({
        map: spriteTexture || null,
        color: spriteTexture ? '#ffffff' : '#f8fafc',
        transparent: true,
        opacity: spriteTexture ? 1 : 0.85,
        alphaTest: spriteTexture ? 0.08 : 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.position.set(
      player.mesh.position.x + (facingRight ? 22 : -22),
      player.mesh.position.y + 10,
      PROJECTILE_Z - 1,
    );
    mesh.scale.x = facingRight ? 1 : -1;
    this.scene.add(mesh);
    this.golfLaunchEffects.push({
      mesh,
      spriteTexture,
      bornAt: performance.now(),
      durationMs: GOLF_BALL_LAUNCH_DURATION_MS,
    });
  }

  private updateGolfLaunchEffects(now: number) {
    const frames = [0, 13, 14, 15];
    for (let index = this.golfLaunchEffects.length - 1; index >= 0; index -= 1) {
      const effect = this.golfLaunchEffects[index];
      const elapsedMs = now - effect.bornAt;
      const progress = Math.min(1, elapsedMs / effect.durationMs);
      const material = effect.mesh.material;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.opacity = progress >= 0.7 ? Math.max(0, 1 - (progress - 0.7) / 0.3) : 1;
      }

      if (effect.spriteTexture) {
        const frameIndex = Math.min(
          frames.length - 1,
          Math.floor(elapsedMs / GOLF_BALL_LAUNCH_FRAME_DURATION_MS),
        );
        this.setSpriteFrameFromTopIndex(
          effect.spriteTexture,
          GOLF_BALL_LAUNCH_SHEET_COLUMNS,
          GOLF_BALL_LAUNCH_SHEET_ROWS,
          frames[frameIndex],
        );
      }

      if (elapsedMs < effect.durationMs) {
        continue;
      }

      this.scene.remove(effect.mesh);
      effect.spriteTexture?.dispose();
      this.disposeObject3D(effect.mesh);
      this.golfLaunchEffects.splice(index, 1);
    }
  }

  private clearGolfLaunchEffects() {
    for (const effect of this.golfLaunchEffects) {
      this.scene.remove(effect.mesh);
      effect.spriteTexture?.dispose();
      this.disposeObject3D(effect.mesh);
    }
    this.golfLaunchEffects = [];
  }

  private createSpriteSheetTexture(textureKey: string, columns: number, rows: number) {
    const source = this.getLoadedTexture(textureKey);
    if (!source) {
      return undefined;
    }

    const texture = source.clone();
    texture.needsUpdate = true;
    texture.repeat.set(1 / columns, 1 / rows);
    texture.offset.set(0, 0);
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.userData.spriteSheet = true;
    return texture;
  }

  private setSpriteFrame(texture: THREE.Texture, columns: number, rows: number, column: number, row: number) {
    texture.repeat.set(1 / columns, 1 / rows);
    texture.offset.set(column / columns, row / rows);
  }

  private setSpriteFrameFromTopIndex(texture: THREE.Texture, columns: number, rows: number, frameIndex: number) {
    const safeIndex = Math.max(0, Math.floor(frameIndex));
    const column = safeIndex % columns;
    const rowFromTop = Math.floor(safeIndex / columns);
    const row = rows - 1 - rowFromTop;
    this.setSpriteFrame(texture, columns, rows, column, row);
  }

  private getAnimatedArtPlacementSpec(assetUrl: string) {
    if (!assetUrl.includes('/props/animated/')) {
      return null;
    }

    const frameDurationMs = assetUrl.includes('greenland-ice-trap-sheet.png')
      ? GREENLAND_ICE_TRAP_FRAME_DURATION_MS
      : VENEZUELA_BARRICADE_FRAME_DURATION_MS;

    return {
      columns: ANIMATED_PROP_SHEET_COLUMNS,
      rows: ANIMATED_PROP_SHEET_ROWS,
      frameCount: ANIMATED_PROP_FRAME_COUNT,
      frameDurationMs,
    };
  }

  private createAircraftSpriteTexture() {
    const texture = this.createSpriteSheetTexture('aircraftSheet', AIRCRAFT_SHEET_COLUMNS, AIRCRAFT_SHEET_ROWS);
    if (texture) {
      this.setSpriteFrame(texture, AIRCRAFT_SHEET_COLUMNS, AIRCRAFT_SHEET_ROWS, 1, 0);
    }
    return texture;
  }

  private createTrumpPlayerSpriteTexture() {
    const texture = this.createSpriteSheetTexture('trumpPlayerSheet', TRUMP_PLAYER_SHEET_COLUMNS, TRUMP_PLAYER_SHEET_ROWS);
    if (texture) {
      this.setSpriteFrameFromTopIndex(texture, TRUMP_PLAYER_SHEET_COLUMNS, TRUMP_PLAYER_SHEET_ROWS, 0);
    }
    return texture;
  }

  private updateTrumpPlayerSpriteFrame(texture: THREE.Texture, playerState: PlayerState, now: number, actionAnimationUntil: number) {
    let frameIndex = 0;

    if (playerState.isDead) {
      frameIndex = 7;
    } else if (actionAnimationUntil > now) {
      const elapsed = TRUMP_PLAYER_ATTACK_WINDOW_MS - (actionAnimationUntil - now);
      frameIndex = 8 + Math.min(3, Math.max(0, Math.floor(elapsed / TRUMP_PLAYER_ATTACK_FRAME_DURATION_MS)));
    } else if (!playerState.isGrounded) {
      frameIndex = playerState.velocity.y < 0 ? 4 : 5;
    } else if (Math.abs(playerState.velocity.x) > 18) {
      frameIndex = 12 + Math.floor((now / TRUMP_PLAYER_WALK_FRAME_DURATION_MS) % 4);
    } else if (playerState.health < playerState.maxHealth * 0.32) {
      frameIndex = 6;
    } else {
      frameIndex = Math.floor((now / TRUMP_PLAYER_IDLE_FRAME_DURATION_MS) % 4);
    }

    this.setSpriteFrameFromTopIndex(texture, TRUMP_PLAYER_SHEET_COLUMNS, TRUMP_PLAYER_SHEET_ROWS, frameIndex);
  }

  private createScopedRifleSpriteTexture() {
    return this.createSpriteSheetTexture('scopedRifleSheet', SCOPED_RIFLE_SHEET_COLUMNS, SCOPED_RIFLE_SHEET_ROWS);
  }

  private updateScopedRifleSpriteFrame(texture: THREE.Texture, firing: boolean) {
    const frame = firing
      ? { column: Math.floor((performance.now() / 50) % 4), row: 2 }
      : { column: 0, row: 3 };

    this.setSpriteFrame(texture, SCOPED_RIFLE_SHEET_COLUMNS, SCOPED_RIFLE_SHEET_ROWS, frame.column, frame.row);
  }

  private ensureScopedRifleVisual(player: PlayerVisual) {
    if (player.weapon?.weaponType === 'scopedRifle') {
      return player.weapon;
    }

    const spriteTexture = this.createScopedRifleSpriteTexture();
    if (!spriteTexture) {
      return undefined;
    }

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(SCOPED_RIFLE_WIDTH, SCOPED_RIFLE_HEIGHT),
      new THREE.MeshBasicMaterial({
        map: spriteTexture,
        color: '#ffffff',
        transparent: true,
        alphaTest: 0.45,
        side: THREE.DoubleSide,
      })
    );
    this.scene.add(mesh);
    player.weapon = {
      mesh,
      spriteTexture,
      weaponType: 'scopedRifle',
      flashUntil: 0,
      fadeStartedAt: null,
      renderPosition: {
        x: player.mesh.position.x,
        y: player.mesh.position.y,
      },
      renderRotation: 0,
    };
    return player.weapon;
  }

  private syncScopedRifleVisual(player: PlayerVisual, previousState: PlayerState, nextState: PlayerState) {
    const shouldShowWeapon = nextState.weaponType === 'scopedRifle' && nextState.scopedRifleShotsRemaining > 0;
    const hadWeaponBefore = previousState.weaponType === 'scopedRifle' && previousState.scopedRifleShotsRemaining > 0;
    const shotTriggered = nextState.shootCooldown > previousState.shootCooldown + 0.02;

    if (shouldShowWeapon) {
      const weapon = this.ensureScopedRifleVisual(player);
      if (!weapon) {
        return;
      }

      weapon.fadeStartedAt = null;
      weapon.flashUntil = shotTriggered ? performance.now() + SCOPED_RIFLE_FLASH_DURATION_MS : weapon.flashUntil;
      const material = weapon.mesh.material;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.opacity = 1;
      }
      return;
    }

    if (player.weapon && hadWeaponBefore && player.weapon.fadeStartedAt === null) {
      player.weapon.fadeStartedAt = performance.now();
    }
  }

  private updatePlayerWeaponVisual(player: PlayerVisual, now: number) {
    if (!player.weapon) {
      return;
    }

    const weapon = player.weapon;
    const material = weapon.mesh.material;
    if (!(material instanceof THREE.MeshBasicMaterial)) {
      return;
    }

    const facingRight = player.state.facingRight;
    const targetX = player.mesh.position.x + (facingRight ? 20 : -20);
    const targetY = player.mesh.position.y + 4 - Math.min(2, Math.abs(player.state.velocity.y) * 0.003);
    const targetRotation = facingRight ? -0.02 : 0.02;

    weapon.renderPosition.x += (targetX - weapon.renderPosition.x) * PLAYER_WEAPON_LAG_SMOOTHING;
    weapon.renderPosition.y += (targetY - weapon.renderPosition.y) * PLAYER_WEAPON_LAG_SMOOTHING;
    weapon.renderRotation += (targetRotation - weapon.renderRotation) * PLAYER_WEAPON_LAG_SMOOTHING;

    weapon.mesh.position.x = weapon.renderPosition.x;
    weapon.mesh.position.y = weapon.renderPosition.y;
    weapon.mesh.position.z = ACTOR_Z + 12;
    weapon.mesh.scale.x = facingRight ? 1 : -1;
    weapon.mesh.rotation.z = weapon.renderRotation;

    const isFiring = now < weapon.flashUntil;
    this.updateScopedRifleSpriteFrame(weapon.spriteTexture, isFiring);

    if (weapon.fadeStartedAt !== null) {
      const fadeProgress = Math.min(1, (now - weapon.fadeStartedAt) / SCOPED_RIFLE_FADE_DURATION_MS);
      material.opacity = Math.max(0, 1 - fadeProgress);
      if (fadeProgress >= 1) {
        this.scene.remove(weapon.mesh);
        weapon.spriteTexture.dispose();
        delete player.weapon;
      }
      return;
    }

    material.opacity = 1;
  }

  private getLoadedTexture(key: string) {
    const texture = this.textures[key];
    if (!texture) return undefined;

    const image = texture.image as { width?: number; height?: number } | undefined;
    if (!image?.width || !image?.height) {
      return undefined;
    }

    return texture;
  }

  private createLauncherSpriteTexture(variant: 'standard' | 'fishHatch' = 'standard') {
    const texture = this.createSpriteSheetTexture(
      variant === 'fishHatch' ? 'fishHatchMissileSheet' : 'launcherSheet',
      LAUNCHER_SHEET_COLUMNS,
      LAUNCHER_SHEET_ROWS,
    );
    if (texture) {
      const firstFrame = variant === 'fishHatch' ? 0 : 0;
      this.setSpriteFrameFromTopIndex(texture, LAUNCHER_SHEET_COLUMNS, LAUNCHER_SHEET_ROWS, firstFrame);
    }
    return texture;
  }

  private createFishMissileSpriteTexture() {
    return this.createSpriteSheetTexture(
      'fishHatchMissileSheet',
      FISH_HATCH_MISSILE_SHEET_COLUMNS,
      FISH_HATCH_MISSILE_SHEET_ROWS,
    );
  }

  private createBossSpriteTexture() {
    return this.createSpriteSheetTexture('bossSheet', BOSS_SHEET_COLUMNS, BOSS_SHEET_ROWS);
  }

  private createLevel2BossSpriteTexture() {
    return this.createSpriteSheetTexture('level2BossSheet', BOSS_SHEET_COLUMNS, BOSS_SHEET_ROWS);
  }

  private createBearRiderSpriteTexture() {
    return this.createSpriteSheetTexture('bearRiderSheet', BEAR_RIDER_SHEET_COLUMNS, BEAR_RIDER_SHEET_ROWS);
  }

  private createBossPistolSpriteTexture() {
    return this.createSpriteSheetTexture('bossPistolSheet', BOSS_PISTOL_SHEET_COLUMNS, BOSS_PISTOL_SHEET_ROWS);
  }

  private createBossRocketPodSpriteTexture() {
    return this.createSpriteSheetTexture('bossRocketPodSheet', BOSS_ROCKET_POD_SHEET_COLUMNS, BOSS_ROCKET_POD_SHEET_ROWS);
  }

  private createBossPistolFlashMesh() {
    const group = new THREE.Group();
    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(14, 20),
      new THREE.MeshBasicMaterial({
        color: '#fb923c',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    const core = new THREE.Mesh(
      new THREE.CircleGeometry(7, 16),
      new THREE.MeshBasicMaterial({
        color: '#fff7ed',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    glow.position.x = 8;
    core.position.x = 15;
    glow.position.z = ACTOR_Z + 12;
    core.position.z = ACTOR_Z + 13;
    group.add(glow, core);
    group.visible = false;
    return group;
  }

  private updateBearRiderSpriteFrame(texture: THREE.Texture, enemy: EnemyVisual['state'], now: number) {
    const moving = Math.abs(enemy.velocity?.x ?? 0) > 18;
    const attacking = (enemy.attackCooldown ?? 0) > 1.05;
    const rifleAttackFrames = [
      { column: 2, row: 1 },
      { column: 3, row: 1 },
      { column: 0, row: 2 },
      { column: 1, row: 2 },
    ];
    const lancerAttackFrames = [
      { column: 0, row: 3 },
      { column: 1, row: 3 },
      { column: 2, row: 3 },
      { column: 3, row: 3 },
    ];
    const walkFrames = [
      { column: 0, row: 0 },
      { column: 1, row: 0 },
      { column: 2, row: 0 },
      { column: 3, row: 0 },
    ];
    const idleFrame = enemy.variant === 'lancer'
      ? { column: 0, row: 3 }
      : { column: 0, row: 0 };
    const activeFrames = enemy.variant === 'lancer' ? lancerAttackFrames : rifleAttackFrames;
    const frame =
      attacking
        ? activeFrames[Math.floor((now / 90) % activeFrames.length)]
        : moving
          ? walkFrames[Math.floor((now / BEAR_RIDER_FRAME_DURATION_MS) % walkFrames.length)]
          : idleFrame;

    this.setSpriteFrame(texture, BEAR_RIDER_SHEET_COLUMNS, BEAR_RIDER_SHEET_ROWS, frame.column, frame.row);
  }

  private createBossDesignatorLine() {
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, ACTOR_Z + 9),
      new THREE.Vector3(0, 0, ACTOR_Z + 9),
    ]);
    const material = new THREE.LineBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    line.visible = false;
    return line;
  }

  private createBossDesignatorMarker() {
    const marker = new THREE.Group();
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(BOSS_DESIGNATOR_MARKER_RADIUS - 6, 48),
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(BOSS_DESIGNATOR_MARKER_RADIUS - 2, BOSS_DESIGNATOR_MARKER_RADIUS + 2, 64),
      new THREE.MeshBasicMaterial({
        color: '#f87171',
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
      })
    );
    fill.position.z = ACTOR_Z + 7;
    ring.position.z = ACTOR_Z + 8;
    marker.add(fill, ring);
    marker.visible = false;
    return marker;
  }

  private ensureBossWeaponVisuals(enemyVisual: EnemyVisual) {
    if (
      enemyVisual.bossPistolMesh &&
      enemyVisual.bossRocketPodMesh &&
      enemyVisual.bossPistolFlashMesh &&
      enemyVisual.bossDesignatorLine &&
      enemyVisual.bossDesignatorMarker
    ) {
      return;
    }

    if (!enemyVisual.bossPistolMesh) {
      const pistolTexture = this.createBossPistolSpriteTexture();
      if (pistolTexture) {
        const pistolMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(BOSS_PISTOL_WIDTH, BOSS_PISTOL_HEIGHT),
          new THREE.MeshBasicMaterial({
            map: pistolTexture,
            color: '#ffffff',
            transparent: true,
            alphaTest: 0.35,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
        pistolMesh.renderOrder = 32;
        this.scene.add(pistolMesh);
        enemyVisual.bossPistolMesh = pistolMesh;
        enemyVisual.bossPistolTexture = pistolTexture;
      }
    }

    if (!enemyVisual.bossPistolFlashMesh) {
      const flashMesh = this.createBossPistolFlashMesh();
      this.scene.add(flashMesh);
      enemyVisual.bossPistolFlashMesh = flashMesh;
    }

    if (!enemyVisual.bossRocketPodMesh) {
      const rocketTexture = this.createBossRocketPodSpriteTexture();
      if (rocketTexture) {
        const rocketMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(BOSS_ROCKET_POD_WIDTH, BOSS_ROCKET_POD_HEIGHT),
          new THREE.MeshBasicMaterial({
            map: rocketTexture,
            color: '#ffffff',
            transparent: true,
            alphaTest: 0.35,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
        rocketMesh.renderOrder = 31;
        this.scene.add(rocketMesh);
        enemyVisual.bossRocketPodMesh = rocketMesh;
        enemyVisual.bossRocketPodTexture = rocketTexture;
      }
    }

    if (!enemyVisual.bossDesignatorLine) {
      const line = this.createBossDesignatorLine();
      this.scene.add(line);
      enemyVisual.bossDesignatorLine = line;
    }

    if (!enemyVisual.bossDesignatorMarker) {
      const marker = this.createBossDesignatorMarker();
      this.scene.add(marker);
      enemyVisual.bossDesignatorMarker = marker;
    }
  }

  private updateBossWeaponVisuals(enemyVisual: EnemyVisual, enemyState: EnemyVisual['state'], now: number) {
    if (enemyState.variant === 'arcticInspector') {
      if (enemyVisual.bossPistolMesh) {
        enemyVisual.bossPistolMesh.visible = false;
      }
      if (enemyVisual.bossPistolFlashMesh) {
        enemyVisual.bossPistolFlashMesh.visible = false;
      }
      if (enemyVisual.bossRocketPodMesh) {
        enemyVisual.bossRocketPodMesh.visible = false;
      }
      if (enemyVisual.bossDesignatorLine) {
        enemyVisual.bossDesignatorLine.visible = false;
      }
      if (enemyVisual.bossDesignatorMarker) {
        enemyVisual.bossDesignatorMarker.visible = false;
      }
      return;
    }

    this.ensureBossWeaponVisuals(enemyVisual);

    const facingRight = Boolean(enemyState.facingRight);
    const bossCenterX = enemyVisual.mesh.position.x;
    const bossCenterY = enemyVisual.mesh.position.y;
    const attackStyle = enemyState.attackStyle ?? 'idle';
    const pistolFiring = attackStyle === 'pistol' || now < (enemyVisual.pistolFlashUntil ?? 0);
    const rocketFiring = now < (enemyVisual.rocketFlashUntil ?? 0);
    const designatorActive = attackStyle === 'designator' && Boolean(enemyState.designatorTarget);
    const pistolFlashRatio = pistolFiring ? 0.72 + Math.sin(now / 24) * 0.14 : 0;
    const designatorPulse = 0.92 + Math.sin(now / BOSS_DESIGNATOR_PULSE_MS * Math.PI * 2) * 0.12;
    const pistolHoldX = bossCenterX + (facingRight ? 18 : -18);
    const pistolHoldY = bossCenterY - 8;
    const pistolMuzzleX = bossCenterX + (facingRight ? 30 : -30);
    const pistolMuzzleY = bossCenterY - 8;
    const rocketOriginX = bossCenterX + (facingRight ? -12 : 12);
    const rocketOriginY = bossCenterY + 4;

    if (enemyVisual.bossPistolMesh && enemyVisual.bossPistolTexture) {
      this.updateBossPistolSpriteFrame(enemyVisual.bossPistolTexture, pistolFiring);
      enemyVisual.bossPistolMesh.position.x = pistolHoldX;
      enemyVisual.bossPistolMesh.position.y = pistolHoldY;
      enemyVisual.bossPistolMesh.position.z = ACTOR_Z + 4;
      enemyVisual.bossPistolMesh.scale.x = facingRight ? 1 : -1;
      enemyVisual.bossPistolMesh.rotation.z = pistolFiring
        ? (facingRight ? -0.16 : 0.16)
        : (facingRight ? -0.11 : 0.11);
      enemyVisual.bossPistolMesh.visible = true;
    }

    if (enemyVisual.bossPistolFlashMesh) {
      const children = enemyVisual.bossPistolFlashMesh.children;
      const glowMaterial = (children[0] as THREE.Mesh | undefined)?.material;
      const coreMaterial = (children[1] as THREE.Mesh | undefined)?.material;
      enemyVisual.bossPistolFlashMesh.position.set(pistolMuzzleX, pistolMuzzleY, ACTOR_Z + 12);
      enemyVisual.bossPistolFlashMesh.scale.set(facingRight ? 1 : -1, 1, 1);
      enemyVisual.bossPistolFlashMesh.rotation.z = facingRight ? -0.14 : 0.14;
      enemyVisual.bossPistolFlashMesh.visible = pistolFiring;
      if (glowMaterial instanceof THREE.MeshBasicMaterial) {
        glowMaterial.opacity = pistolFlashRatio * 0.52;
      }
      if (coreMaterial instanceof THREE.MeshBasicMaterial) {
        coreMaterial.opacity = pistolFlashRatio * 0.94;
      }
    }

    if (enemyVisual.bossRocketPodMesh && enemyVisual.bossRocketPodTexture) {
      this.updateBossRocketPodSpriteFrame(
        enemyVisual.bossRocketPodTexture,
        designatorActive ? 'designator' : rocketFiring ? 'firing' : 'idle',
      );
      enemyVisual.bossRocketPodMesh.position.x = bossCenterX + (facingRight ? -12 : 12);
      enemyVisual.bossRocketPodMesh.position.y = bossCenterY + 4;
      enemyVisual.bossRocketPodMesh.position.z = ACTOR_Z + 3;
      enemyVisual.bossRocketPodMesh.scale.x = facingRight ? 1 : -1;
      enemyVisual.bossRocketPodMesh.rotation.z =
        designatorActive
          ? facingRight ? 0.04 : -0.04
          : rocketFiring
            ? facingRight ? 0.02 : -0.02
            : 0;
      enemyVisual.bossRocketPodMesh.visible = true;
    }

    if (enemyVisual.bossDesignatorLine && enemyVisual.bossDesignatorMarker) {
      const target = enemyState.designatorTarget;
      const showMarker = Boolean(designatorActive && target);
      enemyVisual.bossDesignatorLine.visible = showMarker;
      enemyVisual.bossDesignatorMarker.visible = showMarker;

      if (showMarker && target) {
        enemyVisual.bossDesignatorMarker.position.set(target.x, -target.y, ACTOR_Z + 7);
        enemyVisual.bossDesignatorMarker.scale.setScalar(designatorPulse);

        const markerChildren = enemyVisual.bossDesignatorMarker.children;
        const fillMaterial = (markerChildren[0] as THREE.Mesh | undefined)?.material;
        const ringMaterial = (markerChildren[1] as THREE.Mesh | undefined)?.material;
        if (fillMaterial instanceof THREE.MeshBasicMaterial) {
          fillMaterial.opacity = 0.1 + Math.max(0, Math.sin(now / 110)) * 0.1;
        }
        if (ringMaterial instanceof THREE.MeshBasicMaterial) {
          ringMaterial.opacity = 0.72 + Math.max(0, Math.sin(now / 92)) * 0.24;
        }

        const lineGeometry = enemyVisual.bossDesignatorLine.geometry;
        lineGeometry.setFromPoints([
          new THREE.Vector3(rocketOriginX, rocketOriginY, ACTOR_Z + 9),
          new THREE.Vector3(target.x, -target.y, ACTOR_Z + 9),
        ]);
      }
    }
  }

  private createJetMissileSpriteTexture() {
    return this.createSpriteSheetTexture('jetMissileSheet', JET_MISSILE_SHEET_COLUMNS, JET_MISSILE_SHEET_ROWS);
  }

  private createFishBulletSpriteTexture() {
    return this.createSpriteSheetTexture(
      'fishBulletSheet',
      FISH_BULLET_SHEET_COLUMNS,
      FISH_BULLET_SHEET_ROWS,
    );
  }

  private createPretzelBombSpriteTexture() {
    return this.createSpriteSheetTexture(
      'pretzelBombSheet',
      PRETZEL_BOMB_SHEET_COLUMNS,
      PRETZEL_BOMB_SHEET_ROWS,
    );
  }

  private updateGolfBallProjectileSpriteFrame(texture: THREE.Texture, elapsedMs: number) {
    if (!texture.userData?.spriteSheet) {
      return;
    }

    const travelFrames = [0, 1, 2, 3, 4, 5, 6, 7];
    const frameIndex = Math.floor(elapsedMs / GOLF_BALL_FRAME_DURATION_MS) % travelFrames.length;
    this.setSpriteFrameFromTopIndex(
      texture,
      GOLF_BALL_SHEET_COLUMNS,
      GOLF_BALL_SHEET_ROWS,
      travelFrames[frameIndex],
    );
  }

  private updateGolfBallTrailSpriteFrame(texture: THREE.Texture, elapsedMs: number) {
    const trailFrames = [13, 14, 15];
    const frameIndex = Math.floor(elapsedMs / GOLF_BALL_LAUNCH_FRAME_DURATION_MS) % trailFrames.length;
    this.setSpriteFrameFromTopIndex(
      texture,
      GOLF_BALL_LAUNCH_SHEET_COLUMNS,
      GOLF_BALL_LAUNCH_SHEET_ROWS,
      trailFrames[frameIndex],
    );
  }

  private createFishImpactSpriteTexture() {
    return this.createSpriteSheetTexture(
      'fishImpactSheet',
      FISH_IMPACT_SHEET_COLUMNS,
      FISH_IMPACT_SHEET_ROWS,
    );
  }

  private createAircraftMissileSpriteTexture() {
    return this.createSpriteSheetTexture('aircraftMissileSheet', AIRCRAFT_MISSILE_SHEET_COLUMNS, AIRCRAFT_MISSILE_SHEET_ROWS);
  }

  private createAircraftBulletSpriteTexture() {
    return this.createSpriteSheetTexture('aircraftBulletSheet', AIRCRAFT_BULLET_SHEET_COLUMNS, AIRCRAFT_BULLET_SHEET_ROWS);
  }

  private updatePretzelBombSpriteFrame(texture: THREE.Texture, elapsedMs: number, bulletState?: BulletState) {
    if (!texture.userData?.spriteSheet) {
      return;
    }

    let frameIndex = PRETZEL_BOMB_FUSE_FRAME_INDEX;
    if (bulletState?.pretzelDetonating) {
      const detonationElapsedMs = (bulletState.pretzelDetonationElapsed ?? 0) * 1000;
      frameIndex = Math.min(
        PRETZEL_BOMB_SHEET_COLUMNS * PRETZEL_BOMB_SHEET_ROWS - 1,
        Math.floor(detonationElapsedMs / PRETZEL_BOMB_FRAME_DURATION_MS),
      );
    } else if (!bulletState?.pretzelLanded) {
      const airborneFrames = Array.from({ length: Math.min(4, PRETZEL_BOMB_EXPLOSION_START_FRAME_INDEX) }, (_, index) => index);
      frameIndex = airborneFrames[Math.floor(elapsedMs / PRETZEL_BOMB_FRAME_DURATION_MS) % airborneFrames.length];
    }
    this.setSpriteFrameFromTopIndex(
      texture,
      PRETZEL_BOMB_SHEET_COLUMNS,
      PRETZEL_BOMB_SHEET_ROWS,
      frameIndex,
      );
  }

  private updateLauncherSpriteFrame(
    texture: THREE.Texture,
    attackCooldown: number,
    variant: 'standard' | 'fishHatch' = 'standard',
  ) {
    const frames = variant === 'fishHatch' ? [0, 2, 3] : [0, 1, 2];
    let frameIndex = frames[0];

    if (attackCooldown < LAUNCHER_ACTIVE_FRAME_WINDOW) {
      const progress = 1 - Math.max(0, attackCooldown) / LAUNCHER_ACTIVE_FRAME_WINDOW;
      frameIndex = frames[Math.min(frames.length - 1, Math.floor(progress * frames.length))];
    }

    this.setSpriteFrameFromTopIndex(texture, LAUNCHER_SHEET_COLUMNS, LAUNCHER_SHEET_ROWS, frameIndex);
  }

  private updateBossSpriteFrame(texture: THREE.Texture, enemy: EnemyVisual['state'], now: number) {
    const baseFrame = Math.floor(now / BOSS_FRAME_DURATION_MS) % BOSS_SHEET_COLUMNS;
    const movementMagnitude = Math.abs(enemy.velocity?.x ?? 0) + Math.abs(enemy.velocity?.y ?? 0);
    const attackStyle = enemy.attackStyle ?? 'idle';
    const isAttacking =
      attackStyle === 'pistol' ||
      attackStyle === 'designator' ||
      attackStyle === 'barrage' ||
      (enemy.attackCooldown ?? 999) < 0.95 ||
      (enemy.abilityCooldown ?? 999) < 0.95;
    const isDesperate = (enemy.phase ?? 1) >= 3 || (enemy.life ?? enemy.maxLife ?? 0) / Math.max(1, enemy.maxLife ?? 1) < 0.35;
    const row =
      attackStyle === 'designator'
        ? 1
        : attackStyle === 'pistol' || attackStyle === 'barrage'
          ? 2
          : isAttacking
        ? 1
        : movementMagnitude > 120
          ? 2
          : isDesperate
            ? 0
            : 3;

    this.setSpriteFrame(texture, BOSS_SHEET_COLUMNS, BOSS_SHEET_ROWS, baseFrame, row);
  }

  private updateBossPistolSpriteFrame(texture: THREE.Texture, firing: boolean) {
    const frame = firing
      ? { column: Math.floor((performance.now() / 50) % 3), row: 1 }
      : { column: 0, row: 0 };
    this.setSpriteFrame(texture, BOSS_PISTOL_SHEET_COLUMNS, BOSS_PISTOL_SHEET_ROWS, frame.column, frame.row);
  }

  private updateBossRocketPodSpriteFrame(
    texture: THREE.Texture,
    mode: 'idle' | 'designator' | 'firing',
  ) {
    const frame =
      mode === 'firing'
        ? { column: Math.floor((performance.now() / 90) % 4), row: 2 }
        : mode === 'designator'
          ? { column: Math.floor((performance.now() / 120) % 4), row: 1 }
          : { column: 0, row: 0 };
    this.setSpriteFrame(texture, BOSS_ROCKET_POD_SHEET_COLUMNS, BOSS_ROCKET_POD_SHEET_ROWS, frame.column, frame.row);
  }

  private updateJetMissileSpriteFrame(texture: THREE.Texture, elapsedMs: number) {
    const flightFrames = [
      { column: 0, row: 3 },
      { column: 1, row: 3 },
      { column: 2, row: 3 },
      { column: 3, row: 3 },
      { column: 0, row: 2 },
      { column: 1, row: 2 },
      { column: 2, row: 2 },
      { column: 3, row: 2 },
      { column: 0, row: 1 },
      { column: 1, row: 1 },
      { column: 2, row: 1 },
      { column: 3, row: 1 },
      { column: 0, row: 0 },
      { column: 1, row: 0 },
      { column: 2, row: 0 },
    ];
    const frameIndex = Math.floor(elapsedMs / JET_MISSILE_FRAME_DURATION_MS) % flightFrames.length;
    const frame = flightFrames[frameIndex];
    this.setSpriteFrame(texture, JET_MISSILE_SHEET_COLUMNS, JET_MISSILE_SHEET_ROWS, frame.column, frame.row);
  }

  private updateFishMissileSpriteFrame(texture: THREE.Texture, elapsedMs: number, launchDelayMs: number) {
    const flightFrames = [
      { column: 0, row: 1 },
      { column: 1, row: 1 },
      { column: 2, row: 1 },
      { column: 3, row: 1 },
    ];

    const sequenceElapsed = Math.max(0, elapsedMs - launchDelayMs);
    const frameIndex = Math.floor(sequenceElapsed / FISH_MISSILE_FRAME_DURATION_MS) % flightFrames.length;
    const frames = flightFrames;
    const frame = frames[frameIndex];
    this.setSpriteFrame(
      texture,
      FISH_HATCH_MISSILE_SHEET_COLUMNS,
      FISH_HATCH_MISSILE_SHEET_ROWS,
      frame.column,
      frame.row,
    );
  }

  private updateFishMiniMissileSpriteFrame(texture: THREE.Texture, elapsedMs: number) {
    const splitFrames = [
      { column: 1, row: 0 },
      { column: 2, row: 0 },
      { column: 3, row: 0 },
    ];
    const frameIndex = Math.floor(elapsedMs / FISH_MINI_MISSILE_FRAME_DURATION_MS) % splitFrames.length;
    const frame = splitFrames[frameIndex];
    this.setSpriteFrame(
      texture,
      FISH_HATCH_MISSILE_SHEET_COLUMNS,
      FISH_HATCH_MISSILE_SHEET_ROWS,
      frame.column,
      frame.row,
    );
  }

  private updateFishBulletSpriteFrame(texture: THREE.Texture, elapsedMs: number) {
    const travelFrames = [
      { column: 0, row: 0 },
      { column: 1, row: 0 },
      { column: 2, row: 0 },
      { column: 1, row: 1 },
      { column: 3, row: 1 },
      { column: 2, row: 2 },
      { column: 3, row: 2 },
    ];
    const frameIndex = Math.floor(elapsedMs / FISH_BULLET_FRAME_DURATION_MS) % travelFrames.length;
    const frame = travelFrames[frameIndex];
    this.setSpriteFrame(
      texture,
      FISH_BULLET_SHEET_COLUMNS,
      FISH_BULLET_SHEET_ROWS,
      frame.column,
      frame.row,
    );
  }

  private updateAircraftSpriteFrame(texture: THREE.Texture, velocity: PlayerState['velocity']) {
    const frame =
      velocity.y < -90
        ? { column: 1, row: 1 }
        : velocity.y > 90
          ? { column: 1, row: 3 }
          : { column: 1, row: 0 };

    this.setSpriteFrame(texture, AIRCRAFT_SHEET_COLUMNS, AIRCRAFT_SHEET_ROWS, frame.column, frame.row);
  }

  private updateAircraftMissileSpriteFrame(texture: THREE.Texture, elapsedMs: number) {
    const flightFrames = [
      { column: 1, row: 0 },
      { column: 2, row: 0 },
      { column: 3, row: 0 },
      { column: 0, row: 1 },
      { column: 1, row: 1 },
      { column: 2, row: 1 },
      { column: 3, row: 1 },
      { column: 0, row: 2 },
      { column: 1, row: 2 },
      { column: 0, row: 3 },
    ];
    const frameIndex = Math.floor(elapsedMs / AIRCRAFT_MISSILE_FRAME_DURATION_MS) % flightFrames.length;
    const frame = flightFrames[frameIndex];
    this.setSpriteFrame(texture, AIRCRAFT_MISSILE_SHEET_COLUMNS, AIRCRAFT_MISSILE_SHEET_ROWS, frame.column, frame.row);
  }

  private updateAircraftBulletSpriteFrame(texture: THREE.Texture, elapsedMs: number) {
    const flightFrames = [
      { column: 1, row: 0 },
      { column: 2, row: 0 },
      { column: 3, row: 0 },
      { column: 0, row: 1 },
      { column: 1, row: 1 },
      { column: 2, row: 1 },
      { column: 3, row: 1 },
      { column: 0, row: 2 },
      { column: 1, row: 2 },
      { column: 2, row: 2 },
      { column: 3, row: 2 },
      { column: 0, row: 3 },
      { column: 1, row: 3 },
      { column: 2, row: 3 },
      { column: 3, row: 3 },
    ];
    const frameIndex = Math.floor(elapsedMs / AIRCRAFT_BULLET_FRAME_DURATION_MS) % flightFrames.length;
    const frame = flightFrames[frameIndex];
    this.setSpriteFrame(texture, AIRCRAFT_BULLET_SHEET_COLUMNS, AIRCRAFT_BULLET_SHEET_ROWS, frame.column, frame.row);
  }

  private createProjectileVisualParts(projectileSkin: ProjectileSkin, type: BulletState['type']) {
    let geometry: THREE.BufferGeometry;
    let material: THREE.Material;
    let spriteTexture: THREE.Texture | undefined;

    if (type === 'rocket') {
      geometry = new THREE.PlaneGeometry(
        projectileSkin === 'aircraftMissile'
          ? 42
          : projectileSkin === 'fishMissile'
            ? 84
            : projectileSkin === 'fishMiniMissile'
              ? 52
              : projectileSkin === 'pretzelBomb'
                ? PRETZEL_BOMB_RENDER_SIZE
                : 32,
        projectileSkin === 'aircraftMissile'
          ? 42
          : projectileSkin === 'fishMissile'
            ? 84
            : projectileSkin === 'fishMiniMissile'
              ? 52
              : projectileSkin === 'pretzelBomb'
                ? PRETZEL_BOMB_RENDER_SIZE
                : 64,
      );
      if (projectileSkin === 'guidedRocket') {
        spriteTexture = this.createJetMissileSpriteTexture();
      } else if (projectileSkin === 'pretzelBomb') {
        spriteTexture = this.createPretzelBombSpriteTexture();
      } else if (projectileSkin === 'aircraftMissile') {
        spriteTexture = this.createAircraftMissileSpriteTexture();
      } else if (projectileSkin === 'fishMissile' || projectileSkin === 'fishMiniMissile') {
        spriteTexture = this.createFishMissileSpriteTexture();
      }
      material = new THREE.MeshBasicMaterial({
        map: spriteTexture || null,
        color: spriteTexture ? '#ffffff' : '#f8fafc',
        transparent: true,
        alphaTest: spriteTexture ? 0.5 : 0,
        side: THREE.DoubleSide,
      });
      return { geometry, material, spriteTexture };
    }

    if (projectileSkin === 'aircraftBullet') {
      geometry = new THREE.PlaneGeometry(30, 30);
      spriteTexture = this.createAircraftBulletSpriteTexture();
      material = new THREE.MeshBasicMaterial({
        map: spriteTexture || null,
        color: spriteTexture ? '#ffffff' : '#f8fafc',
        transparent: true,
        alphaTest: spriteTexture ? 0.45 : 0,
        side: THREE.DoubleSide,
      });
      return { geometry, material, spriteTexture };
    }

    if (projectileSkin === 'fishBullet') {
      geometry = new THREE.PlaneGeometry(FISH_BULLET_RENDER_SIZE, FISH_BULLET_RENDER_SIZE);
      spriteTexture = this.createFishBulletSpriteTexture();
      material = new THREE.MeshBasicMaterial({
        map: spriteTexture || null,
        color: spriteTexture ? '#ffffff' : '#e0f2fe',
        transparent: true,
        alphaTest: spriteTexture ? 0.06 : 0,
        side: THREE.DoubleSide,
      });
      return { geometry, material, spriteTexture };
    }

    if (projectileSkin === 'golfBall') {
      geometry = new THREE.PlaneGeometry(GOLF_BALL_RENDER_SIZE, GOLF_BALL_RENDER_SIZE);
      spriteTexture = this.createGolfBallProjectileSpriteTexture();
      material = new THREE.MeshBasicMaterial({
        map: spriteTexture || null,
        color: '#ffffff',
        transparent: true,
        alphaTest: spriteTexture ? 0.08 : 0,
        side: THREE.DoubleSide,
      });
      return { geometry, material, spriteTexture };
    }

    geometry = new THREE.SphereGeometry(4, 8, 8);
    material = new THREE.MeshBasicMaterial({ color: 0xffff00 });
    return { geometry, material, spriteTexture };
  }

  private ensureProjectileTexture(bullet: BulletVisual, type?: BulletState['type']) {
    if (bullet.projectileSkin === 'default') {
      return;
    }

    if (bullet.spriteTexture) {
      return;
    }

    let texture: THREE.Texture | undefined;
    if (bullet.projectileSkin === 'guidedRocket') {
      texture = this.createJetMissileSpriteTexture();
    } else if (bullet.projectileSkin === 'pretzelBomb') {
      texture = this.createPretzelBombSpriteTexture();
    } else if (bullet.projectileSkin === 'aircraftMissile') {
      texture = this.createAircraftMissileSpriteTexture();
    } else if (bullet.projectileSkin === 'aircraftBullet') {
      texture = this.createAircraftBulletSpriteTexture();
    } else if (bullet.projectileSkin === 'golfBall') {
      texture = this.createGolfBallProjectileSpriteTexture();
    } else if (bullet.projectileSkin === 'fishBullet') {
      texture = this.createFishBulletSpriteTexture();
    } else if (bullet.projectileSkin === 'fishMissile' || bullet.projectileSkin === 'fishMiniMissile') {
      texture = this.createFishMissileSpriteTexture();
    }

    if (!texture) {
      return;
    }

    const material = bullet.mesh.material;
    if (!(material instanceof THREE.MeshBasicMaterial)) {
      return;
    }

    material.map = texture;
    material.color.set('#ffffff');
    material.transparent = true;
    material.alphaTest =
      bullet.projectileSkin === 'fishBullet'
        ? 0.06
        : bullet.projectileSkin === 'golfBall'
          ? 0.08
          : 0.45;
    material.needsUpdate = true;
    bullet.spriteTexture = texture;

    if (bullet.projectileSkin === 'aircraftBullet' && type !== 'rocket') {
      const replacement = new THREE.PlaneGeometry(30, 30);
      bullet.mesh.geometry.dispose();
      bullet.mesh.geometry = replacement;
    } else if (bullet.projectileSkin === 'golfBall' && type !== 'rocket') {
      const replacement = new THREE.PlaneGeometry(GOLF_BALL_RENDER_SIZE, GOLF_BALL_RENDER_SIZE);
      bullet.mesh.geometry.dispose();
      bullet.mesh.geometry = replacement;
    } else if (bullet.projectileSkin === 'fishBullet' && type !== 'rocket') {
      const replacement = new THREE.PlaneGeometry(FISH_BULLET_RENDER_SIZE, FISH_BULLET_RENDER_SIZE);
      bullet.mesh.geometry.dispose();
      bullet.mesh.geometry = replacement;
    } else if (bullet.projectileSkin === 'fishMissile' && type === 'rocket') {
      const replacement = new THREE.PlaneGeometry(84, 84);
      bullet.mesh.geometry.dispose();
      bullet.mesh.geometry = replacement;
    } else if (bullet.projectileSkin === 'fishMiniMissile' && type === 'rocket') {
      const replacement = new THREE.PlaneGeometry(52, 52);
      bullet.mesh.geometry.dispose();
      bullet.mesh.geometry = replacement;
    } else if (bullet.projectileSkin === 'pretzelBomb' && type === 'rocket') {
      const replacement = new THREE.PlaneGeometry(PRETZEL_BOMB_RENDER_SIZE, PRETZEL_BOMB_RENDER_SIZE);
      bullet.mesh.geometry.dispose();
      bullet.mesh.geometry = replacement;
    }
  }

  private updateProjectileAnimation(bullet: BulletVisual, bulletState: BulletState | undefined, now: number) {
    if (!bullet.spriteTexture) {
      return;
    }

    const elapsed = now - bullet.bornAt;
    if (bullet.projectileSkin === 'guidedRocket') {
      this.updateJetMissileSpriteFrame(bullet.spriteTexture, elapsed);
    } else if (bullet.projectileSkin === 'pretzelBomb') {
      this.updatePretzelBombSpriteFrame(bullet.spriteTexture, elapsed, bulletState);
    } else if (bullet.projectileSkin === 'aircraftMissile') {
      this.updateAircraftMissileSpriteFrame(bullet.spriteTexture, elapsed);
    } else if (bullet.projectileSkin === 'aircraftBullet') {
      this.updateAircraftBulletSpriteFrame(bullet.spriteTexture, elapsed);
    } else if (bullet.projectileSkin === 'golfBall') {
      this.updateGolfBallProjectileSpriteFrame(bullet.spriteTexture, elapsed);
    } else if (bullet.projectileSkin === 'fishBullet') {
      this.updateFishBulletSpriteFrame(bullet.spriteTexture, elapsed);
    } else if (bullet.projectileSkin === 'fishMissile') {
      this.updateFishMissileSpriteFrame(
        bullet.spriteTexture,
        elapsed,
        bullet.launchDelayMs ?? Math.max(0, (bulletState?.launchDelay ?? 0) * 1000),
      );
    } else if (bullet.projectileSkin === 'fishMiniMissile') {
      this.updateFishMiniMissileSpriteFrame(bullet.spriteTexture, elapsed);
    }
  }

  private updateProjectileVisual(bulletVisual: BulletVisual, bulletState: BulletState, now: number) {
    this.ensureProjectileTexture(bulletVisual, bulletState.type);
    this.updateProjectileAnimation(bulletVisual, bulletState, now);
    const fishMissileHidden = bulletVisual.projectileSkin === 'fishMissile' && (bulletState.launchDelay ?? 0) > 0;
    bulletVisual.mesh.visible = !fishMissileHidden;
    if (bulletVisual.trailMesh) {
      bulletVisual.trailMesh.visible = !fishMissileHidden;
    }

    const travelAngle = Math.atan2(-bulletState.velocity.y, bulletState.velocity.x);

    if (bulletState.type === 'rocket') {
      bulletVisual.mesh.rotation.z =
        bulletVisual.projectileSkin === 'guidedRocket'
          ? travelAngle - Math.PI / 2
          : bulletVisual.projectileSkin === 'pretzelBomb'
            ? bulletState.pretzelLanded
              ? 0
              : travelAngle + Math.PI / 2
          : bulletVisual.projectileSkin === 'fishMissile' && (bulletState.launchDelay ?? 0) > 0
            ? 0
          : travelAngle;
      return;
    }

    if (
      bulletVisual.projectileSkin === 'aircraftBullet' ||
      bulletVisual.projectileSkin === 'fishBullet' ||
      bulletVisual.projectileSkin === 'golfBall'
    ) {
      const projectileRotation =
        bulletVisual.projectileSkin === 'aircraftBullet' && bulletState.isEnemy
          ? travelAngle - Math.PI / 2
          : bulletVisual.projectileSkin === 'golfBall'
            ? travelAngle + (now - bulletVisual.bornAt) * 0.03
            : travelAngle;
      bulletVisual.mesh.rotation.z = projectileRotation;

      if (bulletVisual.projectileSkin === 'golfBall' && bulletVisual.trailMesh) {
        const trailOffset = 20;
        bulletVisual.trailMesh.position.x = bulletState.position.x - Math.cos(travelAngle) * trailOffset;
        bulletVisual.trailMesh.position.y = -bulletState.position.y + Math.sin(travelAngle) * trailOffset;
        bulletVisual.trailMesh.position.z = PROJECTILE_Z - 1;
        bulletVisual.trailMesh.rotation.z = travelAngle;
        if (bulletVisual.trailTexture) {
          this.updateGolfBallTrailSpriteFrame(bulletVisual.trailTexture, now - bulletVisual.bornAt);
        }
      }
    }
  }

  private createAircraftFlareMesh() {
    const mesh = new THREE.Mesh(
      new THREE.CircleGeometry(12, 20),
      new THREE.MeshBasicMaterial({
        color: '#fb923c',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    mesh.visible = false;
    return mesh;
  }

  private updateAircraftFlare(player: PlayerVisual, now: number) {
    const flare = player.aircraftFlare;
    if (!flare) {
      return;
    }

    const material = flare.material;
    if (!(material instanceof THREE.MeshBasicMaterial) || !player.flashUntil || now > player.flashUntil) {
      this.hideAircraftFlare(player);
      return;
    }

    const facingRight = player.state.facingRight;
    flare.visible = true;
    flare.position.set(
      player.mesh.position.x + (facingRight ? -46 : 46),
      player.mesh.position.y + 2,
      ACTOR_Z + 12
    );
    flare.scale.set(facingRight ? -1.35 : 1.35, 0.82, 1);
    flare.rotation.z = facingRight ? -Math.PI / 2 : Math.PI / 2;
    material.opacity = 0.72 * Math.max(0.12, (player.flashUntil - now) / AIRCRAFT_FLASH_DURATION_MS);
  }

  private hideAircraftFlare(player: PlayerVisual) {
    const flare = player.aircraftFlare;
    if (!flare) {
      return;
    }

    flare.visible = false;
    const material = flare.material;
    if (material instanceof THREE.MeshBasicMaterial) {
      material.opacity = 0;
    }
  }

  private syncLocalHudState(playerState: PlayerState) {
    if (this.onHealthUpdate) {
      this.onHealthUpdate(playerState.health, playerState.maxHealth);
    }
    if (this.onAirstrikeChargesUpdate) {
      this.onAirstrikeChargesUpdate(playerState.airstrikeCharges);
    }
    if (this.onPredatorStrikeChargesUpdate) {
      this.onPredatorStrikeChargesUpdate(playerState.predatorStrikeCharges);
    }
    if (this.onRapidFireStatusUpdate) {
      this.onRapidFireStatusUpdate(playerState.fireRateBuffTimer);
    }
    if (this.onScopedRifleAmmoUpdate) {
      this.onScopedRifleAmmoUpdate(playerState.scopedRifleShotsRemaining);
    }
    if (this.onAircraftStatusUpdate) {
      this.onAircraftStatusUpdate(
        this.isAircraftActive(playerState)
          ? {
              remainingSeconds: playerState.aircraftTimer,
              missileCooldown: playerState.aircraftMissileCooldown,
            }
          : null
      );
    }
    this.updatePredatorStatus();
  }

  private maybePlayPlayerWeaponShot(previousState: PlayerState, nextState: PlayerState) {
    const shotTriggered = nextState.shootCooldown > previousState.shootCooldown + 0.02;
    if (!shotTriggered || nextState.isDead) {
      return;
    }

    const firedScopedRifle =
      (nextState.weaponType === 'scopedRifle' && nextState.scopedRifleShotsRemaining > 0) ||
      (previousState.weaponType === 'scopedRifle' && previousState.scopedRifleShotsRemaining > 0);
    const firedAircraftCannon =
      (nextState.weaponType === 'aircraft' && nextState.aircraftTimer > 0) ||
      (previousState.weaponType === 'aircraft' && previousState.aircraftTimer > 0);

    if (firedScopedRifle) {
      this.playSoundEffectFromPool(this.scopedRifleShotSounds);
      return;
    }

    if (firedAircraftCannon) {
      this.playSoundEffectFromPool(this.aircraftCannonShotSounds);
      return;
    }

    this.playSoundEffectFromPool(this.regularShotSounds);
    const playerVisual = this.players[nextState.id];
    if (playerVisual?.playerSpriteTexture && nextState.characterType === 'iranrunner') {
      playerVisual.actionAnimationUntil = performance.now() + TRUMP_PLAYER_ATTACK_WINDOW_MS;
    }
    if (playerVisual) {
      this.spawnGolfLaunchEffect(playerVisual);
    }
  }

  private createAudioElement(src: string, options?: AudioElementOptions) {
    const audio = new Audio(src);
    audio.preload = options?.preload ?? 'metadata';
    audio.loop = options?.loop ?? false;
    return audio;
  }

  private createAudioPool(src: string, size: number, options?: AudioElementOptions): AudioPool {
    return Array.from({ length: size }, () => this.createAudioElement(src, options));
  }

  private applyAudioSettings() {
    for (const audio of this.getVoiceLines()) {
      audio.volume = Math.min(1, this.volume * VOICE_LINE_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of [this.playerJumpSound, this.playerDashSound]) {
      audio.volume = Math.min(1, this.volume * SOUND_EFFECT_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.scopedRifleShotSounds) {
      audio.volume = Math.min(1, this.volume * SCOPED_RIFLE_SHOT_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.aircraftCannonShotSounds) {
      audio.volume = Math.min(1, this.volume * AIRCRAFT_CANNON_SHOT_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.regularShotSounds) {
      audio.volume = Math.min(1, this.volume * REGULAR_SHOT_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.missileLaunchSounds) {
      audio.volume = Math.min(1, this.volume * MISSILE_LAUNCH_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.fishMissileFlightSounds) {
      audio.volume = Math.min(1, this.volume * FISH_MISSILE_FLIGHT_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.fishProjectileHitSounds) {
      audio.volume = Math.min(1, this.volume * SOUND_EFFECT_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.trapExplosionSounds) {
      audio.volume = Math.min(1, this.volume * SOUND_EFFECT_VOLUME_MULTIPLIER * 0.85);
      audio.muted = this.isMuted;
    }
    for (const audio of this.iceTrapFreezeSounds) {
      audio.volume = Math.min(1, this.volume * SOUND_EFFECT_VOLUME_MULTIPLIER * 0.92);
      audio.muted = this.isMuted;
    }
    for (const audio of this.trumpCoinGlistenSounds) {
      audio.volume = Math.min(1, this.volume * TRUMP_COIN_GLISTEN_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.trumpCoinPickupSounds) {
      audio.volume = Math.min(1, this.volume * TRUMP_COIN_PICKUP_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
    for (const audio of this.getMusicTracks()) {
      audio.volume = Math.min(1, this.volume * LEVEL_MUSIC_VOLUME_MULTIPLIER);
      audio.muted = this.isMuted;
    }
  }

  private syncBossVoiceState(serverEnemies: Record<string, any>) {
    const bossEntry = Object.values(serverEnemies).find((enemy: any) => enemy.type === 'boss') as {
      id: string;
      life: number;
      maxLife: number;
      phase?: number;
    } | undefined;

    if (!bossEntry) {
      this.currentBossId = null;
      if (this.onBossHealthUpdate) {
        this.onBossHealthUpdate(null);
      }
      this.syncLevelMusicPlayback();
      return;
    }

    this.hasLevel1BossEncounterStarted = true;
    if (this.onBossHealthUpdate) {
      this.onBossHealthUpdate({
        health: bossEntry.life,
        maxHealth: bossEntry.maxLife,
        phase: bossEntry.phase ?? 1,
      });
    }

    if (bossEntry.id !== this.currentBossId) {
      this.currentBossId = bossEntry.id;
      this.bossAttackLinePlayed = false;
      this.playBossVoiceLine(this.getCurrentBossIntroVoiceLine());
    }

    if ((bossEntry.phase ?? 1) > 1 && !this.bossAttackLinePlayed) {
      this.bossAttackLinePlayed = true;
      this.playBossVoiceLine(this.getCurrentBossAttackVoiceLine());
    }

    this.syncLevelMusicPlayback();
  }

  private playBossVoiceLine(audio: HTMLAudioElement) {
    this.playVoiceLine(audio);
  }

  private getCurrentBossIntroVoiceLine() {
    return isNorthernTheme(this.currentTheme) ? this.greenlandBossVoiceLine1 : this.bossVoiceLine1;
  }

  private getCurrentBossAttackVoiceLine() {
    return isNorthernTheme(this.currentTheme) ? this.greenlandBossVoiceLine2 : this.bossVoiceLine2;
  }

  private shouldPauseLevel2MusicForVoiceLine(audio: HTMLAudioElement) {
    return audio === this.greenlandBossVoiceLine1 || audio === this.greenlandBossVoiceLine2;
  }

  private isLevel2MusicPauseVoiceLinePlaying() {
    return [this.greenlandBossVoiceLine1, this.greenlandBossVoiceLine2].some((audio) => !audio.paused && !audio.ended);
  }

  private playVoiceLine(audio: HTMLAudioElement) {
    if (this.isMuted || this.volume <= 0) return;
    this.primeGameplaySoundEffects();
    const playbackToken = ++this.voiceLinePlaybackToken;

    for (const clip of this.getVoiceLines()) {
      if (clip === audio) continue;
      clip.pause();
      clip.currentTime = 0;
    }

    if (this.shouldPauseLevel2MusicForVoiceLine(audio)) {
      this.pauseLevel2MusicForVoiceLine();
    }
    audio.pause();
    audio.currentTime = 0;
    const resumeAmbientTrack = () => {
      if (playbackToken !== this.voiceLinePlaybackToken) {
        return;
      }
      this.resumeLevel2MusicAfterVoiceLine();
    };

    audio.addEventListener('ended', resumeAmbientTrack, { once: true });
    audio.addEventListener('error', resumeAmbientTrack, { once: true });
    audio.play().catch(() => {
      resumeAmbientTrack();
    });
  }

  private pauseLevel2MusicForVoiceLine() {
    if (!isNorthernTheme(this.currentTheme) || this.level2Music.paused) {
      return;
    }

    this.pausedLevel2MusicTime = this.level2Music.currentTime;
    this.level2Music.pause();
  }

  private resumeLevel2MusicAfterVoiceLine() {
    if (!isNorthernTheme(this.currentTheme) || this.pausedLevel2MusicTime === null) {
      return;
    }

    const shouldResume =
      this.isRunning &&
      this.hasReceivedInitialGameState &&
      !this.currentRoundFinished &&
      !this.currentLevelTransition &&
      !this.currentBossId &&
      this.pausedReason !== 'airstrike' &&
      this.pausedReason !== 'predator' &&
      this.pausedReason !== 'levelIntro' &&
      !this.isLevel2MusicPauseVoiceLinePlaying();

    const resumeTime = this.pausedLevel2MusicTime;
    this.pausedLevel2MusicTime = null;
    if (!shouldResume) {
      return;
    }

    this.level2Music.currentTime = Math.max(0, resumeTime);
    this.level2Music.play().catch(() => {});
  }

  private playSoundEffect(audio: HTMLAudioElement) {
    if (this.isMuted || this.volume <= 0) return;
    this.primeGameplaySoundEffects();

    audio.pause();
    audio.currentTime = 0;
    audio.play().catch(() => {});
  }

  private playSoundEffectFromPool(pool: AudioPool) {
    if (this.isMuted || this.volume <= 0 || pool.length === 0) return;
    this.primeGameplaySoundEffects();

    const audio = pool.find((candidate) => candidate.paused || candidate.ended) ?? pool[0];
    audio.pause();
    audio.currentTime = 0;
    audio.play().catch(() => {});
  }

  private getMissileAudioContext() {
    if (typeof window === 'undefined') {
      return null;
    }

    const AudioCtor = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtor) {
      return null;
    }

    if (!this.missileSoundContext) {
      this.missileSoundContext = new AudioCtor();
    }

    if (this.missileSoundContext.state === 'suspended') {
      this.missileSoundContext.resume().catch(() => {});
    }

    return this.missileSoundContext;
  }

  private playMissileLaunchSound() {
    this.playSoundEffectFromPool(this.missileLaunchSounds);
  }

  private playFishMissileFlightSound() {
    this.playSoundEffectFromPool(this.fishMissileFlightSounds);
  }

  private playFishProjectileHitSound() {
    this.playSoundEffectFromPool(this.fishProjectileHitSounds);
  }

  private playTrapExplosionSound() {
    this.playSoundEffectFromPool(this.trapExplosionSounds);
  }

  private playIceTrapFreezeSound() {
    this.playSoundEffectFromPool(this.iceTrapFreezeSounds);
  }

  private playTrumpCoinGlistenSound() {
    this.playSoundEffectFromPool(this.trumpCoinGlistenSounds);
  }

  private playTrumpCoinPickupSound() {
    this.playSoundEffectFromPool(this.trumpCoinPickupSounds);
  }

  private flushPendingTrumpCoinGlistens() {
    if (!this.hasUnlockedGameplayAudio) {
      return;
    }

    for (const pickup of Object.values(this.pickups)) {
      if (
        pickup.state.type !== 'trumpCoin' ||
        !pickup.mesh.visible ||
        !pickup.pendingGlistenAfterUnlock ||
        pickup.glistenSoundPlayed
      ) {
        continue;
      }

      this.playTrumpCoinGlistenSound();
      pickup.glistenSoundPlayed = true;
      pickup.pendingGlistenAfterUnlock = false;
    }
  }

  private wasLocalPlayerCloseToPickup(pickup: PickupState) {
    if (!this.myId || !this.players[this.myId]) {
      return false;
    }

    const player = this.players[this.myId].state;
    const playerCenterX = player.position.x + PLAYER_SIZE.width / 2;
    const playerCenterY = player.position.y + PLAYER_SIZE.height / 2;
    const pickupCenterX = pickup.position.x;
    const pickupCenterY = pickup.position.y;
    const dx = pickupCenterX - playerCenterX;
    const dy = pickupCenterY - playerCenterY;
    const maxDistance = Math.max(96, pickup.radius + Math.max(PLAYER_SIZE.width, PLAYER_SIZE.height) * 0.9);
    return dx * dx + dy * dy <= maxDistance * maxDistance;
  }

  private primeGameplaySoundEffects() {
    if (this.hasPrimedGameplaySfx) {
      return;
    }

    this.hasPrimedGameplaySfx = true;
    this.getMissileAudioContext();
    const preparedAudio = new Set<HTMLAudioElement>(this.getPreparedGameplayAudio());
    for (const audio of preparedAudio) {
      try {
        audio.preload = 'auto';
        audio.load();
      } catch {
        // Ignore browsers that reject eager reloads.
      }
    }
  }

  private unlockGameplayAudio() {
    this.primeGameplaySoundEffects();
    if (this.hasUnlockedGameplayAudio) {
      return;
    }

    this.hasUnlockedGameplayAudio = true;
    this.getMissileAudioContext();
    for (const audio of this.getPreparedGameplayAudio()) {
      try {
        const previousMuted = audio.muted;
        const previousVolume = audio.volume;
        audio.muted = true;
        audio.volume = 0;
        const playPromise = audio.play();
        const restoreAudio = () => {
          audio.pause();
          audio.currentTime = 0;
          audio.muted = previousMuted;
          audio.volume = previousVolume;
        };
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise.then(restoreAudio).catch(restoreAudio);
        } else {
          restoreAudio();
        }
      } catch {
        // Ignore unlock failures for browsers that do not allow silent priming.
      }
    }
    this.applyAudioSettings();
    this.flushPendingTrumpCoinGlistens();
  }

  private syncLocalPredatorAimToRuntime() {
    if (!this.isLocalSoloTransport() || !this.predatorSession || this.predatorSession.phase !== 'targeting') {
      return;
    }

    this.socket.emit('predatorAim', {
      cameraCenter: this.predatorCameraCenter ?? this.predatorSession.cameraCenter,
      cursorWorld: this.predatorCursorWorld ?? this.predatorSession.cursorWorld,
    });
  }

  private playFishSplitSound() {
    const ctx = this.getMissileAudioContext();
    if (!ctx || this.isMuted || this.volume <= 0) return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    const popOsc = ctx.createOscillator();
    const wobbleOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    const wobbleGain = ctx.createGain();

    master.gain.setValueAtTime(Math.min(1, this.volume * 0.12), now);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    popOsc.type = 'square';
    popOsc.frequency.setValueAtTime(540, now);
    popOsc.frequency.exponentialRampToValueAtTime(170, now + 0.09);
    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.exponentialRampToValueAtTime(0.22, now + 0.015);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    wobbleOsc.type = 'triangle';
    wobbleOsc.frequency.setValueAtTime(180, now);
    wobbleOsc.frequency.linearRampToValueAtTime(120, now + 0.1);
    wobbleGain.gain.setValueAtTime(0.0001, now);
    wobbleGain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
    wobbleGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    popOsc.connect(popGain);
    wobbleOsc.connect(wobbleGain);
    popGain.connect(master);
    wobbleGain.connect(master);
    master.connect(ctx.destination);

    popOsc.start(now);
    wobbleOsc.start(now);
    popOsc.stop(now + 0.12);
    wobbleOsc.stop(now + 0.18);
  }

  private playMissileLaunchSynth() {
    const ctx = this.getMissileAudioContext();
    if (!ctx || this.isMuted || this.volume <= 0) return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const thrustOsc = ctx.createOscillator();
    const crackOsc = ctx.createOscillator();
    const noiseBuffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * 0.24)), ctx.sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseData.length; i += 1) {
      const falloff = 1 - i / noiseData.length;
      noiseData[i] = (Math.random() * 2 - 1) * falloff;
    }

    const noiseSource = ctx.createBufferSource();
    const noiseGain = ctx.createGain();
    noiseSource.buffer = noiseBuffer;

    master.gain.setValueAtTime(Math.min(1, this.volume * 0.42), now);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(950, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.22);
    filter.Q.setValueAtTime(0.8, now);

    thrustOsc.type = 'sawtooth';
    thrustOsc.frequency.setValueAtTime(260, now);
    thrustOsc.frequency.exponentialRampToValueAtTime(70, now + 0.22);

    crackOsc.type = 'square';
    crackOsc.frequency.setValueAtTime(1150, now);
    crackOsc.frequency.exponentialRampToValueAtTime(180, now + 0.08);

    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.22, now + 0.018);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    thrustOsc.connect(filter);
    crackOsc.connect(filter);
    noiseSource.connect(noiseGain);
    noiseGain.connect(filter);
    filter.connect(master);
    master.connect(ctx.destination);

    thrustOsc.start(now);
    crackOsc.start(now);
    noiseSource.start(now);
    thrustOsc.stop(now + 0.22);
    crackOsc.stop(now + 0.08);
    noiseSource.stop(now + 0.24);
  }

  private playMissileDestructionSound() {
    const ctx = this.getMissileAudioContext();
    if (!ctx || this.isMuted || this.volume <= 0) return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const boomOsc = ctx.createOscillator();
    const crackOsc = ctx.createOscillator();
    const noiseGain = ctx.createGain();
    const noiseBuffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * 0.18)), ctx.sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);

    for (let i = 0; i < noiseData.length; i += 1) {
      const falloff = 1 - i / noiseData.length;
      noiseData[i] = (Math.random() * 2 - 1) * falloff * falloff;
    }

    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer;

    master.gain.setValueAtTime(Math.min(1, this.volume * MISSILE_DESTRUCTION_VOLUME_MULTIPLIER), now);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(460, now + 0.12);
    filter.Q.setValueAtTime(1.4, now);

    boomOsc.type = 'sawtooth';
    boomOsc.frequency.setValueAtTime(280, now);
    boomOsc.frequency.exponentialRampToValueAtTime(52, now + 0.14);

    crackOsc.type = 'triangle';
    crackOsc.frequency.setValueAtTime(930, now);
    crackOsc.frequency.exponentialRampToValueAtTime(240, now + 0.1);

    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.3, now + 0.02);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    boomOsc.connect(filter);
    crackOsc.connect(filter);
    noiseSource.connect(noiseGain);
    noiseGain.connect(filter);
    filter.connect(master);
    master.connect(ctx.destination);

    boomOsc.start(now);
    crackOsc.start(now);
    noiseSource.start(now);
    boomOsc.stop(now + 0.2);
    crackOsc.stop(now + 0.16);
    noiseSource.stop(now + 0.18);
  }

  private stopVoiceLines() {
    for (const audio of this.getVoiceLines()) {
      audio.pause();
      audio.currentTime = 0;
    }
  }

  private stopSoundEffects() {
    for (const audio of this.getSoundEffects()) {
      audio.pause();
      audio.currentTime = 0;
    }
  }

  private stopLevelMusic(resetPlayback: boolean = true) {
    this.isLevel1MusicStarting = false;
    for (const track of [this.level1Music, this.level2Music]) {
      track.pause();
      if (resetPlayback) {
        track.currentTime = 0;
      }
    }
    if (resetPlayback) {
      this.pausedLevel2MusicTime = null;
    }
  }

  private stopBossMusic(resetPlayback: boolean = true) {
    this.isBossMusicStarting = false;
    for (const track of [this.bossMusic, this.level2BossMusic]) {
      track.pause();
      if (resetPlayback) {
        track.currentTime = 0;
      }
    }
  }

  private stopGameplayAudio() {
    this.stopVoiceLines();
    this.stopSoundEffects();
    this.stopLevelMusic();
    this.stopBossMusic();
  }

  private resetRoundVoiceState() {
    this.currentRoundFinished = false;
    this.currentBossId = null;
    this.bossAttackLinePlayed = false;
    this.hasLevel1BossEncounterStarted = false;
    this.lastKnownHealth = 100;
    this.wasLocalPlayerDead = false;
    this.lowHealthVoicePlayed = false;
    this.scheduleNextAmbientVoiceLine();
    this.stopVoiceLines();
    this.stopSoundEffects();
    this.stopBossMusic();
    this.syncPickups({});
    this.syncHazards({});
    this.syncAirstrikeBeacon(null);
    this.syncPredatorSession(null);
    this.syncPredatorExplosions({});
    this.clearFishImpactEffects();
    this.clearGolfLaunchEffects();
    this.clearDashBursts();
    this.lastLocalMovementAudioSnapshot = null;
  }

  private syncPlayerVoiceState(playerState: PlayerState) {
    const now = performance.now();
    const tookDamage = playerState.health < this.lastKnownHealth;
    const lowHealthThreshold = playerState.maxHealth * PLAYER_LOW_HEALTH_THRESHOLD;
    const crossedLowHealthThreshold = playerState.health > 0 && playerState.health <= lowHealthThreshold && this.lastKnownHealth > lowHealthThreshold;
    const justDied = playerState.isDead && !this.wasLocalPlayerDead;

    if ((crossedLowHealthThreshold || justDied) && !this.lowHealthVoicePlayed) {
      this.lowHealthVoicePlayed = true;
      this.playVoiceLine(this.playerLowHealthVoiceLine);
    } else if (tookDamage && !playerState.isDead && now - this.lastDamageVoiceAt > PLAYER_DAMAGE_VOICE_COOLDOWN_MS) {
      this.lastDamageVoiceAt = now;
      this.playVoiceLine(this.playerDamageVoiceLine);
    }

    if (!playerState.isDead && playerState.health > lowHealthThreshold) {
      this.lowHealthVoicePlayed = false;
    }

    this.lastKnownHealth = playerState.health;
    this.wasLocalPlayerDead = playerState.isDead;
  }

  private maybePlayAmbientVoiceLine(now: number) {
    if (this.nextAmbientVoiceAt === 0) {
      this.scheduleNextAmbientVoiceLine(now);
      return;
    }

    if (this.isGameplayPaused || this.currentRoundFinished || !this.myId || !this.players[this.myId]) {
      return;
    }

    const playerState = this.players[this.myId].state;
    if (playerState.isDead || playerState.finished || now < this.nextAmbientVoiceAt) {
      return;
    }

    if (this.isAnyVoiceLinePlaying()) {
      this.nextAmbientVoiceAt = now + 3000;
      return;
    }

    const ambientVoiceLines = this.getCurrentAmbientVoiceLines();
    if (ambientVoiceLines.length === 0) {
      this.scheduleNextAmbientVoiceLine(now);
      return;
    }

    const ambientLine = ambientVoiceLines[Math.floor(Math.random() * ambientVoiceLines.length)];
    this.playVoiceLine(ambientLine);
    this.scheduleNextAmbientVoiceLine(now);
  }

  private scheduleNextAmbientVoiceLine(now: number = performance.now()) {
    this.nextAmbientVoiceAt = now + PLAYER_AMBIENT_VOICE_MIN_DELAY_MS + Math.random() * (PLAYER_AMBIENT_VOICE_MAX_DELAY_MS - PLAYER_AMBIENT_VOICE_MIN_DELAY_MS);
  }

  private getCurrentAmbientVoiceLines() {
    return isNorthernTheme(this.currentTheme) ? this.greenlandAmbientVoiceLines : this.playerAmbientVoiceLines;
  }

  private isAnyVoiceLinePlaying() {
    return this.getVoiceLines().some((audio) => !audio.paused && !audio.ended);
  }

  private captureMovementAudioSnapshot(playerState: PlayerState): MovementAudioSnapshot {
    return {
      dashTimer: playerState.dashTimer,
      isGrounded: playerState.isGrounded,
      isWallSliding: playerState.isWallSliding,
      jumpsLeft: playerState.jumpsLeft,
    };
  }

  private syncMovementSoundEffects(previousState: MovementAudioSnapshot, nextState: PlayerState, input: PlayerInput) {
    if (nextState.isDead || nextState.finished) {
      return;
    }

    const jumpTriggered =
      input.jump &&
      nextState.velocity.y < 0 &&
      (previousState.isGrounded || previousState.isWallSliding || nextState.jumpsLeft < previousState.jumpsLeft);

    if (jumpTriggered) {
      this.playSoundEffect(this.playerJumpSound);
    }

    const dashTriggered = input.dash && previousState.dashTimer <= 0 && nextState.dashTimer > 0;
    if (dashTriggered) {
      this.playSoundEffect(this.playerDashSound);
      if (this.myId && this.players[this.myId]) {
        this.spawnDashBurst(this.players[this.myId].mesh.position.clone(), nextState.facingRight);
      }
    }
  }

  private syncLevelMusicPlayback() {
    const isCinematicPause =
      this.pausedReason === 'airstrike' || this.pausedReason === 'predator' || this.pausedReason === 'levelIntro';
    const isTransitioning = Boolean(this.currentLevelTransition);
    const ambientTrack = isNorthernTheme(this.currentTheme) ? this.level2Music : this.level1Music;
    const activeBossTrack = isNorthernTheme(this.currentTheme) ? this.level2BossMusic : this.bossMusic;
    const suppressBossMusic = isNorthernTheme(this.currentTheme);
    const shouldPlayBossMusic =
      this.isRunning &&
      this.hasReceivedInitialGameState &&
      !isTransitioning &&
      !isCinematicPause &&
      !this.currentRoundFinished &&
      Boolean(this.currentBossId) &&
      !suppressBossMusic;

    if (shouldPlayBossMusic) {
      this.stopLevelMusic();
      for (const track of [this.bossMusic, this.level2BossMusic]) {
        if (track !== activeBossTrack) {
          track.pause();
          track.currentTime = 0;
        }
      }

      if (activeBossTrack.paused && !this.isBossMusicStarting) {
        this.isBossMusicStarting = true;
        activeBossTrack.play().catch(() => {}).finally(() => {
          this.isBossMusicStarting = false;
        });
      }
    } else {
      this.stopBossMusic(isCinematicPause ? false : true);
    }

    const shouldPlayAmbientMusic =
      this.isRunning &&
      this.hasReceivedInitialGameState &&
      !isTransitioning &&
      !isCinematicPause &&
      !this.currentRoundFinished &&
      (!this.currentBossId || isNorthernTheme(this.currentTheme)) &&
      !(this.currentLevelId === '1' && this.hasLevel1BossEncounterStarted);
    const shouldPauseAmbientForVoiceLine =
      ambientTrack === this.level2Music &&
      isNorthernTheme(this.currentTheme) &&
      this.isLevel2MusicPauseVoiceLinePlaying();

    if (!shouldPlayAmbientMusic || shouldPauseAmbientForVoiceLine) {
      this.stopLevelMusic(isCinematicPause ? false : true);
      return;
    }

    for (const track of [this.level1Music, this.level2Music]) {
      if (track !== ambientTrack) {
        track.pause();
        track.currentTime = 0;
      }
    }

    if (!ambientTrack.paused) {
      return;
    }

    if (this.isLevel1MusicStarting) {
      return;
    }

    this.isLevel1MusicStarting = true;
    if (ambientTrack === this.level2Music && this.pausedLevel2MusicTime !== null) {
      ambientTrack.currentTime = Math.max(0, this.pausedLevel2MusicTime);
      this.pausedLevel2MusicTime = null;
    } else {
      ambientTrack.currentTime = 0;
    }
    ambientTrack.play().catch(() => {}).finally(() => {
      this.isLevel1MusicStarting = false;
    });
  }

  private isLevel1Map() {
    return this.currentLevelId === '1';
  }

  private getVoiceLines() {
    return [
      this.bossVoiceLine1,
      this.bossVoiceLine2,
      this.greenlandBossVoiceLine1,
      this.greenlandBossVoiceLine2,
      ...this.greenlandAmbientVoiceLines,
      this.playerDamageVoiceLine,
      this.playerLowHealthVoiceLine,
      this.playerWinVoiceLine,
      ...this.playerAmbientVoiceLines,
    ];
  }

  private getSoundEffects() {
    return [
      this.playerJumpSound,
      this.playerDashSound,
      ...this.scopedRifleShotSounds,
      ...this.aircraftCannonShotSounds,
      ...this.regularShotSounds,
      ...this.missileLaunchSounds,
      ...this.fishMissileFlightSounds,
      ...this.fishProjectileHitSounds,
      ...this.trapExplosionSounds,
      ...this.iceTrapFreezeSounds,
      ...this.trumpCoinGlistenSounds,
      ...this.trumpCoinPickupSounds,
    ];
  }

  private getPreparedGameplayAudio() {
    return [
      ...this.getVoiceLines(),
      ...this.getSoundEffects(),
      ...this.getMusicTracks(),
    ];
  }

  private getMusicTracks() {
    return [
      this.level1Music,
      this.bossMusic,
      this.level2Music,
      this.level2BossMusic,
    ];
  }
}
