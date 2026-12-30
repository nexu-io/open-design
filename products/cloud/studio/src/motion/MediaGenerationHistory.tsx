import './assets.css';
import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  assetImagePreviewUrl,
  assetMediaUrl,
  assetSourceLabel,
  assetVersion,
  DEFAULT_GALLERY_THUMBNAIL_SPEC,
  LARGE_GALLERY_THUMBNAIL_SPEC,
  type AssetReference,
  type AssetThumbnailSpec,
  type LibraryAsset,
} from '../../../shared/asset-library';
import type { GenerationJob, Model } from '../../../shared/gateway';
import { useI18n } from '../i18n/I18n';
import {
  DEFAULT_VIRTUALIZE_THRESHOLD,
  packJustifiedGenerationRows,
  resolveGenerationRowHeight,
  useVirtualContainerMetrics,
  useVirtualRows,
  useWindowViewportHeight,
} from '../hooks/useVirtualGridRows';
import { createMenuHandle, Menu, MenuItem, MenuRadioGroup, MenuRadioItem, SharedMenuRoot, SharedMenuTrigger } from '../components/ui/Menu';
import { Popover } from '../components/ui/Popover';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { MediaDurationBadge } from '../components/sidebar/MediaDurationBadge';
import { AssetHoverVideo } from './AssetHoverVideo';
import { AssetGenerationPlaceholder } from './AssetGenerationPlaceholder';
import { hasSavedGeneration } from './assetTasks';
import { GallerySearchField } from './GalleryFilters';
import type { useAssetBrowser } from './AssetBrowser';
import { reportSignInClick } from './pageTracking';
import { navigateToHostedLogin } from './accountLogin';
import { buildLoginUrl } from './AccountSettings';
import {
  dayKey,
  formatAspectTag,
  formatDayHeading,
  formatDurationShort,
  formatJobParameterSpecs,
  formatJobTime,
  formatResolutionTag,
  modelDisplayLabel,
  parseRatioString,
  resolveLayoutAspect,
} from './generationLabels';
import { RiArrowDownSLine, RiArrowLeftLine, RiArrowRightLine, RiClapperboardLine, RiCloseLine, RiDownload2Line, RiEqualizerLine, RiErrorWarningLine, RiFilmLine, RiFilter3Line, RiHistoryLine, RiImageLine, RiLoader4Line, RiLockLine, RiLoginBoxLine, RiMoreFill, RiRefreshLine, RiSearchLine } from 'open-design-ui/icons';

type FeedDensity = 'compact' | 'large';
type DateFilter = 'all' | 'today' | '7d' | '30d';
type RatioFilter = 'all' | '1:1' | '16:9' | '9:16' | '3:4';

function matchesRatioFilter(aspect: number, filter: RatioFilter): boolean {
  if (filter === 'all') return true;
  if (filter === '1:1') return aspect >= 0.9 && aspect <= 1.12;
  if (filter === '16:9') return aspect > 1.45;
  if (filter === '9:16') return aspect < 0.68;
  if (filter === '3:4') return aspect >= 0.68 && aspect < 0.9;
  return true;
}

function matchesDateFilter(timestamp: number, filter: DateFilter): boolean {
  if (filter === 'all') return true;
  const now = new Date();
  if (filter === 'today') {
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return timestamp >= startOfToday;
  }
  const days = filter === '7d' ? 7 : 30;
  return timestamp >= Date.now() - days * 86_400_000;
}

export type StreamItem =
  | { kind: 'job'; key: string; job: GenerationJob; timestamp: number }
  | { kind: 'asset'; key: string; asset: LibraryAsset; timestamp: number; jobId?: string };

type VirtualGenRow =
  | { kind: 'heading'; key: string; label: string; isFirstGroup: boolean }
  | { kind: 'cards'; key: string; items: readonly StreamItem[]; estimatedHeight: number; isLastRow: boolean };

const GEN_FLOW_GAP = 10;
const GEN_VIDEO_CAPTION_HEIGHT = 46;

/** One aspect ratio per asset: the value the card publishes as `--ar` and the row packer consumes. */
export function resolveAssetAspect(asset: LibraryAsset): number {
  const version = assetVersion(asset);
  return resolveLayoutAspect({
    width: version?.width,
    height: version?.height,
    parameters: version?.parameters,
    modality: asset.modality,
  });
}

function modelDefaultAspect(job: GenerationJob, models?: readonly Model[]): number | undefined {
  const matched = models?.find(m => m.id === job.model.id || m.modelId === job.model.modelId);
  const candidates: unknown[] = [
    matched?.defaults?.ratio,
    matched?.defaults?.aspect_ratio,
    matched?.defaults?.size,
    matched?.defaults?.image_size,
  ];
  const opts = matched?.nativeOptions;
  if (opts && typeof opts === 'object') {
    const rec = opts as Record<string, unknown>;
    const ratios = rec.ratios as Record<string, unknown> | undefined;
    const sizes = rec.sizes as Record<string, unknown> | undefined;
    const profiles = rec.imageProfiles as Record<string, unknown> | undefined;
    const defProfile = profiles?.default as Record<string, unknown> | undefined;
    candidates.push(defProfile?.aspect_ratio, ratios?.default, sizes?.default);
  }
  for (const raw of candidates) {
    const parsed = parseRatioString(raw);
    if (parsed) return parsed;
  }
  return undefined;
}

function recentOutputAspect(job: GenerationJob, assetsById: Map<string, LibraryAsset>): number | undefined {
  let modalityFallback: number | undefined;
  for (const asset of assetsById.values()) {
    if (asset.modality !== job.modality) continue;
    const version = assetVersion(asset);
    if (!version?.width || !version?.height) continue;
    const ratio = version.width / version.height;
    if (version.model === job.model.id) return ratio;
    if (modalityFallback === undefined) modalityFallback = ratio;
  }
  return modalityFallback;
}

/** One aspect ratio per pending job, matching explicit params, reference, model default, or recent sibling output. */
export function resolveJobAspect(
  job: GenerationJob,
  assetsById: Map<string, LibraryAsset>,
  models?: readonly Model[],
): number {
  const reference = job.library?.references?.[0];
  const refAsset = reference ? assetsById.get(reference.assetId) : undefined;
  const refVersion = refAsset ? assetVersion(refAsset, reference?.versionId) : undefined;
  const fallbackRatio = (refVersion?.width && refVersion?.height ? refVersion.width / refVersion.height : undefined)
    ?? modelDefaultAspect(job, models)
    ?? recentOutputAspect(job, assetsById)
    ?? (job.modality === 'image' ? 3 / 2 : undefined);
  return resolveLayoutAspect({
    parameters: job.parameters,
    fallbackRatio,
    modality: job.modality,
  });
}

