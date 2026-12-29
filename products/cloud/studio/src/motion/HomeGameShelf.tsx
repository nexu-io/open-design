import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { GameCard } from '../../../shared/game-contract';
import { gameBadge, gameTag, gameTagLabel } from '../../../shared/game-tags';
import { isHomepageEligibleGame } from '../../../shared/template-display-policy';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ensureLocaleNamespaces, useI18n } from '../i18n/I18n';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { Skeleton } from '../components/ui/Skeleton';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { AssetHoverVideo } from './AssetHoverVideo';
import { ExploreShelf } from './ExploreShelf';
import { useExploreViewField, type ExploreViewState } from './exploreViewState';
import { TemplateUsageBadge } from './TemplateUsageBadge';
import { recordTemplateUsage } from './templateUsageCount';
import {
  communityGames,
  communityPostViews,
  coverUrl,
  gameApi,
  genreLabels,
  isMarketGame,
  isTopEarningGame,
  loadBundledGames,
  styleLabels,
} from './game/gameCatalogRuntime';
import { buildGameLeaderboards, LEADERBOARD_IP_EXCLUDED } from './game/gameLeaderboardData';
import type { ExploreGameLeaderboardConfig } from './explorePageClient';
import { clearCommunityTabRequest } from './game/gameCommunityNavigation';
import leaderboardTrophy from './game/art/leaderboard-trophy.webp';
import { bundledMarketTrendsSnapshot, detectDefaultTrendRegion, type MarketTrendRegion } from './game/gameMarketTrends';
import { gamePreviewUrl } from './game/gamePreviewUrl';
import { localizedGameTitle } from './game/gameSuperAgent';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { useTemplateImpressions } from './useTemplateImpressions';
import { V2_UUID_RE, sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import { send, slugField } from './reporting';
import './homeLanding.css';
import { RiArrowRightSLine, RiGamepadLine } from 'open-design-ui/icons';

function resolveHomeGameTemplateId(game: GameCard, workId: string | undefined): string | undefined {
  if (game.source === 'mine') {
    const root = game.rootTemplateId ?? game.remixOf;
    return root && !V2_UUID_RE.test(root) ? sanitizeV2EntityId(root) : undefined;
  }
  return workId;
}

function trackLeaderboardPlayClick(game: GameCard, rank: number, tabId: string) {
  const workId = sanitizeV2EntityId(game.id);
  const templateId = resolveHomeGameTemplateId(game, workId);
  trackV2ElementClicked({
    page: 'explore',
    area: 'game_leaderboard',
    element: 'play',
    ...(workId ? { work_id: workId } : {}),
    ...(templateId ? { template_id: templateId } : {}),
    position: rank,
    option_value: tabId,
  }, { studio: 'game' });
}

/** One screen on home: three rows of the four-column 4:3 card grid (with left-side 2x2 leaderboard on All). */
const PAGE = 8;
const HOT_COMMUNITY_VIEWS_THRESHOLD = 300_000;
const MAX_HOT_BADGES = 4;
const HOVER_VIDEO_DELAY_MS = 150;

export type HomeGameCategoryId = 'all' | string;

export type HomeGameTag = {
  key: string;
  label: string;
  tone?: 'hot';
};

/** Resolve the fine-grained catalog genre id when available, falling back to the legacy genre. */
export function resolveGameGenreId(game: Pick<GameCard, 'genre' | 'genreId'>): string {
  if (game.genreId && gameTag(`genre-${game.genreId}`)) return game.genreId;
  return game.genre;
}

/** Interleave primary and secondary lists at a fixed stride so viral community hits mix into official templates. */
function interleaveLists<T>(primary: readonly T[], secondary: readonly T[], stride: number): T[] {
  if (!primary.length) return [...secondary];
  if (!secondary.length) return [...primary];
  const merged: T[] = [];
  let secondIndex = 0;
  for (let i = 0; i < primary.length; i += 1) {
    merged.push(primary[i]);
    if ((i + 1) % stride === 0 && secondIndex < secondary.length) {
      merged.push(secondary[secondIndex]);
      secondIndex += 1;
    }
  }
  while (secondIndex < secondary.length) {
    merged.push(secondary[secondIndex]);
    secondIndex += 1;
  }
  return merged;
}

/** Build a rank map from curated regional market trend templates (without arbitrary fallback entries). */
function buildTrendRankMap(region: MarketTrendRegion): Map<string, number> {
  const regionalTrends = [
    ...(bundledMarketTrendsSnapshot.regions[region] ?? []),
    ...bundledMarketTrendsSnapshot.regions.global.filter(
      globalTrend => !(bundledMarketTrendsSnapshot.regions[region] ?? []).some(
        localTrend => localTrend.mechanicId === globalTrend.mechanicId,
      ),
    ),
  ];
  const rank = new Map<string, number>();
  let nextRank = 1;
  for (let pass = 0; pass < 4; pass += 1) {
    for (const trend of regionalTrends) {
      const id = trend.recommendedTemplateIds[pass];
      if (!id || rank.has(id)) continue;
      rank.set(id, nextRank);
      nextRank += 1;
    }
  }
  return rank;
}

/**
 * Rank Explore home games by popularity so the first screen surfaces trending official templates
 * interleaved with viral, embeddable community hits rather than dumping all community links first.
 * Only the top few headliners receive a visible Hot badge to avoid repetitive badge clutter.
 */
export function sortHomeGames(
  games: readonly GameCard[],
  region: MarketTrendRegion,
  locale = 'en',
): { ordered: GameCard[]; hotBadgeIds: Set<string> } {
  const trendRank = buildTrendRankMap(region);

  const isViralEmbeddableCommunity = (game: GameCard) =>
    game.source === 'community'
    && isHomepageEligibleGame(game, locale)
    && (communityPostViews.get(game.id) ?? 0) >= HOT_COMMUNITY_VIEWS_THRESHOLD;

  const isHotTemplate = (game: GameCard) =>
    game.source !== 'community' && (trendRank.has(game.id) || Boolean(game.badges?.includes('hot')));

  const hotTemplates: GameCard[] = [];
  const hotCommunity: GameCard[] = [];
  const topEarningTemplates: GameCard[] = [];
  const otherCommunity: GameCard[] = [];
  const demotedCommunity: GameCard[] = [];
  const restTemplates: GameCard[] = [];

  for (const game of games) {
    if (isHotTemplate(game)) {
      hotTemplates.push(game);
    } else if (isViralEmbeddableCommunity(game)) {
      hotCommunity.push(game);
    } else if (game.source !== 'community' && isTopEarningGame(game)) {
      topEarningTemplates.push(game);
    } else if (game.source === 'community') {
      if (isHomepageEligibleGame(game, locale)) otherCommunity.push(game);
      else demotedCommunity.push(game);
    } else {
      restTemplates.push(game);
    }
  }

  hotTemplates.sort((a, b) => {
    const rankA = trendRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rankB = trendRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    const previewDiff = Number(Boolean(gamePreviewUrl(b.id))) - Number(Boolean(gamePreviewUrl(a.id)));
    if (previewDiff !== 0) return previewDiff;
    const earnDiff = Number(isTopEarningGame(b)) - Number(isTopEarningGame(a));
    if (earnDiff !== 0) return earnDiff;
    return b.createdAt.localeCompare(a.createdAt);
  });

  hotCommunity.sort((a, b) => (communityPostViews.get(b.id) ?? 0) - (communityPostViews.get(a.id) ?? 0));
  otherCommunity.sort((a, b) => {
    const embedDiff = Number(Boolean(b.external?.embeddable)) - Number(Boolean(a.external?.embeddable));
    if (embedDiff !== 0) return embedDiff;
    return (communityPostViews.get(b.id) ?? 0) - (communityPostViews.get(a.id) ?? 0);
  });

  const tier1 = interleaveLists(hotTemplates, hotCommunity, 3);
  const hotBadgeIds = new Set<string>(tier1.slice(0, MAX_HOT_BADGES).map(game => game.id));
  const tier2 = interleaveLists(topEarningTemplates, otherCommunity.filter(game => (communityPostViews.get(game.id) ?? 0) > 0), 4);
  const seenTier2 = new Set(tier2.map(game => game.id));
  const remainingCommunity = [...otherCommunity.filter(game => !seenTier2.has(game.id)), ...demotedCommunity];
  const ordered = [...tier1, ...tier2, ...restTemplates, ...remainingCommunity];
  return { ordered, hotBadgeIds };
}

/** Build concise, localized card tags (optional headliner Hot badge + genre + mechanic/style/orientation). */
export function buildHomeGameTags(
  game: GameCard,
  locale: string,
  hotBadgeIds: ReadonlySet<string>,
  t: (key: string, params?: Record<string, string | number>, context?: string) => string,
): HomeGameTag[] {
  const tags: HomeGameTag[] = [];
  const seenLabels = new Set<string>();
  const push = (key: string, label: string | undefined, tone?: 'hot') => {
    const clean = label?.trim();
    if (!clean) return;
    const norm = clean.toLowerCase();
    if (seenLabels.has(norm)) return;
    seenLabels.add(norm);
    tags.push({ key, label: clean, tone });
  };

  if (hotBadgeIds.has(game.id)) {
    const badge = gameBadge('hot');
    if (badge) push('badge-hot', gameTagLabel(badge, locale), 'hot');
  }

  const genreId = resolveGameGenreId(game);
  const genreTag = gameTag(`genre-${genreId}`);
  push(
    `genre-${genreId}`,
    genreTag ? gameTagLabel(genreTag, locale) : t(genreLabels[game.genre], undefined, 'game genre'),
  );

  const mechanicId = game.tagIds?.find(id => id.startsWith('mechanic-'));
  const mechanicTag = mechanicId ? gameTag(mechanicId) : undefined;
  if (mechanicTag) {
    push(mechanicTag.id, gameTagLabel(mechanicTag, locale));
  } else if (game.style) {
    push(`style-${game.style}`, t(styleLabels[game.style]));
  } else if (game.orientation === 'portrait') {
    push('format-portrait', t('Portrait'));
  }

  return tags.slice(0, 3);
}

/** Build Explore game shelf categories: All, followed by fine-grained genres sorted by catalog volume. */
export function buildHomeGameCategories(
  games: readonly GameCard[],
  locale: string,
  t: (key: string, params?: Record<string, string | number>, context?: string) => string,
): readonly (readonly [HomeGameCategoryId, string])[] {
  const counts = new Map<string, number>();
  for (const game of games) {
    const genreId = resolveGameGenreId(game);
    counts.set(genreId, (counts.get(genreId) ?? 0) + 1);
  }
  const genreIds = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);

  const categories: Array<readonly [HomeGameCategoryId, string]> = [['all', 'All']];
  for (const id of genreIds) {
    const entry = gameTag(`genre-${id}`);
    const fallback = genreLabels[id as keyof typeof genreLabels] ?? id;
    categories.push([id, entry ? gameTagLabel(entry, locale) : t(fallback, undefined, 'game genre')]);
  }
  return categories;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const LEADERBOARD_TABS = [
  { id: 'money', label: 'Money-making games' },
  { id: 'play', label: 'For players' },
  { id: 'make', label: 'For creators' },
] as const;
const LEADERBOARD_LIMIT = 9;
const LOADING_PODIUM_CARDS = [0, 1, 2];
const LOADING_RANK_ROWS = [3, 4, 5, 6, 7, 8];

function markPortraitCover(img: HTMLImageElement | null) {
  if (!img || !img.complete || img.naturalWidth === 0) return;
  if (img.naturalHeight > img.naturalWidth) img.setAttribute('data-portrait', 'true');
  else img.removeAttribute('data-portrait');
}

function applyPinnedOrder(games: readonly GameCard[], pinnedIds: readonly string[] | undefined, catalogById: ReadonlyMap<string, GameCard>, excluded: ReadonlySet<string>): GameCard[] {
  if (!pinnedIds?.length) return games.slice(0, LEADERBOARD_LIMIT);
  const ordered: GameCard[] = [];
  const seen = new Set<string>();
  for (const id of pinnedIds) {
    if (excluded.has(id) || seen.has(id)) continue;
    const game = catalogById.get(id);
    if (game) {
      ordered.push(game);
      seen.add(id);
    }
  }
  for (const game of games) {
    if (!seen.has(game.id) && !excluded.has(game.id)) {
      ordered.push(game);
      seen.add(game.id);
    }
    if (ordered.length >= LEADERBOARD_LIMIT) break;
  }
  return ordered.slice(0, LEADERBOARD_LIMIT);
}

function HomeGameLeaderboardCard({
  active = true,
  catalog,
  leaderboardConfig,
  onOpenGame,
  onOpenAll,
}: {
  active?: boolean;
  catalog: GameCard[] | null;
  leaderboardConfig?: ExploreGameLeaderboardConfig;
  onOpenGame: (id: string) => void;
  onOpenAll: () => void;
}) {
  const { t, locale } = useI18n();

  useEffect(() => {
    void ensureLocaleNamespaces(locale, ['game']);
  }, [locale]);
  useEffect(() => {
    if (!active || !catalog || catalog.length === 0) return;
    trackV2ElementViewed(
      { page: 'explore', area: 'game_leaderboard', element: 'leaderboard' },
      { viewKey: 'home_game_leaderboard', studio: 'game' },
    );
  }, [active, catalog]);

  const gamesByTab = useMemo(() => {
    if (!catalog) return null;
    const excluded = new Set<string>(LEADERBOARD_IP_EXCLUDED);
    for (const id of leaderboardConfig?.excludedGameIds ?? []) excluded.add(id);
    const filteredCatalog = catalog.filter(game => !excluded.has(game.id));
    const catalogById = new Map(filteredCatalog.map(game => [game.id, game]));
    const boards = buildGameLeaderboards(filteredCatalog);
    const gamesOn = (id: 'monetize' | 'social') =>
      (boards.find(board => board.id === id)?.entries ?? []).map(entry => entry.game);
    const templates = filteredCatalog
      .filter(game => game.source === 'template' && isMarketGame(game))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      money: applyPinnedOrder(gamesOn('monetize'), leaderboardConfig?.pinnedByTab?.money, catalogById, excluded),
      play: applyPinnedOrder(gamesOn('social'), leaderboardConfig?.pinnedByTab?.play, catalogById, excluded),
      make: applyPinnedOrder(templates, leaderboardConfig?.pinnedByTab?.make, catalogById, excluded),
    };
  }, [catalog, leaderboardConfig]);

  const playLabel = t('Play', undefined, 'game');
  const viewAll = t('View all');

  return (
    <section aria-labelledby="home-game-leaderboards" className="om-home-game-board">
      <div className="om-home-game-board-surface" aria-hidden="true" />
      <img className="om-home-game-board-trophy" src={leaderboardTrophy} alt="" aria-hidden="true" decoding="async" />
      <Tabs defaultValue="money" onValueChange={value => {
        trackV2ElementClicked({
          page: 'explore',
          area: 'game_leaderboard',
          element: 'leaderboard_tab',
          option_value: sanitizeSnakeEnum(String(value)) ?? 'money',
        }, { studio: 'game' });
      }} className="om-home-game-board-tabs">
        <header className="om-home-game-board-heading">
          <h3 id="home-game-leaderboards">{t('Game leaderboards')}</h3>
        </header>
        <div className="om-home-game-board-subbar">
          <TabsList className="om-home-game-board-tablist" aria-labelledby="home-game-leaderboards">
            {LEADERBOARD_TABS.map(tab => (
              <Tab key={tab.id} value={tab.id} className="om-home-game-board-tab">
                {t(tab.label)}
              </Tab>
            ))}
          </TabsList>
        </div>

        {LEADERBOARD_TABS.map(tab => {
          const games = gamesByTab?.[tab.id];
          const topThree = games ? games.slice(0, 3) : null;
          const rest = games ? games.slice(3) : null;
          return (
            <TabPanel key={tab.id} value={tab.id} className="om-home-game-board-panel" aria-busy={!games}>
              {games?.length === 0 && <p className="om-muted">{t('No games yet')}</p>}
              <div className="om-home-game-board-body">
                <div className="om-home-board-podium-grid" role="list">
                  {topThree ? topThree.map((game, index) => {
                    const rank = index + 1;
                    const poster = coverUrl(game);
                    return (
                      <div key={game.id} role="listitem" className="om-home-board-podium-item">
                        <Button
                          type="button"
                          variant="plain"
                          className="om-home-board-podium-card"
                          data-rank={rank}
                          data-game-id={game.id}
                          onClick={() => {
                            trackLeaderboardPlayClick(game, rank, tab.id);
                            onOpenGame(game.id);
                          }}
                        >
                          <span className="om-home-board-podium-media">
                            {poster ? (
                              <img
                                ref={markPortraitCover}
                                src={poster}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                onLoad={event => markPortraitCover(event.currentTarget)}
                              />
                            ) : <CoverPlaceholder className="om-home-board-podium-placeholder" />}
                          </span>
                          <span className="om-home-board-podium-scrim" aria-hidden="true" />
                          <span className="om-home-board-podium-ribbon" role="img" data-rank={rank} aria-label={t('Rank {rank}', { rank })}>
                            <span aria-hidden="true">TOP</span>
                            <span aria-hidden="true">{rank}</span>
                          </span>
                          <span className="om-home-board-podium-cta" aria-hidden="true">{playLabel}</span>
                          <span className="om-home-board-podium-caption">
                            <strong className="om-home-board-podium-title">{localizedGameTitle(game, locale)}</strong>
                            <span className="om-home-board-podium-chip">{t(genreLabels[game.genre])}</span>
                          </span>
                        </Button>
                      </div>
                    );
                  }) : LOADING_PODIUM_CARDS.map(index => (
                    <div key={index} role="listitem" className="om-home-board-podium-item">
                      <CoverPlaceholder className="om-home-board-podium-skeleton-cover" />
                    </div>
                  ))}
                </div>

                <div className="om-home-board-rank-list" role="list">
                  {rest ? rest.map((game, offset) => {
                    const rank = offset + 4;
                    const poster = coverUrl(game);
                    return (
                      <div key={game.id} role="listitem" className="om-home-board-rank-item">
                        <Button
                          type="button"
                          variant="plain"
                          className="om-home-board-rank-row"
                          data-rank={rank}
                          data-game-id={game.id}
                          onClick={() => {
                            trackLeaderboardPlayClick(game, rank, tab.id);
                            onOpenGame(game.id);
                          }}
                        >
                          <span className="om-home-board-rank-num" role="img" data-rank={rank} aria-label={t('Rank {rank}', { rank })}>
                            <span aria-hidden="true">{rank}</span>
                          </span>
                          <span className="om-home-board-rank-thumb">
                            {poster ? <img src={poster} alt="" loading="lazy" decoding="async" /> : <CoverPlaceholder className="om-home-board-rank-placeholder" />}
                          </span>
                          <span className="om-home-board-rank-info">
                            <strong className="om-home-board-rank-title">{localizedGameTitle(game, locale)}</strong>
                            <span className="om-home-board-rank-chip">{t(genreLabels[game.genre])}</span>
                          </span>
                          <span className="om-home-board-rank-cta">{playLabel}</span>
                        </Button>
                      </div>
                    );
                  }) : LOADING_RANK_ROWS.map(index => (
                    <div key={index} role="listitem" className="om-home-board-rank-item om-home-board-rank-skeleton">
                      <Skeleton className="om-home-board-rank-skeleton-num" />
                      <CoverPlaceholder className="om-home-board-rank-thumb" />
                      <span className="om-home-board-rank-info">
                        <Skeleton className="om-home-board-rank-skeleton-title" />
                        <Skeleton className="om-home-board-rank-skeleton-chip" />
                      </span>
                      <Skeleton className="om-home-board-rank-skeleton-cta" />
                    </div>
                  ))}
                </div>

                <div className="om-home-board-fade">
                  <Button
                    type="button"
                    variant="plain"
                    className="om-home-board-view-all"
                    aria-label={viewAll + ' · ' + t('Game leaderboards')}
                    onClick={() => {
                      clearCommunityTabRequest();
                      send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', studio_id: 'game' });
                      trackV2ElementClicked({
                        page: 'explore',
                        area: 'game_leaderboard',
                        element: 'cta_secondary',
                        option_value: 'view_all',
                      }, { studio: 'game' });
                      onOpenAll();
                    }}
                  >
                    <span>{viewAll}</span>
                    <RiArrowRightSLine size={16} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </TabPanel>
          );
        })}
      </Tabs>
    </section>
  );
}

