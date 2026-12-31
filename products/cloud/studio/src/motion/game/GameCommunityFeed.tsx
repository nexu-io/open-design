import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PlatformIcon } from '../../../../packages/design-system/react/PlatformIcon';
import type { GameCard } from '../../../../shared/game-contract';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useV2RouteContext } from '../../router/V2RouteContext';
import {
  COMMUNITY_ENTRY_EVENT,
  COMMUNITY_FEED_TYPES,
  clearCommunityEntryTarget,
  consumeCommunityEntryTarget,
  communityFeed,
  communityFeedFacet,
  communityFeedTypeCounts,
  communityGamePlatformLabels,
  communityHeat,
  communityHotPosts,
  communityHotTopics,
  communityDemoLikesEnabled,
  communityLikeBase,
  communityList,
  communityRegionLabels,
  communitySourceIcon,
  communityTopics,
  formatCommunityCount,
  formatCommunityDate,
  newCommunityItemIds,
  readCommunitySeenIds,
  readLikedCommunityItems,
  readFollowedCommunities,
  readFollowedTopics,
  writeFollowedCommunities,
  writeFollowedTopics,
  writeCommunitySeenIds,
  writeLikedCommunityItems,
  type CommunityFeedGamePlatform,
  type CommunityFeedItem,
  type CommunityFeedType,
} from './gameCommunityFeedData';
import {
  reportCommunityCreateClick,
  reportCommunityFilter,
  reportCommunityFollow,
  reportCommunityLike,
  reportCommunityPostOpen,
  reportCommunityShowMore,
  reportCommunityShown,
  reportCommunitySourceClick,
  reportCommunityTopicClick,
  type CommunityV2RouteContext,
} from './gameTracking';
import { GameCommunityDetail } from './GameCommunityDetail';
import { GameCommunityReactions } from './GameCommunityReactions';
import { canChangeCommunityMarks, saveFollow, communityServerLikes, loadCommunityServer, reloadCommunityForAccountChange, saveLike, useCommunityServer } from './gameCommunityServer';
import { useCommunityPages } from './useCommunityPages';
import { pagedCommunity } from './gameCommunitySource';
import { useCommunityText } from './gameCommunityText';
import './gameCommunityFeed.css';
import { ChipRail } from './ChipRail';
import { RiArrowLeftLine, RiChat1Line, RiCloseLine, RiExternalLinkLine, RiEyeLine, RiFireLine, RiImageLine, RiSparklingLine, RiThumbUpFill, RiThumbUpLine } from 'open-design-ui/icons';
import { UserAvatar } from '../../components/UserAvatar';

const typeCopy: Record<CommunityFeedType, { label: string; icon: string }> = {
  earnings: { label: 'Who earned what', icon: 'money-cny-circle-line' },
  platform: { label: 'Platform programs', icon: 'gamepad-line' },
  howto: { label: 'Publishing how-tos', icon: 'book-open-line' },
  trend: { label: 'Trending now', icon: 'fire-line' },
};
const sourceTypeLabels: Record<CommunityFeedItem['sourceType'], string> = {
  primary: 'First-hand post',
  official: 'Official source',
  reported: 'Media report',
};
// Platform artwork the design system ships; other platforms use a local glyph.
const platformArtwork: Partial<Record<CommunityFeedGamePlatform, 'wechat-minigame' | 'douyin' | 'telegram'>> = {
  wechat: 'wechat-minigame',
  douyin: 'douyin',
  telegram: 'telegram',
};

const platformGlyphs: Record<CommunityFeedGamePlatform, string> = {
  wechat: 'gamepad-line', douyin: 'gamepad-line', taptap: 'gamepad-line', telegram: 'gamepad-line', itch: 'gamepad-line', steam: 'gamepad-line',
  web: 'global-line', roblox: 'gamepad-line', poki: 'gamepad-line', crazygames: 'gamepad-line', youtube: 'gamepad-line', discord: 'gamepad-line',
  mobile: 'smartphone-line', multi: 'gamepad-line',
};

const PAGE_SIZE = 10;

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** What the composer is seeded with when a reader wants to make a game from an item. */
export type CommunityCreateRequest = { item: CommunityFeedItem; prompt: string };

/**
 * The Community tab of Discover templates. A strip of communities (the game platforms posts are about) sits above
 * a single-column feed of sourced posts with their pictures; beside the feed are the hot topics and the communities
 * a reader can follow. Each post is our own short summary linking to the original, with one action that starts a
 * new game from it.
 */
