import { useCallback, useEffect, useState } from 'react';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import type { V2Area, V2WorkType } from '../../../tracking/v2/enums';
import { useI18n } from '../i18n/I18n';
import { safeFilenameSlug, triggerFetchDownload } from './ArtifactDeliverableCard';
import { runTrackedSupportingMediaDownload } from './superAgentDownloadTracking';

const LIVE_THUMB_RETRY_DELAYS_MS: readonly number[] = [600, 1200, 2400];

export function useSupportingAssetDownload(
  artifact: SuperAgentArtifact | null,
  mediaDownloadUrl: string | undefined,
  downloadExt: string,
  onNotify?: (message: string, tone?: 'info' | 'error') => void,
  trackingOptions?: { area?: V2Area; optionValue?: string; workType?: V2WorkType },
) {
  const { t } = useI18n();
  const [downloadBusy, setDownloadBusy] = useState(false);
  const area = trackingOptions?.area ?? 'chat_action_card';
  const optionValue = trackingOptions?.optionValue;
  const workType = trackingOptions?.workType;
  const handleDownload = useCallback(async () => {
    if (!artifact || !mediaDownloadUrl || downloadBusy) return;
    await runTrackedSupportingMediaDownload({
      artifact,
      url: mediaDownloadUrl,
      fallbackFilename: `${safeFilenameSlug(artifact.title, artifact.id)}.${downloadExt}`,
      area,
      optionValue,
      workType,
      triggerDownload: triggerFetchDownload,
      setBusy: setDownloadBusy,
      onNotify,
      t,
    });
  }, [area, artifact, downloadBusy, downloadExt, mediaDownloadUrl, onNotify, optionValue, t, workType]);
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
