import { DesktopPreviewFrame } from '../components/DesktopPreviewFrame';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import type { StudioDestination } from './creativeStudios';
import { reportCreativeClick } from './exploreTracking';
import { postGameAudioState } from './game/gameAudioPref';
import { coverUrl, genreCovers, prefetchGameFrameUrl, resolveGameFrameUrl } from './game/gameCatalogRuntime';
import type { GameGenre } from '../../../shared/game-contract';
import { RiArrowLeftSLine, RiArrowRightSLine, RiPlayFill, RiSparklingFill } from 'open-design-ui/icons';
import { safePrismMediaUrl, type ExploreEditorialSegment } from './explorePageClient';

const HOVER_PREVIEW_MUTED_AUDIO = { muted: true, volume: 0 } as const;

const track = (element: Parameters<typeof reportCreativeClick>[2], target: Parameters<typeof reportCreativeClick>[3]) =>
  reportCreativeClick('explore', 'explore_spotlight', element, target);

interface EditorialPick {
  id: string;
  title: string;
  meta: string;
  genreLabel: string;
  genre: GameGenre;
  cover: string;
  badge?: string;
  prelocalized?: boolean;
}

function resolveEditorialCover(pick: EditorialPick): string {
  const remote = safePrismMediaUrl(pick.cover);
  if (remote) return remote;
  return coverUrl({ id: pick.id, cover: pick.cover }) ?? genreCovers[pick.genre] ?? '';
}

interface BentoSegment {
  key: string;
  featured: EditorialPick;
  quad: readonly [EditorialPick, EditorialPick, EditorialPick, EditorialPick];
}

interface HoverPreviewState {
  pick: EditorialPick;
  slot: 'featured' | 'compact';
  position: number;
  left: number;
  top: number;
  width: number;
  height: number;
  fromX: number;
  fromY: number;
  fromScale: number;
}

const BENTO_SEGMENTS: readonly BentoSegment[] = [
  {
    key: 'seg-1',
    featured: {
      id: 'plants-vs-zombies',
      title: 'Garden vs Zombies',
      meta: 'Tower Defense · Play & Remix',
      genreLabel: 'Strategy',
      genre: 'strategy',
      cover: 'cover.webp',
      badge: 'Hot',
    },
    quad: [
      { id: 'fire-water-duo', title: 'Fire & Water Duo', meta: 'Co-op Platformer', genreLabel: 'Platformer', genre: 'platformer', cover: 'cover.webp' },
      { id: 'fruit-slash-frenzy', title: 'Fruit Slash Frenzy', meta: 'Arcade Slice', genreLabel: 'Arcade', genre: 'casual', cover: 'cover.webp' },
      { id: 'gold-miner', title: 'Gold Miner Classic', meta: 'Classic Arcade', genreLabel: 'Arcade', genre: 'casual', cover: 'cover.webp' },
      { id: 'dream-kitchen-chef', title: 'Dream Kitchen Chef', meta: 'Time Management', genreLabel: 'Casual', genre: 'casual', cover: 'cover.webp' },
    ],
  },
  {
    key: 'seg-2',
    featured: {
      id: 'big-hero-squad',
      title: 'Big Hero Squad',
      meta: 'Sci-Fi Squad Shooter · Play & Remix',
      genreLabel: 'Shooter',
      genre: 'shooter',
      cover: 'cover.webp',
      badge: 'Hot',
    },
    quad: [
      { id: 'billiards-3d-pro', title: '3D Billiards Pro', meta: '3D Sports', genreLabel: 'Sports', genre: 'casual', cover: 'cover.webp' },
      { id: 'hoop-dunk-master', title: 'Hoop Dunk Master', meta: 'Arcade Sports', genreLabel: 'Sports', genre: 'casual', cover: 'cover.webp' },
      { id: 'zuma-marble-blast', title: 'Zuma Marble Blast', meta: 'Marble Puzzle', genreLabel: 'Puzzle', genre: 'casual', cover: 'cover.webp' },
      { id: 'beach-soccer-pro', title: 'Beach Soccer Pro', meta: 'Sports Arcade', genreLabel: 'Sports', genre: 'casual', cover: 'cover.webp' },
    ],
  },
  {
    key: 'seg-3',
    featured: {
      id: 'shanghai-vice',
      title: 'Shanghai Vice: Bund Outlaw',
      meta: 'Neon Street Racing · Play & Remix',
      genreLabel: 'Racing',
      genre: 'racing',
      cover: 'cover.webp',
      badge: 'Hot',
    },
    quad: [
      { id: 'chibi-3kingdoms', title: 'Chibi Three Kingdoms', meta: 'Strategy Tactics', genreLabel: 'Strategy', genre: 'strategy', cover: 'cover.webp' },
      { id: 'boba-tea-adventure', title: 'Boba Tea Adventure', meta: 'Cozy Casual', genreLabel: 'Casual', genre: 'casual', cover: 'cover.webp' },
      { id: 'doomsday-escape-run', title: 'Doomsday Escape', meta: 'Action Shooter', genreLabel: 'Shooter', genre: 'shooter', cover: 'cover.webp' },
      { id: 'heroes-tactics-war', title: 'Heroes Tactics War', meta: 'Battle Strategy', genreLabel: 'Strategy', genre: 'strategy', cover: 'cover.webp' },
    ],
  },
];

