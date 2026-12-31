import { Button } from 'open-design-ui/button';
import { StudioModal } from '../components/ui/StudioModal';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import {
  useCallback, useEffect, useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { classifyAudioKind, type AudioKind } from '../../../shared/audio-kind';
import type { SuperAgentArtifact, SuperAgentLiveMediaJob } from '../../../shared/super-agent';
import { Skeleton } from '../components/ui/Skeleton';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { ModelAssetPreview } from '../motion/ModelAssetPreview';
import { useModelThumbnail } from '../motion/modelThumbnail';
import { deterministicWaveform, resampleWaveform } from '../motion/soundPresets';
import { appendDownloadParam, formatArtifactSubDetail, safeFilenameSlug, triggerFetchDownload } from './ArtifactDeliverableCard';
import { runTrackedSupportingMediaDownload } from './superAgentDownloadTracking';
import { ParticleMatrixAudioCanvas, ParticleMatrixVisualCanvas } from './MediaLoadingParticles';
import { formatAudioClock, normalizeMediaUrl, useInlineAudioPlayer } from './MediaPreviewLightbox';
import {
  formatLiveMediaElapsed,
  formatLiveMediaStageLabel,
  isRemoteReadyLiveJob,
  normalizeDisplayLiveVisualJobs,
  resolveFrozenRemoteElapsedMs,
  resolveLiveMediaFailureReason,
} from './liveMediaPresentation';
import { isUncommittedMidTurnPilotMedia } from './imagePreviewReadiness';
import { useLiveImageThumbRetry, useSupportingAssetDownload } from './supportingMediaHooks';
import './liveMedia.css';
import { RiArrowDownSLine, RiArrowLeftSLine, RiArrowRightSLine, RiBox3Line, RiCheckboxCircleLine, RiCloseLine, RiDownload2Line, RiErrorWarningLine, RiExternalLinkLine, RiFilmLine, RiFolderOpenLine, RiImageLine, RiLoader4Line, RiPauseFill, RiPlayFill } from 'open-design-ui/icons';
export { formatLiveMediaStageLabel, resolveLiveMediaFailureReason };

export type SupportingModalityFilter = 'all' | 'image' | '3d' | 'video' | 'audio';

export type ClampedVisualLayout = {
  ratio: number;
  fit: 'cover' | 'contain';
};

type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

const MIN_VISUAL_RATIO = 2 / 3;
const MAX_VISUAL_RATIO = 16 / 9;
const EXTREME_MIN_RATIO = 0.5;
const EXTREME_MAX_RATIO = 2.2;
const MIN_RAIL_CARD_WIDTH = 114;
const RAIL_MEDIA_HEIGHT_WIDE = 164;
const RAIL_MEDIA_HEIGHT_COMPACT = 148;
const COLLAPSED_AUDIO_LIMIT = 4;
const FILTER_BAR_MIN_TOTAL = 6;
const WAVEFORM_BARS = 20;

export function clampSupportingVisualRatio(
  width?: number,
  height?: number,
  kind?: SuperAgentArtifact['kind'],
  transparent?: boolean,
): ClampedVisualLayout {
  if (kind === 'asset-3d') {
    return { ratio: 1, fit: 'contain' };
  }
  const validDims = Boolean(
    typeof width === 'number' && Number.isFinite(width) && width > 0
    && typeof height === 'number' && Number.isFinite(height) && height > 0,
  );
  if (!validDims) {
    return {
      ratio: kind === 'asset-video' ? 16 / 9 : 4 / 3,
      fit: transparent ? 'contain' : 'cover',
    };
  }
  const raw = width! / height!;
  const ratio = Math.min(MAX_VISUAL_RATIO, Math.max(MIN_VISUAL_RATIO, raw));
  const isExtreme = raw < EXTREME_MIN_RATIO || raw > EXTREME_MAX_RATIO;
  return {
    ratio,
    fit: transparent || isExtreme ? 'contain' : 'cover',
  };
}

export function formatSupportingAudioClock(seconds: number, subSecondMode = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) return subSecondMode ? '0.0s' : '0:00';
  if (subSecondMode) {
    return `${Math.max(0, seconds).toFixed(1)}s`;
  }
  return formatAudioClock(seconds);
}

function useLiveMediaElapsedMs(startedAt: number | undefined, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || !startedAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active, startedAt]);
  if (!active || !startedAt) return 0;
  return Math.max(0, now - startedAt);
}

function formatCompactFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCompactTriangles(triangles?: number): string {
  if (typeof triangles !== 'number' || !Number.isFinite(triangles) || triangles <= 0) return '';
  if (triangles < 1000) return `${Math.round(triangles)}`;
  return `${(triangles / 1000).toFixed(triangles >= 100_000 ? 0 : 1)}k`;
}

function downloadExtFor(kind: SuperAgentArtifact['kind']): string {
  if (kind === 'asset-video') return 'mp4';
  if (kind === 'asset-audio') return 'mp3';
  if (kind === 'asset-3d') return 'glb';
  return 'png';
}

function inferAudioKindFromCapability(capabilityId?: string): AudioKind | undefined {
  if (!capabilityId) return undefined;
  if (capabilityId === 'music') return 'music';
  if (capabilityId === 'sound-effects') return 'sfx';
  if (capabilityId === 'speech') return 'speech';
  return undefined;
}

function resolveArtifactAudioKind(artifact: SuperAgentArtifact): AudioKind {
  if (artifact.audioKind) return artifact.audioKind;
  return classifyAudioKind(artifact.subtitle, undefined, 'generated');
}

function audioKindLabelKey(kind?: AudioKind): string | null {
  if (kind === 'music') return 'BGM';
  if (kind === 'sfx') return 'SFX';
  if (kind === 'speech') return 'Voiceover';
  return null;
}

function isVisualSupportingAsset(artifact: SuperAgentArtifact): boolean {
  return artifact.kind === 'asset-image' || artifact.kind === 'asset-3d' || artifact.kind === 'asset-video';
}

function modalityOf(artifact: SuperAgentArtifact): Exclude<SupportingModalityFilter, 'all'> {
  if (artifact.kind === 'asset-3d') return '3d';
  if (artifact.kind === 'asset-video') return 'video';
  if (artifact.kind === 'asset-audio') return 'audio';
  return 'image';
}

function visualBadgeSpec(modality: 'image' | '3d' | 'video', t: TranslateFn): { icon: string; label: string } {
  if (modality === '3d') return { icon: 'box-3-line', label: '3D' };
  if (modality === 'video') return { icon: 'film-line', label: t('Video') };
  return { icon: 'image-line', label: t('Image') };
}

type HorizontalVisualRailProps = {
  itemCount: number;
  layoutKey: string;
  resetScrollKey?: string;
  children: (mediaHeight: number) => ReactNode;
};

