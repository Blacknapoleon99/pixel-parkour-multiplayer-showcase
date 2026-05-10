import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EditorUploadedAsset } from '../../editor/editorTypes';

const EDITOR_LIBRARY_DIR = path.join(process.cwd(), 'editor-library');
const UPLOADS_DIR = path.join(EDITOR_LIBRARY_DIR, 'uploads');
const UPLOAD_INDEX_PATH = path.join(EDITOR_LIBRARY_DIR, 'uploaded-assets.json');
const GENERATED_ART_INDEX_PATH = path.join(EDITOR_LIBRARY_DIR, 'generated-art-assets.json');

type SaveUploadedAssetInput = {
  label: string;
  category: EditorUploadedAsset['category'];
  fileName: string;
  dataUrl: string;
};

function ensureUploadDirectories() {
  mkdirSync(EDITOR_LIBRARY_DIR, { recursive: true });
  mkdirSync(UPLOADS_DIR, { recursive: true });
}

function readUploadIndex() {
  ensureUploadDirectories();
  if (!existsSync(UPLOAD_INDEX_PATH)) {
    writeFileSync(UPLOAD_INDEX_PATH, '[]\n');
    return [] as EditorUploadedAsset[];
  }

  return JSON.parse(readFileSync(UPLOAD_INDEX_PATH, 'utf8')) as EditorUploadedAsset[];
}

function writeUploadIndex(entries: EditorUploadedAsset[]) {
  ensureUploadDirectories();
  writeFileSync(UPLOAD_INDEX_PATH, `${JSON.stringify(entries, null, 2)}\n`);
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'asset';
}

export function getEditorUploadsDirectory() {
  ensureUploadDirectories();
  return UPLOADS_DIR;
}

export function getUploadedAssetIndexPath() {
  ensureUploadDirectories();
  return UPLOAD_INDEX_PATH;
}

export function getUploadedAssets() {
  return readUploadIndex();
}

export function getGeneratedArtAssets() {
  ensureUploadDirectories();
  if (!existsSync(GENERATED_ART_INDEX_PATH)) {
    return [] as EditorUploadedAsset[];
  }

  return JSON.parse(readFileSync(GENERATED_ART_INDEX_PATH, 'utf8')) as EditorUploadedAsset[];
}

export function saveUploadedAsset(input: SaveUploadedAssetInput) {
  ensureUploadDirectories();

  if (!input.fileName.toLowerCase().endsWith('.png')) {
    throw new Error('Only PNG uploads are supported in the editor right now.');
  }

  if (!input.dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('Uploaded data must be a PNG data URL.');
  }

  const base64 = input.dataUrl.replace(/^data:image\/png;base64,/, '');
  const buffer = Buffer.from(base64, 'base64');
  const uploadedAt = new Date().toISOString();
  const baseName = slugify(path.parse(input.fileName).name || input.label);
  const fileName = `${baseName}-${Date.now()}.png`;
  const filePath = path.join(UPLOADS_DIR, fileName);
  writeFileSync(filePath, buffer);

  const entries = readUploadIndex();
  const asset: EditorUploadedAsset = {
    id: `${baseName}-${entries.length + 1}`,
    label: input.label.trim() || path.parse(input.fileName).name,
    category: input.category,
    fileName,
    filePath,
    urlPath: `/api/editor/uploads/${fileName}`,
    uploadedAt,
  };

  const nextEntries = [...entries, asset];
  writeUploadIndex(nextEntries);
  return asset;
}
