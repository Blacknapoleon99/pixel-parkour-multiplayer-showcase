import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EditorLibraryGroup, EditorLibraryResponse, EditorPrefab, ImportedAssetPack } from '../../editor/editorTypes';
import { getGeneratedArtAssets, getUploadedAssets } from './editorAssetStore';

const EDITOR_LIBRARY_DIR = path.join(process.cwd(), 'editor-library');
const LIBRARY_PATH = path.join(EDITOR_LIBRARY_DIR, 'library.json');
const PREFABS_PATH = path.join(EDITOR_LIBRARY_DIR, 'prefabs.json');
const CUSTOM_PREFABS_PATH = path.join(EDITOR_LIBRARY_DIR, 'custom-prefabs.json');
const IMPORTED_ASSETS_PATH = path.join(EDITOR_LIBRARY_DIR, 'imported-assets.json');

function ensureEditorLibraryDirectory() {
  mkdirSync(EDITOR_LIBRARY_DIR, { recursive: true });
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  if (!existsSync(filePath)) {
    return fallback;
  }

  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

function writeJsonFile(filePath: string, value: unknown) {
  ensureEditorLibraryDirectory();
  writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'prefab';
}

export function getEditorLibraryManifestPath() {
  return LIBRARY_PATH;
}

export function getEditorPrefabsPath() {
  return CUSTOM_PREFABS_PATH;
}

export function getImportedAssetsPath() {
  return IMPORTED_ASSETS_PATH;
}

function readLibraryGroups() {
  const payload = readJsonFile<{ groups?: EditorLibraryGroup[] } | EditorLibraryGroup[]>(LIBRARY_PATH, { groups: [] });
  if (Array.isArray(payload)) {
    return payload;
  }
  return payload.groups ?? [];
}

export function getBuiltinPrefabs() {
  return readJsonFile<EditorPrefab[]>(PREFABS_PATH, []);
}

export function getCustomPrefabs() {
  return readJsonFile<EditorPrefab[]>(CUSTOM_PREFABS_PATH, []);
}

export function getImportedAssetPacks() {
  return readJsonFile<ImportedAssetPack[]>(IMPORTED_ASSETS_PATH, []);
}

export function getEditorLibraryResponse(): EditorLibraryResponse {
  return {
    groups: readLibraryGroups(),
    prefabs: [...getBuiltinPrefabs(), ...getCustomPrefabs()],
    importedAssets: getImportedAssetPacks(),
    uploadedAssets: [...getGeneratedArtAssets(), ...getUploadedAssets()],
  };
}

export function saveCustomPrefab(prefab: Pick<EditorPrefab, 'label' | 'description' | 'color' | 'parts'>) {
  ensureEditorLibraryDirectory();
  const existing = getCustomPrefabs();
  const now = new Date().toISOString();
  const idBase = slugify(prefab.label);
  let id = idBase;
  let counter = 2;

  while (existing.some((entry) => entry.id === id)) {
    id = `${idBase}-${counter}`;
    counter += 1;
  }

  const nextPrefab: EditorPrefab = {
    id,
    label: prefab.label.trim(),
    description: prefab.description.trim(),
    color: prefab.color.trim() || '#38bdf8',
    parts: prefab.parts,
    createdAt: now,
    updatedAt: now,
  };

  const next = [...existing, nextPrefab];
  writeJsonFile(CUSTOM_PREFABS_PATH, next);
  return nextPrefab;
}
