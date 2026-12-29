import { useEffect, useRef } from 'react';
import { Button } from 'open-design-ui/button';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { PoolItem } from '../../../shared/scenario-runs';
import type { ScenarioStepDefinition } from '../../../shared/scenarios';
import { useI18n } from '../i18n/I18n';
import { mediaEditorDestination, type StudioDestination } from '../motion/creativeStudios';
import { RiArrowLeftSLine, RiArrowRightSLine, RiArrowRightUpLine, RiCloseLine, RiDownload2Line, RiPlayFill } from 'open-design-ui/icons';
import { reportAdsClick, reportAdsDismiss, reportAdsWorkbenchSurfaceShown } from './adsTracking';

export type CinemaMediaItem = {
  id?: string;
  itemId?: string;
  src: string;
  isVideo?: boolean;
  poster?: string;
  title: string;
  channel: string;
  size: string;
};

export type CinemaLightboxState = {
  items: readonly CinemaMediaItem[];
  index: number;
};

export type RealLightboxEntry = CinemaMediaItem & {
  itemId: string;
};

export function mapPoolGroupToLightboxEntries(
  entries: readonly { item: PoolItem; step: ScenarioStepDefinition }[],
  isVideo: boolean,
  resolveSpec: (item: PoolItem, step: ScenarioStepDefinition) => { channel: string; size: string },
): RealLightboxEntry[] {
  const result: RealLightboxEntry[] = [];
  for (const { item, step } of entries) {
    if (item.ref.type !== 'asset') continue;
    const src = assetMediaUrl(item.ref.assetId, item.ref.versionId);
    const spec = resolveSpec(item, step);
    result.push({
      itemId: item.id,
      src,
      title: item.label || spec.channel,
      channel: spec.channel,
      size: spec.size,
      isVideo,
    });
  }
  return result;
}