export function GameCommunityFeed({ onCreate, items: itemsProp, games, getGameTitle, onPlayGame, signedIn, onRequireSignIn, suppressed = false, footer }: {
  /** Whether the reader is signed in; `false` sends a like or reaction to sign-in first. Unknown is treated as signed in. */
  signedIn?: boolean;
  onRequireSignIn?: () => void;
  onCreate?: (request: CommunityCreateRequest) => void;
  /** Playable games offered beside an opened post, with how to title and open them. */
  games?: GameCard[];
  getGameTitle?: (game: GameCard) => string;
  onPlayGame?: (game: GameCard) => void;
  /** Items to show instead of the server's or the bundled list (tests). */
  items?: CommunityFeedItem[];
  /** Suppresses view/load-more tracking while the enclosing surface or KeepAlive slot is inactive. */
  suppressed?: boolean;
  /** Optional footer rendered at the end of the scrollable feed column. */
  footer?: ReactNode;
}) {
  const routeCtx = useV2RouteContext({ page: 'explore', scene: 'community', studio: 'none', workType: 'none' });
  const effectiveSuppressed = suppressed || routeCtx.suppressed;
  const trackingRouteContext = useMemo<CommunityV2RouteContext>(
    () => ({
      page: routeCtx.page,
      studio: routeCtx.studio,
      workType: routeCtx.workType,
      suppressed: effectiveSuppressed,
    }),
    [routeCtx.page, routeCtx.studio, routeCtx.workType, effectiveSuppressed],
  );
  // The server's list and every reader's totals; until they arrive the bundled list and this browser's marks show.
  const server = useCommunityServer();
  const { t: translate, locale } = useI18n();
  useEffect(() => {
    if (!itemsProp && (!pagedCommunity || !effectiveSuppressed)) void loadCommunityServer({ locale });
  }, [itemsProp, locale, effectiveSuppressed]);
  // Signing in or out changes whose marks the server returns, so load them again.
  const lastSignedIn = useRef(signedIn);
  useEffect(() => {
    if (lastSignedIn.current === signedIn) return;
    lastSignedIn.current = signedIn;
    if (!itemsProp) void reloadCommunityForAccountChange();
  }, [signedIn, itemsProp]);

  // Labels shared with other screens (Community, Region, Global, China) read differently here, so every string
  // asks for this placement first and falls back to the shared entry.
  const t = useMemo<Translate>(() => (key, vars) => translate(key, vars, 'game community'), [translate]);

  const [type, setType] = useState<CommunityFeedType | 'all'>('all');
  const [community, setCommunity] = useState('all');
  const [region, setRegion] = useState('all');
  // An entry elsewhere (the Explore section) may ask to open on one post or one topic.
  const [entryTarget] = useState(() => consumeCommunityEntryTarget());
  const [topicId, setTopicId] = useState(() => (entryTarget && 'topicId' in entryTarget ? entryTarget.topicId : 'all'));
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [liked, setLiked] = useState(() => readLikedCommunityItems());
  const moreRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const missingBackRef = useRef<HTMLButtonElement>(null);
  const restoreFocusIdRef = useRef<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(() => (entryTarget && 'postId' in entryTarget ? entryTarget.postId : null));
  // A feed kept mounted while the reader is elsewhere follows each new entry: a post, a topic, or the plain list.
  useEffect(() => {
    const follow = () => {
      const target = consumeCommunityEntryTarget();
      setOpenId(target && 'postId' in target ? target.postId : null);
      setTopicId(target && 'topicId' in target ? target.topicId : 'all');
      setVisibleCount(PAGE_SIZE);
    };
    window.addEventListener(COMMUNITY_ENTRY_EVENT, follow);
    return () => window.removeEventListener(COMMUNITY_ENTRY_EVENT, follow);
  }, []);
  const [board, setBoard] = useState<'posts' | 'topics'>('posts');
  const [boardDays, setBoardDays] = useState<7 | 30>(30);

  const page = itemsProp ? undefined : server.page;
  const pages = useCommunityPages(page, locale, { type, gamePlatform: community, region, topicId }, visibleCount, openId, effectiveSuppressed);
  const text = useCommunityText(locale, pages?.translations);
  const source = pages?.source ?? itemsProp;
  const items = useMemo(
    () => pages?.shown ?? communityFeed({ type, gamePlatform: community, region, topicId, following: null }, source),
    [type, community, region, topicId, source, server.version, pages],
  );
  const typeCounts = useMemo(() => pages?.counts ?? communityFeedTypeCounts(source), [source, server.version, pages]);
  const communities = useMemo(() => pages?.communities ?? communityList(source), [source, server.version, pages]);
  const boardData = page?.overview?.boards[boardDays];
  const hotTopics = useMemo(() => boardData?.topics ?? communityHotTopics(source, undefined, boardDays), [source, boardDays, server.version, boardData]);
  const hotPosts = useMemo(() => boardData?.posts ?? communityHotPosts(source, undefined, boardDays), [source, boardDays, server.version, boardData]);
  const shown = items.slice(0, visibleCount);
  const total = pages?.count ?? items.length;
  const unavailable = pagedCommunity && !itemsProp && server.status === 'unavailable';

  // What was new is fixed when the tab opens, so the marks stay put while the reader scrolls and filters.
  const [seenIds] = useState(() => readCommunitySeenIds());
  const newIds = useMemo(() => pages && seenIds ? new Set(pages.ids.filter(id => !seenIds.has(id)))
    : newCommunityItemIds(seenIds, source), [seenIds, source, server.version, pages]);

  const seenIndex = pages?.ids;
  useEffect(() => {
    if (effectiveSuppressed) return;
    reportCommunityShown(typeCounts.all, newIds.size, trackingRouteContext);
    if (!pagedCommunity || itemsProp || seenIndex) writeCommunitySeenIds(itemsProp, seenIndex);
  }, [effectiveSuppressed, trackingRouteContext, typeCounts.all, newIds.size, itemsProp, seenIndex, server.version]);

  // Likes brought back from the server (or rolled back after a 4xx rejection) replace this browser's copy.
  useEffect(() => {
    const stored = readLikedCommunityItems();
    setLiked(current => (current.size === stored.size && [...current].every(id => stored.has(id)) ? current : stored));
  }, [server.version]);

  const regionOptions = useMemo<SelectOption[]>(() => [
    { value: 'all', label: t('All regions') },
    ...(pages?.regions ?? communityFeedFacet('region', source)).map(value => ({ value, label: regionLabel(value, t, locale) })),
  ], [t, source, locale, server.version, pages?.regions]);

  const resetPage = () => setVisibleCount(PAGE_SIZE);
  const pickCommunity = (id: string) => { setCommunity(id); resetPage(); reportCommunityFilter('platform', id, trackingRouteContext); };
  const pickType = (next: CommunityFeedType | 'all') => { setType(next); resetPage(); reportCommunityFilter('type', next, trackingRouteContext); };
  const pickTopic = (id: string, position: number) => {
    setTopicId(current => (current === id ? 'all' : id));
    resetPage();
    reportCommunityTopicClick(id, position, trackingRouteContext);
  };
  const clearFilters = () => {
    setType('all'); setCommunity('all'); setRegion('all'); setTopicId('all'); resetPage();
    reportCommunityFilter('type', 'reset', trackingRouteContext);
  };
  const mainRef = useRef<HTMLDivElement>(null);
  const openPost = (item: CommunityFeedItem, position: number) => {
    reportCommunityPostOpen(item, position, trackingRouteContext);
    setOpenId(item.id);
    if (mainRef.current) mainRef.current.scrollTop = 0;
    rootRef.current?.scrollIntoView?.({ block: 'start' });
  };
  const openItem = useMemo(() => (openId ? communityFeed(undefined, source).find(item => item.id === openId) ?? null : null), [openId, source, server.version]);
  const returnToFeed = () => {
    restoreFocusIdRef.current = openId;
    clearCommunityEntryTarget();
    setOpenId(null);
  };
  useEffect(() => {
    if (openId && !openItem) {
      missingBackRef.current?.focus();
      return;
    }
    if (!openId && restoreFocusIdRef.current) {
      const targetId = restoreFocusIdRef.current;
      restoreFocusIdRef.current = null;
      const root = rootRef.current;
      const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(targetId) : targetId.replace(/["\\]/g, '\\$&');
      const cardLink = root?.querySelector<HTMLElement>(`[data-community-item="${escaped}"] a.om-game-community-open`);
      (cardLink ?? root?.querySelector<HTMLElement>('.om-game-community-chip'))?.focus();
    }
  }, [openId, openItem]);

  const followList = topicId !== 'all' ? 'topics' : 'communities';
  const followId = topicId !== 'all' ? topicId : community;
  const follows = followList === 'topics' ? readFollowedTopics() : readFollowedCommunities();
  const toggleFollow = () => {
    if (signedIn === false || !canChangeCommunityMarks()) { onRequireSignIn?.(); return; }
    const on = !follows.has(followId);
    if (on) follows.add(followId); else follows.delete(followId);
    if (followList === 'topics') writeFollowedTopics(follows); else writeFollowedCommunities(follows);
    void saveFollow(followList, followId, on);
    reportCommunityFollow(followId, on, trackingRouteContext);
  };
  const toggleLike = (item: CommunityFeedItem, position: number) => {
    // Liking is an account action: a signed-out reader is taken to sign-in and the like is not recorded.
    if (signedIn === false || !canChangeCommunityMarks()) { onRequireSignIn?.(); return; }
    const next = readLikedCommunityItems();
    const like = !liked.has(item.id);
    if (like) next.add(item.id); else next.delete(item.id);
    setLiked(next);
    writeLikedCommunityItems(next);
    void saveLike(item.id, like);
    reportCommunityLike(item, position, like, trackingRouteContext);
  };

  // The next page loads by itself a little before the reader reaches the end of the list.
  const hasMore = total > visibleCount && !pages?.pending && !pages?.failed;
  useEffect(() => {
    const node = moreRef.current;
    if (!node || !hasMore || effectiveSuppressed || typeof IntersectionObserver === 'undefined') return;
    const main = mainRef.current;
    const resolveRoot = (): HTMLElement | null => {
      if (!main || typeof getComputedStyle !== 'function') return null;
      const overflowY = getComputedStyle(main).overflowY;
      return overflowY === 'auto' || overflowY === 'scroll' ? main : null;
    };
    let currentRoot: HTMLElement | null | undefined;
    let observer: IntersectionObserver | null = null;
    const bind = () => {
      const nextRoot = resolveRoot();
      if (observer && nextRoot === currentRoot) return;
      observer?.disconnect();
      currentRoot = nextRoot;
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisibleCount(count => count + PAGE_SIZE);
          reportCommunityShowMore(trackingRouteContext);
        }
      }, { root: nextRoot, rootMargin: '600px 0px' });
      observer.observe(node);
    };
    bind();
    const resizeObserver = main && typeof ResizeObserver === 'function' ? new ResizeObserver(bind) : null;
    if (main) resizeObserver?.observe(main);
    return () => {
      resizeObserver?.disconnect();
      observer?.disconnect();
    };
  // The list unmounts while a post is open, so the observer is rebound to the new sentinel when it returns.
  }, [hasMore, visibleCount, openId, effectiveSuppressed, trackingRouteContext]);

  const create = (item: CommunityFeedItem, position: number) => {
    reportCommunityCreateClick(item, position, trackingRouteContext);
    const title = text.title(item);
    const platform = platformName(item.gamePlatform, t);
    const prompt = item.type === 'platform' || item.type === 'howto'
      ? t('Make an original mini game that is ready to publish on {platform}. Context I just read: {title}', { platform, title })
      : t('Make an original mini game inspired by this: {title}. Use your own art, names and levels.', { title });
    onCreate?.({ item, prompt: `${prompt}\n${t('Original post: {url}', { url: item.sourceUrl })}` });
  };


  return (
    <section ref={rootRef} className="om-game-community" aria-label={t('Community')} data-game-community>
      {(unavailable || pages?.failed) && (
        <Button variant="plain" type="button" className="om-game-community-action" onClick={() => {
          pages?.retry();
          void loadCommunityServer({ force: true, locale });
        }}>{t('Retry')}</Button>
      )}
      {openItem ? (
        <GameCommunityDetail
          key={openItem.id}
          active={!effectiveSuppressed}
          item={openItem}
          items={source}
          translations={pages?.translations}
          games={games}
          getGameTitle={getGameTitle}
          liked={liked.has(openItem.id)}
          onBack={returnToFeed}
          onOpenPost={post => openPost(post, 1)}
          onToggleLike={() => toggleLike(openItem, 1)}
          onCreate={onCreate ? () => create(openItem, 1) : undefined}
          onPlayGame={onPlayGame}
          signedIn={signedIn}
          onRequireSignIn={onRequireSignIn}
          footer={footer}
        />
      ) : openId ? (
        <div className="om-game-community-empty" data-community-missing={openId} role="status">
          <p>{t(pages?.pending || server.status === 'loading' ? 'Loading…' : 'This post is no longer in the feed.')}</p>
          <Button ref={missingBackRef} variant="plain" type="button" className="om-game-community-action" onClick={returnToFeed}>
            <RiArrowLeftLine size={14} />
            <span>{t('Back to the feed')}</span>
          </Button>
        </div>
      ) : (
      <div className="om-game-community-layout">
        <div ref={mainRef} className="om-game-community-main">
          <div className="om-game-community-toolbar">
            <ChipRail className="om-game-community-chips" role="group" aria-label={t('Content type')}>
              <Button variant="plain" type="button" className="om-game-community-chip" aria-pressed={type === 'all'}
                onClick={() => { if (type !== 'all') pickType('all'); }}>
                <span>{t('For you')}</span>
              </Button>
              {COMMUNITY_FEED_TYPES.filter(entry => typeCounts[entry] > 0).map(entry => (
                <Button key={entry} variant="plain" type="button" className="om-game-community-chip" aria-pressed={type === entry} onClick={() => pickType(type === entry ? 'all' : entry)}>
                  <RemixIcon name={typeCopy[entry].icon} size={14} />
                  <span>{t(typeCopy[entry].label)}</span>
                </Button>
              ))}
            </ChipRail>
            <Select
              label={t('Region')}
              value={region}
              options={regionOptions}
              className="om-game-community-select"
              onCommit={next => { setRegion(next); resetPage(); reportCommunityFilter('region', next, trackingRouteContext); }}
            />
          </div>

          {(topicId !== 'all' || community !== 'all') && (
            <p className="om-game-community-fresh">
              {topicId !== 'all' && communityTopics[topicId] && (
                <Button variant="plain" type="button" className="om-game-community-topic-chip" onClick={() => { clearCommunityEntryTarget(); setTopicId('all'); resetPage(); reportCommunityFilter('topic', 'all', trackingRouteContext); }}>
                  <span># {text.topic(topicId)}</span>
                  <RiCloseLine size={12} />
                </Button>
              )}
              {community !== 'all' && (
                <Button variant="plain" type="button" className="om-game-community-topic-chip" data-community-chip onClick={() => pickCommunity('all')}>
                  <span>{platformName(community as CommunityFeedGamePlatform, t)}</span>
                  <RiCloseLine size={12} />
                </Button>
              )}
              <Button variant="plain" type="button" className="om-game-community-action" aria-pressed={follows.has(followId)}
                onClick={toggleFollow}>{t(follows.has(followId) ? 'Unfollow' : 'Follow')}</Button>
            </p>
          )}

          {items.length === 0 ? (
            <div className="om-game-community-empty">
              <p>{t(pages?.pending ? 'Loading…' : 'Nothing matches these filters yet.')}</p>
              <Button variant="plain" type="button" className="om-game-community-action" onClick={clearFilters}>
                {t('Clear filters')}
              </Button>
            </div>
          ) : (
            <ol className="om-game-community-list">
              {shown.map((item, index) => (
                <li key={item.id} className="om-game-community-card" data-community-item={item.id} data-type={item.type}>
                  <div className="om-game-community-byline">
                    <SourceAvatar item={item} sourceName={text.sourceName(item)} />
                    <span className="om-game-community-author">{text.sourceName(item)}</span>
                    <time className="om-game-community-date" dateTime={item.publishedAt}>{formatCommunityDate(item.publishedAt, locale)}</time>
                  </div>
                  <div className="om-game-community-body" data-has-picture={item.images?.length ? true : undefined}>
                    <div className="om-game-community-text">
                      <h3 className="om-game-community-title">
                        {/* The title link stretches over the whole card, so a click anywhere on it opens the post. */}
                        <a
                          className="om-game-community-open"
                          href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={event => {
                            // A plain click opens the post here; a modified click keeps the browser's own behaviour.
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                            event.preventDefault();
                            openPost(item, index + 1);
                          }}
                        >
                          {text.title(item)}
                        </a>
                      </h3>
                      <p className="om-game-community-summary">{text.summary(item)}</p>
                      {item.topicId && communityTopics[item.topicId] && (
                        <Button variant="plain" type="button" className="om-game-community-hashtag" data-hashtag={item.topicId}
                          onClick={() => { setTopicId(item.topicId!); resetPage(); reportCommunityTopicClick(item.topicId!, index + 1, trackingRouteContext); }}>
                          #{text.topic(item.topicId)}
                        </Button>
                      )}
                    </div>
                    {item.images && item.images.length > 0 && (
                      <a
                        className="om-game-community-thumb"
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t('Open the post')}
                        onClick={event => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                          event.preventDefault();
                          openPost(item, index + 1);
                        }}
                      >
                        <CardCover item={item} />
                      </a>
                    )}
                  </div>
                  <div className="om-game-community-foot">
                    <span className="om-game-community-tag" data-tone="type">
                      <RemixIcon name={typeCopy[item.type].icon} size={12} />
                      {t(typeCopy[item.type].label)}
                    </span>
                    <span className="om-game-community-tag">{platformName(item.gamePlatform, t)}</span>
                    <span className="om-game-community-tag">{regionLabel(item.region, t, locale)}</span>
                    {item.selfReported && <span className="om-game-community-tag">{t('Self-reported')}</span>}
                    <span className="om-game-community-counts" title={item.engagement ? t('Read on the original on {date}', { date: item.engagement.readAt }) : undefined}>
                      {item.engagement && (item.engagement.views || item.engagement.comments || item.engagement.likes) ? <span>{t('On the original')}</span> : null}
                      {typeof item.engagement?.views === 'number' && item.engagement.views > 0 && (
                        <span><RiEyeLine size={13} />{formatCommunityCount(item.engagement.views, locale)}</span>
                      )}
                      {typeof item.engagement?.comments === 'number' && item.engagement.comments > 0 && (
                        <span><RiChat1Line size={13} />{formatCommunityCount(item.engagement.comments, locale)}</span>
                      )}
                      {typeof item.engagement?.likes === 'number' && item.engagement.likes > 0 && (
                        <span><RiThumbUpLine size={13} />{formatCommunityCount(item.engagement.likes, locale)}</span>
                      )}
                    </span>
                  </div>
                  <div className="om-game-community-actions">
                    <a
                      className="om-game-community-source"
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => reportCommunitySourceClick(item, index + 1, trackingRouteContext)}
                    >
                      <RiExternalLinkLine size={12} />
                      <span>{t('{kind} · {name}', { kind: t(sourceTypeLabels[item.sourceType]), name: text.sourceName(item) })}</span>
                    </a>
                    <span className="om-game-community-card-reacts">
                      <GameCommunityReactions item={item} t={t} locale={locale} signedIn={signedIn} onRequireSignIn={onRequireSignIn} compact />
                      <CommunityLikeButton item={item} liked={liked.has(item.id)} locale={locale} t={t} onToggle={() => toggleLike(item, index + 1)} />
                    </span>
                    {onCreate && (
                      <Button variant="plain" type="button" className="om-game-community-action" data-tone="accent" onClick={() => create(item, index + 1)}>
                        <RiSparklingLine size={13} />
                        <span>{t('Make one like this')}</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {hasMore && (
            <div ref={moreRef} className="om-game-community-more" data-community-more>
              {typeof IntersectionObserver === 'undefined' && (
                <Button variant="plain" type="button" className="om-game-community-action" onClick={() => { setVisibleCount(count => count + PAGE_SIZE); reportCommunityShowMore(trackingRouteContext); }}>
                  {t('Show more ({count})', { count: total - shown.length })}
                </Button>
              )}
            </div>
          )}
          {footer}
        </div>

        <aside className="om-game-community-rail">
          <section className="om-game-community-panel" aria-label={t('Leaderboards')}>
            <header className="om-game-community-board-head">
              <Tabs
                variant="text"
                size="mini"
                value={board}
                onValueChange={next => {
                  const nextBoard = next as 'posts' | 'topics';
                  setBoard(nextBoard);
                  reportCommunityFilter('board', nextBoard, trackingRouteContext);
                }}
                className="contents"
              >
                <TabsList className="om-game-community-board-tabs" aria-label={t('Leaderboards')} activateOnFocus>
                  {(['posts', 'topics'] as const).map(id => (
                    <TabsTrigger key={id} value={id} className="om-game-community-board-tab">
                      {t(id === 'posts' ? 'Hot posts' : 'Hot topics')}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <div className="om-game-community-board-ranges" role="group" aria-label={t('Time range')}>
                {([7, 30] as const).map(days => (
                  <Button key={days} variant="plain" type="button" className="om-game-community-board-range" aria-pressed={boardDays === days}
                    onClick={() => { setBoardDays(days); reportCommunityFilter('range', String(days), trackingRouteContext); }}>
                    {t(days === 7 ? 'Last 7 days' : 'Last 30 days')}
                  </Button>
                ))}
              </div>
            </header>
            {board === 'posts' ? (
              hotPosts.length === 0 ? <p className="om-game-community-board-empty">{t('Nothing on this board yet.')}</p> : (
                <ol className="om-game-community-topics">
                  {hotPosts.map((item, index) => (
                    <li key={item.id}>
                      <a
                        className="om-game-community-topic"
                        data-top={index < 3 || undefined}
                        data-board-post={item.id}
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={event => {
                          // The same post as in the feed: a plain click opens its detail here.
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                          event.preventDefault();
                          openPost(item, index + 1);
                        }}
                      >
                        <span className="om-game-community-topic-rank">{index + 1}</span>
                        <span className="om-game-community-topic-body">
                          <strong>{text.title(item)}</strong>
                          <span className="om-game-community-topic-meta">
                            {text.sourceName(item)} · {formatCommunityDate(item.publishedAt, locale)}
                          </span>
                        </span>
                        <span className="om-game-community-topic-heat"><RiFireLine size={12} />{formatCommunityCount(communityHeat(item), locale)}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              )
            ) : hotTopics.length === 0 ? <p className="om-game-community-board-empty">{t('Nothing on this board yet.')}</p> : (
              <ol className="om-game-community-topics">
                {hotTopics.map((topic, index) => (
                  <li key={topic.id}>
                    <Button
                      variant="plain"
                      type="button"
                      className="om-game-community-topic"
                      data-top={index < 3 || undefined}
                      aria-pressed={topicId === topic.id}
                      onClick={() => pickTopic(topic.id, index + 1)}
                    >
                      <span className="om-game-community-topic-rank">{index + 1}</span>
                      <span className="om-game-community-topic-body">
                        <strong># {text.topic(topic.id)}</strong>
                        <span className="om-game-community-topic-lead">{text.title(topic.lead)}</span>
                        <span className="om-game-community-topic-meta">
                          {t('{count} posts', { count: topic.count })} · {platformName(topic.lead.gamePlatform, t)}
                        </span>
                      </span>
                      <TopicThumbnail key={topic.image} image={topic.image} />
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            <p className="om-game-community-board-note">{t('Ranked by engagement on the original posts.')}</p>
          </section>

          <section className="om-game-community-panel" aria-label={t('Communities')}>
            <header className="om-game-community-panel-head">
              <h3>{t('Communities')}</h3>
              <span>{t('Posts grouped by game platform.')}</span>
            </header>
            <ul className="om-game-community-follow-list">
              {communities.map(entry => (
                  <li key={entry.id} className="om-game-community-follow-row">
                    <Button variant="plain" type="button" className="om-game-community-follow-main" aria-pressed={community === entry.id}
                      onClick={() => pickCommunity(community === entry.id ? 'all' : entry.id)}>
                      <CommunityAvatar platform={entry.id} />
                      <span className="om-game-community-follow-name">
                        <strong>{platformName(entry.id, t)}</strong>
                        <span>{t('{count} posts', { count: entry.count })}</span>
                      </span>
                    </Button>
                  </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
      )}
    </section>
  );
}

/** Small or square pictures are usually a site logo or a placeholder, not the post's own picture. */
export function looksLikeLogo(image: { naturalWidth: number; naturalHeight: number }): boolean {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return true;
  if (width < 320 || height < 160) return true;
  const ratio = width / height;
  return ratio > 0.85 && ratio < 1.18 && width < 720;
}

/** The picture on a card: the first picture of the original post, with a count of the rest. Hidden if it fails or looks like a logo. */
function CardCover({ item }: { item: CommunityFeedItem }) {
  const [broken, setBroken] = useState(false);
  const first = item.images?.[0];
  if (!first) return null;
  return (
    <span className="om-game-community-cover" data-broken={broken || undefined}>
      <img
        src={first}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        onLoad={event => { if (looksLikeLogo(event.currentTarget)) setBroken(true); }}
      />
      {item.images!.length > 1 && <span className="om-game-community-shot-more">+{item.images!.length - 1}</span>}
    </span>
  );
}

/** Keep the topic recognizable while a remote picture is loading or unavailable. */
function TopicThumbnail({ image }: { image: string | null }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  return (
    <span className="om-game-community-topic-thumb" aria-hidden="true">
      {state !== 'ready' && <RiImageLine size={18} />}
      {image && state !== 'failed' && (
        <img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onLoad={() => setState('ready')}
          onError={() => setState('failed')} />
      )}
    </span>
  );
}

function SourceAvatar({ item, sourceName }: { item: CommunityFeedItem; sourceName: string }) {
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const icon = communitySourceIcon(item);
  return (
    <span className="om-game-community-avatar" data-shape="round" aria-hidden="true">
      {icon && icon !== failedIcon ? (
        <img src={icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedIcon(icon)} />
      ) : (
        <UserAvatar seed={sourceName} className="om-game-community-avatar-orb" aria-hidden="true" />
      )}
    </span>
  );
}

/**
 * The Like count on every post: the original post's likes plus the likes recorded on this Studio server, zero when there are none.
 * Until the server answers, only this reader's own like is added.
 */
/**
 * The Like control on cards and in the post detail. Turning a like on plays a short pop and a rising +1; it plays only
 * after this reader's own click, so likes brought back from the server or refused for sign-in stay still.
 */
export function CommunityLikeButton({ item, liked, locale, t, onToggle }: {
  item: CommunityFeedItem; liked: boolean; locale: string; t: Translate; onToggle: () => void;
}) {
  const clickedRef = useRef(false);
  const wasLikedRef = useRef(liked);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    if (liked && !wasLikedRef.current && clickedRef.current) setBurst(count => count + 1);
    wasLikedRef.current = liked;
    clickedRef.current = false;
  }, [liked]);
  return (
    <Button
      variant="plain"
      type="button"
      className="om-game-community-action om-game-community-like"
      aria-pressed={liked}
      aria-label={liked ? t('Liked') : t('Like')}
      data-burst={burst > 0 ? burst : undefined}
      onClick={() => { clickedRef.current = true; onToggle(); }}
    >
      <span key={burst} className={burst > 0 ? 'om-game-community-pop' : undefined} aria-hidden="true">
        {liked ? <RiThumbUpFill size={14} /> : <RiThumbUpLine size={14} />}
      </span>
      <LikeCount item={item} liked={liked} locale={locale} t={t} />
      {burst > 0 && <span key={`plus-${burst}`} className="om-game-community-plus" aria-hidden="true">+1</span>}
    </Button>
  );
}

export function LikeCount({ item, liked, locale, t }: { item: CommunityFeedItem; liked: boolean; locale: string; t: Translate }) {
  useCommunityServer();
  const base = communityLikeBase(item);
  const total = base + (communityServerLikes(item.id) ?? (liked ? 1 : 0));
  return (
    <span className="om-game-community-like-count" title={base > 0 && !communityDemoLikesEnabled() ? t('Includes {count} likes from the original post', { count: base }) : undefined}>
      {formatCommunityCount(total, locale)}
    </span>
  );
}

function CommunityAvatar({ platform }: { platform: CommunityFeedGamePlatform }) {
  const artwork = platformArtwork[platform];
  return (
    <span className="om-game-community-avatar" data-artwork={artwork ? true : undefined} aria-hidden="true">
      {artwork ? <PlatformIcon platform={artwork} /> : <RemixIcon name={platformGlyphs[platform] ?? 'gamepad-line'} size={16} />}
    </span>
  );
}

function platformName(platform: CommunityFeedGamePlatform, t: Translate): string {
  const label = communityGamePlatformLabels[platform];
  if (!label) return platform;
  return t(label);
}

/**
 * A region's name in the reader's language. Regions without a label of ours (data can name any country) fall back to
 * the browser's own country names, so a raw code like `CA` never reaches the reader.
 */
export function regionLabel(region: string, t: Translate, locale = 'en'): string {
  const label = communityRegionLabels[region];
  if (label) return t(label);
  try {
    const name = new Intl.DisplayNames([locale, 'en'], { type: 'region', fallback: 'none' }).of(region.toUpperCase());
    if (name) return name;
  } catch { /* Not a region code the browser knows. */ }
  return region.toUpperCase();
}
