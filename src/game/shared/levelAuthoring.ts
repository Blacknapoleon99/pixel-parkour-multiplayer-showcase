export type GroundSegmentSpec = {
  startX: number;
  endX: number;
  depth: number;
};

export type PlatformSpec = {
  x: number;
  y: number;
  width: number;
  thickness?: number;
};

export type SolidRectSpec = {
  x: number;
  y: number;
  width: number;
  height: number;
  tile?: number;
};

export type StairSpec = {
  x: number;
  y: number;
  steps: number;
  direction: 'left' | 'right';
  stepWidth?: number;
};

export type PitSpec = {
  id: string;
  startX: number;
  width: number;
  topRow: number;
  depth: number;
  spikeRow: number;
};

export type HazardAuthoringSpec = {
  id: string;
  kind: 'blade' | 'barrier' | 'iceTrap';
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  axis: 'x' | 'y';
  amplitudeTiles: number;
  speed: number;
  phase: number;
};

export type SpikeStripSpec = {
  id: string;
  startX: number;
  width: number;
  tileY: number;
};

export type LauncherPlacementSpec = {
  id: string;
  tileX: number;
  surfaceRow: number;
  facingRight: boolean;
  attackCooldown: number;
  life: number;
  variant?: 'standard' | 'fishHatch';
};

export type LevelTheme = 'venezuela' | 'greenland' | 'canada';

export function isNorthernTheme(theme: LevelTheme) {
  return theme === 'greenland' || theme === 'canada';
}

export type SurfaceZoneSpec = {
  id: string;
  kind: 'ice';
  x: number;
  y: number;
  width: number;
  height: number;
  frictionMultiplier: number;
  accelerationMultiplier: number;
};

export type BearRiderPlacementSpec = {
  id: string;
  tileX: number;
  surfaceRow: number;
  patrolTiles: number;
  facingRight: boolean;
  attackCooldown: number;
  life: number;
  variant: 'rifle' | 'lancer';
};

export type ArtPlacementSpec = {
  id: string;
  assetId: string;
  assetLabel: string;
  assetUrl: string;
  tileX: number;
  tileY: number;
  tileWidth: number;
  tileHeight: number;
  zIndex: number;
  opacity?: number;
  flipX?: boolean;
};

export type LevelAuthoring = {
  theme: LevelTheme;
  operationTitle: string;
  width: number;
  height: number;
  spawn: { x: number; y: number };
  groundSegments: GroundSegmentSpec[];
  platforms: PlatformSpec[];
  solidRects: SolidRectSpec[];
  stairs: StairSpec[];
  pits: PitSpec[];
  movingHazards: HazardAuthoringSpec[];
  upperSpikeStrips: SpikeStripSpec[];
  launcherPlacements: LauncherPlacementSpec[];
  surfaceZones: SurfaceZoneSpec[];
  bearRiderPlacements: BearRiderPlacementSpec[];
  artPlacements: ArtPlacementSpec[];
};

