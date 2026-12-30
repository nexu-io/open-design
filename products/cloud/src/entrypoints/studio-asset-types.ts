import path from 'node:path';
import { STATIC_MIME_TYPES } from './static-mime-types.ts';

export const STUDIO_ASSET_PREFIX = 'studio-editor-assets/';

export function isHashedAsset(name: string) {
  if (name.startsWith('.') || name.includes('..') || name.length > 255 || name.endsWith('.map')) return false;
  // Vite uses eight characters. The local edit bundle uses its full SHA-256.
  return /^[\w.-]+-[\w-]{8}\.[a-z0-9]+$/.test(name) || /^openmotion-edit-[a-f0-9]{64}\.cjs$/.test(name);
}

export function studioAssetMime(name: string) {
  const ext = path.extname(name).toLowerCase();
  return ext === '.wasm' ? 'application/wasm' : STATIC_MIME_TYPES[ext];
}
