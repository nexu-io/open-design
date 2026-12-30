import { captureChatSubmission } from '../motion/chatOwner';
import { useState } from 'react';
import type { PoolRef } from '../../../shared/scenario-runs';
import { assetUploadMessage, blockedUploadMessage, recordAssetUploadFailure, type AssetUploadSummary } from '../i18n/assetUploadMessages';
import { useI18n } from '../i18n/I18n';
import { isCurrentPrivateAccount } from '../motion/swrCache';
import { useCapturePoolUpload } from './poolUploadScope';
import { uploadLibraryAsset } from '../motion/assetClient';
import type { AssetPoolPanelProps } from './AssetPoolPanel';
import { isScenarioConflictError } from './steps/stepUtils';

const MAX_POOL_ADD_BATCH = 50;

export function usePoolUploads(owner: number, onAddItems: AssetPoolPanelProps['onAddItems'], toast: AssetPoolPanelProps['toast']) {
  const { t } = useI18n();
  const [uploading, setUploading] = useState(false);
  const captureUpload = useCapturePoolUpload();

  function captureImport() {
    const { signal, current: active } = captureUpload();
    const current = () => active() && isCurrentPrivateAccount(owner);
    const addItemsBatched = async (entries: Parameters<typeof onAddItems>[0]) => {
      for (let i = 0; i < entries.length && current(); i += MAX_POOL_ADD_BATCH) {
        await onAddItems(entries.slice(i, i + MAX_POOL_ADD_BATCH));
      }
    };
    return { signal, current, addItemsBatched };
  }

  const uploadFilesToPool = async (files: File[]) => {
    if (uploading || files.length === 0) return;

    const { signal, current, addItemsBatched } = captureImport();
    if (!current()) return void toast.showToast(blockedUploadMessage(files.length), 'error', 'feedback');
    setUploading(true);
    try {
      const toAdd: { ref: PoolRef; label: string; stepId: null; source: 'upload' }[] = [];
      const summary: AssetUploadSummary = { uploaded: 0, failed: 0, unknown: 0, reasons: new Set() };

      const submission = captureChatSubmission();
      for (const file of files) {
        if (!current()) return;
        try {
          const uploaded = await uploadLibraryAsset(file, { submission, signal });
          toAdd.push({
            ref: {
              type: 'asset',
              assetId: uploaded.id,
              versionId: uploaded.currentVersionId,
            },
            label: uploaded.name || file.name,
            stepId: null,
            source: 'upload',
          });
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          recordAssetUploadFailure(summary, file, error);
        }
      }

      if (!current()) return;
      if (toAdd.length > 0) {
        await addItemsBatched(toAdd);
        if (!current()) return;
        summary.uploaded = toAdd.length;
      }
      if (summary.failed || summary.unknown) {
        toast.showToast(assetUploadMessage(summary), 'error', 'feedback');
      } else {
        toast.showToast(
          t('Added {count} file(s) to assets', { count: toAdd.length }),
          'info',
          'feedback',
        );
      }
    } catch (err) {
      if (current() && !isScenarioConflictError(err)) {
        toast.showToast(
          err instanceof Error ? err.message : t('Could not add uploaded files'),
          'error',
          'feedback',
        );
      }
    } finally {
      setUploading(false);
    }
  };

  return { captureImport, uploading, uploadFilesToPool };
}
