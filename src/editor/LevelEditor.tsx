import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { LevelAuthoring } from '../game/shared/levelAuthoring';
import { getBackendAuthorizedHeaders } from '../game/shared/backend';
import type {
  EditorCollection,
  EditorLevelSummary,
  EditorLevelsResponse,
  EditorLibraryGroup,
  EditorLibraryItem,
  EditorLibraryResponse,
  EditorLevelResponse,
  EditorPrefab,
  EditorPrefabCollection,
  EditorPrefabPart,
  EditorSaveResponse,
  EditorStatusResponse,
  ImportedAssetPack,
  EditorUploadedAsset,
} from './editorTypes';

type Selection =
  | { collection: 'spawn' }
  | { collection: Exclude<EditorCollection, 'spawn'> | 'artPlacements'; index: number };

type RenderItem = {
  key: string;
  label: string;
  selection: Selection;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  zIndex: number;
  kind?: 'gameplay' | 'art';
  imageUrl?: string;
  assetLabel?: string;
  assetUrl?: string;
  assetId?: string;
  flipX?: boolean;
  opacity?: number;
};

type DragState = {
  selection: Selection;
  startTileX: number;
  startTileY: number;
  baseAuthoring: LevelAuthoring;
};

type ResizeHandle = 'east' | 'south' | 'south-east';

type ResizeState = {
  selection: Selection;
  handle: ResizeHandle;
  startTileX: number;
  startTileY: number;
  baseAuthoring: LevelAuthoring;
};

type PaletteSelection =
  | { kind: 'tool'; item: EditorLibraryItem }
  | { kind: 'prefab'; prefab: EditorPrefab }
  | { kind: 'art'; asset: EditorUploadedAsset }
  | null;

type ComposerState = {
  label: string;
  description: string;
  color: string;
  parts: EditorPrefabPart[];
  anchor: { x: number; y: number } | null;
};

type QuickFieldSpec = {
  key: string;
  label: string;
  type: 'number' | 'boolean' | 'text' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string }[];
};

type CreateLevelState = {
  label: string;
  width: number;
  height: number;
  copyFromLevelId: string;
};

type UploadState = {
  label: string;
  category: EditorUploadedAsset['category'];
  file: File | null;
  status: string;
};

const TILE_VIEW_SIZE = 18;

