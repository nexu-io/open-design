import { StudioToastViewport } from '../../components/StudioToastViewport';
import { isPrivateUpload, useAuthorPreview } from './useAuthorPreview';
import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import {
  useCallback, useEffect, useRef, useState,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
  type ReactElement, type RefObject, type WheelEvent as ReactWheelEvent,
} from 'react';
import { HTML_DEMO_FRAME_ORIGINS } from '../../../../shared/html-community-frames';
import {
  HTML_COMMUNITY_BRAND_NAME,
  type HtmlCommentAnchor,
  type HtmlCommunityComment,
  type HtmlCommunityItem,
} from '../../../../shared/html-community';
import { Menu, MenuItem, MenuSeparator } from '../../components/ui/Menu';
import { OpenDesignLoadingMark } from '../../components/ui/OpenDesignLoadingMark';
import { Popover } from '../../components/ui/Popover';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useDeferredIframeSource } from '../../utils/useDeferredIframeSource';
import { htmlCoverFit, resolveHtmlCoverSrc } from './HtmlItemThumb';
import { isExternalDemoReachable } from './htmlCommunityClient';
import { CATEGORY_VISUAL_META, formatCompactMetric } from './htmlCommunityVisuals';
import type { HtmlFeedTransitionDirection } from './htmlFeedEngine';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

const WHEEL_SWITCH_COOLDOWN_MS = 550;
const SWIPE_THRESHOLD_PX = 42;
const LOADER_PROGRESS_DELAY_MS = 180;
const LOADER_FADE_OUT_MS = 240;
const EXTERNAL_SLOW_LOAD_MS = 3500;
const LOCAL_SLOW_LOAD_MS = 5000;

/**
 * Untrusted user-published HTML MUST run in an opaque sandboxed origin:
 * strictly omit `allow-same-origin` and `allow-top-navigation`.
 */
const USER_PUBLISHED_IFRAME_SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups allow-downloads';
const TRUSTED_EMBED_IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-modals';

type StageViewportMode = 'desktop' | 'mobile';
type FrameLoadState = {
  loadedId: string | null;
  failedId: string | null;
  progressId: string | null;
  slowId: string | null;
  dismissedId: string | null;
};

const EMPTY_FRAME_LOAD: FrameLoadState = { loadedId: null, failedId: null, progressId: null, slowId: null, dismissedId: null };

function isUntrustedUserPreview(item: HtmlCommunityItem): boolean {
  if (item.sourceKind === 'user-published') return true;
  const url = item.previewUrl || '';
  return /(?:^|\/)html-community\/preview\//i.test(url) || /(?:^|\/)share\/html(?:\/|$)/i.test(url);
}

function resolveIframeSandbox(item: HtmlCommunityItem): string {
  return isUntrustedUserPreview(item) ? USER_PUBLISHED_IFRAME_SANDBOX : TRUSTED_EMBED_IFRAME_SANDBOX;
}

// This whiteboard references an undefined variable in its iframe-only callback.
function opensWhiteboardExternally(item: HtmlCommunityItem): boolean {
  return item.sourceKind === 'open-source' && item.slug === 'excalidraw-whiteboard'
    && /^https:\/\/excalidraw\.com\/?$/i.test(item.previewUrl);
}

function resolveStageEmbedSrc(item: HtmlCommunityItem | null): string {
  const raw = item?.previewUrl || '';
  if (item?.sourceKind === 'open-source' && raw && !raw.startsWith('/')) {
    if (opensWhiteboardExternally(item)) return '';
    if (!HTML_DEMO_FRAME_ORIGINS.some(origin => raw === origin || raw.startsWith(origin + '/'))) return '';
  }
  if (!raw || !item || !isUntrustedUserPreview(item) || !/(?:^|\/)share\/html(?:\/|$)/i.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw, typeof window !== 'undefined' ? window.location.origin : 'https://open-design.ai');
    if (!parsed.searchParams.has('embed')) parsed.searchParams.set('embed', '1');
    return raw.startsWith('/') ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    // fail-open: malformed preview URL falls back to raw string
    return raw;
  }
}

