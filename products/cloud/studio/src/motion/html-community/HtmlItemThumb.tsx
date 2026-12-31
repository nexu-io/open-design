import { useEffect, useId, useRef, useState } from 'react';
import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { Skeleton } from '../../components/ui/Skeleton';
import '../../design/design.css';
import { ScaledPreviewThumb } from '../../design/ScaledPreviewThumb';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiVolumeMuteLine, RiVolumeUpLine } from 'open-design-ui/icons';
import { apiUrl } from '../../../../shared/api-paths';
import { hostedGamePreviewUrl } from '../hostedGamePreviews';
import { CATEGORY_VISUAL_META } from './htmlCommunityVisuals';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

const MAX_LIVE_EMBED_SLOTS = 3;
const HOVER_EMBED_DELAY_MS = 220;

type LiveSlotEntry = {
  priority: boolean;
  evict: () => void;
};

type LiveWaiter = {
  priority: boolean;
  grant: () => void;
  evict: () => void;
};

const activeLiveSlots = new Map<string, LiveSlotEntry>();
const waitingLiveSlots = new Map<string, LiveWaiter>();

let activeAudioOwner: { id: string; mute: () => void } | null = null;

export function claimHtmlCardAudio(id: string, mute: () => void): void {
  if (activeAudioOwner && activeAudioOwner.id !== id) {
    activeAudioOwner.mute();
  }
  activeAudioOwner = { id, mute };
}

export function releaseHtmlCardAudio(id: string): void {
  if (activeAudioOwner?.id === id) {
    activeAudioOwner = null;
  }
}

function requestLiveEmbedSlot(id: string, priority: boolean, onGrant: () => void, onEvict: () => void): void {
  const existing = activeLiveSlots.get(id);
  if (existing) {
    existing.priority = priority;
    existing.evict = onEvict;
    return;
  }
  waitingLiveSlots.delete(id);

  if (activeLiveSlots.size < MAX_LIVE_EMBED_SLOTS) {
    activeLiveSlots.set(id, { priority, evict: onEvict });
    onGrant();
    return;
  }

  if (priority) {
    for (const [victimId, victim] of activeLiveSlots) {
      if (!victim.priority) {
        activeLiveSlots.delete(victimId);
        victim.evict();
        activeLiveSlots.set(id, { priority: true, evict: onEvict });
        onGrant();
        return;
      }
    }
  }

  waitingLiveSlots.set(id, { priority, grant: onGrant, evict: onEvict });
}

