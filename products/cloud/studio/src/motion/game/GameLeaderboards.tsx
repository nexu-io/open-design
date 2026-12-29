import { useTrialPlayIntent } from './useTrialPlayIntent';
import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isAllowedExternalCoverUrl } from '../../../../shared/external-playable-feed';
import type { GameCard, GameGenre } from '../../../../shared/game-contract';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { useCardImpressions } from '../useTemplateImpressions';
import {
  externalCoverProxyUrl,
  getExternalPlayableMetaById,
  isExternalEmbedRemixBlocked,
  reportExternalCoverOriginFailure,
  reportExternalCoverOriginSuccess,
  useExternalCoverOriginHealth,
  warmExternalGameOrigins,
} from './externalPlayableGames';
import { coverUrl, formatPlays, genreCovers, genreLabels, settingCovers } from './gameCatalogRuntime';
import { gameTimestamp } from './gameCatalogValidation';
import {
  buildGameLeaderboards,
  buildOpportunityBoard,
  leaderboardAuthor,
  resolvePlayableBoardsForDisplay,
  type GameLeaderboard,
  type LeaderboardEntry,
  type OpportunityEntry,
  type OpportunityLeaderboard,
} from './gameLeaderboardData';
import {
  bundledMarketTrendsSnapshot,
  detectDefaultTrendRegion,
  MARKET_TREND_REGIONS,
  MECHANIC_DESCRIPTORS,
  opportunityPromptForLocale,
  REGION_LABELS,
  type MarketTrendRegion,
  type MarketTrendsSnapshot,
  type MechanicId,
} from './gameMarketTrends';
import {
  reportLeaderboardChipClick,
  reportLeaderboardClick,
  reportLeaderboardOpportunityClick,
  reportLeaderboardRegionChange,
  reportLeaderboardRemix,
  reportLeaderboardShown,
  reportLeaderboardTabShown,
  reportTrendBoardCreateClick,
  type LeaderboardOrigin,
} from './gameTracking';
import {
  canAutoFetchProductTrendBoard,
  mapMarketRegionToTrendBoardRegion,
  useLiveMarketTrendsSnapshot,
  useProductTrendBoardCatalog,
  type ProductTrendBoardCatalog,
} from './gameTrendBoard';
import { MarketTrendBoardSection } from './MarketTrendBoardSection';
import guideHandUrl from './art/guide-hand.webp';
import './gameLeaderboards.css';
import { ChipRail } from './ChipRail';
import { RiFlashlightLine, RiGamepadLine, RiGlobalLine, RiPlayFill } from 'open-design-ui/icons';

export interface OpportunitySelection {
  mechanicId: MechanicId;
  title: string;
  gameGenre: GameGenre;
  orientation: 'portrait' | 'landscape';
  prompt: string;
  seoKeywords: string[];
}

export type PlayableBoardSortId = 'market_trends' | 'monetize' | 'social' | 'new' | 'h5_playable';

const PLAYABLE_BOARD_META: Record<PlayableBoardSortId, { label: string }> = {
  market_trends: { label: 'Regional gameplay trends' },
  monetize: { label: 'WeChat Mini Game earners' },
  social: { label: 'Viral on social' },
  new: { label: 'New games' },
  h5_playable: { label: 'Global H5 playable' },
};

/** The market pulse, reported like a board. */
const TREND_BOARD = { id: 'trend_board', data: 'live' } as const;

type SpreadColumn = {
  key: string;
  label: string;
  board: GameLeaderboard | OpportunityLeaderboard | typeof TREND_BOARD;
  kind: 'playable' | 'opportunity' | 'pulse';
};

/** Rows per column in the boards view, so the columns line up. */
const SPREAD_ROWS = 10;

/**
 * The first SPREAD_ROWS rows of a column. When sparse H5 games were merged into the social column
 * (they sit at its end), the social rows give way so every merged H5 game stays visible.
 */
function spreadEntries(entries: LeaderboardEntry[], mergedH5Ids?: ReadonlySet<string>): LeaderboardEntry[] {
  if (!mergedH5Ids?.size || entries.length <= SPREAD_ROWS) return entries.slice(0, SPREAD_ROWS);
  const h5 = entries.filter(entry => mergedH5Ids.has(entry.game.id)).slice(0, SPREAD_ROWS);
  const social = entries.filter(entry => !mergedH5Ids.has(entry.game.id)).slice(0, SPREAD_ROWS - h5.length);
  return [...social, ...h5].map((entry, index) => ({ ...entry, rank: index + 1 }));
}