function HorizontalVisualRail({
  itemCount,
  layoutKey,
  resetScrollKey,
  children,
}: HorizontalVisualRailProps) {
  const { t } = useI18n();
  const [railMediaHeight, setRailMediaHeight] = useState(RAIL_MEDIA_HEIGHT_COMPACT);
  const [railScrollState, setRailScrollState] = useState<{ canLeft: boolean; canRight: boolean }>({
    canLeft: false,
    canRight: false,
  });
  const railHostRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

  const syncRailScroll = useCallback(() => {
    const el = railRef.current;
    if (!el) {
      setRailScrollState(prev => (prev.canLeft || prev.canRight ? { canLeft: false, canRight: false } : prev));
      return;
    }
    const canLeft = el.scrollLeft > 4;
    const canRight = el.scrollWidth - el.scrollLeft - el.clientWidth > 4;
    setRailScrollState(prev => (prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }));
  }, []);

  useEffect(() => {
    const host = railHostRef.current;
    if (!host) return;
    const syncSize = () => {
      const nextH = host.clientWidth >= 480 ? RAIL_MEDIA_HEIGHT_WIDE : RAIL_MEDIA_HEIGHT_COMPACT;
      setRailMediaHeight(prev => (prev === nextH ? prev : nextH));
      syncRailScroll();
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncSize);
    observer.observe(host);
    if (railRef.current) observer.observe(railRef.current);
    return () => observer.disconnect();
  }, [syncRailScroll, itemCount]);

  useEffect(() => {
    syncRailScroll();
  }, [syncRailScroll, itemCount, layoutKey, railMediaHeight]);

  useEffect(() => {
    if (resetScrollKey === undefined) return;
    if (railRef.current) {
      railRef.current.scrollLeft = 0;
      syncRailScroll();
    }
  }, [resetScrollKey, syncRailScroll]);

  const scrollRail = useCallback((direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const step = Math.max(200, Math.round(el.clientWidth * 0.78));
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: direction * step, behavior: reduced ? 'auto' : 'smooth' });
    } else {
      el.scrollLeft += direction * step;
    }
    syncRailScroll();
  }, [syncRailScroll]);

  return (
    <div
      ref={railHostRef}
      className="om-sa-visual-rail-wrap"
      style={{ '--om-sa-rail-media-h': `${railMediaHeight}px` } as CSSProperties}
    >
      <div
        ref={railRef}
        className="om-sa-visual-rail"
        onScroll={syncRailScroll}
      >
        {children(railMediaHeight)}
      </div>

      {railScrollState.canLeft && (
        <>
          <div className="om-sa-rail-fade om-sa-rail-fade--left" aria-hidden="true" />
          <Button size="xs"
            variant="ghost"
            className="om-sa-rail-nav om-sa-rail-nav--prev"
            aria-label={t('Scroll left')}
            title={t('Scroll left')}
            onClick={() => scrollRail(-1)}
            icon={<RiArrowLeftSLine size={16} />}
          />
        </>
      )}

      {railScrollState.canRight && (
        <>
          <div className="om-sa-rail-fade om-sa-rail-fade--right" aria-hidden="true" />
          <Button size="xs"
            variant="ghost"
            className="om-sa-rail-nav om-sa-rail-nav--next"
            aria-label={t('Scroll right')}
            title={t('Scroll right')}
            onClick={() => scrollRail(1)}
            icon={<RiArrowRightSLine size={16} />}
          />
        </>
      )}
    </div>
  );
}

