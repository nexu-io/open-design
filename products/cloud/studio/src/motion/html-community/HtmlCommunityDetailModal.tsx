import { htmlItemForDisplay, isHtmlCommunitySandboxShareUrl } from '../../../../shared/html-community-url';
import { toPublic } from '../../../../shared/public-base';
import { isPrivateUpload } from './useAuthorPreview';
import { useHtmlCommunityWrite } from './useHtmlCommunityWrite';
import { Modal } from 'open-design-ui/modal';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  HTML_COMMUNITY_BRAND_NAME,
  isVisibleInPublicHtmlCommunity,
  type HtmlCommentAnchor,
  type HtmlCommunityComment,
  type HtmlCommunityItem,
  type HtmlCommunityReactionId,
} from '../../../../shared/html-community';
import {
  formatHtmlExploreDetailDescription,
  formatHtmlExploreDetailTitle,
  getHtmlCommunityLocaleCopy,
  localizedHtmlCommunityPath,
  parseLocalizedHtmlCommunityPath,
  type HtmlCommunityLocale,
} from '../../../../shared/localized-html-community';
import { useI18n } from '../../i18n/I18n';
import { HtmlDetailComments } from './HtmlDetailComments';
import { HtmlDetailStage } from './HtmlDetailStage';
import { resolveHtmlCoverSrc } from './HtmlItemThumb';
import { HtmlCommunityApiError, htmlCommunityClient, localizeHtmlItem } from './htmlCommunityClient';
import { assignUniquePixelAvatars } from './htmlCommunityVisuals';
import { useHtmlFeedNavigation } from './htmlFeedEngine';
import { trackHtmlExploreAction } from './htmlExploreTracking';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function logNonCriticalError(action: string, error: unknown): void {
  console.debug(`[HtmlCommunityDetailModal] ${action} failed:`, error);
}

function resolveCommunityLocale(locale: string): HtmlCommunityLocale {
  return parseLocalizedHtmlCommunityPath(`/${locale}/html-explore`)?.locale ?? 'en';
}

function resolveCanonicalShareUrl(
  item: HtmlCommunityItem | null,
  communityLocale: HtmlCommunityLocale,
  allowFallbackToDetailPage: boolean,
): string {
  if (!item) return '';
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const raw = item.shareUrl?.trim() ?? '';
  if (
    allowFallbackToDetailPage
    && isVisibleInPublicHtmlCommunity(item)
    && (!raw || isHtmlCommunitySandboxShareUrl(item, raw))
  ) {
    const canonicalPath = toPublic(localizedHtmlCommunityPath(communityLocale, item.slug || item.id));
    return origin ? `${origin}${canonicalPath}` : canonicalPath;
  }
  if (!raw) {
    if (!allowFallbackToDetailPage) return '';
    const canonicalPath = toPublic(localizedHtmlCommunityPath(communityLocale, item.slug || item.id));
    return origin ? `${origin}${canonicalPath}` : canonicalPath;
  }
  if (raw.startsWith('/')) {
    const parsedLegacy = parseLocalizedHtmlCommunityPath(raw);
    const normalizedPath = toPublic(parsedLegacy?.isLegacyBase
      ? localizedHtmlCommunityPath(parsedLegacy.locale, parsedLegacy.slug)
      : raw);
    return origin ? `${origin}${normalizedPath}` : normalizedPath;
  }
  try {
    const parsedUrl = new URL(raw);
    const parsedLegacy = parseLocalizedHtmlCommunityPath(parsedUrl.pathname);
    if (parsedLegacy?.isLegacyBase) {
      parsedUrl.pathname = localizedHtmlCommunityPath(parsedLegacy.locale, parsedLegacy.slug);
      return parsedUrl.toString();
    }
  } catch (err) {
    logNonCriticalError('parse share URL', err);
    return raw;
  }
  return raw;
}

