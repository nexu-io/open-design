import { useTrialPlayIntent } from './useTrialPlayIntent';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { sanitizeSnakeEnum } from '../../../../tracking/v2/contract.ts';
import { Popover } from '../../components/ui/Popover';
import { useI18n } from '../../i18n/I18n';
import { newTrackingId } from '../reporting';
import { trackV2ElementClicked, trackV2SearchFinished } from '../trackingV2';
import { useCardImpressions } from '../useTemplateImpressions';
import { coverUrl, formatPlays } from './gameCatalogRuntime';
import { MECHANIC_DESCRIPTORS, type MarketTrendsSnapshot } from './gameMarketTrends';
import { isReportableGameSearchQuery, reportTrendBoardShown } from './gameTracking';
import {
  buildExternalPlayableLookup,
  DEFAULT_TREND_BOARD_PAGE_SIZE,
  filterAndPaginateTrendBoard,
  findRelatedTemplatesForTrendItem,
  formatTrendPlatformLabel,
  getTrendBoardDnaLabels,
  getTrendBoardMonetization,
  matchPlayableExternalGame,
  resolveTrendBoardMechanicId,
  shouldShowNewBadge,
  TREND_BOARD_COMPLEXITY_LABELS,
  TREND_BOARD_COMPLEXITY_OPTIONS,
  TREND_BOARD_GENRE_LABELS,
  TREND_BOARD_MONETIZATION_LABELS,
  TREND_BOARD_MONETIZATION_OPTIONS,
  TREND_BOARD_SORT_LABELS,
  TREND_BOARD_SORTS,
  trendBoardItemToOpportunity,
  type ProductTrendBoardCatalog,
  type ProductTrendBoardItem,
  type TrendBoardComplexityFilter,
  type TrendBoardLoadStatus,
  type TrendBoardMonetizationFilter,
  type TrendBoardRegionFilter,
  type TrendBoardSortId,
} from './gameTrendBoard';
import type { OpportunitySelection } from './GameLeaderboards';
import './marketTrendBoard.css';
import { RiArrowDownSLine, RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine, RiFilter3Line, RiFireLine, RiPlayFill, RiSearchLine } from 'open-design-ui/icons';

interface MarketTrendBoardSectionProps {
  catalog: ProductTrendBoardCatalog;
  status: TrendBoardLoadStatus;
  games: readonly GameCard[];
  externalGames?: readonly GameCard[];
  trendsSnapshot: MarketTrendsSnapshot;
  getTitle: (game: GameCard) => string;
  onOpenGame: (game: GameCard, rank: number) => void;
  onRemixGame?: (game: GameCard, rank: number) => void;
  onCreate?: (opportunity: OpportunitySelection, rank: number) => void;
  onPreloadGameFeed?: () => void;
  remixingGameId?: string | null;
  pageSize?: number;
  showEmptyFallback?: boolean;
  region: TrendBoardRegionFilter;
  onResetRegion?: () => void;
}

const DEFAULT_COMPLEXITY: TrendBoardComplexityFilter = 'buildable';

function synthesizeTrendReason(
  item: ProductTrendBoardItem,
  locale: string,
  t: (key: string, values?: Record<string, string | number>) => string,
): string {
  // Upstream `trendReason` is currently authored in Simplified Chinese; normalize insider wording
  // for zh-CN and build a clean localized summary from structured fields for all other locales.
  if (locale === 'zh-CN' && item.trendReason) {
    return item.trendReason.replace(/共振/g, '同时上榜');
  }
  const parts: string[] = [];
  if (item.rankDelta7d !== null && item.rankDelta7d > 0) {
    parts.push(t('Up {value} ranks in 7d', { value: item.rankDelta7d }));
  } else if (item.rankDelta7d !== null && item.rankDelta7d < 0) {
    parts.push(t('Down {value} ranks in 7d', { value: Math.abs(item.rankDelta7d) }));
  } else if (item.isNewEntry) {
    parts.push(t('New chart entry'));
  }
  if (item.platforms.length >= 2) {
    parts.push(t('Trending on {count} platforms', { count: item.platforms.length }));
  }
  return parts.join(' · ');
}

