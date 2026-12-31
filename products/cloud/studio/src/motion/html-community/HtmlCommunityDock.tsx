import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type WheelEvent,
} from 'react';
import {
  HTML_COMMUNITY_CATEGORY_META,
  type HtmlCommunityCategory,
  type HtmlCommunitySortMode,
} from '../../../../shared/html-community';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../../components/ui/Menu';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiAddLine, RiApps2Line, RiArrowDownSLine, RiArrowLeftSLine, RiArrowRightSLine, RiArrowUpLine, RiCheckLine, RiCloseLine, RiRefreshLine, RiSearchLine, RiUpload2Line } from 'open-design-ui/icons';
import { CATEGORY_VISUAL_META } from './htmlCommunityVisuals';

export const SORT_OPTIONS: ReadonlyArray<{
  id: HtmlCommunitySortMode;
  label: string;
  icon: string;
}> = [
  { id: 'for_you', label: 'For You', icon: 'sparkling-line' },
  { id: 'trending', label: 'Trending', icon: 'fire-line' },
  { id: 'latest', label: 'Latest', icon: 'time-line' },
  { id: 'following', label: 'Following', icon: 'user-3-line' },
];

type HtmlCommunityDockProps = {
  scrollRef: RefObject<HTMLDivElement | null>;
  category: HtmlCommunityCategory | 'all';
  onSelectCategory: (next: HtmlCommunityCategory | 'all') => void;
  sort: HtmlCommunitySortMode;
  onSelectSort: (next: HtmlCommunitySortMode) => void;
  query: string;
  onQueryChange: (next: string) => void;
  onOpenUpload: () => void;
};