const PLAYABLE_ORDER_DEFAULT: readonly PlayableBoardSortId[] = ['market_trends', 'social', 'new', 'h5_playable', 'monetize'];
const PLAYABLE_ORDER_CN: readonly PlayableBoardSortId[] = ['market_trends', 'monetize', 'social', 'new', 'h5_playable'];

const CROWDING_LABELS: Record<OpportunityEntry['crowdingLevel'], string> = {
  opportunity: 'Blue ocean',
  balanced: 'Balanced',
  crowded: 'Crowded',
};

/**
 * Unified Game Studio Leaderboards with 3 clear, orthogonal views:
 * 1. Market pulse — live multi-platform R2 trend board with smart build-scope/monetization filters,
 *    rank deltas, cross-matched instant H5 play, inline detail drawer, and IP-safe instant creation.
 * 2. Playable & Remix — 100% instant-play games (OpenGame templates, social hits, verified H5 embeds)
 *    with one-click Play or Remix.
 * 3. Blue-ocean opportunities — regional demand vs. template supply-gap opportunities.
 */
export function GameLeaderboards({
  games,
  externalGames,
  getTitle,
  onOpen,
  onRemix,
  onPreloadGameFeed,
  remixingGameId = null,
  onCreateFromTrend,
  trendsSnapshot,
  trendBoardCatalog,
  defaultRegion,
}: {
  games: GameCard[];
  externalGames?: GameCard[];
  getTitle: (game: GameCard) => string;
  onOpen: (game: GameCard, origin?: LeaderboardOrigin) => void;
  onRemix?: (game: GameCard) => void;
  onPreloadGameFeed?: () => void;
  remixingGameId?: string | null;
  onCreateFromTrend?: (opportunity: OpportunitySelection) => void;
  trendsSnapshot?: MarketTrendsSnapshot;
  trendBoardCatalog?: ProductTrendBoardCatalog;
  defaultRegion?: MarketTrendRegion;
}) {
  const { t, locale } = useI18n();
  const [manualRegion, setManualRegion] = useState<MarketTrendRegion | null>(null);
  const [activeChip, setActiveChip] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const detectedRegion = useMemo(
    () => defaultRegion ?? detectDefaultTrendRegion(locale),
    [defaultRegion, locale],
  );
  const region = manualRegion ?? detectedRegion;

  const liveTrendsSnapshot = useLiveMarketTrendsSnapshot(!trendsSnapshot);
  const activeTrendsSnapshot = trendsSnapshot ?? liveTrendsSnapshot ?? bundledMarketTrendsSnapshot;

  const liveTrendBoard = useProductTrendBoardCatalog(!trendBoardCatalog);
  const resolvedTrendBoard = trendBoardCatalog
    ? { catalog: trendBoardCatalog, status: 'ready' as const }
    : liveTrendBoard;

  const trendBoardRegion = mapMarketRegionToTrendBoardRegion(region);

  // Synchronous double-click guards for auto-sent Remix and Create actions.
  const remixPendingRef = useRef(false);
  const remixCooldownTimerRef = useRef<number | null>(null);
  const createPendingRef = useRef(false);
  const createCooldownTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!remixingGameId && remixCooldownTimerRef.current === null) {
      remixPendingRef.current = false;
    }
  }, [remixingGameId]);
  useEffect(() => () => {
    if (typeof window === 'undefined') return;
    if (remixCooldownTimerRef.current !== null) {
      window.clearTimeout(remixCooldownTimerRef.current);
      remixCooldownTimerRef.current = null;
    }
    if (createCooldownTimerRef.current !== null) {
      window.clearTimeout(createCooldownTimerRef.current);
      createCooldownTimerRef.current = null;
    }
  }, []);

  const gameBoards = useMemo(
    () => buildGameLeaderboards(games, { region, snapshot: activeTrendsSnapshot, externalGames }),
    [activeTrendsSnapshot, externalGames, games, region],
  );
  const rawBoardsById = useMemo(
    () => new Map<GameLeaderboard['id'], GameLeaderboard>(gameBoards.map(board => [board.id, board])),
    [gameBoards],
  );
  const { boardsById, h5MergedIntoSocial } = useMemo(
    () => resolvePlayableBoardsForDisplay(rawBoardsById),
    [rawBoardsById],
  );

  /** H5 games folded into the social column (empty when the H5 board stands on its own). */
  const mergedH5Ids = useMemo(
    () => new Set(h5MergedIntoSocial ? (rawBoardsById.get('h5_playable')?.entries ?? []).map(entry => entry.game.id) : []),
    [h5MergedIntoSocial, rawBoardsById],
  );

  const availablePlayableSorts = useMemo(() => {
    const order = region === 'cn' ? PLAYABLE_ORDER_CN : PLAYABLE_ORDER_DEFAULT;
    return order.filter(id => (boardsById.get(id)?.entries.length ?? 0) > 0);
  }, [boardsById, region]);

  const playableBoards = useMemo(
    () => availablePlayableSorts
      .map(id => boardsById.get(id))
      .filter((board): board is GameLeaderboard => Boolean(board && board.entries.length > 0)),
    [availablePlayableSorts, boardsById],
  );

  const fallbackTemplateFor = useMemo(() => {
    const byId = new Map(games.map(game => [game.id, game]));
    return (entry: OpportunityEntry) => entry.recommendedTemplateIds
      .map(id => byId.get(id))
      .find((game): game is GameCard => Boolean(game)) ?? null;
  }, [games]);

  const rawOpportunityBoard = useMemo(
    () => buildOpportunityBoard(region, activeTrendsSnapshot),
    [activeTrendsSnapshot, region],
  );
  const opportunityBoard = useMemo<OpportunityLeaderboard>(() => {
    if (onCreateFromTrend) return rawOpportunityBoard;
    const actionable = rawOpportunityBoard.entries
      .filter(entry => Boolean(fallbackTemplateFor(entry)))
      .map((entry, index) => ({ ...entry, rank: index + 1 }));
    return { ...rawOpportunityBoard, entries: actionable };
  }, [fallbackTemplateFor, onCreateFromTrend, rawOpportunityBoard]);

  const trendBoardPendingFetch = !trendBoardCatalog
    && resolvedTrendBoard.status === 'idle'
    && canAutoFetchProductTrendBoard();
  const effectiveTrendBoardStatus = trendBoardPendingFetch ? 'loading' : resolvedTrendBoard.status;

  const hasTrendBoard = resolvedTrendBoard.catalog.items.some(item => Boolean(item.iconUrl))
    || effectiveTrendBoardStatus === 'loading';
  const hasPlayable = playableBoards.length > 0;
  const hasOpportunities = opportunityBoard.entries.length > 0;

  /**
   * Every board on one level, in reading order: the regional heat board, blue-ocean opportunities,
   * the other playable boards, then the market pulse as a wider last column.
   */
  const spreadColumns = useMemo(() => {
    const columns: SpreadColumn[] = playableBoards.map(board => ({
      key: board.id,
      label: board.id === 'social' && h5MergedIntoSocial
        ? t('Social & H5 playable')
        : t(PLAYABLE_BOARD_META[board.id as PlayableBoardSortId]?.label ?? board.id),
      board,
      kind: 'playable' as const,
    }));
    if (hasOpportunities) {
      columns.splice(Math.min(1, columns.length), 0, { key: opportunityBoard.id, label: t('Blue-ocean opportunities'), board: opportunityBoard, kind: 'opportunity' });
    }
    if (hasTrendBoard) {
      columns.push({ key: TREND_BOARD.id, label: t('Market pulse'), board: TREND_BOARD, kind: 'pulse' });
    }
    return columns;
  }, [h5MergedIntoSocial, hasOpportunities, hasTrendBoard, opportunityBoard, playableBoards, t]);

  const boardsRef = useRef<HTMLElement>(null);
  const [guidedTarget, setGuidedTarget] = useState<{ boardId: string; itemKey: string } | null>(null);
  const guideTriggeredRef = useRef(false);
  const guideTimerRef = useRef<number | null>(null);
  const dismissGuide = () => {
    setGuidedTarget(null);
    if (guideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(guideTimerRef.current);
      guideTimerRef.current = null;
    }
  };

  // The tab mounts this component, so mounting is one tab view.
  useEffect(() => { reportLeaderboardTabShown(); }, []);

  // Spotlight one visible top-three action once scrolled into view (boards view).
  useEffect(() => {
    const node = boardsRef.current;
    if (!node || guideTriggeredRef.current) return;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    if (typeof IntersectionObserver !== 'function') return;

    const observer = new IntersectionObserver(entries => {
      if (guideTriggeredRef.current) return;
      const candidates = entries.filter(entry => entry.isIntersecting && entry.intersectionRatio >= 1);
      if (!candidates.length) return;
      const action = candidates[Math.floor(Math.random() * candidates.length)].target;
      const boardId = action.closest('[data-board]')?.getAttribute('data-board');
      const row = action.closest('.om-game-board-row');
      const itemKey = row?.getAttribute('data-game-id') ?? row?.getAttribute('data-opportunity');
      if (!boardId || !itemKey) return;
      guideTriggeredRef.current = true;
      observer.disconnect();
      setGuidedTarget({ boardId, itemKey });
      guideTimerRef.current = window.setTimeout(() => {
        setGuidedTarget(null);
        guideTimerRef.current = null;
      }, 4800);
    }, { threshold: 1 });
    node.querySelectorAll('.om-game-board-row[data-top] .om-game-board-action').forEach(action => observer.observe(action));
    return () => observer.disconnect();
  }, [onRemix, spreadColumns]);

  useEffect(() => () => {
    if (guideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(guideTimerRef.current);
    }
  }, []);

  // Warm DNS + TLS connections to external H5 hosts before the user clicks a row.
  useEffect(() => {
    for (const game of externalGames ?? []) {
      if (game.external?.embeddable) warmExternalGameOrigins(game.external.url);
    }
  }, [externalGames]);

  const regionOptions = useMemo<SelectOption[]>(() => MARKET_TREND_REGIONS.map(id => ({
    value: id,
    label: t(REGION_LABELS[id]),
    icon: <RiGlobalLine size={13} />,
  })), [t]);

  if (!hasTrendBoard && !hasPlayable && !hasOpportunities) return null;

  const triggerCreateGuarded = (run: () => void) => {
    if (createPendingRef.current) return;
    createPendingRef.current = true;
    run();
    if (typeof window !== 'undefined') {
      if (createCooldownTimerRef.current !== null) window.clearTimeout(createCooldownTimerRef.current);
      createCooldownTimerRef.current = window.setTimeout(() => {
        createCooldownTimerRef.current = null;
        createPendingRef.current = false;
      }, 700);
    } else {
      createPendingRef.current = false;
    }
  };

  const handleRemix = onRemix
    ? (board: GameLeaderboard, entry: LeaderboardEntry) => {
        dismissGuide();
        if (isExternalEmbedRemixBlocked(entry.game.id)) return;
        if (remixingGameId || remixPendingRef.current) return;
        remixPendingRef.current = true;
        reportLeaderboardRemix(board, entry.rank, entry.game);
        onRemix(entry.game);
        if (typeof window !== 'undefined') {
          if (remixCooldownTimerRef.current !== null) window.clearTimeout(remixCooldownTimerRef.current);
          remixCooldownTimerRef.current = window.setTimeout(() => {
            remixCooldownTimerRef.current = null;
            remixPendingRef.current = false;
          }, 700);
        } else {
          remixPendingRef.current = false;
        }
      }
    : undefined;

  const handleSelectOpportunity = (entry: OpportunityEntry) => {
    dismissGuide();
    const descriptor = MECHANIC_DESCRIPTORS[entry.mechanicId];
    if (!descriptor) return;
    const title = t(descriptor.title);
    if (onCreateFromTrend) {
      triggerCreateGuarded(() => {
        reportLeaderboardOpportunityClick(entry.mechanicId, entry.rank);
        onCreateFromTrend({
          mechanicId: entry.mechanicId,
          title,
          gameGenre: entry.gameGenre,
          orientation: entry.orientation,
          prompt: opportunityPromptForLocale(entry.mechanicId, locale, entry.seoKeywords),
          seoKeywords: entry.seoKeywords,
        });
      });
      return;
    }
    const fallbackTemplate = fallbackTemplateFor(entry);
    if (!fallbackTemplate) return;
    reportLeaderboardClick(opportunityBoard, entry.rank, fallbackTemplate);
    onOpen(fallbackTemplate, { id: opportunityBoard.id, data: opportunityBoard.data });
  };

  /** A board chip scrolls its column to the start of the row; every board stays on screen. */
  const jumpToColumn = (key: string, position: number) => {
    dismissGuide();
    setActiveChip(key);
    const column = spreadColumns.find(item => item.key === key);
    if (column) reportLeaderboardChipClick(column.board, position);
    const scroller = scrollerRef.current;
    const node = scroller?.querySelector<HTMLElement>(`[data-board="${key}"]`);
    if (scroller && node && typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ left: node.offsetLeft - scroller.offsetLeft });
    }
  };

  return (
    <section ref={boardsRef} className="om-game-boards" aria-label={t('Leaderboards')}>
      <div className="om-game-boards-toolbar">
        {spreadColumns.length > 1 ? (
          <ChipRail className="om-game-boards-chips" role="group" aria-label={t('Jump to a leaderboard')}>
            {spreadColumns.map((column, index) => (
              <Button
                key={column.key}
                variant="plain"
                type="button"
                className="om-game-boards-subchip"
                data-board-chip={column.key}
                aria-pressed={(activeChip ?? spreadColumns[0]?.key) === column.key}
                onClick={() => jumpToColumn(column.key, index + 1)}
              >
                {column.label}
              </Button>
            ))}
          </ChipRail>
        ) : <span />}
        <div className="om-game-boards-region">
          <Select
            label={t('Trend region')}
            value={region}
            options={regionOptions}
            className="om-game-region-select"
            onCommit={next => {
              dismissGuide();
              const nextRegion = next as MarketTrendRegion;
              setManualRegion(nextRegion);
              reportLeaderboardRegionChange(nextRegion);
            }}
          />
        </div>
      </div>

      <div className="om-game-boards-spread">
        <div ref={scrollerRef} className="om-game-boards-scroll">
          {spreadColumns.map(column => column.kind === 'pulse' ? (
            <div key={column.key} className="om-game-boards-pulse" data-board={column.key} aria-label={column.label}>
            <MarketTrendBoardSection
              catalog={resolvedTrendBoard.catalog}
              status={effectiveTrendBoardStatus}
              games={games}
              externalGames={externalGames}
              trendsSnapshot={activeTrendsSnapshot}
              getTitle={getTitle}
              remixingGameId={remixingGameId}
              showEmptyFallback
              region={trendBoardRegion}
              onPreloadGameFeed={onPreloadGameFeed}
              onResetRegion={() => {
                setManualRegion('global');
                reportLeaderboardRegionChange('global');
              }}
              onOpenGame={(game, rank) => {
                dismissGuide();
                reportLeaderboardClick({ id: 'trend_board', data: 'live' }, rank, game);
                onOpen(game, { id: 'trend_board', data: 'live' });
              }}
              onRemixGame={onRemix
                ? (game, rank) => {
                    dismissGuide();
                    if (isExternalEmbedRemixBlocked(game.id)) return;
                    if (remixingGameId || remixPendingRef.current) return;
                    remixPendingRef.current = true;
                    reportLeaderboardRemix({ id: 'trend_board', data: 'live' }, rank, game);
                    onRemix(game);
                    if (typeof window !== 'undefined') {
                      if (remixCooldownTimerRef.current !== null) window.clearTimeout(remixCooldownTimerRef.current);
                      remixCooldownTimerRef.current = window.setTimeout(() => {
                        remixCooldownTimerRef.current = null;
                        remixPendingRef.current = false;
                      }, 700);
                    } else {
                      remixPendingRef.current = false;
                    }
                  }
                : undefined}
              onCreate={onCreateFromTrend
                ? (opportunity, rank) => {
                    dismissGuide();
                    triggerCreateGuarded(() => {
                      reportTrendBoardCreateClick(opportunity.mechanicId, rank);
                      onCreateFromTrend(opportunity);
                    });
                  }
                : undefined}
            />
            </div>
          ) : column.kind === 'opportunity' ? (
            <OpportunityPanel
              key={column.key}
              board={{ ...opportunityBoard, entries: opportunityBoard.entries.slice(0, SPREAD_ROWS) }}
              createsOriginal={Boolean(onCreateFromTrend)}
              guidedItemKey={guidedTarget?.boardId === opportunityBoard.id ? guidedTarget.itemKey : null}
              getTitle={getTitle}
              fallbackTemplateFor={fallbackTemplateFor}
              onOpenTemplate={(template, rank) => {
                dismissGuide();
                reportLeaderboardClick(opportunityBoard, rank, template);
                onOpen(template, { id: opportunityBoard.id, data: opportunityBoard.data });
              }}
              onCreate={handleSelectOpportunity}
            />
          ) : (
            <PlayableBoardPanel
              key={column.key}
              board={{ ...(column.board as GameLeaderboard), entries: spreadEntries((column.board as GameLeaderboard).entries, column.key === 'social' ? mergedH5Ids : undefined) }}
              title={column.label}
              getTitle={getTitle}
              remixingGameId={remixingGameId}
              guidedItemKey={guidedTarget?.boardId === column.key ? guidedTarget.itemKey : null}
              onPreloadGameFeed={onPreloadGameFeed}
              onOpen={entry => {
                const board = column.board as GameLeaderboard;
                dismissGuide();
                reportLeaderboardClick(board, entry.rank, entry.game);
                onOpen(entry.game, { id: board.id, data: board.data });
              }}
              onRemix={handleRemix ? entry => handleRemix(column.board as GameLeaderboard, entry) : undefined}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function PointingHandCue() {
  return (
    <span className="om-game-board-guide-hand" aria-hidden="true">
      <img src={guideHandUrl} alt="" width={31} height={40} decoding="async" />
    </span>
  );
}

function PlayableBoardPanel({
  board,
  title,
  getTitle,
  remixingGameId,
  guidedItemKey,
  controls,
  onPreloadGameFeed,
  onOpen,
  onRemix,
}: {
  board: GameLeaderboard;
  title: string;
  getTitle: (game: GameCard) => string;
  remixingGameId: string | null;
  guidedItemKey: string | null;
  controls?: ReactNode;
  onPreloadGameFeed?: () => void;
  onOpen: (entry: LeaderboardEntry) => void;
  onRemix?: (entry: LeaderboardEntry) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  // Exposure uses the shared rule: header at least half visible for one unbroken second, once per board per visit.
  useCardImpressions(ref, board.id, true, board.data, () => { reportLeaderboardShown(board); return true; }, 'data-leaderboard-id');

  return (
    <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={title}>
      <header ref={ref} className="om-game-board-header" data-leaderboard-id={board.id}>
        <div className="om-game-board-heading">
          <h3>
            <RiGamepadLine size={16} />
            <span>{title}</span>
          </h3>
        </div>
        {controls}
      </header>
      <ol className="om-game-board-list">
        {board.entries.map(entry => (
          <li key={entry.game.id}>
            <LeaderboardRow
              entry={entry}
              title={getTitle(entry.game)}
              remixing={remixingGameId === entry.game.id}
              remixBusy={Boolean(remixingGameId)}
              guided={guidedItemKey === entry.game.id}
              onPreloadGameFeed={onPreloadGameFeed}
              onOpen={() => onOpen(entry)}
              onRemix={onRemix ? () => onRemix(entry) : undefined}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

function LeaderboardRow({
  entry,
  title,
  remixing,
  remixBusy,
  guided,
  onPreloadGameFeed,
  onOpen,
  onRemix,
}: {
  entry: LeaderboardEntry;
  title: string;
  remixing: boolean;
  remixBusy: boolean;
  guided: boolean;
  onPreloadGameFeed?: () => void;
  onOpen: () => void;
  onRemix?: () => void;
}) {
  const { t, locale } = useI18n();
  const externalMeta = getExternalPlayableMetaById(entry.game.id);
  const isExternal = Boolean(externalMeta || entry.game.external);
  const genreCover = genreCovers[entry.game.genre];
  const fallbackCover = isExternal ? null : genreCover;
  const resolvedCover = isExternal && entry.game.cover === genreCover ? null : coverUrl(entry.game);
  const directRemoteCover =
    externalMeta && isAllowedExternalCoverUrl(externalMeta.coverUrl, externalMeta.provider)
      ? externalMeta.coverUrl
      : resolvedCover && /^https:\/\//i.test(resolvedCover)
        ? resolvedCover
        : null;
  const coverKey = directRemoteCover ?? resolvedCover;
  const { directDegraded, proxyDegraded } = useExternalCoverOriginHealth(directRemoteCover);
  const proxyCover =
    externalMeta && isAllowedExternalCoverUrl(externalMeta.coverUrl, externalMeta.provider)
      ? externalCoverProxyUrl(entry.game.id)
      : null;
  const coverCandidates = useMemo(() => {
    const list: string[] = [];
    if (directRemoteCover && !directDegraded) list.push(directRemoteCover);
    if (proxyCover && !proxyDegraded) list.push(proxyCover);
    if (!directRemoteCover && !proxyCover && resolvedCover) list.push(resolvedCover);
    if (fallbackCover && !list.includes(fallbackCover)) list.push(fallbackCover);
    return list;
  }, [directDegraded, directRemoteCover, fallbackCover, proxyCover, proxyDegraded, resolvedCover]);
  const [coverFailures, setCoverFailures] = useState<{ key: string | null; failed: string[] }>({
    key: coverKey,
    failed: [],
  });
  const failedCovers = coverFailures.key === coverKey ? coverFailures.failed : [];
  const cover = coverCandidates.find(candidate => !failedCovers.includes(candidate)) ?? null;
  const isRemoteCover = Boolean(cover && directRemoteCover && cover === directRemoteCover);
  const isProxyCover = Boolean(cover && proxyCover && cover === proxyCover);
  const eagerThumb = entry.rank <= 6;
  const highPriorityThumb = entry.rank <= 3;
  const metric = formatMetric(entry.metric, locale, t, entry.trendMeta);
  const remixBlocked = isExternalEmbedRemixBlocked(entry.game.id);
  const subtitle = entry.trendMeta
    ? t(genreLabels[entry.game.genre] ?? entry.game.genre)
    : externalMeta
      ? externalMeta.providerLabel
      : leaderboardAuthor(entry.game).handle;
  const intent = useTrialPlayIntent(onPreloadGameFeed);

  return (
    <div
      className="om-game-board-row"
      data-top={entry.rank <= 3 || undefined}
      data-guided-row={guided || undefined}
      data-game-id={entry.game.id}
      data-provider={externalMeta?.provider}
      {...intent.bind(entry.game)}
    >
      <Button
        variant="plain"
        type="button"
        className="om-game-board-main"
        aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${t('Play {title}', { title })} · ${metric}`}
        onClick={onOpen}
      >
        <span className="om-game-board-rank" data-rank={entry.rank} aria-hidden="true">{entry.rank}</span>
        <span className="om-game-board-thumb" aria-hidden="true">
          {cover ? (
            <img
              src={cover}
              alt=""
              width={48}
              height={48}
              loading={eagerThumb ? 'eager' : 'lazy'}
              fetchPriority={highPriorityThumb ? 'high' : undefined}
              decoding="async"
              referrerPolicy={isRemoteCover ? 'no-referrer' : undefined}
              onLoad={() => {
                if (isRemoteCover) reportExternalCoverOriginSuccess(directRemoteCover, 'direct');
                else if (isProxyCover) reportExternalCoverOriginSuccess(directRemoteCover, 'proxy');
              }}
              onError={() => {
                if (isRemoteCover) reportExternalCoverOriginFailure(directRemoteCover, 'direct');
                else if (isProxyCover) reportExternalCoverOriginFailure(directRemoteCover, 'proxy');
                if (cover) {
                  setCoverFailures(prev => {
                    const base = prev.key === coverKey ? prev.failed : [];
                    return base.includes(cover) ? prev : { key: coverKey, failed: [...base, cover] };
                  });
                }
              }}
            />
          ) : isExternal ? <span className="om-game-board-thumb-placeholder" /> : null}
        </span>
        <span className="om-game-board-name">
          <strong>{title}</strong>
          <span className="om-game-board-meta" aria-hidden="true">
            <span className="om-game-board-metric" title={metric}>{metric}</span>
            <span title={subtitle}>{subtitle}</span>
          </span>
        </span>
      </Button>
      {remixBlocked ? (
        <span className="om-game-board-action-wrap">
          <Button
            variant="plain"
            type="button"
            className="om-game-board-action"
            data-action="play"
            data-guided={guided || undefined}
            title={t('Play {title}', { title })}
            aria-label={t('Play {title}', { title })}
            onClick={onOpen}
          >
            <span>{t('Play', {}, 'game')}</span>
          </Button>
          {guided && <PointingHandCue />}
        </span>
      ) : onRemix && !entry.game.multiplayer && (
        <span className="om-game-board-action-wrap">
          <Button
            variant="plain"
            type="button"
            className="om-game-board-action"
            data-action="remix"
            data-composer-source
            aria-busy={remixing || undefined}
            data-guided={guided || undefined}
            disabled={remixBusy}
            title={`${t('Remix', undefined, 'game')}: ${title}`}
            aria-label={`${t('Remix', undefined, 'game')}: ${title}`}
            onClick={onRemix}
          >
            <span>{t('Remix', undefined, 'game')}</span>
          </Button>
          {guided && <PointingHandCue />}
        </span>
      )}
    </div>
  );
}

function OpportunityPanel({
  board,
  createsOriginal,
  guidedItemKey,
  getTitle,
  fallbackTemplateFor,
  onOpenTemplate,
  onCreate,
}: {
  board: OpportunityLeaderboard;
  createsOriginal: boolean;
  guidedItemKey: string | null;
  getTitle: (game: GameCard) => string;
  fallbackTemplateFor: (entry: OpportunityEntry) => GameCard | null;
  onOpenTemplate: (template: GameCard, rank: number) => void;
  onCreate: (entry: OpportunityEntry) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLElement>(null);
  useCardImpressions(ref, board.id, true, board.data, () => { reportLeaderboardShown(board); return true; }, 'data-leaderboard-id');

  return (
    <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={t('Blue-ocean opportunities')}>
      <header ref={ref} className="om-game-board-header" data-leaderboard-id={board.id}>
        <div className="om-game-board-heading">
          <h3>
            <RiFlashlightLine size={16} />
            <span>{t('Blue-ocean opportunities')}</span>
          </h3>
        </div>
      </header>
      <ol className="om-game-board-list">
        {board.entries.map(entry => {
          const descriptor = MECHANIC_DESCRIPTORS[entry.mechanicId];
          if (!descriptor) return null;
          const title = t(descriptor.title);
          const cover = descriptor.coverKind.kind === 'genre'
            ? genreCovers[descriptor.coverKind.key]
            : settingCovers[descriptor.coverKind.key];
          const keywords = entry.seoKeywords.slice(0, 2).join(' · ')
            || t(genreLabels[entry.gameGenre] ?? entry.gameGenre);
          const ctaLabel = createsOriginal ? t('Create a game') : t('Play', {}, 'game');
          const exampleTemplate = createsOriginal ? fallbackTemplateFor(entry) : null;
          return (
            <li key={entry.mechanicId}>
              <div
                className="om-game-board-row"
                data-top={entry.rank <= 3 || undefined}
                data-guided-row={guidedItemKey === entry.mechanicId || undefined}
                data-opportunity={entry.mechanicId}
              >
                <Button
                  variant="plain"
                  type="button"
                  className="om-game-board-main"
                  aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${title}`}
                  onClick={() => onCreate(entry)}
                >
                  <span className="om-game-board-rank" data-rank={entry.rank} aria-hidden="true">{entry.rank}</span>
                  <span className="om-game-board-thumb" aria-hidden="true">
                    {cover && <img src={cover} alt="" width={48} height={48} loading={entry.rank <= 6 ? 'eager' : 'lazy'} decoding="async" />}
                  </span>
                  <span className="om-game-board-name">
                    <span className="om-game-opp-title-line">
                      <strong>{title}</strong>
                      <span className="om-game-opp-badge" data-crowding={entry.crowdingLevel}>
                        {entry.crowdingLevel === 'balanced'
                          ? t('Balanced', {}, 'game-opportunity')
                          : t(CROWDING_LABELS[entry.crowdingLevel])}
                      </span>
                    </span>
                    <span className="om-game-board-meta" aria-hidden="true">
                      <span title={keywords}>{keywords}</span>
                    </span>
                  </span>
                </Button>
                <span className="om-game-board-action-wrap">
                  {exampleTemplate && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-game-board-secondary-action"
                      title={t('Play {title}', { title: getTitle(exampleTemplate) })}
                      aria-label={t('Play {title}', { title: getTitle(exampleTemplate) })}
                      onClick={() => onOpenTemplate(exampleTemplate, entry.rank)}
                    >
                      <RiPlayFill size={12} />
                      <span>{t('Try example')}</span>
                    </Button>
                  )}
                  <Button
                    variant="plain"
                    type="button"
                    className="om-game-board-action"
                    data-action={createsOriginal ? 'create' : 'play'}
                    data-guided={guidedItemKey === entry.mechanicId || undefined}
                    title={`${ctaLabel}: ${title}`}
                    aria-label={`${ctaLabel}: ${title}`}
                    onClick={() => onCreate(entry)}
                  >
                    <span>{ctaLabel}</span>
                  </Button>
                  {guidedItemKey === entry.mechanicId && <PointingHandCue />}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function formatMetric(
  metric: LeaderboardEntry['metric'],
  locale: string,
  t: (key: string, values?: Record<string, string | number>) => string,
  trendMeta?: LeaderboardEntry['trendMeta'],
) {
  switch (metric.unit) {
    case 'h5_source': return t(genreLabels[metric.value as keyof typeof genreLabels] ?? String(metric.value));
    case 'trend_heat':
      return trendMeta
        ? t(MECHANIC_DESCRIPTORS[trendMeta.mechanicId]?.title ?? trendMeta.mechanicId)
        : t('Trending');
    case 'opportunity_gap': return t('Opportunity {value}', { value: metric.value });
    case 'genre': return t('Portrait · {genre}', { genre: t(genreLabels[metric.value as keyof typeof genreLabels] ?? String(metric.value)) });
    case 'date': {
      const time = gameTimestamp(metric.value);
      if (time === null) return '';
      return t('Added {date}', { date: new Date(time).toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }) });
    }
    case 'views': return t('{value} views', { value: formatPlays(Number(metric.value), locale) });
    case 'chart_rank': return t('Chart #{value}', { value: metric.value });
    case 'remixers': return t('{value} remixers', { value: formatPlays(Number(metric.value), locale) });
    case 'remixes': return t('{value} remixes', { value: formatPlays(Number(metric.value), locale) });
  }
}