export function HomeGameCard({
  game,
  locale,
  onOpen,
}: {
  game: Pick<GameCard, 'id' | 'source' | 'cover' | 'title' | 'i18n'>;
  locale: string;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const cardRef = useRef<HTMLElement>(null);
  const playCue = useRef<HTMLSpanElement>(null);
  const cueTilt = useRef<Animation | null>(null);
  const previewTimer = useRef<number | undefined>(undefined);
  const [hoverPreviewActive, setHoverPreviewActive] = useState(false);
  const previewSrc = game.source !== 'mine' ? gamePreviewUrl(game.id) : undefined;

  useEffect(() => () => window.clearTimeout(previewTimer.current), []);

  function startHoverPreview(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType !== 'mouse' || !previewSrc || prefersReducedMotion()) return;
    window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => setHoverPreviewActive(true), HOVER_VIDEO_DELAY_MS);
  }

  function stopHoverPreview() {
    window.clearTimeout(previewTimer.current);
    previewTimer.current = undefined;
    setHoverPreviewActive(false);
  }

  function followPointer(event: PointerEvent<HTMLButtonElement>) {
    const cue = playCue.current;
    const card = cardRef.current;
    if (event.pointerType !== 'mouse' || !cue || !card) return;
    const bounds = card.getBoundingClientRect();
    const offset = 12;
    const isMoving = event.type === 'pointermove';
    cue.toggleAttribute('data-following', isMoving);
    cue.style.translate = `${event.clientX - bounds.left + offset}px ${event.clientY - bounds.top + offset}px`;
    if (!isMoving) {
      cueTilt.current?.cancel();
      return;
    }
    const angle = Math.max(-5, Math.min(5, event.movementX * 0.14 + event.movementY * 0.18));
    if (
      Math.abs(angle) >= 1
      && cueTilt.current?.playState !== 'running'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: no-preference)').matches
    ) {
      cueTilt.current = cue.animate(
        [{ rotate: '0deg' }, { rotate: `${angle}deg`, offset: 0.22 }, { rotate: '0deg' }],
        { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' },
      );
    }
  }

  return (
    <article
      ref={cardRef}
      className="om-gallery-card om-home-game-card"
      data-template-id={game.source !== 'mine' ? game.id : undefined}
    >
      <div className="om-gallery-card-media">
        <Button
          variant="plain"
          className="motion-gallery-card-cover om-gallery-cover"
          style={{ aspectRatio: '4 / 3' }}
          aria-label={localizedGameTitle(game, locale)}
          onPointerEnter={event => {
            followPointer(event);
            startHoverPreview(event);
          }}
          onPointerMove={followPointer}
          onPointerLeave={stopHoverPreview}
          onPointerCancel={stopHoverPreview}
          onClick={() => {
            stopHoverPreview();
            recordTemplateUsage(game.id);
            onOpen();
          }}
        >
          {coverUrl(game) ? <img
            src={coverUrl(game)!}
            alt=""
            loading="lazy"
            decoding="async"
            className="om-home-game-cover"
            ref={markPortraitCover}
            onLoad={event => markPortraitCover(event.currentTarget)}
          /> : <CoverPlaceholder fill />}
          {hoverPreviewActive && previewSrc && (
            <AssetHoverVideo src={previewSrc} className="om-home-game-preview-video" />
          )}
          <span className="om-gallery-card-shade" />
          <span className="om-gallery-card-bottom">
            <span className="om-gallery-card-caption"><strong>{localizedGameTitle(game, locale)}</strong></span>
          </span>
        </Button>
      </div>
      <div className="om-template-card-meta">
        <span className="om-template-card-meta-title" title={localizedGameTitle(game, locale)}>{localizedGameTitle(game, locale)}</span>
        <TemplateUsageBadge templateId={game.id} />
      </div>
      <span className="om-home-game-play-cue" ref={playCue} aria-hidden="true">
        <RiGamepadLine size={15} />
        {t('Play now', undefined, 'Explore game')}
      </span>
    </article>
  );
}

