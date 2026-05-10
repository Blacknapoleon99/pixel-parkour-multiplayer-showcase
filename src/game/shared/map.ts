import { PHYSICS, PLAYER_SIZE, TILE_SIZE } from './constants';
import {
  type BearRiderPlacementSpec,
  type HazardAuthoringSpec,
  type LauncherPlacementSpec,
  type LevelAuthoring,
  type PitSpec,
  type PlatformSpec,
  type SolidRectSpec,
  type SpikeStripSpec,
  type StairSpec,
  type SurfaceZoneSpec,
  FALLBACK_LEVEL_1_AUTHORING,
  isNorthernTheme,
} from './levelAuthoring';
import { type MovingHazardState, type Vector2 } from './types';

type TileMap = number[][];

type MovingHazardDefinition = {
  id: string;
  kind: MovingHazardState['kind'];
  basePosition: Vector2;
  width: number;
  height: number;
  axis: 'x' | 'y';
  amplitude: number;
  speed: number;
  phase: number;
};

type SurfaceSegment = {
  row: number;
  startX: number;
  endX: number;
  width: number;
};

type LevelBuildBundle = {
  map: TileMap;
  hazards: MovingHazardDefinition[];
  decorations: LevelDecoration[];
  enemyPlacements: LevelEnemyPlacement[];
  surfaceZones: SurfaceZoneSpec[];
};

export type LevelDecorationKind =
  | 'backfill'
  | 'support'
  | 'trenchBrace'
  | 'launcherEmplacement'
  | 'catwalk'
  | 'bunkerPanel'
  | 'banner'
  | 'pipeCluster'
  | 'signalBeacon';

export type LevelDecoration = {
  id: string;
  kind: LevelDecorationKind;
  position: Vector2;
  width: number;
  height: number;
  variant?: 'left' | 'right' | 'center';
  flipX?: boolean;
};

export type LevelEnemyPlacement = {
  id: string;
  type: 'launcher' | 'bearRider';
  position: Vector2;
  width: number;
  height: number;
  facingRight: boolean;
  attackCooldown: number;
  maxLife: number;
  variant?: 'rifle' | 'lancer' | 'standard' | 'fishHatch';
  patrolTiles?: number;
  groundSinkY?: number;
};

export const FISH_HATCH_LAUNCHER_WORLD_SINK = 30;
export const FISH_HATCH_LAUNCHER_VISUAL_EXTRA_SINK = 12;

export const LEVEL_1_MAP_INDEX = 0;

const MAX_DOUBLE_JUMP_HEIGHT = (PHYSICS.JUMP_FORCE ** 2) / PHYSICS.GRAVITY;
const MAX_LEVEL_RISE_TILES = Math.max(5, Math.floor(MAX_DOUBLE_JUMP_HEIGHT / TILE_SIZE));
const MAX_LEVEL_FORWARD_REACH_PX =
  PHYSICS.MOVE_SPEED * ((4 * PHYSICS.JUMP_FORCE) / PHYSICS.GRAVITY) +
  PHYSICS.DASH_SPEED * PHYSICS.DASH_DURATION +
  PLAYER_SIZE.width * 0.65;
const MAX_LEVEL_FORWARD_GAP_TILES = Math.max(14, Math.floor(MAX_LEVEL_FORWARD_REACH_PX / TILE_SIZE) - 2);
const MIN_LANDING_WIDTH_TILES = 3;
const DEFAULT_LEVEL_1_AUTHORING = FALLBACK_LEVEL_1_AUTHORING;
const LEVEL_BUNDLE_CACHE = new WeakMap<LevelAuthoring, LevelBuildBundle>();

function createEmptyMap(width: number, height: number): TileMap {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => 0));
}

function fillRect(map: TileMap, startX: number, startY: number, width: number, height: number, tile: number = 1) {
  for (let y = startY; y < startY + height; y++) {
    for (let x = startX; x < startX + width; x++) {
      if (map[y] && typeof map[y][x] !== 'undefined') {
        map[y][x] = tile;
      }
    }
  }
}

function carveRect(map: TileMap, startX: number, startY: number, width: number, height: number) {
  fillRect(map, startX, startY, width, height, 0);
}

function placePlatform(map: TileMap, startX: number, startY: number, width: number, thickness: number = 1) {
  fillRect(map, startX, startY, width, thickness, 1);
}

function buildStairs(map: TileMap, startX: number, startY: number, steps: number, direction: StairSpec['direction'], stepWidth: number = 2) {
  for (let step = 0; step < steps; step++) {
    const x = direction === 'right' ? startX + step * stepWidth : startX - step * stepWidth;
    const y = startY - step;
    fillRect(map, x, y, stepWidth, step + 1, 1);
  }
}