export function MarketTrendBoardSection({
  catalog,
  status,
  games,
  externalGames,
  trendsSnapshot,
  getTitle,
  onOpenGame,
  onRemixGame,
  onCreate,
  onPreloadGameFeed,
  remixingGameId = null,
  pageSize = DEFAULT_TREND_BOARD_PAGE_SIZE,
  showEmptyFallback = false,
  region,
  onResetRegion,
}: MarketTrendBoardSectionProps) {
  const { t, locale } = useI18n();
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [sort, setSort] = useState<TrendBoardSortId>('momentum');
  const [monetization, setMonetization] = useState<TrendBoardMonetizationFilter>('all');
  const [complexity, setComplexity] = useState<TrendBoardComplexityFilter>(DEFAULT_COMPLEXITY);
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(1);

  const filterKey = `${sort}|${monetization}|${complexity}|${region}|${query}`;
  const prevFilterKeyRef = useRef(filterKey);
  const effectivePage = prevFilterKeyRef.current === filterKey ? page : 1;
  useEffect(() => {
    if (prevFilterKeyRef.current !== filterKey) {
      prevFilterKeyRef.current = filterKey;
      setPage(1);
    }
  }, [filterKey]);

  const complexityLabel = (option: TrendBoardComplexityFilter) =>
    option === 'light' || option === 'medium' || option === 'heavy'
      ? t(TREND_BOARD_COMPLEXITY_LABELS[option], {}, 'game-scope')
      : t(TREND_BOARD_COMPLEXITY_LABELS[option]);

  const hasItems = catalog.items.some(item => Boolean(item.iconUrl));
  useCardImpressions(
    headerRef,
    'trend_board',
    hasItems,
    'live',
    () => {
      reportTrendBoardShown();
      return true;
    },
    'data-leaderboard-id',
  );

  const pageData = useMemo(
    () => filterAndPaginateTrendBoard(catalog.items, {
      sort,
      tier: 'all',
      region,
      monetization,
      complexity,
      query,
      page: effectivePage,
      pageSize,
    }),
    [catalog.items, complexity, effectivePage, monetization, pageSize, query, region, sort],
  );

  const externalLookup = useMemo(
    () => buildExternalPlayableLookup(externalGames ?? []),
    [externalGames],
  );

  const activeAdvancedFilterCount =
    (complexity !== DEFAULT_COMPLEXITY ? 1 : 0)
    + (monetization !== 'all' ? 1 : 0);

  const hasAnyNonDefaultFilter =
    activeAdvancedFilterCount > 0
    || sort !== 'momentum'
    || query.trim().length > 0
    || region !== 'all';

  const lastReportedSearchRef = useRef<string | null>(null);
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      lastReportedSearchRef.current = null;
      return;
    }
    if (!isReportableGameSearchQuery(trimmed)) return;
    const key = `${region}:${complexity}:${monetization}:${trimmed.toLowerCase()}`;
    if (lastReportedSearchRef.current === key) return;
    const timer = window.setTimeout(() => {
      lastReportedSearchRef.current = key;
      trackV2SearchFinished(
        {
          search_id: newTrackingId(),
          search_scope: 'community',
          query_text: trimmed,
          result_count: pageData.filteredCount,
          duration_ms: 0,
        },
        { studio: 'game', workType: 'game' },
      );
    }, 500);
    return () => window.clearTimeout(timer);
  }, [complexity, monetization, pageData.filteredCount, query, region]);

  const resetFilters = () => {
    trackV2ElementClicked(
      { page: 'studio', area: 'trend_board', element: 'filter_clear' },
      { studio: 'game', workType: 'game' },
    );
    setSort('momentum');
    setMonetization('all');
    setComplexity(DEFAULT_COMPLEXITY);
    setQuery('');
    setExpandedId(null);
    if (region !== 'all') onResetRegion?.();
  };

  const goToPage = (nextPage: number) => {
    trackV2ElementClicked(
      {
        page: 'studio',
        area: 'trend_board',
        element: 'load_more',
        option_value: nextPage > effectivePage ? 'next' : 'prev',
      },
      { studio: 'game', workType: 'game' },
    );
    setPage(nextPage);
    setExpandedId(null);
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const visibleSorts = useMemo(
    () => TREND_BOARD_SORTS.filter(id => id === 'momentum' || id === sort || pageData.sortCounts[id] > 0),
    [pageData.sortCounts, sort],
  );

  if (status === 'loading' && !hasItems) {
    return (
      <section
        className="om-trend-board"
        aria-label={t('Market pulse')}
        aria-busy="true"
        data-board="trend_board"
        data-trend-board-status="loading"
      >
        <div className="om-trend-board-head">
          <div className="om-trend-board-title-group">
            <h3 className="om-trend-board-title">
              <RiFireLine size={16} />
              <span>{t('Market pulse')}</span>
            </h3>
          </div>
        </div>
        <div className="om-trend-board-grid" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="om-trend-board-skeleton-row" />
          ))}
        </div>
      </section>
    );
  }

  if (!hasItems) {
    if (!showEmptyFallback) return null;
    return (
      <section
        id="om-live-trend-board"
        className="om-trend-board"
        aria-label={t('Market pulse')}
        data-board="trend_board"
        data-trend-board-status={status}
      >
        <div className="om-trend-board-empty" role="status">
          <span>{t('Live trend board is unavailable offline.')}</span>
        </div>
      </section>
    );
  }

  return (
    <section
      id="om-live-trend-board"
      ref={sectionRef}
      className="om-trend-board"
      aria-label={t('Market pulse')}
      data-board="trend_board"
      data-data="live"
      data-trend-board-status={status}
    >
      <header ref={headerRef} className="om-trend-board-head" data-leaderboard-id="trend_board">
        <div className="om-trend-board-title-group">
          <div className="om-trend-board-title-row">
            <h3 className="om-trend-board-title">
              <RiFireLine size={16} />
              <span>{t('Market pulse')}</span>
            </h3>
          </div>
        </div>

        <div className="om-trend-board-actions">
          <Input
            size="default"
            type="search"
            data-panel-search-input
            className="om-trend-board-search"
            prefix={<RiSearchLine size={14} className="text-text-muted" />}
            suffix={query ? (
              <Button
                variant="plain"
                type="button"
                className="om-trend-board-search-clear"
                aria-label={t('Clear')}
                onClick={() => setQuery('')}
              >
                <RiCloseLine size={12} />
              </Button>
            ) : undefined}
            value={query}
            placeholder={t('Search games, platforms, or genres')}
            aria-label={t('Search trend board')}
            onChange={event => setQuery(event.target.value)}
          />

          <Popover
            open={filterOpen}
            onOpenChange={setFilterOpen}
            side="bottom"
            align="end"
            initialFocus={false}
            aria-label={t('Filter trend board')}
            className="om-trend-board-filter-popover"
            trigger={
              <Button
                variant="plain"
                type="button"
                className="om-trend-board-filter-trigger"
                data-active={activeAdvancedFilterCount > 0 || filterOpen || undefined}
                aria-label={t('Filters')}
              >
                <RiFilter3Line size={14} />
                <span>{t('Filters')}</span>
                {activeAdvancedFilterCount > 0 && (
                  <span className="om-trend-board-filter-badge">{activeAdvancedFilterCount}</span>
                )}
              </Button>
            }
          >
            <div className="om-trend-board-filter-panel">
              <div className="om-trend-board-filter-group">
                <span className="om-trend-board-filter-label">{t('Build scope')}</span>
                <div className="om-trend-board-filter-options" role="group" aria-label={t('Build scope')}>
                  {TREND_BOARD_COMPLEXITY_OPTIONS.map(option => {
                    const count = pageData.complexityCounts[option];
                    const selected = complexity === option;
                    return (
                      <Button
                        key={option}
                        variant="plain"
                        type="button"
                        className="om-trend-board-filter-option"
                        aria-pressed={selected}
                        data-complexity-option={option}
                        onClick={() => {
                          if (complexity !== option) {
                            trackV2ElementClicked(
                              {
                                page: 'studio',
                                area: 'trend_board',
                                element: 'filter',
                                option_value: sanitizeSnakeEnum(`complexity_${option}`),
                              },
                              { studio: 'game', workType: 'game' },
                            );
                          }
                          setComplexity(option);
                        }}
                      >
                        <span>{complexityLabel(option)}</span>
                        <span className="om-trend-board-option-count">{formatPlays(count, locale)}</span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              <div className="om-trend-board-filter-group">
                <span className="om-trend-board-filter-label">{t('Monetization')}</span>
                <div className="om-trend-board-filter-options" role="group" aria-label={t('Monetization')}>
                  {TREND_BOARD_MONETIZATION_OPTIONS.map(option => {
                    const count = pageData.monetizationCounts[option];
                    const selected = monetization === option;
                    if (option !== 'all' && count === 0 && !selected) return null;
                    return (
                      <Button
                        key={option}
                        variant="plain"
                        type="button"
                        className="om-trend-board-filter-option"
                        aria-pressed={selected}
                        data-monetization-option={option}
                        onClick={() => {
                          if (monetization !== option) {
                            trackV2ElementClicked(
                              {
                                page: 'studio',
                                area: 'trend_board',
                                element: 'filter',
                                option_value: sanitizeSnakeEnum(`monetization_${option}`),
                              },
                              { studio: 'game', workType: 'game' },
                            );
                          }
                          setMonetization(option);
                        }}
                      >
                        <span>{t(TREND_BOARD_MONETIZATION_LABELS[option])}</span>
                        <span className="om-trend-board-option-count">{formatPlays(count, locale)}</span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              {activeAdvancedFilterCount > 0 && (
                <div className="om-trend-board-filter-footer">
                  <Button
                    variant="plain"
                    type="button"
                    className="om-trend-board-reset-inline"
                    onClick={() => {
                      trackV2ElementClicked(
                        { page: 'studio', area: 'trend_board', element: 'filter_clear' },
                        { studio: 'game', workType: 'game' },
                      );
                      setComplexity(DEFAULT_COMPLEXITY);
                      setMonetization('all');
                    }}
                  >
                    {t('Reset filters')}
                  </Button>
                </div>
              )}
            </div>
          </Popover>
        </div>
      </header>

      <div className="om-trend-board-controls">
        <div className="om-trend-board-sorts" role="group" aria-label={t('Sort trend board')}>
          {visibleSorts.map(sortId => {
            const activeSort = sort === sortId;
            return (
              <Button
                key={sortId}
                variant="plain"
                type="button"
                className="om-trend-board-sort-pill"
                aria-pressed={activeSort}
                data-sort-id={sortId}
                onClick={() => {
                  if (sort !== sortId) {
                    trackV2ElementClicked(
                      {
                        page: 'studio',
                        area: 'trend_board',
                        element: 'sort',
                        option_value: sanitizeSnakeEnum(sortId),
                      },
                      { studio: 'game', workType: 'game' },
                    );
                  }
                  setSort(sortId);
                  setExpandedId(null);
                }}
              >
                <span>{t(TREND_BOARD_SORT_LABELS[sortId])}</span>
              </Button>
            );
          })}
        </div>

        {(complexity !== DEFAULT_COMPLEXITY || monetization !== 'all') && (
          <div className="om-trend-board-active-chips" aria-label={t('Selected filters')}>
            {complexity !== DEFAULT_COMPLEXITY && (
              <Button
                variant="plain"
                type="button"
                className="om-trend-board-active-chip"
                onClick={() => {
                  trackV2ElementClicked(
                    { page: 'studio', area: 'trend_board', element: 'filter_clear', option_value: 'complexity' },
                    { studio: 'game', workType: 'game' },
                  );
                  setComplexity(DEFAULT_COMPLEXITY);
                }}
              >
                <span>{complexityLabel(complexity)}</span>
                <RiCloseLine size={11} />
              </Button>
            )}
            {monetization !== 'all' && (
              <Button
                variant="plain"
                type="button"
                className="om-trend-board-active-chip"
                onClick={() => {
                  trackV2ElementClicked(
                    { page: 'studio', area: 'trend_board', element: 'filter_clear', option_value: 'monetization' },
                    { studio: 'game', workType: 'game' },
                  );
                  setMonetization('all');
                }}
              >
                <span>{t(TREND_BOARD_MONETIZATION_LABELS[monetization])}</span>
                <RiCloseLine size={11} />
              </Button>
            )}
          </div>
        )}
      </div>

      {pageData.items.length === 0 ? (
        <div className="om-trend-board-empty" role="status">
          <span>{t('No games match the current filters.')}</span>
          {hasAnyNonDefaultFilter && (
            <Button
              variant="plain"
              type="button"
              className="om-trend-board-reset"
              onClick={resetFilters}
            >
              {t('Reset filters')}
            </Button>
          )}
        </div>
      ) : (
        <ol className="om-trend-board-grid">
          {pageData.items.map(({ rank, viewRank, item }, index) => {
            const matchedExternal = matchPlayableExternalGame(item, externalLookup);
            const isExpanded = expandedId === item.canonicalId;
            const relatedTemplates = isExpanded
              ? findRelatedTemplatesForTrendItem(item, games, trendsSnapshot, 3)
              : [];
            return (
              <li key={item.canonicalId} className="om-trend-board-cell" data-expanded={isExpanded || undefined}>
                <TrendBoardRow
                  rank={rank}
                  displayRank={viewRank}
                  item={item}
                  sort={sort}
                  eager={pageData.page === 1 && index < 6}
                  expanded={isExpanded}
                  matchedExternal={matchedExternal}
                  relatedTemplates={relatedTemplates}
                  getTitle={getTitle}
                  remixingGameId={remixingGameId}
                  onToggleExpand={() => {
                    const willExpand = expandedId !== item.canonicalId;
                    if (willExpand) {
                      trackV2ElementClicked(
                        {
                          page: 'studio',
                          area: 'trend_board',
                          element: 'open_detail',
                          position: viewRank,
                          option_value: sanitizeSnakeEnum(resolveTrendBoardMechanicId(item)),
                        },
                        { studio: 'game', workType: 'game' },
                      );
                    }
                    setExpandedId(prev => (prev === item.canonicalId ? null : item.canonicalId));
                  }}
                  onPlayExternal={matchedExternal ? () => onOpenGame(matchedExternal, rank) : undefined}
                  onPlayTemplate={template => onOpenGame(template, rank)}
                  onRemixTemplate={onRemixGame ? template => onRemixGame(template, rank) : undefined}
                  onPreloadGameFeed={onPreloadGameFeed}
                  onCreate={onCreate
                    ? () => onCreate(trendBoardItemToOpportunity(item, locale), rank)
                    : undefined}
                />
              </li>
            );
          })}
        </ol>
      )}

      {pageData.totalPages > 1 && (
        <footer className="om-trend-board-footer">
          <nav className="om-trend-board-pager" aria-label={t('Trend board pagination')}>
            <Button
              variant="plain"
              type="button"
              className="om-trend-board-page-btn"
              data-pager="prev"
              disabled={pageData.page <= 1}
              onClick={() => goToPage(pageData.page - 1)}
            >
              <RiArrowLeftSLine size={14} />
              <span>{t('Previous', {}, 'trend-board')}</span>
            </Button>
            <span className="om-trend-board-page-label">
              {t('Page {page} of {total}', { page: pageData.page, total: pageData.totalPages })}
            </span>
            <Button
              variant="plain"
              type="button"
              className="om-trend-board-page-btn"
              data-pager="next"
              disabled={pageData.page >= pageData.totalPages}
              onClick={() => goToPage(pageData.page + 1)}
            >
              <span>{t('Next', {}, 'trend-board')}</span>
              <RiArrowRightSLine size={14} />
            </Button>
          </nav>
        </footer>
      )}
    </section>
  );
}

function TrendBoardRow({
  rank,
  displayRank,
  item,
  sort,
  eager,
  expanded,
  matchedExternal,
  relatedTemplates,
  getTitle,
  remixingGameId,
  onToggleExpand,
  onPlayExternal,
  onPlayTemplate,
  onRemixTemplate,
  onPreloadGameFeed,
  onCreate,
}: {
  rank: number;
  displayRank: number;
  item: ProductTrendBoardItem;
  sort: TrendBoardSortId;
  eager: boolean;
  expanded: boolean;
  matchedExternal: GameCard | null;
  relatedTemplates: readonly GameCard[];
  getTitle: (game: GameCard) => string;
  remixingGameId: string | null;
  onToggleExpand: () => void;
  onPlayExternal?: () => void;
  onPlayTemplate: (game: GameCard) => void;
  onRemixTemplate?: (game: GameCard) => void;
  onPreloadGameFeed?: () => void;
  onCreate?: () => void;
}) {
  const { t, locale } = useI18n();
  const [failedIconUrl, setFailedIconUrl] = useState<string | null>(null);
  const intent = useTrialPlayIntent(onPreloadGameFeed);
  const showIcon = Boolean(item.iconUrl && failedIconUrl !== item.iconUrl);
  const mechanicId = resolveTrendBoardMechanicId(item);
  const genreLabel = t(TREND_BOARD_GENRE_LABELS[mechanicId] ?? MECHANIC_DESCRIPTORS[mechanicId]?.title ?? mechanicId);
  const platformLabel = formatTrendPlatformLabel(item.primaryPlatform);
  const extraPlatformCount = Math.max(0, item.platforms.length - 1);
  const monetization = getTrendBoardMonetization(item);
  const showNew = shouldShowNewBadge(item, displayRank, sort);
  const monogram = item.title.trim().charAt(0).toUpperCase() || '?';

  const dnaLabels = expanded ? getTrendBoardDnaLabels(item) : [];
  const reasonText = expanded ? synthesizeTrendReason(item, locale, t) : '';

  return (
    <div className="om-trend-board-entry" data-expanded={expanded || undefined}>
      <div
        className="om-trend-board-row"
        data-trend-item={item.canonicalId}
        data-top={displayRank <= 3 || undefined}
      >
        <Button
          variant="plain"
          type="button"
          className="om-trend-board-row-main"
          aria-expanded={expanded}
          aria-label={`${t('Rank {rank}', { rank: displayRank })} · ${item.title} · ${genreLabel}`}
          onClick={onToggleExpand}
        >
          <span className="om-trend-board-rank-col" aria-hidden="true">
            <span className="om-game-board-rank" data-rank={displayRank}>
              {displayRank}
            </span>
            {item.rankDelta7d !== null && item.rankDelta7d > 0 ? (
              <span className="om-trend-board-delta" data-kind="up">
                ▲{item.rankDelta7d}
              </span>
            ) : item.rankDelta7d !== null && item.rankDelta7d < 0 ? (
              <span className="om-trend-board-delta" data-kind="down">
                ▼{Math.abs(item.rankDelta7d)}
              </span>
            ) : showNew ? (
              <span className="om-trend-board-delta" data-kind="new">
                {t('New')}
              </span>
            ) : null}
          </span>

          <span className="om-trend-board-thumb" aria-hidden="true">
            {showIcon ? (
              <img
                src={item.iconUrl!}
                alt=""
                width={48}
                height={48}
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setFailedIconUrl(item.iconUrl)}
              />
            ) : (
              <span>{monogram}</span>
            )}
          </span>

          <span className="om-trend-board-info">
            <span className="om-trend-board-name-line">
              <strong className="om-trend-board-name" title={item.title}>
                {item.title}
              </strong>
              <RiArrowDownSLine size={14} className="om-trend-board-chevron" />
            </span>
            <span className="om-trend-board-meta">
              <span className="om-trend-board-pill">{genreLabel}</span>
              {monetization && (
                <span className="om-trend-board-pill" data-monetization={monetization}>
                  {t(TREND_BOARD_MONETIZATION_LABELS[monetization])}
                </span>
              )}
              <span className="om-trend-board-meta-text">
                {extraPlatformCount > 0 ? `${platformLabel} +${extraPlatformCount}` : platformLabel}
              </span>
            </span>
          </span>
        </Button>

        <div className="om-trend-board-row-actions">
          {matchedExternal && onPlayExternal && (
            <Button
              variant="plain"
              type="button"
              className="om-trend-board-play"
              data-action="play"
              title={t('Play {title}', { title: item.title })}
              aria-label={t('Play {title}', { title: item.title })}
              {...intent.bind(matchedExternal)}
              onClick={onPlayExternal}
            >
              <RiPlayFill size={12} />
              <span>{t('Play', {}, 'game')}</span>
            </Button>
          )}
          {onCreate && (
            <Button
              variant="plain"
              type="button"
              className="om-trend-board-cta"
              data-action="create"
              data-composer-source
              title={`${t('Create a game')}: ${genreLabel}`}
              aria-label={`${t('Rank {rank}', { rank: displayRank })} · ${t('Create a game')}: ${genreLabel} (${item.title})`}
              onClick={onCreate}
            >
              <span>{t('Create a game')}</span>
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="om-trend-board-detail" data-trend-detail={item.canonicalId}>
          {reasonText && <p className="om-trend-board-reason">{reasonText}</p>}

          <div className="om-trend-board-detail-block">
            <span className="om-trend-board-detail-label">{t('Platforms & gameplay')}</span>
            <div className="om-trend-board-tag-list">
              {item.platforms.map(plat => (
                <span key={plat} className="om-trend-board-detail-chip" data-kind="platform">
                  {formatTrendPlatformLabel(plat)}
                </span>
              ))}
              {dnaLabels.map(label => (
                <span key={label} className="om-trend-board-detail-chip">
                  {t(label)}
                </span>
              ))}
            </div>
          </div>

          {relatedTemplates.length > 0 && (
            <div className="om-trend-board-related">
              <span className="om-trend-board-detail-label">{t('Related playable templates')}</span>
              <div className="om-trend-board-related-list">
                {relatedTemplates.map(template => {
                  const templateTitle = getTitle(template);
                  const templateCover = coverUrl(template);
                  const busy = remixingGameId === template.id;
                  return (
                    <div key={template.id} className="om-trend-board-related-card">
                      <Button
                        variant="plain"
                        type="button"
                        className="om-trend-board-related-open"
                        {...intent.bind(template)}
                        onClick={() => onPlayTemplate(template)}
                      >
                        <span className="om-trend-board-related-thumb" aria-hidden="true">
                          {templateCover && <img src={templateCover} alt="" width={28} height={28} loading="lazy" decoding="async" />}
                        </span>
                        <span className="om-trend-board-related-title">{templateTitle}</span>
                      </Button>
                      {onRemixTemplate && !template.multiplayer && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-trend-board-related-remix"
                          disabled={Boolean(remixingGameId)}
                          aria-busy={busy || undefined}
                          onClick={() => onRemixTemplate(template)}
                        >
                          {t('Remix', undefined, 'game')}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
