import { captureChatSubmission } from '../motion/chatOwner';
import type { Dispatch, SetStateAction } from 'react';
import { assetVersion } from '../../../shared/asset-library';
import { inferUploadMimeType } from '../hooks/cloudDirectUpload';
import { uploadLibraryAsset } from '../motion/assetClient';
import { AssetUploadError } from '../motion/assetUploadError';
import type { DraftProductPhoto, DraftScriptItem } from './dramaAdHelpers';
import { stageDramaProductPhoto } from './workflowAppsClient';

function isValidReference(mimeType: string, sizeBytes: number) {
  return sizeBytes > 0 && sizeBytes <= 10 * 1024 * 1024 && ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType);
}

export async function uploadDramaReference(
  files: readonly File[] | null,
  key: 'productPhoto' | 'scenePhoto',
  draftId: string,
  setDrafts: Dispatch<SetStateAction<DraftScriptItem[]>>,
) {
  const file = files?.[0];
  const valid = files?.length === 1 && file && isValidReference(inferUploadMimeType(file), file.size);
  const photo: DraftProductPhoto | undefined = !file ? undefined : valid
    ? { status: 'uploading', controller: new AbortController() }
    : { status: 'invalid' };
  setDrafts((prev) => prev.map((d) => d.id === draftId ? { ...d, [key]: photo } : d));
  if (!file || photo?.status !== 'uploading') return;

  // Match this specific upload even if the editor switched scripts, replaced the photo or removed it.
  const finish = (result: DraftProductPhoto) => {
    setDrafts((prev) => prev.map((d) => d[key] === photo ? { ...d, [key]: result } : d));
  };
  return readDramaPhoto(file, photo.controller.signal).then(finish);
}

export async function readDramaPhoto(file: File, signal: AbortSignal): Promise<DraftProductPhoto> {
  if (!isValidReference(inferUploadMimeType(file), file.size)) return { status: 'invalid' };
  try {
    const asset = await uploadLibraryAsset(file, {
      signal, submission: captureChatSubmission(),
      stageFallback: stageDramaProductPhoto,
    });
    const version = assetVersion(asset);
    if (asset.modality !== 'image' || !version || !isValidReference(version.mimeType, version.bytes)) {
      return { status: 'invalid' };
    }
    return {
      status: 'ready',
      name: file.name,
      mimeType: version.mimeType,
      sizeBytes: version.bytes,
      reference: { assetId: asset.id, versionId: asset.currentVersionId },
    };
  } catch (error) {
    if (error instanceof AssetUploadError && error.reason) return { status: 'invalid' };
    return { status: 'failed', name: file.name, unconfirmed: error instanceof AssetUploadError && error.outcome === 'unknown' };
  }
}
