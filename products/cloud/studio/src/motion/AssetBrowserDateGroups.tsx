import { Button } from 'open-design-ui/button';
import { RiCheckLine, RiClapperboardLine, RiDownload2Line, RiErrorWarningLine, RiExternalLinkLine, RiFolderOpenLine, RiLoader4Line, RiMusic2Line, RiSparklingLine } from 'open-design-ui/icons';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  assetImagePreviewUrl,
  assetMediaUrl,
  assetVersion,
  DEFAULT_GALLERY_THUMBNAIL_SPEC,
  type AssetVersion,
  type AssetVersionGame,
  type LibraryAsset,
} from '../../../shared/asset-library';
import { MediaDurationBadge } from '../components/sidebar/MediaDurationBadge';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { useI18n } from '../i18n/I18n';
import { releaseMediaElement } from '../utils/releaseMediaElement';
import { AssetAudioPreview } from './AssetAudioPreview';
import { AssetCardActionMenu, type AssetCardActions } from './AssetBrowserMenu';
import { AssetHoverVideo } from './AssetHoverVideo';
import { dayKey, formatDayHeading } from './generationLabels';
import { ModelAssetPreview } from './ModelAssetPreview';
import type { AssetCardSize } from './StudioProjectsSection';

export const AssetPreview = memo(function AssetPreview({ asset, version = assetVersion(asset)!, controls = false, previewing = false, autoPlay = false }: { asset: LibraryAsset; version?: AssetVersion; controls?: boolean; previewing?: boolean; autoPlay?: boolean }) {
  return <AssetPreviewContent key={`${asset.id}/${version.id}`} asset={asset} version={version} controls={controls} previewing={previewing} autoPlay={autoPlay} />;
});

function AssetPreviewContent({ asset, version, controls, previewing, autoPlay }: { asset: LibraryAsset; version: AssetVersion; controls: boolean; previewing: boolean; autoPlay: boolean }) {
  const { t } = useI18n(), [failed, setFailed] = useState(false), [loaded, setLoaded] = useState(false), [thumbFailed, setThumbFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const src = assetMediaUrl(asset.id, version.id);
  const imageSrc = !controls && asset.modality === 'image' && !thumbFailed
    ? assetImagePreviewUrl(asset.id, version, DEFAULT_GALLERY_THUMBNAIL_SPEC)
    : src;
  useEffect(() => { const element = video.current; return () => releaseMediaElement(element); }, [src, controls, failed]);
  useLayoutEffect(() => { if (image.current?.complete && image.current.naturalWidth > 0) setLoaded(true); }, [imageSrc]);
  const transparent = asset.modality === 'image' && version.parameters?.background === 'transparent';
  return <div className="om-asset-preview om-media-surface" data-kind={asset.modality} data-transparent={transparent || undefined}>
    {failed ? <div className="om-empty"><RiErrorWarningLine size={24} /><span>{t('Preview unavailable')}</span>{controls && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={e => { e.stopPropagation(); setFailed(false); }}>{t('Retry')}</Button>}</div>
      : asset.modality === '3d' ? (controls ? <ModelAssetPreview src={src} title={asset.name} /> : <div className="om-asset-media-symbol"><RiFolderOpenLine size={40} /><span>GLB</span></div>)
      : asset.modality === 'image' ? <>{!loaded && <Skeleton className="om-asset-poster-skeleton" />}<img ref={image} className={transparent ? 'motion-color-checkerboard' : undefined} src={imageSrc} alt={asset.name} width={version.width} height={version.height} loading={controls ? 'eager' : 'lazy'} decoding="async" onLoad={() => setLoaded(true)} onError={() => { if (imageSrc !== src) setThumbFailed(true); else setFailed(true); }} /></>
      : controls ? asset.modality === 'video' ? <video ref={video} src={src} controls autoPlay={autoPlay} playsInline preload="metadata" onError={() => setFailed(true)} /> : <AssetAudioPreview src={src} autoPlay={autoPlay} onError={() => setFailed(true)} />
      : <>{asset.modality === 'video' ? <><VideoFrameThumbnail src={src} fallbackLabel={t('Preview unavailable')} />{previewing && <AssetHoverVideo src={src} />}</> : <div className="om-asset-media-symbol"><RiMusic2Line size={40} /></div>}<MediaDurationBadge duration={version.duration} className="om-asset-duration-badge absolute top-2 right-2" /></>}
  </div>;
}

const titleOverflowListeners = new Map<Element, () => void>();
let sharedTitleObserver: ResizeObserver | null = null;
let sharedTitleObserverCtor: typeof ResizeObserver | null = null;

function observeTitleOverflow(element: Element, onMeasure: () => void) {
  titleOverflowListeners.set(element, onMeasure);
  if (typeof ResizeObserver !== 'undefined') {
    if (!sharedTitleObserver || sharedTitleObserverCtor !== ResizeObserver) {
      sharedTitleObserver?.disconnect();
      sharedTitleObserverCtor = ResizeObserver;
      sharedTitleObserver = new ResizeObserver(entries => {
        if (!entries.length) {
          for (const listener of titleOverflowListeners.values()) listener();
          return;
        }
        for (const entry of entries) titleOverflowListeners.get(entry.target)?.();
      });
    }
    sharedTitleObserver.observe(element);
  }
  return () => {
    titleOverflowListeners.delete(element);
    sharedTitleObserver?.unobserve(element);
    if (!titleOverflowListeners.size) {
      sharedTitleObserver?.disconnect();
      sharedTitleObserver = null;
      sharedTitleObserverCtor = null;
    }
  };
}

export function AssetTitle({ name }: { name: string }) {
  const ref = useRef<HTMLElement>(null), [overflow, setOverflow] = useState(false);
  const measure = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const next = element.scrollWidth > element.clientWidth;
    setOverflow(prev => (prev === next ? prev : next));
  }, []);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return observeTitleOverflow(element, measure);
  }, [name, measure]);
  return <Tooltip label={name} disabled={!overflow} wrap withinDialog><strong ref={ref} onPointerEnter={measure} onFocus={measure}>{name}</strong></Tooltip>;
}

