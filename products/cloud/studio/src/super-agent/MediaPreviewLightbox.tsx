import { Button } from 'open-design-ui/button';
import { StudioModal } from '../components/ui/StudioModal';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { apiPath, readPublicBase } from '../../../shared/public-base';
import { gameResourceUrl } from '../gameHostBoundary/api';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { releaseMediaElement } from '../utils/releaseMediaElement';
import { RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine, RiDownload2Line, RiErrorWarningLine, RiExternalLinkLine, RiFolderOpenLine, RiLoader4Line, RiZoomInLine, RiZoomOutLine } from 'open-design-ui/icons';

export const INLINE_AUDIO_EVENT = 'om-sa-inline-audio-play';

const LIGHTBOX_ZOOM_MIN = 0.25;
const LIGHTBOX_ZOOM_MAX = 3;
const LIGHTBOX_ZOOM_STEP = 0.25;

const PRESERVED_SERVICE_API_RE = /^\/api\/(?:opentv|design)(?:\/|$)/i;

export function normalizeMediaUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (PRESERVED_SERVICE_API_RE.test(trimmed)) {
    return gameResourceUrl(apiPath(trimmed)) || null;
  }
  const activeApiPrefix = readPublicBase()?.apiPrefix;
  if (
    activeApiPrefix
    && trimmed.startsWith(activeApiPrefix)
    && PRESERVED_SERVICE_API_RE.test(trimmed.slice(activeApiPrefix.length))
  ) {
    return gameResourceUrl(apiPath(trimmed)) || null;
  }
  return gameResourceUrl(trimmed.replace(/^\/api\//, '/motion-api/')) || null;
}

export function resolveArtifactMediaUrl(artifact: SuperAgentArtifact): string | null {
  const libraryFallback = artifact.assetId && artifact.versionId
    ? assetMediaUrl(artifact.assetId, artifact.versionId)
    : null;
  if (artifact.kind === 'asset-image') {
    return normalizeMediaUrl(artifact.previewUrl || artifact.url || libraryFallback);
  }
  if (artifact.kind === 'asset-video' || artifact.kind === 'asset-audio') {
    return normalizeMediaUrl(artifact.url || artifact.downloadUrl || libraryFallback);
  }
  return null;
}

export function isLightboxMediaArtifact(artifact: SuperAgentArtifact): boolean {
  return (
    (artifact.kind === 'asset-image' || artifact.kind === 'asset-video')
    && Boolean(resolveArtifactMediaUrl(artifact))
  );
}

export function isInlineAudioArtifact(artifact: SuperAgentArtifact): boolean {
  return artifact.kind === 'asset-audio' && Boolean(resolveArtifactMediaUrl(artifact));
}

export function formatAudioClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export type InlineAudioPlayerState = {
  ref: RefObject<HTMLAudioElement | null>;
  playing: boolean;
  time: number;
  duration: number;
  hasProgress: boolean;
  progressPct: number;
  toggle: () => Promise<void>;
  seek: (nextSeconds: number, options?: { play?: boolean }) => void;
  audioProps: {
    onPlay: () => void;
    onPause: (event: SyntheticEvent<HTMLAudioElement>) => void;
    onEnded: () => void;
    onLoadedMetadata: (event: SyntheticEvent<HTMLAudioElement>) => void;
    onDurationChange: (event: SyntheticEvent<HTMLAudioElement>) => void;
    onTimeUpdate: (event: SyntheticEvent<HTMLAudioElement>) => void;
  };
};

/**
 * Shared inline audio playback controller for Super Agent stream cards.
 * Keeps audio playback exclusive across cards and releases buffers on unmount.
 */
export function useInlineAudioPlayer(options: {
  artifactId: string;
  enabled: boolean;
  initialDuration?: number;
  autoPlay?: boolean;
  onFallbackOpen?: () => void;
  onPlaybackError?: () => void;
}): InlineAudioPlayerState {
  const { artifactId, enabled, initialDuration, autoPlay = false, onFallbackOpen, onPlaybackError } = options;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(() => (
    typeof initialDuration === 'number' && Number.isFinite(initialDuration) && initialDuration > 0
      ? initialDuration
      : 0
  ));

  useEffect(() => {
    setPlaying(false);
    setTime(0);
    setDuration(
      typeof initialDuration === 'number' && Number.isFinite(initialDuration) && initialDuration > 0
        ? initialDuration
        : 0,
    );
  }, [artifactId, enabled]);

  useEffect(() => {
    if (typeof initialDuration === 'number' && Number.isFinite(initialDuration) && initialDuration > 0) {
      setDuration(prev => (prev > 0 ? prev : initialDuration));
    }
  }, [initialDuration]);

  useEffect(() => {
    if (!enabled) return;
    const el = audioRef.current;
    const onOtherPlay = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      const target = audioRef.current ?? el;
      if (detail !== artifactId && target && !target.paused) {
        target.pause();
      }
    };
    window.addEventListener(INLINE_AUDIO_EVENT, onOtherPlay);
    return () => {
      window.removeEventListener(INLINE_AUDIO_EVENT, onOtherPlay);
      releaseMediaElement(el);
    };
  }, [artifactId, enabled]);

  useEffect(() => {
    if (!enabled || !autoPlay) return;
    const el = audioRef.current;
    if (!el) return;
    window.dispatchEvent(new CustomEvent<string>(INLINE_AUDIO_EVENT, { detail: artifactId }));
    void el.play().catch(() => {});
  }, [artifactId, autoPlay, enabled]);

  const toggle = useCallback(async () => {
    const el = audioRef.current;
    if (!enabled || !el) {
      onFallbackOpen?.();
      return;
    }
    if (!el.paused) {
      el.pause();
      return;
    }
    if (el.ended || (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - 0.02)) {
      try {
        el.currentTime = 0;
      } catch {
        /* ignore reset errors before metadata loads */
      }
      setTime(0);
    }
    window.dispatchEvent(new CustomEvent<string>(INLINE_AUDIO_EVENT, { detail: artifactId }));
    try {
      await el.play();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (onPlaybackError) {
        onPlaybackError();
      } else {
        onFallbackOpen?.();
      }
    }
  }, [artifactId, enabled, onFallbackOpen, onPlaybackError]);

  const seek = useCallback((nextSeconds: number, seekOptions?: { play?: boolean }) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(nextSeconds)) return;
    const maxTime = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    const clamped = maxTime > 0 ? Math.min(maxTime, Math.max(0, nextSeconds)) : Math.max(0, nextSeconds);
    try {
      el.currentTime = clamped;
    } catch {
      /* ignore seek errors before metadata loads */
    }
    setTime(clamped);
    if (seekOptions?.play && el.paused) {
      window.dispatchEvent(new CustomEvent<string>(INLINE_AUDIO_EVENT, { detail: artifactId }));
      void el.play().catch(() => {});
    }
  }, [artifactId, duration]);

  const syncDuration = useCallback((event: SyntheticEvent<HTMLAudioElement>) => {
    const dur = event.currentTarget.duration;
    if (Number.isFinite(dur) && dur > 0) setDuration(dur);
  }, []);

  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0;

  return {
    ref: audioRef,
    playing,
    time,
    duration,
    hasProgress: enabled && (playing || time > 0),
    progressPct,
    toggle,
    seek,
    audioProps: {
      onPlay: () => setPlaying(true),
      onPause: event => {
        setPlaying(false);
        if (event.currentTarget.ended) {
          setTime(0);
        }
      },
      onEnded: () => {
        setPlaying(false);
        setTime(0);
      },
      onLoadedMetadata: syncDuration,
      onDurationChange: syncDuration,
      onTimeUpdate: event => {
        const target = event.currentTarget;
        syncDuration(event);
        if (target.ended) {
          setTime(0);
          return;
        }
        setTime(target.currentTime);
      },
    },
  };
}