export const FALLBACK_LEVEL_1_AUTHORING: LevelAuthoring = {
  theme: 'venezuela',
  operationTitle: 'Level 1 Siege Run',
  width: 760,
  height: 24,
  spawn: { x: 3, y: 20 },
  groundSegments: [
    { startX: 1, endX: 72, depth: 2 },
    { startX: 78, endX: 144, depth: 2 },
    { startX: 151, endX: 224, depth: 2 },
    { startX: 232, endX: 304, depth: 2 },
    { startX: 311, endX: 388, depth: 2 },
    { startX: 395, endX: 468, depth: 2 },
    { startX: 476, endX: 548, depth: 2 },
    { startX: 556, endX: 636, depth: 2 },
    { startX: 643, endX: 758, depth: 3 }
  ],
  platforms: [
    { x: 10, y: 18, width: 8 },
    { x: 24, y: 15, width: 6 },
    { x: 40, y: 14, width: 6 },
    { x: 60, y: 18, width: 5 },
    { x: 70, y: 15, width: 5 },
    { x: 82, y: 13, width: 6 },
    { x: 94, y: 16, width: 4 },
    { x: 126, y: 19, width: 6 },
    { x: 140, y: 16, width: 5 },
    { x: 154, y: 14, width: 6 },
    { x: 168, y: 12, width: 4 },
    { x: 192, y: 18, width: 6 },
    { x: 208, y: 15, width: 6 },
    { x: 224, y: 13, width: 5 },
    { x: 238, y: 11, width: 5 },
    { x: 270, y: 18, width: 7 },
    { x: 286, y: 15, width: 5 },
    { x: 298, y: 13, width: 5 },
    { x: 310, y: 11, width: 6 },
    { x: 342, y: 17, width: 7 },
    { x: 360, y: 14, width: 5 },
    { x: 374, y: 12, width: 5 },
    { x: 390, y: 10, width: 6 },
    { x: 420, y: 19, width: 6 },
    { x: 438, y: 16, width: 6 },
    { x: 456, y: 14, width: 6 },
    { x: 474, y: 12, width: 5 },
    { x: 506, y: 18, width: 7 },
    { x: 522, y: 15, width: 5 },
    { x: 538, y: 13, width: 5 },
    { x: 552, y: 11, width: 6 },
    { x: 592, y: 18, width: 6 },
    { x: 610, y: 15, width: 6 },
    { x: 628, y: 13, width: 6 },
    { x: 646, y: 11, width: 6 },
    { x: 686, y: 18, width: 20 },
    { x: 710, y: 16, width: 14 },
    { x: 730, y: 14, width: 10 }
  ],
  solidRects: [
    { x: 18, y: 19, width: 3, height: 3 },
    { x: 76, y: 14, width: 3, height: 5 },
    { x: 112, y: 17, width: 2, height: 5 },
    { x: 148, y: 14, width: 3, height: 8 },
    { x: 214, y: 12, width: 3, height: 10 },
    { x: 282, y: 10, width: 3, height: 12 },
    { x: 350, y: 12, width: 2, height: 10 },
    { x: 432, y: 15, width: 3, height: 7 },
    { x: 520, y: 12, width: 2, height: 10 },
    { x: 604, y: 13, width: 3, height: 9 },
    { x: 702, y: 12, width: 4, height: 10 },
    { x: 690, y: 19, width: 6, height: 4 },
    { x: 740, y: 17, width: 4, height: 5 }
  ],
  stairs: [
    { x: 170, y: 21, steps: 7, direction: 'right' },
    { x: 326, y: 21, steps: 8, direction: 'right' },
    { x: 560, y: 21, steps: 6, direction: 'right' },
    { x: 684, y: 21, steps: 8, direction: 'right' }
  ],
  pits: [
    { id: 'pit_1', startX: 72, width: 6, topRow: 21, depth: 2, spikeRow: 23 },
    { id: 'pit_2', startX: 144, width: 7, topRow: 21, depth: 2, spikeRow: 23 },
    { id: 'pit_3', startX: 224, width: 8, topRow: 21, depth: 2, spikeRow: 23 },
    { id: 'pit_4', startX: 304, width: 7, topRow: 21, depth: 2, spikeRow: 23 },
    { id: 'pit_5', startX: 388, width: 7, topRow: 21, depth: 2, spikeRow: 23 },
    { id: 'pit_6', startX: 468, width: 8, topRow: 21, depth: 2, spikeRow: 23 },
    { id: 'pit_7', startX: 548, width: 8, topRow: 21, depth: 2, spikeRow: 23 },
    { id: 'pit_8', startX: 636, width: 7, topRow: 21, depth: 2, spikeRow: 23 }
  ],
  movingHazards: [
    { id: 'hazard_intro_blade', kind: 'blade', tileX: 88, tileY: 17, width: 74, height: 74, axis: 'x', amplitudeTiles: 3.2, speed: 1.55, phase: 0.1 },
    { id: 'hazard_gap_crusher', kind: 'barrier', tileX: 150, tileY: 15, width: 120, height: 22, axis: 'y', amplitudeTiles: 3.5, speed: 1.75, phase: 1.1 },
    { id: 'hazard_tunnel_blade', kind: 'blade', tileX: 228, tileY: 12, width: 78, height: 78, axis: 'x', amplitudeTiles: 3.8, speed: 1.45, phase: 0.6 },
    { id: 'hazard_stair_sweeper', kind: 'barrier', tileX: 308, tileY: 10, width: 128, height: 20, axis: 'x', amplitudeTiles: 4.2, speed: 1.55, phase: 0.9 },
    { id: 'hazard_midair_blade', kind: 'blade', tileX: 384, tileY: 11, width: 76, height: 76, axis: 'y', amplitudeTiles: 3.8, speed: 1.9, phase: 0.4 },
    { id: 'hazard_bridge_sweeper', kind: 'barrier', tileX: 462, tileY: 13, width: 136, height: 24, axis: 'x', amplitudeTiles: 4.8, speed: 1.45, phase: 1.7 },
    { id: 'hazard_upper_gauntlet', kind: 'blade', tileX: 542, tileY: 12, width: 74, height: 74, axis: 'y', amplitudeTiles: 3.8, speed: 1.8, phase: 1.2 },
    { id: 'hazard_final_sweeper', kind: 'barrier', tileX: 620, tileY: 15, width: 124, height: 22, axis: 'x', amplitudeTiles: 5.2, speed: 1.3, phase: 0.2 },
    { id: 'hazard_boss_gate', kind: 'blade', tileX: 704, tileY: 14, width: 84, height: 84, axis: 'y', amplitudeTiles: 4.2, speed: 1.55, phase: 2.1 }
  ],
  upperSpikeStrips: [],
  launcherPlacements: [
    { id: 'launcher_1', tileX: 104, surfaceRow: 21, facingRight: true, attackCooldown: 1.6, life: 55 },
    { id: 'launcher_2', tileX: 260, surfaceRow: 21, facingRight: true, attackCooldown: 2, life: 60 },
    { id: 'launcher_3', tileX: 430, surfaceRow: 21, facingRight: true, attackCooldown: 1.8, life: 60 },
    { id: 'launcher_4', tileX: 608, surfaceRow: 21, facingRight: true, attackCooldown: 1.4, life: 70 }
  ],
  surfaceZones: [],
  bearRiderPlacements: [],
  artPlacements: []
};