function isRealBrowserLayout(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined'
    && typeof window.requestAnimationFrame === 'function'
    && document.documentElement.getBoundingClientRect().width > 0;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function buildDetailShareOnXUrl(url: string, title: string): string {
  const text = title
    ? `Check out "${title}" built & hosted on ${HTML_COMMUNITY_BRAND_NAME}`
    : `Check out this live HTML creation on ${HTML_COMMUNITY_BRAND_NAME}`;
  const intent = new URL('https://x.com/intent/tweet');
  intent.searchParams.set('text', text);
  intent.searchParams.set('url', url);
  return intent.toString();
}

export function HtmlDetailSharePopover({
  open,
  onOpenChange,
  disabled = false,
  shareUrl,
  shareOnXUrl,
  embedUrl,
  localizedTitle,
  copied,
  side = 'left',
  align = 'end',
  sideOffset = 10,
  trigger,
  onCopyShareUrl,
  onRecordShare,
}: {
  open: boolean;
  onOpenChange: (nextOpen: boolean) => void;
  disabled?: boolean;
  shareUrl: string;
  shareOnXUrl?: string;
  embedUrl?: string;
  localizedTitle: string;
  copied: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  trigger: ReactElement;
  onCopyShareUrl: () => void;
  onRecordShare: () => void;
}) {
  const { t } = useI18n();
  const [embedCopied, setEmbedCopied] = useState(false);
  const embedResetTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (embedResetTimerRef.current !== null) window.clearTimeout(embedResetTimerRef.current);
  }, []);

  const resolvedShareOnXUrl = shareOnXUrl || shareUrl;
  const shareOnXHref = resolvedShareOnXUrl && /^https?:\/\//i.test(resolvedShareOnXUrl)
    ? (() => {
        const intent = new URL('https://x.com/intent/tweet');
        intent.searchParams.set('text', t('Check out "{title}" on OpenDesign Explore', { title: localizedTitle }));
        intent.searchParams.set('url', resolvedShareOnXUrl);
        return intent.toString();
      })()
    : null;
  const resolvedEmbedUrl = embedUrl ?? '';
  const canCopyEmbed = Boolean(
    resolvedEmbedUrl
    && /^https?:\/\//i.test(resolvedEmbedUrl)
    && !/(?:^|\/)(?:share\/html|html-community\/preview)(?:\/|$)/i.test(resolvedEmbedUrl),
  );
  const handleCopyEmbedCode = async () => {
    if (!canCopyEmbed) return;
    const safeSrc = resolvedEmbedUrl.replace(/"/g, '&quot;');
    const safeTitle = (localizedTitle || HTML_COMMUNITY_BRAND_NAME).replace(/"/g, '&quot;');
    const snippet = `<iframe src="${safeSrc}" title="${safeTitle}" width="100%" height="600" style="border:0;border-radius:12px;" loading="lazy"></iframe>`;
    try {
      await navigator.clipboard.writeText(snippet);
    } catch {
      // fail-open when clipboard is unavailable
    }
    setEmbedCopied(true);
    if (embedResetTimerRef.current !== null) window.clearTimeout(embedResetTimerRef.current);
    embedResetTimerRef.current = window.setTimeout(() => {
      embedResetTimerRef.current = null;
      setEmbedCopied(false);
    }, 2000);
    onRecordShare();
  };

  return (
    <Popover
      open={open}
      onOpenChange={nextOpen => {
        if (disabled) {
          onOpenChange(false);
          return;
        }
        onOpenChange(nextOpen);
      }}
      side={side}
      align={align}
      sideOffset={sideOffset}
      initialFocus={false}
      aria-label={t('Share')}
      tooltip={t('Share')}
      className="om-html-detail-share-popover"
      trigger={trigger}
    >
      <div className="om-html-detail-share-popover-body">
        <div className="om-html-detail-share-popover-head">
          <span className="om-html-detail-share-popover-title">{t('Share')}</span>
          {localizedTitle && <span className="om-html-detail-share-popover-sub">{localizedTitle}</span>}
        </div>
        <div className="om-html-detail-share-url-row">
          <RemixIcon name="link" size={14} className="om-html-detail-share-url-icon" />
          <input
            type="text"
            readOnly
            className="om-html-detail-share-url-input"
            value={shareUrl}
            aria-label={t('Share')}
            onFocus={e => e.currentTarget.select()}
            onClick={e => e.currentTarget.select()}
          />
          <Button
            type="button"
            size="sm"
            variant="plain"
            className="om-html-detail-share-copy-btn"
            data-copied={copied || undefined}
            onClick={onCopyShareUrl}
          >
            <RemixIcon name={copied ? 'check-line' : 'file-copy-line'} size={13} />
            <span>{t(copied ? 'Copied' : 'Copy link')}</span>
          </Button>
        </div>
        {(shareOnXHref || canCopyEmbed) && (
          <div className="om-html-detail-share-popover-actions">
            {canCopyEmbed && (
              <Button
                type="button"
                size="sm"
                variant="plain"
                className="om-html-detail-share-action-btn"
                data-copied={embedCopied || undefined}
                onClick={() => void handleCopyEmbedCode()}
              >
                <RemixIcon name={embedCopied ? 'check-line' : 'code-s-slash-line'} size={13} />
                <span>{t(embedCopied ? 'Embed copied' : 'Copy embed code')}</span>
              </Button>
            )}
            {shareOnXHref && (
              <a
                href={shareOnXHref}
                target="_blank"
                rel="noopener noreferrer"
                className="om-html-detail-share-action-btn om-html-link-anchor"
                onClick={onRecordShare}
              >
                <RemixIcon name="share-forward-line" size={13} />
                <span>{t('Share on X')}</span>
              </a>
            )}
          </div>
        )}
      </div>
    </Popover>
  );
}

export type DetailPinContext = {
  pinMode: boolean;
  pendingAnchor: HtmlCommentAnchor | null;
  pinnedComments: readonly HtmlCommunityComment[];
  highlightedCommentId: string | null;
  onTogglePinMode: () => void;
};

type HtmlDetailStageProps = {
  stageRef: RefObject<HTMLDivElement | null>;
  activeItem: HtmlCommunityItem | null;
  localizedTitle: string;
  openTabHref: string;
  shareUrl: string;
  shareOnXUrl?: string;
  canCopyShareUrl: boolean;
  loading: boolean;
  fetchError: string | null;
  isStageFullscreen: boolean;
  asideOpen: boolean;
  commentsCount: number;
  liked: boolean;
  bookmarked: boolean;
  copied: boolean;
  pin: DetailPinContext & {
    onCancelPinMode: () => void;
    onStagePinClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
    onSelectPin: (commentId: string) => void;
  };
  feedNav: {
    canGoPrevious: boolean;
    canSwitch: boolean;
    transitionDirection: HtmlFeedTransitionDirection;
    cycledNotice: boolean;
    goPrevious: () => void;
    goNext: () => void;
    pickRandom: () => void;
  };
  onClose: () => void;
  onToggleAside: () => void;
  onToggleFullscreen: () => void;
  onToggleLike: () => void;
  onToggleBookmark: () => void;
  onCopyShareUrl: () => void;
  onRecordShare: () => void;
  onRemix: (item: HtmlCommunityItem) => void;
};

export function HtmlDetailStage(props: HtmlDetailStageProps) {
  const {
    stageRef, activeItem, localizedTitle, openTabHref, shareUrl, shareOnXUrl, canCopyShareUrl, loading, fetchError,
    isStageFullscreen, asideOpen, commentsCount, liked, bookmarked, copied, pin, feedNav,
    onClose, onToggleAside, onToggleFullscreen, onToggleLike, onToggleBookmark, onCopyShareUrl, onRecordShare, onRemix,
  } = props;
  const layout = useHtmlCommunityLayout();
  const { t } = useI18n();
  const [iframeKey, setIframeKey] = useState(0);
  const [viewportMode, setViewportMode] = useState<StageViewportMode>('desktop');
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [frameState, setFrameState] = useState<FrameLoadState>(EMPTY_FRAME_LOAD);
  const [brokenCoverSrc, setBrokenCoverSrc] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const paintRafRef = useRef<{ a: number; b: number } | null>(null);
  const probeRef = useRef<AbortController | null>(null);
  const wheelCooldownUntilRef = useRef(0);
  const pointerSwipeRef = useRef<{ id: number; startX: number; startY: number } | null>(null);

  const canShowDetails = Boolean(activeItem || !fetchError);
  const preview = useAuthorPreview(activeItem);
  const embedSrc = preview.open ? '' : resolveStageEmbedSrc(activeItem);
  const isVideoPreview = /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(embedSrc);
  const coverSrc = activeItem ? resolveHtmlCoverSrc(activeItem) : null;
  const isExternalEmbed = /^https?:\/\//i.test(embedSrc);
  const frameIdentity = activeItem && embedSrc ? `${activeItem.id}\0${iframeKey}\0${embedSrc}` : '';
  const sourceReady = useDeferredIframeSource(iframeRef, frameIdentity, Boolean(activeItem && embedSrc && !isVideoPreview));

  const mediaReady = Boolean(frameIdentity) && frameState.loadedId === frameIdentity && (isVideoPreview || sourceReady);
  const loadFailed = Boolean(frameIdentity) && frameState.failedId === frameIdentity;
  const showProgress = Boolean(frameIdentity) && frameState.progressId === frameIdentity && !mediaReady && !loadFailed;
  const isSlowLoad = Boolean(frameIdentity) && frameState.slowId === frameIdentity && !mediaReady;
  const showLoaderOverlay = !fetchError && ((!activeItem && loading) || (Boolean(embedSrc) && frameState.dismissedId !== frameIdentity));

  const clearPaintRaf = useCallback(() => {
    if (!paintRafRef.current) return;
    window.cancelAnimationFrame(paintRafRef.current.a);
    window.cancelAnimationFrame(paintRafRef.current.b);
    paintRafRef.current = null;
  }, []);

  const markFrameReady = useCallback((identity: string) => {
    if (!identity) return;
    clearPaintRaf();
    if (!isRealBrowserLayout()) {
      setFrameState(prev => ({ ...prev, loadedId: identity }));
      return;
    }
    const a = window.requestAnimationFrame(() => {
      const b = window.requestAnimationFrame(() => {
        paintRafRef.current = null;
        setFrameState(prev => ({ ...prev, loadedId: identity }));
      });
      if (paintRafRef.current) paintRafRef.current.b = b;
    });
    paintRafRef.current = { a, b: 0 };
  }, [clearPaintRaf]);

  useEffect(() => {
    setIframeKey(0);
    setViewportMode('desktop');
    setHoveredPinId(null);
    setShareOpen(false);
  }, [activeItem?.id]);

  // Browsers fire `load` for their own error page too, so a cross-origin demo that cannot be
  // reached looks loaded. Confirm the address answers before removing the recovery controls.
  const handleFrameLoad = useCallback((identity: string, src: string, external: boolean) => {
    probeRef.current?.abort();
    probeRef.current = null;
    if (!external) { markFrameReady(identity); return; }
    const probe = new AbortController();
    probeRef.current = probe;
    void isExternalDemoReachable(src, probe.signal).then(reachable => {
      if (probeRef.current !== probe) return;
      if (reachable) markFrameReady(identity);
      else setFrameState(prev => ({ ...prev, failedId: identity }));
    });
  }, [markFrameReady]);

  useEffect(() => () => {
    clearPaintRaf();
    probeRef.current?.abort();
    probeRef.current = null;
  }, [clearPaintRaf, frameIdentity]);

  useEffect(() => {
    if (!frameIdentity || mediaReady) return;
    const progressTimer = window.setTimeout(() => setFrameState(prev => ({ ...prev, progressId: frameIdentity })), LOADER_PROGRESS_DELAY_MS);
    const slowTimer = window.setTimeout(
      () => setFrameState(prev => ({ ...prev, slowId: frameIdentity })),
      isExternalEmbed ? EXTERNAL_SLOW_LOAD_MS : LOCAL_SLOW_LOAD_MS,
    );
    return () => { window.clearTimeout(progressTimer); window.clearTimeout(slowTimer); };
  }, [frameIdentity, isExternalEmbed, mediaReady]);

  useEffect(() => {
    if (!frameIdentity || !mediaReady) return;
    const delay = prefersReducedMotion() ? 0 : LOADER_FADE_OUT_MS;
    const timer = window.setTimeout(() => setFrameState(prev => ({ ...prev, dismissedId: frameIdentity })), delay);
    return () => window.clearTimeout(timer);
  }, [frameIdentity, mediaReady]);

  const handleRetryPreview = useCallback(() => {
    clearPaintRaf();
    setFrameState(EMPTY_FRAME_LOAD);
    setIframeKey(prev => prev + 1);
  }, [clearPaintRaf]);

  const handleToggleViewport = useCallback(() => {
    setViewportMode(prev => (prev === 'mobile' ? 'desktop' : 'mobile'));
  }, []);

  const openInNewTab = () => {
    if (preview.open) return void preview.open();
    if (openTabHref) window.open(openTabHref, '_blank', 'noopener,noreferrer');
  };

  const handleRailWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    if (Math.abs(event.deltaY) < 30 || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    const now = Date.now();
    if (now < wheelCooldownUntilRef.current) return;
    if (event.deltaY < 0 && !feedNav.canGoPrevious) return;
    wheelCooldownUntilRef.current = now + WHEEL_SWITCH_COOLDOWN_MS;
    if (event.deltaY > 0) feedNav.goNext();
    else feedNav.goPrevious();
  }, [feedNav]);

  const onSwipePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') return;
    pointerSwipeRef.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY };
  };

  const onSwipePointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = pointerSwipeRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    pointerSwipeRef.current = null;
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dy) >= SWIPE_THRESHOLD_PX && Math.abs(dy) > Math.abs(dx) * 1.2) {
      if (dy < 0) feedNav.goNext();
      else feedNav.goPrevious();
    }
  };

  const untrustedPreview = activeItem ? isUntrustedUserPreview(activeItem) : false;
  const mobileFrameStyle = viewportMode === 'mobile' && !isStageFullscreen ? { maxWidth: 390, marginInline: 'auto' } : undefined;
  const viewportLabel = t(viewportMode === 'mobile' ? 'Desktop view' : 'Mobile view');
  const viewportIcon = viewportMode === 'mobile' ? 'computer-line' : 'smartphone-line';
  const navActions = [
    { action: 'previous', tooltip: `${t('Previous item')} (Alt+↑)`, label: t('Previous item'), disabled: !feedNav.canGoPrevious, onClick: feedNav.goPrevious, icon: <RemixIcon name="arrow-down-s-line" size={18} className="om-html-chevron-up" /> },
    { action: 'next', tooltip: `${t('Next item')} (Alt+↓)`, label: t('Next item'), disabled: !feedNav.canSwitch, tone: 'primary' as const, onClick: feedNav.goNext, icon: <RemixIcon name="arrow-down-s-line" size={18} /> },
    { action: 'random', tooltip: t('Random pick'), label: t('Random pick'), disabled: !feedNav.canSwitch, onClick: feedNav.pickRandom, icon: <RemixIcon name="repeat-line" size={17} /> },
  ];

  return (
    <>
      <div className="om-html-detail-stage-bar">
        <div className="om-html-detail-bar-left">
          <IconButton type="button" size="sm" variant="plain" className="om-html-detail-bar-btn" aria-label={t('Close')} onClick={onClose} icon={<RemixIcon name="arrow-left-line" size={16} />} />
          {canShowDetails ? (
            <Button type="button" variant="plain" className="om-html-detail-title-btn" data-active={asideOpen || undefined} aria-expanded={asideOpen} onClick={onToggleAside}>
              <Dialog.Title render={<h1 />} className="om-html-detail-bar-title">{localizedTitle || t('Loading preview…')}</Dialog.Title>
              <RemixIcon name="information-line" size={14} className="om-html-detail-title-cue" />
            </Button>
          ) : (
            <Dialog.Title render={<h1 />} className="om-html-detail-bar-title">{fetchError}</Dialog.Title>
          )}
          {activeItem && <span className="om-html-detail-bar-type">{t(CATEGORY_VISUAL_META[activeItem.category].label)}</span>}
        </div>

        <div className="om-html-detail-bar-right">
          {activeItem?.sourceRepoUrl && (
            <a href={activeItem.sourceRepoUrl} target="_blank" rel="noopener noreferrer" className="om-html-detail-bar-pill" title={activeItem.sourceRepoUrl}>
              <RemixIcon name="code-s-slash-line" size={14} />
              <span>{activeItem.sourceLicense || t('Source')}</span>
            </a>
          )}
          {activeItem && embedSrc && !isVideoPreview && (
            <Tooltip label={viewportLabel}>
              <IconButton type="button" size="sm" variant="plain" className="om-html-detail-bar-btn" data-active={viewportMode === 'mobile' || undefined} aria-label={viewportLabel} aria-pressed={viewportMode === 'mobile'} onClick={handleToggleViewport} icon={<RemixIcon name={viewportIcon} size={15} />} />
            </Tooltip>
          )}
          {activeItem && (
            <Button type="button" size="sm" variant="plain" className="om-html-detail-bar-pill" data-active={pin.pinMode || Boolean(pin.pendingAnchor) || undefined} aria-pressed={pin.pinMode} onClick={pin.onTogglePinMode}>
              <RemixIcon name="chat-1-line" size={14} />
              <span>{t('Pin review')}{pin.pinnedComments.length > 0 ? ` (${pin.pinnedComments.length})` : ''}</span>
            </Button>
          )}
          {activeItem?.allowRemix && (
            <Button type="button" size="sm" variant="plain" className="om-html-detail-bar-remix" onClick={() => onRemix(activeItem)}>
              <RemixIcon name="sparkling-line" size={14} />
              <span>{t('Remix')}</span>
            </Button>
          )}
          <Menu align="end" aria-label={t('More actions')} trigger={<IconButton type="button" size="sm" variant="plain" className="om-html-detail-bar-btn" aria-label={t('More actions')} icon={<RemixIcon name="more-line" size={16} />} />}>
            {embedSrc && <MenuItem icon={<RemixIcon name="refresh-line" size={14} />} onClick={handleRetryPreview}>{t('Reload preview')}</MenuItem>}
            {embedSrc && !isVideoPreview && <MenuItem icon={<RemixIcon name={viewportIcon} size={14} />} onClick={handleToggleViewport}>{viewportLabel}</MenuItem>}
            <MenuItem icon={<RemixIcon name={isStageFullscreen ? 'fullscreen-exit-line' : 'fullscreen-line'} size={14} />} onClick={onToggleFullscreen}>{t(isStageFullscreen ? 'Exit full screen' : 'Full screen')}</MenuItem>
            {(preview.open || openTabHref) && <MenuItem icon={<RemixIcon name="external-link-line" size={14} />} onClick={openInNewTab}>{t('Open tab')}</MenuItem>}
            {canShowDetails && <MenuSeparator />}
            {canCopyShareUrl && !preview.open && <MenuItem icon={<RemixIcon name={copied ? 'check-line' : 'link'} size={14} />} onClick={onCopyShareUrl}>{t(copied ? 'Copied' : 'Copy link')}</MenuItem>}
            {activeItem && <MenuItem icon={<RemixIcon name={bookmarked ? 'bookmark-fill' : 'bookmark-line'} size={14} />} onClick={onToggleBookmark}>{t(bookmarked ? 'Saved' : 'Save')}</MenuItem>}
            {canShowDetails && <MenuItem icon={<RemixIcon name="information-line" size={14} />} onClick={onToggleAside}>{t('Details & Comments')}</MenuItem>}
          </Menu>
        </div>
      </div>

      <div className="om-html-detail-workspace">
        <div ref={stageRef} className="om-html-detail-stage">
          <StudioToastViewport {...preview.feedback} />
          {isStageFullscreen && (
            <Button type="button" variant="plain" className="om-html-detail-fs-exit" onClick={onToggleFullscreen}>
              <RemixIcon name="fullscreen-exit-line" size={14} />
              <span>{t('Exit full screen')}</span>
            </Button>
          )}
          {feedNav.cycledNotice && (
            <div className="om-html-detail-top-pill" role="status" aria-live="polite">
              <RemixIcon name="sparkling-fill" size={12} />
              <span>{t('New shuffled round')}</span>
            </div>
          )}

          <div className="om-html-detail-stage-body">
            <div key={activeItem ? `${activeItem.id}-${iframeKey}` : 'cold-loading'} className="om-html-detail-frame-wrap" data-entering={feedNav.transitionDirection ?? undefined} data-viewport={viewportMode} style={mobileFrameStyle}>
              {activeItem && embedSrc ? (
                isVideoPreview ? (
                  <video
                    className="om-html-detail-video" src={embedSrc} poster={coverSrc ?? undefined}
                    controls autoPlay loop playsInline data-ready={mediaReady ? 'true' : undefined}
                    onLoadedData={() => markFrameReady(frameIdentity)} onCanPlay={() => markFrameReady(frameIdentity)}
                    onError={() => setFrameState(prev => ({ ...prev, failedId: frameIdentity }))}
                  />
                ) : (
                  <iframe
                    ref={iframeRef} className="om-html-detail-iframe" {...(sourceReady ? { src: embedSrc } : {})}
                    title={localizedTitle} sandbox={resolveIframeSandbox(activeItem)}
                    referrerPolicy={untrustedPreview ? 'no-referrer' : undefined}
                    data-ready={mediaReady ? 'true' : undefined}
                    onLoad={() => { if (sourceReady) handleFrameLoad(frameIdentity, embedSrc, isExternalEmbed && activeItem.sourceKind === 'open-source'); }}
                    onError={() => setFrameState(prev => ({ ...prev, failedId: frameIdentity }))}
                  />
                )
              ) : activeItem ? (
                <div className="om-html-detail-external">
                  {coverSrc && brokenCoverSrc !== coverSrc && <img src={coverSrc} alt={localizedTitle} className="om-html-detail-external-cover" onError={() => setBrokenCoverSrc(coverSrc)} />}
                  <RemixIcon name="external-link-line" size={24} />
                  {preview.open ? (
                    <Button type="button" onClick={openInNewTab}>{t('Open tab')}</Button>
                  ) : <>
                    <span>{t('This external creation opens in a separate tab.')}</span>
                    {openTabHref && <a href={openTabHref} target="_blank" rel="noopener noreferrer" className="om-html-primary-btn">{t(opensWhiteboardExternally(activeItem) ? 'Open in new window' : 'Open external link')}</a>}
                  </>}
                </div>
              ) : fetchError ? (
                <div className="om-html-detail-external" role="alert">
                  <RemixIcon name="alert-line" size={24} />
                  <span>{fetchError}</span>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {feedNav.canSwitch && <Button type="button" variant="plain" className="om-html-card-primary-btn" onClick={feedNav.goNext}>{t('Next item')}</Button>}
                    <Button type="button" variant="primary" onClick={onClose}>{t('Close')}</Button>
                  </div>
                </div>
              ) : null}

              {activeItem && (pin.pinMode || pin.pinnedComments.length > 0 || pin.pendingAnchor) && (
                <div className="om-html-pin-layer" data-picking={pin.pinMode || undefined} onClick={pin.onStagePinClick}>
                  {pin.pinMode && (
                    <div className="om-html-pin-banner" role="status" onClick={event => event.stopPropagation()}>
                      <RemixIcon name="chat-1-line" size={14} />
                      <span>{t('Click anywhere on the preview to pin a review comment')}</span>
                      <Button type="button" variant="plain" size="sm" className="om-html-pin-cancel" onClick={pin.onCancelPinMode}>{t('Cancel')}</Button>
                    </div>
                  )}
                  {pin.pinnedComments.map((comment, idx) => (
                    <Button
                      key={comment.id} type="button" variant="plain" className="om-html-pin-dot"
                      data-active={pin.highlightedCommentId === comment.id || hoveredPinId === comment.id || undefined}
                      style={{ left: `${comment.anchor!.x}%`, top: `${comment.anchor!.y}%` }}
                      title={`${comment.authorName}: ${comment.body}`}
                      onMouseEnter={() => setHoveredPinId(comment.id)}
                      onMouseLeave={() => setHoveredPinId(prev => (prev === comment.id ? null : prev))}
                      onClick={ev => { ev.stopPropagation(); pin.onSelectPin(comment.id); }}
                    >
                      {idx + 1}
                    </Button>
                  ))}
                  {pin.pendingAnchor && (
                    <span className="om-html-pin-dot om-html-pin-dot-draft" style={{ left: `${pin.pendingAnchor.x}%`, top: `${pin.pendingAnchor.y}%` }} aria-label={t('New review pin')}>+</span>
                  )}
                </div>
              )}

              {showLoaderOverlay && (
                <div className="om-html-detail-loader" data-detail-loader="true" data-hidden={mediaReady ? 'true' : undefined} role="status" aria-live="polite">
                  {showProgress && <div className="om-html-detail-progress" aria-hidden="true"><div className="om-html-detail-progress-bar" /></div>}
                  {coverSrc && brokenCoverSrc !== coverSrc ? (
                    <>
                      <img src={coverSrc} alt="" aria-hidden="true" className="om-html-detail-loader-ambient" onError={() => setBrokenCoverSrc(coverSrc)} />
                      <div className="om-html-detail-loader-scrim" aria-hidden="true" />
                      <div className="om-html-detail-loader-card">
                        <img src={coverSrc} alt={localizedTitle} className="om-html-detail-loader-cover" data-fit={htmlCoverFit(activeItem?.sourceKind)} onError={() => setBrokenCoverSrc(coverSrc)} />
                      </div>
                    </>
                  ) : (
                    <div className="om-html-detail-loader-fallback" data-category={activeItem?.category ?? 'other'}>
                      {activeItem ? (
                        <div className="om-html-detail-loader-brand">
                          <span className="om-html-detail-loader-emblem"><RemixIcon name={CATEGORY_VISUAL_META[activeItem.category].fillIcon} size={22} /></span>
                          <span className="om-html-detail-loader-title">{localizedTitle}</span>
                          <span className="om-html-detail-loader-sub">{activeItem.authorName} · {t(CATEGORY_VISUAL_META[activeItem.category].label)}</span>
                        </div>
                      ) : (
                        <OpenDesignLoadingMark height={28} />
                      )}
                    </div>
                  )}
                  <div className="om-html-detail-loader-pill" data-slow={isSlowLoad || loadFailed ? 'true' : undefined}>
                    <span className="om-html-detail-loader-status">
                      {!loadFailed && <span className="om-html-detail-spinner" aria-hidden="true" />}
                      <span>{loadFailed ? t('Could not load this creation.') : isSlowLoad ? t('Taking longer than expected') : (localizedTitle ? `${localizedTitle} · ${t('Loading preview…')}` : t('Loading preview…'))}</span>
                    </span>
                    {(isSlowLoad || loadFailed) && (
                      <div className="om-html-detail-loader-actions">
                        <Button type="button" size="sm" variant="plain" className="om-html-detail-loader-action" onClick={handleRetryPreview}>{t('Retry')}</Button>
                        {openTabHref && <Button type="button" size="sm" variant="plain" className="om-html-detail-loader-action" onClick={openInNewTab}>{t('Open tab')}</Button>}
                        {feedNav.canSwitch && <Button type="button" size="sm" variant="plain" className="om-html-detail-loader-action" onClick={feedNav.goNext}>{t('Next item')}</Button>}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="om-html-detail-swipe-strip" aria-hidden="true" onPointerDown={onSwipePointerDown} onPointerUp={onSwipePointerEnd} onPointerCancel={() => { pointerSwipeRef.current = null; }} />
          </div>
        </div>

        <nav className="om-html-detail-rail" aria-label={t('Feed navigation')} onWheel={handleRailWheel}>
          <div className="om-html-detail-rail-group">
            {navActions.map(item => (
              <div key={item.action} className="om-html-detail-rail-item" data-action={item.action}>
                <Tooltip label={item.tooltip} side="left">
                  <IconButton type="button" variant="plain" className="om-html-detail-rail-btn" data-tone={item.tone} aria-label={item.label} disabled={item.disabled} onClick={item.onClick} icon={item.icon} />
                </Tooltip>
              </div>
            ))}
          </div>

          <span className="om-html-detail-rail-sep" aria-hidden="true" />

          <div className="om-html-detail-rail-group">
            <div className="om-html-detail-rail-item" data-action="like">
              <Tooltip label={t(liked ? 'Liked' : 'Like')} side="left">
                <Button type="button" variant="plain" className="om-html-detail-rail-btn" data-liked={liked || undefined} aria-label={t(liked ? 'Liked' : 'Like')} aria-pressed={liked} disabled={!activeItem} onClick={onToggleLike}>
                  <RemixIcon name={liked ? 'thumb-up-fill' : 'thumb-up-line'} size={17} />
                </Button>
              </Tooltip>
              {(activeItem?.stats.likes ?? 0) > 0 && <span className="om-html-detail-rail-label" data-liked={liked || undefined}>{formatCompactMetric(activeItem!.stats.likes)}</span>}
            </div>
            {canShowDetails && (
              <div className="om-html-detail-rail-item" data-action="comments">
                <Tooltip label={t('Details & Comments')} side="left">
                  <Button type="button" variant="plain" className="om-html-detail-rail-btn" data-active={asideOpen || undefined} aria-label={t('Details & Comments')} aria-pressed={asideOpen} onClick={onToggleAside}>
                    <RemixIcon name={asideOpen ? 'chat-1-fill' : 'chat-1-line'} size={17} />
                  </Button>
                </Tooltip>
                {commentsCount > 0 && <span className="om-html-detail-rail-label" data-active={asideOpen || undefined}>{formatCompactMetric(commentsCount)}</span>}
              </div>
            )}
            {layout === 'workspace' && !isPrivateUpload(activeItem) && (
              <div className="om-html-detail-rail-item" data-action="share">
                <HtmlDetailSharePopover
                  open={shareOpen}
                  onOpenChange={setShareOpen}
                  disabled={!activeItem || !canCopyShareUrl}
                  shareUrl={shareUrl}
                  shareOnXUrl={shareOnXUrl}
                  embedUrl={activeItem?.sourceKind === 'user-published' ? undefined : (openTabHref || shareUrl)}
                  localizedTitle={localizedTitle}
                  copied={copied}
                  side="left"
                  align="end"
                  sideOffset={10}
                  onCopyShareUrl={onCopyShareUrl}
                  onRecordShare={onRecordShare}
                  trigger={
                    <Button
                      type="button"
                      variant="plain"
                      className="om-html-detail-rail-btn"
                      aria-label={t('Share')}
                      aria-expanded={shareOpen}
                      disabled={!activeItem || !canCopyShareUrl}
                    >
                      <RemixIcon name="share-forward-line" size={17} />
                    </Button>
                  }
                />
                {(activeItem?.stats.shares ?? 0) > 0 && <span className="om-html-detail-rail-label">{formatCompactMetric(activeItem!.stats.shares)}</span>}
              </div>
            )}
            {activeItem?.allowRemix && (
              <div className="om-html-detail-rail-item" data-action="remix">
                <Tooltip label={t('Remix')} side="left">
                  <Button type="button" variant="plain" className="om-html-detail-rail-btn" data-tone="accent" aria-label={t('Remix')} onClick={() => onRemix(activeItem)}>
                    <RemixIcon name="sparkling-line" size={17} />
                  </Button>
                </Tooltip>
              </div>
            )}
          </div>
        </nav>
      </div>
    </>
  );
}