export function HtmlCommunityDock({
  scrollRef,
  category,
  onSelectCategory,
  sort,
  onSelectSort,
  query,
  onQueryChange,
  onOpenUpload,
}: HtmlCommunityDockProps) {
  const { t, locale } = useI18n();
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const positionedRef = useRef(false);

  const [stuck, setStuck] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [hasIndicator, setHasIndicator] = useState(false);
  const [overflow, setOverflow] = useState({ start: false, end: false });

  const searchExpanded = searchOpen || Boolean(query.trim());

  // Track sentinel scroll offset with hysteresis via coalesced rAF so sticky dock never flickers.
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!scrollEl || !sentinel) return;

    let rafId = 0;

    const evaluateSticky = () => {
      rafId = 0;
      const top = scrollEl.scrollTop;
      const enterAt = Math.max(12, sentinel.offsetTop - 8);
      const exitAt = Math.max(4, enterAt - 16);
      setStuck(prev => (prev ? top > exitAt : top >= enterAt));
    };

    const onScroll = () => {
      setSortOpen(prev => (prev ? false : prev));
      if (rafId) return;
      rafId = window.requestAnimationFrame(evaluateSticky);
    };

    evaluateSticky();

    const ro = typeof ResizeObserver === 'function' && sentinel.parentElement
      ? new ResizeObserver(() => {
          if (!rafId) rafId = window.requestAnimationFrame(evaluateSticky);
        })
      : null;
    if (ro && sentinel.parentElement) ro.observe(sentinel.parentElement);

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      scrollEl.removeEventListener('scroll', onScroll);
    };
  }, [scrollRef]);

  // Global `/` shortcut to expand search & Escape cleanup.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable),
      );
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !inEditable) {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
      if (e.key === 'Escape') {
        if (searchExpanded && document.activeElement === searchInputRef.current) {
          if (query) {
            onQueryChange('');
          } else {
            searchInputRef.current?.blur();
            setSearchOpen(false);
          }
        }
        setSortOpen(false);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onQueryChange, query, searchExpanded]);

  // Keep gliding active category indicator aligned with active chip geometry.
  const syncRailMetrics = useCallback((animate: boolean) => {
    const rail = railRef.current;
    const indicator = indicatorRef.current;
    if (!rail) return;

    const maxScroll = rail.scrollWidth - rail.clientWidth;
    const start = rail.scrollLeft > 4;
    const end = maxScroll - rail.scrollLeft > 4;
    setOverflow(prev => (prev.start === start && prev.end === end ? prev : { start, end }));

    if (!indicator) return;
    const activeEl = rail.querySelector<HTMLElement>('.om-html-cat-chip[data-active="true"]');
    if (!activeEl || activeEl.offsetWidth === 0) {
      indicator.style.opacity = '0';
      return;
    }

    indicator.dataset.animate = animate && positionedRef.current ? 'true' : 'false';
    indicator.style.transform = `translate3d(${activeEl.offsetLeft}px, 0, 0)`;
    indicator.style.width = `${activeEl.offsetWidth}px`;
    indicator.style.opacity = '1';
    positionedRef.current = true;
    setHasIndicator(true);
  }, []);

  useLayoutEffect(() => {
    syncRailMetrics(true);
    const rail = railRef.current;
    const activeEl = rail?.querySelector<HTMLElement>('.om-html-cat-chip[data-active="true"]');
    if (rail && activeEl && typeof rail.scrollTo === 'function' && rail.scrollWidth > rail.clientWidth) {
      const elLeft = activeEl.offsetLeft;
      const elRight = elLeft + activeEl.offsetWidth;
      if (elLeft < rail.scrollLeft || elRight > rail.scrollLeft + rail.clientWidth) {
        const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        rail.scrollTo({
          left: Math.max(0, elLeft - Math.max(0, (rail.clientWidth - activeEl.offsetWidth) / 2)),
          behavior: reduced ? 'auto' : 'smooth',
        });
      }
    }
  }, [category, stuck, locale, searchExpanded, syncRailMetrics]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const onScroll = () => syncRailMetrics(false);
    const onResize = () => syncRailMetrics(false);
    rail.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    ro?.observe(rail);
    for (const child of Array.from(rail.children)) {
      if (!child.classList.contains('om-html-cat-indicator')) ro?.observe(child);
    }
    return () => {
      rail.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [syncRailMetrics]);

  const scrollRailBy = (dir: -1 | 1) => {
    setSortOpen(false);
    const rail = railRef.current;
    if (!rail || typeof rail.scrollBy !== 'function') return;
    rail.scrollBy({ left: dir * Math.max(180, rail.clientWidth * 0.65), behavior: 'smooth' });
  };

  const handleRailWheel = (e: WheelEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    if (!rail || rail.scrollWidth <= rail.clientWidth) return;
    if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      rail.scrollLeft += e.deltaY;
    }
  };

  const activeSortMeta = SORT_OPTIONS.find(opt => opt.id === sort) ?? SORT_OPTIONS[0];

  const openSearch = () => {
    setSortOpen(false);
    setSearchOpen(true);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const scrollToTop = () => {
    setSortOpen(false);
    const el = scrollRef.current;
    if (!el) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <>
      <div ref={sentinelRef} className="om-html-dock-sentinel" aria-hidden="true" />
      <div
        className="om-html-dock-wrap"
        data-stuck={stuck || undefined}
        onTransitionEnd={e => {
          if (e.target === e.currentTarget) syncRailMetrics(false);
        }}
      >
        <div ref={dockRef} className="om-html-dock">
          <Tabs
            variant="text"
            size="mini"
            value={category}
            onValueChange={next => {
              setSortOpen(false);
              onSelectCategory(next as HtmlCommunityCategory | 'all');
            }}
            className="contents"
          >
            <div
              className="om-html-cat-rail-shell"
              data-overflow-start={overflow.start || undefined}
              data-overflow-end={overflow.end || undefined}
            >
              <div
                className="om-html-cat-arrow-shell"
                data-side="start"
                data-visible={overflow.start || undefined}
                aria-hidden={!overflow.start || undefined}
              >
                <div className="om-html-cat-arrow-clip">
                  <Button
                    type="button"
                    variant="plain"
                    className="om-html-cat-arrow"
                    tabIndex={overflow.start ? 0 : -1}
                    aria-label={t('Scroll left')}
                    onClick={() => scrollRailBy(-1)}
                    icon={<RiArrowLeftSLine size={16} />}
                  />
                </div>
              </div>

              <TabsList
                ref={railRef}
                className="om-html-cat-rail"
                aria-label={t('Categories')}
                activateOnFocus
                data-has-indicator={hasIndicator || undefined}
                onWheel={handleRailWheel}
              >
                <span ref={indicatorRef} className="om-html-cat-indicator" aria-hidden="true" />
                <TabsTrigger
                  value="all"
                  className="om-html-cat-chip"
                  data-category="all"
                  data-active={category === 'all' ? 'true' : undefined}
                  onClick={() => setSortOpen(false)}
                >
                  <span className="om-html-cat-icon" aria-hidden="true">
                    <RiApps2Line size={14} />
                  </span>
                  <span>{t('All')}</span>
                </TabsTrigger>
                {HTML_COMMUNITY_CATEGORY_META.map(cat => {
                  const isActive = category === cat.id;
                  const vis = CATEGORY_VISUAL_META[cat.id];
                  return (
                    <TabsTrigger
                      key={cat.id}
                      value={cat.id}
                      className="om-html-cat-chip"
                      data-category={cat.id}
                      data-active={isActive ? 'true' : undefined}
                      onClick={() => setSortOpen(false)}
                    >
                      <span className="om-html-cat-icon" aria-hidden="true">
                        <RemixIcon name={isActive ? vis.fillIcon : vis.lineIcon} size={14} />
                      </span>
                      <span>{t(cat.label)}</span>
                    </TabsTrigger>
                  );
                })}
              </TabsList>

              <div
                className="om-html-cat-arrow-shell"
                data-side="end"
                data-visible={overflow.end || undefined}
                aria-hidden={!overflow.end || undefined}
              >
                <div className="om-html-cat-arrow-clip">
                  <Button
                    type="button"
                    variant="plain"
                    className="om-html-cat-arrow"
                    tabIndex={overflow.end ? 0 : -1}
                    aria-label={t('Scroll right')}
                    onClick={() => scrollRailBy(1)}
                    icon={<RiArrowRightSLine size={16} />}
                  />
                </div>
              </div>
            </div>
          </Tabs>

          <div className="om-html-dock-utils">
            <div
              className="om-html-search-shell"
              data-expanded={searchExpanded || undefined}
              onTransitionEnd={e => {
                if (e.target === e.currentTarget) syncRailMetrics(false);
              }}
            >
              {searchExpanded ? (
                <>
                  <RiSearchLine size={14} />
                  <input
                    ref={searchInputRef}
                    data-panel-search-input=""
                    className="om-html-search-input"
                    value={query}
                    onChange={e => onQueryChange(e.target.value)}
                    onBlur={() => {
                      if (!query.trim()) setSearchOpen(false);
                    }}
                    placeholder={t('Search HTML works…')}
                    aria-label={t('Search HTML works')}
                  />
                  {query && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t('Clear search')}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => {
                        onQueryChange('');
                        searchInputRef.current?.focus();
                      }}
                      icon={<RiCloseLine size={12} />}
                    />
                  )}
                </>
              ) : (
                <Button
                  type="button"
                  variant="plain"
                  className="om-html-search-toggle"
                  aria-label={t('Search HTML works')}
                  aria-expanded={false}
                  onClick={openSearch}
                  icon={<RiSearchLine size={15} />}
                />
              )}
            </div>

            <Menu
              open={sortOpen}
              onOpenChange={next => {
                setSortOpen(next);
                if (next && searchOpen && !query.trim()) {
                  setSearchOpen(false);
                }
              }}
              align="end"
              className="om-html-sort-menu"
              aria-label={t('Feed sort')}
              trigger={
                <Button
                  type="button"
                  variant="plain"
                  className="om-html-sort-trigger"
                  data-filtered={sort !== 'for_you' || undefined}
                  aria-label={t('Feed sort')}
                  aria-expanded={sortOpen}
                >
                  <RemixIcon name={activeSortMeta.icon} size={14} />
                  <span>{t(activeSortMeta.label)}</span>
                  <RiArrowDownSLine size={14} className="om-html-sort-chevron" />
                </Button>
              }
            >
              <MenuRadioGroup
                value={sort}
                onValueChange={value => {
                  onSelectSort(value as HtmlCommunitySortMode);
                  setSortOpen(false);
                }}
              >
                {SORT_OPTIONS.map(opt => (
                  <MenuRadioItem key={opt.id} value={opt.id}>
                    <span className="om-html-sort-item-content">
                      <RemixIcon name={opt.icon} size={14} />
                      <span>{t(opt.label)}</span>
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </Menu>

            <div
              className="om-html-dock-quick-shell"
              data-visible={stuck || undefined}
              aria-hidden={!stuck || undefined}
              onTransitionEnd={e => {
                if (e.target === e.currentTarget) syncRailMetrics(false);
              }}
            >
              <div className="om-html-dock-quick">
                <Button
                  type="button"
                  variant="plain"
                  className="om-html-dock-upload-btn"
                  tabIndex={stuck ? 0 : -1}
                  onClick={() => {
                    setSortOpen(false);
                    onOpenUpload();
                  }}
                >
                  <RiUpload2Line size={14} />
                  <span>{t('Upload')}</span>
                  <span className="om-html-free-badge">{t('FREE')}</span>
                </Button>
                <Button
                  type="button"
                  variant="plain"
                  className="om-html-dock-top-btn"
                  tabIndex={stuck ? 0 : -1}
                  aria-label={t('Back to top')}
                  onClick={scrollToTop}
                  icon={<RiArrowUpLine size={15} />}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export type HtmlActiveFilterBarProps = {
  category: HtmlCommunityCategory | 'all';
  onClearCategory: () => void;
  activeTopic: string;
  onClearTopic: () => void;
  query: string;
  onClearQuery: () => void;
  followedCategories: ReadonlySet<HtmlCommunityCategory>;
  onToggleFollowCategory: (cat: HtmlCommunityCategory) => void;
  followedTopics: ReadonlySet<string>;
  onToggleFollowTopic: (topic: string) => void;
  totalCount?: number;
  onResetAll: () => void;
};

/**
 * Renders removable condition chips and context follow controls above the feed grid.
 */
export function HtmlActiveFilterBar({
  category,
  onClearCategory,
  activeTopic,
  onClearTopic,
  query,
  onClearQuery,
  followedCategories,
  onToggleFollowCategory,
  followedTopics,
  onToggleFollowTopic,
  totalCount,
  onResetAll,
}: HtmlActiveFilterBarProps) {
  const { t } = useI18n();
  const trimmedQuery = query.trim();
  const hasCategory = category !== 'all';
  const hasTopic = Boolean(activeTopic);
  const hasQuery = Boolean(trimmedQuery);
  const activeConditionCount = (hasCategory ? 1 : 0) + (hasTopic ? 1 : 0) + (hasQuery ? 1 : 0);
  const hasActiveFilters = activeConditionCount > 0;
  const catMeta = hasCategory ? HTML_COMMUNITY_CATEGORY_META.find(c => c.id === category) : undefined;
  const catVis = hasCategory ? CATEGORY_VISUAL_META[category] : undefined;

  return (
    <div
      className="om-html-active-filters-shell"
      data-open={hasActiveFilters || undefined}
      aria-hidden={!hasActiveFilters || undefined}
    >
      <div className="om-html-active-filters-clip">
        {hasActiveFilters && (
          <div className="om-html-active-filters" role="region" aria-label={t('Active filters')}>
            <div className="om-html-active-filters-chips">
              {hasCategory && catMeta && catVis && (
                <div className="om-html-filter-group">
                  <span className="om-html-filter-chip" data-kind="category" data-category={category}>
                    <span className="om-html-filter-chip-icon" aria-hidden="true">
                      <RemixIcon name={catVis.fillIcon} size={13} />
                    </span>
                    <span className="om-html-filter-chip-label">{t(catMeta.label)}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="plain"
                      className="om-html-filter-chip-remove"
                      aria-label={t('Clear category')}
                      onClick={onClearCategory}
                      icon={<RiCloseLine size={12} />}
                    />
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="plain"
                    className="om-html-filter-pill"
                    data-kind="category"
                    data-active={followedCategories.has(category) || undefined}
                    onClick={() => onToggleFollowCategory(category)}
                  >
                    {followedCategories.has(category) ? <RiCheckLine size={13} /> : <RiAddLine size={13} />}
                    <span>
                      {followedCategories.has(category) ? t('Following category') : t('Follow category')}
                    </span>
                  </Button>
                </div>
              )}

              {hasTopic && (
                <div className="om-html-filter-group">
                  <span
                    className="om-html-filter-chip"
                    data-kind="topic"
                    data-followed={followedTopics.has(activeTopic) || undefined}
                  >
                    <span className="om-html-filter-chip-label">#{activeTopic}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="plain"
                      className="om-html-filter-chip-remove"
                      aria-label={t('Clear topic')}
                      onClick={onClearTopic}
                      icon={<RiCloseLine size={12} />}
                    />
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="plain"
                    className="om-html-filter-pill"
                    data-kind="topic"
                    data-active={followedTopics.has(activeTopic) || undefined}
                    onClick={() => onToggleFollowTopic(activeTopic)}
                  >
                    {followedTopics.has(activeTopic) ? <RiCheckLine size={13} /> : <RiAddLine size={13} />}
                    <span>
                      {followedTopics.has(activeTopic) ? t('Following topic') : t('Follow topic')}
                    </span>
                  </Button>
                </div>
              )}

              {hasQuery && (
                <span className="om-html-filter-chip" data-kind="search">
                  <RiSearchLine size={12} />
                  <span className="om-html-filter-chip-label">“{trimmedQuery}”</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="plain"
                    className="om-html-filter-chip-remove"
                    aria-label={t('Clear search')}
                    onClick={onClearQuery}
                    icon={<RiCloseLine size={12} />}
                  />
                </span>
              )}
            </div>

            <div className="om-html-active-filters-meta">
              {typeof totalCount === 'number' && (
                <span className="om-html-filter-count">
                  {t('{count} works', { count: totalCount })}
                </span>
              )}
              {activeConditionCount > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="plain"
                  className="om-html-filter-reset"
                  onClick={onResetAll}
                >
                  <RiRefreshLine size={12} />
                  <span>{t('Reset filters')}</span>
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