export function AdsCinemaLightbox({
  state,
  scenarioId,
  productLabel,
  onChange,
  onOpenStudioScene,
}: {
  state: CinemaLightboxState | null;
  scenarioId?: string;
  productLabel: string;
  onChange: (next: CinemaLightboxState | null) => void;
  onOpenStudioScene?: (target: StudioDestination, prompt: string) => void;
}) {
  const { t } = useI18n();
  const openedRef = useRef(false);

  useEffect(() => {
    if (!state) {
      openedRef.current = false;
      return;
    }
    if (!openedRef.current) {
      openedRef.current = true;
      const item = state.items[state.index];
      reportAdsWorkbenchSurfaceShown('detail', item?.itemId ?? item?.id, scenarioId, item?.isVideo ? 'video' : 'image');
    }
  }, [state, scenarioId]);

  useEffect(() => {
    if (!state) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const currentItem = state.items[state.index];
      const currentModality = currentItem?.isVideo ? 'video' : 'image';
      if (event.key === 'Escape') {
        reportAdsDismiss('modal', 'escape_key', { sceneId: scenarioId, modality: currentModality });
        onChange(null);
      } else if (event.key === 'ArrowLeft' && state.items.length > 1) {
        event.preventDefault();
        const nextIndex = (state.index - 1 + state.items.length) % state.items.length;
        const nextItem = state.items[nextIndex];
        reportAdsClick('ads_workbench', 'detail_previous', {
          sceneId: scenarioId,
          modality: nextItem?.isVideo ? 'video' : 'image',
          position: nextIndex,
        });
        onChange({ ...state, index: nextIndex });
      } else if (event.key === 'ArrowRight' && state.items.length > 1) {
        event.preventDefault();
        const nextIndex = (state.index + 1) % state.items.length;
        const nextItem = state.items[nextIndex];
        reportAdsClick('ads_workbench', 'detail_next', {
          sceneId: scenarioId,
          modality: nextItem?.isVideo ? 'video' : 'image',
          position: nextIndex,
        });
        onChange({ ...state, index: nextIndex });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, scenarioId, onChange]);

  if (!state) return null;
  const activeMedia = state.items[state.index];
  if (!activeMedia) return null;
  const total = state.items.length;
  const activeModality = activeMedia.isVideo ? 'video' : 'image';

  const goPrev = () => {
    const nextIndex = (state.index - 1 + total) % total;
    const nextItem = state.items[nextIndex];
    reportAdsClick('ads_workbench', 'detail_previous', {
      sceneId: scenarioId,
      modality: nextItem?.isVideo ? 'video' : 'image',
      position: nextIndex,
    });
    onChange({ ...state, index: nextIndex });
  };
  const goNext = () => {
    const nextIndex = (state.index + 1) % total;
    const nextItem = state.items[nextIndex];
    reportAdsClick('ads_workbench', 'detail_next', {
      sceneId: scenarioId,
      modality: nextItem?.isVideo ? 'video' : 'image',
      position: nextIndex,
    });
    onChange({ ...state, index: nextIndex });
  };

  return (
    <div
      className="om-ads-cinema-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={activeMedia.channel}
      onClick={() => {
        reportAdsDismiss('modal', 'backdrop', { sceneId: scenarioId, modality: activeModality });
        onChange(null);
      }}
    >
      <header className="om-ads-cinema-topbar" onClick={event => event.stopPropagation()}>
        <div className="om-ads-cinema-topbar-left">
          <strong className="om-ads-cinema-topbar-title">{activeMedia.channel}</strong>
          <span className="om-ads-cinema-topbar-size" lang="en">{activeMedia.size}</span>
          {total > 1 && (
            <span className="om-ads-cinema-counter" lang="en">
              {state.index + 1} / {total}
            </span>
          )}
        </div>

        <div className="om-ads-cinema-topbar-actions">
          <a
            href={activeMedia.src}
            download
            className="om-ads-cinema-icon-btn"
            aria-label={t('Download')}
            title={t('Download')}
            onClick={() => reportAdsClick('ads_workbench', 'download_asset', {
              sceneId: scenarioId,
              modality: activeMedia.isVideo ? 'video' : 'image',
              position: state.index,
            })}
          >
            <RiDownload2Line size={16} />
          </a>
          {onOpenStudioScene && (
            <Button
              variant="plain"
              type="button"
              className="om-ads-cinema-studio-cta"
              onClick={() => {
                reportAdsClick('ads_workbench', 'open_in_studio', {
                  sceneId: scenarioId,
                  modality: activeMedia.isVideo ? 'video' : 'image',
                  position: state.index,
                });
                const prompt = t('Refine {channel} ({size}) for {product}', {
                  channel: activeMedia.channel,
                  size: activeMedia.size,
                  product: productLabel,
                });
                onChange(null);
                onOpenStudioScene(
                  mediaEditorDestination(activeMedia.isVideo ? 'text-to-video' : 'text-to-image'),
                  prompt,
                );
              }}
            >
              <span>{activeMedia.isVideo ? t('Edit in Video Studio') : t('Edit in Image Studio')}</span>
              <RiArrowRightUpLine size={13} className="om-ads-cinema-studio-arrow" aria-hidden="true" />
            </Button>
          )}
          <Button
            variant="plain"
            type="button"
            className="om-ads-cinema-icon-btn om-ads-cinema-close"
            aria-label={t('Close')}
            onClick={() => {
              reportAdsDismiss('modal', 'close_button', { sceneId: scenarioId, modality: activeModality });
              onChange(null);
            }}
          >
            <RiCloseLine size={18} />
          </Button>
        </div>
      </header>

      <div className="om-ads-cinema-viewport">
        {total > 1 && (
          <Button
            variant="plain"
            type="button"
            className="om-ads-cinema-side-nav om-ads-cinema-side-nav--prev"
            aria-label={t('Previous')}
            onClick={event => {
              event.stopPropagation();
              goPrev();
            }}
          >
            <RiArrowLeftSLine size={20} />
          </Button>
        )}

        <div className="om-ads-cinema-stage" onClick={event => event.stopPropagation()}>
          {activeMedia.isVideo ? (
            <video
              key={activeMedia.src}
              src={activeMedia.src}
              poster={activeMedia.poster}
              controls
              autoPlay
              playsInline
              className="om-ads-cinema-media"
            />
          ) : (
            <img
              key={activeMedia.src}
              src={activeMedia.src}
              alt={activeMedia.title}
              className="om-ads-cinema-media"
            />
          )}
        </div>

        {total > 1 && (
          <Button
            variant="plain"
            type="button"
            className="om-ads-cinema-side-nav om-ads-cinema-side-nav--next"
            aria-label={t('Next')}
            onClick={event => {
              event.stopPropagation();
              goNext();
            }}
          >
            <RiArrowRightSLine size={20} />
          </Button>
        )}
      </div>

      {total > 1 && (
        <nav
          className="om-ads-cinema-filmstrip"
          aria-label={t('Switch kit asset')}
          onClick={event => event.stopPropagation()}
        >
          {state.items.map((item, idx) => {
            const isCurrent = idx === state.index;
            return (
              <Button
                variant="plain"
                key={`${item.src}-${idx}`}
                type="button"
                className="om-ads-cinema-thumb"
                data-active={isCurrent ? 'true' : undefined}
                aria-label={`${item.channel} (${item.size})`}
                aria-current={isCurrent ? 'true' : undefined}
                title={`${item.channel} · ${item.size}`}
                onClick={() => {
                  reportAdsClick('ads_workbench', 'select_work', {
                    sceneId: scenarioId,
                    modality: item.isVideo ? 'video' : 'image',
                    position: idx,
                  });
                  onChange({ ...state, index: idx });
                }}
              >
                <img src={item.poster || item.src} alt="" draggable={false} />
                {item.isVideo && (
                  <span className="om-ads-cinema-thumb-play" aria-hidden="true">
                    <RiPlayFill size={10} />
                  </span>
                )}
              </Button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