function tileCenter(tileX: number, tileY: number): Vector2 {
  return {
    x: tileX * TILE_SIZE + TILE_SIZE / 2,
    y: tileY * TILE_SIZE + TILE_SIZE / 2,
  };
}

function getFloorRow(authoring: LevelAuthoring) {
  return authoring.height - 2;
}

function createMovingHazardDefinition(spec: HazardAuthoringSpec): MovingHazardDefinition {
  return {
    id: spec.id,
    kind: spec.kind,
    basePosition: tileCenter(spec.tileX, spec.tileY),
    width: spec.width,
    height: spec.height,
    axis: spec.axis,
    amplitude: spec.amplitudeTiles * TILE_SIZE,
    speed: spec.speed,
    phase: spec.phase,
  };
}

function createSpikeStrip(id: string, startTileX: number, tileWidth: number, tileY: number): MovingHazardDefinition {
  return {
    id,
    kind: 'spike',
    basePosition: {
      x: startTileX * TILE_SIZE + (tileWidth * TILE_SIZE) / 2,
      y: tileY * TILE_SIZE,
    },
    width: tileWidth * TILE_SIZE - 12,
    height: 30,
    axis: 'x',
    amplitude: 0,
    speed: 0,
    phase: 0,
  };
}

function createLevelMap(authoring: LevelAuthoring): TileMap {
  const map = createEmptyMap(authoring.width, authoring.height);
  const floorRow = getFloorRow(authoring);

  fillRect(map, 0, 0, authoring.width, 1, 1);
  fillRect(map, 0, authoring.height - 1, authoring.width, 1, 1);
  fillRect(map, 0, 0, 1, authoring.height, 1);
  fillRect(map, authoring.width - 1, 0, 1, authoring.height, 1);

  map[authoring.spawn.y][authoring.spawn.x] = 2;

  for (const segment of authoring.groundSegments) {
    fillRect(map, segment.startX, floorRow - (segment.depth - 1), segment.endX - segment.startX, segment.depth, 1);
  }

  for (const platform of authoring.platforms) {
    placePlatform(map, platform.x, platform.y, platform.width, platform.thickness ?? 1);
  }

  for (const rect of authoring.solidRects) {
    fillRect(map, rect.x, rect.y, rect.width, rect.height, rect.tile ?? 1);
  }

  for (const stair of authoring.stairs) {
    buildStairs(map, stair.x, stair.y, stair.steps, stair.direction, stair.stepWidth ?? 2);
  }

  for (const pit of authoring.pits) {
    carveRect(map, pit.startX, pit.topRow, pit.width, pit.depth);
  }

  for (let y = 8; y <= 13; y++) {
    map[y][authoring.width - 4] = 3;
  }

  return map;
}

function deriveSurfaceSegments(map: TileMap): SurfaceSegment[] {
  const segments: SurfaceSegment[] = [];
  const height = map.length;
  const width = map[0]?.length ?? 0;

  for (let y = 1; y < height - 1; y++) {
    let x = 1;
    while (x < width - 1) {
      const isTopSurface = map[y][x] === 1 && map[y - 1][x] !== 1;
      if (!isTopSurface) {
        x++;
        continue;
      }

      const startX = x;
      while (x < width - 1 && map[y][x] === 1 && map[y - 1][x] !== 1) {
        x++;
      }

      segments.push({
        row: y,
        startX,
        endX: x - 1,
        width: x - startX,
      });
    }
  }

  return segments;
}

function findSpawnSurface(segments: SurfaceSegment[], spawn: LevelAuthoring['spawn']) {
  return segments.find((segment) => segment.row >= spawn.y && spawn.x >= segment.startX && spawn.x <= segment.endX);
}

function isTransitionClearable(from: SurfaceSegment, to: SurfaceSegment) {
  if (to.width < MIN_LANDING_WIDTH_TILES) {
    return false;
  }

  if (to.endX < from.startX || to.startX <= from.startX) {
    return false;
  }

  const gapTiles = Math.max(0, to.startX - from.endX - 1);
  const riseTiles = Math.max(0, from.row - to.row);

  if (riseTiles > MAX_LEVEL_RISE_TILES) {
    return false;
  }

  const adjustedGapAllowance = MAX_LEVEL_FORWARD_GAP_TILES - Math.ceil(riseTiles * 1.5);
  return gapTiles <= Math.max(2, adjustedGapAllowance);
}