function computePopoverRect(rect: DOMRect, slot: 'featured' | 'compact') {
  const scale = slot === 'compact' ? 1.28 : 1.09;
  const width = Math.round(Math.min(476, Math.max(284, rect.width * scale)));
  const height = Math.round(Math.min(278, Math.max(176, rect.height * scale + (slot === 'compact' ? 18 : 6))));
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const left = Math.round(Math.max(14, Math.min(vw - width - 14, cx - width / 2)));
  const top = Math.round(Math.max(64, Math.min(vh - height - 14, cy - height / 2)));
  const targetCx = left + width / 2;
  const targetCy = top + height / 2;
  const fromX = Math.round(cx - targetCx);
  const fromY = Math.round(cy - targetCy);
  const fromScale = Number(Math.max(0.68, Math.min(0.96, Math.min(rect.width / width, rect.height / height))).toFixed(3));
  return { left, top, width, height, fromX, fromY, fromScale };
}

function FloatingGameHoverPreview({
  preview,
  onOpen,
  onKeepOpen,
  onClose,
}: {
  preview: HoverPreviewState;
  onOpen: () => void;
  onKeepOpen: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [startupState, setStartupState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const startupFailedRef = useRef(false);
  const loadConfirmTimerRef = useRef<number | null>(null);
  const poster = resolveEditorialCover(preview.pick);
  const fallbackPoster = genreCovers[preview.pick.genre] ?? '';
  const frameReady = Boolean(liveUrl) && frameLoaded && startupState !== 'loading' && startupState !== 'failed';

  const markPreviewFailed = useCallback(() => {
    startupFailedRef.current = true;
    if (loadConfirmTimerRef.current !== null) {
      window.clearTimeout(loadConfirmTimerRef.current);
      loadConfirmTimerRef.current = null;
    }
    setFrameLoaded(false);
    setStartupState('failed');
  }, []);

  useEffect(() => {
    let cancelled = false;
    let frameReq: number | null = null;
    startupFailedRef.current = false;
    if (loadConfirmTimerRef.current !== null) {
      window.clearTimeout(loadConfirmTimerRef.current);
      loadConfirmTimerRef.current = null;
    }
    setLiveUrl(null);
    setFrameLoaded(false);
    setStartupState('idle');
    const id = preview.pick.id;
    const playPath = `/motion-api/games/${encodeURIComponent(id)}/play/index.html?gameStartup=1&omViewportGuard=1&audioBridge=1&omMuted=1`;
    // Wait until the 220ms FLIP expand animation has completely settled before fetching/mounting the live iframe.
    const bootTimer = window.setTimeout(() => {
      prefetchGameFrameUrl(id, { warm: true });
      void resolveGameFrameUrl(id, playPath).then(url => {
        if (cancelled || !url) return;
        frameReq = window.requestAnimationFrame(() => {
          if (!cancelled) setLiveUrl(url);
        });
      });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(bootTimer);
      if (frameReq !== null) window.cancelAnimationFrame(frameReq);
      if (loadConfirmTimerRef.current !== null) {
        window.clearTimeout(loadConfirmTimerRef.current);
        loadConfirmTimerRef.current = null;
      }
    };
  }, [preview.pick.id]);

  useEffect(() => {
    if (!liveUrl) return;
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const data = event.data as { type?: unknown; state?: unknown } | null;
      if (data?.type === 'opengame:startup') {
        if (data.state === 'failed') {
          markPreviewFailed();
        } else if (data.state === 'loading' || data.state === 'ready') {
          setStartupState(data.state);
        }
        return;
      }
      if (data?.type === 'vela:game-audio-ready' || data?.type === 'om:audio-guard-ready') {
        postGameAudioState(frame, HOVER_PREVIEW_MUTED_AUDIO);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [liveUrl, markPreviewFailed]);

  const handleFrameLoad = () => {
    if (startupFailedRef.current) return;
    const frame = frameRef.current;
    try {
      const doc = frame?.contentDocument;
      if (doc?.contentType && !/^text\/html\b/i.test(doc.contentType)) {
        markPreviewFailed();
        return;
      }
    } catch { /* cross-origin isolated frame cannot be inspected directly */ }
    postGameAudioState(frame, HOVER_PREVIEW_MUTED_AUDIO);
    try {
      frame?.contentWindow?.postMessage({ type: 'om:audio-mute', muted: true }, '*');
    } catch { /* cross-origin sandboxed frame ignores postMessage safely */ }
    if (loadConfirmTimerRef.current !== null) {
      window.clearTimeout(loadConfirmTimerRef.current);
    }
    // Defer one macrotask so any inline opengame:startup failure/loading postMessage
    // queued during HTML parse (e.g. 503 template fetch error) lands before fading in the iframe.
    loadConfirmTimerRef.current = window.setTimeout(() => {
      loadConfirmTimerRef.current = null;
      if (!startupFailedRef.current) setFrameLoaded(true);
    }, 0);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="om-editorial-hover-card"
      role="button"
      tabIndex={-1}
      data-live={frameReady ? 'true' : 'false'}
      style={{
        left: `${preview.left}px`,
        top: `${preview.top}px`,
        width: `${preview.width}px`,
        height: `${preview.height}px`,
        ['--hover-from-x' as string]: `${preview.fromX}px`,
        ['--hover-from-y' as string]: `${preview.fromY}px`,
        ['--hover-from-scale' as string]: preview.fromScale,
      }}
      onPointerEnter={onKeepOpen}
      onPointerLeave={onClose}
      onClick={onOpen}
    >
      <div className="om-editorial-hover-media">
        <img
          className="om-editorial-hover-poster"
          src={poster}
          alt=""
          draggable={false}
          decoding="sync"
          onError={event => {
            if (fallbackPoster && event.currentTarget.src !== fallbackPoster) {
              event.currentTarget.src = fallbackPoster;
            }
          }}
        />
        {liveUrl && startupState !== 'failed' && (
          <DesktopPreviewFrame
            ref={frameRef}
            className="om-editorial-hover-frame"
            src={liveUrl}
            title={preview.pick.title}
            sandbox={'allow-scripts allow-same-origin'}
            allow=""
            tabIndex={-1}
            aria-hidden="true"
            onLoad={handleFrameLoad}
            onError={markPreviewFailed}
          />
        )}
      </div>
      <div className="om-editorial-hover-scrim" aria-hidden="true" />
      <div className="om-editorial-hover-foot">
        <div className="om-editorial-hover-copy">
          <h4 className="om-editorial-hover-title">{preview.pick.title}</h4>
          <div className="om-editorial-hover-meta">
            <span className="om-editorial-hover-chip">{preview.pick.prelocalized ? preview.pick.genreLabel : t(preview.pick.genreLabel)}</span>
            <span>{t('1-Click Remix')}</span>
          </div>
        </div>
        <span className="om-editorial-hover-cta">
          <RiPlayFill size={11} />
          <span>{t('Play / Remix')}</span>
        </span>
      </div>
    </div>,
    document.body,
  );
}

export function ExploreBlackFridaySpotlight({
  segments: prismSegments,
  sectionLabel,
  onOpenGame,
}: {
  active: boolean;
  segments?: readonly ExploreEditorialSegment[];
  sectionLabel?: string;
  onNavigate?: (target: StudioDestination, prompt: string) => void;
  onOpenMotionEditor?: () => void;
  motionEditorDisabled?: boolean;
  onOpenBlackFriday?: (trigger: HTMLButtonElement) => void;
  onModelHub?: (id: string) => void;
  onOpenGame?: (id?: string, view?: 'templates') => void;
}) {
  const { t } = useI18n();
  const segments: readonly BentoSegment[] = prismSegments?.length
    ? prismSegments.map(seg => ({
      key: seg.key,
      featured: { ...seg.featured, cover: seg.featured.cover || 'cover.webp', prelocalized: true },
      quad: [
        { ...seg.quad[0], cover: seg.quad[0].cover || 'cover.webp', prelocalized: true },
        { ...seg.quad[1], cover: seg.quad[1].cover || 'cover.webp', prelocalized: true },
        { ...seg.quad[2], cover: seg.quad[2].cover || 'cover.webp', prelocalized: true },
        { ...seg.quad[3], cover: seg.quad[3].cover || 'cover.webp', prelocalized: true },
      ] as const,
    }))
    : BENTO_SEGMENTS;
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const trackHalfRef = useRef<HTMLDivElement | null>(null);
  const lastScrollLeftRef = useRef(0);
  const wrappingRef = useRef(false);
  const hoverOpenTimerRef = useRef<number | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const [hasScrolled, setHasScrolled] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);

  const clearHoverTimers = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearHoverTimers(), [clearHoverTimers]);

  const scheduleHoverOpen = useCallback((pick: EditorialPick, slot: 'featured' | 'compact', position: number, el: HTMLElement) => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
    }
    hoverOpenTimerRef.current = window.setTimeout(() => {
      hoverOpenTimerRef.current = null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setHoverPreview({ pick, slot, position, ...computePopoverRect(rect, slot) });
    }, 90);
  }, []);

  const scheduleHoverClose = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      setHoverPreview(null);
    }, 110);
  }, []);

  const keepHoverOpen = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const normalizeLoop = useCallback(() => {
    const scroller = scrollerRef.current;
    const half = trackHalfRef.current;
    if (!scroller || !half || wrappingRef.current) return;
    const loopWidth = half.offsetWidth + 10;
    if (loopWidth <= 0) return;
    const current = scroller.scrollLeft;
    const delta = current - lastScrollLeftRef.current;
    if (delta >= 0 && current >= loopWidth) {
      wrappingRef.current = true;
      scroller.scrollLeft = current - loopWidth;
      lastScrollLeftRef.current = scroller.scrollLeft;
      wrappingRef.current = false;
      return;
    }
    if (delta < 0 && current <= 1 && hasScrolled) {
      wrappingRef.current = true;
      scroller.scrollLeft = current + loopWidth;
      lastScrollLeftRef.current = scroller.scrollLeft;
      wrappingRef.current = false;
      return;
    }
    lastScrollLeftRef.current = current;
  }, [hasScrolled]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const onScroll = ({ target }: Event) => {
      // Sibling carousels scroll automatically without moving the preview's anchor.
      if (target !== window && !(target instanceof Node && target.contains(scroller))) return;
      clearHoverTimers();
      setHoverPreview(null);
      if (target !== scroller) return;
      if (scroller.scrollLeft > 12 && !hasScrolled) setHasScrolled(true);
      normalizeLoop();
    };
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, [clearHoverTimers, hasScrolled, normalizeLoop]);

  const scrollByStep = useCallback((direction: 1 | -1) => {
    clearHoverTimers();
    setHoverPreview(null);
    const scroller = scrollerRef.current;
    const half = trackHalfRef.current;
    if (!scroller || !half) return;
    const loopWidth = half.offsetWidth + 10;
    const step = Math.max(460, Math.round(scroller.clientWidth * 0.68));
    if (direction === -1 && scroller.scrollLeft < step && loopWidth > 0) {
      wrappingRef.current = true;
      scroller.scrollLeft += loopWidth;
      lastScrollLeftRef.current = scroller.scrollLeft;
      wrappingRef.current = false;
    } else if (direction === 1 && scroller.scrollLeft >= loopWidth && loopWidth > 0) {
      wrappingRef.current = true;
      scroller.scrollLeft -= loopWidth;
      lastScrollLeftRef.current = scroller.scrollLeft;
      wrappingRef.current = false;
    }
    setHasScrolled(true);
    scroller.scrollBy({ left: direction * step, behavior: 'smooth' });
  }, [clearHoverTimers]);

  const renderCard = (pick: EditorialPick, slot: 'featured' | 'compact', position: number, keyPrefix: string, quadIdx?: number) => {
    const poster = resolveEditorialCover(pick);
    const fallback = genreCovers[pick.genre] ?? '';
    const isFeatured = slot === 'featured';
    const fieldPrefix = keyPrefix === 'a'
      ? (isFeatured ? 'featured' : (quadIdx !== undefined ? `quad.${quadIdx}` : undefined))
      : undefined;
    return (
      <Button
        key={`${keyPrefix}-${pick.id}`}
        variant="plain"
        type="button"
        className="om-editorial-pick-card"
        data-scene={pick.id}
        data-slot={slot}
        data-clickable="true"
        aria-label={`${pick.title} — ${t('Play / Remix')}`}
        onPointerEnter={event => {
          if (event.pointerType === 'touch') return;
          scheduleHoverOpen(pick, slot, position, event.currentTarget);
        }}
        onPointerLeave={scheduleHoverClose}
        onClick={() => {
          clearHoverTimers();
          setHoverPreview(null);
          track('slide_action', { slide: pick.id, position, studio: 'game' });
          onOpenGame?.(pick.id);
        }}
      >
        <img
          className="om-editorial-pick-art"
          src={poster}
          alt=""
          draggable={false}
          loading={keyPrefix === 'a' && position < 6 ? 'eager' : 'lazy'}
          decoding="async"
          onError={(event) => {
            if (fallback && event.currentTarget.src !== fallback) {
              event.currentTarget.src = fallback;
            }
          }}
        />
        {pick.badge && (
          <span className="om-editorial-pick-badge" aria-hidden="true">
            <RiSparklingFill size={11} />
            <span data-prism-field={fieldPrefix ? `${fieldPrefix}.badge` : undefined}>{pick.prelocalized ? pick.badge : t(pick.badge)}</span>
          </span>
        )}
        <div className="om-editorial-pick-scrim" aria-hidden="true" />
        <div className="om-editorial-pick-footer">
          <div className="om-editorial-pick-copy">
            {isFeatured && <span className="om-editorial-pick-meta" data-prism-field={fieldPrefix ? `${fieldPrefix}.meta` : undefined}>{pick.prelocalized ? pick.meta : t(pick.meta)}</span>}
            <h3 className="om-editorial-pick-title" data-prism-field={fieldPrefix ? `${fieldPrefix}.title` : undefined}>{pick.title}</h3>
          </div>
          <span className="om-editorial-pick-cta">
            <RiPlayFill size={10} />
            <span>{t('Play / Remix')}</span>
          </span>
        </div>
      </Button>
    );
  };

  const renderHalf = (prefix: 'a' | 'b', ref?: React.RefObject<HTMLDivElement | null>) => (
    <div className="om-editorial-bento-half" ref={ref} aria-hidden={prefix === 'b' ? true : undefined}>
      {segments.map((segment, segIdx) => (
        <div
          key={`${prefix}-${segment.key}`}
          className="om-editorial-bento-segment"
          data-prism-segment-idx={prefix === 'a' ? segIdx : undefined}
        >
          {renderCard(segment.featured, 'featured', segIdx * 5, prefix)}
          <div className="om-editorial-bento-quad">
            {segment.quad.map((item, qIdx) => renderCard(item, 'compact', segIdx * 5 + 1 + qIdx, prefix, qIdx))}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <section
      className="om-editorial-picks"
      data-bf-spotlight="true"
      aria-label={sectionLabel || t('Play Hot Games, Remix in 1 Click')}
    >
      <div className="om-editorial-rail-wrap">
        {hasScrolled && (
          <Button
            variant="plain"
            type="button"
            className="om-editorial-rail-nav om-editorial-rail-nav-prev"
            aria-label={t('Previous')}
            onClick={() => scrollByStep(-1)}
          >
            <RiArrowLeftSLine size={20} />
          </Button>
        )}
        <div className="om-editorial-rail-scroller" ref={scrollerRef} data-layout="bento-infinite">
          <div className="om-editorial-rail-track">
            {renderHalf('a', trackHalfRef)}
            {renderHalf('b')}
          </div>
        </div>
        <Button
          variant="plain"
          type="button"
          className="om-editorial-rail-nav om-editorial-rail-nav-next"
          aria-label={t('Next')}
          onClick={() => scrollByStep(1)}
        >
          <RiArrowRightSLine size={20} />
        </Button>
      </div>
      {hoverPreview && (
        <FloatingGameHoverPreview
          key={hoverPreview.pick.id}
          preview={hoverPreview}
          onKeepOpen={keepHoverOpen}
          onClose={scheduleHoverClose}
          onOpen={() => {
            clearHoverTimers();
            const target = hoverPreview;
            setHoverPreview(null);
            track('slide_action', { slide: target.pick.id, position: target.position, studio: 'game' });
            onOpenGame?.(target.pick.id);
          }}
        />
      )}
    </section>
  );
}
