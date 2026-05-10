import type { DebugOptions } from './debug';
import type { LevelTheme } from './levelAuthoring';

export interface Vector2 {
  x: number;
  y: number;
}

export interface PlayerInput {
  seq: number;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  dash: boolean;
  shoot: boolean;
  useAirstrike: boolean;
  ability1: boolean;
  ability2: boolean;
  ability3: boolean;
  ability4: boolean;
  ability5: boolean;
  ability6: boolean;
  aimX: number;
  aimY: number;
}

export type CharacterType = 'iranrunner' | 'marciorubiu';
export type WeaponType = 'default' | 'scopedRifle' | 'aircraft';

export interface PlayerState {
  id: string;
  displayName: string;
  position: Vector2;
  velocity: Vector2;
  isGrounded: boolean;
  isWallSliding: boolean;
  wallDirection: number;
  dashTimer: number;
  dashCooldown: number;
  airDashesLeft: number;
  airComboPrimed: boolean;
  airComboGranted: boolean;
  color: string;
  score: number;
  finished: boolean;
  lastProcessedSeq: number;
  facingRight: boolean;
  shootCooldown: number;
  health: number;
  maxHealth: number;
  isDead: boolean;
  jumpsLeft: number;
  lastJumpInput: boolean;
  lastDashInput: boolean;
  lastAirstrikeInput: boolean;
  airstrikeCharges: number;
  predatorStrikeCharges: number;
  fireRateMultiplier: number;
  fireRateBuffTimer: number;
  weaponType: WeaponType;
  scopedRifleShotsRemaining: number;
  aircraftTimer: number;
  aircraftMissileCooldown: number;
  hazardHitCooldown: number;
  freezeTimer: number;
  moveSpeedMultiplier: number;
  jumpForceMultiplier: number;
  extraJumpCount: number;
  talentFireRateMultiplier: number;
  projectileSpeedMultiplier: number;
  critChance: number;
  cooldownRecoveryMultiplier: number;
  lifestealOnHit: number;
  berserkThreshold: number;
  berserkFireRateMultiplier: number;
  dashCooldownMultiplier: number;
  dashStrikeMultiplier: number;
  guardianShellTimer: number;
  guardianShellStrength: number;
  guardianShellCooldown: number;
  emberShotTimer: number;
  emberShotCooldown: number;
  frostBoltTimer: number;
  frostBoltCooldown: number;
  timeBubbleTimer: number;
  timeBubbleCooldown: number;
  novaPulseTimer: number;
  overchargeNovaCooldown: number;
  phoenixPactReady: boolean;
  phoenixPactCooldown: number;
  characterType: CharacterType;
  debug: DebugOptions;
}

export type ProjectileSkin =
  | 'default'
  | 'golfBall'
  | 'guidedRocket'
  | 'pretzelBomb'
  | 'aircraftMissile'
  | 'aircraftBullet'
  | 'fishBullet'
  | 'fishMissile'
  | 'fishMiniMissile';

export interface BulletState {
  id: string;
  position: Vector2;
  velocity: Vector2;
  ownerId: string;
  life: number;
  type: 'bullet' | 'rocket';
  isEnemy: boolean;
  projectileSkin: ProjectileSkin;
  damage?: number;
  launchDelay?: number;
  splitTimer?: number;
  homingTurnSpeed?: number;
  homingSpeed?: number;
  pretzelLanded?: boolean;
  pretzelGroundY?: number;
  pretzelGravity?: number;
  pretzelFuseRemaining?: number;
  pretzelDetonating?: boolean;
  pretzelDetonationElapsed?: number;
  pretzelExplosionApplied?: boolean;
  statusEffect?: 'burn' | 'slow' | null;
  sourceAbilityId?: string | null;
}

export interface EnemyState {
  id: string;
  type: 'jetplane' | 'boss' | 'minion' | 'launcher' | 'bearRider';
  position: Vector2;
  velocity: Vector2;
  facingRight: boolean;
  life: number;
  maxLife: number;
  width: number;
  height: number;
  attackCooldown: number;
  spawnCooldown?: number;
  abilityCooldown?: number;
  phase?: number;
  attackStyle?: 'idle' | 'pistol' | 'designator' | 'barrage' | 'reposition';
  designatorTarget?: Vector2 | null;
  designatorTimer?: number;
  attackStyleTimer?: number;
  barrageTarget?: Vector2 | null;
  barrageShotsRemaining?: number;
  barrageTotalShots?: number;
  barrageShotTimer?: number;
  barrageSpreadRadians?: number;
  barrageSpeed?: number;
  barrageLife?: number;
  variant?: 'rifle' | 'lancer' | 'dictatorCommander' | 'arcticInspector' | 'standard' | 'fishHatch';
  patrolOriginX?: number;
  patrolRange?: number;
  burnTimer?: number;
  burnTickTimer?: number;
  slowTimer?: number;
  auraTickTimer?: number;
  lastDamagedByPlayerId?: string;
  supportSummonCooldown?: number;
  bossSummonedById?: string | null;
}

export type PickupType = 'airstrike' | 'predatorStrike' | 'health' | 'rapidFire' | 'scopedRifle' | 'aircraft' | 'trumpCoin';

export interface PickupState {
  id: string;
  type: PickupType;
  position: Vector2;
  radius: number;
  amount?: number;
}

export interface MovingHazardState {
  id: string;
  kind: 'blade' | 'barrier' | 'spike' | 'iceTrap';
  position: Vector2;
  width: number;
  height: number;
  rotation: number;
  axis: 'x' | 'y';
  range: number;
  cycle?: number;
  life?: number;
  maxLife?: number;
  freezeCooldown?: number;
  frozenPlayerId?: string | null;
}

export interface LevelTransitionState {
  phase: 'levelTransition';
  nextLevelId: string;
  nextLevelLabel: string;
  remainingSeconds: number;
}

export interface AirstrikeBeaconState {
  id: string;
  ownerId: string;
  position: Vector2;
  velocity: Vector2;
  landed: boolean;
  triggerTimer: number;
  radius: number;
}

export type PredatorStrikePhase = 'targeting' | 'locked' | 'impacting';

export interface PredatorStrikeSessionState {
  ownerId: string;
  phase: PredatorStrikePhase;
  cameraCenter: Vector2;
  cursorWorld: Vector2;
  targets: Vector2[];
  startedAt: number;
  maxTargets: number;
  radius: number;
}

export interface PredatorExplosionState {
  id: string;
  position: Vector2;
  radius: number;
  durationMs: number;
}

export type PausedReason = 'airstrike' | 'predator' | 'levelIntro' | null;

export interface GameState {
  players: Record<string, PlayerState>;
  bullets: Record<string, BulletState>;
  enemies: Record<string, EnemyState>;
  pickups: Record<string, PickupState>;
  hazards: Record<string, MovingHazardState>;
  airstrikeBeacon: AirstrikeBeaconState | null;
  predatorSession: PredatorStrikeSessionState | null;
  predatorExplosions: Record<string, PredatorExplosionState>;
  state: 'LOBBY' | 'PLAYING' | 'FINISHED';
  timer: number;
  levelId?: string;
  levelLabel?: string;
  operationTitle?: string;
  theme?: LevelTheme;
  mapIndex?: number;
  customLayout?: number[][];
  bossSpawned?: boolean;
  bossDefeated?: boolean;
  pausedReason?: PausedReason;
  transition?: LevelTransitionState | null;
}

export interface AABB {
  x: number;
  y: number;
  width: number;
  height: number;
}