export function validateLevelClearability(authoring: LevelAuthoring, map: TileMap) {
  const surfaces = deriveSurfaceSegments(map)
    .filter((segment) => segment.width >= MIN_LANDING_WIDTH_TILES)
    .sort((left, right) => left.startX - right.startX || right.width - left.width);

  const start = findSpawnSurface(surfaces, authoring.spawn);
  if (!start) {
    throw new Error('Level validation failed: could not find a valid starting surface.');
  }

  const goalThresholdX = authoring.width - 24;
  const queue = [start];
  const visited = new Set<string>([`${start.row}:${start.startX}:${start.endX}`]);

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      break;
    }

    if (current.endX >= goalThresholdX) {
      return;
    }

    for (const segment of surfaces) {
      const key = `${segment.row}:${segment.startX}:${segment.endX}`;
      if (visited.has(key)) {
        continue;
      }

      if (!isTransitionClearable(current, segment)) {
        continue;
      }

      visited.add(key);
      queue.push(segment);
    }
  }

  throw new Error(
    `Level validation failed: no clearable route to the goal. Constraints: rise <= ${MAX_LEVEL_RISE_TILES} tiles, gap <= ${MAX_LEVEL_FORWARD_GAP_TILES} tiles.`,
  );
}

function createDecoration(id: string, kind: LevelDecorationKind, tileX: number, tileY: number, widthTiles: number, heightTiles: number, variant?: LevelDecoration['variant'], flipX: boolean = false): LevelDecoration {
  return {
    id,
    kind,
    position: {
      x: tileX * TILE_SIZE + (widthTiles * TILE_SIZE) / 2,
      y: tileY * TILE_SIZE + (heightTiles * TILE_SIZE) / 2,
    },
    width: widthTiles * TILE_SIZE,
    height: heightTiles * TILE_SIZE,
    variant,
    flipX,
  };
}

function createLevelDecorationsForTheme(authoring: LevelAuthoring): LevelDecoration[] {
  const decorations: LevelDecoration[] = [];
  const floorRow = getFloorRow(authoring);

  authoring.groundSegments.forEach((segment, index) => {
    const topRow = floorRow - (segment.depth - 1);
    const bandHeightTiles = authoring.height - topRow;
    decorations.push(
      createDecoration(`backfill_${index + 1}`, 'backfill', segment.startX, topRow, segment.endX - segment.startX, bandHeightTiles),
    );
  });

  authoring.platforms
    .filter((platform) => platform.y <= 18 && platform.width >= 5)
    .forEach((platform, index) => {
      const supportPositions = platform.width >= 8
        ? [platform.x + 1, platform.x + platform.width - 2]
        : [platform.x + Math.floor(platform.width / 2)];

      supportPositions.forEach((supportX, supportIndex) => {
        const topRow = platform.y + (platform.thickness ?? 1);
        const heightTiles = Math.max(2, floorRow - topRow);
        decorations.push(
          createDecoration(`support_${index + 1}_${supportIndex + 1}`, 'support', supportX, topRow, 1, heightTiles),
        );
      });
    });

  authoring.pits.forEach((pit) => {
    decorations.push(
      createDecoration(`${pit.id}_left`, 'trenchBrace', pit.startX, pit.topRow, 1, pit.depth, 'left'),
      createDecoration(`${pit.id}_right`, 'trenchBrace', pit.startX + pit.width - 1, pit.topRow, 1, pit.depth, 'right'),
    );
  });

  authoring.launcherPlacements.forEach((launcher, index) => {
    decorations.push(
      createDecoration(
        `launcher_emplacement_${index + 1}`,
        'launcherEmplacement',
        launcher.tileX - 1,
        launcher.surfaceRow - 1,
        5,
        2,
        'center',
        !launcher.facingRight,
      ),
    );
  });

  if (isNorthernTheme(authoring.theme)) {
    decorations.push(
      createDecoration('ice_banner_1', 'banner', 36, 19, 6, 2, 'center'),
      createDecoration('ice_pipe_cluster_1', 'pipeCluster', 144, 21, 6, 2, 'left'),
      createDecoration('ice_signal_beacon_1', 'signalBeacon', 258, 18, 2, 4, 'center'),
      createDecoration('ice_signal_beacon_2', 'signalBeacon', 512, 18, 2, 4, 'center'),
      createDecoration('ice_catwalk_1', 'catwalk', 340, 10, 10, 1),
      createDecoration('ice_catwalk_2', 'catwalk', 574, 8, 12, 1),
      createDecoration('ice_boss_panel_1', 'bunkerPanel', 724, 17, 18, 1),
      createDecoration('ice_boss_panel_2', 'bunkerPanel', 746, 14, 16, 1),
    );
  } else {
    decorations.push(
      createDecoration('banner_intro_1', 'banner', 32, 20, 6, 2, 'center'),
      createDecoration('banner_mid_1', 'banner', 284, 17, 7, 2, 'center'),
      createDecoration('banner_final_1', 'banner', 530, 17, 7, 2, 'center'),
      createDecoration('pipe_cluster_1', 'pipeCluster', 120, 21, 8, 2, 'left'),
      createDecoration('pipe_cluster_2', 'pipeCluster', 346, 21, 10, 2, 'center'),
      createDecoration('pipe_cluster_3', 'pipeCluster', 618, 21, 10, 2, 'right'),
      createDecoration('signal_beacon_1', 'signalBeacon', 198, 17, 2, 5, 'center'),
      createDecoration('signal_beacon_2', 'signalBeacon', 454, 18, 2, 4, 'center'),
      createDecoration('signal_beacon_3', 'signalBeacon', 726, 13, 2, 5, 'center'),
      createDecoration('catwalk_upper_1', 'catwalk', 248, 6, 10, 1),
      createDecoration('catwalk_upper_2', 'catwalk', 404, 7, 16, 1),
      createDecoration('boss_panel_1', 'bunkerPanel', 690, 18, 18, 1),
      createDecoration('boss_panel_2', 'bunkerPanel', 714, 15, 12, 1),
      createDecoration('boss_panel_3', 'bunkerPanel', 730, 12, 10, 1),
    );
  }

  return decorations;
}

