import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import '../components/studioTemplateReveal.css';
import { useI18n } from '../i18n/I18n';
import type { CinemaTemplate } from '../motion/cinemaTemplates';
import { formatKitStyleTitle } from './adsKitStyleCatalog';
import type { TemplateFormatSpec } from './adsTemplateLayout';
import type { CuratedAdTemplate } from './curatedAdTemplates';
import { MARKETPLACE_TEMPLATE_IDS } from './marketplaceImageTemplates';

const OVERLAY_ACRONYMS = new Set(['UGC', '3C', 'DTC', 'ASMR', 'POV', 'OOTD', 'AI', 'CTR', 'VIP']);

function formatOverlayTypeEn(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Template';
  return trimmed
    .split(/\s+/)
    .map((word, idx) => {
      const upper = word.toUpperCase();
      if (OVERLAY_ACRONYMS.has(upper)) return upper;
      const lower = word.toLowerCase();
      return idx === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
}

function TemplateMediaCardFrame({
  articleRef,
  format,
  typeLabel,
  title,
  onSelect,
  onHoverChange,
  dataAttrs,
  children,
}: {
  articleRef?: RefObject<HTMLElement | null>;
  format: TemplateFormatSpec;
  typeLabel: string;
  title: string;
  onSelect: () => void;
  onHoverChange?: (hovered: boolean) => void;
  dataAttrs: Record<string, string | true | undefined>;
  children: ReactNode;
}) {
  const pointerHoveredRef = useRef(false);
  const focusActiveRef = useRef(false);
  const syncHover = () => {
    onHoverChange?.(pointerHoveredRef.current || focusActiveRef.current);
  };

  return (
    <article
      ref={articleRef}
      className="om-ads-tpl-card"
      {...dataAttrs}
      data-minimal-card="true"
      data-format={format.id}
      data-wide={format.isWide || undefined}
      role="button"
      tabIndex={0}
      aria-label={`${typeLabel} · ${title}`}
      onClick={onSelect}
      onMouseEnter={onHoverChange ? () => { pointerHoveredRef.current = true; syncHover(); } : undefined}
      onMouseLeave={onHoverChange ? () => { pointerHoveredRef.current = false; syncHover(); } : undefined}
      onFocus={onHoverChange ? () => { focusActiveRef.current = true; syncHover(); } : undefined}
      onBlur={onHoverChange ? event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          focusActiveRef.current = false;
          syncHover();
        }
      } : undefined}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <div
        className="om-ads-tpl-thumb"
        style={{ aspectRatio: format.cssAspect }}
      >
        {children}
        <div className="om-ads-tpl-media-overlay" aria-hidden="true">
          <span className="om-ads-tpl-media-type">{typeLabel}</span>
          <strong className="om-ads-tpl-media-title">{title}</strong>
        </div>
      </div>
    </article>
  );
}

const MAX_CONCURRENT_ADS_CARD_VIDEOS = 2;
const MAX_ADS_CARD_VIDEO_NOTIFY_PASSES = 8;
const adsCardVideoSlots = new Map<string, boolean>();
const adsCardVideoListeners = new Set<() => void>();
let notifyingAdsCardVideoSlots = false;
let adsCardVideoSlotsDirty = false;

function notifyAdsCardVideoSlots() {
  if (notifyingAdsCardVideoSlots) {
    // A priority claim can evict another card while listeners are running; re-run the
    // pass so the evicted card observes its revoked slot instead of keeping a third video.
    adsCardVideoSlotsDirty = true;
    return;
  }
  notifyingAdsCardVideoSlots = true;
  try {
    let passes = 0;
    do {
      adsCardVideoSlotsDirty = false;
      for (const listener of [...adsCardVideoListeners]) listener();
      passes += 1;
    } while (adsCardVideoSlotsDirty && passes < MAX_ADS_CARD_VIDEO_NOTIFY_PASSES);
  } finally {
    notifyingAdsCardVideoSlots = false;
    adsCardVideoSlotsDirty = false;
  }
}

function claimAdsCardVideoSlot(id: string, priority: boolean): boolean {
  if (adsCardVideoSlots.has(id)) {
    adsCardVideoSlots.set(id, priority);
    return true;
  }
  if (adsCardVideoSlots.size >= MAX_CONCURRENT_ADS_CARD_VIDEOS) {
    if (!priority) return false;
    let victim: string | undefined;
    for (const [slotId, isPriority] of adsCardVideoSlots) {
      if (!isPriority) {
        victim = slotId;
        break;
      }
    }
    victim ??= adsCardVideoSlots.keys().next().value;
    if (victim) adsCardVideoSlots.delete(victim);
  }
  adsCardVideoSlots.set(id, priority);
  notifyAdsCardVideoSlots();
  return true;
}

function releaseAdsCardVideoSlot(id: string): void {
  if (adsCardVideoSlots.delete(id)) notifyAdsCardVideoSlots();
}

