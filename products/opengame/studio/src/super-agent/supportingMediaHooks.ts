import { useCallback, useEffect, useState } from 'react';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { safeFilenameSlug, triggerFetchDownload } from './ArtifactDeliverableCard';

const LIVE_THUMB_RETRY_DELAYS_MS: readonly number[] = [600, 1200, 2400];

export function useSupportingAssetDownload(
  artifact: Pick<SuperAgentArtifact, 'id' | 'title' | 'kind'> | null,
  mediaDownloadUrl: string | undefined,
  downloadExt: string,
  onNotify?: (message: string, tone?: 'info' | 'error') => void,
) {
  const { t } = useI18n();
  const [downloadBusy, setDownloadBusy] = useState(false);
  const handleDownload = useCallback(async () => {
    if (!artifact || !mediaDownloadUrl || downloadBusy) return;
    setDownloadBusy(true);
    try {
      const filename = await triggerFetchDownload(
        mediaDownloadUrl,
        `${safeFilenameSlug(artifact.title, artifact.id)}.${downloadExt}`,
      );
      onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
    } finally {
      setDownloadBusy(false);
    }
  }, [artifact, downloadBusy, downloadExt, mediaDownloadUrl, onNotify, t]);
  return { downloadBusy, handleDownload };
}

/**
 * Schedules bounded silent retries for transient image thumbnail load failures inside the live
 * media shelf while a turn is running (OPEND-8621).
 */
export function useLiveImageThumbRetry(params: {
  enabled: boolean;
  isImage: boolean;
  thumbFailed: boolean;
  rawPosterSrc: string | undefined;
  retryCount: number;
  onRetry: () => void;
}): boolean {
  const { enabled, isImage, thumbFailed, rawPosterSrc, retryCount, onRetry } = params;
  const canRetry = Boolean(enabled && isImage && thumbFailed && rawPosterSrc && retryCount < LIVE_THUMB_RETRY_DELAYS_MS.length);
  useEffect(() => {
    if (!canRetry) return;
    const delayMs = LIVE_THUMB_RETRY_DELAYS_MS[retryCount]!;
    const timer = window.setTimeout(() => {
      onRetry();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [canRetry, onRetry, retryCount]);
  return canRetry;
}