function releaseLiveEmbedSlot(id: string): void {
  waitingLiveSlots.delete(id);
  if (!activeLiveSlots.delete(id)) return;
  if (activeLiveSlots.size >= MAX_LIVE_EMBED_SLOTS || waitingLiveSlots.size === 0) return;

  let nextId: string | null = null;
  let nextWaiter: LiveWaiter | null = null;
  for (const [waiterId, waiter] of waitingLiveSlots) {
    if (waiter.priority || !nextWaiter) {
      nextId = waiterId;
      nextWaiter = waiter;
      if (waiter.priority) break;
    }
  }
  if (nextId && nextWaiter) {
    waitingLiveSlots.delete(nextId);
    activeLiveSlots.set(nextId, { priority: nextWaiter.priority, evict: nextWaiter.evict });
    nextWaiter.grant();
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isVideoPreviewUrl(url?: string | null): boolean {
  if (!url) return false;
  return /^(?:\/|https:\/\/)/i.test(url.trim()) && /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url.trim());
}

export function resolveHtmlVideoSrc(
  item: Pick<HtmlCommunityItem, 'id' | 'sourceKind' | 'coverUrl' | 'previewVideoUrl' | 'previewUrl'>,
): string | null {
  if (isVideoPreviewUrl(item.previewVideoUrl)) return item.previewVideoUrl!.trim();
  if (isVideoPreviewUrl(item.previewUrl)) return item.previewUrl.trim();
  // Community games reuse the recorded clip that the game gallery already shows for them.
  if (item.sourceKind === 'curated-game' && !resolveHtmlCoverSrc(item)) {
    return hostedGamePreviewUrl(item.id.replace(/^curated-/, 'community-')) ?? null;
  }
  return null;
}

/** Open source covers are 2:1 repository cards with text near both edges, so they are shown whole. */
export function htmlCoverFit(sourceKind?: HtmlCommunityItem['sourceKind']): 'contain' | undefined {
  return sourceKind === 'open-source' ? 'contain' : undefined;
}

export function resolveHtmlCoverSrc(
  item: Pick<HtmlCommunityItem, 'coverUrl'>,
): string | null {
  if (item.coverUrl && /^(?:\/|https:\/\/|data:image\/)/i.test(item.coverUrl)) {
    return item.coverUrl;
  }
  return null;
}

export function isLocalHtmlPreviewUrl(url?: string | null): boolean {
  if (!url) return false;
  return (
    url.startsWith(apiUrl('design/'))
    || url.startsWith(apiUrl('html-community/preview/'))
    || url.startsWith(apiUrl('html-community/pub-asset/'))
    || url.startsWith(apiUrl('games/'))
  );
}

function appendMutedPreviewParams(rawUrl: string): string {
  try {
    const isAbsolute = /^https?:\/\//i.test(rawUrl);
    const parsed = new URL(rawUrl, isAbsolute ? undefined : 'http://studio.local');
    parsed.searchParams.set('muted', '1');
    parsed.searchParams.set('preview', '1');
    return isAbsolute ? parsed.toString() : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return rawUrl;
  }
}

export function hasRichHtmlVisual(item: HtmlCommunityItem): boolean {
  if (resolveHtmlVideoSrc(item)) return true;
  if (resolveHtmlCoverSrc(item)) return true;
  return isLocalHtmlPreviewUrl(item.previewUrl);
}

function MutedVideoThumb({
  videoSrc,
  posterSrc,
  title,
  muted,
  onFallback,
}: {
  videoSrc: string;
  posterSrc: string | null;
  title: string;
  muted: boolean;
  onFallback: () => void;
}) {
  const layout = useHtmlCommunityLayout();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mutedRef = useRef(muted);
  const [playing, setPlaying] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);

  mutedRef.current = muted;

  useEffect(() => {
    setMediaReady(Boolean(videoRef.current && videoRef.current.readyState >= 2));
  }, [videoSrc]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    if (!muted && video.paused) {
      // fail-open: browser may restrict unmuted playback if outside user gesture
      void video.play().catch(() => {});
    }
  }, [muted]);

  useEffect(() => {
    const host = hostRef.current;
    const video = videoRef.current;
    if (!host || !video || prefersReducedMotion()) return;

    let inView = false;
    const syncPlayback = () => {
      if (inView && !document.hidden) {
        video.muted = mutedRef.current;
        // fail-open: browser autoplay policy may block playback until user interaction
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    };

    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          entries => {
            inView = entries.some(entry => entry.isIntersecting);
            syncPlayback();
          },
          { rootMargin: '120px 0px', threshold: 0.15 },
        )
      : null;

    if (observer) observer.observe(host);
    else {
      inView = true;
      syncPlayback();
    }

    const onVisibility = () => syncPlayback();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      video.pause();
    };
  }, [videoSrc]);

  return (
    <div ref={hostRef} className="om-html-thumb-media">
      {!mediaReady && <Skeleton animated={false} className="om-html-thumb-poster-skeleton" />}
      <video
        ref={videoRef}
        src={videoSrc}
        poster={posterSrc ?? undefined}
        muted={muted}
        loop
        playsInline
        preload="metadata"
        aria-label={title}
        className="om-html-thumb-video"
        data-pending={!mediaReady || undefined}
        onLoadedData={() => setMediaReady(true)}
        onCanPlay={() => setMediaReady(true)}
        onPlay={() => {
          setMediaReady(true);
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
        onError={onFallback}
      />
      {playing && (
        <span
          className="om-html-live-indicator"
          data-unmuted={!muted || undefined}
          aria-hidden="true"
        >
          {muted ? <RiVolumeMuteLine size={layout === 'workspace' ? 14 : 11} /> : <RiVolumeUpLine size={layout === 'workspace' ? 14 : 11} />}
        </span>
      )}
    </div>
  );
}

function LiveCoverThumb({
  coverSrc,
  embedSrc,
  autoPlayInView,
  title,
  fit,
  onImgError,
}: {
  coverSrc: string;
  embedSrc: string | null;
  autoPlayInView: boolean;
  title: string;
  fit?: 'contain';
  onImgError: () => void;
}) {
  const slotId = useId();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [inView, setInView] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [hoverArmed, setHoverArmed] = useState(false);
  const [granted, setGranted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [tabVisible, setTabVisible] = useState(() => (typeof document === 'undefined' ? true : !document.hidden));

  useEffect(() => {
    setImgLoaded(Boolean(imgRef.current?.complete && imgRef.current.naturalWidth > 0));
  }, [coverSrc]);

  useEffect(() => {
    const onVisibility = () => setTabVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!embedSrc || !autoPlayInView || prefersReducedMotion()) return;
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => setInView(entries.some(entry => entry.isIntersecting)),
      { rootMargin: '60px 0px', threshold: 0.35 },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [embedSrc, autoPlayInView]);

  useEffect(() => {
    if (!hovered) {
      setHoverArmed(false);
      return;
    }
    const timer = window.setTimeout(() => setHoverArmed(true), HOVER_EMBED_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [hovered]);

  const wantsLive = Boolean(embedSrc) && tabVisible && !prefersReducedMotion() && (hoverArmed || (autoPlayInView && inView));

  useEffect(() => {
    if (!wantsLive) {
      setGranted(false);
      setLoaded(false);
      releaseLiveEmbedSlot(slotId);
      return;
    }
    requestLiveEmbedSlot(
      slotId,
      hoverArmed,
      () => setGranted(true),
      () => {
        setGranted(false);
        setLoaded(false);
      },
    );
    return () => {
      releaseLiveEmbedSlot(slotId);
    };
  }, [slotId, wantsLive, hoverArmed]);

  const liveUrl = granted && embedSrc ? appendMutedPreviewParams(embedSrc) : null;

  return (
    <div
      ref={hostRef}
      className="om-html-thumb-media"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {!imgLoaded && <Skeleton animated={false} className="om-html-thumb-poster-skeleton" />}
      <img
        ref={imgRef}
        src={coverSrc}
        alt={title}
        loading="lazy"
        className="om-html-thumb-img"
        data-fit={fit}
        data-pending={!imgLoaded || undefined}
        onLoad={() => setImgLoaded(true)}
        onError={onImgError}
      />
      {liveUrl && (
        <iframe
          src={liveUrl}
          title={title}
          sandbox="allow-scripts"
          allow="autoplay"
          tabIndex={-1}
          aria-hidden="true"
          className="om-html-thumb-live-iframe"
          data-ready={loaded || undefined}
          onLoad={() => setLoaded(true)}
        />
      )}
      {liveUrl && loaded && (
        <span className="om-html-live-indicator" aria-hidden="true">
          <RiVolumeMuteLine size={11} />
        </span>
      )}
    </div>
  );
}

export function HtmlItemThumb({
  item,
  title,
  muted = true,
  onVideoUnavailable,
}: {
  item: HtmlCommunityItem;
  title: string;
  muted?: boolean;
  onVideoUnavailable?: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const videoSrc = resolveHtmlVideoSrc(item);
  const coverSrc = resolveHtmlCoverSrc(item);

  if (videoSrc && !videoFailed) {
    return (
      <MutedVideoThumb
        videoSrc={videoSrc}
        posterSrc={coverSrc}
        title={title}
        muted={muted}
        onFallback={() => {
          setVideoFailed(true);
          onVideoUnavailable?.();
        }}
      />
    );
  }

  if (coverSrc && !imgFailed) {
    const isLocalGame = item.sourceKind === 'game-template' && isLocalHtmlPreviewUrl(item.previewUrl);
    const isEmbeddableRemote = item.sourceKind === 'curated-game' && /^https:\/\//i.test(item.previewUrl || '');
    const embedSrc = isLocalGame || isEmbeddableRemote ? item.previewUrl : null;
    return (
      <LiveCoverThumb
        coverSrc={coverSrc}
        embedSrc={embedSrc}
        autoPlayInView={isLocalGame}
        title={title}
        fit={htmlCoverFit(item.sourceKind)}
        onImgError={() => setImgFailed(true)}
      />
    );
  }

  if (isLocalHtmlPreviewUrl(item.previewUrl)) {
    return <ScaledPreviewThumb src={item.previewUrl!} title={title} brandedFallback />;
  }

  return (
    <div className="om-html-browser-fallback" data-category={item.category}>
      <div className="om-html-browser-bar" aria-hidden="true">
        <span className="om-html-browser-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="om-html-browser-host">{item.authorHandle || item.category}</span>
      </div>
      <div className="om-html-browser-body">
        <span className="om-html-browser-emblem" data-category={item.category}>
          <RemixIcon name={CATEGORY_VISUAL_META[item.category].fillIcon} size={20} />
        </span>
        <span className="om-html-browser-title">{title}</span>
        {item.tags.length > 0 && (
          <span className="om-html-browser-tags">{item.tags.slice(0, 3).map(tag => `#${tag}`).join(' ')}</span>
        )}
      </div>
    </div>
  );
}

/** Small still thumbnail for related works. Falls back from cover to clip frame to page preview to icon. */
export function HtmlRelatedThumb({ item }: { item: HtmlCommunityItem }) {
  const [imgFailed, setImgFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const coverSrc = resolveHtmlCoverSrc(item);
  const videoSrc = resolveHtmlVideoSrc(item);

  let visual;
  if (coverSrc && !imgFailed) {
    visual = (
      <img src={coverSrc} alt="" loading="lazy" data-fit={htmlCoverFit(item.sourceKind)} onError={() => setImgFailed(true)} />
    );
  } else if (videoSrc && !videoFailed) {
    visual = (
      <video src={`${videoSrc}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} onError={() => setVideoFailed(true)} />
    );
  } else if (isLocalHtmlPreviewUrl(item.previewUrl)) {
    visual = <ScaledPreviewThumb src={item.previewUrl} title="" playOnHover={false} />;
  } else {
    visual = <RemixIcon name={CATEGORY_VISUAL_META[item.category].lineIcon as never} size={16} />;
  }
  return <span className="om-html-detail-related-thumb" aria-hidden="true">{visual}</span>;
}

/** Keeps the server's order, but lists works that have a picture first. */
export function orderRelatedByVisual(items: readonly HtmlCommunityItem[]): HtmlCommunityItem[] {
  return [...items].sort((a, b) => Number(hasRichHtmlVisual(b)) - Number(hasRichHtmlVisual(a)));
}
