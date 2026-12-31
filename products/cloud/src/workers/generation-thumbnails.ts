import { DEFAULT_GALLERY_THUMBNAIL_SPEC } from '../../shared/asset-library.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { thumbnailKey } from '../infra/storage.ts';
import type { MediaGenerateDeps } from './media-generate.ts';
import type { ProbedMediaInfo } from './media-ingest.ts';

async function writeGeneratedThumbnail(
  storage: StoragePort,
  key: string,
  bytes: Buffer,
  contentType: string,
): Promise<void> {
  try {
    await storage.putObject(key, bytes, contentType, bytes.byteLength);
  } catch (error) {
    if (isCloudError(error)) throw error;
    throw new CloudError('STORAGE_ERROR', 'Could not store the generated media thumbnail', {
      status: 503,
      cause: error,
    });
  }
}

// Thumbnail keys are shared by content hash. Never delete or overwrite a shared key on quota rejection.
export function generationThumbnails(deps: MediaGenerateDeps, workspaceId: string) {
  const renderingFailed = () => {
    if (deps.libraryQuotaHardBlockEnabled) deps.logger.warn('Failed to render a generated thumbnail', { workspaceId });
    return null;
  };
  const pending: Array<() => Promise<void>> = [];
  const stage = async (key: string, bytes: Buffer, contentType: string) => {
    const write = () => writeGeneratedThumbnail(deps.storage, key, bytes, contentType);
    if (deps.libraryQuotaHardBlockEnabled) pending.push(write);
    else await write();
  };
  return {
    async prepare(localPath: string, sha256: string, probed: ProbedMediaInfo, thumbFn: NonNullable<MediaGenerateDeps['generateThumbnailBuffer']>) {
      const thumb = await thumbFn(localPath, probed, { width: 320 }).catch(renderingFailed);
      if (thumb?.byteLength) await stage(thumbnailKey(workspaceId, sha256, 'w320'), thumb, 'image/jpeg');
      if (probed.modality === 'image' && probed.mimeType.toLowerCase() !== 'image/svg+xml') {
        const gallery = await thumbFn(localPath, probed, { width: 640, format: 'webp' }).catch(renderingFailed);
        if (gallery?.byteLength) await stage(thumbnailKey(workspaceId, sha256, DEFAULT_GALLERY_THUMBNAIL_SPEC), gallery, 'image/webp');
      }
    },
    async publish(jobId: string) {
      // A failed optional preview must not revert an already committed generation.
      for (const write of pending) {
        await write().catch(() => deps.logger.warn('Failed to publish a generated thumbnail', { jobId }));
      }
    },
  };
}
