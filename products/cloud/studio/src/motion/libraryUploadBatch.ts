import type { LibraryAsset } from '../../../shared/asset-library';
import type { AssetUploadSummary } from '../i18n/assetUploadMessages';
import { uploadLibraryAsset } from './assetClient';
import { AssetUploadError } from './assetUploadError';
import { isCurrentPrivateView, readPrivateView } from './privateSession';
import { getPrivateAccountLeaveEpoch, isCurrentPrivateAccount } from './swrCache';

export function captureUploadOwner(mounted?: { current: boolean }) {
  const owner = getPrivateAccountLeaveEpoch();
  const view = readPrivateView();
  return () => mounted?.current !== false && isCurrentPrivateView(view) && isCurrentPrivateAccount(owner);
}

// A file refusal belongs to that file. A session cancellation retires the whole selection,
// including a cold selection whose first ticket is the only evidence of its original owner.
export async function uploadLibraryBatch(files: File[], current: () => boolean, options: {
  assetId?: string;
  parentVersionId?: string;
  image?: boolean;
  upload?: (file: File) => Promise<LibraryAsset>;
  onUploaded: (asset: LibraryAsset, file: File) => void;
  onFailure?: (error: unknown, file: File) => void;
}) {
  const summary: AssetUploadSummary = { uploaded: 0, failed: 0, unknown: 0, reasons: new Set() };
  const { assetId, parentVersionId } = options;
  const upload = options.upload ?? (assetId || parentVersionId
    ? (file: File) => uploadLibraryAsset(file, { assetId, parentVersionId }) : uploadLibraryAsset);
  for (const file of files) {
    if (!current()) return;
    try {
      const asset = await upload(file);
      if (!current()) return;
      summary.uploaded++;
      options.onUploaded(asset, file);
    } catch (error) {
      if (!current() || error instanceof DOMException && error.name === 'AbortError') return;
      options.onFailure?.(error, file);
      if (error instanceof AssetUploadError && error.outcome === 'rejected') {
        summary.failed++;
        if (error.reason) summary.reasons.add(error.reason);
        if ((error.reason === 'unsupported' || error.reason === 'unreadable') && (
          file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|svg|heic|heif|tiff?|bmp|psd)$/i.test(file.name)
          || options.image
        )) summary.imageFormatHelp = true;
      } else summary.unknown++;
    }
  }
  return summary;
}