function resolveShareUrlWithRef(fullShareUrl: string, authorHandle: string | null | undefined): string {
  if (!fullShareUrl) return '';
  const refHandle = authorHandle?.replace(/^@/, '').trim();
  if (!refHandle || !/^https?:\/\//i.test(fullShareUrl)) return fullShareUrl;
  try {
    const parsed = new URL(fullShareUrl);
    if (!parsed.searchParams.has('ref')) {
      parsed.searchParams.set('ref', refHandle);
      return parsed.toString();
    }
  } catch (err) {
    logNonCriticalError('append ref query param', err);
  }
  return fullShareUrl;
}

type ViewerEngagement = {
  liked: boolean;
  bookmarked: boolean;
  reactions: HtmlCommunityReactionId[];
};

const EMPTY_VIEWER: ViewerEngagement = { liked: false, bookmarked: false, reactions: [] };

export function HtmlCommunityDetailModal({
  guest = false,
  openComments = false,
  itemId,
  poolItems = [],
  onSelectItem,
  onLoadMore,
  onClose,
  onRemix,
  onItemUpdated,
  onSelectTopic,
  onNotify,
}: {
  guest?: boolean;
  openComments?: boolean;
  itemId: string | null;
  poolItems?: readonly HtmlCommunityItem[];
  onSelectItem?: (nextId: string) => void;
  onLoadMore?: () => void | Promise<void>;
  onClose: () => void;
  onRemix: (item: HtmlCommunityItem) => void;
  onItemUpdated: (item: HtmlCommunityItem) => void;
  onSelectTopic: (topic: string) => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
}) {
  const layout = useHtmlCommunityLayout();
  const { t, locale } = useI18n();
  const communityLocale = useMemo(() => resolveCommunityLocale(locale), [locale]);
  const [internalId, setInternalId] = useState<string | null>(itemId);
  useEffect(() => { setInternalId(itemId); }, [itemId]);

  const activeId = itemId ? (onSelectItem ? itemId : (internalId ?? itemId)) : null;

  const [item, setItem] = useState<HtmlCommunityItem | null>(null);
  const [relatedItems, setRelatedItems] = useState<HtmlCommunityItem[]>([]);
  const [fallbackFeedPool, setFallbackFeedPool] = useState<HtmlCommunityItem[]>([]);
  const [comments, setComments] = useState<HtmlCommunityComment[]>([]);
  const [viewer, setViewer] = useState<ViewerEngagement>(EMPTY_VIEWER);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<{ id: string; message: string; notFound: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const write = useHtmlCommunityWrite(guest, onNotify);
  const [asideRequested, setAsideOpen] = useState(openComments);
  useEffect(() => { if (openComments) setAsideOpen(true); }, [openComments]);
  const [pinMode, setPinMode] = useState(false);
  const [pendingAnchor, setPendingAnchor] = useState<HtmlCommentAnchor | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);
  const openedAtRef = useRef<number>(Date.now());
  const fullscreenFallbackTimerRef = useRef<number | null>(null);
  const copyResetTimerRef = useRef<number | null>(null);

  const isStageFullscreen = nativeFullscreen || fallbackFullscreen;

  useEffect(() => {
    if (!itemId) {
      setFallbackFeedPool([]);
      setRelatedItems([]);
      setAsideOpen(false);
      setFallbackFullscreen(false);
      return;
    }
    if (poolItems.length > 1) return;
    let alive = true;
    void htmlCommunityClient.fetchFeed({ sort: 'for_you', limit: 30 })
      .then(res => { if (alive) setFallbackFeedPool(res.items); })
      .catch(err => logNonCriticalError('hydrate ambient feed pool', err));
    return () => { alive = false; };
  }, [itemId, poolItems.length]);

  const effectivePool = useMemo(() => {
    const map = new Map<string, HtmlCommunityItem>();
    for (const entry of poolItems) map.set(entry.id, entry);
    for (const entry of fallbackFeedPool) {
      if (!map.has(entry.id)) map.set(entry.id, entry);
    }
    return Array.from(map.values());
  }, [fallbackFeedPool, poolItems]);

  const handleNavigate = useCallback((nextId: string) => {
    // Keep the public slug in the address, like the card links.
    const next = effectivePool.find(entry => entry.id === nextId) ?? relatedItems.find(entry => entry.id === nextId);
    if (onSelectItem) onSelectItem(next?.slug || nextId);
    else setInternalId(nextId);
  }, [effectivePool, onSelectItem, relatedItems]);

  const poolItem = useMemo(
    () => (activeId ? effectivePool.find(entry => entry.id === activeId || entry.slug === activeId) ?? null : null),
    [activeId, effectivePool],
  );
  const fetchError = failure?.id === activeId ? failure : null;
  const matchingItem = item && (item.id === activeId || item.slug === activeId) ? item : poolItem;
  const selectedItem = fetchError?.notFound ? null : matchingItem;
  const activeItem = useMemo(() => selectedItem && htmlItemForDisplay(selectedItem), [selectedItem]);
  const asideOpen = asideRequested && Boolean(activeItem || !fetchError);

  const feedNav = useHtmlFeedNavigation({
    activeItemId: activeId ? activeItem?.id : null,
    poolItems: effectivePool,
    fallbackRelated: relatedItems,
    onNavigate: handleNavigate,
    onNeedMore: onLoadMore ? () => { void onLoadMore(); } : undefined,
  });

  useEffect(() => {
    if (!activeId) {
      setItem(null);
      setFailure(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setFailure(null);
    setComments([]);
    setViewer(EMPTY_VIEWER);
    setCopied(false);
    openedAtRef.current = Date.now();

    void htmlCommunityClient.fetchItem(activeId)
      .then(res => {
        if (!alive) return;
        setItem(res.item);
        setComments(res.comments);
        setRelatedItems(res.related);
        setViewer(res.viewer);
        void htmlCommunityClient.interact(activeId, { action: 'view' })
          .catch(err => logNonCriticalError('track view', err));
      })
      .catch(err => {
        if (!alive) return;
        const notFound = err instanceof HtmlCommunityApiError && err.status === 404;
        let message = t('Could not load this creation.');
        if (notFound) message = t('Creation not found.');
        else if (err instanceof Error && !(err instanceof HtmlCommunityApiError) && !(err instanceof TypeError)) {
          message = err.message || message;
        }
        setFailure({ id: activeId, message, notFound });
      })
      .finally(() => { if (alive) setLoading(false); });

    return () => {
      alive = false;
      const dwellMs = Date.now() - openedAtRef.current;
      if (dwellMs >= 3000) {
        void htmlCommunityClient.interact(activeId, { action: 'dwell', dwellMs })
          .catch(err => logNonCriticalError('track dwell', err));
      }
    };
  }, [activeId, t]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const matched = Boolean(document.fullscreenElement && document.fullscreenElement === stageRef.current);
      if (matched) {
        if (fullscreenFallbackTimerRef.current !== null) {
          window.clearTimeout(fullscreenFallbackTimerRef.current);
          fullscreenFallbackTimerRef.current = null;
        }
        setNativeFullscreen(true);
        setFallbackFullscreen(false);
      } else {
        setNativeFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (fullscreenFallbackTimerRef.current !== null) {
        window.clearTimeout(fullscreenFallbackTimerRef.current);
        fullscreenFallbackTimerRef.current = null;
      }
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
    };
  }, []);

  const toggleStageFullscreen = useCallback(() => {
    if (fullscreenFallbackTimerRef.current !== null) {
      window.clearTimeout(fullscreenFallbackTimerRef.current);
      fullscreenFallbackTimerRef.current = null;
    }
    if (nativeFullscreen || (document.fullscreenElement && document.fullscreenElement === stageRef.current)) {
      void document.exitFullscreen?.();
      setFallbackFullscreen(false);
      return;
    }
    if (fallbackFullscreen) {
      setFallbackFullscreen(false);
      return;
    }
    const target = stageRef.current;
    if (target && typeof target.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
      try {
        Promise.resolve(target.requestFullscreen()).catch(() => setFallbackFullscreen(true));
      } catch {
        setFallbackFullscreen(true);
        return;
      }
      fullscreenFallbackTimerRef.current = window.setTimeout(() => {
        fullscreenFallbackTimerRef.current = null;
        if (document.fullscreenElement !== target) setFallbackFullscreen(true);
      }, 120);
      return;
    }
    setFallbackFullscreen(true);
  }, [fallbackFullscreen, nativeFullscreen]);

  // Game-feed-compatible keyboard shortcuts (Alt+ArrowUp / Alt+ArrowDown) while preserving iframe keys.
  useEffect(() => {
    if (!activeId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (fallbackFullscreen) {
          event.stopPropagation();
          setFallbackFullscreen(false);
          return;
        }
        if (asideOpen) {
          event.stopPropagation();
          setAsideOpen(false);
          return;
        }
      }
      if (isEditableTarget(event.target)) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          feedNav.goNext();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          feedNav.goPrevious();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeId, asideOpen, fallbackFullscreen, feedNav]);

  useEffect(() => {
    if (!activeId || typeof Image === 'undefined') return;
    const index = effectivePool.findIndex(entry => entry.id === activeId || entry.slug === activeId);
    if (index < 0) return;
    for (const candidate of [effectivePool[index + 1], effectivePool[index + 2], effectivePool[index - 1]]) {
      const src = candidate ? resolveHtmlCoverSrc(candidate) : null;
      if (!src) continue;
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
    }
  }, [activeId, effectivePool]);

  const localized = activeItem ? localizeHtmlItem(activeItem, locale) : { title: '', description: '' };

  const commentAvatarMap = useMemo(
    () => assignUniquePixelAvatars([activeItem?.authorId ?? '', ...comments.map(c => c.authorId || c.authorName)]),
    [activeItem?.authorId, comments],
  );
  const pinnedComments = useMemo(
    () => comments.filter(c => Boolean(c.anchor && Number.isFinite(c.anchor.x) && Number.isFinite(c.anchor.y))),
    [comments],
  );

  useEffect(() => {
    if (!activeItem) return;
    const prevTitle = document.title;
    const nextTitle = formatHtmlExploreDetailTitle(localized.title, activeItem.category, communityLocale, HTML_COMMUNITY_BRAND_NAME);
    const localeCopy = getHtmlCommunityLocaleCopy(communityLocale);
    const rawDesc = localized.description.trim()
      || localeCopy.defaultDetailDescription(localeCopy.categoryLabel(activeItem.category), activeItem.authorName);
    const nextDesc = formatHtmlExploreDetailDescription(rawDesc, communityLocale);

    // Match the server-rendered metadata so SPA navigation & hydration keep per-work title/description.
    document.title = nextTitle;
    const metaUpdates: Array<{ el: Element; prev: string | null }> = [];
    const setMeta = (selector: string, content: string) => {
      const el = document.querySelector(selector);
      if (!el) return;
      metaUpdates.push({ el, prev: el.getAttribute('content') });
      el.setAttribute('content', content);
    };
    setMeta('meta[name="description"]', nextDesc);
    setMeta('meta[property="og:title"]', nextTitle);
    setMeta('meta[property="og:description"]', nextDesc);
    setMeta('meta[name="twitter:title"]', nextTitle);
    setMeta('meta[name="twitter:description"]', nextDesc);

    return () => {
      document.title = prevTitle;
      for (const { el, prev } of metaUpdates) {
        if (prev !== null) el.setAttribute('content', prev);
      }
    };
  }, [activeItem, communityLocale, localized.title, localized.description]);

  useEffect(() => {
    setPinMode(false);
    setPendingAnchor(null);
    setHighlightedCommentId(null);
  }, [activeItem?.id]);

  if (!activeId) return null;

  const embedShareUrl = resolveCanonicalShareUrl(activeItem, communityLocale, false);
  const fullShareUrl = resolveCanonicalShareUrl(activeItem, communityLocale, true);
  const shareUrlWithRef = resolveShareUrlWithRef(fullShareUrl, activeItem?.authorHandle);
  const shareOnXUrl = activeItem && isVisibleInPublicHtmlCommunity(activeItem)
    ? `${typeof window !== 'undefined' && window.location?.origin ? window.location.origin : ''}${toPublic(localizedHtmlCommunityPath(communityLocale, activeItem.slug || activeItem.id))}`
    : shareUrlWithRef;
  const openTabHref = embedShareUrl || activeItem?.previewUrl || '';

  const applyEngagement = async (
    payload: Parameters<typeof htmlCommunityClient.interact>[1],
    updater: (prev: ViewerEngagement) => ViewerEngagement,
  ) => {
    if (!activeItem) return;
    const res = await write(() => htmlCommunityClient.interact(activeItem.id, payload));
    if (res) {
      setViewer(updater);
      setItem(res.item);
      onItemUpdated(res.item);
    }
  };

  const toggleLike = () => {
    const next = !viewer.liked;
    if (next && activeItem) trackHtmlExploreAction('like', { page: 'work_detail', area: 'modal', item: activeItem });
    void applyEngagement({ action: 'like', on: next }, prev => ({ ...prev, liked: next }));
  };

  const toggleBookmark = () => {
    const next = !viewer.bookmarked;
    if (next && activeItem) trackHtmlExploreAction('favorite', { page: 'work_detail', area: 'modal', item: activeItem });
    void applyEngagement({ action: 'bookmark', on: next }, prev => ({ ...prev, bookmarked: next }));
  };

  const toggleReaction = (reaction: HtmlCommunityReactionId) => {
    const next = !viewer.reactions.includes(reaction);
    void applyEngagement({ action: 'reaction', reaction, on: next }, prev => ({
      ...prev,
      reactions: next ? [...prev.reactions, reaction] : prev.reactions.filter(r => r !== reaction),
    }));
  };

  const submitComment = async (body: string, parentId: string | null): Promise<boolean> => {
    if (!activeItem || !body.trim()) return false;
    const res = await write(() => htmlCommunityClient.addComment(activeItem.id, {
      body: body.trim(),
      parentId,
      ...(pendingAnchor ? { anchor: pendingAnchor } : {}),
    }), t('Could not post comment.'));
    if (!res) return false;
    setComments(res.comments);
    setPendingAnchor(null);
    setPinMode(false);
    const updated = { ...activeItem, stats: { ...activeItem.stats, comments: res.comments.length } };
    setItem(updated);
    onItemUpdated(updated);
    return true;
  };

  const recordShare = () => {
    if (!activeItem) return;
    trackHtmlExploreAction('copy_link', { page: 'work_detail', area: 'modal', item: activeItem });
    void htmlCommunityClient.interact(activeItem.id, { action: 'share' })
      .then(res => {
        if (!res?.item) return;
        setItem(prev => (prev && prev.id === res.item.id ? res.item : prev));
        onItemUpdated(res.item);
      })
      .catch(err => logNonCriticalError('track share', err));
  };

  const copyShareUrl = async () => {
    if (!activeItem || !shareUrlWithRef) return;
    try {
      await navigator.clipboard.writeText(shareUrlWithRef);
    } catch (err) {
      logNonCriticalError('copy share link', err);
    }
    setCopied(true);
    if (copyResetTimerRef.current !== null) window.clearTimeout(copyResetTimerRef.current);
    copyResetTimerRef.current = window.setTimeout(() => {
      copyResetTimerRef.current = null;
      setCopied(false);
    }, 2000);
    recordShare();
  };

  const handleRemix = (target: HtmlCommunityItem) => {
    trackHtmlExploreAction('remix', { page: 'work_detail', area: 'modal', item: target });
    void htmlCommunityClient.interact(target.id, { action: 'remix' })
      .catch(err => logNonCriticalError('track remix', err));
    onRemix(target);
  };

  const handleStagePinClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!pinMode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.round(((event.clientX - rect.left) / rect.width) * 1000) / 10;
    const y = Math.round(((event.clientY - rect.top) / rect.height) * 1000) / 10;
    setPendingAnchor({ x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) });
    setPinMode(false);
    setAsideOpen(true);
    window.setTimeout(() => commentInputRef.current?.focus(), 60);
  };

  const toggleAside = () => setAsideOpen(prev => !prev);
  const togglePinMode = () => setPinMode(prev => !prev);

  return (
    <Modal
      open={Boolean(activeId)}
      title={localized.title || t('HTML Preview')}
      labels={{ close: t('Dismiss') }}
      footer={null}
      className="om-od-modal-shell inset-0! top-0! left-0! translate-none! w-screen! h-dvh! max-w-none! max-h-none!"
      onOpenChange={open => {
        if (!open) {
          if (fallbackFullscreen) { setFallbackFullscreen(false); return; }
          if (asideOpen) { setAsideOpen(false); return; }
          onClose();
        }
      }}
    >
      <div className="contents" data-html-layout={layout}>
        <div
          className="om-html-detail-popup"
          data-fullscreen-stage={isStageFullscreen || undefined}
          data-aside-open={asideOpen || undefined}
          aria-label={localized.title || t('HTML Preview')}
        >
          <HtmlDetailStage
            stageRef={stageRef} activeItem={activeItem} localizedTitle={localized.title}
            openTabHref={openTabHref} shareUrl={shareUrlWithRef} shareOnXUrl={shareOnXUrl}
            canCopyShareUrl={Boolean(shareUrlWithRef) && !isPrivateUpload(activeItem)}
            loading={loading} fetchError={fetchError?.message ?? null} isStageFullscreen={isStageFullscreen}
            asideOpen={asideOpen} commentsCount={comments.length}
            liked={viewer.liked} bookmarked={viewer.bookmarked} copied={copied}
            pin={{
              pinMode, pendingAnchor, pinnedComments, highlightedCommentId,
              onTogglePinMode: togglePinMode,
              onCancelPinMode: () => setPinMode(false),
              onStagePinClick: handleStagePinClick,
              onSelectPin: commentId => { setHighlightedCommentId(commentId); setAsideOpen(true); },
            }}
            feedNav={feedNav}
            onClose={onClose} onToggleAside={toggleAside} onToggleFullscreen={toggleStageFullscreen}
            onToggleLike={toggleLike} onToggleBookmark={toggleBookmark}
            onCopyShareUrl={() => void copyShareUrl()}
            onRecordShare={recordShare} onRemix={handleRemix}
          />

          {asideOpen && (
            <HtmlDetailComments
              activeItem={activeItem} localizedTitle={localized.title} localizedDescription={localized.description}
              communityLocale={communityLocale} shareUrl={layout === 'workspace' ? shareUrlWithRef : fullShareUrl}
              loading={loading} comments={comments} relatedItems={relatedItems}
              commentAvatarMap={commentAvatarMap} viewer={viewer} copied={copied}
              commentInputRef={commentInputRef}
              pin={{
                pinMode, pendingAnchor, pinnedComments, highlightedCommentId,
                onTogglePinMode: togglePinMode,
                onClearPendingAnchor: () => setPendingAnchor(null),
                onHighlightComment: setHighlightedCommentId,
              }}
              onCloseAside={() => setAsideOpen(false)} onCloseModal={onClose} onRemix={handleRemix}
              onToggleLike={toggleLike} onToggleBookmark={toggleBookmark} onToggleReaction={toggleReaction}
              onCopyShareUrl={() => void copyShareUrl()}
              onRecordShare={recordShare}
              onSubmitComment={submitComment} onSelectTopic={onSelectTopic} onNavigateItem={handleNavigate}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
