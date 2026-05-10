import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildLevelBundle } from '../shared/map';
import { cloneLevelAuthoring, FALLBACK_LEVEL_1_AUTHORING, normalizeLevelAuthoring, type LevelAuthoring, type LevelTheme } from '../shared/levelAuthoring';
import type { EditorLevelSummary } from '../../editor/editorTypes';

const LEVELS_DIR = path.join(process.cwd(), 'levels');
const LEVEL_INDEX_PATH = path.join(LEVELS_DIR, 'editor-levels.json');
const LEGACY_LEVEL_1_PATH = path.join(LEVELS_DIR, 'level1.authoring.json');
const SEEDED_LEVEL_2_PATH = path.join(LEVELS_DIR, 'level2.greenland.authoring.json');
const SEEDED_LEVEL_3_PATH = path.join(LEVELS_DIR, 'level3.canada.authoring.json');
const SAVE_BACKUPS_DIR = path.join(process.cwd(), 'backups', 'editor-saves');

type LevelRegistryEntry = {
  id: string;
  label: string;
  fileName: string;
  createdAt: string;
  updatedAt: string;
  isPrimary: boolean;
};

type LevelRegistry = {
  levels: LevelRegistryEntry[];
};

export type SaveLevelAuthoringResult = {
  levelId: string;
  levelLabel: string;
  levelAuthoring: LevelAuthoring;
  sourcePath: string;
  savedAt: string;
  verified: boolean;
  checksum: string;
  backupPath?: string;
};

type CreateEditorLevelInput = {
  label: string;
  theme?: LevelTheme;
  width?: number;
  height?: number;
  copyFromLevelId?: string;
};

let cachedLevel1Authoring = loadEditorLevelAuthoringFromDisk('1');

function ensureLevelsDirectory() {
  mkdirSync(LEVELS_DIR, { recursive: true });
}

function serializeLevelAuthoring(authoring: LevelAuthoring) {
  return `${JSON.stringify(authoring, null, 2)}\n`;
}

function checksumFromContent(content: string) {
  return createHash('sha256').update(content).digest('hex');
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'level';
}

function createStarterLevelAuthoring(width: number = 240, height: number = 24, theme: LevelTheme = 'venezuela', operationTitle?: string): LevelAuthoring {
  return {
    theme,
    operationTitle: operationTitle ?? (
      theme === 'canada'
        ? 'Level 3 Canada Run'
        : theme === 'greenland'
          ? 'Level 2 Greenland Run'
          : 'Level 1 Siege Run'
    ),
    width,
    height,
    spawn: { x: 3, y: Math.max(2, height - 4) },
    groundSegments: [{ startX: 1, endX: Math.max(16, width - 2), depth: 2 }],
    platforms: [],
    solidRects: [],
    stairs: [],
    pits: [],
    movingHazards: [],
    upperSpikeStrips: [],
    launcherPlacements: [],
    surfaceZones: [],
    bearRiderPlacements: [],
    artPlacements: [],
  };
}

function createFallbackAuthoringForLevel(levelId: string) {
  if (levelId === '1') {
    return validateLevelAuthoring(FALLBACK_LEVEL_1_AUTHORING);
  }

  if (levelId === '2') {
    return validateLevelAuthoring(createStarterLevelAuthoring(320, 26, 'greenland', 'Operation Arctic Crown'));
  }

  if (levelId === '3') {
    return validateLevelAuthoring(createStarterLevelAuthoring(340, 26, 'canada', 'Operation Maple Shield'));
  }

  return validateLevelAuthoring(createStarterLevelAuthoring());
}

function validateLevelAuthoring(authoring: LevelAuthoring) {
  const normalized = normalizeLevelAuthoring(authoring);
  buildLevelBundle(normalized);
  return normalized;
}

function writeRegistry(registry: LevelRegistry) {
  ensureLevelsDirectory();
  writeFileSync(LEVEL_INDEX_PATH, `${JSON.stringify(registry, null, 2)}\n`);
}

function readRegistry(): LevelRegistry {
  ensureLevelsDirectory();
  if (!existsSync(LEVEL_INDEX_PATH)) {
    const now = new Date().toISOString();
    const registry: LevelRegistry = {
      levels: [
        {
          id: '1',
          label: 'Level 1',
          fileName: 'level1.authoring.json',
          createdAt: now,
          updatedAt: now,
          isPrimary: true,
        },
        {
          id: '2',
          label: 'Level 2 - Greenland',
          fileName: 'level2.greenland.authoring.json',
          createdAt: now,
          updatedAt: now,
          isPrimary: false,
        },
        {
          id: '3',
          label: 'Level 3 - Canada',
          fileName: 'level3.canada.authoring.json',
          createdAt: now,
          updatedAt: now,
          isPrimary: false,
        },
      ],
    };
    writeRegistry(registry);
    return registry;
  }

  return JSON.parse(readFileSync(LEVEL_INDEX_PATH, 'utf8')) as LevelRegistry;
}