export function CollectionCuratedCard({
  item,
  format,
  eager = false,
  active = true,
  onSelect,
}: {
  item: CuratedAdTemplate;
  format: TemplateFormatSpec;
  eager?: boolean;
  active?: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const isVideoTemplate = Boolean(item.previewVideo);
  const cardRef = useRef<HTMLElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [inView, setInView] = useState(false);
  const [docVisible, setDocVisible] = useState(() => (typeof document === 'undefined' ? true : !document.hidden));
  const [slotGranted, setSlotGranted] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  useEffect(() => {
    setImgLoaded(false);
  }, [item.poster]);
  const attachImg = useCallback((node: HTMLImageElement | null) => {
    if (node && node.complete && node.naturalWidth > 0) setImgLoaded(true);
  }, []);

  useEffect(() => {
    if (!isVideoTemplate || typeof document === 'undefined') return;
    const onVisibility = () => setDocVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [isVideoTemplate]);

  useEffect(() => {
    if (!isVideoTemplate || !active) {
      setInView(false);
      return;
    }
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        setInView(entries.some(entry => entry.isIntersecting));
      },
      { rootMargin: '120px 0px', threshold: 0.05 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVideoTemplate, active]);

  const wantsVideo = Boolean(isVideoTemplate && active && docVisible && (hovered || inView));
  useEffect(() => {
    if (!isVideoTemplate) return;
    const syncSlot = () => {
      if (!wantsVideo) {
        releaseAdsCardVideoSlot(item.id);
        setSlotGranted(false);
        return;
      }
      setSlotGranted(claimAdsCardVideoSlot(item.id, hovered));
    };
    adsCardVideoListeners.add(syncSlot);
    syncSlot();
    return () => {
      adsCardVideoListeners.delete(syncSlot);
      releaseAdsCardVideoSlot(item.id);
    };
  }, [isVideoTemplate, item.id, wantsVideo, hovered]);

  const shouldPlayVideo = wantsVideo && slotGranted;
  const useDirectTitle = isVideoTemplate || MARKETPLACE_TEMPLATE_IDS.has(item.id);
  const title = useDirectTitle ? t(item.titleEn) : formatKitStyleTitle(item, t);
  const translatedBadge = t(item.badgeEn);
  const typeLabel = isVideoTemplate
    ? (item.ugcTrack === 'tiktok' ? t('TikTok video') : t('UGC video'))
    : (translatedBadge !== item.badgeEn ? translatedBadge : formatOverlayTypeEn(item.badgeEn));

  return (
    <TemplateMediaCardFrame
      articleRef={isVideoTemplate ? cardRef : undefined}
      format={format}
      typeLabel={typeLabel}
      title={title}
      onSelect={onSelect}
      onHoverChange={isVideoTemplate ? setHovered : undefined}
      dataAttrs={{
        'data-curated-template': item.id,
        'data-ugc-track': item.ugcTrack,
        'data-has-video': isVideoTemplate ? 'true' : undefined,
      }}
    >
      {shouldPlayVideo && item.previewVideo ? (
        <video
          src={item.previewVideo}
          poster={item.poster}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          aria-hidden="true"
        />
      ) : (
        <>
          <span className="om-sfr-media-shimmer" data-hidden={imgLoaded ? 'true' : undefined} aria-hidden="true" />
          <img
            ref={attachImg}
            src={item.poster}
            alt=""
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            draggable={false}
            data-media-reveal="true"
            data-loaded={imgLoaded ? 'true' : 'false'}
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgLoaded(true)}
          />
        </>
      )}
    </TemplateMediaCardFrame>
  );
}

export function CollectionCinemaCard({
  cinema,
  format,
  eager = false,
  onSelect,
}: {
  cinema: CinemaTemplate;
  format: TemplateFormatSpec;
  eager?: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const title = t(cinema.en.title);
  const typeLabel = t('Brand film');
  const [imgLoaded, setImgLoaded] = useState(false);
  useEffect(() => {
    setImgLoaded(false);
  }, [cinema.poster]);
  const attachImg = useCallback((node: HTMLImageElement | null) => {
    if (node && node.complete && node.naturalWidth > 0) setImgLoaded(true);
  }, []);

  return (
    <TemplateMediaCardFrame
      format={format}
      typeLabel={typeLabel}
      title={title}
      onSelect={onSelect}
      dataAttrs={{ 'data-cinema-template': cinema.id }}
    >
      <span className="om-sfr-media-shimmer" data-hidden={imgLoaded ? 'true' : undefined} aria-hidden="true" />
      <img
        ref={attachImg}
        src={cinema.poster}
        alt=""
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        draggable={false}
        data-media-reveal="true"
        data-loaded={imgLoaded ? 'true' : 'false'}
        onLoad={() => setImgLoaded(true)}
        onError={() => setImgLoaded(true)}
      />
    </TemplateMediaCardFrame>
  );
}