function createLevelLaunchers(authoring: LevelAuthoring): LevelEnemyPlacement[] {
  return authoring.launcherPlacements.map((launcher: LauncherPlacementSpec) => {
    const variant = launcher.variant ?? 'standard';
    const isFishHatch = variant === 'fishHatch';
    const width = isFishHatch ? 64 : 92;
    const height = isFishHatch ? 44 : 74;
    const surfaceY = launcher.surfaceRow * TILE_SIZE;
    const groundSinkY = isFishHatch ? FISH_HATCH_LAUNCHER_WORLD_SINK : 0;
    const patrolTiles = isFishHatch ? undefined : 3;

    return {
      id: launcher.id,
      type: 'launcher',
      position: {
        x: launcher.tileX * TILE_SIZE,
        y: surfaceY - height + groundSinkY,
      },
      width,
      height,
      facingRight: launcher.facingRight,
      attackCooldown: launcher.attackCooldown,
      maxLife: launcher.life,
      variant,
      patrolTiles,
      groundSinkY,
    };
  });
}

function createLevelBearRiders(authoring: LevelAuthoring): LevelEnemyPlacement[] {
  return authoring.bearRiderPlacements.map((bearRider: BearRiderPlacementSpec) => {
    const width = 104;
    const height = 88;
    const surfaceY = bearRider.surfaceRow * TILE_SIZE;

    return {
      id: bearRider.id,
      type: 'bearRider',
      position: {
        x: bearRider.tileX * TILE_SIZE,
        y: surfaceY - height,
      },
      width,
      height,
      facingRight: bearRider.facingRight,
      attackCooldown: bearRider.attackCooldown,
      maxLife: bearRider.life,
      variant: bearRider.variant,
      patrolTiles: bearRider.patrolTiles,
    };
  });
}

function createLevelSurfaceZones(authoring: LevelAuthoring): SurfaceZoneSpec[] {
  return authoring.surfaceZones.map((zone) => ({
    ...zone,
    x: zone.x * TILE_SIZE,
    y: zone.y * TILE_SIZE,
    width: zone.width * TILE_SIZE,
    height: zone.height * TILE_SIZE,
  }));
}

export function buildLevelBundle(levelAuthoring: LevelAuthoring = DEFAULT_LEVEL_1_AUTHORING): LevelBuildBundle {
  const cached = LEVEL_BUNDLE_CACHE.get(levelAuthoring);
  if (cached) {
    return cached;
  }

  const map = createLevelMap(levelAuthoring);
  validateLevelClearability(levelAuthoring, map);

  const hazards = [
    ...levelAuthoring.movingHazards.map(createMovingHazardDefinition),
    ...levelAuthoring.pits.map((pit: PitSpec, index) => createSpikeStrip(`spike_gap_${index + 1}`, pit.startX, pit.width, pit.spikeRow)),
    ...levelAuthoring.upperSpikeStrips.map((strip: SpikeStripSpec) => createSpikeStrip(strip.id, strip.startX, strip.width, strip.tileY)),
  ];

  const bundle = {
    map,
    hazards,
    decorations: createLevelDecorationsForTheme(levelAuthoring),
    enemyPlacements: [
      ...createLevelLaunchers(levelAuthoring),
      ...createLevelBearRiders(levelAuthoring),
    ],
    surfaceZones: createLevelSurfaceZones(levelAuthoring),
  };

  LEVEL_BUNDLE_CACHE.set(levelAuthoring, bundle);
  return bundle;
}

