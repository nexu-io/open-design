import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { RiErrorWarningLine, RiLoader4Line, RiZoomInLine, RiZoomOutLine } from 'open-design-ui/icons';

const IMAGE_RUNNING_RETRY_DELAYS_MS: readonly number[] = [800, 1800];

export function ImageArtifactView({
  url,
  fallbackUrl,
  title,
  pending = false,
  chatRunning = false,
}: {
  url: string;
  fallbackUrl?: string;
  title: string;
  pending?: boolean;
  chatRunning?: boolean;
}) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const [useFallback, setUseFallback] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const [runningAutoRetries, setRunningAutoRetries] = useState(0);
  const prevChatRunningRef = useRef(chatRunning);
  const activeUrl = useFallback && fallbackUrl ? fallbackUrl : url;

  useEffect(() => {
    setFailed(false);
    setUseFallback(false);
    setRetrySeq(0);
    setRunningAutoRetries(0);
    setZoom(1);
  }, [url, fallbackUrl, pending]);

  // Reset a mid-turn load error only on the `chatRunning: true -> false` transition edge so an
  // idle error stays on screen with the Retry button instead of looping indefinitely.
  useEffect(() => {
    const wasRunning = prevChatRunningRef.current;
    prevChatRunningRef.current = chatRunning;
    if (wasRunning && !chatRunning && failed) {
      setFailed(false);
      setUseFallback(false);
      setRunningAutoRetries(0);
      setRetrySeq(seq => seq + 1);
    }
  }, [chatRunning, failed]);

  // Bounded silent retry if an image briefly fails while the turn is still writing files.
  useEffect(() => {
    if (pending || !chatRunning || !failed) return;
    if (runningAutoRetries >= IMAGE_RUNNING_RETRY_DELAYS_MS.length) return;
    const delayMs = IMAGE_RUNNING_RETRY_DELAYS_MS[runningAutoRetries]!;
    const timer = window.setTimeout(() => {
      setRunningAutoRetries(count => count + 1);
      setFailed(false);
      setRetrySeq(seq => seq + 1);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [pending, chatRunning, failed, runningAutoRetries]);

  const showPendingState = pending || (
    chatRunning && failed && runningAutoRetries < IMAGE_RUNNING_RETRY_DELAYS_MS.length
  );

  return (
    <div className="om-sa-media-stage" data-kind="image">
      <div className="om-sa-zoom-bar">
        <Button size="xs"
          variant="ghost"
          className="motion-icon-button"
          aria-label={t('Zoom out')}
          disabled={showPendingState || failed || zoom <= 0.25}
          onClick={() => setZoom(v => Math.max(0.25, Number((v - 0.25).toFixed(2))))}
          icon={<RiZoomOutLine size={15} />}
        />
        <Button
          variant="plain"
          type="button"
          className="om-sa-zoom-readout"
          disabled={showPendingState || failed}
          onClick={() => setZoom(1)}
          title={t('Reset zoom')}
        >
          {Math.round(zoom * 100)}%
        </Button>
        <Button size="xs"
          variant="ghost"
          className="motion-icon-button"
          aria-label={t('Zoom in')}
          disabled={showPendingState || failed || zoom >= 3}
          onClick={() => setZoom(v => Math.min(3, Number((v + 0.25).toFixed(2))))}
          icon={<RiZoomInLine size={15} />}
        />
      </div>

      <div className="om-sa-image-viewport">
        {showPendingState ? (
          <div className="om-empty om-sa-viewer-empty om-sa-image-pending" role="status" aria-live="polite">
            <RiLoader4Line size={24} className="om-sa-deliverable-spin" />
            <p>{t('Saving asset…')}</p>
          </div>
        ) : failed ? (
          <div className="om-empty om-sa-viewer-empty" role="alert">
            <RiErrorWarningLine size={24} />
            <p>{t('Could not load image preview')}</p>
            <Button size="sm"
              variant="ghost"
              className="om-button h-auto"
              onClick={() => {
                setFailed(false);
                setUseFallback(false);
                setRetrySeq(seq => seq + 1);
              }}
            >
              {t('Retry')}
            </Button>
          </div>
        ) : (
          <img
            key={`${activeUrl}:${retrySeq}`}
            className="motion-color-checkerboard"
            src={activeUrl}
            alt={title}
            style={{ transform: `scale(${zoom})` }}
            onError={() => {
              if (!useFallback && fallbackUrl && fallbackUrl !== url) {
                setUseFallback(true);
                return;
              }
              setFailed(true);
            }}
          />
        )}
      </div>
    </div>
  );
}