export type MediaPreviewLightboxProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  artifact: SuperAgentArtifact;
  gallery?: SuperAgentArtifact[];
  formatSubtitle: (artifact: SuperAgentArtifact) => string;
  resolveDownloadUrl: (artifact: SuperAgentArtifact) => string | undefined;
  downloadBusy?: boolean;
  onDownload: (artifact: SuperAgentArtifact) => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
  onOpenArtifactId: (artifactId: string) => void;
};

/**
 * Centered in-stream media preview dialog for images and videos.
 * Preserves the conversation layout and any active right-hand Viewer while
 * offering transparency checkerboard, zoom, gallery switching, and Viewer escalation.
 */
export function MediaPreviewLightbox({
  open,
  onOpenChange,
  artifact,
  gallery,
  formatSubtitle,
  resolveDownloadUrl,
  downloadBusy = false,
  onDownload,
  onOpenInAssets,
  onOpenArtifactId,
}: MediaPreviewLightboxProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const items = useMemo(() => {
    const valid = (gallery ?? []).filter(isLightboxMediaArtifact);
    if (valid.length === 0) return [artifact];
    return valid.some(item => item.id === artifact.id) ? valid : [artifact, ...valid];
  }, [artifact, gallery]);

  const initialIndex = useMemo(() => {
    const found = items.findIndex(item => item.id === artifact.id);
    return found >= 0 ? found : 0;
  }, [artifact.id, items]);

  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(initialIndex);
    setZoom(1);
    setFailed(false);
    setBaseSize(null);
  }, [open, initialIndex]);

  const safeIndex = Math.min(activeIndex, Math.max(0, items.length - 1));
  const activeItem = items[safeIndex] ?? artifact;
  const mediaUrl = resolveArtifactMediaUrl(activeItem);
  const isImage = activeItem.kind === 'asset-image';
  const isVideo = activeItem.kind === 'asset-video';
  const hasGalleryNav = items.length > 1;
  const subtitle = formatSubtitle(activeItem);
  const downloadUrl = resolveDownloadUrl(activeItem);

  useEffect(() => {
    setZoom(1);
    setFailed(false);
    setBaseSize(null);
  }, [activeItem.id, mediaUrl]);

  useEffect(() => {
    if (open && isVideo) {
      window.dispatchEvent(new CustomEvent<string>(INLINE_AUDIO_EVENT, { detail: `lightbox:${activeItem.id}` }));
    }
  }, [open, isVideo, activeItem.id]);

  useEffect(() => {
    const video = videoRef.current;
    if (!open || !isVideo) {
      releaseMediaElement(video);
      return;
    }
    return () => releaseMediaElement(video);
  }, [open, isVideo, activeItem.id, mediaUrl, retrySeq]);

  const stepIndex = useCallback((delta: number) => {
    if (items.length <= 1) return;
    setActiveIndex(prev => (prev + delta + items.length) % items.length);
  }, [items.length]);

  const zoomOut = useCallback(() => {
    setZoom(prev => Math.max(LIGHTBOX_ZOOM_MIN, Number((prev - LIGHTBOX_ZOOM_STEP).toFixed(2))));
  }, []);

  const zoomIn = useCallback(() => {
    setZoom(prev => Math.min(LIGHTBOX_ZOOM_MAX, Number((prev + LIGHTBOX_ZOOM_STEP).toFixed(2))));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (hasGalleryNav && event.key === 'ArrowLeft') {
        event.preventDefault();
        stepIndex(-1);
        return;
      }
      if (hasGalleryNav && event.key === 'ArrowRight') {
        event.preventDefault();
        stepIndex(1);
        return;
      }
      if (isImage && !failed) {
        if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          zoomIn();
        } else if (event.key === '-') {
          event.preventDefault();
          zoomOut();
        } else if (event.key === '0') {
          event.preventDefault();
          setZoom(1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [failed, hasGalleryNav, isImage, open, stepIndex, zoomIn, zoomOut]);

  const zoomedImgStyle = isImage && zoom !== 1
    ? baseSize
      ? {
          width: `${Math.round(baseSize.width * zoom)}px`,
          height: `${Math.round(baseSize.height * zoom)}px`,
          maxWidth: 'none',
          maxHeight: 'none',
        }
      : { transform: `scale(${zoom})` }
    : undefined;

  return (
    <StudioModal
      open={open}
      onOpenChange={onOpenChange}
      title={activeItem.title}
      labels={{ close: t('Dismiss') }}
      footer={null}
      className="om-od-modal-shell inset-0! top-0! left-0! translate-none! w-screen! h-dvh! max-w-none! max-h-none! p-0! bg-transparent! shadow-none! rounded-none! overflow-visible! [&>h2]:sr-only *:data-[odui-component=button]:hidden [&>div]:mt-0"
    >
      <div className="om-sa-lightbox-backdrop bg-transparent!" aria-hidden="true" onClick={() => onOpenChange(false)} />
      <div
        data-feedback-modal
        className="om-sa-lightbox-popup"
        aria-label={activeItem.title}
      >
        <div className="om-sa-lightbox-head">
          <div className="om-sa-lightbox-title">
            <h2 className="om-sa-lightbox-heading">{activeItem.title}</h2>
              {subtitle && (
                <span className="om-sa-lightbox-sub">
                  {subtitle}
                </span>
              )}
            </div>

            <div className="om-sa-lightbox-actions">
              {hasGalleryNav && (
                <div className="om-sa-lightbox-control-group" role="group" aria-label={t('Preview')}>
                  <Button size="xs"
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Previous preview')}
                    title={t('Previous preview')}
                    onClick={() => stepIndex(-1)}
                    icon={<RiArrowLeftSLine size={16} />}
                  />
                  <span className="om-sa-lightbox-counter" aria-live="polite">
                    {safeIndex + 1}/{items.length}
                  </span>
                  <Button size="xs"
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Next preview')}
                    title={t('Next preview')}
                    onClick={() => stepIndex(1)}
                    icon={<RiArrowRightSLine size={16} />}
                  />
                </div>
              )}

              {isImage && !failed && (
                <div className="om-sa-lightbox-control-group" role="group" aria-label={t('Zoom in')}>
                  <Button size="xs"
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Zoom out')}
                    title={t('Zoom out')}
                    disabled={zoom <= LIGHTBOX_ZOOM_MIN}
                    onClick={zoomOut}
                    icon={<RiZoomOutLine size={15} />}
                  />
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-lightbox-zoom-readout"
                    title={t('Reset zoom')}
                    aria-label={t('Reset zoom')}
                    onClick={() => setZoom(1)}
                  >
                    {Math.round(zoom * 100)}%
                  </Button>
                  <Button size="xs"
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Zoom in')}
                    title={t('Zoom in')}
                    disabled={zoom >= LIGHTBOX_ZOOM_MAX}
                    onClick={zoomIn}
                    icon={<RiZoomInLine size={15} />}
                  />
                </div>
              )}

              {downloadUrl && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn"
                  disabled={downloadBusy}
                  onClick={() => onDownload(activeItem)}
                >
                  {downloadBusy ? <RiLoader4Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiDownload2Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} />}
                  <span>{t('Download')}</span>
                </Button>
              )}

              {activeItem.assetId && onOpenInAssets && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenInAssets(activeItem.assetId!, activeItem.versionId);
                  }}
                >
                  <RiFolderOpenLine size={13} />
                  <span>{t('Open in Assets')}</span>
                </Button>
              )}

              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-btn"
                onClick={() => {
                  onOpenChange(false);
                  onOpenArtifactId(activeItem.id);
                }}
              >
                <RiExternalLinkLine size={13} />
                <span>{t('Open in Viewer')}</span>
              </Button>

              <Button size="xs"
                variant="ghost"
                className="om-sa-supporting-icon-btn"
                aria-label={t('Close preview')}
                title={t('Close preview')}
                onClick={() => onOpenChange(false)}
                icon={<RiCloseLine size={16} />}
              />
            </div>
          </div>

          <div className="om-sa-lightbox-stage" data-kind={activeItem.kind} data-zoomed={zoom !== 1 || undefined}>
            {failed || !mediaUrl ? (
              <div className="om-sa-lightbox-error" role="alert">
                <RiErrorWarningLine size={24} />
                <p>{t(isVideo ? 'Could not load video preview' : 'Could not load image preview')}</p>
                {mediaUrl && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-deliverable-btn"
                    onClick={() => {
                      setFailed(false);
                      setRetrySeq(seq => seq + 1);
                    }}
                  >
                    <span>{t('Retry')}</span>
                  </Button>
                )}
              </div>
            ) : isImage ? (
              <div className="om-sa-lightbox-image-frame motion-color-checkerboard">
                <img
                  key={`${activeItem.id}:${retrySeq}`}
                  className="om-sa-lightbox-img"
                  src={mediaUrl}
                  alt={activeItem.title}
                  style={zoomedImgStyle}
                  onLoad={event => {
                    const img = event.currentTarget;
                    if (zoom === 1 && img.clientWidth > 0 && img.clientHeight > 0) {
                      setBaseSize({ width: img.clientWidth, height: img.clientHeight });
                    }
                  }}
                  onError={() => setFailed(true)}
                />
              </div>
            ) : isVideo ? (
              <video
                key={`${activeItem.id}:${retrySeq}`}
                ref={videoRef}
                className="om-sa-lightbox-video"
                src={mediaUrl}
                controls
                autoPlay
                playsInline
                onError={() => setFailed(true)}
              />
            ) : null}
          </div>
      </div>
    </StudioModal>
  );
}