function ensureRegistry() {
  const registry = readRegistry();
  const now = new Date().toISOString();

  const hasLevel1 = registry.levels.some((entry) => entry.id === '1');
  if (!hasLevel1) {
    registry.levels.unshift({
      id: '1',
      label: 'Level 1',
      fileName: 'level1.authoring.json',
      createdAt: now,
      updatedAt: now,
      isPrimary: true,
    });
    writeRegistry(registry);
  }

  const hasLevel2 = registry.levels.some((entry) => entry.id === '2');
  if (!hasLevel2) {
    registry.levels.push({
      id: '2',
      label: 'Level 2 - Greenland',
      fileName: 'level2.greenland.authoring.json',
      createdAt: now,
      updatedAt: now,
      isPrimary: false,
    });
    writeRegistry(registry);
  }

  const hasLevel3 = registry.levels.some((entry) => entry.id === '3');
  if (!hasLevel3) {
    registry.levels.push({
      id: '3',
      label: 'Level 3 - Canada',
      fileName: 'level3.canada.authoring.json',
      createdAt: now,
      updatedAt: now,
      isPrimary: false,
    });
    writeRegistry(registry);
  }

  if (!existsSync(LEGACY_LEVEL_1_PATH)) {
    const fallback = createFallbackAuthoringForLevel('1');
    writeFileSync(LEGACY_LEVEL_1_PATH, serializeLevelAuthoring(fallback));
  }

  if (!existsSync(SEEDED_LEVEL_2_PATH)) {
    const fallback = createFallbackAuthoringForLevel('2');
    writeFileSync(SEEDED_LEVEL_2_PATH, serializeLevelAuthoring(fallback));
  }

  if (!existsSync(SEEDED_LEVEL_3_PATH)) {
    const fallback = createFallbackAuthoringForLevel('3');
    writeFileSync(SEEDED_LEVEL_3_PATH, serializeLevelAuthoring(fallback));
  }

  return registry;
}

function getRegistryEntry(levelId: string) {
  const registry = ensureRegistry();
  const entry = registry.levels.find((candidate) => candidate.id === levelId);
  if (!entry) {
    throw new Error(`Level ${levelId} was not found.`);
  }
  return { registry, entry };
}

function getLevelPath(fileName: string) {
  return path.join(LEVELS_DIR, fileName);
}

function loadEditorLevelAuthoringFromDisk(levelId: string): LevelAuthoring {
  const { entry } = getRegistryEntry(levelId);
  const filePath = getLevelPath(entry.fileName);

  if (!existsSync(filePath)) {
    const fallback = createFallbackAuthoringForLevel(levelId);
    writeFileSync(filePath, serializeLevelAuthoring(fallback));
    return cloneLevelAuthoring(fallback);
  }

  const raw = readFileSync(filePath, 'utf8');
  return validateLevelAuthoring(JSON.parse(raw) as LevelAuthoring);
}

function buildSaveBackupPath(savedAt: string, fileName: string) {
  const safeTimestamp = savedAt.replace(/[:.]/g, '-');
  return path.join(SAVE_BACKUPS_DIR, safeTimestamp, 'levels', fileName);
}

function ensureParentDirectory(filePath: string) {
  mkdirSync(path.dirname(filePath), { recursive: true });
}

export function listEditorLevels(): EditorLevelSummary[] {
  const registry = ensureRegistry();
  return registry.levels.map((entry) => {
    const authoring = loadEditorLevelAuthoringFromDisk(entry.id);
    return {
      id: entry.id,
      label: entry.label,
      fileName: entry.fileName,
      sourcePath: getLevelPath(entry.fileName),
      width: authoring.width,
      height: authoring.height,
      updatedAt: entry.updatedAt,
      isPrimary: entry.isPrimary,
    };
  });
}

