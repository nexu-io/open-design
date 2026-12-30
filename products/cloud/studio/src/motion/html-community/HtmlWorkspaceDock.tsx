import { buttonClasses } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Cascader } from 'open-design-ui/cascader';
import { Menu } from 'open-design-ui/menu';
import { TabsSliding } from 'open-design-ui/tabs-sliding';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type WheelEvent,
} from 'react';
import {
  HTML_COMMUNITY_CATEGORY_META,
  type HtmlCommunityCategory,
  type HtmlCommunityHotTopic,
  type HtmlCommunitySortMode,
} from '../../../../shared/html-community';
import { localizedHtmlCommunityPath, localizedHtmlTagPath } from '../../../../shared/localized-html-community';
import { Skeleton } from '../../components/ui/Skeleton';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { CATEGORY_VISUAL_META } from './htmlCommunityVisuals';
import { SORT_OPTIONS } from './HtmlCommunityDock';

export function HtmlCommunitySortTabs({
  sort,
  onSelectSort,
}: {
  sort: HtmlCommunitySortMode;
  onSelectSort: (next: HtmlCommunitySortMode) => void;
}) {
  const { t } = useI18n();
  const lastSelectedRef = useRef<HtmlCommunitySortMode>(sort);
  const [mountState, setMountState] = useState<{ key: number; initialValue: HtmlCommunitySortMode }>(() => ({
    key: 0,
    initialValue: sort,
  }));

  useEffect(() => {
    if (sort !== lastSelectedRef.current) {
      lastSelectedRef.current = sort;
      setMountState(prev => ({ key: prev.key + 1, initialValue: sort }));
    }
  }, [sort]);

  const items = useMemo(
    () =>
      SORT_OPTIONS.map(opt => ({
        value: opt.id,
        label: (
          <span className="inline-flex items-center gap-1.5">
            <RemixIcon name={opt.icon} size={14} />
            <span>{t(opt.label)}</span>
          </span>
        ),
        content: null,
      })),
    [t],
  );

  return (
    <TabsSliding
      key={mountState.key}
      label={t('Feed sort')}
      defaultValue={mountState.initialValue}
      items={items}
      className="om-html-feed-sort-sliding [&_[data-slot=tabs]]:gap-0 [&_[data-slot=tabs-panel]]:hidden [&_[data-slot=tabs-trigger]]:text-step-13"
      onValueChange={next => {
        const nextSort = next as HtmlCommunitySortMode;
        lastSelectedRef.current = nextSort;
        onSelectSort(nextSort);
      }}
    />
  );
}

export function HtmlCommunityTopicsBar({
  loadingInitial,
  hotTopics,
  activeTopic,
  followedTopics,
  onToggleTopic,
}: {
  loadingInitial: boolean;
  hotTopics: readonly HtmlCommunityHotTopic[];
  activeTopic: string;
  followedTopics: ReadonlySet<string>;
  onToggleTopic: (tag: string) => void;
}) {
  const { t, locale } = useI18n();
  if (!loadingInitial && hotTopics.length === 0) return null;
  return (
    <section className="om-html-main-topics" aria-label={t('Topics to Follow')}>
      <div className="om-html-topic-wrap" aria-busy={loadingInitial ? true : undefined}>
        {loadingInitial
          ? Array.from({ length: 10 }, (_, idx) => (
              <Skeleton key={`sk-topic-${idx}`} className="om-html-skeleton-topic-pill" />
            ))
          : hotTopics.map(tp => {
              const followed = followedTopics.has(tp.tag);
              const active = activeTopic === tp.tag;
              return (
                <a
                  key={tp.tag}
                  href={localizedHtmlTagPath(locale, tp.tag)}
                  className={buttonClasses('plain', '', 'om-html-topic-pill')}
                  data-followed={followed || undefined}
                  data-active={active || undefined}
                  aria-pressed={active}
                  aria-current={active ? 'page' : undefined}
                  onClick={e => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                      e.preventDefault();
                      onToggleTopic(tp.tag);
                    }
                  }}
                >
                  {followed && <RemixIcon name="check-line" size={11} />}
                  <span>#{tp.tag}</span>
                  {active && <RemixIcon name="close-line" size={11} />}
                </a>
              );
            })}
      </div>
    </section>
  );
}

export function HtmlCommunitySearchInput({
  query,
  onQueryChange,
  titles,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  titles: readonly string[];
}) {
  const { t } = useI18n();
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.matches('input, textarea') || target.isContentEditable)) return;
      const input = searchRef.current?.querySelector('input');
      if (!input) return;
      e.preventDefault();
      if (input.hidden) searchRef.current?.querySelector('button')?.click();
      else input.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const label = t('Search HTML works');
  return (
    <div
      ref={searchRef}
      className="om-html-search-shell"
      data-odui-surface=""
      onKeyDown={e => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        if (query) onQueryChange('');
        else e.currentTarget.querySelector('input')?.blur();
      }}
    >
      <Cascader
        mode={query ? 'clear' : 'compact'}
        label={label}
        labels={{ search: label, expand: label, clear: t('Clear search'), suggestions: label }}
        placeholder={t('Search HTML works…')}
        value={query}
        onValueChange={onQueryChange}
        suggestions={text => {
          const term = text.trim().toLowerCase();
          return titles.filter(title => {
            const name = title.toLowerCase();
            return name !== term && name.includes(term);
          }).slice(0, 5);
        }}
      />
    </div>
  );
}

