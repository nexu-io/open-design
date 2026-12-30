import path from 'node:path';
import { BINARY_IMPORT_EXTS, IGNORED_DIRS, slugifyAssetName } from '../../shared/design-asset-import.ts';
import { designMimeFor } from '../../shared/design-catalog-http.ts';
import { detectRasterImageMime } from '../../shared/raster-image-mime.ts';
import { isUuid } from '../../shared/project-validation.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { AssetLibraryService } from './asset-library-service.ts';

export type DesignAssetLibrary = Pick<AssetLibraryService, 'readAssetVersionBytes' | 'getAsset'>;

// Base64 and the JSON envelope must fit the Design service's 24 MiB request limit.
const MAX_HOSTED_IMPORT_BYTES = 16 * 1024 * 1024;

export function assetTooLarge(): CloudError {
  return new CloudError('ASSET_TOO_LARGE', 'Design asset imports are limited to 16 MiB.', { status: 413, applied: false });
}

async function readPinnedAsset(assets: DesignAssetLibrary, auth: AuthContext, assetId: string, versionId: string) {
  try {
    return await assets.readAssetVersionBytes(auth, { assetId, versionId }, { maxBytes: MAX_HOSTED_IMPORT_BYTES });
  } catch (error) {
    if (error instanceof CloudError && error.code === 'ASSET_TOO_LARGE') throw assetTooLarge();
    if (!(error instanceof CloudError) || error.code !== 'ASSET_VERSION_UNAVAILABLE') throw error;
    // Only distinguish a missing version if the caller can see the parent asset.
    await assets.getAsset(auth, assetId);
    throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'This workspace asset version is unavailable.', { applied: false });
  }
}

export async function prepareDesignAsset(
  assets: DesignAssetLibrary | undefined,
  auth: AuthContext,
  args: Record<string, unknown>,
) {
  if (!assets) throw new CloudError('SERVICE_UNAVAILABLE', 'Design asset import is unavailable.', { applied: false });
  const { assetId, versionId } = args;
  if (!isUuid(assetId) || !isUuid(versionId)) {
    throw new CloudError('INVALID_ARGUMENT', 'Supply a workspace assetId and a pinned asset versionId.', { applied: false });
  }
  const asset = await readPinnedAsset(assets, auth, assetId, versionId);
  const ext = path.extname(asset.filename).toLowerCase();
  if (!BINARY_IMPORT_EXTS.has(ext.slice(1)) || !asset.bytes.length) {
    throw new CloudError('INVALID_ARGUMENT', 'Select a nonempty supported Design asset.', { applied: false });
  }
  const mime = asset.mimeType.split(';', 1)[0].trim().toLowerCase();
  const expected = ext === '.ogg' ? 'audio/ogg' : designMimeFor(asset.filename);
  const detected = detectRasterImageMime(asset.bytes);
  const raster = expected === 'image/png' || expected === 'image/jpeg' || expected === 'image/webp';
  if (mime !== expected || ((raster || detected) && detected !== expected)) {
    throw new CloudError('INVALID_ARGUMENT', 'The asset MIME type must match its filename extension.', { applied: false });
  }
  const target = args.path ?? `assets/${slugifyAssetName(asset.filename)}-${versionId.slice(0, 8)}${ext}`;
  if (typeof target !== 'string' || target.split('/').some(part => IGNORED_DIRS.has(part))
    || path.extname(target).toLowerCase() !== ext) {
    throw new CloudError('INVALID_PATH', 'Use a relative Design file path with the original asset extension.', { applied: false });
  }
  return { path: target, contentBase64: asset.bytes.toString('base64') };
}