type VisualAssetCardProps = {
  artifact: SuperAgentArtifact;
  mediaHeight: number;
  measuredDim?: { width: number; height: number };
  livePendingFallback?: boolean;
  onMeasureDim?: (id: string, width: number, height: number) => void;
  onPreview: (artifact: SuperAgentArtifact) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

function VisualAssetCard({
  artifact,
  mediaHeight,
  measuredDim,
  livePendingFallback = false,
  onMeasureDim,
  onPreview,
  onNotify,
  onOpenInAssets,
}: VisualAssetCardProps) {
  const { t } = useI18n();
  const [imgLoaded, setImgLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [thumbRetryCount, setThumbRetryCount] = useState(0);
  const [nearViewport, setNearViewport] = useState(() => typeof IntersectionObserver === 'undefined');
  const cardRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const prevPosterRef = useRef<string | undefined>(undefined);

  const is3d = artifact.kind === 'asset-3d';
  const isVideo = artifact.kind === 'asset-video';
  const isImage = artifact.kind === 'asset-image';
  const resolvedUrl = normalizeMediaUrl(artifact.url) ?? undefined;
  const rawMediaDownloadUrl = artifact.downloadUrl || (artifact.url ? appendDownloadParam(artifact.url) : undefined);
  const mediaDownloadUrl = rawMediaDownloadUrl ? (normalizeMediaUrl(rawMediaDownloadUrl) ?? undefined) : undefined;
  const { downloadBusy, handleDownload } = useSupportingAssetDownload(
    artifact, mediaDownloadUrl, downloadExtFor(artifact.kind), onNotify, { area: 'chat_action_card' },
  );

  useEffect(() => {
    if (!is3d || nearViewport) return;
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [is3d, nearViewport]);

  const { thumbnailUrl: modelThumbUrl, loading: modelThumbLoading } = useModelThumbnail(
    is3d ? resolvedUrl : undefined,
    is3d && nearViewport,
  );

  const width = artifact.width ?? measuredDim?.width;
  const height = artifact.height ?? measuredDim?.height;
  const { ratio, fit } = clampSupportingVisualRatio(width, height, artifact.kind, artifact.transparent);
  const cardWidth = Math.max(MIN_RAIL_CARD_WIDTH, Math.round(mediaHeight * ratio));

  const modelDetail = formatArtifactSubDetail((artifact.subtitle ?? '').trim(), t);
  const sizeLabel = formatCompactFileSize(artifact.sizeBytes);
  const dimsLabel = !is3d && width && height ? `${Math.round(width)}×${Math.round(height)}` : '';

  const modelMetaText = is3d
    ? [
        sizeLabel,
        artifact.animationCount && artifact.animationCount > 0 ? t('Animated') : '',
      ].filter(Boolean).join(' · ')
    : '';

  const tooltipText = [
    artifact.title,
    dimsLabel,
    is3d ? sizeLabel : '',
    modelDetail,
  ].filter(Boolean).join(' · ');

  const rawPosterSrc = isImage
    ? resolvedUrl
    : (is3d && !modelThumbLoading && !modelThumbUrl ? (normalizeMediaUrl(artifact.previewUrl) ?? undefined) : undefined);

  const posterSrc = !thumbFailed ? rawPosterSrc : undefined;

  useLayoutEffect(() => {
    const srcChanged = prevPosterRef.current !== rawPosterSrc;
    prevPosterRef.current = rawPosterSrc;
    if (srcChanged) {
      setThumbFailed(false);
      setThumbRetryCount(0);
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setImgLoaded(true);
      if (isImage && !artifact.width && !artifact.height) {
        onMeasureDim?.(artifact.id, img.naturalWidth, img.naturalHeight);
      }
    } else if (srcChanged) {
      setImgLoaded(false);
    }
  }, [artifact.height, artifact.id, artifact.width, isImage, onMeasureDim, posterSrc, rawPosterSrc]);

  const handleRetryLiveThumb = useCallback(() => {
    setThumbRetryCount(count => count + 1);
    setThumbFailed(false);
    setImgLoaded(false);
  }, []);
  const retryingLiveThumb = useLiveImageThumbRetry({
    enabled: livePendingFallback,
    isImage,
    thumbFailed,
    rawPosterSrc,
    retryCount: thumbRetryCount,
    onRetry: handleRetryLiveThumb,
  });

  const visualModality: 'image' | '3d' | 'video' = is3d ? '3d' : isVideo ? 'video' : 'image';
  const badge = visualBadgeSpec(visualModality, t);

  const cardStyle: CSSProperties = { width: `${cardWidth}px` };
  const mediaStyle: CSSProperties = { height: `${mediaHeight}px` };

  return (
    <div
      ref={cardRef}
      className="om-sa-visual-card"
      data-kind={artifact.kind}
      data-live-state="completed"
      style={cardStyle}
    >
      <Button
        variant="plain"
        type="button"
        className="om-sa-visual-card-trigger"
        aria-label={`${t('Preview')}: ${artifact.title}`}
        title={tooltipText}
        onClick={() => onPreview(artifact)}
      >
        <div
          className={`om-sa-visual-card-media${is3d ? ' motion-asset-stage' : ''}`}
          data-fit={fit}
          data-transparent={artifact.transparent || undefined}
          style={mediaStyle}
        >
          {is3d ? (
            <div className="om-sa-visual-3d-stage">
              <span className="om-sa-visual-3d-grid" aria-hidden="true" />
              {modelThumbUrl ? (
                <img
                  className="om-sa-visual-card-img om-sa-visual-3d-render"
                  src={modelThumbUrl}
                  alt={artifact.title}
                  data-loaded="true"
                />
              ) : posterSrc ? (
                <>
                  {!imgLoaded && <Skeleton className="om-sa-visual-skeleton" />}
                  <img
                    ref={imgRef}
                    className="om-sa-visual-card-img"
                    src={posterSrc}
                    alt={artifact.title}
                    loading="lazy"
                    decoding="async"
                    data-loaded={imgLoaded || undefined}
                    onLoad={() => setImgLoaded(true)}
                    onError={() => {
                      setThumbFailed(true);
                      setImgLoaded(true);
                    }}
                  />
                </>
              ) : (
                <span
                  className="om-sa-visual-3d-emblem"
                  data-loading={modelThumbLoading || undefined}
                  aria-hidden="true"
                >
                  <RiBox3Line size={26} />
                </span>
              )}
            </div>
          ) : posterSrc ? (
            <>
              {!imgLoaded && <Skeleton className="om-sa-visual-skeleton" />}
              <img
                key={`${posterSrc}:${thumbRetryCount}`}
                ref={imgRef}
                className={`om-sa-visual-card-img${artifact.transparent ? ' motion-color-checkerboard' : ''}`}
                src={posterSrc}
                alt={artifact.title}
                loading="lazy"
                decoding="async"
                data-loaded={imgLoaded || undefined}
                onLoad={event => {
                  setImgLoaded(true);
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  if (isImage && !artifact.width && !artifact.height && naturalWidth > 0 && naturalHeight > 0) {
                    onMeasureDim?.(artifact.id, naturalWidth, naturalHeight);
                  }
                }}
                onError={() => {
                  setThumbFailed(true);
                  setImgLoaded(true);
                }}
              />
            </>
          ) : retryingLiveThumb ? (
            <Skeleton className="om-sa-visual-skeleton" />
          ) : isVideo && resolvedUrl ? (
            <>
              <div className="om-sa-visual-video-frame">
                <VideoFrameThumbnail src={resolvedUrl} fallbackLabel={t('Video')} />
              </div>
              <span className="om-sa-visual-video-play" aria-hidden="true">
                <RiPlayFill size={16} />
              </span>
              {typeof artifact.durationSec === 'number' && artifact.durationSec > 0 && (
                <span className="om-sa-visual-duration-badge">
                  {formatSupportingAudioClock(artifact.durationSec, artifact.durationSec < 1)}
                </span>
              )}
            </>
          ) : (
            <div className="om-sa-visual-fallback" aria-hidden="true">
              {isVideo ? <RiFilmLine size={22} /> : <RiImageLine size={22} />}
            </div>
          )}

          <span className="om-sa-visual-type-badge" data-modality={visualModality} aria-hidden="true">
            <RemixIcon name={badge.icon} size={11} />
            <span>{badge.label}</span>
          </span>
        </div>

        <div className="om-sa-visual-card-foot">
          <strong className="om-sa-visual-card-title">{artifact.title}</strong>
          {modelMetaText && <small className="om-sa-visual-card-meta">{modelMetaText}</small>}
        </div>
      </Button>

      {(mediaDownloadUrl || (artifact.assetId && onOpenInAssets)) && (
        <div className="om-sa-visual-card-actions" role="group" aria-label={t('Artifact actions')}>
          {mediaDownloadUrl && (
            <Button size="xs"
              variant="ghost"
              className="om-sa-visual-action-btn"
              aria-label={t('Download')}
              title={t('Download')}
              disabled={downloadBusy}
              onClick={() => void handleDownload()}
              icon={
                (downloadBusy ? <RiLoader4Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiDownload2Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} />)
              }
            />
          )}
          {artifact.assetId && onOpenInAssets && (
            <Button size="xs"
              variant="ghost"
              className="om-sa-visual-action-btn"
              aria-label={t('Open in Assets')}
              title={t('Open in Assets')}
              onClick={() => onOpenInAssets(artifact.assetId!, artifact.versionId)}
              icon={<RiFolderOpenLine size={13} />}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LiveVisualJobCard({
  job,
  mediaHeight,
  studioId: _studioId,
}: {
  job: SuperAgentLiveMediaJob;
  mediaHeight: number;
  studioId?: string;
}) {
  const { t } = useI18n();
  const isRemoteReady = isRemoteReadyLiveJob(job);
  const isActiveLoading = (job.state === 'queued' || job.state === 'running') && !isRemoteReady;
  const liveElapsedMs = useLiveMediaElapsedMs(job.startedAt, isActiveLoading);
  const frozenElapsedMs = isRemoteReady ? resolveFrozenRemoteElapsedMs(job) : undefined;
  const hasRealProgress = isActiveLoading && typeof job.progress === 'number' && job.progress > 0 && job.progress < 100;
  const stageText = formatLiveMediaStageLabel(t, job, false);
  const failureReason = resolveLiveMediaFailureReason(t, job);
  const visualModality: 'image' | '3d' | 'video' =
    job.modality === '3d' ? '3d' : job.modality === 'video' ? 'video' : 'image';
  const badge = visualBadgeSpec(visualModality, t);
  const ratio = visualModality === 'video' ? 16 / 9 : 1;
  const cardWidth = Math.max(MIN_RAIL_CARD_WIDTH, Math.round(mediaHeight * ratio));

  return (
    <div
      className="om-sa-visual-card om-sa-visual-card--live"
      data-kind={visualModality === '3d' ? 'asset-3d' : visualModality === 'video' ? 'asset-video' : 'asset-image'}
      data-live-state={job.state}
      data-live-stage={job.stage || undefined}
      data-loading-scheme={isActiveLoading ? 'particles' : undefined}
      data-superseded={job.superseded || undefined}
      style={{ width: `${cardWidth}px` }}
    >
      <div
        className="om-sa-visual-card-media"
        data-live-state={job.state}
        data-live-stage={job.stage || undefined}
        style={{ height: `${mediaHeight}px` }}
      >
        {isActiveLoading ? (
          <>
            <ParticleMatrixVisualCanvas />
            <span className="om-sa-particles-stage-shimmer">
              <span className="om-sa-live-visual-stage-text" title={stageText}>{stageText}</span>
            </span>
          </>
        ) : (
          <div
            className="om-sa-live-visual-stage"
            data-modality={visualModality}
            data-live-state={job.state}
            data-live-stage={job.stage || undefined}
          >
            {visualModality === '3d' && <span className="om-sa-visual-3d-grid" aria-hidden="true" />}
            <span
              className="om-sa-live-visual-emblem"
              data-live-state={job.state}
              data-live-stage={job.stage || undefined}
              aria-hidden="true"
            >
              <RemixIcon
                name={
                  job.state === 'failed'
                    ? 'error-warning-line'
                    : isRemoteReady
                      ? 'checkbox-circle-line'
                      : badge.icon
                }
                size={22}
              />
            </span>
            <span
              className="om-sa-live-visual-stage-row"
              data-live-state={job.state}
              data-live-stage={job.stage || undefined}
            >
              <span className="om-sa-live-visual-stage-text" title={stageText}>{stageText}</span>
            </span>
            {failureReason && (
              <span className="om-sa-live-visual-error" title={failureReason}>
                {failureReason}
              </span>
            )}
          </div>
        )}

        <span className="om-sa-visual-type-badge" data-modality={visualModality} aria-hidden="true">
          <RemixIcon name={badge.icon} size={11} />
          <span>{badge.label}</span>
        </span>

        {isActiveLoading ? (
          <span
            className={hasRealProgress ? 'om-sa-live-visual-metric om-sa-live-media-percent' : 'om-sa-live-visual-metric om-sa-live-media-timer'}
          >
            {hasRealProgress ? `${job.progress}%` : formatLiveMediaElapsed(liveElapsedMs)}
          </span>
        ) : frozenElapsedMs !== undefined ? (
          <span className="om-sa-live-visual-metric om-sa-live-media-timer">
            {formatLiveMediaElapsed(frozenElapsedMs)}
          </span>
        ) : null}

        {hasRealProgress && (
          <span className="om-sa-live-media-progress" aria-hidden="true">
            <span
              className="om-sa-live-media-progress-bar"
              style={{ width: `${job.progress}%` }}
            />
          </span>
        )}
      </div>

      <div className="om-sa-visual-card-foot">
        <strong className="om-sa-visual-card-title">{job.title}</strong>
      </div>
    </div>
  );
}

type AudioAssetRowProps = {
  artifact: SuperAgentArtifact;
  autoPlay?: boolean;
  hideActions?: boolean;
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

function AudioAssetRow({
  artifact,
  autoPlay = false,
  hideActions = false,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
}: AudioAssetRowProps) {
  const { t } = useI18n();
  const [downloadBusy, setDownloadBusy] = useState(false);

  const resolvedUrl = normalizeMediaUrl(artifact.url) ?? undefined;
  const rawMediaDownloadUrl = artifact.downloadUrl || (artifact.url ? appendDownloadParam(artifact.url) : undefined);
  const mediaDownloadUrl = rawMediaDownloadUrl ? (normalizeMediaUrl(rawMediaDownloadUrl) ?? undefined) : undefined;
  const audioKind = resolveArtifactAudioKind(artifact);
  const kindKey = audioKindLabelKey(audioKind);
  const modelDetail = formatArtifactSubDetail((artifact.subtitle ?? '').trim(), t);
  const tooltipText = [artifact.title, kindKey ? t(kindKey) : '', modelDetail].filter(Boolean).join(' · ');

  const waveformBars = useMemo(() => {
    if (artifact.waveform?.length) {
      return resampleWaveform(artifact.waveform, WAVEFORM_BARS);
    }
    return deterministicWaveform(artifact.id, WAVEFORM_BARS);
  }, [artifact.id, artifact.waveform]);

  const audio = useInlineAudioPlayer({
    artifactId: artifact.id,
    enabled: Boolean(resolvedUrl),
    initialDuration: artifact.durationSec,
    autoPlay,
    onFallbackOpen: () => onOpenArtifactId(artifact.id),
  });

  const handleSeek = (event: MouseEvent<HTMLButtonElement>) => {
    const el = audio.ref.current;
    if (!el || !resolvedUrl) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const frac = rect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : audio.duration;
    if (dur > 0) {
      audio.seek(frac * dur, { play: true });
    } else if (el.paused) {
      void audio.toggle();
    }
  };

  const handleDownload = async () => {
    if (!mediaDownloadUrl || downloadBusy) return;
    await runTrackedSupportingMediaDownload({ artifact, url: mediaDownloadUrl, fallbackFilename: `${safeFilenameSlug(artifact.title, artifact.id)}.mp3`, area: 'chat_action_card', optionValue: 'asset_audio', workType: 'other', triggerDownload: triggerFetchDownload, setBusy: setDownloadBusy, onNotify, t });
  };

  const effectiveDuration = audio.duration > 0 ? audio.duration : (artifact.durationSec ?? 0);
  const subSecond = effectiveDuration > 0 && effectiveDuration < 1;
  const progressFrac = effectiveDuration > 0 ? Math.min(1, Math.max(0, audio.time / effectiveDuration)) : 0;
  const isActiveProgress = audio.playing || (audio.time > 0 && effectiveDuration > 0 && audio.time < effectiveDuration - 0.02);
  const timeText = isActiveProgress
    ? (effectiveDuration > 0
      ? `${formatSupportingAudioClock(audio.time, subSecond)} / ${formatSupportingAudioClock(effectiveDuration, subSecond)}`
      : formatSupportingAudioClock(audio.time, subSecond))
    : effectiveDuration > 0
      ? formatSupportingAudioClock(effectiveDuration, subSecond)
      : '';

  return (
    <div
      className="om-sa-audio-row"
      data-kind="asset-audio"
      data-live-state="completed"
      data-audio-kind={audioKind}
      data-playing={audio.playing || undefined}
    >
      {resolvedUrl && (
        <audio
          ref={audio.ref}
          src={resolvedUrl}
          preload="metadata"
          {...audio.audioProps}
        />
      )}

      <Button
        variant="plain"
        type="button"
        className="om-sa-audio-play-btn"
        aria-label={audio.playing ? `${t('Pause')}: ${artifact.title}` : `${t('Play')}: ${artifact.title}`}
        aria-pressed={audio.playing}
        onClick={() => void audio.toggle()}
      >
        {audio.playing ? <RiPauseFill size={13} className={!audio.playing ? 'om-sa-audio-play-glyph' : undefined} /> : <RiPlayFill size={13} className={!audio.playing ? 'om-sa-audio-play-glyph' : undefined} />}
      </Button>

      <Button
        variant="plain"
        type="button"
        className="om-sa-audio-main"
        title={tooltipText}
        onClick={() => void audio.toggle()}
      >
        <strong className="om-sa-audio-title">{artifact.title}</strong>
        {kindKey && <span className="om-sa-audio-kind">{t(kindKey)}</span>}
      </Button>

      <Button
        variant="plain"
        type="button"
        className="om-sa-audio-wave-btn"
        aria-label={t('Seek audio')}
        onClick={handleSeek}
      >
        <svg viewBox="0 0 60 18" width="54" height="18" aria-hidden="true">
          {waveformBars.map((level, index) => {
            const barH = Math.max(3, Math.round((level / 100) * 16));
            const y = Math.round((18 - barH) / 2);
            const x = index * 3;
            const played = isActiveProgress && (index + 0.5) / waveformBars.length <= progressFrac;
            return (
              <rect
                key={index}
                x={x}
                y={y}
                width={2}
                height={barH}
                rx={1}
                className={played ? 'om-sa-audio-bar-played' : 'om-sa-audio-bar-rest'}
              />
            );
          })}
        </svg>
      </Button>

      {timeText && <span className="om-sa-audio-time">{timeText}</span>}

      {!hideActions && (mediaDownloadUrl || (artifact.assetId && onOpenInAssets)) && (
        <div className="om-sa-audio-actions" role="group" aria-label={t('Artifact actions')}>
          {mediaDownloadUrl && (
            <Button size="xs"
              variant="ghost"
              className="om-sa-audio-icon-btn"
              aria-label={t('Download')}
              title={t('Download')}
              disabled={downloadBusy}
              onClick={() => void handleDownload()}
              icon={
                (downloadBusy ? <RiLoader4Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiDownload2Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} />)
              }
            />
          )}
          {artifact.assetId && onOpenInAssets && (
            <Button size="xs"
              variant="ghost"
              className="om-sa-audio-icon-btn"
              aria-label={t('Open in Assets')}
              title={t('Open in Assets')}
              onClick={() => onOpenInAssets(artifact.assetId!, artifact.versionId)}
              icon={<RiFolderOpenLine size={13} />}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LiveAudioJobRow({ job, studioId: _studioId }: { job: SuperAgentLiveMediaJob; studioId?: string }) {
  const { t } = useI18n();
  const isRemoteReady = isRemoteReadyLiveJob(job);
  const isActiveLoading = (job.state === 'queued' || job.state === 'running') && !isRemoteReady;
  const liveElapsedMs = useLiveMediaElapsedMs(job.startedAt, isActiveLoading);
  const frozenElapsedMs = isRemoteReady ? resolveFrozenRemoteElapsedMs(job) : undefined;
  const hasRealProgress = isActiveLoading && typeof job.progress === 'number' && job.progress > 0 && job.progress < 100;
  const stageText = formatLiveMediaStageLabel(t, job, false);
  const failureReason = resolveLiveMediaFailureReason(t, job);
  const kindKey = audioKindLabelKey(inferAudioKindFromCapability(job.capabilityId));

  return (
    <div
      className="om-sa-audio-row om-sa-audio-row--live"
      data-kind="asset-audio"
      data-live-state={job.state}
      data-live-stage={job.stage || undefined}
      data-loading-scheme={isActiveLoading ? 'particles' : undefined}
      data-superseded={job.superseded || undefined}
    >
      {isActiveLoading && <ParticleMatrixAudioCanvas />}

      <span
        className="om-sa-live-audio-icon"
        data-live-state={job.state}
        data-live-stage={job.stage || undefined}
        aria-hidden="true"
      >
        {isActiveLoading ? <RiLoader4Line size={13} className={isActiveLoading ? 'om-sa-spin' : undefined} /> : isRemoteReady ? <RiCheckboxCircleLine size={13} className={isActiveLoading ? 'om-sa-spin' : undefined} /> : <RiErrorWarningLine size={13} className={isActiveLoading ? 'om-sa-spin' : undefined} />}
      </span>

      <div className={failureReason ? 'om-sa-live-audio-main om-sa-live-audio-main--with-error' : 'om-sa-live-audio-main'}>
        {failureReason ? (
          <>
            <div className="om-sa-live-audio-heading">
              <strong className="om-sa-audio-title">{job.title}</strong>
              {kindKey && <span className="om-sa-audio-kind">{t(kindKey)}</span>}
            </div>
            <span className="om-sa-live-audio-error" title={failureReason}>
              {failureReason}
            </span>
          </>
        ) : (
          <>
            <strong className="om-sa-audio-title">{job.title}</strong>
            {kindKey && <span className="om-sa-audio-kind">{t(kindKey)}</span>}
          </>
        )}
      </div>

      <span
        className="om-sa-live-audio-stage"
        data-live-state={job.state}
        data-live-stage={job.stage || undefined}
        title={failureReason ? `${stageText}: ${failureReason}` : stageText}
      >
        {stageText}
      </span>

      {isActiveLoading ? (
        <span className={hasRealProgress ? 'om-sa-live-media-percent' : 'om-sa-live-media-timer'}>
          {hasRealProgress ? `${job.progress}%` : formatLiveMediaElapsed(liveElapsedMs)}
        </span>
      ) : frozenElapsedMs !== undefined ? (
        <span className="om-sa-live-media-timer">
          {formatLiveMediaElapsed(frozenElapsedMs)}
        </span>
      ) : null}

      {hasRealProgress && (
        <span className="om-sa-live-media-progress om-sa-live-media-progress--thin" aria-hidden="true">
          <span
            className="om-sa-live-media-progress-bar"
            style={{ width: `${job.progress}%` }}
          />
        </span>
      )}
    </div>
  );
}

export type SupportingAssetLightboxProps = {
  artifact: SuperAgentArtifact | null;
  siblings: SuperAgentArtifact[];
  measuredDims?: Record<string, { width: number; height: number }>;
  onSelectSibling: (artifactId: string) => void;
  onClose: () => void;
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

export function SupportingAssetLightbox({
  artifact,
  siblings,
  measuredDims = {},
  onSelectSibling,
  onClose,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
}: SupportingAssetLightboxProps) {
  const { t } = useI18n();
  const resolvedUrl = normalizeMediaUrl(artifact?.url) ?? undefined;
  const rawMediaDownloadUrl = artifact?.downloadUrl || (artifact?.url ? appendDownloadParam(artifact.url) : undefined);
  const mediaDownloadUrl = rawMediaDownloadUrl ? (normalizeMediaUrl(rawMediaDownloadUrl) ?? undefined) : undefined;
  const { downloadBusy, handleDownload } = useSupportingAssetDownload(
    artifact, mediaDownloadUrl, artifact ? downloadExtFor(artifact.kind) : 'png', onNotify, { area: 'modal' },
  );

  const currentIdx = artifact ? siblings.findIndex(item => item.id === artifact.id) : -1;
  const hasNav = siblings.length > 1 && currentIdx >= 0;

  const goPrev = useCallback(() => {
    if (!hasNav) return;
    const prevIdx = (currentIdx - 1 + siblings.length) % siblings.length;
    onSelectSibling(siblings[prevIdx].id);
  }, [currentIdx, hasNav, onSelectSibling, siblings]);

  const goNext = useCallback(() => {
    if (!hasNav) return;
    const nextIdx = (currentIdx + 1) % siblings.length;
    onSelectSibling(siblings[nextIdx].id);
  }, [currentIdx, hasNav, onSelectSibling, siblings]);

  useEffect(() => {
    if (!artifact || !hasNav) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [artifact, goNext, goPrev, hasNav]);

  if (!artifact) return null;

  const measured = measuredDims[artifact.id];
  const w = artifact.width ?? measured?.width;
  const h = artifact.height ?? measured?.height;
  const modelDetail = formatArtifactSubDetail((artifact.subtitle ?? '').trim(), t);
  const metaParts: string[] = [];
  if (artifact.kind !== 'asset-3d' && artifact.kind !== 'asset-audio' && w && h) {
    metaParts.push(`${Math.round(w)} × ${Math.round(h)}`);
  }
  if (artifact.kind === 'asset-3d') {
    const size = formatCompactFileSize(artifact.sizeBytes);
    if (size) metaParts.push(size);
    const tris = formatCompactTriangles(artifact.triangleCount);
    if (tris) metaParts.push(t('{count} tris', { count: tris }));
    if (artifact.animationCount && artifact.animationCount > 0) metaParts.push(t('Animated'));
  } else if (artifact.kind === 'asset-audio') {
    const audioKindKey = audioKindLabelKey(resolveArtifactAudioKind(artifact));
    if (audioKindKey) metaParts.push(t(audioKindKey));
    if (typeof artifact.durationSec === 'number' && artifact.durationSec > 0) {
      metaParts.push(formatSupportingAudioClock(artifact.durationSec, artifact.durationSec < 1));
    }
  } else if (artifact.kind === 'asset-video' && typeof artifact.durationSec === 'number' && artifact.durationSec > 0) {
    metaParts.push(formatSupportingAudioClock(artifact.durationSec, artifact.durationSec < 1));
  }
  if (modelDetail) metaParts.push(modelDetail);
  const metaLine = metaParts.join(' · ');

  return (
    <StudioModal
      open
      title={artifact.title}
      labels={{ close: t('Dismiss') }}
      footer={null}
      className="om-od-modal-shell inset-0! top-0! left-0! translate-none! w-screen! h-dvh! max-w-none! max-h-none! p-0! bg-transparent! shadow-none! rounded-none! overflow-visible! [&>h2]:sr-only *:data-[odui-component=button]:hidden [&>div]:mt-0"
      onOpenChange={open => { if (!open) onClose(); }}
    >
      <div className="om-sa-lightbox-backdrop bg-transparent!" aria-hidden="true" onClick={onClose} />
      <div
        data-feedback-modal
        className={`om-sa-lightbox-popup${artifact.kind === 'asset-3d' ? ' om-sa-lightbox-popup--3d' : artifact.kind === 'asset-audio' ? ' om-sa-lightbox-popup--audio' : ''}`}
        aria-label={artifact.title}
      >
        <div className="om-sa-lightbox-head">
          <div className="om-sa-lightbox-title">
            <div className="om-sa-lightbox-title-row">
              <h2 className="om-sa-lightbox-heading">{artifact.title}</h2>
            </div>
              {metaLine && <span className="om-sa-lightbox-sub">{metaLine}</span>}
            </div>
            <div className="om-sa-lightbox-actions">
              {hasNav && (
                <div className="om-sa-lightbox-nav" role="group" aria-label={t('Preview')}>
                  <Button size="xs"
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Previous')}
                    title={t('Previous')}
                    onClick={goPrev}
                    icon={<RiArrowLeftSLine size={16} />}
                  />
                  <span className="om-sa-lightbox-counter">
                    {currentIdx + 1} / {siblings.length}
                  </span>
                  <Button size="xs"
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Next')}
                    title={t('Next')}
                    onClick={goNext}
                    icon={<RiArrowRightSLine size={16} />}
                  />
                </div>
              )}
              {mediaDownloadUrl && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn"
                  disabled={downloadBusy}
                  onClick={() => void handleDownload()}
                >
                  {downloadBusy ? <RiLoader4Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiDownload2Line size={13} className={downloadBusy ? 'om-sa-deliverable-spin' : undefined} />}
                  <span>{t('Download')}</span>
                </Button>
              )}
              {artifact.assetId && onOpenInAssets && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn"
                  onClick={() => {
                    onClose();
                    onOpenInAssets(artifact.assetId!, artifact.versionId);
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
                  onClose();
                  onOpenArtifactId(artifact.id);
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
                onClick={onClose}
                icon={<RiCloseLine size={16} />}
              />
            </div>
          </div>

          <div
            className={`om-sa-lightbox-stage${artifact.kind === 'asset-3d' ? ' om-sa-lightbox-stage--3d' : artifact.kind === 'asset-audio' ? ' om-sa-lightbox-stage--audio' : ''}`}
          >
            {artifact.kind === 'asset-3d' && resolvedUrl ? (
              <ModelAssetPreview
                src={resolvedUrl}
                title={artifact.title}
                animation={artifact.animation}
                active
              />
            ) : artifact.kind === 'asset-audio' ? (
              <AudioAssetRow
                key={artifact.id}
                artifact={artifact}
                autoPlay
                hideActions
                onOpenArtifactId={id => {
                  onClose();
                  onOpenArtifactId(id);
                }}
                onNotify={onNotify}
                onOpenInAssets={onOpenInAssets}
              />
            ) : artifact.kind === 'asset-video' && resolvedUrl ? (
              <video
                key={artifact.id}
                className="om-sa-lightbox-video"
                src={resolvedUrl}
                controls
                autoPlay
                playsInline
              />
            ) : (
              <img
                key={artifact.id}
                className={`om-sa-lightbox-img${artifact.transparent ? ' motion-color-checkerboard' : ''}`}
                src={resolvedUrl}
                alt={artifact.title}
              />
            )}
          </div>
      </div>
    </StudioModal>
  );
}

type ModalityFilterBucket = Exclude<SupportingModalityFilter, 'all'>;

type ModalityFilterTab = {
  id: ModalityFilterBucket;
  label: string;
  count: number;
};

function modalityOfLiveJob(job: SuperAgentLiveMediaJob): ModalityFilterBucket {
  if (job.modality === '3d') return '3d';
  if (job.modality === 'video') return 'video';
  if (job.modality === 'audio') return 'audio';
  return 'image';
}

function useSupportingMediaFilters<T>(
  items: readonly T[],
  getModality: (item: T) => ModalityFilterBucket,
  t: TranslateFn,
) {
  const [activeFilter, setActiveFilter] = useState<SupportingModalityFilter>('all');

  const counts = useMemo(() => {
    let image = 0;
    let model3d = 0;
    let video = 0;
    let audio = 0;
    for (const item of items) {
      const m = getModality(item);
      if (m === 'image') image += 1;
      else if (m === '3d') model3d += 1;
      else if (m === 'video') video += 1;
      else audio += 1;
    }
    return { image, '3d': model3d, video, audio };
  }, [getModality, items]);

  const filterTabs = useMemo<ModalityFilterTab[]>(() => {
    const nonEmpty: ModalityFilterTab[] = [];
    if (counts.image > 0) nonEmpty.push({ id: 'image', label: t('Images'), count: counts.image });
    if (counts['3d'] > 0) nonEmpty.push({ id: '3d', label: '3D', count: counts['3d'] });
    if (counts.video > 0) nonEmpty.push({ id: 'video', label: t('Videos'), count: counts.video });
    if (counts.audio > 0) nonEmpty.push({ id: 'audio', label: t('Audio'), count: counts.audio });
    return nonEmpty;
  }, [counts, t]);

  const showFilterBar = items.length >= FILTER_BAR_MIN_TOTAL && filterTabs.length >= 2;

  useEffect(() => {
    if (activeFilter !== 'all' && !filterTabs.some(tab => tab.id === activeFilter)) {
      setActiveFilter('all');
    }
  }, [activeFilter, filterTabs]);

  const isFiltered = activeFilter !== 'all';
  const filteredItems = useMemo(
    () => (isFiltered ? items.filter(item => getModality(item) === activeFilter) : items),
    [activeFilter, getModality, isFiltered, items],
  );

  return {
    activeFilter,
    setActiveFilter,
    filterTabs,
    showFilterBar,
    isFiltered,
    filteredItems,
  };
}

function useFoldedAudioList<T>(audioItems: readonly T[], isFiltered: boolean) {
  const [audioExpanded, setAudioExpanded] = useState(false);
  const canFoldAudio = !isFiltered && audioItems.length > COLLAPSED_AUDIO_LIMIT;
  const hiddenAudioCount = canFoldAudio ? audioItems.length - COLLAPSED_AUDIO_LIMIT : 0;
  const visibleAudio = canFoldAudio && !audioExpanded
    ? audioItems.slice(0, COLLAPSED_AUDIO_LIMIT)
    : audioItems;
  const audioScrollable = (audioExpanded && canFoldAudio) || (isFiltered && audioItems.length > COLLAPSED_AUDIO_LIMIT);

  return {
    audioExpanded,
    toggleAudioExpanded: useCallback(() => setAudioExpanded(prev => !prev), []),
    canFoldAudio,
    hiddenAudioCount,
    visibleAudio,
    audioScrollable,
  };
}

function ModalityFilterBar({
  activeFilter,
  tabs,
  onSelect,
}: {
  activeFilter: SupportingModalityFilter;
  tabs: readonly ModalityFilterTab[];
  onSelect: (filter: SupportingModalityFilter) => void;
}) {
  const { t } = useI18n();
  return (
    <Tabs
      variant="text"
      size="sm"
      value={activeFilter}
      onValueChange={value => onSelect(value as SupportingModalityFilter)}
      className="gap-0"
    >
      <TabsList className="om-sa-supporting-filters" aria-label={t('Filter supporting assets')}>
        <TabsTrigger
          value="all"
          className="om-sa-supporting-filter-pill"
          data-active={activeFilter === 'all' ? 'true' : undefined}
        >
          <span>{t('All')}</span>
        </TabsTrigger>
        {tabs.map(tab => (
          <TabsTrigger
            key={tab.id}
            value={tab.id}
            className="om-sa-supporting-filter-pill"
            data-active={activeFilter === tab.id ? 'true' : undefined}
          >
            <span>{tab.label}</span>
            <span className="om-sa-supporting-filter-count">{tab.count}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function AudioFoldToggle({
  expanded,
  hiddenCount,
  onToggle,
}: {
  expanded: boolean;
  hiddenCount: number;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  return (
    <Button
      variant="plain"
      type="button"
      className="om-sa-supporting-expand-btn"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <span>
        {expanded
          ? t('Collapse')
          : t('Show {count} more audio', { count: hiddenCount })}
      </span>
      <RiArrowDownSLine size={14} className={expanded ? 'om-sa-chevron-up' : undefined} />
    </Button>
  );
}

export type SupportingAssetsSectionProps = {
  assets: SuperAgentArtifact[];
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

/**
 * Tiered supporting-assets gallery below a primary project deliverable:
 * - Visual assets (images, 3D models, videos) sit in a single-row horizontal filmstrip
 *   with uniform stage height, clamped real aspect ratios, real offscreen 3D GLB snapshots,
 *   and left/right scroll buttons (never hijacking vertical conversation scrolling).
 * - Audio tracks stack below as compact inline waveform rows with folding for large sets.
 */
export function SupportingAssetsSection({
  assets,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
}: SupportingAssetsSectionProps) {
  const { t } = useI18n();
  const [measuredDims, setMeasuredDims] = useState<Record<string, { width: number; height: number }>>({});

  const {
    activeFilter,
    setActiveFilter,
    filterTabs,
    showFilterBar,
    isFiltered,
    filteredItems: filteredAssets,
  } = useSupportingMediaFilters(assets, modalityOf, t);

  const visibleVisual = useMemo(
    () => filteredAssets.filter(isVisualSupportingAsset),
    [filteredAssets],
  );

  const filteredAudio = useMemo(
    () => filteredAssets.filter(asset => asset.kind === 'asset-audio'),
    [filteredAssets],
  );

  const {
    audioExpanded,
    toggleAudioExpanded,
    canFoldAudio,
    hiddenAudioCount,
    visibleAudio,
    audioScrollable,
  } = useFoldedAudioList(filteredAudio, isFiltered);

  const handleMeasureDim = useCallback((id: string, width: number, height: number) => {
    setMeasuredDims(prev => {
      const existing = prev[id];
      if (existing && existing.width === width && existing.height === height) return prev;
      return { ...prev, [id]: { width, height } };
    });
  }, []);

  const dimsLayoutKey = useMemo(
    () => `${activeFilter}:${visibleVisual.length}:${Object.keys(measuredDims).length}`,
    [activeFilter, measuredDims, visibleVisual.length],
  );

  if (!assets.length) return null;

  return (
    <div
      className="om-sa-supporting-assets"
      role="region"
      aria-label={t('Supporting assets ({count})', { count: assets.length })}
    >
      <div className="om-sa-supporting-head">
        <div className="om-sa-supporting-head-row">
          <span className="om-sa-supporting-title">
            {t('Supporting assets ({count})', { count: assets.length })}
          </span>
        </div>

        {showFilterBar && (
          <ModalityFilterBar activeFilter={activeFilter} tabs={filterTabs} onSelect={setActiveFilter} />
        )}
      </div>

      <div className="om-sa-supporting-body">
        {visibleVisual.length > 0 && (
          <HorizontalVisualRail
            itemCount={visibleVisual.length}
            layoutKey={dimsLayoutKey}
            resetScrollKey={activeFilter}
          >
            {mediaHeight => visibleVisual.map(asset => (
              <VisualAssetCard
                key={asset.id}
                artifact={asset}
                mediaHeight={mediaHeight}
                measuredDim={measuredDims[asset.id]}
                onMeasureDim={handleMeasureDim}
                onPreview={asset => onOpenArtifactId(asset.id)}
                onNotify={onNotify}
                onOpenInAssets={onOpenInAssets}
              />
            ))}
          </HorizontalVisualRail>
        )}

        {visibleAudio.length > 0 && (
          <div className="om-sa-audio-section">
            <div
              className="om-sa-audio-list"
              data-scrollable={audioScrollable ? 'true' : undefined}
            >
              {visibleAudio.map(asset => (
                <AudioAssetRow
                  key={asset.id}
                  artifact={asset}
                  onOpenArtifactId={onOpenArtifactId}
                  onNotify={onNotify}
                  onOpenInAssets={onOpenInAssets}
                />
              ))}
            </div>

            {canFoldAudio && (
              <AudioFoldToggle
                expanded={audioExpanded}
                hiddenCount={hiddenAudioCount}
                onToggle={toggleAudioExpanded}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function liveJobPriorityRank(job: SuperAgentLiveMediaJob): number {
  if (isRemoteReadyLiveJob(job)) return 1;
  if (job.state === 'running' || job.state === 'queued') return 0;
  if (job.state === 'failed' && !job.superseded) return 2;
  if (job.state === 'completed') return 3;
  return 4; // superseded failure at the trailing edge
}

function orderLiveJobsActiveFirst(jobs: readonly SuperAgentLiveMediaJob[]): SuperAgentLiveMediaJob[] {
  return jobs
    .map((job, idx) => ({ job, idx, rank: liveJobPriorityRank(job) }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.rank === 3) {
        // Completed assets: newest right next to active/ready cards, older assets flow smoothly rightward.
        const aTime = a.job.finishedAt ?? a.job.updatedAt ?? a.job.startedAt;
        const bTime = b.job.finishedAt ?? b.job.updatedAt ?? b.job.startedAt;
        if (bTime !== aTime) return bTime - aTime;
      }
      return a.idx - b.idx;
    })
    .map(entry => entry.job);
}

function resolveArtifactForLiveJob(
  job: SuperAgentLiveMediaJob,
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact {
  const linked = artifacts.find(a =>
    (job.artifactId && a.id === job.artifactId)
    || (job.assetId && a.assetId === job.assetId && (!job.versionId || !a.versionId || a.versionId === job.versionId)),
  );
  if (linked) {
    return {
      ...linked,
      title: linked.title || job.title,
    };
  }
  const kind: SuperAgentArtifact['kind'] =
    job.modality === '3d'
      ? 'asset-3d'
      : job.modality === 'video'
        ? 'asset-video'
        : job.modality === 'audio'
          ? 'asset-audio'
          : 'asset-image';
  const canonicalUrl = job.assetId && job.versionId
    ? assetMediaUrl(job.assetId, job.versionId)
    : job.previewUrl;
  const fallbackPoster = job.modality === '3d'
    ? (job.previewUrl && !/\.glb(?:[?#]|$)/i.test(job.previewUrl) ? job.previewUrl : undefined)
    : job.previewUrl;
  const audioKind = job.modality === 'audio' ? inferAudioKindFromCapability(job.capabilityId) : undefined;
  return {
    id: job.artifactId || job.id,
    kind,
    title: job.title,
    ...(job.assetId ? { assetId: job.assetId } : {}),
    ...(job.versionId ? { versionId: job.versionId } : {}),
    ...(canonicalUrl ? { url: canonicalUrl } : {}),
    ...(fallbackPoster ? { previewUrl: fallbackPoster } : {}),
    ...(audioKind ? { audioKind } : {}),
    createdAt: job.startedAt,
    updatedAt: job.updatedAt,
  };
}

export type LiveMediaShelfProps = {
  jobs: readonly SuperAgentLiveMediaJob[];
  artifacts: readonly SuperAgentArtifact[];
  studioId?: string;
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

/**
 * Live in-progress media shelf aligned with SupportingAssetsSection:
 * - Visual assets render in a single-row horizontal rail with active generating cards
 *   pinned on the far left and completed assets flowing right with left/right scroll buttons.
 * - Audio assets stack cleanly below as compact waveform rows (active rows pinned at top).
 */
export function LiveMediaShelf({
  jobs,
  artifacts,
  studioId,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
}: LiveMediaShelfProps) {
  const { t } = useI18n();
  const [lightboxAssetId, setLightboxAssetId] = useState<string | null>(null);
  const [measuredDims, setMeasuredDims] = useState<Record<string, { width: number; height: number }>>({});

  const {
    activeFilter,
    setActiveFilter,
    filterTabs,
    showFilterBar,
    isFiltered,
    filteredItems: filteredJobs,
  } = useSupportingMediaFilters(jobs, modalityOfLiveJob, t);

  const completedArtifactByJobId = useMemo(() => {
    const map = new Map<string, SuperAgentArtifact>();
    for (const job of jobs) {
      if (job.state === 'completed') {
        map.set(job.id, resolveArtifactForLiveJob(job, artifacts));
      }
    }
    return map;
  }, [artifacts, jobs]);

  const orderedVisualJobs = useMemo(
    () => orderLiveJobsActiveFirst(normalizeDisplayLiveVisualJobs(filteredJobs, completedArtifactByJobId)),
    [completedArtifactByJobId, filteredJobs],
  );
  const orderedAudioJobs = useMemo(
    () => orderLiveJobsActiveFirst(filteredJobs.filter(job => job.modality === 'audio')),
    [filteredJobs],
  );

  const {
    audioExpanded,
    toggleAudioExpanded,
    canFoldAudio,
    hiddenAudioCount,
    visibleAudio: visibleAudioJobs,
    audioScrollable,
  } = useFoldedAudioList(orderedAudioJobs, isFiltered);

  const activeVisualIdsKey = useMemo(
    () => orderedVisualJobs
      .filter(job => (job.state === 'running' || job.state === 'queued') && !isRemoteReadyLiveJob(job))
      .map(job => job.id)
      .join(','),
    [orderedVisualJobs],
  );

  const handleMeasureDim = useCallback((id: string, width: number, height: number) => {
    setMeasuredDims(prev => {
      const existing = prev[id];
      if (existing && existing.width === width && existing.height === height) return prev;
      return { ...prev, [id]: { width, height } };
    });
  }, []);

  const handlePreviewVisual = useCallback((artifact: SuperAgentArtifact) => {
    if (artifact.url) {
      setLightboxAssetId(artifact.id);
      return;
    }
    onOpenArtifactId(artifact.id);
  }, [onOpenArtifactId]);

  const completedVisualArtifacts = useMemo(() => {
    const list: SuperAgentArtifact[] = [];
    for (const job of orderedVisualJobs) {
      if (job.state === 'completed') {
        const art = completedArtifactByJobId.get(job.id);
        if (art && !isUncommittedMidTurnPilotMedia(art, true)) list.push(art);
      }
    }
    return list;
  }, [completedArtifactByJobId, orderedVisualJobs]);

  const lightboxAsset = useMemo(
    () => (lightboxAssetId ? completedVisualArtifacts.find(item => item.id === lightboxAssetId) ?? null : null),
    [completedVisualArtifacts, lightboxAssetId],
  );

  const lightboxSiblings = useMemo(() => {
    if (!lightboxAsset) return [];
    return completedVisualArtifacts.filter(item => item.kind === lightboxAsset.kind && Boolean(item.url));
  }, [completedVisualArtifacts, lightboxAsset]);

  const layoutKey = useMemo(
    () => `${activeFilter}:${orderedVisualJobs.map(j => `${j.id}:${j.state}:${j.stage ?? ''}`).join('|')}:${Object.keys(measuredDims).length}`,
    [activeFilter, measuredDims, orderedVisualJobs],
  );

  if (!jobs.length) return null;

  return (
    <div
      className="om-sa-live-media-shelf"
      role="region"
      aria-label={t('Live media generation')}
    >
      {showFilterBar && (
        <ModalityFilterBar activeFilter={activeFilter} tabs={filterTabs} onSelect={setActiveFilter} />
      )}

      {orderedVisualJobs.length > 0 && (
        <HorizontalVisualRail
          itemCount={orderedVisualJobs.length}
          layoutKey={layoutKey}
          resetScrollKey={`${activeFilter}|${activeVisualIdsKey}`}
        >
          {mediaHeight => orderedVisualJobs.map(job => {
            if (job.state === 'completed') {
              const art = completedArtifactByJobId.get(job.id);
              if (art) {
                return (
                  <VisualAssetCard
                    key={job.id}
                    artifact={art}
                    mediaHeight={mediaHeight}
                    measuredDim={measuredDims[art.id]}
                    livePendingFallback
                    onMeasureDim={handleMeasureDim}
                    onPreview={handlePreviewVisual}
                    onNotify={onNotify}
                    onOpenInAssets={onOpenInAssets}
                  />
                );
              }
            }
            return <LiveVisualJobCard key={job.id} job={job} mediaHeight={mediaHeight} studioId={studioId} />;
          })}
        </HorizontalVisualRail>
      )}

      {visibleAudioJobs.length > 0 && (
        <div className="om-sa-audio-section">
          <div
            className="om-sa-audio-list"
            data-scrollable={audioScrollable ? 'true' : undefined}
          >
            {visibleAudioJobs.map(job => {
              if (job.state === 'completed') {
                const art = completedArtifactByJobId.get(job.id);
                if (art) {
                  return (
                    <AudioAssetRow
                      key={job.id}
                      artifact={art}
                      onOpenArtifactId={onOpenArtifactId}
                      onNotify={onNotify}
                      onOpenInAssets={onOpenInAssets}
                    />
                  );
                }
              }
              return <LiveAudioJobRow key={job.id} job={job} studioId={studioId} />;
            })}
          </div>

          {canFoldAudio && (
            <AudioFoldToggle
              expanded={audioExpanded}
              hiddenCount={hiddenAudioCount}
              onToggle={toggleAudioExpanded}
            />
          )}
        </div>
      )}

      <SupportingAssetLightbox
        artifact={lightboxAsset}
        siblings={lightboxSiblings}
        measuredDims={measuredDims}
        onSelectSibling={setLightboxAssetId}
        onClose={() => setLightboxAssetId(null)}
        onOpenArtifactId={onOpenArtifactId}
        onNotify={onNotify}
        onOpenInAssets={onOpenInAssets}
      />
    </div>
  );
}
