import { aspectRatioLabel } from './showcaseAspectRatio';
import '../../../packages/design-system/studio/discovery.css';
import './sceneDiscovery.css';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDialogBehavior } from '../components/ui/useDialogBehavior';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useI18n } from '../i18n/I18n';
import { useNanoPrompts } from './model-hubs/useNanoPrompts';
import type { HubShowcaseCase } from './modelHubs';
import { newTrackingId } from './pageTracking';
import { useTemplateImpressions } from './useTemplateImpressions';
import { X_VIDEO_ESCAPE_EVENT, isXVideoUrl, xVideoDocument } from './xVideoEmbed';
import { RiArrowLeftSLine, RiArrowRightSLine, RiArrowRightUpLine, RiCloseLine, RiFileCopyLine, RiImageLine, RiMovieLine } from 'open-design-ui/icons';

export interface ShowcaseCaseEntry extends HubShowcaseCase {
  readonly categoryLabel?: string;
  readonly sourceModelLabel?: string;
  readonly sourceHubId?: string;
}

export interface ShowcaseRemixMeta {
  area: 'card' | 'detail';
  position: number;
  promptEdited: boolean;
}

export interface ModelShowcaseGalleryProps {
  /** Resets category filter, lightbox, and hover playback when switching models/views. */
  galleryKey: string;
  title: string;
  summary: ReactNode;
  summaryNote?: ReactNode;
  defaultModelLabel: string;
  cases: readonly ShowcaseCaseEntry[];
  emptyKind: 'image' | 'video';
  emptyTitle?: string;
  emptyBody?: string;
  headingLevel?: 1 | 2;
  searchQuery?: string;
  topSlot?: ReactNode;
  headerPromo?: ReactNode;
  headerCta?: ReactNode;
  emptyCta?: ReactNode;
  /** Displays the source model name chip on cards when blending multiple models. */
  showCardModelBadge?: boolean;
  /** Silently autoplays first-fold direct video templates while visible without requiring hover. */
  autoPlayFirstFold?: boolean;
  /** Pauses ambient video playback when the parent view is hidden or inactive. */
  active?: boolean;
  onRemix: (item: ShowcaseCaseEntry, promptText: string, meta: ShowcaseRemixMeta) => void;
  onOpenDetail?: (item: ShowcaseCaseEntry, position: number, selectedTag: string) => void;
  onSelectCategory?: (nextTag: string) => void;
  onCopyPrompt?: (item: ShowcaseCaseEntry, status: 'clipboard_written' | 'failed') => void;
  impressionTracking?: {
    enabled: boolean;
    resultKeyPrefix: string;
    onCardImpression: (item: ShowcaseCaseEntry, position: number, selectedTag: string, resultKey: string) => boolean;
  };
  onToast?: (message: string, tone: 'info' | 'error') => void;
}

export function columnsForWidth(width: number): number {
  return width >= 1180 ? 4 : width >= 820 ? 3 : width >= 520 ? 2 : 1;
}