export function AssetGallerySkeletonGrid({
  containerRef,
  compact,
  minimalTiles,
  fixedGridTemplate,
}: {
  containerRef: Ref<HTMLDivElement>;
  compact: boolean;
  minimalTiles: boolean;
  fixedGridTemplate?: string;
}) {
  return (
    <>
      {!compact && <Skeleton className="om-asset-count-skeleton" />}
      <div ref={containerRef} className="om-asset-grid" style={{ gridTemplateColumns: fixedGridTemplate }}>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="om-asset-tile om-card om-asset-skeleton-tile" aria-hidden="true">
            <div className="om-asset-open">
              <div className="om-asset-preview om-media-surface">
                <Skeleton className="om-asset-poster-skeleton om-asset-loading-card" />
              </div>
              {!minimalTiles && (
                <span className="om-asset-tile-caption">
                  <Skeleton className="om-asset-skeleton-line" style={{ width: `${64 + (i % 3) * 10}%` }} />
                  {!compact && <Skeleton className="om-asset-skeleton-subline" style={{ width: `${42 + (i % 2) * 12}%` }} />}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export function AssetCardHoverOverlay({
  asset,
  game,
  isTrashed,
  isTeamWorkspace,
  currentUserId,
  selectable,
  isSelected,
  showHoverCheck,
  showQuickDownload,
  showCardMenu,
  cardActions,
  onToggleSelect,
  onQuickToggleSelect,
  onOpenGame,
}: {
  asset: LibraryAsset;
  game?: AssetVersionGame;
  isTrashed: boolean;
  isTeamWorkspace: boolean;
  currentUserId?: string | null;
  selectable: boolean;
  isSelected: boolean;
  showHoverCheck: boolean;
  showQuickDownload: boolean;
  showCardMenu: boolean;
  cardActions?: AssetCardActions;
  onToggleSelect?: (asset: LibraryAsset) => void;
  onQuickToggleSelect?: (asset: LibraryAsset) => void;
  onOpenGame?: (game: AssetVersionGame) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      {showHoverCheck && (
        <Button
          variant="plain"
          type="button"
          className="om-asset-hover-check"
          data-checked={isSelected ? 'true' : undefined}
          data-always-visible={selectable || isSelected ? 'true' : undefined}
          aria-label={isSelected ? t('Deselect asset') : t('Select asset')}
          aria-pressed={isSelected}
          onClick={event => {
            event.stopPropagation();
            if (selectable && onToggleSelect) onToggleSelect(asset);
            else onQuickToggleSelect?.(asset);
          }}
        >
          {isSelected && <RiCheckLine size={13} />}
        </Button>
      )}
      {!selectable && !isTrashed && (cardActions?.onReuse || (asset.modality === 'video' && cardActions?.onContinueFromLastFrame)) && (
        <div className="om-asset-cover-cta-frame">
          <div className="om-asset-cover-cta-bar">
            {cardActions.onReuse && (
              <Button
                size="xs"
                variant="plain"
                type="button"
                className="om-asset-cover-cta-btn"
                data-testid="asset-card-quick-create"
                aria-label={t('Create from asset')}
                title={t('Create from asset')}
                onClick={event => {
                  event.stopPropagation();
                  cardActions.onReuse!(asset);
                }}
              >
                <RiSparklingLine size={12} />
                <span>{t('Create', undefined, 'asset card quick action')}</span>
              </Button>
            )}
            {asset.modality === 'video' && cardActions.onContinueFromLastFrame && (
              <Button
                size="xs"
                variant="plain"
                type="button"
                className="om-asset-cover-cta-btn"
                data-testid="asset-card-quick-last-frame"
                aria-label={t(cardActions.continuingLastFrameAssetId === asset.id ? 'Extracting last frame…' : 'Continue from last frame')}
                title={t(cardActions.continuingLastFrameAssetId === asset.id ? 'Extracting last frame…' : 'Continue from last frame')}
                disabled={cardActions.continuingLastFrameAssetId === asset.id}
                onClick={event => {
                  event.stopPropagation();
                  cardActions.onContinueFromLastFrame!(asset);
                }}
              >
                {cardActions.continuingLastFrameAssetId === asset.id
                  ? <RiLoader4Line size={12} className="animate-spin motion-reduce:animate-none" />
                  : <RiClapperboardLine size={12} />}
                <span>{t(cardActions.continuingLastFrameAssetId === asset.id ? 'Extracting…' : 'Last frame', undefined, 'asset card quick action')}</span>
              </Button>
            )}
          </div>
        </div>
      )}
      {!selectable && (showQuickDownload || showCardMenu || game) && (
        <div className="om-asset-card-quick-actions">
          {game && (
            <Tooltip label={t('Open {title} in Game Studio', { title: game.title })}>
              <Button
                size="sm"
                variant="plain"
                type="button"
                className="om-asset-card-quick-btn om-asset-game-link"
                aria-label={t('Open {title} in Game Studio', { title: game.title })}
                onClick={event => {
                  event.stopPropagation();
                  onOpenGame?.(game);
                }}
              >
                <RiExternalLinkLine size={14} />
              </Button>
            </Tooltip>
          )}
          {showQuickDownload && cardActions?.onDownload && (
            <Tooltip label={t('Download')}>
              <Button
                size="sm"
                variant="plain"
                type="button"
                className="om-asset-card-quick-btn"
                aria-label={t('Download')}
                onClick={event => {
                  event.stopPropagation();
                  cardActions.onDownload!(asset);
                }}
              >
                <RiDownload2Line size={14} />
              </Button>
            </Tooltip>
          )}
          {showCardMenu && cardActions && (
            <AssetCardActionMenu
              asset={asset}
              isTrashed={isTrashed}
              isTeamWorkspace={isTeamWorkspace}
              currentUserId={currentUserId}
              cardActions={cardActions}
              triggerClassName="om-asset-card-quick-btn om-asset-card-menu-btn"
            />
          )}
        </div>
      )}
    </>
  );
}

export function AssetDateGroups({
  containerRef,
  assetList,
  leadingTiles,
  hasLeadingTiles,
  cardSize,
  fixedGridTemplate,
  selectedIds,
  onToggleDaySelect,
  renderAssetTile,
}: {
  containerRef: Ref<HTMLDivElement>;
  assetList: LibraryAsset[];
  leadingTiles?: ReactNode;
  hasLeadingTiles: boolean;
  cardSize: AssetCardSize;
  fixedGridTemplate?: string;
  selectedIds?: ReadonlySet<string>;
  onToggleDaySelect?: (assetIds: string[], selected: boolean) => void;
  renderAssetTile: (asset: LibraryAsset) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const dateGroups = useMemo(() => {
    const groups: { key: string; assets: LibraryAsset[] }[] = [];
    const byKey = new Map<string, LibraryAsset[]>();
    for (const asset of assetList) {
      const key = dayKey(asset.updatedAt || asset.createdAt);
      const existing = byKey.get(key);
      if (existing) existing.push(asset);
      else {
        const next = [asset];
        byKey.set(key, next);
        groups.push({ key, assets: next });
      }
    }
    return groups;
  }, [assetList]);

  return (
    <div ref={containerRef} className="om-asset-date-groups">
      {hasLeadingTiles && (
        <div className="om-asset-grid" data-card-size={cardSize} style={{ gridTemplateColumns: fixedGridTemplate }}>
          {leadingTiles}
        </div>
      )}
      {dateGroups.map(group => {
        const groupIds = group.assets.map(item => item.id);
        const allSelected = Boolean(groupIds.length > 0 && selectedIds && groupIds.every(id => selectedIds.has(id)));
        return (
          <section key={group.key} className="om-asset-date-group">
            <header className="om-asset-date-heading">
              {onToggleDaySelect && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-asset-date-check"
                  data-checked={allSelected ? 'true' : undefined}
                  aria-label={allSelected ? t('Deselect all in group') : t('Select all in group')}
                  aria-pressed={allSelected}
                  onClick={() => onToggleDaySelect(groupIds, !allSelected)}
                >
                  {allSelected && <RiCheckLine size={12} />}
                </Button>
              )}
              <h3 className="om-eyebrow">{formatDayHeading(group.key, t, locale)}</h3>
              <span className="om-muted om-asset-date-count">{group.assets.length}</span>
            </header>
            <div className="om-asset-grid" data-card-size={cardSize} style={{ gridTemplateColumns: fixedGridTemplate }}>
              {group.assets.map(renderAssetTile)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
