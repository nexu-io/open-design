import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useState } from 'react';
import type { AssetThumbnailSpec } from '../../../shared/asset-library';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';

const ASSET_FILE_URL_RE = /^((?:\/[^/?#]+)*\/motion-api\/assets\/[^/?#]+\/versions\/[^/?#]+)\/file(?:[?#].*)?$/;

interface ImageAttempt {
  readonly url: string;
  readonly delayMs: number;
}

/**
 * Converts a workspace library asset `/file` URL into its resized `/thumbnail?spec=...` endpoint
 * so queue cards and stage previews avoid pulling multi-megapixel originals on every load.
 */
export function deriveAssetThumbnailUrl(url: string, spec: AssetThumbnailSpec): string | null {
  const match = ASSET_FILE_URL_RE.exec(url);
  if (!match) return null;
  return `${match[1]}/thumbnail?spec=${encodeURIComponent(spec)}`;
}

function appendRetryParam(url: string, token: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}_retry=${encodeURIComponent(token)}`;
}

function buildImageAttempts(
  src: string,
  thumbnailSpec: AssetThumbnailSpec | undefined,
  manualCycle: number,
): readonly ImageAttempt[] {
  const thumbnailUrl = thumbnailSpec ? deriveAssetThumbnailUrl(src, thumbnailSpec) : null;
  const tag = (step: number) => (manualCycle > 0 ? `m${manualCycle}_${step}` : String(step));
  const withTag = (url: string, step: number) =>
    manualCycle === 0 && step === 0 ? url : appendRetryParam(url, tag(step));

  if (thumbnailUrl) {
    return [
      { url: withTag(thumbnailUrl, 0), delayMs: 0 },
      { url: withTag(src, 0), delayMs: 0 },
      { url: appendRetryParam(thumbnailUrl, tag(1)), delayMs: 800 },
      { url: appendRetryParam(src, tag(2)), delayMs: 2200 },
    ];
  }
  return [
    { url: withTag(src, 0), delayMs: 0 },
    { url: appendRetryParam(src, tag(1)), delayMs: 800 },
    { url: appendRetryParam(src, tag(2)), delayMs: 2200 },
  ];
}

interface DramaResilientImageProps {
  readonly src: string;
  readonly alt: string;
  readonly className?: string;
  readonly thumbnailSpec?: AssetThumbnailSpec;
  readonly compact?: boolean;
  readonly onClick?: () => void;
  readonly onLoadChange?: (loaded: boolean) => void;
}

/**
 * Renders drama-ad preview images using a lightweight thumbnail when available, with automatic
 * fallback to the original `/file`, bounded backoff retries on transient network/CDN drops,
 * and an explicit manual reload + open-original recovery UI instead of a stuck broken icon.
 */
export function DramaResilientImage({
  src,
  alt,
  className,
  thumbnailSpec,
  compact = false,
  onClick,
  onLoadChange,
}: DramaResilientImageProps) {
  const { t } = useI18n();
  const [state, setState] = useState<{
    readonly src: string;
    readonly thumbnailSpec: AssetThumbnailSpec | undefined;
    readonly stepIndex: number;
    readonly manualCycle: number;
    readonly waitingDelayMs: number | null;
    readonly failed: boolean;
  }>({
    src,
    thumbnailSpec,
    stepIndex: 0,
    manualCycle: 0,
    waitingDelayMs: null,
    failed: false,
  });

  const active =
    state.src === src && state.thumbnailSpec === thumbnailSpec
      ? state
      : { src, thumbnailSpec, stepIndex: 0, manualCycle: 0, waitingDelayMs: null, failed: false };

  const attempts = useMemo(
    () => buildImageAttempts(src, thumbnailSpec, active.manualCycle),
    [src, thumbnailSpec, active.manualCycle],
  );

  useEffect(() => {
    if (active.waitingDelayMs === null) return;
    const timer = window.setTimeout(() => {
      setState((prev) =>
        prev.src !== src || prev.thumbnailSpec !== thumbnailSpec
          ? prev
          : {
              ...prev,
              stepIndex: prev.stepIndex + 1,
              waitingDelayMs: null,
              failed: false,
            },
      );
    }, active.waitingDelayMs);
    return () => window.clearTimeout(timer);
  }, [active.waitingDelayMs, src, thumbnailSpec]);

  const currentAttempt = attempts[Math.min(active.stepIndex, attempts.length - 1)];

  const handleError = () => {
    onLoadChange?.(false);
    setState((prev) => {
      const current =
        prev.src === src && prev.thumbnailSpec === thumbnailSpec
          ? prev
          : { src, thumbnailSpec, stepIndex: 0, manualCycle: 0, waitingDelayMs: null, failed: false };
      const currentAttempts = buildImageAttempts(src, thumbnailSpec, current.manualCycle);
      const nextIndex = current.stepIndex + 1;
      if (nextIndex >= currentAttempts.length) {
        return { ...current, waitingDelayMs: null, failed: true };
      }
      const nextDelay = currentAttempts[nextIndex]!.delayMs;
      if (nextDelay <= 0) {
        return { ...current, stepIndex: nextIndex, waitingDelayMs: null, failed: false };
      }
      return { ...current, waitingDelayMs: nextDelay, failed: false };
    });
  };

  const handleManualReload = () => {
    setState({
      src,
      thumbnailSpec,
      stepIndex: 0,
      manualCycle: active.manualCycle + 1,
      waitingDelayMs: null,
      failed: false,
    });
  };

  if (active.waitingDelayMs !== null) {
    return compact ? (
      <span className="od-wa-thumb-fallback" aria-label={t('Reloading image...')}>
        <RemixIcon name="loader-4-line" size={14} className="od-wa-spin" />
      </span>
    ) : (
      <div className="od-wa-stage-empty od-wa-img-fallback" role="status">
        <RemixIcon name="loader-4-line" size={20} className="od-wa-spin" />
        <div className="od-wa-stage-empty-desc">{t('Reloading image...')}</div>
      </div>
    );
  }

  if (active.failed) {
    return compact ? (
      <span
        className="od-wa-thumb-fallback"
        title={t('Image failed to load')}
        aria-label={t('Image failed to load')}
      >
        <RemixIcon name="image-line" size={14} />
      </span>
    ) : (
      <div className="od-wa-stage-empty od-wa-img-fallback" role="alert">
        <RemixIcon name="image-line" size={22} />
        <div className="od-wa-stage-empty-desc">
          {t('Image failed to load. Check your network connection or reload.')}
        </div>
        <div className="od-wa-chip-wrap">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            icon={<RemixIcon name="refresh-line" size={13} />}
            onClick={handleManualReload}
          >
            {t('Reload image')}
          </Button>
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="od-wa-dl-link"
          >
            <RemixIcon name="external-link-line" size={13} />
            <span>{t('Open image')}</span>
          </a>
        </div>
      </div>
    );
  }

  return (
    <img
      key={`${active.manualCycle}:${active.stepIndex}:${currentAttempt.url}`}
      src={currentAttempt.url}
      alt={alt}
      className={className}
      decoding="async"
      onClick={onClick}
      onLoad={() => onLoadChange?.(true)}
      onError={handleError}
    />
  );
}