export function buildLevel1Bundle(level1Authoring: LevelAuthoring = DEFAULT_LEVEL_1_AUTHORING): LevelBuildBundle {
  return buildLevelBundle(level1Authoring);
}

const DEFAULT_LEVEL_1_BUNDLE = buildLevelBundle(DEFAULT_LEVEL_1_AUTHORING);

export const PARKOUR_MAP_1 = DEFAULT_LEVEL_1_BUNDLE.map;
export const MAPS = [PARKOUR_MAP_1];

export function getMapData(mapIndex: number = LEVEL_1_MAP_INDEX, customLayout?: number[][], levelAuthoring?: LevelAuthoring) {
  if (customLayout) {
    return customLayout;
  }

  const safeIndex = ((mapIndex % MAPS.length) + MAPS.length) % MAPS.length;
  if (safeIndex !== LEVEL_1_MAP_INDEX) {
    return MAPS[safeIndex];
  }

  return (levelAuthoring ? buildLevelBundle(levelAuthoring) : DEFAULT_LEVEL_1_BUNDLE).map;
}

export function getMovingHazards(mapIndex: number = LEVEL_1_MAP_INDEX, timer: number = 0, customLayout?: number[][], levelAuthoring?: LevelAuthoring): Record<string, MovingHazardState> {
  if (customLayout || mapIndex < 0) {
    return {};
  }

  const safeIndex = ((mapIndex % MAPS.length) + MAPS.length) % MAPS.length;
  const definitions = safeIndex === LEVEL_1_MAP_INDEX
    ? (levelAuthoring ? buildLevelBundle(levelAuthoring) : DEFAULT_LEVEL_1_BUNDLE).hazards
    : [];

  return Object.fromEntries(
    definitions.map((definition) => {
      const travel = Math.sin(timer * definition.speed + definition.phase) * definition.amplitude;
      const position = {
        x: definition.basePosition.x + (definition.axis === 'x' ? travel : 0),
        y: definition.basePosition.y + (definition.axis === 'y' ? travel : 0),
      };

      return [
        definition.id,
        {
          id: definition.id,
          kind: definition.kind,
          position,
          width: definition.width,
          height: definition.height,
          rotation: definition.kind === 'blade'
            ? timer * 7 + definition.phase
            : definition.kind === 'iceTrap'
              ? 0
              : Math.sin(timer * definition.speed * 0.75 + definition.phase) * 0.1,
          axis: definition.axis,
          range: definition.amplitude,
          cycle: timer * definition.speed + definition.phase,
        } satisfies MovingHazardState,
      ];
    }),
  );
}

export function getLevelDecorations(mapIndex: number = LEVEL_1_MAP_INDEX, customLayout?: number[][], levelAuthoring?: LevelAuthoring) {
  if (customLayout || mapIndex < 0) {
    return [];
  }

  const safeIndex = ((mapIndex % MAPS.length) + MAPS.length) % MAPS.length;
  return safeIndex === LEVEL_1_MAP_INDEX
    ? (levelAuthoring ? buildLevelBundle(levelAuthoring) : DEFAULT_LEVEL_1_BUNDLE).decorations
    : [];
}

export function getLevelEnemyPlacements(mapIndex: number = LEVEL_1_MAP_INDEX, customLayout?: number[][], levelAuthoring?: LevelAuthoring) {
  if (customLayout || mapIndex < 0) {
    return [];
  }

  const safeIndex = ((mapIndex % MAPS.length) + MAPS.length) % MAPS.length;
  return safeIndex === LEVEL_1_MAP_INDEX
    ? (levelAuthoring ? buildLevelBundle(levelAuthoring) : DEFAULT_LEVEL_1_BUNDLE).enemyPlacements
    : [];
}

export function getLevelSurfaceZones(mapIndex: number = LEVEL_1_MAP_INDEX, customLayout?: number[][], levelAuthoring?: LevelAuthoring) {
  if (customLayout || mapIndex < 0) {
    return [];
  }

  const safeIndex = ((mapIndex % MAPS.length) + MAPS.length) % MAPS.length;
  return safeIndex === LEVEL_1_MAP_INDEX
    ? (levelAuthoring ? buildLevelBundle(levelAuthoring) : DEFAULT_LEVEL_1_BUNDLE).surfaceZones
    : [];
}