/**
 * Game templates on home, in the same shelf as Motion templates: title + "View all",
 * fine-grained genre chips, and a four-column 4:3 grid with the embedded left-side 2x2 game leaderboard.
 */
export function HomeGameShelf({ active = true, leaderboardConfig, viewStateRef, onOpenGame, onOpenAll }: {
  active?: boolean;
  /** `undefined` = Prism not loaded (keep default); `null` or `enabled === false` = hide leaderboard card. */
  leaderboardConfig?: ExploreGameLeaderboardConfig | null;
  viewStateRef?: RefObject<ExploreViewState>;
  onOpenGame: (id: string) => void;
  onOpenAll: () => void;
}) {
  const { t, locale, formatNumber } = useI18n();
  const [catalog, setCatalog] = useState<GameCard[] | null>(null);
  const [category, setCategory] = useExploreViewField(viewStateRef, 'gameCategory', 'all');
  const limit = PAGE;
  useEffect(() => {
    let active = true;
    const updateCatalog = (entries: GameCard[]) => {
      if (!active) return;
      const byId = new Map<string, GameCard>();
      for (const game of entries) {
        if (!byId.has(game.id)) byId.set(game.id, game);
      }
      setCatalog([...byId.values()]);
    };
    const applyFallback = () => {
      if (getCachedCloudDisklessMode()) {
        updateCatalog(communityGames);
        return;
      }
      void loadBundledGames()
        .then(bundled => updateCatalog([...communityGames, ...bundled]))
        .catch(() => updateCatalog(communityGames));
    };
    void gameApi.catalog(locale).then(({ games, templateSource }) => {
      if (games.length || templateSource === 'prism') {
        updateCatalog([...communityGames, ...games]);
      } else {
        applyFallback();
      }
    })
      .catch(() => applyFallback());
    return () => { active = false; };
  }, [locale]);

  const region = useMemo(() => detectDefaultTrendRegion(locale), [locale]);
  const eligible = useMemo(
    () => (catalog ?? []).filter(game => isMarketGame(game) && coverUrl(game) && !LEADERBOARD_IP_EXCLUDED.has(game.id)),
    [catalog],
  );
  const { ordered: games } = useMemo(() => sortHomeGames(eligible, region, locale), [eligible, region, locale]);
  const categories = useMemo(
    () => buildHomeGameCategories(games, locale, t),
    [games, locale, t],
  );
  const effectiveCategory: HomeGameCategoryId =
    catalog && category !== 'all' && !categories.some(([id]) => id === category)
      ? 'all'
      : category;
  const matches = useMemo(() => {
    if (effectiveCategory === 'all') return games;
    return games.filter(game => resolveGameGenreId(game) === effectiveCategory);
  }, [games, effectiveCategory]);
  const gridRef = useRef<HTMLDivElement>(null);
  const visibleGames = useMemo(() => matches.slice(0, limit), [matches, limit]);
  const visibleGameIdsKey = useMemo(() => visibleGames.map(game => game.id).join('|'), [visibleGames]);
  const leaderboardEnabled = leaderboardConfig === undefined
    ? true
    : Boolean(leaderboardConfig && leaderboardConfig.enabled !== false);
  const showLeaderboard = effectiveCategory === 'all' && leaderboardEnabled;
  useEffect(() => {
    if (!active || !catalog || games.length === 0) return;
    trackV2ElementViewed(
      { page: 'explore', area: 'game_gallery', element: 'open_template' },
      { viewKey: 'home_game_shelf', studio: 'game' },
    );
  }, [active, catalog, games.length]);
  useTemplateImpressions(
    gridRef,
    visibleGameIdsKey,
    active && Boolean(catalog) && visibleGames.length > 0,
    effectiveCategory,
    (id) => {
      const index = visibleGames.findIndex(game => game.id === id);
      const game = index >= 0 ? visibleGames[index] : undefined;
      const workId = game ? sanitizeV2EntityId(game.id) : undefined;
      const templateId = game ? resolveHomeGameTemplateId(game, workId) : undefined;
      if (!templateId) return true;
      const status = trackV2ElementViewed(
        {
          page: 'explore',
          area: 'game_gallery',
          element: 'card',
          template_id: templateId,
          position: index + 1,
        },
        { studio: 'game', workType: 'game' },
      );
      return status !== 'full';
    },
  );

  return <ExploreShelf<HomeGameCategoryId> title="Game templates" categoriesLabel="Game genres" categories={categories} selected={effectiveCategory}
    renderCategory={value => value === 'all' && catalog ? <>{t('All')}<span className="om-filter-pill-count" aria-hidden="true">{formatNumber(games.length)}</span></> : undefined}
    onCategory={next => {
      setCategory(next);
      send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'category_select', filter_group: 'uses', ...slugField('filter_value', next) });
      trackV2ElementClicked({
        page: 'explore',
        area: 'game_gallery',
        element: 'filter',
        option_value: sanitizeSnakeEnum(next) ?? 'all',
      }, { studio: 'game' });
    }}
    action="View all" onOpen={() => {
      send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', studio_id: 'game' });
      trackV2ElementClicked({
        page: 'explore',
        area: 'game_gallery',
        element: 'cta_secondary',
        option_value: 'all_templates',
      }, { studio: 'game' });
      onOpenAll();
    }}>
    {catalog && <span className="sr-only" role="status">{t('{count} games', { count: matches.length })}</span>}
    <div ref={gridRef} className="om-studio-template-grid om-home-game-grid" data-with-leaderboard={showLeaderboard ? 'true' : undefined}>
      {showLeaderboard && (
        <HomeGameLeaderboardCard active={active} catalog={catalog} leaderboardConfig={leaderboardConfig ?? undefined} onOpenGame={onOpenGame} onOpenAll={onOpenAll} />
      )}
      {!catalog && Array.from({ length: 8 }, (_, index) => <Skeleton key={index} />)}
      {visibleGames.map((game, index) => (
        <HomeGameCard
          key={game.id}
          game={game}
          locale={locale}
          onOpen={() => {
            send('ui_click', {
              page_name: 'explore',
              area: 'explore_featured',
              element: 'open_game',
              position: index + 1,
              ...slugField('game_id', game.id),
            });
            const workId = sanitizeV2EntityId(game.id);
            const templateId = resolveHomeGameTemplateId(game, workId);
            trackV2ElementClicked({
              page: 'explore',
              area: 'game_gallery',
              element: 'open_template',
              ...(workId ? { work_id: workId } : {}),
              ...(templateId ? { template_id: templateId } : {}),
              position: index + 1,
            }, { studio: 'game' });
            onOpenGame(game.id);
          }}
        />
      ))}
    </div>
  </ExploreShelf>;
}