export function createEditorLevel(input: CreateEditorLevelInput) {
  const registry = ensureRegistry();
  const now = new Date().toISOString();
  const nextNumber = registry.levels
    .map((entry) => Number(entry.id))
    .filter((value) => Number.isFinite(value))
    .reduce((highest, value) => Math.max(highest, value), 1) + 1;
  const id = String(nextNumber);
  const fileName = `level${id}.${slugify(input.label)}.authoring.json`;
  const template = input.copyFromLevelId
    ? loadEditorLevelAuthoringFromDisk(input.copyFromLevelId)
    : createStarterLevelAuthoring(
        input.width,
        input.height,
        input.theme ?? (
          input.label.toLowerCase().includes('canada')
            ? 'canada'
            : input.label.toLowerCase().includes('greenland')
              ? 'greenland'
              : 'venezuela'
        ),
        input.label.trim() || `Level ${id}`,
      );
  const authoring = validateLevelAuthoring(template);
  const entry: LevelRegistryEntry = {
    id,
    label: input.label.trim() || `Level ${id}`,
    fileName,
    createdAt: now,
    updatedAt: now,
    isPrimary: false,
  };

  registry.levels.push(entry);
  writeRegistry(registry);
  writeFileSync(getLevelPath(fileName), serializeLevelAuthoring(authoring));

  return {
    summary: {
      id: entry.id,
      label: entry.label,
      fileName: entry.fileName,
      sourcePath: getLevelPath(entry.fileName),
      width: authoring.width,
      height: authoring.height,
      updatedAt: entry.updatedAt,
      isPrimary: entry.isPrimary,
    } satisfies EditorLevelSummary,
    authoring,
  };
}

export function getEditorLevelAuthoringPath(levelId: string) {
  const { entry } = getRegistryEntry(levelId);
  return getLevelPath(entry.fileName);
}

export function getEditorLevelAuthoring(levelId: string) {
  return cloneLevelAuthoring(loadEditorLevelAuthoringFromDisk(levelId));
}

export function saveEditorLevelAuthoring(levelId: string, authoring: LevelAuthoring): SaveLevelAuthoringResult {
  const { registry, entry } = getRegistryEntry(levelId);
  const normalized = validateLevelAuthoring(authoring);
  const serialized = serializeLevelAuthoring(normalized);
  const checksum = checksumFromContent(serialized);
  const savedAt = new Date().toISOString();
  const sourcePath = getLevelPath(entry.fileName);
  const tempPath = `${sourcePath}.tmp-${process.pid}-${Date.now()}`;
  let backupPath: string | undefined;

  ensureLevelsDirectory();

  if (existsSync(sourcePath)) {
    backupPath = buildSaveBackupPath(savedAt, entry.fileName);
    ensureParentDirectory(backupPath);
    copyFileSync(sourcePath, backupPath);
  }

  try {
    writeFileSync(tempPath, serialized);
    const tempRaw = readFileSync(tempPath, 'utf8');
    const tempNormalized = validateLevelAuthoring(JSON.parse(tempRaw) as LevelAuthoring);
    const tempSerialized = serializeLevelAuthoring(tempNormalized);

    if (checksumFromContent(tempSerialized) !== checksum) {
      throw new Error('Temporary level save verification failed.');
    }

    if (existsSync(sourcePath)) {
      rmSync(sourcePath, { force: true });
    }

    renameSync(tempPath, sourcePath);

    const finalRaw = readFileSync(sourcePath, 'utf8');
    const finalNormalized = validateLevelAuthoring(JSON.parse(finalRaw) as LevelAuthoring);
    const finalSerialized = serializeLevelAuthoring(finalNormalized);
    const verified = checksumFromContent(finalSerialized) === checksum;

    if (!verified) {
      throw new Error('Level save completed but verification failed.');
    }

    entry.updatedAt = savedAt;
    writeRegistry(registry);

    if (levelId === '1') {
      cachedLevel1Authoring = finalNormalized;
    }

    return {
      levelId,
      levelLabel: entry.label,
      levelAuthoring: cloneLevelAuthoring(finalNormalized),
      sourcePath,
      savedAt,
      verified,
      checksum,
      backupPath,
    };
  } finally {
    if (existsSync(tempPath)) {
      rmSync(tempPath, { force: true });
    }
  }
}

export function getLevel1AuthoringPath() {
  return getEditorLevelAuthoringPath('1');
}

export function getLevel1Authoring() {
  return cloneLevelAuthoring(cachedLevel1Authoring);
}

export function saveLevel1Authoring(authoring: LevelAuthoring) {
  const result = saveEditorLevelAuthoring('1', authoring);
  cachedLevel1Authoring = cloneLevelAuthoring(result.levelAuthoring);
  return result;
}
