import type { LevelAuthoring, LevelTheme } from './levelAuthoring';
import type {
  AirstrikeBeaconState,
  BulletState,
  EnemyState,
  GameState,
  MovingHazardState,
  PickupState,
  PlayerState,
  PredatorExplosionState,
  PredatorStrikeSessionState,
} from './types';

export type EntityKind = 'player' | 'bullet' | 'enemy';

export type RealtimeMetaVersions = {
  pickups: number;
  hazards: number;
  predator: number;
  meta: number;
};

export type PlayerRuntimePatch = Partial<PlayerState> & Pick<PlayerState, 'id'>;
export type BulletRuntimePatch = Partial<BulletState> & Pick<BulletState, 'id'>;
export type EnemyRuntimePatch = Partial<EnemyState> & Pick<EnemyState, 'id'>;

export type StateCheckpointPayload = {
  snapshotSeq: number;
  serverTimeMs: number;
  timer: number;
  playerId?: string;
  metaVersions: RealtimeMetaVersions;
  levelId?: string;
  levelLabel?: string;
  operationTitle?: string;
  theme?: LevelTheme;
  state: GameState['state'];
  mapIndex?: number;
  players: Record<string, PlayerState>;
  bullets: Record<string, BulletState>;
  enemies: Record<string, EnemyState>;
  pickups: Record<string, PickupState>;
  hazards: Record<string, MovingHazardState>;
  airstrikeBeacon: AirstrikeBeaconState | null;
  predatorSession?: PredatorStrikeSessionState | null;
  predatorExplosions?: Record<string, PredatorExplosionState>;
  pausedReason?: GameState['pausedReason'];
  transition?: GameState['transition'];
  levelAuthoring?: LevelAuthoring;
  customLayout?: number[][];
};

export type StateDeltaPayload = {
  snapshotSeq: number;
  serverTimeMs: number;
  timer: number;
  metaVersions: RealtimeMetaVersions;
  players: Record<string, PlayerRuntimePatch>;
  bullets: Record<string, BulletRuntimePatch>;
  enemies: Record<string, EnemyRuntimePatch>;
};

export type EntitySpawnPayload = {
  snapshotSeq: number;
  serverTimeMs: number;
  kind: EntityKind;
  players?: Record<string, PlayerState>;
  bullets?: Record<string, BulletState>;
  enemies?: Record<string, EnemyState>;
};

export type EntityRemovePayload = {
  snapshotSeq: number;
  serverTimeMs: number;
  kind: EntityKind;
  ids: string[];
};

export type MetaStateChangedPayload = {
  snapshotSeq: number;
  serverTimeMs: number;
  timer: number;
  metaVersions: RealtimeMetaVersions;
  levelId?: string;
  levelLabel?: string;
  operationTitle?: string;
  theme?: LevelTheme;
  pickups?: Record<string, PickupState>;
  hazards?: Record<string, MovingHazardState>;
  airstrikeBeacon?: AirstrikeBeaconState | null;
  predatorSession?: PredatorStrikeSessionState | null;
  predatorExplosions?: Record<string, PredatorExplosionState>;
  pausedReason?: GameState['pausedReason'];
  transition?: GameState['transition'];
};
