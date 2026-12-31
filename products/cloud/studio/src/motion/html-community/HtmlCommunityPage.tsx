import { htmlItemForDisplay, isHtmlCommunitySandboxShareUrl } from '../../../../shared/html-community-url';
import { toPublic } from '../../../../shared/public-base';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isVisibleInPublicHtmlCommunity,
  type HtmlCommunityCategory,
  type HtmlCommunityFeedResponse,
  type HtmlCommunityItem,
  type HtmlCommunitySortMode,
  type HtmlUserFollows,
} from '../../../../shared/html-community';
import { localizedHtmlCommunityPath, getHtmlCommunityLocaleCopy, parseLocalizedHtmlCommunityPath } from '../../../../shared/localized-html-community';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  HtmlCardSkeleton,
  HtmlCommunityCard,
  HtmlWorkspaceCard,
  HtmlFeedLoadingSkeleton,
  partitionSpotlightItems,
} from './HtmlCommunityCard';
import { HtmlCommunityDetailModal } from './HtmlCommunityDetailModal';
import { HtmlActiveFilterBar, HtmlCommunityDock } from './HtmlCommunityDock';
import { HtmlCommunitySearchInput, HtmlCommunitySortTabs, HtmlCommunityTopicsBar, HtmlWorkspaceDock } from './HtmlWorkspaceDock';
import { HtmlCommunityLayout } from './htmlCommunityLayout';
import { HtmlCommunityHero } from './HtmlCommunityHero';
import { HtmlCommunitySidebar } from './HtmlCommunitySidebar';
import { HtmlCommunityUploadDialog } from './HtmlCommunityUploadDialog';
import type { UploadSourceTab } from './HtmlUploadDropzone';
import { createHtmlFeedSessionSeed, HtmlCommunityApiError, htmlCommunityClient } from './htmlCommunityClient';
import { assignUniquePixelAvatars } from './htmlCommunityVisuals';
import { extractDroppedFiles, looksLikePasteableHtml } from './htmlDropIngestion';
import {
  trackHtmlExploreAction,
  trackHtmlExploreSearch,
} from './htmlExploreTracking';
import { useHtmlCommunityWrite } from './useHtmlCommunityWrite';
import './htmlCommunity.css';

const HTML_FEED_PAGE_SIZE = 21;
const INITIAL_SKELETON_COUNT = 6;
const APPEND_SKELETON_COUNT = 3;

const SEO_GUIDE_CARDS: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: 'Free HTML Hosting in One Click',
    body: 'Drop .html, folder, or .zip here',
  },
  {
    title: 'Live HTML Viewer & Visual Pin Review',
    body: 'Preview interactive HTML prototypes, PRDs, slide decks, and WebGL demos right in the browser. Click anywhere on the canvas to pin feedback for teammates without switching tools.',
  },
  {
    title: 'Open-Source HTML Showcase & AI Remix',
    body: 'Browse curated open-source HTML creations with full author attribution and GitHub repository links, or launch any work into OpenDesign to remix and customize it.',
  },
];

type FollowTarget =
  | { field: 'categories'; value: HtmlCommunityCategory }
  | { field: 'topics' | 'authors'; value: string };
type FollowChange = FollowTarget & { on: boolean };

function applyFollow(follows: HtmlUserFollows, { field, value, on }: FollowChange): HtmlUserFollows {
  const list = follows[field].filter(entry => entry !== value);
  return { ...follows, [field]: on ? [...list, value] : list };
}

function withFollows(feed: HtmlCommunityFeedResponse, follows: HtmlUserFollows): HtmlCommunityFeedResponse {
  return { ...feed, viewer: { ...feed.viewer, follows } };
}

const TOPNAV_HIDE_MIN_SCROLL_TOP = 56;
const TOPNAV_SHOW_AT_TOP = 16;
const TOPNAV_HIDE_DELTA = 10;
const TOPNAV_SHOW_DELTA = 14;
const TOPNAV_MIN_SCROLLABLE_RANGE = 120;
const TOPNAV_TRANSITION_LOCK_MS = 320;
const BACK_TO_TOP_ENTER_PX = 240;
const BACK_TO_TOP_EXIT_PX = 180;

function hasDragFiles(dataTransfer: DataTransfer | null): boolean {
  return Array.from(dataTransfer?.types ?? []).includes('Files');
}

function mergeUpdatedItem(entry: HtmlCommunityItem, updated: HtmlCommunityItem): HtmlCommunityItem {
  return { ...entry, ...updated, recommendReason: updated.recommendReason ?? entry.recommendReason };
}