export function cloneLevelAuthoring(authoring: LevelAuthoring): LevelAuthoring {
  return structuredClone(authoring);
}

export function normalizeLevelAuthoring(authoring: LevelAuthoring): LevelAuthoring {
  const next = cloneLevelAuthoring(authoring) as LevelAuthoring & {
    theme?: LevelTheme;
    operationTitle?: string;
    artPlacements?: ArtPlacementSpec[];
    surfaceZones?: SurfaceZoneSpec[];
    bearRiderPlacements?: BearRiderPlacementSpec[];
  };
  next.theme = next.theme === 'greenland' || next.theme === 'canada' ? next.theme : 'venezuela';
  next.operationTitle = typeof next.operationTitle === 'string' && next.operationTitle.trim().length > 0
    ? next.operationTitle
    : next.theme === 'canada'
      ? 'Level 3 Canada Run'
      : next.theme === 'greenland'
        ? 'Level 2 Greenland Run'
        : 'Level 1 Siege Run';
  next.surfaceZones = Array.isArray(next.surfaceZones)
    ? next.surfaceZones.map((zone) => ({
        ...zone,
        kind: 'ice',
        x: Number.isFinite(zone.x) ? zone.x : 0,
        y: Number.isFinite(zone.y) ? zone.y : 0,
        width: Math.max(1, Number.isFinite(zone.width) ? zone.width : 1),
        height: Math.max(1, Number.isFinite(zone.height) ? zone.height : 1),
        frictionMultiplier: Number.isFinite(zone.frictionMultiplier) ? Math.max(0.02, zone.frictionMultiplier) : 0.22,
        accelerationMultiplier: Number.isFinite(zone.accelerationMultiplier) ? Math.max(0.02, zone.accelerationMultiplier) : 0.78,
      }))
    : [];
  next.bearRiderPlacements = Array.isArray(next.bearRiderPlacements)
    ? next.bearRiderPlacements.map((placement) => ({
        ...placement,
        tileX: Number.isFinite(placement.tileX) ? placement.tileX : 0,
        surfaceRow: Number.isFinite(placement.surfaceRow) ? placement.surfaceRow : Math.max(2, next.height - 3),
        patrolTiles: Number.isFinite(placement.patrolTiles) ? Math.max(2, placement.patrolTiles) : 10,
        facingRight: Boolean(placement.facingRight),
        attackCooldown: Number.isFinite(placement.attackCooldown) ? Math.max(0.25, placement.attackCooldown) : 1.5,
        life: Number.isFinite(placement.life) ? Math.max(1, placement.life) : 80,
        variant: placement.variant === 'lancer' ? 'lancer' : 'rifle',
      }))
    : [];
  next.artPlacements = Array.isArray(next.artPlacements)
    ? next.artPlacements.map((placement) => ({
        ...placement,
        tileX: Number.isFinite(placement.tileX) ? placement.tileX : 0,
        tileY: Number.isFinite(placement.tileY) ? placement.tileY : 0,
        tileWidth: Math.max(1, Number.isFinite(placement.tileWidth) ? placement.tileWidth : 1),
        tileHeight: Math.max(1, Number.isFinite(placement.tileHeight) ? placement.tileHeight : 1),
        zIndex: Number.isFinite(placement.zIndex) ? placement.zIndex : 0,
        opacity: typeof placement.opacity === 'number' ? placement.opacity : 1,
        flipX: Boolean(placement.flipX),
      }))
    : [];
  return next;
}
