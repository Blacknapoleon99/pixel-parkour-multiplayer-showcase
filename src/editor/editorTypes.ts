import type { LevelAuthoring } from '../game/shared/levelAuthoring';

export type EditorCollection =
  | 'spawn'
  | 'groundSegments'
  | 'platforms'
  | 'solidRects'
  | 'stairs'
  | 'pits'
  | 'movingHazards'
  | 'upperSpikeStrips'
  | 'launcherPlacements'
  | 'surfaceZones'
  | 'bearRiderPlacements'
  | 'artPlacements';

export type EditorPrefabCollection = Exclude<EditorCollection, 'spawn' | 'artPlacements'>;

export type EditorLibraryItem = {
  id: string;
  label: string;
  collection: EditorCollection;
  color: string;
  description: string;
  defaults?: Record<string, unknown>;
};

export type EditorLibraryGroup = {
  id: string;
  label: string;
  items: EditorLibraryItem[];
};

export type EditorPrefabPart = {
  collection: EditorPrefabCollection;
  value: Record<string, unknown>;
};

export type EditorPrefab = {
  id: string;
  label: string;
  description: string;
  color: string;
  parts: EditorPrefabPart[];
  createdAt: string;
  updatedAt: string;
};

export type ImportedAssetPack = {
  id: string;
  label: string;
  dimension: '2d' | '2.5d' | '3d' | 'fx' | 'ui';
  license: string;
  sourcePage: string;
  downloadedArchive: string;
  extractedPath: string;
  notes: string[];
};

export type EditorUploadedAsset = {
  id: string;
  label: string;
  category: 'obstacle' | 'prop' | 'background' | 'ui' | 'fx' | 'character';
  fileName: string;
  filePath: string;
  urlPath: string;
  uploadedAt: string;
};

export type EditorLibraryResponse = {
  groups: EditorLibraryGroup[];
  prefabs: EditorPrefab[];
  importedAssets: ImportedAssetPack[];
  uploadedAssets: EditorUploadedAsset[];
};

export type EditorStatusResponse = {
  allowed: boolean;
  sourcePath?: string;
  message?: string;
};

export type EditorLevelResponse = {
  levelId: string;
  levelLabel: string;
  levelAuthoring: LevelAuthoring;
  sourcePath?: string;
};

export type EditorLevelSummary = {
  id: string;
  label: string;
  fileName: string;
  sourcePath: string;
  width: number;
  height: number;
  updatedAt: string;
  isPrimary: boolean;
};

export type EditorLevelsResponse = {
  levels: EditorLevelSummary[];
};

export type EditorSaveResponse = {
  levelId: string;
  levelLabel: string;
  levelAuthoring: LevelAuthoring;
  sourcePath: string;
  savedAt: string;
  verified: boolean;
  checksum: string;
  backupPath?: string;
};