export function HtmlCommunityPage({
  initialItemId,
  initialTopic,
  workspaceRail = false,
  onItemRouteChange,
  onRemixItem,
  onOpenProfile,
  onOpenMcp,
  onNotify,
}: {
  initialItemId?: string | null;
  initialTopic?: string | null;
  workspaceRail?: boolean;
  onItemRouteChange?: (itemId: string | null) => void;
  onRemixItem: (item: HtmlCommunityItem) => void;
  onOpenProfile: () => void;
  onOpenMcp: () => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
}) {
  const { t, locale } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [sort, setSort] = useState<HtmlCommunitySortMode>('for_you');
  const [category, setCategory] = useState<HtmlCommunityCategory | 'all'>(() =>
    (typeof window !== 'undefined' ? parseLocalizedHtmlCommunityPath(window.location.pathname)?.category : null) ?? 'all',
  );
  const [topic, setTopic] = useState<string>(initialTopic ?? '');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [feed, setFeed] = useState<HtmlCommunityFeedResponse | null>(null);
  const authorId = typeof window === 'undefined' ? undefined : new URLSearchParams(window.location.search).get('author') || undefined;
  const guest = feed?.viewer.viewerId === 'guest';
  const write = useHtmlCommunityWrite(guest, onNotify);
  const [commentsRequested, setCommentsRequested] = useState(false);
  const [items, setItems] = useState<HtmlCommunityItem[]>([]);
  const searchTitles = useMemo(
    () => workspaceRail ? [...new Set(items.map(item => item.title))] : [],
    [items, workspaceRail],
  );
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadSourceTab, setUploadSourceTab] = useState<UploadSourceTab>('files');
  const [droppedFiles, setDroppedFiles] = useState<File[] | null>(null);
  const [pastedHtml, setPastedHtml] = useState<string | null>(null);
  const [pageDragging, setPageDragging] = useState(false);
  const [draggingHero, setDraggingHero] = useState(false);
  const [detailId, setDetailIdState] = useState<string | null>(initialItemId ?? null);
  const setDetailId = useCallback((nextId: string | null) => {
    setDetailIdState(nextId);
    onItemRouteChange?.(nextId);
  }, [onItemRouteChange]);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [topnavHidden, setTopnavHidden] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const dragDepthRef = useRef(0);
  const requestSeqRef = useRef(0);
  const followQueue = useRef<FollowChange[]>([]);
  const followVersion = useRef(0);
  const lastSearch = useRef('');
  const loadingMoreRef = useRef(false);
  const inFlightCursorRef = useRef<string | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const [feedSessionSeed] = useState(() => createHtmlFeedSessionSeed());

  const clearDragState = useCallback(() => {
    dragDepthRef.current = 0;
    setPageDragging(false);
    setDraggingHero(false);
  }, []);

  useEffect(() => { setDetailIdState(initialItemId ?? null); }, [initialItemId]);

  // Only workspace Explore hides its header while the feed scrolls.
  useEffect(() => {
    if (!workspaceRail) return;
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    let rafId = 0;
    let lastTop = Math.max(0, scrollEl.scrollTop);
    let lastClientHeight = scrollEl.clientHeight;
    let lastScrollHeight = scrollEl.scrollHeight;
    let accumDelta = 0;
    let lockUntil = 0;
    let hidden = false;
    let backToTop = false;

    const setHidden = (next: boolean, lock = false) => {
      if (hidden === next) return;
      hidden = next;
      if (lock) lockUntil = performance.now() + TOPNAV_TRANSITION_LOCK_MS;
      accumDelta = 0;
      setTopnavHidden(next);
    };

    const evaluate = () => {
      rafId = 0;
      const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      const currentTop = Math.max(0, Math.min(scrollEl.scrollTop, maxScroll));
      const heightGrew = lastClientHeight > 0 && scrollEl.clientHeight > lastClientHeight;
      const scrollHeightChanged = lastScrollHeight > 0 && scrollEl.scrollHeight !== lastScrollHeight;
      lastClientHeight = scrollEl.clientHeight;
      lastScrollHeight = scrollEl.scrollHeight;

      const nextBackToTop = backToTop
        ? currentTop > BACK_TO_TOP_EXIT_PX
        : currentTop >= BACK_TO_TOP_ENTER_PX;
      if (nextBackToTop !== backToTop) {
        backToTop = nextBackToTop;
        setShowBackToTop(nextBackToTop);
      }

      if (currentTop <= TOPNAV_SHOW_AT_TOP || maxScroll < TOPNAV_MIN_SCROLLABLE_RANGE) {
        lastTop = currentTop;
        accumDelta = 0;
        setHidden(false);
        return;
      }

      if (performance.now() < lockUntil) {
        lastTop = currentTop;
        accumDelta = 0;
        return;
      }

      const delta = currentTop - lastTop;
      lastTop = currentTop;
      if (delta === 0 || ((heightGrew || scrollHeightChanged) && delta < 0)) return;

      if ((delta > 0 && accumDelta < 0) || (delta < 0 && accumDelta > 0)) {
        accumDelta = 0;
      }
      accumDelta += delta;

      if (!hidden && currentTop >= TOPNAV_HIDE_MIN_SCROLL_TOP && accumDelta >= TOPNAV_HIDE_DELTA) {
        setHidden(true, true);
      } else if (hidden && accumDelta <= -TOPNAV_SHOW_DELTA) {
        setHidden(false, true);
      }
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(evaluate);
    };

    const ro = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          if (!rafId) rafId = window.requestAnimationFrame(evaluate);
        })
      : null;
    ro?.observe(scrollEl);
    const hubEl = scrollEl.querySelector('.om-html-hub');
    if (ro && hubEl) ro.observe(hubEl);

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      scrollEl.removeEventListener('scroll', onScroll);
    };
  }, [workspaceRail]);

  useEffect(() => {
    if (detailId) return;
    const prevTitle = document.title;
    const localeCopy = getHtmlCommunityLocaleCopy(locale);
    const nextTitle = topic
      ? `#${topic} ${localeCopy.seo.tagTitle} | OpenDesign Explore`
      : category !== 'all'
        ? `${localeCopy.categoryLabel(category)} — Interactive HTML Demos | OpenDesign Explore`
        : localeCopy.hubTitle;
    document.title = nextTitle;
    const descEl = document.querySelector('meta[name="description"]');
    const prevDesc = descEl?.getAttribute('content') ?? null;
    if (descEl) descEl.setAttribute('content', localeCopy.hubDescription);
    return () => {
      document.title = prevTitle;
      if (descEl && prevDesc !== null) descEl.setAttribute('content', prevDesc);
    };
  }, [detailId, locale, category, topic]);

  useEffect(() => {
    if (initialTopic !== undefined) setTopic(initialTopic ?? '');
  }, [initialTopic]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const loadFeed = useCallback(async (cursor?: string | null, options?: { silent?: boolean }) => {
    const append = Boolean(cursor);
    const silent = Boolean(options?.silent);
    if (append) {
      if (loadingMoreRef.current || inFlightCursorRef.current === cursor) return;
      loadingMoreRef.current = true;
      inFlightCursorRef.current = cursor ?? null;
      setLoadingMore(true);
      setLoadMoreError(false);
    } else {
      requestSeqRef.current += 1;
      loadingMoreRef.current = false;
      inFlightCursorRef.current = null;
      if (!silent) setLoading(true);
      setLoadingMore(false);
      setLoadError(false);
      setLoadMoreError(false);
    }
    const seq = requestSeqRef.current;
    const version = followVersion.current;
    if (!debouncedQuery) lastSearch.current = '';
    const searchStartMs = !append && !silent && debouncedQuery && debouncedQuery !== lastSearch.current
      ? performance.now() : null;

    try {
      const res = await htmlCommunityClient.fetchFeed({
        sort,
        category,
        topic: topic || undefined,
        authorId,
        query: debouncedQuery || undefined,
        limit: HTML_FEED_PAGE_SIZE,
        cursor,
        seed: feedSessionSeed,
      });
      if (requestSeqRef.current !== seq) return;
      const preserveFollows = followQueue.current.length > 0 || version !== followVersion.current;
      setFeed(prev => prev && preserveFollows ? withFollows(res, prev.viewer.follows) : res);
      if (searchStartMs !== null) {
        lastSearch.current = debouncedQuery;
        trackHtmlExploreSearch(debouncedQuery, res.items.length, performance.now() - searchStartMs);
      }
      setItems(prev => {
        if (!append) return res.items;
        const seen = new Set(prev.map(entry => entry.id));
        const incoming = res.items.filter(entry => !seen.has(entry.id));
        return incoming.length > 0 ? [...prev, ...incoming] : prev;
      });
    } catch {
      if (requestSeqRef.current !== seq) return;
      if (append) setLoadMoreError(true);
      else if (!silent) setLoadError(true);
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
        setLoadingMore(false);
        loadingMoreRef.current = false;
        inFlightCursorRef.current = null;
      }
    }
  }, [authorId, sort, category, topic, debouncedQuery, feedSessionSeed]);

  useEffect(() => { void loadFeed(null); }, [loadFeed]);

  const handleLoadMore = useCallback(() => {
    const cursor = feed?.nextCursor;
    if (!cursor || loading || loadingMoreRef.current || loadMoreError) return;
    void loadFeed(cursor);
  }, [feed?.nextCursor, loadFeed, loadMoreError, loading]);

  // Prefetch the next feed page relative to the scrolling pane height before reaching the bottom.
  useEffect(() => {
    const nextCursor = feed?.nextCursor;
    if (!nextCursor || loading || loadingMore || loadMoreError) return;
    const pane = scrollRef.current;
    const computeLookaheadPx = () => {
      const paneHeight = pane?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0) || 800;
      return Math.max(480, Math.round(paneHeight * 0.9));
    };
    const triggerIfNearBottom = () => {
      const node = loadMoreSentinelRef.current;
      if (!node || !pane) return;
      const paneRect = pane.getBoundingClientRect();
      if (paneRect.height > 0 && node.getBoundingClientRect().top <= paneRect.bottom + computeLookaheadPx()) {
        handleLoadMore();
      }
    };

    let observer: IntersectionObserver | null = null;
    const sentinelNode = loadMoreSentinelRef.current;
    if (typeof IntersectionObserver !== 'undefined' && sentinelNode) {
      observer = new IntersectionObserver(
        entries => {
          if (!entries.some(entry => entry.isIntersecting)) return;
          observer?.disconnect();
          handleLoadMore();
        },
        { root: pane, rootMargin: `0px 0px ${computeLookaheadPx()}px 0px`, threshold: 0 },
      );
      observer.observe(sentinelNode);
    }

    pane?.addEventListener('scroll', triggerIfNearBottom, { passive: true });
    window.addEventListener('resize', triggerIfNearBottom, { passive: true });
    const frameId = typeof window !== 'undefined' ? window.requestAnimationFrame(triggerIfNearBottom) : 0;
    return () => {
      observer?.disconnect();
      pane?.removeEventListener('scroll', triggerIfNearBottom);
      window.removeEventListener('resize', triggerIfNearBottom);
      if (frameId && typeof window !== 'undefined') window.cancelAnimationFrame(frameId);
    };
  }, [feed?.nextCursor, handleLoadMore, items.length, loadMoreError, loading, loadingMore]);

  const toggleFollow = (target: FollowTarget) => write(async () => {
    if (!feed) return;
    const queue = followQueue.current;
    let confirmed = feed.viewer.follows;
    const { field, value } = target;
    const previous = queue.findLast(entry => entry.field === field && entry.value === value);
    const on = !(previous?.on ?? confirmed[field].some(entry => entry === value));
    const change = { ...target, on };
    queue.push(change);
    setFeed(prev => prev && withFollows(prev, applyFollow(prev.viewer.follows, change)));
    if (queue.length > 1) return;

    // Each response contains all follows. Replay later clicks over the last confirmed state.
    const seq = requestSeqRef.current;
    let refreshFeed = false;
    while (queue.length) {
      const next = queue[0]!;
      const patch = next.field === 'categories' ? { category: next.value }
        : next.field === 'topics' ? { topic: next.value } : { authorId: next.value };
      try {
        confirmed = (await htmlCommunityClient.updateFollows({ ...patch, on: next.on })).follows;
        if (next.field === 'categories' ? sort === 'for_you' || sort === 'following' : sort === 'following' && !items.length) {
          refreshFeed = true;
        }
      } catch (error) {
        if (error instanceof HtmlCommunityApiError && error.status === 401) {
          queue.length = 0;
          followVersion.current += 1;
          setFeed(prev => prev && withFollows(prev, confirmed));
          throw error;
        }
        // A lost response can follow a successful write. Keep the last confirmation if offline.
        const profile = await htmlCommunityClient.fetchProfile().catch(() => {
          console.warn('Could not refresh HTML follow preferences');
          return null;
        });
        if (profile) confirmed = profile.profile.follows;
        onNotify?.(t('Could not update follows'), 'error');
      }
      queue.shift();
      followVersion.current += 1;
      const visible = queue.reduce(applyFollow, confirmed);
      setFeed(prev => prev && withFollows(prev, visible));
    }
    if (refreshFeed && seq === requestSeqRef.current) void loadFeed(null, { silent: true });
  });

  const handleQuickLike = async (item: HtmlCommunityItem) => {
    const on = !(feed?.viewer.likedIds.includes(item.id) ?? false);
    if (on) trackHtmlExploreAction('like', { page: 'explore', area: 'explore_feed', item });
    const res = await write(() => htmlCommunityClient.interact(item.id, { action: 'like', on }));
    if (!res) return;
    setItems(prev => prev.map(entry => (entry.id === item.id ? mergeUpdatedItem(entry, res.item) : entry)));
    setFeed(prev => prev ? { ...prev, viewer: { ...prev.viewer, likedIds: res.viewer.likedIds } } : prev);
  };

  const handleQuickBookmark = async (item: HtmlCommunityItem) => {
    const on = !(feed?.viewer.bookmarkedIds.includes(item.id) ?? false);
    if (on) trackHtmlExploreAction('favorite', { page: 'explore', area: 'explore_feed', item });
    const res = await write(() => htmlCommunityClient.interact(item.id, { action: 'bookmark', on }));
    if (!res) return;
    setFeed(prev => prev ? { ...prev, viewer: { ...prev.viewer, bookmarkedIds: res.viewer.bookmarkedIds } } : prev);
  };

  const handleNotInterested = async (item: HtmlCommunityItem) => {
    if (!await write(() => htmlCommunityClient.interact(item.id, { action: 'not_interested' }))) return;
    setItems(prev => prev.filter(entry => entry.id !== item.id));
    onNotify?.(t('Got it — showing fewer items like this.'), 'info');
  };

  const copyItemLink = async (item: HtmlCommunityItem) => {
    const { shareUrl } = htmlItemForDisplay(item);
    if (!shareUrl) return;
    const isPublicSandboxShare =
      isVisibleInPublicHtmlCommunity(item)
      && isHtmlCommunitySandboxShareUrl(item, shareUrl);
    const full = isPublicSandboxShare
      ? `${window.location.origin}${toPublic(localizedHtmlCommunityPath(locale, item.slug || item.id))}`
      : (shareUrl.startsWith('/') ? `${window.location.origin}${toPublic(shareUrl)}` : shareUrl);
    trackHtmlExploreAction('copy_link', { page: 'explore', area: 'explore_feed', item });
    // fail-open: clipboard API may be restricted in non-HTTPS or unfocused frames
    await navigator.clipboard.writeText(full).catch(() => {});
    // fail-open: share metric increment is best-effort telemetry
    void htmlCommunityClient.interact(item.id, { action: 'share' }).catch(() => {});
    onNotify?.(t('Share link copied'), 'info');
  };

  const handleRemixCard = (item: HtmlCommunityItem) => {
    trackHtmlExploreAction('remix', { page: 'explore', area: 'explore_feed', item });
    // fail-open: remix counter telemetry must not block navigation into Super Agent
    void htmlCommunityClient.interact(item.id, { action: 'remix' }).catch(() => {});
    onRemixItem(item);
  };

  const openFreshUpload = () => {
    setUploadSourceTab('files');
    trackHtmlExploreAction('create', { page: 'explore', area: 'explore_tabs', target: 'html_upload' });
    setDroppedFiles(null);
    setPastedHtml(null);
    setUploadOpen(true);
  };
  const openPasteUpload = () => {
    trackHtmlExploreAction('create', { page: 'explore', area: 'explore_tabs', target: 'html_paste_upload' });
    setUploadSourceTab('paste');
    setDroppedFiles(null);
    setPastedHtml(null);
    setUploadOpen(true);
  };
  const openUploadWithFiles = useCallback((files: File[], source?: 'drop' | 'picker') => {
    if (files.length === 0) return;
    if (source) {
      trackHtmlExploreAction('create', {
        page: 'explore', area: 'explore_feed', target: source === 'drop' ? 'html_drop_upload' : 'html_upload',
      });
    }
    clearDragState();
    setUploadSourceTab('files');
    setPastedHtml(null);
    setDroppedFiles(files);
    setUploadOpen(true);
  }, [clearDragState]);
  const resetAllFilters = () => { setCategory('all'); setTopic(''); setQuery(''); setSort('for_you'); };

  const handleDropFiles = (dataTransfer: DataTransfer | null) => {
    clearDragState();
    void extractDroppedFiles(dataTransfer).then(files => openUploadWithFiles(files, 'drop'));
  };

  useEffect(() => {
    window.addEventListener('dragend', clearDragState);
    window.addEventListener('drop', clearDragState);
    return () => {
      window.removeEventListener('dragend', clearDragState);
      window.removeEventListener('drop', clearDragState);
    };
  }, [clearDragState]);

  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent) => {
      if (uploadOpen || detailId || mcpModalOpen) return;
      const target = e.target instanceof HTMLElement ? e.target : document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      const text = e.clipboardData?.getData('text/plain') || '';
      if (!looksLikePasteableHtml(text)) return;
      e.preventDefault();
      trackHtmlExploreAction('create', { page: 'explore', area: 'explore_feed', target: 'html_paste_upload' });
      setUploadSourceTab('paste');
      setDroppedFiles(null);
      setPastedHtml(text);
      setUploadOpen(true);
      onNotify?.(t('Detected HTML from clipboard — ready to publish'), 'info');
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [detailId, mcpModalOpen, onNotify, t, uploadOpen]);

  const showSpotlight = category === 'all' && !topic && !debouncedQuery && sort !== 'following' && items.length >= 6;
  const { spotlightItems, feedItems } = useMemo(
    () => partitionSpotlightItems(items, showSpotlight, HTML_FEED_PAGE_SIZE),
    [items, showSpotlight],
  );
  const pageAvatarMap = useMemo(
    () => assignUniquePixelAvatars([
      ...(feed?.suggestedAuthors ?? []).map(a => a.authorId),
      ...spotlightItems.map(i => i.authorId),
      ...feedItems.map(i => i.authorId),
    ]),
    [feed?.suggestedAuthors, feedItems, spotlightItems],
  );

  const followedCategories = new Set(feed?.viewer.follows.categories ?? []);
  const followedTopics = new Set(feed?.viewer.follows.topics ?? []);
  const followedAuthors = new Set(feed?.viewer.follows.authors ?? []);
  const likedIds = new Set(feed?.viewer.likedIds ?? []);
  const bookmarkedIds = new Set(feed?.viewer.bookmarkedIds ?? []);
  const hasModalOpen = uploadOpen || Boolean(detailId) || mcpModalOpen;
  const Card = workspaceRail ? HtmlWorkspaceCard : HtmlCommunityCard;
  const layout = workspaceRail ? 'workspace' : 'standalone';

  const renderCard = (item: HtmlCommunityItem, variant: 'spotlight' | 'feed') => (
    <Card
      key={item.id}
      item={item}
      variant={variant}
      liked={likedIds.has(item.id)}
      saved={bookmarkedIds.has(item.id)}
      followedAuthor={followedAuthors.has(item.authorId)}
      activeTopic={topic}
      sort={sort}
      avatarSpec={pageAvatarMap.get(item.authorId)}
      onOpenDetail={(id, comments) => {
        setCommentsRequested(Boolean(comments));
        setDetailId(id);
      }}
      onToggleTopic={tag => setTopic(prev => (prev === tag ? '' : tag))}
      onQuickLike={entry => void handleQuickLike(entry)}
      onQuickBookmark={entry => void handleQuickBookmark(entry)}
      onRemix={handleRemixCard}
      onCopyLink={entry => void copyItemLink(entry)}
      onToggleFollowAuthor={authorId => void toggleFollow({ field: 'authors', value: authorId })}
      onNotInterested={entry => void handleNotInterested(entry)}
    />
  );

  const backToTopVisible = showBackToTop && !hasModalOpen;
  const scrollToTop = () => {
    const el = scrollRef.current;
    if (!el) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  };

  const content = (
    <div
      ref={scrollRef}
      className="om-html-scroll"
      data-html-layout={layout}
      data-topnav-hidden={(workspaceRail && topnavHidden) || undefined}
      onDragEnter={e => {
        if (hasModalOpen || !hasDragFiles(e.dataTransfer)) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setPageDragging(true);
      }}
      onDragOver={e => {
        if (!hasModalOpen && hasDragFiles(e.dataTransfer)) e.preventDefault();
      }}
      onDragLeave={e => {
        if (hasModalOpen || !hasDragFiles(e.dataTransfer)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setPageDragging(false);
      }}
      onDrop={e => {
        if (hasModalOpen) return;
        if (!hasDragFiles(e.dataTransfer)) { clearDragState(); return; }
        e.preventDefault();
        handleDropFiles(e.dataTransfer);
      }}
    >
      {pageDragging && (!workspaceRail || !draggingHero) && (
        <div className="om-html-drop-curtain" aria-hidden="true">
          <div className="om-html-drop-curtain-card">
            <span className="om-html-drop-medallion"><RemixIcon name="upload-2-line" size={28} /></span>
            <strong className="text-base font-bold text-text-0">{t('Drop HTML, folder, or ZIP anywhere to publish')}</strong>
            <span className="text-xs text-text-muted">{t('Instant free cloud link — no setup required')}</span>
          </div>
        </div>
      )}

      <HtmlCommunityHero
        hasDetailOpen={Boolean(detailId)}
        dragging={draggingHero}
        mcpModalOpen={mcpModalOpen}
        onDragOver={() => setDraggingHero(true)}
        onDragLeave={() => setDraggingHero(false)}
        onDropFiles={handleDropFiles}
        onSelectFiles={openUploadWithFiles}
        onOpenUpload={openFreshUpload}
        onOpenProfile={onOpenProfile}
        onOpenPasteUpload={openPasteUpload}
        onOpenMcpModal={() => setMcpModalOpen(true)}
        onCloseMcpModal={() => setMcpModalOpen(false)}
        onOpenMcpSettings={onOpenMcp}
      />

      <div className="om-html-hub">
        {authorId && (
          <div className="om-html-section-head">
            <h1 className="om-html-section-title">{items[0]?.authorName}</h1>
            <a href={localizedHtmlCommunityPath(locale)}>{t('HTML Hub', undefined, 'home nav')}</a>
          </div>
        )}
        {!workspaceRail && (
          <HtmlCommunityDock
            scrollRef={scrollRef}
            category={category}
            onSelectCategory={setCategory}
            sort={sort}
            onSelectSort={setSort}
            query={query}
            onQueryChange={setQuery}
            onOpenUpload={openFreshUpload}
          />
        )}

        <div className="om-html-layout" data-workspace-rail={workspaceRail || undefined}>
          <div className="om-html-main">
            {workspaceRail && (
              <>
                <HtmlWorkspaceDock
                  category={category}
                  onSelectCategory={setCategory}
                  search={<HtmlCommunitySearchInput query={query} onQueryChange={setQuery} titles={searchTitles} />}
                />
                <div className="om-html-main-head">
                  <HtmlCommunitySortTabs sort={sort} onSelectSort={setSort} />
                </div>
                <HtmlCommunityTopicsBar
                  loadingInitial={loading && !feed}
                  hotTopics={feed?.hotTopics ?? []}
                  activeTopic={topic}
                  followedTopics={followedTopics}
                  onToggleTopic={tag => setTopic(prev => (prev === tag ? '' : tag))}
                />
              </>
            )}

            <HtmlActiveFilterBar
              category={category}
              onClearCategory={() => setCategory('all')}
              activeTopic={topic}
              onClearTopic={() => setTopic('')}
              query={query}
              onClearQuery={() => setQuery('')}
              followedCategories={followedCategories}
              onToggleFollowCategory={cat => void toggleFollow({ field: 'categories', value: cat })}
              followedTopics={followedTopics}
              onToggleFollowTopic={tag => void toggleFollow({ field: 'topics', value: tag })}
              totalCount={loading ? undefined : (feed?.total ?? items.length)}
              onResetAll={resetAllFilters}
            />
            {loading && (!workspaceRail || items.length === 0) ? (
              <HtmlFeedLoadingSkeleton
                showSpotlight={category === 'all' && !topic && !debouncedQuery && sort !== 'following'}
                hideSpotlightHeading={workspaceRail}
                gridCount={INITIAL_SKELETON_COUNT}
              />
            ) : loadError && items.length === 0 ? (
              <div className="om-html-feed-error" role="alert">
                <span>{t('Could not load the HTML feed.')}</span>
                <Button type="button" variant="primary" onClick={() => void loadFeed(null)}>{t('Retry')}</Button>
              </div>
            ) : items.length === 0 ? (
              <div className="grid place-items-center gap-3 rounded-xl bg-surface p-8 text-center">
                <RemixIcon name="code-s-slash-line" size={28} />
                <div className="grid gap-1">
                  <strong className="text-sm text-text-0">{t('No matching HTML creations')}</strong>
                  <span className="text-xs text-text-muted">
                    {sort === 'following'
                      ? t('Follow categories, topics, or creators to build your Following stream.')
                      : t('Try clearing filters or upload your own HTML creation.')}
                  </span>
                </div>
                <Button type="button" variant="primary" onClick={resetAllFilters}>{t('Reset filters')}</Button>
              </div>
            ) : (
              <div
                key={workspaceRail ? undefined : `${category}:${sort}:${topic}:${debouncedQuery}`}
                className="om-html-feed-stage"
                data-refreshing={loading || undefined}
                aria-busy={loading || undefined}
              >
                {spotlightItems.length > 0 && (
                  <section className="om-html-spotlight" aria-label={t('Community Spotlight')}>
                    {!workspaceRail && (
                      <div className="om-html-section-head">
                        <h2 className="om-html-section-title">
                          <RemixIcon name="sparkling-line" size={16} />
                          <span>{t('Community Spotlight')}</span>
                        </h2>
                      </div>
                    )}
                    <div className="om-html-spotlight-grid">
                      {spotlightItems.map(item => renderCard(item, 'spotlight'))}
                    </div>
                  </section>
                )}

                <div className="om-html-grid" aria-busy={loadingMore || undefined}>
                  {feedItems.map(item => renderCard(item, 'feed'))}
                  {loadingMore && Array.from({ length: APPEND_SKELETON_COUNT }, (_, idx) => <HtmlCardSkeleton key={`sk-more-${idx}`} />)}
                </div>

                {loadMoreError ? (
                  <div className="om-html-feed-error" role="alert">
                    <span>{t('Could not load more creations.')}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="plain"
                      className="om-html-tonal-btn"
                      onClick={() => { setLoadMoreError(false); if (feed?.nextCursor) void loadFeed(feed.nextCursor); }}
                    >
                      {t('Retry')}
                    </Button>
                  </div>
                ) : loadingMore ? (
                  <div className="om-html-feed-status" role="status" aria-live="polite">{t('Loading more creations…')}</div>
                ) : feed?.nextCursor ? (
                  typeof IntersectionObserver === 'undefined' ? (
                    <div className="flex justify-center pt-2">
                      <Button type="button" size="lg" variant="plain" className="om-html-tonal-btn" onClick={handleLoadMore}>{t('Load more')}</Button>
                    </div>
                  ) : (
                    <div ref={loadMoreSentinelRef} className="om-html-feed-sentinel" aria-hidden="true" />
                  )
                ) : (
                  <div className="om-html-feed-status">{t("You've reached the end · {count} creations", { count: items.length })}</div>
                )}
              </div>
            )}
          </div>

          <HtmlCommunitySidebar
            loadingInitial={loading && !feed}
            hotItems7d={feed?.hotItems7d ?? []}
            hotItems30d={feed?.hotItems30d ?? []}
            hotTopics={feed?.hotTopics ?? []}
            activeTopic={topic}
            followedTopics={followedTopics}
            onToggleTopic={tag => setTopic(prev => (prev === tag ? '' : tag))}
            suggestedAuthors={feed?.suggestedAuthors ?? []}
            followedAuthors={followedAuthors}
            avatarMap={pageAvatarMap}
            onSelectItem={setDetailId}
            onToggleFollowAuthor={authorId => void toggleFollow({ field: 'authors', value: authorId })}
          />
        </div>

        {!workspaceRail && (
          <section className="om-html-seo-guide" aria-label={t('Free HTML Hosting & Review Guide')}>
            <div className="om-html-seo-guide-grid">
              {SEO_GUIDE_CARDS.map(card => (
                <article key={card.title} className="om-html-seo-guide-card">
                  <h2>{t(card.title)}</h2>
                  <p>{t(card.body)}</p>
                </article>
              ))}
            </div>
          </section>
        )}

        <HtmlCommunityUploadDialog
          open={uploadOpen}
          initialFiles={droppedFiles}
          initialHtml={pastedHtml}
          initialSourceTab={uploadSourceTab}
          onClose={() => { setUploadOpen(false); setUploadSourceTab('files'); setDroppedFiles(null); setPastedHtml(null); }}
          onUploaded={() => { void loadFeed(null, { silent: true }); }}
          onOpenProfile={onOpenProfile}
          onNotify={onNotify}
        />

        <HtmlCommunityDetailModal
          guest={guest}
          openComments={commentsRequested}
          itemId={detailId}
          poolItems={items}
          onSelectItem={setDetailId}
          onLoadMore={feed?.nextCursor ? handleLoadMore : undefined}
          onClose={() => { setCommentsRequested(false); setDetailId(null); }}
          onRemix={onRemixItem}
          onItemUpdated={updated => {
            setItems(prev => prev.map(entry => (entry.id === updated.id ? mergeUpdatedItem(entry, updated) : entry)));
          }}
          onSelectTopic={setTopic}
          onNotify={onNotify}
        />
      </div>
    </div>
  );

  return (
    <HtmlCommunityLayout.Provider value={layout}>
      {content}
      {workspaceRail && (
        <div
          data-html-layout={layout}
          className="om-html-dock-quick-shell"
          data-visible={backToTopVisible || undefined}
          aria-hidden={!backToTopVisible || undefined}
        >
          <div className="om-html-dock-quick">
            <IconButton
              type="button"
              variant="plain"
              className="om-html-dock-top-btn"
              tabIndex={backToTopVisible ? 0 : -1}
              aria-label={t('Back to top')}
              onClick={scrollToTop}
              icon={<RemixIcon name="arrow-up-line" size={15} />}
            />
          </div>
        </div>
      )}
    </HtmlCommunityLayout.Provider>
  );
}