function cloneAuthoring(authoring: LevelAuthoring) {
  return structuredClone(authoring);
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function clampTileX(value: number, authoring: LevelAuthoring) {
  return clamp(Math.round(value), 1, Math.max(1, authoring.width - 2));
}

function clampTileY(value: number, authoring: LevelAuthoring) {
  return clamp(Math.round(value), 1, Math.max(1, authoring.height - 2));
}

function getFloorRow(authoring: LevelAuthoring) {
  return authoring.height - 2;
}

function createSignature(authoring: LevelAuthoring | null) {
  return authoring ? JSON.stringify(authoring) : '';
}

function getUniqueId(prefix: string, usedIds: string[]) {
  let counter = 1;
  let candidate = `${prefix}_${counter}`;
  while (usedIds.includes(candidate)) {
    counter += 1;
    candidate = `${prefix}_${counter}`;
  }
  return candidate;
}

function isSelectionEqual(left: Selection | null, right: Selection | null) {
  if (!left || !right) {
    return left === right;
  }

  const leftIndex = 'index' in left ? left.index : -1;
  const rightIndex = 'index' in right ? right.index : -1;
  return left.collection === right.collection && leftIndex === rightIndex;
}

function isPaletteSelectionActive(entry: PaletteSelection, palette: PaletteSelection) {
  if (!entry || !palette || entry.kind !== palette.kind) {
    return false;
  }

  if (entry.kind === 'tool' && palette.kind === 'tool') {
    return entry.item.id === palette.item.id;
  }

  if (entry.kind === 'prefab' && palette.kind === 'prefab') {
    return entry.prefab.id === palette.prefab.id;
  }

  if (entry.kind === 'art' && palette.kind === 'art') {
    return entry.asset.id === palette.asset.id;
  }

  return false;
}

function getDefaultArtPlacementSize(asset: EditorUploadedAsset) {
  switch (asset.category) {
    case 'background':
      return { width: 14, height: 8 };
    case 'character':
      return { width: 5, height: 6 };
    case 'ui':
      return { width: 8, height: 4 };
    case 'fx':
      return { width: 5, height: 5 };
    default:
      return { width: 6, height: 4 };
  }
}

function getDefaultArtZIndex(asset: EditorUploadedAsset) {
  switch (asset.category) {
    case 'background':
      return -20;
    case 'ui':
      return 30;
    case 'character':
      return 10;
    case 'fx':
      return 15;
    default:
      return 0;
  }
}

function getRenderItems(authoring: LevelAuthoring): RenderItem[] {
  const floorRow = getFloorRow(authoring);
  const artPlacements = authoring.artPlacements ?? [];
  const items: RenderItem[] = [{
    key: 'spawn',
    label: 'Spawn',
    selection: { collection: 'spawn' },
    x: authoring.spawn.x,
    y: authoring.spawn.y,
    width: 1,
    height: 1,
    color: '#38bdf8',
    zIndex: 60,
  }];

  authoring.groundSegments.forEach((segment, index) => {
    items.push({
      key: `ground-${index}`,
      label: `Ground ${index + 1}`,
      selection: { collection: 'groundSegments', index },
      x: segment.startX,
      y: floorRow - (segment.depth - 1),
      width: Math.max(1, segment.endX - segment.startX),
      height: segment.depth,
      color: '#2563eb',
      zIndex: 10,
    });
  });

  authoring.platforms.forEach((platform, index) => {
    items.push({
      key: `platform-${index}`,
      label: `Platform ${index + 1}`,
      selection: { collection: 'platforms', index },
      x: platform.x,
      y: platform.y,
      width: platform.width,
      height: platform.thickness ?? 1,
      color: '#f8fafc',
      zIndex: 20,
    });
  });

  authoring.solidRects.forEach((solid, index) => {
    items.push({
      key: `solid-${index}`,
      label: `Solid ${index + 1}`,
      selection: { collection: 'solidRects', index },
      x: solid.x,
      y: solid.y,
      width: solid.width,
      height: solid.height,
      color: '#64748b',
      zIndex: 25,
    });
  });

  authoring.stairs.forEach((stair, index) => {
    const stepWidth = stair.stepWidth ?? 2;
    const width = stair.steps * stepWidth;
    items.push({
      key: `stair-${index}`,
      label: `Stairs ${index + 1}`,
      selection: { collection: 'stairs', index },
      x: stair.direction === 'right' ? stair.x : stair.x - width + stepWidth,
      y: stair.y - stair.steps + 1,
      width,
      height: stair.steps,
      color: '#94a3b8',
      zIndex: 26,
    });
  });

  authoring.pits.forEach((pit, index) => {
    items.push({
      key: `pit-${index}`,
      label: pit.id,
      selection: { collection: 'pits', index },
      x: pit.startX,
      y: pit.topRow,
      width: pit.width,
      height: pit.depth,
      color: '#ef4444',
      zIndex: 15,
    });
  });

  authoring.movingHazards.forEach((hazard, index) => {
    items.push({
      key: `hazard-${index}`,
      label: hazard.id,
      selection: { collection: 'movingHazards', index },
      x: hazard.tileX,
      y: hazard.tileY,
      width: Math.max(1, Math.ceil(hazard.width / 32)),
      height: Math.max(1, Math.ceil(hazard.height / 32)),
      color: hazard.kind === 'blade' ? '#f97316' : '#eab308',
      zIndex: 30,
    });
  });

  authoring.upperSpikeStrips.forEach((strip, index) => {
    items.push({
      key: `spike-strip-${index}`,
      label: strip.id,
      selection: { collection: 'upperSpikeStrips', index },
      x: strip.startX,
      y: strip.tileY,
      width: strip.width,
      height: 1,
      color: '#fb7185',
      zIndex: 35,
    });
  });

  authoring.launcherPlacements.forEach((launcher, index) => {
    const isFishHatch = launcher.variant === 'fishHatch';
    items.push({
      key: `launcher-${index}`,
      label: launcher.id,
      selection: { collection: 'launcherPlacements', index },
      x: isFishHatch ? launcher.tileX : launcher.tileX - 1,
      y: isFishHatch ? launcher.surfaceRow - 1 : launcher.surfaceRow - 2,
      width: isFishHatch ? 2 : 3,
      height: isFishHatch ? 1 : 2,
      color: '#22c55e',
      zIndex: 40,
    });
  });

  authoring.surfaceZones.forEach((zone, index) => {
    items.push({
      key: `surface-zone-${index}`,
      label: zone.id,
      selection: { collection: 'surfaceZones', index },
      x: zone.x,
      y: zone.y,
      width: zone.width,
      height: zone.height,
      color: '#38bdf8',
      zIndex: 22,
    });
  });

  authoring.bearRiderPlacements.forEach((bearRider, index) => {
    items.push({
      key: `bear-rider-${index}`,
      label: bearRider.id,
      selection: { collection: 'bearRiderPlacements', index },
      x: bearRider.tileX - 2,
      y: bearRider.surfaceRow - 3,
      width: 4,
      height: 3,
      color: bearRider.variant === 'lancer' ? '#f97316' : '#06b6d4',
      zIndex: 41,
    });
  });

  artPlacements.forEach((art, index) => {
    const parsedZIndex = Number(art.zIndex);
    items.push({
      key: `art-${index}`,
      label: art.assetLabel || art.id,
      selection: { collection: 'artPlacements', index },
      x: art.tileX,
      y: art.tileY,
      width: Math.max(1, art.tileWidth),
      height: Math.max(1, art.tileHeight),
      color: '#ffffff',
      zIndex: Number.isFinite(parsedZIndex) ? parsedZIndex : 0,
      kind: 'art',
      imageUrl: art.assetUrl,
      assetLabel: art.assetLabel,
      assetUrl: art.assetUrl,
      assetId: art.assetId,
      flipX: art.flipX,
      opacity: art.opacity,
    });
  });

  return items;
}

function getSelectedValue(authoring: LevelAuthoring, selection: Selection | null) {
  if (!selection) {
    return null;
  }

  if (selection.collection === 'spawn') {
    return authoring.spawn;
  }

  return authoring[selection.collection][selection.index];
}

function updateSelectedValue(authoring: LevelAuthoring, selection: Selection, value: unknown) {
  const next = cloneAuthoring(authoring);

  if (selection.collection === 'spawn') {
    next.spawn = value as LevelAuthoring['spawn'];
    return next;
  }

  next[selection.collection][selection.index] = value as never;
  return next;
}

function createItemFromTool(tool: EditorLibraryItem, tileX: number, tileY: number, authoring: LevelAuthoring) {
  const next = cloneAuthoring(authoring);

  if (tool.collection === 'spawn') {
    next.spawn = { x: clampTileX(tileX, authoring), y: clampTileY(tileY, authoring) };
    return { next, selection: { collection: 'spawn' } as Selection };
  }

  if (tool.collection === 'groundSegments') {
    next.groundSegments.push({ startX: clampTileX(tileX, authoring), endX: clampTileX(tileX + 12, authoring), depth: 2 });
    return { next, selection: { collection: 'groundSegments', index: next.groundSegments.length - 1 } as Selection };
  }

  if (tool.collection === 'platforms') {
    next.platforms.push({ x: clampTileX(tileX, authoring), y: clampTileY(tileY, authoring), width: 6, thickness: 1 });
    return { next, selection: { collection: 'platforms', index: next.platforms.length - 1 } as Selection };
  }

  if (tool.collection === 'solidRects') {
    next.solidRects.push({ x: clampTileX(tileX, authoring), y: clampTileY(tileY, authoring), width: 3, height: 4, tile: 1 });
    return { next, selection: { collection: 'solidRects', index: next.solidRects.length - 1 } as Selection };
  }

  if (tool.collection === 'stairs') {
    next.stairs.push({ x: clampTileX(tileX, authoring), y: clampTileY(tileY, authoring), steps: 6, direction: 'right', stepWidth: 2 });
    return { next, selection: { collection: 'stairs', index: next.stairs.length - 1 } as Selection };
  }

  if (tool.collection === 'pits') {
    next.pits.push({
      id: getUniqueId('pit', next.pits.map((pit) => pit.id)),
      startX: clampTileX(tileX, authoring),
      width: 6,
      topRow: clampTileY(tileY, authoring),
      depth: 2,
      spikeRow: clampTileY(tileY + 2, authoring),
    });
    return { next, selection: { collection: 'pits', index: next.pits.length - 1 } as Selection };
  }

  if (tool.collection === 'movingHazards') {
    next.movingHazards.push({
      id: getUniqueId('hazard', next.movingHazards.map((hazard) => hazard.id)),
      kind: tool.id === 'barrier' ? 'barrier' : tool.id === 'ice-trap' ? 'iceTrap' : 'blade',
      tileX: clampTileX(tileX, authoring),
      tileY: clampTileY(tileY, authoring),
      width: tool.id === 'barrier' ? 120 : tool.id === 'ice-trap' ? 64 : 74,
      height: tool.id === 'barrier' ? 22 : tool.id === 'ice-trap' ? 96 : 74,
      axis: tool.id === 'ice-trap' ? 'y' : 'x',
      amplitudeTiles: tool.id === 'ice-trap' ? 0.8 : 3,
      speed: tool.id === 'ice-trap' ? 1.1 : 1.4,
      phase: 0,
    });
    return { next, selection: { collection: 'movingHazards', index: next.movingHazards.length - 1 } as Selection };
  }

  if (tool.collection === 'upperSpikeStrips') {
    next.upperSpikeStrips.push({
      id: getUniqueId('spike_strip', next.upperSpikeStrips.map((strip) => strip.id)),
      startX: clampTileX(tileX, authoring),
      width: 6,
      tileY: clampTileY(tileY, authoring),
    });
    return { next, selection: { collection: 'upperSpikeStrips', index: next.upperSpikeStrips.length - 1 } as Selection };
  }

  if (tool.collection === 'surfaceZones') {
    next.surfaceZones.push({
      id: getUniqueId('surface_zone', next.surfaceZones.map((zone) => zone.id)),
      kind: 'ice',
      x: clampTileX(tileX, authoring),
      y: clampTileY(tileY, authoring),
      width: 8,
      height: 2,
      frictionMultiplier: 0.22,
      accelerationMultiplier: 0.78,
    });
    return { next, selection: { collection: 'surfaceZones', index: next.surfaceZones.length - 1 } as Selection };
  }

  if (tool.collection === 'bearRiderPlacements') {
    next.bearRiderPlacements.push({
      id: getUniqueId('bear_rider', next.bearRiderPlacements.map((entry) => entry.id)),
      tileX: clampTileX(tileX, authoring),
      surfaceRow: clampTileY(tileY, authoring),
      patrolTiles: 12,
      facingRight: true,
      attackCooldown: 1.5,
      life: 90,
      variant: tool.id === 'bear-rider-lancer' ? 'lancer' : 'rifle',
    });
    return { next, selection: { collection: 'bearRiderPlacements', index: next.bearRiderPlacements.length - 1 } as Selection };
  }

  next.launcherPlacements.push({
    id: getUniqueId('launcher', next.launcherPlacements.map((launcher) => launcher.id)),
    tileX: clampTileX(tileX, authoring),
    surfaceRow: clampTileY(tileY, authoring),
    facingRight: true,
    attackCooldown: 1.8,
    life: 60,
  });
  return { next, selection: { collection: 'launcherPlacements', index: next.launcherPlacements.length - 1 } as Selection };
}

function createArtPlacementFromAsset(asset: EditorUploadedAsset, tileX: number, tileY: number, authoring: LevelAuthoring) {
  const next = cloneAuthoring(authoring);
  const size = getDefaultArtPlacementSize(asset);
  next.artPlacements.push({
    id: getUniqueId('art', next.artPlacements.map((placement) => placement.id)),
    assetId: asset.id,
    assetLabel: asset.label,
    assetUrl: asset.urlPath,
    tileX: clampTileX(tileX, authoring),
    tileY: clampTileY(tileY, authoring),
    tileWidth: size.width,
    tileHeight: size.height,
    zIndex: getDefaultArtZIndex(asset),
    opacity: 1,
    flipX: false,
  });

  return {
    next,
    selection: { collection: 'artPlacements', index: next.artPlacements.length - 1 } as Selection,
  };
}

function updateSelectionPosition(authoring: LevelAuthoring, selection: Selection, deltaX: number, deltaY: number) {
  const next = cloneAuthoring(authoring);

  if (selection.collection === 'spawn') {
    next.spawn.x = clampTileX(next.spawn.x + deltaX, next);
    next.spawn.y = clampTileY(next.spawn.y + deltaY, next);
    return next;
  }

  switch (selection.collection) {
    case 'groundSegments':
      next.groundSegments[selection.index].startX = clampTileX(next.groundSegments[selection.index].startX + deltaX, next);
      next.groundSegments[selection.index].endX = clampTileX(next.groundSegments[selection.index].endX + deltaX, next);
      break;
    case 'platforms':
      next.platforms[selection.index].x = clampTileX(next.platforms[selection.index].x + deltaX, next);
      next.platforms[selection.index].y = clampTileY(next.platforms[selection.index].y + deltaY, next);
      break;
    case 'solidRects':
      next.solidRects[selection.index].x = clampTileX(next.solidRects[selection.index].x + deltaX, next);
      next.solidRects[selection.index].y = clampTileY(next.solidRects[selection.index].y + deltaY, next);
      break;
    case 'stairs':
      next.stairs[selection.index].x = clampTileX(next.stairs[selection.index].x + deltaX, next);
      next.stairs[selection.index].y = clampTileY(next.stairs[selection.index].y + deltaY, next);
      break;
    case 'pits':
      next.pits[selection.index].startX = clampTileX(next.pits[selection.index].startX + deltaX, next);
      next.pits[selection.index].topRow = clampTileY(next.pits[selection.index].topRow + deltaY, next);
      next.pits[selection.index].spikeRow = clampTileY(next.pits[selection.index].spikeRow + deltaY, next);
      break;
    case 'movingHazards':
      next.movingHazards[selection.index].tileX = clampTileX(next.movingHazards[selection.index].tileX + deltaX, next);
      next.movingHazards[selection.index].tileY = clampTileY(next.movingHazards[selection.index].tileY + deltaY, next);
      break;
    case 'upperSpikeStrips':
      next.upperSpikeStrips[selection.index].startX = clampTileX(next.upperSpikeStrips[selection.index].startX + deltaX, next);
      next.upperSpikeStrips[selection.index].tileY = clampTileY(next.upperSpikeStrips[selection.index].tileY + deltaY, next);
      break;
    case 'launcherPlacements':
      next.launcherPlacements[selection.index].tileX = clampTileX(next.launcherPlacements[selection.index].tileX + deltaX, next);
      next.launcherPlacements[selection.index].surfaceRow = clampTileY(next.launcherPlacements[selection.index].surfaceRow + deltaY, next);
      break;
    case 'surfaceZones':
      next.surfaceZones[selection.index].x = clampTileX(next.surfaceZones[selection.index].x + deltaX, next);
      next.surfaceZones[selection.index].y = clampTileY(next.surfaceZones[selection.index].y + deltaY, next);
      break;
    case 'bearRiderPlacements':
      next.bearRiderPlacements[selection.index].tileX = clampTileX(next.bearRiderPlacements[selection.index].tileX + deltaX, next);
      next.bearRiderPlacements[selection.index].surfaceRow = clampTileY(next.bearRiderPlacements[selection.index].surfaceRow + deltaY, next);
      break;
    case 'artPlacements':
      next.artPlacements[selection.index].tileX = clampTileX(next.artPlacements[selection.index].tileX + deltaX, next);
      next.artPlacements[selection.index].tileY = clampTileY(next.artPlacements[selection.index].tileY + deltaY, next);
      break;
  }

  return next;
}

function deleteSelection(authoring: LevelAuthoring, selection: Selection) {
  const next = cloneAuthoring(authoring);
  if (selection.collection !== 'spawn') {
    next[selection.collection].splice(selection.index, 1);
  }
  return next;
}

function getSelectionAnchor(authoring: LevelAuthoring, selection: Selection) {
  const item = getRenderItems(authoring).find((entry) => isSelectionEqual(entry.selection, selection));
  if (!item) {
    return null;
  }
  return { x: item.x, y: item.y };
}

function createPrefabPartFromSelection(authoring: LevelAuthoring, selection: Selection, anchor: { x: number; y: number }): EditorPrefabPart | null {
  if (selection.collection === 'spawn' || selection.collection === 'artPlacements') {
    return null;
  }

  const rawValue = structuredClone(getSelectedValue(authoring, selection)) as Record<string, unknown>;

  switch (selection.collection) {
    case 'groundSegments':
      rawValue.startX = Number(rawValue.startX) - anchor.x;
      rawValue.endX = Number(rawValue.endX) - anchor.x;
      break;
    case 'platforms':
      rawValue.x = Number(rawValue.x) - anchor.x;
      rawValue.y = Number(rawValue.y) - anchor.y;
      break;
    case 'solidRects':
      rawValue.x = Number(rawValue.x) - anchor.x;
      rawValue.y = Number(rawValue.y) - anchor.y;
      break;
    case 'stairs':
      rawValue.x = Number(rawValue.x) - anchor.x;
      rawValue.y = Number(rawValue.y) - anchor.y;
      break;
    case 'pits':
      rawValue.startX = Number(rawValue.startX) - anchor.x;
      rawValue.topRow = Number(rawValue.topRow) - anchor.y;
      rawValue.spikeRow = Number(rawValue.spikeRow) - anchor.y;
      break;
    case 'movingHazards':
      rawValue.tileX = Number(rawValue.tileX) - anchor.x;
      rawValue.tileY = Number(rawValue.tileY) - anchor.y;
      break;
    case 'upperSpikeStrips':
      rawValue.startX = Number(rawValue.startX) - anchor.x;
      rawValue.tileY = Number(rawValue.tileY) - anchor.y;
      break;
    case 'launcherPlacements':
      rawValue.tileX = Number(rawValue.tileX) - anchor.x;
      rawValue.surfaceRow = Number(rawValue.surfaceRow) - anchor.y;
      break;
    case 'surfaceZones':
      rawValue.x = Number(rawValue.x) - anchor.x;
      rawValue.y = Number(rawValue.y) - anchor.y;
      break;
    case 'bearRiderPlacements':
      rawValue.tileX = Number(rawValue.tileX) - anchor.x;
      rawValue.surfaceRow = Number(rawValue.surfaceRow) - anchor.y;
      break;
  }

  return {
    collection: selection.collection as EditorPrefabCollection,
    value: rawValue,
  };
}

function createUniquePartValue(authoring: LevelAuthoring, part: EditorPrefabPart, tileX: number, tileY: number) {
  const value = structuredClone(part.value) as Record<string, unknown>;

  switch (part.collection) {
    case 'groundSegments':
      value.startX = clampTileX(tileX + Number(value.startX), authoring);
      value.endX = clampTileX(tileX + Number(value.endX), authoring);
      break;
    case 'platforms':
      value.x = clampTileX(tileX + Number(value.x), authoring);
      value.y = clampTileY(tileY + Number(value.y), authoring);
      break;
    case 'solidRects':
      value.x = clampTileX(tileX + Number(value.x), authoring);
      value.y = clampTileY(tileY + Number(value.y), authoring);
      break;
    case 'stairs':
      value.x = clampTileX(tileX + Number(value.x), authoring);
      value.y = clampTileY(tileY + Number(value.y), authoring);
      break;
    case 'pits':
      value.id = getUniqueId('pit', authoring.pits.map((entry) => entry.id));
      value.startX = clampTileX(tileX + Number(value.startX), authoring);
      value.topRow = clampTileY(tileY + Number(value.topRow), authoring);
      value.spikeRow = clampTileY(tileY + Number(value.spikeRow), authoring);
      break;
    case 'movingHazards':
      value.id = getUniqueId('hazard', authoring.movingHazards.map((entry) => entry.id));
      value.tileX = clampTileX(tileX + Number(value.tileX), authoring);
      value.tileY = clampTileY(tileY + Number(value.tileY), authoring);
      break;
    case 'upperSpikeStrips':
      value.id = getUniqueId('spike_strip', authoring.upperSpikeStrips.map((entry) => entry.id));
      value.startX = clampTileX(tileX + Number(value.startX), authoring);
      value.tileY = clampTileY(tileY + Number(value.tileY), authoring);
      break;
    case 'launcherPlacements':
      value.id = getUniqueId('launcher', authoring.launcherPlacements.map((entry) => entry.id));
      value.tileX = clampTileX(tileX + Number(value.tileX), authoring);
      value.surfaceRow = clampTileY(tileY + Number(value.surfaceRow), authoring);
      break;
    case 'surfaceZones':
      value.id = getUniqueId('surface_zone', authoring.surfaceZones.map((entry) => entry.id));
      value.x = clampTileX(tileX + Number(value.x), authoring);
      value.y = clampTileY(tileY + Number(value.y), authoring);
      break;
    case 'bearRiderPlacements':
      value.id = getUniqueId('bear_rider', authoring.bearRiderPlacements.map((entry) => entry.id));
      value.tileX = clampTileX(tileX + Number(value.tileX), authoring);
      value.surfaceRow = clampTileY(tileY + Number(value.surfaceRow), authoring);
      break;
  }

  return value;
}

function applyPrefabToAuthoring(authoring: LevelAuthoring, prefab: EditorPrefab, tileX: number, tileY: number) {
  const next = cloneAuthoring(authoring);

  prefab.parts.forEach((part) => {
    const value = createUniquePartValue(next, part, tileX, tileY);
    switch (part.collection) {
      case 'groundSegments':
        next.groundSegments.push(value as LevelAuthoring['groundSegments'][number]);
        break;
      case 'platforms':
        next.platforms.push(value as LevelAuthoring['platforms'][number]);
        break;
      case 'solidRects':
        next.solidRects.push(value as LevelAuthoring['solidRects'][number]);
        break;
      case 'stairs':
        next.stairs.push(value as LevelAuthoring['stairs'][number]);
        break;
      case 'pits':
        next.pits.push(value as LevelAuthoring['pits'][number]);
        break;
      case 'movingHazards':
        next.movingHazards.push(value as LevelAuthoring['movingHazards'][number]);
        break;
      case 'upperSpikeStrips':
        next.upperSpikeStrips.push(value as LevelAuthoring['upperSpikeStrips'][number]);
        break;
      case 'launcherPlacements':
        next.launcherPlacements.push(value as LevelAuthoring['launcherPlacements'][number]);
        break;
      case 'surfaceZones':
        next.surfaceZones.push(value as LevelAuthoring['surfaceZones'][number]);
        break;
      case 'bearRiderPlacements':
        next.bearRiderPlacements.push(value as LevelAuthoring['bearRiderPlacements'][number]);
        break;
    }
  });

  return next;
}

function getSelectionLabel(selection: Selection | null) {
  if (!selection) {
    return 'Nothing Selected';
  }

  if (selection.collection === 'spawn') {
    return 'Spawn';
  }

  if (selection.collection === 'artPlacements') {
    return 'Art Placement';
  }

  return selection.collection;
}

function getQuickFieldSpecs(selection: Selection | null): QuickFieldSpec[] {
  if (!selection) {
    return [];
  }

  switch (selection.collection) {
    case 'spawn':
      return [
        { key: 'x', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'y', label: 'Y', type: 'number', min: 1, step: 1 },
      ];
    case 'groundSegments':
      return [
        { key: 'startX', label: 'Start', type: 'number', min: 1, step: 1 },
        { key: 'endX', label: 'End', type: 'number', min: 1, step: 1 },
        { key: 'depth', label: 'Depth', type: 'number', min: 1, step: 1 },
      ];
    case 'platforms':
      return [
        { key: 'x', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'y', label: 'Y', type: 'number', min: 1, step: 1 },
        { key: 'width', label: 'Width', type: 'number', min: 1, step: 1 },
        { key: 'thickness', label: 'Thick', type: 'number', min: 1, step: 1 },
      ];
    case 'solidRects':
      return [
        { key: 'x', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'y', label: 'Y', type: 'number', min: 1, step: 1 },
        { key: 'width', label: 'Width', type: 'number', min: 1, step: 1 },
        { key: 'height', label: 'Height', type: 'number', min: 1, step: 1 },
      ];
    case 'stairs':
      return [
        { key: 'direction', label: 'Direction', type: 'select', options: [{ label: 'Right', value: 'right' }, { label: 'Left', value: 'left' }] },
        { key: 'x', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'y', label: 'Y', type: 'number', min: 1, step: 1 },
        { key: 'steps', label: 'Steps', type: 'number', min: 1, step: 1 },
        { key: 'stepWidth', label: 'Step W', type: 'number', min: 1, step: 1 },
      ];
    case 'pits':
      return [
        { key: 'id', label: 'Id', type: 'text' },
        { key: 'startX', label: 'Start', type: 'number', min: 1, step: 1 },
        { key: 'width', label: 'Width', type: 'number', min: 1, step: 1 },
        { key: 'topRow', label: 'Top', type: 'number', min: 1, step: 1 },
        { key: 'depth', label: 'Depth', type: 'number', min: 1, step: 1 },
        { key: 'spikeRow', label: 'Spikes', type: 'number', min: 1, step: 1 },
      ];
    case 'movingHazards':
      return [
        { key: 'id', label: 'Id', type: 'text' },
        { key: 'kind', label: 'Kind', type: 'select', options: [{ label: 'Blade', value: 'blade' }, { label: 'Barrier', value: 'barrier' }, { label: 'Ice Trap', value: 'iceTrap' }] },
        { key: 'axis', label: 'Axis', type: 'select', options: [{ label: 'Horizontal', value: 'x' }, { label: 'Vertical', value: 'y' }] },
        { key: 'tileX', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'tileY', label: 'Y', type: 'number', min: 1, step: 1 },
        { key: 'amplitudeTiles', label: 'Amp', type: 'number', min: 0, step: 0.25 },
        { key: 'speed', label: 'Speed', type: 'number', min: 0, step: 0.05 },
      ];
    case 'upperSpikeStrips':
      return [
        { key: 'id', label: 'Id', type: 'text' },
        { key: 'startX', label: 'Start', type: 'number', min: 1, step: 1 },
        { key: 'width', label: 'Width', type: 'number', min: 1, step: 1 },
        { key: 'tileY', label: 'Y', type: 'number', min: 1, step: 1 },
      ];
    case 'launcherPlacements':
      return [
        { key: 'id', label: 'Id', type: 'text' },
        { key: 'tileX', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'surfaceRow', label: 'Row', type: 'number', min: 1, step: 1 },
        { key: 'attackCooldown', label: 'Cooldown', type: 'number', min: 0.25, step: 0.1 },
        { key: 'life', label: 'Life', type: 'number', min: 1, step: 1 },
        { key: 'facingRight', label: 'Face Right', type: 'boolean' },
      ];
    case 'surfaceZones':
      return [
        { key: 'id', label: 'Id', type: 'text' },
        { key: 'x', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'y', label: 'Y', type: 'number', min: 1, step: 1 },
        { key: 'width', label: 'Width', type: 'number', min: 1, step: 1 },
        { key: 'height', label: 'Height', type: 'number', min: 1, step: 1 },
        { key: 'frictionMultiplier', label: 'Friction', type: 'number', min: 0.02, max: 1, step: 0.02 },
        { key: 'accelerationMultiplier', label: 'Accel', type: 'number', min: 0.02, max: 1, step: 0.02 },
      ];
    case 'bearRiderPlacements':
      return [
        { key: 'id', label: 'Id', type: 'text' },
        { key: 'variant', label: 'Variant', type: 'select', options: [{ label: 'Rifle', value: 'rifle' }, { label: 'Lancer', value: 'lancer' }] },
        { key: 'tileX', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'surfaceRow', label: 'Row', type: 'number', min: 1, step: 1 },
        { key: 'patrolTiles', label: 'Patrol', type: 'number', min: 2, step: 1 },
        { key: 'attackCooldown', label: 'Cooldown', type: 'number', min: 0.25, step: 0.1 },
        { key: 'life', label: 'Life', type: 'number', min: 1, step: 1 },
        { key: 'facingRight', label: 'Face Right', type: 'boolean' },
      ];
    case 'artPlacements':
      return [
        { key: 'id', label: 'Id', type: 'text' },
        { key: 'tileX', label: 'X', type: 'number', min: 1, step: 1 },
        { key: 'tileY', label: 'Y', type: 'number', min: 1, step: 1 },
        { key: 'tileWidth', label: 'Width', type: 'number', min: 1, step: 1 },
        { key: 'tileHeight', label: 'Height', type: 'number', min: 1, step: 1 },
        { key: 'zIndex', label: 'Layer', type: 'number', min: -999, max: 999, step: 1 },
        { key: 'opacity', label: 'Opacity', type: 'number', min: 0, max: 1, step: 0.05 },
        { key: 'flipX', label: 'Flip X', type: 'boolean' },
      ];
    default:
      return [];
  }
}

function updateSelectedField(authoring: LevelAuthoring, selection: Selection, fieldKey: string, nextValue: number | boolean | string) {
  const next = cloneAuthoring(authoring);
  const target = selection.collection === 'spawn'
    ? next.spawn as Record<string, unknown>
    : next[selection.collection][selection.index] as Record<string, unknown>;

  target[fieldKey] = nextValue;
  return next;
}

function resizeSelection(authoring: LevelAuthoring, selection: Selection, handle: ResizeHandle, deltaX: number, deltaY: number) {
  if (selection.collection === 'spawn') {
    return authoring;
  }

  const next = cloneAuthoring(authoring);
  const target = next[selection.collection][selection.index] as Record<string, unknown>;

  const canGrowRight = handle === 'east' || handle === 'south-east';
  const canGrowDown = handle === 'south' || handle === 'south-east';

  switch (selection.collection) {
    case 'groundSegments':
      if (canGrowRight) {
        target.endX = Math.max(Number(target.startX) + 1, Number(target.endX) + deltaX);
      }
      if (canGrowDown) {
        target.depth = Math.max(1, Number(target.depth) + deltaY);
      }
      break;
    case 'platforms':
      if (canGrowRight) {
        target.width = Math.max(1, Number(target.width) + deltaX);
      }
      if (canGrowDown) {
        target.thickness = Math.max(1, Number(target.thickness ?? 1) + deltaY);
      }
      break;
    case 'solidRects':
      if (canGrowRight) {
        target.width = Math.max(1, Number(target.width) + deltaX);
      }
      if (canGrowDown) {
        target.height = Math.max(1, Number(target.height) + deltaY);
      }
      break;
    case 'stairs': {
      const nextSteps = Math.max(1, Number(target.steps) + (Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY));
      target.steps = nextSteps;
      break;
    }
    case 'pits':
      if (canGrowRight) {
        target.width = Math.max(1, Number(target.width) + deltaX);
      }
      if (canGrowDown) {
        const nextDepth = Math.max(1, Number(target.depth) + deltaY);
        target.depth = nextDepth;
        target.spikeRow = Number(target.topRow) + nextDepth;
      }
      break;
    case 'movingHazards':
      if (canGrowRight) {
        target.width = Math.max(24, Number(target.width) + deltaX * 16);
      }
      if (canGrowDown) {
        target.height = Math.max(24, Number(target.height) + deltaY * 16);
      }
      break;
    case 'upperSpikeStrips':
      if (canGrowRight) {
        target.width = Math.max(1, Number(target.width) + deltaX);
      }
      break;
    case 'launcherPlacements':
      if (canGrowRight) {
        target.attackCooldown = Math.max(0.25, Number(target.attackCooldown) + deltaX * 0.1);
      }
      if (canGrowDown) {
        target.life = Math.max(1, Number(target.life) + deltaY * 5);
      }
      break;
    case 'surfaceZones':
      if (canGrowRight) {
        target.width = Math.max(1, Number(target.width) + deltaX);
      }
      if (canGrowDown) {
        target.height = Math.max(1, Number(target.height) + deltaY);
      }
      break;
    case 'bearRiderPlacements':
      if (canGrowRight) {
        target.patrolTiles = Math.max(2, Number(target.patrolTiles) + deltaX);
      }
      if (canGrowDown) {
        target.life = Math.max(1, Number(target.life) + deltaY * 5);
      }
      break;
    case 'artPlacements':
      if (canGrowRight) {
        target.tileWidth = Math.max(1, Number(target.tileWidth) + deltaX);
      }
      if (canGrowDown) {
        target.tileHeight = Math.max(1, Number(target.tileHeight) + deltaY);
      }
      break;
  }

  return next;
}

function duplicateSelectedItem(authoring: LevelAuthoring, selection: Selection) {
  if (selection.collection === 'spawn') {
    return {
      next: authoring,
      selection,
    };
  }

  const next = cloneAuthoring(authoring);
  const duplicate = structuredClone(next[selection.collection][selection.index]) as Record<string, unknown>;

  switch (selection.collection) {
    case 'groundSegments':
      duplicate.startX = Number(duplicate.startX) + 2;
      duplicate.endX = Number(duplicate.endX) + 2;
      break;
    case 'platforms':
    case 'solidRects':
    case 'stairs':
      duplicate.x = Number(duplicate.x) + 2;
      break;
    case 'pits':
      duplicate.id = getUniqueId('pit', next.pits.map((entry) => entry.id));
      duplicate.startX = Number(duplicate.startX) + 2;
      break;
    case 'movingHazards':
      duplicate.id = getUniqueId('hazard', next.movingHazards.map((entry) => entry.id));
      duplicate.tileX = Number(duplicate.tileX) + 2;
      break;
    case 'upperSpikeStrips':
      duplicate.id = getUniqueId('spike_strip', next.upperSpikeStrips.map((entry) => entry.id));
      duplicate.startX = Number(duplicate.startX) + 2;
      break;
    case 'launcherPlacements':
      duplicate.id = getUniqueId('launcher', next.launcherPlacements.map((entry) => entry.id));
      duplicate.tileX = Number(duplicate.tileX) + 2;
      break;
    case 'surfaceZones':
      duplicate.id = getUniqueId('surface_zone', next.surfaceZones.map((entry) => entry.id));
      duplicate.x = Number(duplicate.x) + 2;
      break;
    case 'bearRiderPlacements':
      duplicate.id = getUniqueId('bear_rider', next.bearRiderPlacements.map((entry) => entry.id));
      duplicate.tileX = Number(duplicate.tileX) + 2;
      break;
    case 'artPlacements':
      duplicate.id = getUniqueId('art', next.artPlacements.map((entry) => entry.id));
      duplicate.tileX = Number(duplicate.tileX) + 2;
      duplicate.tileY = Number(duplicate.tileY) + 1;
      break;
  }

  next[selection.collection].push(duplicate as never);
  return {
    next,
    selection: { collection: selection.collection, index: next[selection.collection].length - 1 } as Selection,
  };
}

const EMPTY_LIBRARY: EditorLibraryResponse = {
  groups: [],
  prefabs: [],
  importedAssets: [],
  uploadedAssets: [],
};

const EMPTY_COMPOSER: ComposerState = {
  label: '',
  description: '',
  color: '#38bdf8',
  parts: [],
  anchor: null,
};

const EMPTY_CREATE_LEVEL: CreateLevelState = {
  label: '',
  width: 240,
  height: 24,
  copyFromLevelId: '1',
};

const EMPTY_UPLOAD: UploadState = {
  label: '',
  category: 'prop',
  file: null,
  status: '',
};

export default function LevelEditor() {
  const [status, setStatus] = useState<EditorStatusResponse | null>(null);
  const [levels, setLevels] = useState<EditorLevelSummary[]>([]);
  const [selectedLevelId, setSelectedLevelId] = useState('1');
  const [selectedLevelLabel, setSelectedLevelLabel] = useState('Level 1');
  const [sourcePath, setSourcePath] = useState('');
  const [authoring, setAuthoring] = useState<LevelAuthoring | null>(null);
  const [libraryPayload, setLibraryPayload] = useState<EditorLibraryResponse>(EMPTY_LIBRARY);
  const [paletteSelection, setPaletteSelection] = useState<PaletteSelection>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [selectionDraft, setSelectionDraft] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [resizeState, setResizeState] = useState<ResizeState | null>(null);
  const [savedSignature, setSavedSignature] = useState('');
  const [saveMeta, setSaveMeta] = useState<EditorSaveResponse | null>(null);
  const [composer, setComposer] = useState<ComposerState>(EMPTY_COMPOSER);
  const [composerMessage, setComposerMessage] = useState('');
  const [libraryQuery, setLibraryQuery] = useState('');
  const [createLevel, setCreateLevel] = useState<CreateLevelState>(EMPTY_CREATE_LEVEL);
  const [upload, setUpload] = useState<UploadState>(EMPTY_UPLOAD);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const dirty = useMemo(() => createSignature(authoring) !== savedSignature, [authoring, savedSignature]);
  const renderItems = useMemo(() => {
    if (!authoring) {
      return [];
    }

    return [...getRenderItems(authoring)].sort((left, right) => {
      if (left.zIndex !== right.zIndex) {
        return left.zIndex - right.zIndex;
      }

      if (left.kind !== right.kind) {
        return left.kind === 'art' ? -1 : 1;
      }

      return left.key.localeCompare(right.key);
    });
  }, [authoring]);
  const selectedArtPlacement = useMemo(() => {
    if (!authoring || !selection || selection.collection !== 'artPlacements') {
      return null;
    }

    return getSelectedValue(authoring, selection) as LevelAuthoring['artPlacements'][number];
  }, [authoring, selection]);
  const quickFields = useMemo(() => getQuickFieldSpecs(selection), [selection]);
  const selectedRenderItem = useMemo(() => {
    if (!selection) {
      return null;
    }

    return renderItems.find((item) => isSelectionEqual(item.selection, selection)) ?? null;
  }, [renderItems, selection]);
  const selectedLevelSummary = useMemo(() =>
    levels.find((level) => level.id === selectedLevelId) ?? null,
  [levels, selectedLevelId]);
  const query = libraryQuery.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!query) {
      return libraryPayload.groups;
    }

    return libraryPayload.groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          `${item.label} ${item.description} ${group.label}`.toLowerCase().includes(query)),
      }))
      .filter((group) => group.items.length > 0);
  }, [libraryPayload.groups, query]);
  const filteredPrefabs = useMemo(() => {
    if (!query) {
      return libraryPayload.prefabs;
    }

    return libraryPayload.prefabs.filter((prefab) =>
      `${prefab.label} ${prefab.description}`.toLowerCase().includes(query));
  }, [libraryPayload.prefabs, query]);
  const filteredImportedAssets = useMemo(() => {
    if (!query) {
      return libraryPayload.importedAssets;
    }

    return libraryPayload.importedAssets.filter((pack) =>
      `${pack.label} ${pack.dimension} ${pack.license} ${pack.notes.join(' ')}`.toLowerCase().includes(query));
  }, [libraryPayload.importedAssets, query]);
  const filteredUploadedAssets = useMemo(() => {
    if (!query) {
      return libraryPayload.uploadedAssets;
    }

    return libraryPayload.uploadedAssets.filter((asset) =>
      `${asset.label} ${asset.category} ${asset.fileName}`.toLowerCase().includes(query));
  }, [libraryPayload.uploadedAssets, query]);

  const fetchEditor = async (input: RequestInfo | URL, init?: RequestInit) => {
    const authHeaders = await getBackendAuthorizedHeaders();
    const headers = new Headers(init?.headers);
    for (const [key, value] of Object.entries(authHeaders)) {
      headers.set(key, value);
    }

    return fetch(input, {
      ...init,
      headers,
    });
  };

  const hydrateLevel = (levelResponse: EditorLevelResponse, nextLevels: EditorLevelSummary[], nextStatus: EditorStatusResponse) => {
    setLevels(nextLevels);
    setSelectedLevelId(levelResponse.levelId);
    setSelectedLevelLabel(levelResponse.levelLabel);
    setSourcePath(levelResponse.sourcePath ?? nextStatus.sourcePath ?? '');
    setAuthoring(levelResponse.levelAuthoring);
    setSavedSignature(createSignature(levelResponse.levelAuthoring));
    setSelection(null);
    setPaletteSelection(null);
    setSaveMeta(null);
    setSaveState('idle');
    setMessage('');
    setComposerMessage('');
    setCreateLevel((current) => ({ ...current, copyFromLevelId: levelResponse.levelId }));
  };

  const loadEditorData = async (preferredLevelId?: string) => {
    const statusResponse = await fetchEditor('/api/editor/status').then((response) => response.json() as Promise<EditorStatusResponse>);
    setStatus(statusResponse);

    if (!statusResponse.allowed) {
      return;
    }

    const [libraryResponse, levelsResponse] = await Promise.all([
      fetchEditor('/api/editor/library').then((response) => response.ok
        ? response.json() as Promise<EditorLibraryResponse>
        : Promise.resolve(EMPTY_LIBRARY)),
      fetchEditor('/api/editor/levels').then((response) => response.json() as Promise<EditorLevelsResponse>),
    ]);

    const availableLevels = levelsResponse.levels;
    const targetLevelId = preferredLevelId
      ?? (availableLevels.some((level) => level.id === selectedLevelId)
        ? selectedLevelId
        : availableLevels[0]?.id ?? '1');

    const levelResponse = await fetchEditor(`/api/editor/levels/${targetLevelId}`).then((response) => {
      if (!response.ok) {
        throw new Error('Unable to load the selected level.');
      }
      return response.json() as Promise<EditorLevelResponse>;
    });

    setLibraryPayload(libraryResponse);
    hydrateLevel(levelResponse, availableLevels, statusResponse);
  };

  useEffect(() => {
    void loadEditorData().catch((error) => {
      setSaveState('error');
      setMessage(error instanceof Error ? error.message : 'Unable to load editor.');
    });
  }, []);

  useEffect(() => {
    if (!authoring || !selection) {
      setSelectionDraft('');
      return;
    }

    const value = getSelectedValue(authoring, selection);
    setSelectionDraft(JSON.stringify(value, null, 2));
  }, [authoring, selection]);

  useEffect(() => {
    if (!dirty) {
      return;
    }

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveLevel();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  useEffect(() => {
    if (!dragState || !canvasRef.current) {
      return;
    }

    const onPointerMove = (event: PointerEvent) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }

      const tileX = Math.floor((event.clientX - rect.left) / TILE_VIEW_SIZE);
      const tileY = Math.floor((event.clientY - rect.top) / TILE_VIEW_SIZE);
      const deltaX = tileX - dragState.startTileX;
      const deltaY = tileY - dragState.startTileY;
      setAuthoring(updateSelectionPosition(dragState.baseAuthoring, dragState.selection, deltaX, deltaY));
      setSaveState('idle');
    };

    const onPointerUp = () => {
      setDragState(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [dragState]);

  useEffect(() => {
    if (!resizeState || !canvasRef.current) {
      return;
    }

    const onPointerMove = (event: PointerEvent) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }

      const tileX = Math.floor((event.clientX - rect.left) / TILE_VIEW_SIZE);
      const tileY = Math.floor((event.clientY - rect.top) / TILE_VIEW_SIZE);
      const deltaX = tileX - resizeState.startTileX;
      const deltaY = tileY - resizeState.startTileY;
      setAuthoring(resizeSelection(resizeState.baseAuthoring, resizeState.selection, resizeState.handle, deltaX, deltaY));
      setSaveState('idle');
      setMessage('');
    };

    const onPointerUp = () => {
      setResizeState(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [resizeState]);

  const saveLevel = async () => {
    if (!authoring) {
      return false;
    }

    setSaveState('saving');
    setMessage('');

    const response = await fetchEditor(`/api/editor/levels/${selectedLevelId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ levelAuthoring: authoring }),
    });
    const payload = await response.json();

    if (!response.ok) {
      setSaveState('error');
      setMessage(payload.message || 'Unable to save level.');
      return false;
    }

    const saveResponse = payload as EditorSaveResponse;
    setAuthoring(saveResponse.levelAuthoring);
    setSavedSignature(createSignature(saveResponse.levelAuthoring));
    setSaveMeta(saveResponse);
    setSaveState(saveResponse.verified ? 'saved' : 'error');
    setSelectedLevelLabel(saveResponse.levelLabel);
    setSourcePath(saveResponse.sourcePath);
    setLevels((current) => current.map((level) =>
      level.id === saveResponse.levelId
        ? {
            ...level,
            label: saveResponse.levelLabel,
            sourcePath: saveResponse.sourcePath,
            width: saveResponse.levelAuthoring.width,
            height: saveResponse.levelAuthoring.height,
            updatedAt: saveResponse.savedAt,
          }
        : level));
    setMessage(saveResponse.verified
      ? `Verified save at ${new Date(saveResponse.savedAt).toLocaleTimeString()}`
      : 'Save completed but verification failed.');
    return saveResponse.verified;
  };

  const reloadLevel = async () => {
    if (dirty && !window.confirm('Reload and discard unsaved local changes?')) {
      return;
    }

    const response = await fetchEditor(`/api/editor/levels/${selectedLevelId}`);
    if (!response.ok) {
      setSaveState('error');
      setMessage('Unable to reload level authoring.');
      return;
    }

    const payload = await response.json() as EditorLevelResponse;
    setAuthoring(payload.levelAuthoring);
    setSavedSignature(createSignature(payload.levelAuthoring));
    setSelectedLevelLabel(payload.levelLabel);
    setSourcePath(payload.sourcePath ?? sourcePath);
    setSaveState('idle');
    setSaveMeta(null);
    setMessage('');
    setSelection(null);
  };

  const refreshLibrary = async () => {
    const response = await fetchEditor('/api/editor/library');
    if (!response.ok) {
      setComposerMessage('Unable to refresh prefab library.');
      return;
    }

    setLibraryPayload(await response.json() as EditorLibraryResponse);
  };

  const loadSpecificLevel = async (levelId: string) => {
    if (levelId === selectedLevelId) {
      return;
    }

    if (dirty && !window.confirm('Open another level and discard unsaved local changes?')) {
      return;
    }

    try {
      await loadEditorData(levelId);
    } catch (error) {
      setSaveState('error');
      setMessage(error instanceof Error ? error.message : 'Unable to switch levels.');
    }
  };

  const createNewLevel = async () => {
    if (!createLevel.label.trim()) {
      setSaveState('error');
      setMessage('Give the new level a name first.');
      return;
    }

    try {
      const response = await fetchEditor('/api/editor/levels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: createLevel.label,
          width: createLevel.width,
          height: createLevel.height,
          copyFromLevelId: createLevel.copyFromLevelId || undefined,
        }),
      });
      const payload = await response.json() as { level?: EditorLevelSummary; message?: string };
      if (!response.ok || !payload.level) {
        throw new Error(payload.message || 'Unable to create the new level.');
      }

      setCreateLevel({ ...EMPTY_CREATE_LEVEL, copyFromLevelId: payload.level.id });
      await loadEditorData(payload.level.id);
      setSaveState('saved');
      setMessage(`Created ${payload.level.label}.`);
    } catch (error) {
      setSaveState('error');
      setMessage(error instanceof Error ? error.message : 'Unable to create the new level.');
    }
  };

  const uploadEditorAsset = async () => {
    if (!upload.label.trim() || !upload.file) {
      setUpload((current) => ({ ...current, status: 'Choose a PNG and give it a label first.' }));
      return;
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Unable to read that PNG.'));
      reader.readAsDataURL(upload.file as Blob);
    });

    const response = await fetchEditor('/api/editor/assets/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: upload.label,
        category: upload.category,
        fileName: upload.file.name,
        dataUrl,
      }),
    });
    const payload = await response.json() as { asset?: EditorUploadedAsset; library?: EditorLibraryResponse; message?: string };
    if (!response.ok || !payload.asset || !payload.library) {
      setUpload((current) => ({ ...current, status: payload.message || 'Unable to upload that editor PNG.' }));
      return;
    }

    setLibraryPayload(payload.library);
    setUpload({ ...EMPTY_UPLOAD, status: `Uploaded ${payload.asset.label}.` });
  };

  const applySelectedJson = () => {
    if (!authoring || !selection) {
      return;
    }

    try {
      const parsed = JSON.parse(selectionDraft) as unknown;
      setAuthoring(updateSelectedValue(authoring, selection, parsed));
      setSaveState('idle');
      setMessage('');
    } catch (error) {
      setSaveState('error');
      setMessage(error instanceof Error ? error.message : 'Invalid JSON.');
    }
  };

  const playtestLevel = async () => {
    const saved = await saveLevel();
    if (saved) {
      const response = await fetchEditor('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'single', levelId: selectedLevelId, editorPlaytest: true }),
      });
      if (!response.ok) {
        setSaveState('error');
        setMessage('Saved, but unable to create the playtest session.');
        return;
      }

      const payload = await response.json() as { roomCode: string };
      window.location.href = `/?autojoin=${encodeURIComponent(payload.roomCode)}`;
    }
  };

  const nudgeSelection = (deltaX: number, deltaY: number) => {
    if (!authoring || !selection) {
      return;
    }

    setAuthoring(updateSelectionPosition(authoring, selection, deltaX, deltaY));
    setSaveState('idle');
    setMessage('');
  };

  const duplicateSelection = () => {
    if (!authoring || !selection || selection.collection === 'spawn') {
      return;
    }

    const result = duplicateSelectedItem(authoring, selection);
    setAuthoring(result.next);
    setSelection(result.selection);
    setSaveState('idle');
    setMessage('');
  };

  const placeItem = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !authoring || !paletteSelection || event.target !== event.currentTarget) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const tileX = clampTileX(Math.floor((event.clientX - rect.left) / TILE_VIEW_SIZE), authoring);
    const tileY = clampTileY(Math.floor((event.clientY - rect.top) / TILE_VIEW_SIZE), authoring);

    if (paletteSelection.kind === 'tool') {
      const result = createItemFromTool(paletteSelection.item, tileX, tileY, authoring);
      setAuthoring(result.next);
      setSelection(result.selection);
    } else if (paletteSelection.kind === 'prefab') {
      setAuthoring(applyPrefabToAuthoring(authoring, paletteSelection.prefab, tileX, tileY));
      setSelection(null);
    } else {
      const result = createArtPlacementFromAsset(paletteSelection.asset, tileX, tileY, authoring);
      setAuthoring(result.next);
      setSelection(result.selection);
    }

    setSaveState('idle');
    setMessage('');
  };

  const startDragging = (event: ReactPointerEvent<HTMLDivElement>, item: RenderItem) => {
    if (event.button !== 0 || !authoring || !canvasRef.current) {
      return;
    }

    event.stopPropagation();
    const rect = canvasRef.current.getBoundingClientRect();
    setSelection(item.selection);
    setDragState({
      selection: item.selection,
      startTileX: Math.floor((event.clientX - rect.left) / TILE_VIEW_SIZE),
      startTileY: Math.floor((event.clientY - rect.top) / TILE_VIEW_SIZE),
      baseAuthoring: cloneAuthoring(authoring),
    });
  };

  const startResizing = (event: ReactPointerEvent<HTMLButtonElement>, item: RenderItem, handle: ResizeHandle) => {
    if (!authoring || !canvasRef.current || item.selection.collection === 'spawn') {
      return;
    }

    event.stopPropagation();
    event.preventDefault();
    const rect = canvasRef.current.getBoundingClientRect();
    setSelection(item.selection);
    setResizeState({
      selection: item.selection,
      handle,
      startTileX: Math.floor((event.clientX - rect.left) / TILE_VIEW_SIZE),
      startTileY: Math.floor((event.clientY - rect.top) / TILE_VIEW_SIZE),
      baseAuthoring: cloneAuthoring(authoring),
    });
  };

  const addSelectionToComposer = () => {
    if (!authoring || !selection || selection.collection === 'spawn' || selection.collection === 'artPlacements') {
      setComposerMessage(selection?.collection === 'artPlacements'
        ? 'Art placements stay outside stamps. Use gameplay objects for composite stamps.'
        : 'Select a gameplay object, then add it to the stamp.');
      return;
    }

    const anchor = composer.anchor ?? getSelectionAnchor(authoring, selection);
    if (!anchor) {
      setComposerMessage('Unable to calculate a stamp anchor for that item.');
      return;
    }

    const part = createPrefabPartFromSelection(authoring, selection, anchor);
    if (!part) {
      setComposerMessage('That selection cannot be added to a composite stamp.');
      return;
    }

    setComposer((current) => ({
      ...current,
      label: current.label || `${getSelectionLabel(selection)} stamp`,
      anchor: current.anchor ?? anchor,
      parts: [...current.parts, part],
    }));
    setComposerMessage(`${getSelectionLabel(selection)} added to stamp.`);
  };

  const saveComposer = async () => {
    if (!composer.label.trim()) {
      setComposerMessage('Give the stamp a name first.');
      return;
    }

    if (composer.parts.length === 0) {
      setComposerMessage('Add at least one level object to the stamp.');
      return;
    }

    const response = await fetchEditor('/api/editor/prefabs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prefab: {
          label: composer.label,
          description: composer.description,
          color: composer.color,
          parts: composer.parts,
        },
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      setComposerMessage(payload.message || 'Unable to save stamp.');
      return;
    }

    setComposer(EMPTY_COMPOSER);
    setComposerMessage(`Saved stamp: ${payload.prefab.label}`);
    setLibraryPayload(payload.library as EditorLibraryResponse);
  };

  const renderQuickField = (field: QuickFieldSpec) => {
    if (!authoring || !selection) {
      return null;
    }

    const currentValue = (getSelectedValue(authoring, selection) as Record<string, unknown> | null)?.[field.key];

    if (field.type === 'boolean') {
      return (
        <label key={field.key} className="rounded-[16px] border border-white/10 bg-[#020913] px-3 py-3">
          <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">{field.label}</div>
          <div className="mt-3">
            <input
              type="checkbox"
              checked={Boolean(currentValue)}
              onChange={(event) => {
                setAuthoring(updateSelectedField(authoring, selection, field.key, event.target.checked));
                setSaveState('idle');
                setMessage('');
              }}
            />
          </div>
        </label>
      );
    }

    if (field.type === 'select') {
      return (
        <label key={field.key} className="rounded-[16px] border border-white/10 bg-[#020913] px-3 py-3">
          <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">{field.label}</div>
          <select
            value={String(currentValue ?? '')}
            onChange={(event) => {
              setAuthoring(updateSelectedField(authoring, selection, field.key, event.target.value));
              setSaveState('idle');
              setMessage('');
            }}
            className="mt-2 w-full rounded-[12px] border border-white/10 bg-black/30 px-3 py-2 text-sm font-semibold text-white outline-none"
          >
            {(field.options ?? []).map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      );
    }

    if (field.type === 'text') {
      return (
        <label key={field.key} className="rounded-[16px] border border-white/10 bg-[#020913] px-3 py-3">
          <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">{field.label}</div>
          <input
            type="text"
            value={String(currentValue ?? '')}
            onChange={(event) => {
              setAuthoring(updateSelectedField(authoring, selection, field.key, event.target.value));
              setSaveState('idle');
              setMessage('');
            }}
            className="mt-2 w-full rounded-[12px] border border-white/10 bg-black/30 px-3 py-2 text-sm font-semibold text-white outline-none"
          />
        </label>
      );
    }

    return (
      <label key={field.key} className="rounded-[16px] border border-white/10 bg-[#020913] px-3 py-3">
        <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">{field.label}</div>
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={Number(currentValue ?? 0)}
          onChange={(event) => {
            setAuthoring(updateSelectedField(authoring, selection, field.key, Number(event.target.value)));
            setSaveState('idle');
            setMessage('');
          }}
          className="mt-2 w-full rounded-[12px] border border-white/10 bg-black/30 px-3 py-2 text-sm font-semibold text-white outline-none"
        />
      </label>
    );
  };

  const copyUploadedAssetUrl = async (asset: EditorUploadedAsset) => {
    const nextValue = `${window.location.origin}${asset.urlPath}`;
    await navigator.clipboard.writeText(nextValue);
    setUpload((current) => ({ ...current, status: `Copied ${asset.label} URL.` }));
  };

  if (!status) {
    return <div className="flex min-h-screen items-center justify-center bg-[#03060a] text-white">Loading editor...</div>;
  }

  if (!status.allowed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#03060a] px-6 text-white">
        <div className="max-w-xl rounded-[30px] border border-red-300/20 bg-red-500/10 px-8 py-7 text-center">
          <div className="text-[11px] font-black uppercase tracking-[0.36em] text-red-100/70">Editor Locked</div>
          <div className="mt-3 text-3xl font-black uppercase tracking-[0.18em] text-white">Admin Only</div>
          <p className="mt-4 text-sm font-medium leading-7 text-white/65">
            {status.message || 'This private level editor only responds for administrator accounts.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top,_rgba(37,99,235,0.18),_transparent_42%),linear-gradient(180deg,_#030712_0%,_#07111d_54%,_#03060a_100%)] text-white">
      <div className="mx-auto flex min-h-screen max-w-[1880px] flex-col px-4 py-4 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[28px] border border-white/10 bg-black/20 px-5 py-4">
          <div className="mr-auto">
            <div className="text-[11px] font-black uppercase tracking-[0.34em] text-sky-100/70">IranRunner Private Editor</div>
            <div className="mt-1 text-xl font-black uppercase tracking-[0.16em] text-white">{selectedLevelLabel} Authoring Console</div>
            <div className="mt-1 text-xs font-semibold text-white/55">{sourcePath || status.sourcePath}</div>
          </div>
          <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-[11px] font-black uppercase tracking-[0.22em] text-white/65">
            {levels.length} level{levels.length === 1 ? '' : 's'} registered
          </div>
          <button onClick={() => { window.location.href = '/'; }} className="rounded-full border border-white/15 bg-white/10 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-white">Back To Menu</button>
          <button onClick={() => void reloadLevel()} className="rounded-full border border-white/15 bg-white/10 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-white">Reload</button>
          <button onClick={() => void saveLevel()} className="rounded-full border border-sky-300/25 bg-sky-400/15 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-sky-50">Save</button>
          <button onClick={() => void playtestLevel()} className="rounded-full bg-[linear-gradient(90deg,_#dc2626_0%,_#f8fafc_50%,_#2563eb_100%)] px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-black">Save + Playtest</button>
        </div>

        <div className="mb-4 flex flex-wrap gap-3 text-sm">
          <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2 font-semibold text-white/70">
            {saveState === 'saving'
              ? 'Saving...'
              : saveState === 'error'
                ? 'Save failed'
                : dirty
                  ? 'Unsaved local changes'
                  : saveMeta?.verified
                    ? 'Verified on disk'
                    : 'Ready'}
          </div>
          {message && <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2 font-semibold text-white/70">{message}</div>}
          {saveMeta?.backupPath && (
            <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2 font-semibold text-white/60">
              Backup {saveMeta.backupPath}
            </div>
          )}
          {saveMeta?.checksum && (
            <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2 font-mono text-xs text-white/55">
              {saveMeta.checksum.slice(0, 12)}
            </div>
          )}
          {selectedLevelSummary && (
            <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs font-semibold text-white/60">
              {selectedLevelSummary.width} x {selectedLevelSummary.height}
            </div>
          )}
        </div>

        <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)_380px]">
          <aside className="overflow-auto rounded-[28px] border border-white/10 bg-black/20 p-4">
            <div className="rounded-[24px] border border-white/10 bg-white/5 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[11px] font-black uppercase tracking-[0.34em] text-white/55">Level Registry</div>
                <div className="rounded-full border border-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Future-ready</div>
              </div>
              <div className="mt-4 grid gap-3">
                {levels.map((level) => {
                  const active = level.id === selectedLevelId;
                  return (
                    <button
                      key={level.id}
                      onClick={() => void loadSpecificLevel(level.id)}
                      className={`rounded-[18px] border px-4 py-3 text-left transition ${active ? 'border-sky-200/45 bg-sky-400/12' : 'border-white/10 bg-[#020913] hover:border-white/20 hover:bg-white/8'}`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="text-sm font-black uppercase tracking-[0.16em] text-white">{level.label}</div>
                        {level.isPrimary && (
                          <div className="rounded-full border border-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Primary</div>
                        )}
                      </div>
                      <div className="mt-2 text-[11px] font-semibold leading-5 text-white/45">
                        {level.width} x {level.height} - Updated {new Date(level.updatedAt).toLocaleString()}
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="mt-5 border-t border-white/10 pt-4">
                <div className="text-[10px] font-black uppercase tracking-[0.22em] text-white/45">Create Another Level</div>
                <div className="mt-3 grid gap-3">
                  <input
                    value={createLevel.label}
                    onChange={(event) => setCreateLevel((current) => ({ ...current, label: event.target.value }))}
                    placeholder="Level 2 Siege Yard"
                    className="w-full rounded-[16px] border border-white/10 bg-[#020913] px-4 py-3 text-sm font-semibold text-white outline-none"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <label className="rounded-[16px] border border-white/10 bg-[#020913] px-3 py-3">
                      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Width</div>
                      <input
                        type="number"
                        min={48}
                        step={1}
                        value={createLevel.width}
                        onChange={(event) => setCreateLevel((current) => ({ ...current, width: Number(event.target.value) }))}
                        className="mt-2 w-full bg-transparent text-sm font-semibold text-white outline-none"
                      />
                    </label>
                    <label className="rounded-[16px] border border-white/10 bg-[#020913] px-3 py-3">
                      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Height</div>
                      <input
                        type="number"
                        min={12}
                        step={1}
                        value={createLevel.height}
                        onChange={(event) => setCreateLevel((current) => ({ ...current, height: Number(event.target.value) }))}
                        className="mt-2 w-full bg-transparent text-sm font-semibold text-white outline-none"
                      />
                    </label>
                  </div>
                  <label className="rounded-[16px] border border-white/10 bg-[#020913] px-3 py-3">
                    <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Start From</div>
                    <select
                      value={createLevel.copyFromLevelId}
                      onChange={(event) => setCreateLevel((current) => ({ ...current, copyFromLevelId: event.target.value }))}
                      className="mt-2 w-full bg-transparent text-sm font-semibold text-white outline-none"
                    >
                      <option value="">Blank Starter</option>
                      {levels.map((level) => (
                        <option key={level.id} value={level.id}>{level.label}</option>
                      ))}
                    </select>
                  </label>
                  <button onClick={() => void createNewLevel()} className="rounded-full border border-sky-300/25 bg-sky-400/15 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-sky-50">
                    Create Level
                  </button>
                </div>
              </div>
            </div>

            <div className="text-[11px] font-black uppercase tracking-[0.34em] text-white/55">Media Library</div>
            <div className="mt-3 rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3">
              <input
                value={libraryQuery}
                onChange={(event) => setLibraryQuery(event.target.value)}
                placeholder="Search tools, stamps, or packs"
                className="w-full bg-transparent text-sm font-semibold text-white outline-none placeholder:text-white/28"
              />
            </div>
            <div className="mt-4 space-y-5">
              {filteredGroups.map((group: EditorLibraryGroup) => (
                <section key={group.id}>
                  <div className="text-[10px] font-black uppercase tracking-[0.28em] text-white/40">{group.label}</div>
                  <div className="mt-3 grid gap-3">
                    {group.items.map((item) => {
                      const entry: PaletteSelection = { kind: 'tool', item };
                      const active = isPaletteSelectionActive(entry, paletteSelection);
                      return (
                        <button
                          key={item.id}
                          onClick={() => setPaletteSelection(active ? null : entry)}
                          className={`rounded-[22px] border px-4 py-3 text-left transition ${active ? 'border-sky-200/45 bg-sky-400/12' : 'border-white/10 bg-white/5 hover:border-white/20 hover:bg-white/8'}`}
                        >
                          <div className="flex items-center gap-3">
                            <span className="h-4 w-4 rounded-full" style={{ backgroundColor: item.color }} />
                            <div className="text-sm font-black uppercase tracking-[0.18em] text-white">{item.label}</div>
                          </div>
                          <p className="mt-2 text-xs font-medium leading-6 text-white/55">{item.description}</p>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}

              <section>
                <div className="flex items-center justify-between gap-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.28em] text-white/40">Composite Stamps</div>
                  <button onClick={() => void refreshLibrary()} className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] font-black uppercase tracking-[0.22em] text-white/60">Refresh</button>
                </div>
                <div className="mt-3 grid gap-3">
                  {filteredPrefabs.map((prefab) => {
                    const entry: PaletteSelection = { kind: 'prefab', prefab };
                    const active = isPaletteSelectionActive(entry, paletteSelection);
                    return (
                      <button
                        key={prefab.id}
                        onClick={() => setPaletteSelection(active ? null : entry)}
                        className={`rounded-[22px] border px-4 py-3 text-left transition ${active ? 'border-sky-200/45 bg-sky-400/12' : 'border-white/10 bg-white/5 hover:border-white/20 hover:bg-white/8'}`}
                      >
                        <div className="flex items-center gap-3">
                          <span className="h-4 w-4 rounded-full" style={{ backgroundColor: prefab.color }} />
                          <div className="text-sm font-black uppercase tracking-[0.18em] text-white">{prefab.label}</div>
                        </div>
                        <p className="mt-2 text-xs font-medium leading-6 text-white/55">{prefab.description}</p>
                        <div className="mt-2 text-[10px] font-black uppercase tracking-[0.18em] text-white/35">{prefab.parts.length} parts</div>
                      </button>
                    );
                  })}
                  {filteredPrefabs.length === 0 && (
                    <div className="rounded-[18px] border border-white/10 bg-white/5 px-4 py-3 text-xs font-medium leading-6 text-white/50">
                      No custom stamps yet. Use the composer on the right to combine multiple placed objects into one reusable stamp.
                    </div>
                  )}
                </div>
              </section>

              <section>
                <div className="text-[10px] font-black uppercase tracking-[0.28em] text-white/40">Downloaded Asset Packs</div>
                <div className="mt-3 grid gap-3">
                  {filteredImportedAssets.map((pack: ImportedAssetPack) => (
                    <div key={pack.id} className="rounded-[22px] border border-white/10 bg-white/5 px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="text-sm font-black uppercase tracking-[0.18em] text-white">{pack.label}</div>
                        <div className="rounded-full border border-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-white/55">{pack.dimension}</div>
                      </div>
                      <div className="mt-2 text-xs font-medium text-white/50">{pack.license}</div>
                      <div className="mt-2 space-y-1">
                        {pack.notes.map((note) => (
                          <div key={note} className="text-[11px] font-medium leading-5 text-white/55">{note}</div>
                        ))}
                      </div>
                      <div className="mt-2 text-[11px] font-semibold leading-5 text-white/40">Archive: {pack.downloadedArchive}</div>
                      <div className="mt-1 text-[11px] font-semibold leading-5 text-white/40">Extracted: {pack.extractedPath}</div>
                      <a href={pack.sourcePage} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-[11px] font-black uppercase tracking-[0.18em] text-sky-200">
                        Open Source Page
                      </a>
                    </div>
                  ))}
                  {filteredImportedAssets.length === 0 && (
                    <div className="rounded-[18px] border border-white/10 bg-white/5 px-4 py-3 text-xs font-medium leading-6 text-white/50">
                      No imported asset packs registered yet.
                    </div>
                  )}
                </div>
              </section>

              <section>
                <div className="flex items-center justify-between gap-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.28em] text-white/40">Private Uploaded Visuals</div>
                  <div className="rounded-full border border-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Admin only</div>
                </div>
                <div className="mt-3 grid gap-3">
                  {filteredUploadedAssets.map((asset) => {
                    const entry: PaletteSelection = { kind: 'art', asset };
                    const active = isPaletteSelectionActive(entry, paletteSelection);
                    return (
                    <div key={asset.id} className={`rounded-[22px] border px-4 py-3 ${active ? 'border-sky-200/45 bg-sky-400/12' : 'border-white/10 bg-white/5'}`}>
                      <img src={asset.urlPath} alt={asset.label} className="h-28 w-full rounded-[14px] border border-white/10 bg-[#020913] object-contain" />
                      <div className="mt-3 flex items-center justify-between gap-3">
                        <div className="text-sm font-black uppercase tracking-[0.16em] text-white">{asset.label}</div>
                        <div className="rounded-full border border-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-white/45">{asset.category}</div>
                      </div>
                      <div className="mt-2 text-[11px] font-semibold leading-5 text-white/45">
                        {asset.fileName} - {new Date(asset.uploadedAt).toLocaleString()}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          onClick={() => setPaletteSelection(active ? null : entry)}
                          className="rounded-full border border-emerald-300/25 bg-emerald-400/15 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-emerald-50"
                        >
                          {active ? 'Art Selected' : 'Place As Art'}
                        </button>
                        <a href={asset.urlPath} target="_blank" rel="noreferrer" className="rounded-full border border-white/10 bg-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-white">
                          Open
                        </a>
                        <button onClick={() => void copyUploadedAssetUrl(asset)} className="rounded-full border border-sky-300/25 bg-sky-400/15 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-sky-50">
                          Copy URL
                        </button>
                      </div>
                    </div>
                    );
                  })}
                  {filteredUploadedAssets.length === 0 && (
                    <div className="rounded-[18px] border border-white/10 bg-white/5 px-4 py-3 text-xs font-medium leading-6 text-white/50">
                      No private uploaded visuals yet. Use the admin upload panel on the right to add PNG props, decals, or references.
                    </div>
                  )}
                </div>
              </section>
            </div>
          </aside>

          <section className="rounded-[28px] border border-white/10 bg-black/20 p-4">
            <div className="mb-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-[11px] font-black uppercase tracking-[0.34em] text-white/55">Layout Canvas</div>
                <div className="mt-1 text-sm font-semibold text-white/60">
                  {paletteSelection
                    ? paletteSelection.kind === 'tool'
                      ? `Click empty grid space to place ${paletteSelection.item.label.toLowerCase()}, then drag it around.`
                      : paletteSelection.kind === 'prefab'
                        ? `Click the grid to stamp ${paletteSelection.prefab.label.toLowerCase()}.`
                        : `Click the grid to place ${paletteSelection.asset.label.toLowerCase()} as decorative art, then drag or resize it.`
                    : 'Select a library item or composite stamp, then click the grid to place it. Drag objects to move them, or use the white resize handles on the selected object.'}
                </div>
              </div>
              {selection && authoring && (
                <button onClick={() => { setAuthoring(deleteSelection(authoring, selection)); setSelection(null); setSaveState('idle'); }} className="rounded-full border border-red-300/20 bg-red-500/10 px-4 py-2 text-xs font-black uppercase tracking-[0.24em] text-red-100">
                  Delete Selected
                </button>
              )}
            </div>

            {authoring && (
              <>
                <div className="overflow-auto rounded-[24px] border border-white/10 bg-[#020913] p-3">
                <div
                  ref={canvasRef}
                  onPointerDown={placeItem}
                  onContextMenu={(event) => event.preventDefault()}
                  className="relative cursor-crosshair rounded-[18px]"
                    style={{
                      width: authoring.width * TILE_VIEW_SIZE,
                      height: authoring.height * TILE_VIEW_SIZE,
                      backgroundImage: 'linear-gradient(rgba(148,163,184,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.08) 1px, transparent 1px)',
                      backgroundSize: `${TILE_VIEW_SIZE}px ${TILE_VIEW_SIZE}px`,
                      backgroundColor: '#06101b',
                    }}
                  >
                    {renderItems.map((item) => (
                      <div
                        key={item.key}
                        onPointerDown={(event) => startDragging(event, item)}
                        className={`absolute rounded-[10px] border text-[10px] font-black uppercase tracking-[0.18em] ${item.kind === 'art' ? 'overflow-hidden text-white/90' : 'text-white/85'} ${isSelectionEqual(selection, item.selection) ? 'border-white bg-white/22' : 'border-white/20'}`}
                        style={{
                          left: item.x * TILE_VIEW_SIZE,
                          top: item.y * TILE_VIEW_SIZE,
                          width: Math.max(1, item.width * TILE_VIEW_SIZE),
                          height: Math.max(1, item.height * TILE_VIEW_SIZE),
                          backgroundColor: item.kind === 'art' ? 'rgba(8,15,28,0.32)' : item.color,
                          opacity: isSelectionEqual(selection, item.selection) ? 0.9 : 0.72,
                          zIndex: item.zIndex + (isSelectionEqual(selection, item.selection) ? 2000 : 0),
                        }}
                        title={item.label}
                      >
                        {item.kind === 'art' ? (
                          <>
                            {item.imageUrl ? (
                              <img
                                src={item.imageUrl}
                                alt={item.assetLabel || item.label}
                                className="absolute inset-0 h-full w-full object-contain pointer-events-none"
                                draggable={false}
                              />
                            ) : (
                              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/35 px-2 text-center text-[9px] font-black uppercase tracking-[0.16em] text-white/75">
                                <div>{item.label}</div>
                                {item.assetUrl && <div className="line-clamp-1 text-[8px] font-semibold tracking-[0.12em] text-white/45">{item.assetUrl}</div>}
                              </div>
                            )}
                            <div className="pointer-events-none absolute left-2 bottom-2 rounded-full border border-white/10 bg-black/50 px-2 py-1 text-[9px] font-black uppercase tracking-[0.16em] text-white/90">
                              {item.assetLabel || item.label}
                            </div>
                          </>
                        ) : (
                          <div className="pointer-events-none line-clamp-1 px-2 py-1">{item.label}</div>
                        )}
                        {isSelectionEqual(selection, item.selection) && item.selection.collection !== 'spawn' && (
                          <>
                            <button
                              onPointerDown={(event) => startResizing(event, item, 'east')}
                              className="absolute h-3 w-3 rounded-full border border-white bg-sky-300"
                              style={{ right: -6, top: '50%', transform: 'translateY(-50%)', cursor: 'ew-resize' }}
                              aria-label="Resize width"
                            />
                            <button
                              onPointerDown={(event) => startResizing(event, item, 'south')}
                              className="absolute h-3 w-3 rounded-full border border-white bg-sky-300"
                              style={{ bottom: -6, left: '50%', transform: 'translateX(-50%)', cursor: 'ns-resize' }}
                              aria-label="Resize height"
                            />
                            <button
                              onPointerDown={(event) => startResizing(event, item, 'south-east')}
                              className="absolute h-3 w-3 rounded-full border border-white bg-white"
                              style={{ right: -6, bottom: -6, cursor: 'nwse-resize' }}
                              aria-label="Resize both"
                            />
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                {selectedRenderItem && (
                  <div className="mt-3 rounded-[18px] border border-white/10 bg-white/5 px-4 py-3 text-xs font-medium leading-6 text-white/55">
                    Selected footprint: {selectedRenderItem.width}w x {selectedRenderItem.height}h at {selectedRenderItem.x},{selectedRenderItem.y}
                    {selectedRenderItem.kind === 'art' && (
                      <>
                        {' '}
                        - z {selectedRenderItem.zIndex}
                        {' '}
                        opacity {Math.round((selectedRenderItem.opacity ?? 1) * 100)}%
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </section>

          <aside className="overflow-auto rounded-[28px] border border-white/10 bg-black/20 p-4">
            <div className="text-[11px] font-black uppercase tracking-[0.34em] text-white/55">Inspector</div>
            {!authoring || !selection ? (
              <div className="mt-6 rounded-[22px] border border-white/10 bg-white/5 px-4 py-5 text-sm font-medium leading-7 text-white/55">
                Select an item to inspect or edit its raw JSON, then add combined structures into reusable stamps below.
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="rounded-[20px] border border-white/10 bg-white/5 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.24em] text-white/50">Selected</div>
                  <div className="mt-2 text-sm font-black uppercase tracking-[0.18em] text-white">{getSelectionLabel(selection)}</div>
                </div>
                {selection.collection === 'artPlacements' && selectedArtPlacement && (
                  <div className="rounded-[20px] border border-white/10 bg-white/5 px-4 py-4">
                    <div className="text-[10px] font-black uppercase tracking-[0.22em] text-white/45">Art Asset</div>
                    <div className="mt-3 rounded-[16px] border border-white/10 bg-[#020913] px-4 py-3 text-xs font-semibold leading-6 text-white/70">
                      <div className="font-black uppercase tracking-[0.18em] text-white">{selectedArtPlacement.assetLabel}</div>
                      <div className="mt-2 break-all text-white/45">{selectedArtPlacement.assetUrl}</div>
                    </div>
                  </div>
                )}
                <div className="rounded-[20px] border border-white/10 bg-white/5 px-4 py-4">
                  <div className="text-[10px] font-black uppercase tracking-[0.22em] text-white/45">Quick Edit</div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {quickFields.map((field) => renderQuickField(field))}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button onClick={() => nudgeSelection(-1, 0)} className="rounded-full border border-white/15 bg-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-white">Left</button>
                    <button onClick={() => nudgeSelection(1, 0)} className="rounded-full border border-white/15 bg-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-white">Right</button>
                    <button onClick={() => nudgeSelection(0, -1)} className="rounded-full border border-white/15 bg-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-white">Up</button>
                    <button onClick={() => nudgeSelection(0, 1)} className="rounded-full border border-white/15 bg-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-white">Down</button>
                    {selection.collection !== 'spawn' && (
                      <button onClick={duplicateSelection} className="rounded-full border border-sky-300/20 bg-sky-400/10 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-sky-50">Duplicate</button>
                    )}
                  </div>
                </div>
                <textarea
                  value={selectionDraft}
                  onChange={(event) => setSelectionDraft(event.target.value)}
                  className="min-h-[300px] w-full rounded-[22px] border border-white/10 bg-[#020913] px-4 py-4 font-mono text-xs leading-6 text-white outline-none focus:border-sky-300/40"
                />
                <div className="flex flex-wrap gap-3">
                  <button onClick={applySelectedJson} className="rounded-full border border-sky-300/25 bg-sky-400/15 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-sky-50">
                    Apply JSON
                  </button>
                  <button onClick={addSelectionToComposer} className="rounded-full border border-white/15 bg-white/10 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-white">
                    Add To Stamp
                  </button>
                </div>
              </div>
            )}

            <div className="mt-6 rounded-[24px] border border-white/10 bg-white/5 p-4">
              <div className="text-[11px] font-black uppercase tracking-[0.28em] text-white/55">Stamp Composer</div>
              <p className="mt-2 text-xs font-medium leading-6 text-white/50">
                Add selected objects one by one, save them as a reusable composite stamp, then place that stamp from the library on the left.
              </p>
              <div className="mt-4 space-y-3">
                <input
                  value={composer.label}
                  onChange={(event) => setComposer((current) => ({ ...current, label: event.target.value }))}
                  placeholder="Stamp name"
                  className="w-full rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3 text-sm font-semibold text-white outline-none focus:border-sky-300/40"
                />
                <textarea
                  value={composer.description}
                  onChange={(event) => setComposer((current) => ({ ...current, description: event.target.value }))}
                  placeholder="What should this combined structure be used for?"
                  className="min-h-[90px] w-full rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3 text-sm font-medium text-white outline-none focus:border-sky-300/40"
                />
                <input
                  value={composer.color}
                  onChange={(event) => setComposer((current) => ({ ...current, color: event.target.value }))}
                  placeholder="#38bdf8"
                  className="w-full rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3 text-sm font-semibold text-white outline-none focus:border-sky-300/40"
                />
                <div className="rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.22em] text-white/45">Queued Parts</div>
                  <div className="mt-3 space-y-2">
                    {composer.parts.map((part, index) => (
                      <div key={`${part.collection}-${index}`} className="flex items-center justify-between gap-3 rounded-[14px] border border-white/10 bg-white/5 px-3 py-2">
                        <div className="text-xs font-semibold text-white/70">{part.collection}</div>
                        <button
                          onClick={() => setComposer((current) => ({ ...current, parts: current.parts.filter((_, partIndex) => partIndex !== index) }))}
                          className="rounded-full border border-red-300/20 bg-red-500/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-red-100"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    {composer.parts.length === 0 && (
                      <div className="text-xs font-medium leading-6 text-white/45">No parts queued yet.</div>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button onClick={() => void saveComposer()} className="rounded-full border border-sky-300/25 bg-sky-400/15 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-sky-50">
                    Save Stamp
                  </button>
                  <button onClick={() => { setComposer(EMPTY_COMPOSER); setComposerMessage(''); }} className="rounded-full border border-white/15 bg-white/10 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-white">
                    Clear
                  </button>
                </div>
                {composerMessage && <div className="rounded-[18px] border border-white/10 bg-white/5 px-4 py-3 text-xs font-semibold leading-6 text-white/60">{composerMessage}</div>}
              </div>
            </div>

            <div className="mt-6 rounded-[24px] border border-white/10 bg-white/5 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[11px] font-black uppercase tracking-[0.28em] text-white/55">Admin PNG Upload</div>
                <div className="rounded-full border border-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Private</div>
              </div>
              <p className="mt-2 text-xs font-medium leading-6 text-white/50">
                Upload local PNG props, UI art, FX, backgrounds, or character sheets so they stay inside your editor library. Composite stamps are still the best way to combine gameplay objects together.
              </p>
              <div className="mt-4 grid gap-3">
                <input
                  value={upload.label}
                  onChange={(event) => setUpload((current) => ({ ...current, label: event.target.value, status: '' }))}
                  placeholder="Upload label"
                  className="w-full rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3 text-sm font-semibold text-white outline-none"
                />
                <label className="rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">Category</div>
                  <select
                    value={upload.category}
                    onChange={(event) => setUpload((current) => ({ ...current, category: event.target.value as UploadState['category'], status: '' }))}
                    className="mt-2 w-full bg-transparent text-sm font-semibold text-white outline-none"
                  >
                    <option value="prop">Prop</option>
                    <option value="obstacle">Obstacle</option>
                    <option value="background">Background</option>
                    <option value="fx">FX</option>
                    <option value="character">Character</option>
                    <option value="ui">UI</option>
                  </select>
                </label>
                <label className="rounded-[18px] border border-dashed border-white/15 bg-[#020913] px-4 py-4 text-sm font-semibold text-white/70">
                  <div>Select PNG</div>
                  <input
                    type="file"
                    accept="image/png"
                    onChange={(event) => setUpload((current) => ({ ...current, file: event.target.files?.[0] ?? null, status: '' }))}
                    className="mt-3 block w-full text-xs text-white/65"
                  />
                </label>
                <button onClick={() => void uploadEditorAsset()} className="rounded-full border border-sky-300/25 bg-sky-400/15 px-5 py-3 text-xs font-black uppercase tracking-[0.24em] text-sky-50">
                  Upload PNG
                </button>
                {upload.status && (
                  <div className="rounded-[18px] border border-white/10 bg-[#020913] px-4 py-3 text-xs font-semibold leading-6 text-white/60">
                    {upload.status}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