export function HtmlWorkspaceDock({
  category,
  onSelectCategory,
  search,
}: {
  category: HtmlCommunityCategory | 'all';
  onSelectCategory: (next: HtmlCommunityCategory | 'all') => void;
  search: ReactNode;
}) {
  const { t, locale } = useI18n();
  const railShellRef = useRef<HTMLDivElement | null>(null);

  const [overflow, setOverflow] = useState({ start: false, end: false });

  const getRailList = useCallback(
    () => railShellRef.current?.querySelector<HTMLElement>('.om-html-cat-rail') ?? null,
    [],
  );

  const syncRailMetrics = useCallback(() => {
    const rail = getRailList();
    if (!rail) return;

    const maxScroll = rail.scrollWidth - rail.clientWidth;
    const start = rail.scrollLeft > 4;
    const end = maxScroll - rail.scrollLeft > 4;
    setOverflow(prev => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, [getRailList]);

  useLayoutEffect(() => {
    syncRailMetrics();
    const rail = getRailList();
    const activeEl = rail?.querySelector<HTMLElement>('.om-html-cat-chip[data-active]');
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
  }, [category, locale, getRailList, syncRailMetrics]);

  useEffect(() => {
    const rail = getRailList();
    if (!rail) return;
    const onScroll = () => syncRailMetrics();
    const onResize = () => syncRailMetrics();
    rail.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    ro?.observe(rail);
    return () => {
      rail.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [getRailList, syncRailMetrics]);

  const scrollRailBy = (dir: -1 | 1) => {
    const rail = getRailList();
    if (!rail || typeof rail.scrollBy !== 'function') return;
    rail.scrollBy({ left: dir * Math.max(180, rail.clientWidth * 0.65), behavior: 'smooth' });
  };

  const handleRailWheel = (e: WheelEvent<HTMLElement>) => {
    const rail = getRailList();
    if (!rail || rail.scrollWidth <= rail.clientWidth) return;
    if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      rail.scrollLeft += e.deltaY;
    }
  };

  function renderCategoryItem(
    id: HtmlCommunityCategory | 'all',
    label: string,
    lineIcon: string,
    fillIcon: string,
  ) {
    const selected = category === id;
    const href = id === 'all'
      ? localizedHtmlCommunityPath(locale)
      : `${localizedHtmlCommunityPath(locale)}/category/${id}`;
    return (
      <Menu.Item
        key={id}
        value={id}
        href={href}
        data-category={id}
        onClick={e => {
          if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
            e.preventDefault();
          }
        }}
        className={`om-html-cat-chip group/row flex h-auto shrink-0 justify-start whitespace-nowrap
          w-auto gap-1.5 rounded-full px-2.5 py-2 text-step-13 font-medium leading-normal
          text-text-1 not-data-[disabled]:hover:text-text-0 not-data-[disabled]:active:scale-100
          data-[active]:bg-(--rail-selected) data-[active]:text-text-0
          [&_[data-slot=menu-item-icon]]:size-[18px] [&_[data-slot=menu-item-icon]>svg]:size-[18px]
          ${selected
            ? 'not-data-[disabled]:hover:bg-(--rail-selected) not-data-[disabled]:active:text-text-0'
            : 'not-data-[disabled]:hover:bg-text-1/6'}`}
        icon={selected ? <RemixIcon name={fillIcon} size={18} /> : (
          <>
            <RemixIcon name={lineIcon} size={18} className="group-hover/row:hidden" />
            <RemixIcon name={fillIcon} size={18} className="hidden group-hover/row:block" />
          </>
        )}
      >
        {label}
      </Menu.Item>
    );
  }

  return (
    <nav
      className="om-html-dock-wrap"
      data-layout="horizontal"
      aria-label={t('Categories')}
      onTransitionEnd={e => {
        if (e.target === e.currentTarget) syncRailMetrics();
      }}
    >
      <div className="om-html-dock">
        <div
          ref={railShellRef}
          className="om-html-cat-rail-shell [--rail-selected:light-dark(var(--motion-hover),var(--motion-nav-hover))] [--od-nav-hover:color-mix(in_srgb,var(--color-text-1)_6%,transparent)]"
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
              <IconButton
                type="button"
                variant="plain"
                className="om-html-cat-arrow"
                tabIndex={overflow.start ? 0 : -1}
                aria-label={t('Scroll left')}
                onClick={() => scrollRailBy(-1)}
                icon={<RemixIcon name="arrow-left-s-line" size={16} />}
              />
            </div>
          </div>

          <Menu
            aria-label={t('Categories')}
            mode="horizontal"
            variant="subtle"
            value={category}
            onValueChange={val => onSelectCategory(val as HtmlCommunityCategory | 'all')}
            className="om-html-cat-menu bg-transparent px-0 gap-0"
            listClassName="om-html-cat-rail gap-1"
            onWheel={handleRailWheel}
          >
            {renderCategoryItem('all', t('All'), 'apps-2-line', 'apps-2-fill')}
            {HTML_COMMUNITY_CATEGORY_META.map(cat => {
              const vis = CATEGORY_VISUAL_META[cat.id];
              return renderCategoryItem(cat.id, t(cat.label), vis.lineIcon, vis.fillIcon);
            })}
          </Menu>

          <div
            className="om-html-cat-arrow-shell"
            data-side="end"
            data-visible={overflow.end || undefined}
            aria-hidden={!overflow.end || undefined}
          >
            <div className="om-html-cat-arrow-clip">
              <IconButton
                type="button"
                variant="plain"
                className="om-html-cat-arrow"
                tabIndex={overflow.end ? 0 : -1}
                aria-label={t('Scroll right')}
                onClick={() => scrollRailBy(1)}
                icon={<RemixIcon name="arrow-right-s-line" size={16} />}
              />
            </div>
          </div>
        </div>

        {search}
      </div>
    </nav>
  );
}