/** The aspect ratio a stream row packs against, shared with the card that renders it. */
export function resolveStreamItemAspect(
  item: StreamItem,
  assetsById: Map<string, LibraryAsset>,
  models?: readonly Model[],
): number {
  if (item.kind === 'asset') return resolveAssetAspect(item.asset);
  return resolveJobAspect(item.job, assetsById, models);
}

const SKELETON_ASPECTS = [1, 1.77, 0.56, 1.33, 1, 0.75];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

function formatDimensions(width?: number, height?: number) {
  return width && height ? `${width} × ${height}` : undefined;
}

// The gallery lives inside a layout containment boundary below the stage toolbar.
function showGenerationPreview(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  dialog.showModal();
  return () => dialog.close();
}

function GenerationLightbox({
  assets,
  activeId,
  models,
  onSelectId,
  onClose,
  onReusePrompt,
  onUseReference,
  onUseFirstFrame,
  onContinueFromLastFrame,
  extendingAssetId,
  onOpenDetail,
  onDownload,
}: {
  assets: LibraryAsset[];
  activeId: string;
  models?: readonly Model[];
  onSelectId: (id: string) => void;
  onClose: () => void;
  onReusePrompt: (prompt: string) => void;
  onUseReference?: (item: { reference: AssetReference; name: string }) => void;
  onUseFirstFrame?: (item: { reference: AssetReference; name: string }) => void;
  onContinueFromLastFrame?: (asset: LibraryAsset, versionId: string) => void | Promise<void>;
  extendingAssetId?: string | null;
  onOpenDetail: (asset: LibraryAsset, versionId: string) => void;
  onDownload?: () => void;
}) {
  const { t } = useI18n();
  const [zoomed, setZoomed] = useState(false);
  const downloadRef = useRef<HTMLAnchorElement>(null);
  const index = assets.findIndex(item => item.id === activeId);
  const asset = index >= 0 ? assets[index] : undefined;
  const [selectedVersionId, setSelectedVersionId] = useState(asset?.currentVersionId ?? '');
  const version = asset && (assetVersion(asset, selectedVersionId) ?? assetVersion(asset));

  useEffect(() => {
    setZoomed(false);
    setSelectedVersionId(asset?.currentVersionId ?? '');
  }, [asset?.id, asset?.currentVersionId]);

  useEffect(() => {
    if (!asset) return;
    const onKey = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (event.key === 'ArrowLeft' && index > 0) { event.preventDefault(); onSelectId(assets[index - 1].id); }
      else if (event.key === 'ArrowRight' && index >= 0 && index < assets.length - 1) { event.preventDefault(); onSelectId(assets[index + 1].id); }
      else if ((event.key === 'd' || event.key === 'D') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        downloadRef.current?.click();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asset, index, assets, onSelectId]);

  if (!asset || !version) return null;
  const src = assetMediaUrl(asset.id, version.id);
  const transparent = asset.modality === 'image' && version.parameters?.background === 'transparent';
  const promptText = version.prompt?.trim();
  const dims = formatDimensions(version.width, version.height);
  const modelName = modelDisplayLabel(models, version.model);
  const versionNum = asset.versions.findIndex(item => item.id === version.id) + 1;
  const orderedVersions = [...asset.versions].reverse();

  return (
    <dialog
      ref={showGenerationPreview}
      className="om-gen-lightbox"
      onCancel={event => { event.preventDefault(); onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-label={asset.name}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="om-gen-lightbox-shell">
        <header className="om-gen-lightbox-header">
          <div className="om-gen-lightbox-title">
            <strong>{asset.name}</strong>
            <span className="om-muted">
              {modelName || t(assetSourceLabel(version.source))}
              {asset.versions.length > 1 ? ` · V${versionNum}` : ''}
              {dims ? ` · ${dims}` : ''}
              {assets.length > 1 ? ` · ${index + 1} / ${assets.length}` : ''}
            </span>
          </div>
          <div className="om-asset-actions">
            {asset.modality === 'image' && (
              <Button variant="plain" className="om-button" onClick={() => setZoomed(value => !value)}>
                <RiSearchLine size={15} />
                {t(zoomed ? 'Fit to screen' : 'Zoom 100%')}
              </Button>
            )}
            <a ref={downloadRef} className="om-button" href={`${src}?download=1`} download={version.filename || asset.name} onClick={() => onDownload?.()}>
              <RiDownload2Line size={15} />
              {t('Download')}
            </a>
            <Button variant="plain" className="om-button" onClick={() => { onClose(); onOpenDetail(asset, version.id); }}>
              <RiHistoryLine size={15} />
              {t('Asset details')}
            </Button>
            <Button variant="plain" className="om-button" aria-label={t('Close')} onClick={onClose}>
              <RiCloseLine size={17} />
            </Button>
          </div>
        </header>

        <div className="om-gen-lightbox-stage" data-zoomed={zoomed || undefined}>
          {index > 0 && (
            <Button variant="plain" className="om-button om-gen-lightbox-nav" data-side="prev" aria-label={t('Previous')} onClick={() => onSelectId(assets[index - 1].id)}>
              <RiArrowLeftLine size={18} />
            </Button>
          )}
          {asset.modality === 'video' ? (
            <video key={src} src={src} controls autoPlay playsInline className="om-gen-lightbox-video" />
          ) : (
            <img
              key={src}
              src={src}
              alt={asset.name}
              className={`om-gen-lightbox-image${transparent ? ' motion-color-checkerboard' : ''}`}
              onClick={() => setZoomed(value => !value)}
            />
          )}
          {index < assets.length - 1 && (
            <Button variant="plain" className="om-button om-gen-lightbox-nav" data-side="next" aria-label={t('Next')} onClick={() => onSelectId(assets[index + 1].id)}>
              <RiArrowRightLine size={18} />
            </Button>
          )}
        </div>

        <footer className="om-gen-lightbox-footer">
          <div className="om-gen-lightbox-meta">
            {promptText ? <p>{promptText}</p> : <p className="om-muted">{asset.name}</p>}
            {orderedVersions.length > 1 && (
              <div className="om-asset-version-list om-gen-lightbox-versions" role="group" aria-label={t('Version')}>
                {orderedVersions.map(item => {
                  const num = asset.versions.findIndex(v => v.id === item.id) + 1;
                  return (
                    <Button key={item.id} variant="plain" className="om-gen-action-pill" aria-pressed={item.id === version.id} onClick={() => setSelectedVersionId(item.id)}>
                      V{num}
                    </Button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="om-asset-actions">
            {promptText && (
              <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => { onReusePrompt(promptText); onClose(); }}>
                <RiRefreshLine size={15} />
                {t('Reuse prompt')}
              </Button>
            )}
            {asset.modality === 'image' && onUseReference && (
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto"
                onClick={() => { onUseReference({ reference: { assetId: asset.id, versionId: version.id }, name: asset.name }); onClose(); }}
              >
                <RiImageLine size={15} />
                {t('Use as reference')}
              </Button>
            )}
            {asset.modality === 'image' && onUseFirstFrame && (
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto"
                data-primary
                onClick={() => { onUseFirstFrame({ reference: { assetId: asset.id, versionId: version.id }, name: asset.name }); onClose(); }}
              >
                <RiFilmLine size={15} />
                {t('Use as first frame')}
              </Button>
            )}
            {asset.modality === 'video' && onContinueFromLastFrame && (
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto"
                data-primary
                disabled={extendingAssetId === asset.id}
                onClick={() => { void Promise.resolve(onContinueFromLastFrame(asset, version.id)).then(() => onClose()); }}
              >
                {extendingAssetId === asset.id ? <RiLoader4Line size={15} className={extendingAssetId === asset.id ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiClapperboardLine size={15} className={extendingAssetId === asset.id ? 'animate-spin motion-reduce:animate-none' : undefined} />}
                {t(extendingAssetId === asset.id ? 'Extracting last frame…' : 'Continue from last frame')}
              </Button>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}

function GridDensityGlyph({ density }: { density: FeedDensity }) {
  if (density === 'large') {
    return (
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="2" y="2" width="10" height="10" rx="2" />
      </svg>
    );
  }
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
      <rect x="1.5" y="1.5" width="2.8" height="2.8" rx="0.7" />
      <rect x="5.6" y="1.5" width="2.8" height="2.8" rx="0.7" />
      <rect x="9.7" y="1.5" width="2.8" height="2.8" rx="0.7" />
      <rect x="1.5" y="5.6" width="2.8" height="2.8" rx="0.7" />
      <rect x="5.6" y="5.6" width="2.8" height="2.8" rx="0.7" />
      <rect x="9.7" y="5.6" width="2.8" height="2.8" rx="0.7" />
      <rect x="1.5" y="9.7" width="2.8" height="2.8" rx="0.7" />
      <rect x="5.6" y="9.7" width="2.8" height="2.8" rx="0.7" />
      <rect x="9.7" y="9.7" width="2.8" height="2.8" rx="0.7" />
    </svg>
  );
}

/**
 * Modality-native "Generations" feed for Image & Video editors:
 * - Justified equal-height rows grouped by day so every aspect ratio (9:16, 1:1, 16:9, 21:9)
 *   renders intact without cropping or pillarboxes.
 * - Image: pure borderless visual wall with hover-only solid top-right actions & 1-line prompt.
 * - Video: taller justified rows with fixed 40px director's caption bar, human model labels,
 *   250ms-debounced silent hover preview, and Cinema Lightbox with unclipped native controls.
 * - True in-place unblur transition: session jobs stay on the exact `job:id` card node as they
 *   complete, transitioning from blurred placeholder to sharp finished media without layout jump.
 */
export function MediaGenerationHistory({
  modality,
  browser,
  active,
  models,
  placeholderJobs,
  hasReturnedJob = false,
  emptyContent,
  blankCanvas = false,
  alwaysShowHeader = false,
  onOpenDetail,
  onReusePrompt,
  onUseReference,
  onUseFirstFrame,
  onContinueFromLastFrame,
  extendingAssetId,
  onCancelJob,
  onViewJob,
  onRetrySave,
  onResumeJob,
  onRetryJob,
  onDismissJob,
  onDownload,
}: {
  modality: 'image' | 'video';
  browser: ReturnType<typeof useAssetBrowser>;
  active: boolean;
  models?: readonly Model[];
  placeholderJobs: GenerationJob[];
  hasReturnedJob?: boolean;
  emptyContent?: React.ReactNode;
  blankCanvas?: boolean;
  alwaysShowHeader?: boolean;
  onOpenDetail: (asset: LibraryAsset, versionId: string) => void;
  onReusePrompt: (prompt: string) => void;
  onUseReference?: (item: { reference: AssetReference; name: string }) => void;
  onUseFirstFrame?: (item: { reference: AssetReference; name: string }) => void;
  onContinueFromLastFrame?: (asset: LibraryAsset, versionId: string) => void | Promise<void>;
  extendingAssetId?: string | null;
  onCancelJob: (job: GenerationJob) => void;
  onViewJob: (job: GenerationJob) => void;
  onRetrySave?: (job: GenerationJob) => Promise<void>;
  onResumeJob?: (job: GenerationJob) => Promise<void>;
  onRetryJob?: (job: GenerationJob) => Promise<void>;
  onDismissJob: (jobId: string) => void;
  onDownload?: () => void;
}) {
  const { t, locale } = useI18n();
  const { query, setQuery, sort, setSort, data, stale, loading, error, page, setPage, retry } = browser;
  const [density, setDensity] = useState<FeedDensity>('compact');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [ratioFilter, setRatioFilter] = useState<RatioFilter>('all');
  const [previewId, setPreviewId] = useState<string>();
  const [lightboxAssetId, setLightboxAssetId] = useState<string | null>(null);
  const [openMenuAssetId, setOpenMenuAssetId] = useState<string | null>(null);
  const cardMenuHandle = useMemo(() => createMenuHandle<LibraryAsset>(), []);
  const [revealingJobIds, setRevealingJobIds] = useState<Set<string>>(() => new Set());
  const [failedThumbKeys, setFailedThumbKeys] = useState<Set<string>>(() => new Set());
  const previouslyWorkingJobs = useRef<Set<string>>(new Set());
  const hoverTimer = useRef<number | undefined>(undefined);
  const firstActiveRef = useRef<HTMLElement | null>(null);

  const assets = data?.assets ?? [];
  const visibleJobs = page === 0 ? placeholderJobs : [];
  const assetsById = useMemo(() => new Map(assets.map(asset => [asset.id, asset])), [assets]);

  const availableFilterModels = useMemo(() => {
    const labels = new Set<string>();
    for (const asset of assets) {
      const name = modelDisplayLabel(models, assetVersion(asset)?.model);
      if (name) labels.add(name);
    }
    for (const job of visibleJobs) {
      const name = modelDisplayLabel(models, job.model.id, job.model.label);
      if (name) labels.add(name);
    }
    if (!labels.size && models?.length) {
      for (const model of models) {
        if (model.modality !== modality) continue;
        const name = modelDisplayLabel(models, model.id, model.label);
        if (name) labels.add(name);
      }
    }
    return [...labels].sort((a, b) => a.localeCompare(b));
  }, [assets, visibleJobs, models, modality]);

  useEffect(() => {
    if (!data) return;
    if (modelFilter !== 'all' && !availableFilterModels.includes(modelFilter)) {
      setModelFilter('all');
    }
  }, [data, modelFilter, availableFilterModels]);

  const activeFilterCount = (modelFilter !== 'all' ? 1 : 0) + (dateFilter !== 'all' ? 1 : 0) + (ratioFilter !== 'all' ? 1 : 0);
  const resetLocalFilters = () => {
    setModelFilter('all');
    setDateFilter('all');
    setRatioFilter('all');
  };

  // Track jobs that were working/saving so we play the 600ms blur -> sharp reveal when their asset arrives.
  useEffect(() => {
    const newlyRevealed: string[] = [];
    for (const job of visibleJobs) {
      const working = job.state === 'queued' || job.state === 'running';
      if (working || (job.state === 'completed' && !hasSavedGeneration(job))) {
        previouslyWorkingJobs.current.add(job.id);
      } else if (hasSavedGeneration(job) && previouslyWorkingJobs.current.delete(job.id)) {
        newlyRevealed.push(job.id);
      }
    }
    if (!newlyRevealed.length) return;
    setRevealingJobIds(prev => {
      const next = new Set(prev);
      for (const id of newlyRevealed) next.add(id);
      return next;
    });
  }, [visibleJobs]);

  useEffect(() => {
    if (!revealingJobIds.size) return;
    const timer = window.setTimeout(() => {
      setRevealingJobIds(new Set());
    }, 650);
    return () => window.clearTimeout(timer);
  }, [revealingJobIds]);

  const { groups, orderedAssets, itemIndexByKey, activeCount, totalVisibleCount } = useMemo(() => {
    const items: StreamItem[] = [];
    const completedByVersion = new Map<string, string>();
    let activeCount = 0;
    let pendingJobCount = 0;
    for (const job of visibleJobs) {
      if (hasSavedGeneration(job)) {
        const primary = job.libraryAssets[0];
        completedByVersion.set(`${primary.assetId}/${primary.versionId}`, job.id);
      } else {
        items.push({ kind: 'job', key: `job:${job.id}`, job, timestamp: job.createdAt });
        pendingJobCount++;
        if (job.state === 'queued' || job.state === 'running') activeCount++;
      }
    }
    for (const asset of assets) {
      const jobId = completedByVersion.get(`${asset.id}/${asset.currentVersionId}`);
      items.push({ kind: 'asset', key: jobId ? `job:${jobId}` : `asset:${asset.id}`, asset, jobId, timestamp: asset.updatedAt || asset.createdAt });
    }

    const matchesStructured = (item: StreamItem) => {
      if (dateFilter !== 'all' && !matchesDateFilter(item.timestamp, dateFilter)) return false;
      if (modelFilter !== 'all') {
        const label = item.kind === 'asset'
          ? modelDisplayLabel(models, assetVersion(item.asset)?.model)
          : modelDisplayLabel(models, item.job.model.id, item.job.model.label);
        if (label !== modelFilter) return false;
      }
      if (ratioFilter !== 'all') {
        const aspect = resolveStreamItemAspect(item, assetsById, models);
        if (!matchesRatioFilter(aspect, ratioFilter)) return false;
      }
      return true;
    };

    const filteredItems = activeFilterCount > 0 ? items.filter(matchesStructured) : items;
    const orderedAssets: LibraryAsset[] = [];
    const itemIndexByKey = new Map<string, number>();
    filteredItems.forEach((item, index) => {
      itemIndexByKey.set(item.key, index);
      if (item.kind === 'asset') orderedAssets.push(item.asset);
    });
    const totalVisibleCount = activeFilterCount > 0
      ? filteredItems.length
      : (data?.total ?? 0) + pendingJobCount;

    // Group adjacent rows only. Reuniting nonadjacent days would reorder the server results.
    const groups: { day: string; items: StreamItem[] }[] = [];
    for (const item of filteredItems) {
      const day = sort === 'name' ? '' : dayKey(item.timestamp);
      const previous = groups.at(-1);
      if (previous && previous.day === day) previous.items.push(item);
      else groups.push({ day, items: [item] });
    }
    return { groups, orderedAssets, itemIndexByKey, activeCount, totalVisibleCount };
  }, [visibleJobs, assets, assetsById, data?.total, sort, models, modelFilter, dateFilter, ratioFilter, activeFilterCount]);

  const hasJobs = visibleJobs.length > 0;
  const hasItems = hasReturnedJob || groups.some(group => group.items.length > 0);
  const hasFilters = Boolean(query || activeFilterCount > 0);
  const canHoverPreview = active && !loading;
  const renderedCount = groups.reduce((sum, g) => sum + g.items.length, 0);
  const isFew = renderedCount > 0 && renderedCount <= 2;
  const thumbSpec: AssetThumbnailSpec = density === 'large' || (isFew && density !== 'compact')
    ? LARGE_GALLERY_THUMBNAIL_SPEC
    : DEFAULT_GALLERY_THUMBNAIL_SPEC;

  const firstActiveJobKey = useMemo(() => {
    for (const group of groups) {
      for (const item of group.items) {
        if (item.kind === 'job' && (item.job.state === 'queued' || item.job.state === 'running')) {
          return item.key;
        }
      }
    }
    return undefined;
  }, [groups]);

  const shouldVirtualize = renderedCount > DEFAULT_VIRTUALIZE_THRESHOLD;
  const virtualMetrics = useVirtualContainerMetrics(shouldVirtualize);
  // `--gen-row-h` is declared in `vh`, which resolves against the window, not this pane.
  const windowViewportHeight = useWindowViewportHeight();

  const targetRowHeight = useMemo(
    () => resolveGenerationRowHeight({
      modality,
      density,
      containerWidth: virtualMetrics.containerWidth,
      viewportHeight: windowViewportHeight,
      isFew,
    }),
    [modality, density, virtualMetrics.containerWidth, windowViewportHeight, isFew],
  );

  const virtualGenRows = useMemo<VirtualGenRow[]>(() => {
    if (virtualMetrics.phase !== 'virtual') return [];
    const showHeading = groups.length > 1 || assets.length > 0;
    const rows: VirtualGenRow[] = [];
    groups.forEach((group, groupIndex) => {
      if (showHeading) {
        rows.push({
          kind: 'heading',
          key: `heading:${group.day}:${groupIndex}`,
          label: formatDayHeading(group.day, t, locale),
          isFirstGroup: groupIndex === 0,
        });
      }
      const packed = packJustifiedGenerationRows(
        group.items.map(item => ({ item, aspectRatio: resolveStreamItemAspect(item, assetsById, models) })),
        virtualMetrics.containerWidth,
        targetRowHeight,
        GEN_FLOW_GAP,
      );
      packed.forEach((packedRow, rowIndex) => {
        const rowSignature = packedRow.items.map(item => item.key).join(',') || String(rowIndex);
        rows.push({
          kind: 'cards',
          key: `cards:${group.day}:${rowSignature}`,
          items: packedRow.items,
          estimatedHeight: packedRow.height + (modality === 'video' ? GEN_VIDEO_CAPTION_HEIGHT : 0),
          isLastRow: packedRow.isLastRow,
        });
      });
    });
    return rows;
  }, [
    virtualMetrics.phase,
    virtualMetrics.containerWidth,
    targetRowHeight,
    modality,
    groups,
    assets.length,
    assetsById,
    models,
    t,
    locale,
  ]);

  const { pinnedRowIndexes, firstActiveRowIndex } = useMemo(() => {
    const pinned: number[] = [];
    let activeRow = -1;
    for (let i = 0; i < virtualGenRows.length; i++) {
      const row = virtualGenRows[i];
      if (row.kind !== 'cards') continue;
      let shouldPin = false;
      for (const item of row.items) {
        const assetId = item.kind === 'asset' ? item.asset.id : undefined;
        if (assetId && (assetId === openMenuAssetId || assetId === previewId)) {
          shouldPin = true;
        }
        if (firstActiveJobKey && item.key === firstActiveJobKey) {
          activeRow = i;
          shouldPin = true;
        }
      }
      if (shouldPin) pinned.push(i);
    }
    return { pinnedRowIndexes: pinned, firstActiveRowIndex: activeRow };
  }, [virtualGenRows, openMenuAssetId, previewId, firstActiveJobKey]);

  const estimateGenRowHeight = useCallback(
    (index: number) => {
      const row = virtualGenRows[index];
      if (!row) return 240;
      if (row.kind === 'heading') return row.isFirstGroup ? 22 : 34;
      return row.estimatedHeight;
    },
    [virtualGenRows],
  );

  const getGenRowKey = useCallback(
    (index: number) => virtualGenRows[index]?.key ?? index,
    [virtualGenRows],
  );

  const virtualRows = useVirtualRows({
    metrics: virtualMetrics,
    rowCount: virtualGenRows.length,
    estimateRowHeight: estimateGenRowHeight,
    getRowKey: getGenRowKey,
    gap: GEN_FLOW_GAP,
    overscan: 3,
    pinnedRowIndexes,
    // A window resize changes `--gen-row-h`, so the packed rows and their measured heights change too.
    measureKey: `${modality}|${density}|${virtualMetrics.containerWidth}|${windowViewportHeight}`,
  });

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  useEffect(() => {
    if (openMenuAssetId && (!active || !assetsById.has(openMenuAssetId))) {
      cardMenuHandle.close();
      setOpenMenuAssetId(null);
    }
  }, [active, assetsById, openMenuAssetId, cardMenuHandle]);

  useEffect(() => {
    if (!canHoverPreview) { setPreviewId(undefined); return; }
    if (!previewId) return;
    const stop = () => setPreviewId(undefined);
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    document.addEventListener('scroll', stop, true);
    window.addEventListener('blur', stop);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      document.removeEventListener('scroll', stop, true);
      window.removeEventListener('blur', stop);
    };
  }, [canHoverPreview, previewId]);

  const scheduleHover = (asset: LibraryAsset) => {
    window.clearTimeout(hoverTimer.current);
    if (!canHoverPreview || asset.modality !== 'video' || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    hoverTimer.current = window.setTimeout(() => setPreviewId(asset.id), 250);
  };

  const cancelHover = () => {
    window.clearTimeout(hoverTimer.current);
    setPreviewId(undefined);
  };

  const scrollToActive = () => {
    if (virtualRows.virtualized && firstActiveRowIndex >= 0) {
      virtualRows.scrollToIndex(firstActiveRowIndex, { align: 'auto', behavior: 'smooth' });
      return;
    }
    firstActiveRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const renderAssetCard = (asset: LibraryAsset, cardKey: string, revealing = false) => {
    const version = assetVersion(asset);
    if (!version) return null;
    const fullSrc = assetMediaUrl(asset.id, version.id);
    const thumbKey = `${asset.id}/${version.id}/${thumbSpec}`;
    const imageSrc = failedThumbKeys.has(thumbKey)
      ? fullSrc
      : assetImagePreviewUrl(asset.id, version, thumbSpec);
    const cardIndex = itemIndexByKey.get(cardKey) ?? Number.MAX_SAFE_INTEGER;
    const eager = cardIndex < 6;
    const fetchPriority = cardIndex < 4 ? 'high' : cardIndex >= 6 ? 'low' : undefined;
    const promptText = version.prompt?.trim();
    const transparent = asset.modality === 'image' && version.parameters?.background === 'transparent';
    const ar = resolveAssetAspect(asset);
    const modelName = modelDisplayLabel(models, version.model);
    const ratioTag = formatAspectTag(version.width, version.height, version.parameters);
    const durTag = formatDurationShort(version.duration);
    const resTag = formatResolutionTag(version.width, version.height);
    const versionNum = asset.versions.findIndex(item => item.id === asset.currentVersionId) + 1;
    const metaParts = [
      modelName || t(assetSourceLabel(version.source)),
      ratioTag,
      durTag,
      resTag,
      asset.versions.length > 1 ? `V${versionNum}` : undefined,
    ].filter(Boolean);

    const cardStyle = { '--ar': ar } as CSSProperties;

    return (
      <article
        key={cardKey}
        className="om-gen-card"
        style={cardStyle}
        data-modality={asset.modality}
        data-transparent={transparent || undefined}
        data-revealing={revealing || undefined}
      >
        <div
          className="om-gen-media"
          onPointerEnter={event => { if (event.pointerType !== 'touch' && asset.modality === 'video') scheduleHover(asset); }}
          onPointerLeave={cancelHover}
          onPointerCancel={cancelHover}
        >
          <Button
            variant="plain"
            className="om-gen-open"
            aria-label={asset.name}
            onClick={() => setLightboxAssetId(asset.id)}
          >
            {asset.modality === 'video' ? (
              <>
                <VideoFrameThumbnail src={fullSrc} fallbackLabel={t('Preview unavailable')} />
                {canHoverPreview && previewId === asset.id && <AssetHoverVideo src={fullSrc} />}
                <MediaDurationBadge duration={version.duration} className="absolute top-2 left-2" />
              </>
            ) : (
              <img
                src={imageSrc}
                alt={asset.name}
                width={version.width}
                height={version.height}
                loading={eager ? 'eager' : 'lazy'}
                fetchPriority={fetchPriority}
                decoding="async"
                className={transparent ? 'motion-color-checkerboard' : undefined}
                onError={imageSrc !== fullSrc ? () => {
                  setFailedThumbKeys(current => {
                    if (current.has(thumbKey)) return current;
                    const next = new Set(current);
                    next.add(thumbKey);
                    return next;
                  });
                } : undefined}
              />
            )}
          </Button>

          <div className="om-gen-card-top">
            {asset.modality === 'video' && onContinueFromLastFrame && (
              <Tooltip label={t('Continue from last frame')} wrap>
                <Button
                  variant="plain"
                  className="om-gen-icon-pill"
                  aria-label={t('Continue from last frame')}
                  disabled={extendingAssetId === asset.id}
                  onClick={() => { void onContinueFromLastFrame(asset, version.id); }}
                >
                  {extendingAssetId === asset.id ? <RiLoader4Line size={14} className={extendingAssetId === asset.id ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiClapperboardLine size={14} className={extendingAssetId === asset.id ? 'animate-spin motion-reduce:animate-none' : undefined} />}
                </Button>
              </Tooltip>
            )}
            {asset.modality === 'image' && (
              <Tooltip label={t('Zoom preview')} wrap>
                <Button variant="plain" className="om-gen-icon-pill" aria-label={t('Zoom preview')} onClick={() => setLightboxAssetId(asset.id)}>
                  <RiSearchLine size={14} />
                </Button>
              </Tooltip>
            )}
            <Tooltip label={t('Download')} wrap>
              <a className="om-gen-icon-pill" href={`${fullSrc}?download=1`} download={version.filename || asset.name} aria-label={t('Download')} onClick={() => onDownload?.()}>
                <RiDownload2Line size={14} />
              </a>
            </Tooltip>
            <SharedMenuTrigger
              handle={cardMenuHandle}
              payload={asset}
              trigger={
                <Button variant="plain" className="om-gen-icon-pill" aria-label={t('More actions')} data-asset-id={asset.id}>
                  <RiMoreFill size={14} />
                </Button>
              }
            />
          </div>

          {asset.modality === 'image' && (
            <div className="om-gen-image-veil">
              <Tooltip label={promptText || asset.name} wrap>
                <span className="om-gen-image-prompt">{promptText || asset.name}</span>
              </Tooltip>
              {onUseFirstFrame && (
                <Button
                  variant="plain"
                  className="om-gen-animate-pill"
                  onClick={() => onUseFirstFrame({ reference: { assetId: asset.id, versionId: version.id }, name: asset.name })}
                >
                  <RiFilmLine size={12} />
                  <span>{t('Image to video')}</span>
                </Button>
              )}
            </div>
          )}
        </div>

        {asset.modality === 'video' && (
          <div className="om-gen-caption">
            <Tooltip label={promptText || asset.name} wrap>
              <strong>{promptText || asset.name}</strong>
            </Tooltip>
            <span className="om-muted">{metaParts.join(' · ')}</span>
          </div>
        )}
      </article>
    );
  };

  const renderJobCard = (item: Extract<StreamItem, { kind: 'job' }>) => {
    const { job, key } = item;
    const ar = resolveJobAspect(job, assetsById, models);
    const modelName = modelDisplayLabel(models, job.model.id, job.model.label);
    const metaParts = [
      modelName || job.model.label,
      ...formatJobParameterSpecs(job.parameters),
      formatJobTime(job.createdAt),
    ].filter(Boolean);
    const taskTitle = job.prompt?.trim() || modelName || job.model.label;
    const captureRef = key === firstActiveJobKey;

    return (
      <article
        key={key}
        ref={captureRef ? node => { firstActiveRef.current = node; } : undefined}
        className="om-gen-card om-gen-card-pending"
        style={{ '--ar': ar } as CSSProperties}
        data-modality={job.modality}
        data-state={job.state}
      >
        <div className="om-gen-media">
          <AssetGenerationPlaceholder
            job={job}
            variant="overlay"
            active={active}
            showTaskInfo={modality !== 'video'}
            models={models}
            pageName="creative_studio"
            studioId={modality === 'video' ? 'cinema' : 'design'}
            onCancel={onCancelJob}
            onView={onViewJob}
            onRetrySave={onRetrySave}
            onResume={onResumeJob}
            onRetryJob={onRetryJob}
            onReusePrompt={onReusePrompt}
            onDismiss={onDismissJob}
          />
        </div>
        {modality === 'video' && (
          <div className="om-gen-caption">
            <Tooltip label={taskTitle} wrap>
              <strong>{taskTitle}</strong>
            </Tooltip>
            <span className="om-muted">{metaParts.join(' · ')}</span>
          </div>
        )}
      </article>
    );
  };

  return (
    <section
      className="om-gen-history"
      data-modality={modality}
      data-density={density}
      data-count={isFew ? 'few' : undefined}
      aria-label={t('Generations')}
    >
      {active && lightboxAssetId && (
        <GenerationLightbox
          assets={orderedAssets}
          activeId={lightboxAssetId}
          models={models}
          onSelectId={setLightboxAssetId}
          onClose={() => setLightboxAssetId(null)}
          onReusePrompt={onReusePrompt}
          onUseReference={onUseReference}
          onUseFirstFrame={onUseFirstFrame}
          onContinueFromLastFrame={onContinueFromLastFrame}
          extendingAssetId={extendingAssetId}
          onOpenDetail={onOpenDetail}
          onDownload={onDownload}
        />
      )}

      {(!blankCanvas || alwaysShowHeader) && (
        <header className="om-gen-header">
          <div className="om-gen-header-meta">
            {alwaysShowHeader ? (
              <>
                <span className="om-gen-title">{t('Gallery')}</span>
                <span className="om-gen-count-pill">{totalVisibleCount}</span>
              </>
            ) : (
              <span className="om-gen-count">{t('{count} assets', { count: totalVisibleCount })}</span>
            )}
            {activeCount > 0 && (
              <Button variant="plain" className="om-gen-active-pill" onClick={scrollToActive}>
                <span className="om-gen-active-dot" aria-hidden="true" />
                {t('{count} generating', { count: activeCount })}
              </Button>
            )}
            {hasFilters && (
              <Button variant="plain" className="om-nav-item" onClick={() => { setQuery(''); setSearchOpen(false); resetLocalFilters(); }}>
                {t('Clear filters')}
              </Button>
            )}
          </div>

          <div className="om-gen-header-tools">
            {searchOpen || query ? (
              <GallerySearchField
                label={t('Search assets...')}
                value={query}
                onChange={setQuery}
                className="om-gen-search-inline"
              />
            ) : (
              <Tooltip label={t('Search assets')} wrap>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('Search assets')}
                  icon={<RiSearchLine size={15} />}
                  onClick={() => setSearchOpen(true)}
                />
              </Tooltip>
            )}

            <Popover
              side="bottom"
              align="end"
              open={filterOpen}
              onOpenChange={setFilterOpen}
              aria-label={t('Filter')}
              className="om-gen-filter-popover"
              trigger={
                <Button variant="plain" className="om-nav-item om-gen-filter-trigger" data-active={(modality === 'image' && activeFilterCount > 0) || undefined} aria-label={t('Filter')}>
                  <RiFilter3Line size={14} />
                  <span>{t('Filter')}</span>
                  {activeFilterCount > 0 && <span className="om-gen-filter-badge">{activeFilterCount}</span>}
                </Button>
              }
            >
              <div className="om-creation-row">
                <strong>{t('Filter')}</strong>
                {activeFilterCount > 0 && (
                  <Button variant="plain" className="om-nav-item" onClick={resetLocalFilters}>{t('Reset')}</Button>
                )}
              </div>
              {availableFilterModels.length > 0 && (
                <div className="om-gen-filter-group">
                  <span className="om-eyebrow">{t('Generation model')}</span>
                  <div className="om-option-pills" role="group" aria-label={t('Generation model')}>
                    <Button variant="plain" className="om-option-pill" aria-pressed={modelFilter === 'all'} onClick={() => setModelFilter('all')}>
                      {t('All models')}
                    </Button>
                    {availableFilterModels.map(name => (
                      <Button key={name} variant="plain" className="om-option-pill" aria-pressed={modelFilter === name} onClick={() => setModelFilter(name)}>
                        {name}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <div className="om-gen-filter-group">
                <span className="om-eyebrow">{t('Date')}</span>
                <div className="om-option-pills" role="group" aria-label={t('Date')}>
                  {([
                    ['all', 'All time', undefined],
                    ['today', 'Today', undefined],
                    ['7d', 'Last 7 days', 'generations filter'],
                    ['30d', 'Last 30 days', 'generations filter'],
                  ] as const).map(([key, text, context]) => (
                    <Button key={key} variant="plain" className="om-option-pill" aria-pressed={dateFilter === key} onClick={() => setDateFilter(key)}>
                      {context ? t(text, undefined, context) : t(text)}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="om-gen-filter-group">
                <span className="om-eyebrow">{t('Aspect ratio')}</span>
                <div className="om-option-pills" role="group" aria-label={t('Aspect ratio')}>
                  {([
                    ['all', 'All'],
                    ['1:1', '1:1'],
                    ['16:9', '16:9'],
                    ['9:16', '9:16'],
                    ['3:4', '3:4'],
                  ] as const).map(([key, text]) => (
                    <Button key={key} variant="plain" className="om-option-pill" aria-pressed={ratioFilter === key} onClick={() => setRatioFilter(key)}>
                      {key === 'all' ? t(text) : text}
                    </Button>
                  ))}
                </div>
              </div>
            </Popover>

            <Menu
              modal={false}
              align="end"
              aria-label={t('Sort')}
              trigger={
                <Button variant="plain" className="om-nav-item om-gen-filter-trigger" aria-label={t('Sort')}>
                  <RiEqualizerLine size={14} />
                  <span>{t(sort === 'newest' ? 'Newest first' : sort === 'oldest' ? 'Oldest first' : 'Name')}</span>
                  <RiArrowDownSLine size={14} />
                </Button>
              }
            >
              <MenuRadioGroup value={sort} onValueChange={value => setSort(String(value))}>
                <MenuRadioItem value="newest" closeOnClick>{t('Newest first')}</MenuRadioItem>
                <MenuRadioItem value="oldest" closeOnClick>{t('Oldest first')}</MenuRadioItem>
                <MenuRadioItem value="name" closeOnClick>{t('Name')}</MenuRadioItem>
              </MenuRadioGroup>
            </Menu>

            <div className="om-choice-tabs om-gen-view-scale" role="group" aria-label={t('Preview size')}>
              {([
                ['compact', 'Compact grid'],
                ['large', 'Large preview'],
              ] as const).map(([value, ariaKey]) => (
                <Tooltip key={value} label={t(ariaKey)} wrap>
                  <Button
                    variant="plain"
                    className="om-nav-item om-gen-scale-glyph"
                    aria-pressed={density === value}
                    aria-label={t(ariaKey)}
                    onClick={() => setDensity(value)}
                  >
                    <GridDensityGlyph density={value} />
                  </Button>
                </Tooltip>
              ))}
            </div>
          </div>
        </header>
      )}

      <div className="om-asset-results" aria-busy={loading} inert={stale && !error && !browser.authRequired}>
        {browser.authRequired && !hasJobs ? (
          <div className="om-empty om-asset-empty" data-guest-auth-guide="true">
            <RiLockLine size={32} />
            <h2 className="om-subtitle">{t('Sign in to view your assets')}</h2>
            <p className="om-muted">{t('Sign in with OpenDesign to view, upload, and manage your personal asset library.')}</p>
            <Button size="sm"
              variant="ghost"
              className="om-button h-auto"
              data-primary
              onClick={() => {
                const loginUrl = buildLoginUrl(undefined, reportSignInClick('assets_empty', 'assets_library'));
                void navigateToHostedLogin(loginUrl, { hookId: 'assets_empty' });
              }}
            >
              <RiLoginBoxLine size={16} />
              {t('Sign in with OpenDesign')}
            </Button>
          </div>
        ) : error && !hasJobs ? (
          <div className="om-empty">
            <RiErrorWarningLine size={32} />
            <p>{t('Could not load assets')}</p>
            <Button size="sm" variant="ghost" className="om-button h-auto" onClick={retry}>{t('Retry')}</Button>
          </div>
        ) : !data && !hasJobs ? (
          <div className="om-gen-flow">
            {SKELETON_ASPECTS.slice(0, modality === 'video' ? 4 : 6).map((ar, index) => (
              <div key={index} className="om-gen-card" style={{ '--ar': ar } as CSSProperties}>
                <Skeleton className="om-gen-media om-gen-skeleton" />
              </div>
            ))}
          </div>
        ) : !hasItems && emptyContent && !hasFilters ? (
          emptyContent
        ) : !hasItems ? (
          <div className="om-empty om-asset-empty">
            {modality === 'video' ? <RiFilmLine size={40} /> : <RiImageLine size={40} />}
            <h2 className="om-subtitle">{t(hasFilters ? 'No matching assets' : 'Your next idea starts here')}</h2>
            <p className="om-muted">{t('Upload your own media or create an image, video or audio asset.')}</p>
            {hasFilters && (
              <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => { setQuery(''); resetLocalFilters(); }}>
                {t('Clear filters')}
              </Button>
            )}
          </div>
        ) : (
          <div className="om-gen-stream">
            {virtualRows.virtualized ? (
              <div
                ref={virtualMetrics.containerRef}
                className="om-gen-stream-virtual"
                style={{ height: virtualRows.totalSize }}
              >
                {virtualRows.virtualItems.map(virtualRow => {
                  const row = virtualGenRows[virtualRow.index];
                  if (!row) return null;
                  return (
                    <div
                      key={virtualRow.key}
                      ref={virtualRows.measureElement}
                      data-index={virtualRow.index}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        paddingTop: row.kind === 'heading' && !row.isFirstGroup ? GEN_FLOW_GAP : undefined,
                        transform: `translateY(${virtualRow.start - virtualRows.scrollMargin}px)`,
                      }}
                    >
                      {row.kind === 'heading' ? (
                        <h3 className="om-gen-day-heading om-eyebrow">{row.label}</h3>
                      ) : (
                        <div className="om-gen-flow" data-justified-full={!row.isLastRow ? 'true' : undefined}>
                          {row.items.map(item => item.kind === 'job'
                            ? renderJobCard(item)
                            : renderAssetCard(item.asset, item.key, Boolean(item.jobId && revealingJobIds.has(item.jobId))))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div ref={virtualMetrics.containerRef} className="om-gen-stream">
                {!virtualRows.pending && groups.map((group, index) => (
                  <section key={`${group.day}:${index}`} className="om-gen-day-group" aria-label={formatDayHeading(group.day, t, locale)}>
                    {group.day && (groups.length > 1 || assets.length > 0) && (
                      <h3 className="om-gen-day-heading om-eyebrow">{formatDayHeading(group.day, t, locale)}</h3>
                    )}
                    <div className="om-gen-flow">
                      {group.items.map(item => item.kind === 'job'
                        ? renderJobCard(item)
                        : renderAssetCard(item.asset, item.key, Boolean(item.jobId && revealingJobIds.has(item.jobId))))}
                    </div>
                  </section>
                ))}
              </div>
            )}

            {data && (page > 0 || data.nextOffset !== null) && (
              <div className="om-asset-pagination">
                <Button size="sm" variant="ghost" className="om-button h-auto" disabled={!page || loading} onClick={() => setPage(v => v - 1)}>{t('Previous')}</Button>
                <span className="om-muted">{page + 1}</span>
                <Button size="sm" variant="ghost" className="om-button h-auto" disabled={data.nextOffset === null || loading} onClick={() => setPage(v => v + 1)}>{t('Next')}</Button>
              </div>
            )}
          </div>
        )}
      </div>
      <SharedMenuRoot
        handle={cardMenuHandle}
        modal={false}
        align="end"
        aria-label={t('More actions')}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            setOpenMenuAssetId(null);
            return;
          }
          setOpenMenuAssetId(details.trigger?.getAttribute('data-asset-id') ?? null);
        }}
      >
        {(asset) => {
          if (!asset) return null;
          const version = assetVersion(asset);
          if (!version) return null;
          const promptText = version.prompt?.trim();
          return (
            <>
              {promptText && (
                <MenuItem icon={<RiRefreshLine size={14} />} onClick={() => onReusePrompt(promptText)}>
                  {t('Reuse prompt')}
                </MenuItem>
              )}
              {asset.modality === 'image' && onUseReference && (
                <MenuItem
                  icon={<RiImageLine size={14} />}
                  onClick={() => onUseReference({ reference: { assetId: asset.id, versionId: version.id }, name: asset.name })}
                >
                  {t('Use as reference')}
                </MenuItem>
              )}
              {asset.modality === 'image' && onUseFirstFrame && (
                <MenuItem
                  icon={<RiFilmLine size={14} />}
                  onClick={() => onUseFirstFrame({ reference: { assetId: asset.id, versionId: version.id }, name: asset.name })}
                >
                  {t('Use as first frame')}
                </MenuItem>
              )}
              {asset.modality === 'video' && onContinueFromLastFrame && (
                <MenuItem
                  icon={<RiClapperboardLine size={14} />}
                  onClick={() => { void onContinueFromLastFrame(asset, version.id); }}
                >
                  {t('Continue from last frame')}
                </MenuItem>
              )}
              <MenuItem icon={<RiHistoryLine size={14} />} onClick={() => onOpenDetail(asset, version.id)}>
                {t('Asset details')}
              </MenuItem>
            </>
          );
        }}
      </SharedMenuRoot>
    </section>
  );
}
