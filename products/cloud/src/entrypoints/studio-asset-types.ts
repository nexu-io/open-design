import path from 'node:path';
import { STATIC_MIME_TYPES } from './static-mime-types.ts';

export const STUDIO_ASSET_PREFIX = 'studio-editor-assets/';

export function studioAssetMime(name: string) {
  const ext = path.extname(name).toLowerCase();
  return ext === '.wasm' ? 'application/wasm' : STATIC_MIME_TYPES[ext];
}