function useMasonryColumns(containerRef: React.RefObject<HTMLElement | null>) {
  const [count, setCount] = useState(() => columnsForWidth(typeof window !== 'undefined' ? window.innerWidth : 1280));
  useEffect(() => {
    const sync = () => {
      const width = containerRef.current?.clientWidth || window.innerWidth;
      const next = columnsForWidth(width);
      setCount(prev => (prev === next ? prev : next));
    };
    sync();
    const el = containerRef.current;
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (el) ro?.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [containerRef]);
  return count;
}

function packMasonryColumns(items: readonly ShowcaseCaseEntry[], columnCount: number): ShowcaseCaseEntry[][] {
  const columns: ShowcaseCaseEntry[][] = Array.from({ length: columnCount }, () => []);
  const heights = new Array<number>(columnCount).fill(0);
  for (const item of items) {
    const target = heights.indexOf(Math.min(...heights));
    columns[target].push(item);
    heights[target] += 1 / Math.max(0.5, item.aspectRatio || 16 / 9) + 0.06;
  }
  return columns;
}

function ShowcaseHoverVideo({ src, poster, ambient = false, active = true }: { src: string; poster: string; ambient?: boolean; active?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [inView, setInView] = useState(!ambient);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  useEffect(() => {
    if (!ambient) {
      setInView(true);
      return;
    }
    const video = ref.current;
    if (!video || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        setInView(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.15 },
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, [ambient, src]);
  useEffect(() => {
    const video = ref.current;
    if (!video || failed || isXVideoUrl(src)) return;
    const sync = () => {
      video.defaultMuted = true;
      video.muted = true;
      if (active && inView && !document.hidden) {
        void video.play?.()?.catch?.(() => { /* Static poster stays visible if autoplay is blocked. */ });
      } else {
        video.pause?.();
      }
    };
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      document.removeEventListener('visibilitychange', sync);
      video.pause?.();
    };
  }, [src, failed, active, inView]);
  if (isXVideoUrl(src)) {
    return (
      <iframe
        className="om-hub-showcase-video"
        srcDoc={xVideoDocument(src, poster, false, true)}
        sandbox="allow-scripts"
        allow="autoplay"
        tabIndex={-1}
        aria-hidden="true"
        title=""
      />
    );
  }
  if (failed) return null;
  return (
    <video
      ref={ref}
      className="om-hub-showcase-video"
      src={src}
      poster={poster}
      muted
      loop
      playsInline
      autoPlay
      preload="metadata"
      aria-hidden="true"
      onError={() => setFailed(true)}
    />
  );
}

/**
 * Editorial showcase wall + lightbox shared between standalone ModelHub pages
 * and in-studio Community galleries for Image and Video generation.
 */
export function ModelShowcaseGallery({
  galleryKey,
  title,
  summary,
  summaryNote,
  defaultModelLabel,
  cases,
  emptyKind,
  emptyTitle,
  emptyBody,
  headingLevel = 1,
  searchQuery = '',
  topSlot,
  headerPromo,
  headerCta,
  emptyCta,
  showCardModelBadge = false,
  autoPlayFirstFold = false,
  active = true,
  onRemix,
  onOpenDetail,
  onSelectCategory,
  onCopyPrompt,
  impressionTracking,
  onToast,
}: ModelShowcaseGalleryProps) {
  const { t, locale } = useI18n();
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [hoveredCaseId, setHoveredCaseId] = useState<string | null>(null);
  const [failedVideoUrls, setFailedVideoUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));
  const { prompts, withPrompt, waitingForPrompt } = useNanoPrompts(
    locale, active ? `${galleryKey}:${selectedTag}` : null,
    emptyKind === 'image' && cases.some(item => item.sourceHubId === 'nano-banana-3'),
  );
  const detailOpen = activeCaseId !== null && !waitingForPrompt(activeCaseId);
  const [lightboxPrompt, setLightboxPrompt] = useState('');
  const localToast = useToast();
  const showToast = onToast ?? ((message: string, tone: 'info' | 'error') => localToast.showToast(message, tone, 'feedback'));
  const dialogRef = useRef<HTMLDivElement>(null);
  const lightboxIframeRef = useRef<HTMLIFrameElement>(null);
  const [iframeDismissToken] = useState(() => newTrackingId());
  useDialogBehavior({ open: detailOpen, containerRef: dialogRef, onClose: () => setActiveCaseId(null) });
  useEffect(() => {
    if (!activeCaseId) return;
    const onMessage = (event: MessageEvent) => {
      if (
        event.source === lightboxIframeRef.current?.contentWindow
        && event.data?.type === X_VIDEO_ESCAPE_EVENT
        && event.data?.token === iframeDismissToken
      ) {
        setActiveCaseId(null);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeCaseId, iframeDismissToken]);

  const showcaseRef = useRef<HTMLElement>(null);
  const masonryCount = useMasonryColumns(showcaseRef);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [tabIndicator, setTabIndicator] = useState<{ left: number; top: number; width: number; ready: boolean }>({ left: 0, top: 0, width: 0, ready: false });

  useEffect(() => {
    setSelectedTag('all');
    setActiveCaseId(null);
    setHoveredCaseId(null);
    setFailedVideoUrls(new Set());
  }, [galleryKey]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const pref = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(pref.matches);
    pref.addEventListener('change', onChange);
    return () => pref.removeEventListener('change', onChange);
  }, []);

  const activeCasePrompt = activeCaseId ? prompts?.[activeCaseId] || cases.find(item => item.id === activeCaseId)?.prompt : undefined;
  const lastSeededPromptRef = useRef<{ id: string; translated: string } | null>(null);

  useLayoutEffect(() => {
    if (!activeCaseId || activeCasePrompt === undefined) {
      lastSeededPromptRef.current = null;
      return;
    }
    const nextTranslated = t(activeCasePrompt);
    const prev = lastSeededPromptRef.current;
    if (!prev || prev.id !== activeCaseId) {
      lastSeededPromptRef.current = { id: activeCaseId, translated: nextTranslated };
      setLightboxPrompt(nextTranslated);
      return;
    }
    if (prev.translated !== nextTranslated) {
      setLightboxPrompt(current => (current === prev.translated ? nextTranslated : current));
      lastSeededPromptRef.current = { id: activeCaseId, translated: nextTranslated };
    }
  }, [activeCaseId, activeCasePrompt, t]);

  useEffect(() => {
    if (!activeCaseId) return;
    const pool = cases.filter(item => selectedTag === 'all' || item.tag === selectedTag);
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const idx = pool.findIndex(item => item.id === activeCaseId);
        if (idx === -1 || pool.length <= 1) return;
        event.preventDefault();
        const nextIdx = (idx + (event.key === 'ArrowRight' ? 1 : -1) + pool.length) % pool.length;
        setActiveCaseId(pool[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCaseId, cases, selectedTag]);

  useLayoutEffect(() => {
    const sync = () => {
      const container = tabsRef.current;
      if (!container) return;
      const active = container.querySelector<HTMLButtonElement>('[data-active="true"]');
      if (!active) return;
      setTabIndicator(prev => ({
        left: active.offsetLeft,
        top: active.offsetTop + active.offsetHeight,
        width: active.offsetWidth,
        ready: prev.width > 0 || prev.ready,
      }));
    };
    sync();
    const raf = requestAnimationFrame(() => {
      setTabIndicator(prev => (prev.width > 0 ? { ...prev, ready: true } : prev));
    });
    const container = tabsRef.current;
    const ro = container && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (container) ro?.observe(container);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [selectedTag, galleryKey, cases.length, locale]);

  const categoryLabels = new Map(cases.map(item => [item.tag, item.categoryLabel
    ? t(item.categoryLabel, undefined, 'visual template category')
    : t(item.tag)]));

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredCases: ShowcaseCaseEntry[] = cases.filter(item => {
    if (selectedTag !== 'all' && item.tag !== selectedTag) return false;
    if (!normalizedQuery) return true;
    return [item.title, t(item.title), item.tag, categoryLabels.get(item.tag) ?? item.tag, item.prompt, prompts?.[item.id] || t(item.prompt), item.sourceModelLabel ?? '']
      .some(field => field.toLowerCase().includes(normalizedQuery));
  });

  const caseIndexById = new Map(filteredCases.map((item, idx) => [item.id, idx]));
  const masonryColumns = packMasonryColumns(filteredCases, Math.min(masonryCount, Math.max(1, filteredCases.length)));

  const impressionResultKey = `${impressionTracking?.resultKeyPrefix ?? galleryKey}:${selectedTag}`;
  const impressionCatalogKey = `${impressionResultKey}:${masonryCount}:${filteredCases.map(item => item.id).join(',')}`;
  useTemplateImpressions(
    showcaseRef,
    impressionCatalogKey,
    Boolean(impressionTracking?.enabled) && filteredCases.length > 0 && !activeCaseId,
    impressionResultKey,
    templateId => {
      if (!impressionTracking?.enabled || activeCaseId) return false;
      const position = caseIndexById.get(templateId) ?? -1;
      if (position < 0) return false;
      const entry = filteredCases[position];
      if (!entry) return false;
      return impressionTracking.onCardImpression(entry, position + 1, selectedTag, impressionResultKey);
    },
    'data-template-id',
  );

  const selectCategory = (nextTag: string) => {
    if (nextTag === selectedTag) return;
    onSelectCategory?.(nextTag);
    setSelectedTag(nextTag);
  };

  const openDetail = (item: ShowcaseCaseEntry, position: number) => {
    withPrompt(item.id, item.prompt, () => {
      onOpenDetail?.(item, position, selectedTag);
      setActiveCaseId(item.id);
    });
  };

  const triggerRemix = (item: ShowcaseCaseEntry, area: 'card' | 'detail', position: number, promptOverride?: string) => {
    withPrompt(item.id, item.prompt, original => {
      const defaultPrompt = t(original).trim();
      const prompt = (promptOverride ?? defaultPrompt).trim();
      setActiveCaseId(null);
      onRemix(original === item.prompt ? item : { ...item, prompt: original }, prompt, {
        area, position, promptEdited: prompt !== defaultPrompt,
      });
    });
  };

  return (
    <>
      {topSlot}
      <header className="om-hub-editorial-header">
        <div className="om-hub-editorial-main">
          <div className="om-hub-editorial-title-block">
            <div className="om-hub-editorial-heading-row">
              {headingLevel === 1 ? <h1>{title}</h1> : <h2>{title}</h2>}
              {headerPromo}
            </div>
            <p>{summary}</p>
            {summaryNote && <p className="om-muted">{summaryNote}</p>}
          </div>

          <div className="om-hub-editorial-controls">
            {categoryLabels.size > 1 && (
              <div ref={tabsRef} className="om-hub-editorial-tabs" role="tablist" aria-label={t('Showcase categories')}>
                <Button
                  type="button"
                  variant="plain"
                  role="tab"
                  aria-selected={selectedTag === 'all'}
                  className="om-hub-editorial-tab"
                  data-active={selectedTag === 'all' ? 'true' : undefined}
                  onClick={() => selectCategory('all')}
                >
                  {t('All')}
                </Button>
                {Array.from(categoryLabels).map(([tagKey, tagLabel]) => (
                  <Button
                    key={tagKey}
                    type="button"
                    variant="plain"
                    role="tab"
                    aria-selected={selectedTag === tagKey}
                    className="om-hub-editorial-tab"
                    data-active={selectedTag === tagKey ? 'true' : undefined}
                    onClick={() => selectCategory(tagKey)}
                  >
                    {tagLabel}
                  </Button>
                ))}
                <span
                  className="om-hub-editorial-indicator"
                  aria-hidden="true"
                  data-ready={tabIndicator.ready ? 'true' : undefined}
                  style={{
                    width: `${tabIndicator.width}px`,
                    transform: `translate3d(${tabIndicator.left}px, ${tabIndicator.top}px, 0)`,
                    opacity: tabIndicator.width > 0 ? 1 : 0,
                  }}
                />
              </div>
            )}

            {headerCta && (
              <>
                {categoryLabels.size > 1 && <span className="om-hub-editorial-divider" aria-hidden="true" />}
                {headerCta}
              </>
            )}
          </div>
        </div>
      </header>

      <section ref={showcaseRef} className="om-hub-showcase" aria-label={title}>
        {filteredCases.length > 0 ? (
          <div key={`${galleryKey}-${selectedTag}`} className="om-hub-masonry">
            {masonryColumns.map((column, colIndex) => (
              <div
                key={colIndex}
                className="om-hub-masonry-col"
                style={{ animationDelay: `${colIndex * 28}ms` }}
              >
                {column.map((item, rowIndex) => {
                  const itemTitle = t(item.title);
                  const itemPosition = (caseIndexById.get(item.id) ?? -1) + 1;
                  const isVideo = item.destination.scene.modality === 'video';
                  const kindLabel = t(isVideo ? 'Video template' : 'Image template');
                  const eagerPoster = rowIndex < 2;
                  const ambientFirstFold = Boolean(
                    autoPlayFirstFold && active && rowIndex === 0 && colIndex < 2 && isVideo && item.video && !isXVideoUrl(item.video) && !activeCaseId && !reducedMotion,
                  );
                  const playingHoverVideo = Boolean(
                    isVideo && item.video && hoveredCaseId === item.id && !activeCaseId && !reducedMotion,
                  );
                  const showPreviewVideo = Boolean(ambientFirstFold || playingHoverVideo);
                  return (
                    <div
                      key={item.id}
                      className="om-hub-showcase-card"
                      data-template-id={item.id}
                      data-playing={showPreviewVideo ? 'true' : undefined}
                      onMouseEnter={() => setHoveredCaseId(item.id)}
                      onMouseLeave={() => setHoveredCaseId(prev => (prev === item.id ? null : prev))}
                      onFocus={() => setHoveredCaseId(item.id)}
                      onBlur={event => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                          setHoveredCaseId(prev => (prev === item.id ? null : prev));
                        }
                      }}
                    >
                      <div className="om-hub-showcase-media" style={{ aspectRatio: String(item.aspectRatio) }}>
                        <Button
                          type="button"
                          variant="plain"
                          className="om-hub-showcase-open"
                          aria-label={itemTitle}
                          onClick={() => openDetail(item, itemPosition)}
                        >
                          <img src={item.poster} alt="" loading={eagerPoster ? 'eager' : 'lazy'} referrerPolicy="no-referrer" />
                          <span
                            className="om-hub-showcase-kind"
                            data-kind={isVideo ? 'video' : 'image'}
                            title={kindLabel}
                          >
                            {isVideo ? <RiMovieLine size={11} /> : <RiImageLine size={11} />}
                          </span>
                          {showCardModelBadge && item.sourceModelLabel && (
                            <span className="om-hub-showcase-model-tag">{item.sourceModelLabel}</span>
                          )}
                        </Button>
                        {showPreviewVideo && item.video && (
                          <div className="om-hub-showcase-preview" aria-hidden="true">
                            <ShowcaseHoverVideo src={item.video} poster={item.poster} ambient={!playingHoverVideo} active={active && !activeCaseId} />
                          </div>
                        )}
                        <div className="om-hub-showcase-overlay">
                          <strong className="om-hub-showcase-title" title={itemTitle} aria-hidden="true">{itemTitle}</strong>
                          <Button
                            type="button"
                            variant="plain"
                            className="om-hub-showcase-cta"
                            onClick={() => triggerRemix(item, 'card', itemPosition)}
                          >
                            <span>{t('Remix this')}</span>
                            <RiArrowRightUpLine size={13} />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        ) : (
          <div className="om-hub-showcase-empty">
            {emptyKind === 'video' ? <RiMovieLine size={24} /> : <RiImageLine size={24} />}
            <strong>{emptyTitle ?? t('Templates coming soon')}</strong>
            <p>{emptyBody ?? t('Curated {model} templates will appear here soon. You can start creating in the studio right now.', { model: defaultModelLabel })}</p>
            {emptyCta}
          </div>
        )}
      </section>

      {detailOpen && (() => {
        const currentIndex = filteredCases.findIndex(entry => entry.id === activeCaseId);
        const activeCase = currentIndex >= 0 ? filteredCases[currentIndex] : cases.find(entry => entry.id === activeCaseId);
        if (!activeCase) return null;
        const activeTitle = t(activeCase.title);
        const activeAspect = aspectRatioLabel(activeCase.aspectRatio);
        const activeModelLabel = activeCase.sourceModelLabel ?? defaultModelLabel;
        const isVideoCase = activeCase.destination.scene.modality === 'video';
        const videoCandidates = [activeCase.videoHd, activeCase.video]
          .filter((url, idx, list): url is string => Boolean(url) && list.indexOf(url) === idx);
        const activeVideoUrl = videoCandidates.find(url => !failedVideoUrls.has(url)) ?? null;
        const canCycle = filteredCases.length > 1 && currentIndex >= 0;
        const stepCase = (delta: number) => {
          if (!canCycle) return;
          const nextIdx = (currentIndex + delta + filteredCases.length) % filteredCases.length;
          setActiveCaseId(filteredCases[nextIdx].id);
        };
        const handleCopyPrompt = async () => {
          const text = lightboxPrompt.trim();
          if (!text) return;
          try {
            await navigator.clipboard.writeText(text);
            onCopyPrompt?.(activeCase, 'clipboard_written');
            showToast(t('Copied'), 'info');
          } catch {
            onCopyPrompt?.(activeCase, 'failed');
            showToast(t('Could not copy. Select and copy the text manually.'), 'error');
          }
        };
        return createPortal(
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="om-hub-lightbox-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={activeTitle}
            onClick={event => {
              if (event.target === event.currentTarget) setActiveCaseId(null);
            }}
          >
            <div
              className="om-hub-lightbox-shell"
              onClick={event => {
                if (event.target === event.currentTarget) setActiveCaseId(null);
              }}
            >
              {canCycle && (
                <Button
                  type="button"
                  variant="plain"
                  className="om-hub-lightbox-nav"
                  aria-label={t('Previous showcase')}
                  onClick={() => stepCase(-1)}
                >
                  <RiArrowLeftSLine size={22} />
                </Button>
              )}

              <div className="om-hub-lightbox">
                <img
                  className="om-hub-lightbox-aura"
                  src={activeCase.poster}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                />
                <div className="om-hub-lightbox-stage">
                  <div
                    className="om-hub-lightbox-media"
                    data-portrait={activeCase.aspectRatio < 0.9 ? 'true' : undefined}
                    style={{ aspectRatio: String(activeCase.aspectRatio) }}
                  >
                    {activeVideoUrl ? (
                      isXVideoUrl(activeVideoUrl) ? (
                        <iframe
                          ref={lightboxIframeRef}
                          key={activeVideoUrl}
                          className="om-hub-lightbox-video"
                          srcDoc={xVideoDocument(activeVideoUrl, activeCase.poster, true, !reducedMotion, iframeDismissToken)}
                          sandbox="allow-scripts"
                          allow="autoplay; fullscreen"
                          title={activeTitle}
                        />
                      ) : (
                        <video
                          key={activeVideoUrl}
                          className="om-hub-lightbox-video"
                          src={activeVideoUrl}
                          poster={activeCase.poster}
                          controls
                          autoPlay={!reducedMotion}
                          loop
                          muted
                          playsInline
                          onError={() => {
                            setFailedVideoUrls(prev => {
                              if (prev.has(activeVideoUrl)) return prev;
                              const next = new Set(prev);
                              next.add(activeVideoUrl);
                              return next;
                            });
                          }}
                        />
                      )
                    ) : (
                      <img src={activeCase.poster} alt={activeTitle} referrerPolicy="no-referrer" />
                    )}
                  </div>
                </div>

                <aside className="om-hub-lightbox-panel">
                  <div className="om-hub-lightbox-top">
                    <span className="om-hub-lightbox-index">
                      {currentIndex >= 0
                        ? `${String(currentIndex + 1).padStart(2, '0')} / ${String(filteredCases.length).padStart(2, '0')}`
                        : activeModelLabel}
                    </span>
                    <div className="om-hub-lightbox-top-actions">
                      {canCycle && (
                        <div className="om-hub-lightbox-top-nav">
                          <Button
                            type="button"
                            variant="plain"
                            className="om-hub-lightbox-close"
                            aria-label={t('Previous showcase')}
                            onClick={() => stepCase(-1)}
                          >
                            <RiArrowLeftSLine size={18} />
                          </Button>
                          <Button
                            type="button"
                            variant="plain"
                            className="om-hub-lightbox-close"
                            aria-label={t('Next showcase')}
                            onClick={() => stepCase(1)}
                          >
                            <RiArrowRightSLine size={18} />
                          </Button>
                        </div>
                      )}
                      <Button
                        type="button"
                        variant="plain"
                        className="om-hub-lightbox-close"
                        aria-label={t('Close preview')}
                        onClick={() => setActiveCaseId(null)}
                      >
                        <RiCloseLine size={18} />
                      </Button>
                    </div>
                  </div>

                  <div className="om-hub-lightbox-heading">
                    <h2 className="om-hub-lightbox-title">{activeTitle}</h2>
                    <div className="om-hub-lightbox-chips">
                      <span>{activeModelLabel}</span>
                      <span>{activeAspect}</span>
                      {isVideoCase && <span>{t('{seconds}s', { seconds: Math.round(activeCase.durationSec ?? 5) })}</span>}
                      {activeCase.author && activeCase.sourceUrl && (
                        <a
                          className="om-hub-lightbox-credit"
                          href={activeCase.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{activeCase.author}</span>
                          <RiArrowRightUpLine size={12} />
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="om-hub-lightbox-prompt-box">
                    <div className="om-hub-lightbox-prompt-head">
                      <span>{t('Prompt')}</span>
                      <Button type="button" variant="plain" className="om-hub-lightbox-copy" onClick={handleCopyPrompt}>
                        <RiFileCopyLine size={13} />
                        <span>{t('Copy')}</span>
                      </Button>
                    </div>
                    <textarea
                      className="om-hub-lightbox-prompt"
                      value={lightboxPrompt}
                      onChange={event => setLightboxPrompt(event.target.value)}
                      rows={5}
                      aria-label={t('Showcase prompt')}
                    />
                  </div>

                  <div className="om-hub-lightbox-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-lightbox-cta"
                      onClick={() => triggerRemix(activeCase, 'detail', currentIndex + 1, lightboxPrompt)}
                    >
                      <span>{t('Remix this look')}</span>
                    </Button>
                  </div>
                </aside>
              </div>

              {canCycle && (
                <Button
                  type="button"
                  variant="plain"
                  className="om-hub-lightbox-nav"
                  aria-label={t('Next showcase')}
                  onClick={() => stepCase(1)}
                >
                  <RiArrowRightSLine size={22} />
                </Button>
              )}
            </div>
          </div>,
          document.body,
        );
      })()}
      {!onToast && <StudioToastViewport {...localToast} />}
    </>
  );
}
