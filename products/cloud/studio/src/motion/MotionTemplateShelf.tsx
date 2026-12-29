import { motionLaneEnabled } from '../utils/motionLane';
import { Button } from 'open-design-ui/button';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { GalleryTemplate } from '../../../shared/catalog';
import type { IntegrationInfo } from '../../../shared/integration';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { Skeleton } from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18n';
import { BrandSeriesCard, BrandStoriesDialog } from './BrandStories';
import { copyBrandInstruction, downloadMotionGuide } from './brandStoryActions';
import { groupBrandSeries, rankDiscoverySeries, type BrandSeries } from './brandStoryData';
import storyStyles from './BrandStories.module.css';
import { ExploreShelf } from './ExploreShelf';
import { useExploreViewField, type ExploreViewState } from './exploreViewState';
import { formatGalleryFacetValue, GalleryFilterPopover, GallerySearchField, GallerySortMenu, matchesGalleryFilters, toggleGalleryFilter, type GalleryFilters } from './GalleryFilters';
import { reportCreativeClick, type CreativeArea, type CreativePage } from './exploreTracking';
import { optionId, send } from './reporting';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { useTemplateImpressions } from './useTemplateImpressions';
import { collectionFacet, industryCollection, templateCollectionFacets, templatesInCollection, type TemplateCollection } from './templateCollections';
import { facetValues, templateFacets, type Facet } from './templateDiscovery';
import { TemplateSearchRecovery } from './TemplateSearchRecovery';
import { asSort, reportRecoveryAction } from './templateLibraryTracking';
import { normalizedTemplateQuery, prepareTemplateSearchIndex, scoreTemplateSearchMap, sortGalleryTemplates, templateSortOptions } from './templateSearch';
import { useTemplateSearchContext } from './useTemplateSearchContext';
import { motionApi } from './useWorkspace';
import { discoveryPurposes } from './templateDiscoveryTaxonomy';
import { TemplateGalleryCard, TopBrandsLabel } from './TemplateGalleryCard';
import { TemplateIndustryMenu } from './TemplateIndustryMenu';
import { useCoveredTemplates } from './useCoveredTemplates';
import { useTemplatePlayback } from './useTemplatePlayback';
import { trackMotion } from './tracking';
import { useLoadMoreOnScroll } from './useLoadMoreOnScroll';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import '../../../packages/design-system/studio/media-detail.css';
import { RiAddLine, RiCloseLine } from 'open-design-ui/icons';

const emptyCatalog: GalleryTemplate[] = [];
const emptyGalleryFilters: GalleryFilters = {};

const batchSize = 16;
const topBrandsLimit = 100;

/** `maxItems` caps the shelf (home preview): no scroll loading, a "View all" button opens the library instead. */
/** `tracking` says where the shelf sits: Motion Studio by default, the Explore home when it passes its own. */
export function MotionTemplateShelf({ root, active, maxItems, viewStateRef, onOpenSkill, tracking = { page: 'creative_studio', area: 'studio_bar' } }: {
  root: RefObject<HTMLElement | null>; active: boolean; maxItems?: number; viewStateRef?: RefObject<ExploreViewState>; onOpenSkill?: (id: string, trigger: HTMLButtonElement) => void; tracking?: { page: CreativePage; area: CreativeArea };
}) {
  const { locale, t, formatNumber } = useI18n();
  const { openLibrary, workspace, switchingDisabled, guestMode, startGuestSignIn } = useWorkspaceChrome();
  const [collection, setCollection] = useExploreViewField(viewStateRef, 'motionCollection', null);
  const [query, setQuery] = useExploreViewField(viewStateRef, 'motionQuery', '');
  const [filters, setFilters] = useExploreViewField(viewStateRef, 'motionFilters', emptyGalleryFilters);
  const [draft, setDraft] = useState<GalleryFilters | null>(null);
  const [filterTab, setFilterTab] = useState('');
  const [facetQuery, setFacetQuery] = useState('');
  const [sort, setSort] = useExploreViewField(viewStateRef, 'motionSort', 'recommended');
  const [limit, setLimit] = useState(batchSize);
  const [expanded, setExpanded] = useState(false);
  const [compareWithout, setCompareWithout] = useState('');
  const [priority, setPriority] = useState<string | null>(null);
  const [story, setStory] = useState<{ series: BrandSeries; trigger: HTMLButtonElement } | null>(null);
  const needsFullCatalog = maxItems == null
    || expanded
    || collection !== null
    || Boolean(query.trim())
    || draft !== null
    || Object.values(filters).some(values => Boolean(values?.length))
    || sort !== 'recommended'
    || Boolean(compareWithout);
  const { catalog, firstPage, failed, retry } = useCoveredTemplates(locale, true, {
    showFirstPage: true,
    covered: false,
    firstPageOnly: !needsFullCatalog,
    firstPageSize: !needsFullCatalog && maxItems != null ? Math.max(maxItems * 3, 24) : 60,
  });
  const integration = useRef<IntegrationInfo | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const { toasts, showToast, dismissToast } = useToast();
  const notify = (message: string, kind: 'info' | 'error') => showToast(t(message), kind, kind === 'error' ? 'feedback' : undefined);
  useEffect(() => {
    if (!active) { setDraft(null); setStory(null); }
  }, [active]);

  const items = catalog ?? firstPage?.items ?? emptyCatalog;
  const { purposes, industries } = useMemo(() => templateCollectionFacets(items), [items]);
  const groups = useMemo(() => templateFacets.map(([key, label]) => ({
    key, label, values: key === 'uses' ? purposes : [...new Set(items.flatMap(item => facetValues(item, key)))],
  })).filter(group => group.values.length), [items, purposes]);
  const categories: readonly (readonly [TemplateCollection | 'all', string])[] = catalog
    ? [['all', 'All'], ['top-100-brands', 'TOP 100 brands'], ...purposes.map(purpose => [`purpose:${purpose}`, purpose] as const), ['builtin', 'Editable templates']]
    : [['all', 'All']];
  const topBrands = collection === 'top-100-brands';
  const keyword = normalizedTemplateQuery(query);
  const deferredKeyword = useDeferredValue(keyword);
  const searchIndex = useMemo(() => prepareTemplateSearchIndex(items, t), [items, t]);
  const scores = useMemo(() => deferredKeyword ? scoreTemplateSearchMap(searchIndex, deferredKeyword) : null, [searchIndex, deferredKeyword]);
  const searchable = useMemo(() => templatesInCollection(items, collection).filter(item =>
    (!topBrands || Boolean(item.brand?.trim()))
    && (!compareWithout || item.brand?.trim() !== compareWithout)
    && (!scores || scores.has(item.id))), [items, collection, topBrands, compareWithout, scores]);
  const matches = useMemo(() => {
    const filtered = searchable.filter(item => matchesFacets(item, filters));
    if (sort === 'recommended' && !scores && !topBrands && filters.industries?.length === 1) {
      return templatesInCollection(filtered, industryCollection(filters.industries[0]));
    }
    return sortGalleryTemplates(filtered, sort, locale, scores);
  }, [searchable, filters, sort, locale, scores, topBrands]);
  const totalCount = catalog ? templatesInCollection(catalog, null).length : firstPage?.catalogReady === false ? undefined : firstPage?.total;
  const series = useMemo(() => {
    if (!topBrands) return [];
    const ranked = rankDiscoverySeries(groupBrandSeries(matches)).slice(0, topBrandsLimit);
    if (sort === 'recommended' && !scores) return ranked;
    const positions = new Map(matches.map((item, index) => [item.id, index]));
    return ranked.sort((a, b) => positions.get(a.items[0].id)! - positions.get(b.items[0].id)!);
  }, [topBrands, matches, sort, scores]);

  const conditions = groups.flatMap(group => (filters[group.key] ?? []).map(value => ({ key: group.key, value })));
  const filterCount = conditions.length + Number(Boolean(collection));
  const resultSize = topBrands ? series.length : matches.length;
  const hasInlineQueryState = Boolean(keyword || conditions.length > 0 || sort !== 'recommended' || compareWithout);
  const visibleLimit = maxItems != null && !expanded ? maxItems : limit;
  const visible = topBrands ? [] : matches.slice(0, visibleLimit);
  const visibleIdsKey = visible.map(item => item.id).join('|');
  const playing = useTemplatePlayback(root, visibleIdsKey, active && !story, true, priority, true);
  const hasMore = (maxItems == null || expanded) && limit < resultSize;
  const capped = maxItems != null && !expanded && maxItems < resultSize;
  const resultsKey = JSON.stringify([collection, deferredKeyword, filters, sort]);
  const v2Page = tracking.page === 'explore' ? 'explore' as const : 'studio' as const;
  useTemplateImpressions(
    gridRef,
    visibleIdsKey,
    active && !story && !topBrands && visible.length > 0,
    resultsKey,
    (id) => {
      const index = visible.findIndex(item => item.id === id);
      const cleanId = index >= 0 ? sanitizeV2EntityId(id) : undefined;
      if (!cleanId) return true;
      const status = trackV2ElementViewed(
        {
          page: v2Page,
          area: tracking.area,
          element: 'card',
          template_id: cleanId,
          position: index + 1,
        },
        { studio: 'motion', workType: 'motion' },
      );
      return status !== 'full';
    },
  );
  const context = useTemplateSearchContext(active, catalog != null && keyword === deferredKeyword, resultsKey, Boolean(keyword || filterCount));
  const listContext = () => ({ sort, filterCount, ...context.read() });
  const recoveryActivity = () => { context.activity(); return listContext(); };
  const sentinel = useLoadMoreOnScroll(root, active && !story && hasMore, () => {
    reportCreativeClick(tracking.page, tracking.area, 'load_more', { studio: 'motion' });
    setLimit(previous => previous + batchSize);
  }, `${resultsKey}:${limit}`);

  function resetBatch() {
    setLimit(batchSize);
    setExpanded(false);
    setPriority(null);
  }
  function changeQuery(value: string) {
    setQuery(value);
    setCompareWithout('');
    resetBatch();
  }
  function applyFilters(next: GalleryFilters) {
    setFilters(next);
    setCompareWithout('');
    resetBatch();
  }
  function selectCollection(next: TemplateCollection | null, group: 'uses' | 'editable' | 'brand') {
    if (next === collection && !conditions.length && !compareWithout) return;
    setCollection(next);
    applyFilters({});
    send('ui_click', { page_name: tracking.page, area: tracking.area, element: 'category_select', studio_id: 'motion',
      filter_group: group, ...optionId(collectionFacet(next)?.value ?? next ?? 'all') });
    trackV2ElementClicked(
      {
        page: v2Page,
        area: 'motion_templates',
        element: 'filter',
        option_value: sanitizeSnakeEnum(collectionFacet(next)?.value ?? next ?? 'all'),
      },
      { studio: 'motion', workType: 'motion' },
    );
  }
  function selectIndustry(value?: string) {
    if (value && collection === 'builtin') setCollection(null);
    applyFilters({ ...filters, industries: value ? [value] : [] });
    send('ui_click', { page_name: tracking.page, area: tracking.area, element: 'category_select', studio_id: 'motion',
      filter_group: 'industries', ...optionId(value ?? 'all') });
    trackV2ElementClicked(
      {
        page: v2Page,
        area: 'motion_templates',
        element: 'filter',
        option_value: sanitizeSnakeEnum(value ?? 'all'),
      },
      { studio: 'motion', workType: 'motion' },
    );
  }
  function openFullLibrary(trigger: HTMLButtonElement) {
    reportCreativeClick(tracking.page, tracking.area, 'view_all_templates', { studio: 'motion' });
    const industry = filters.industries?.length === 1 ? filters.industries[0] : undefined;
    if (collection && industry) openLibrary(trigger, undefined, collection, industry);
    else openLibrary(trigger, undefined, collection ?? (industry ? industryCollection(industry) : undefined));
  }
  function openTemplate(template: GalleryTemplate, trigger: HTMLButtonElement, position?: number) {
    reportCreativeClick(tracking.page, tracking.area, 'open_template', { studio: 'motion', template: template.id, position });
    openLibrary(trigger, template);
  }
  function closeStory() {
    setStory(null);
    requestAnimationFrame(() => story?.trigger.isConnected && story.trigger.focus({ preventScroll: true }));
  }

  const emptySearch = catalog != null && !failed && !resultSize && Boolean(keyword) && keyword === deferredKeyword;
  const suggestion = emptySearch ? conditions.map(condition => {
    const next = toggleGalleryFilter(filters, condition.key, condition.value);
    return { ...condition, next, count: searchable.filter(item => matchesFacets(item, next)).length };
  }).filter(option => option.count > 0).sort((a, b) => b.count - a.count)[0] : undefined;
  const count = catalog ? matches.length : !keyword && !filterCount && firstPage?.catalogReady !== false ? firstPage?.total : undefined;
  const countLabel = topBrands
    ? t('{brands} brands · {works} works', { brands: series.length, works: series.reduce((total, group) => total + group.items.length, 0) })
    : count != null ? t('{count} templates', { count }) : null;

  return <ExploreShelf<TemplateCollection | 'all'> title="Motion templates" pinFilters={maxItems == null} categoriesLabel="Template categories" categories={categories} selected={collection ?? 'all'}
    renderCategory={value => value === 'all' && totalCount != null ? <>{t('All')}<span className="om-filter-pill-count" aria-hidden="true">{formatNumber(totalCount)}</span></>
      : value === 'top-100-brands' ? <TopBrandsLabel /> : undefined}
    onCategory={value => selectCollection(value === 'all' ? null : value, value === 'builtin' ? 'editable' : value === 'top-100-brands' ? 'brand' : 'uses')}
    filters={<div ref={controls} className="om-control-row om-motion-shelf-controls">
      <GallerySearchField label={t('Search templates')} value={query} onChange={changeQuery} />
      <TemplateIndustryMenu industries={industries} selected={filters.industries} onSelect={selectIndustry} />
      <GalleryFilterPopover groups={groups} open={active && draft !== null} draft={draft ?? filters}
        onOpenChange={open => {
          setDraft(open ? filters : null);
          setFilterTab(groups.some(group => group.key === filterTab) ? filterTab : groups[0]?.key ?? '');
          setFacetQuery('');
        }}
        onChange={setDraft} tab={filterTab} onTabChange={setFilterTab} query={facetQuery} onQueryChange={setFacetQuery}
        active={conditions.length > 0}
        countLabel={catalog && draft ? t('{count} templates', { count: searchable.filter(item => matchesFacets(item, draft)).length }) : ''}
        hasDraft={Boolean(draft && Object.values(draft).some(values => values?.length))}
        onApply={() => { if (draft) applyFilters(draft); setDraft(null); }}
        onClear={() => setDraft({})} />
      <GallerySortMenu options={templateSortOptions} value={sort} onChange={value => { setSort(asSort(value)); resetBatch(); }} />
    </div>}
    action={maxItems == null ? 'Template library' : 'View all'} onOpen={openFullLibrary}>
    {!maxItems && countLabel && <span className="sr-only" role="status">{countLabel}</span>}
    {((!maxItems && countLabel && (topBrands || Boolean(keyword) || conditions.length > 0)) || conditions.length > 0) && <div className="om-control-row">
      {!maxItems && countLabel && <span className="om-muted">{countLabel}</span>}
      {conditions.map(({ key, value }) => {
        const label = formatGalleryFacetValue(key, value, t);
        return <Button variant="plain" className="om-button om-filter-pill" key={`${key}:${value}`}
          aria-label={t('Remove filter {value}', { value: label })} onClick={() => applyFilters(toggleGalleryFilter(filters, key, value))}>
          {label}<RiCloseLine size={12} className="motion-icon" />
        </Button>;
      })}
      {conditions.length > 0 && <Button variant="plain" className="om-button" onClick={() => applyFilters({})}>{t('Clear filters')}</Button>}
    </div>}
    {!failed && !catalog && !firstPage && <div className="om-studio-template-grid" role="status" aria-label={t('Loading templates…')}>
      {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} />)}</div>}
    {topBrands ? <div className={storyStyles.brandGrid}>
      {series.slice(0, visibleLimit).map(group => <BrandSeriesCard key={group.name} series={group}
        onOpen={(series, trigger) => setStory({ series, trigger })} />)}
    </div> : <div ref={gridRef} className="om-studio-template-grid">
      {/* The home preview shows templates only; starting a blank project belongs to the Motion studio. */}
      {!maxItems && <article className="om-gallery-card" data-new-project="true">
        <div className="om-gallery-card-media">
          <Button variant="plain" type="button" className="om-studio-new-project-button" disabled={switchingDisabled}
            aria-label={t('New project')}
            onClick={event => {
              const method = event.detail === 0 ? 'keyboard' : 'pointer';
              void trackMotion('ui_click', { page_name: 'studio', area: 'workspace', element: 'new_creation', interaction_method: method });
              trackV2ElementClicked(
                {
                  page: v2Page,
                  area: 'motion_templates',
                  element: 'create',
                  option_value: method,
                },
                { studio: 'motion', workType: 'motion' },
              );
              if (guestMode && startGuestSignIn && !motionLaneEnabled()) {
                startGuestSignIn({ action: 'create_project' });
              } else {
                void workspace.create();
              }
            }}>
            <span className="om-studio-new-project-icon" aria-hidden="true"><RiAddLine size={24} /></span>
            <strong>{t('New project')}</strong>
            <small>{t('Create blank project')}</small>
          </Button>
        </div>
      </article>}
      {visible.map((item, index) => {
        const tags = [...new Set([discoveryPurposes(item)[0], item.styles?.[0]].filter((tag): tag is string => Boolean(tag)))];
        return <TemplateGalleryCard key={item.id} template={item} active={playing.has(item.id)} onPriority={setPriority}
          brandCredit={Boolean(filters.industries?.length)}
          onSelect={(template, trigger) => openTemplate(template, trigger, index + 1)} footer={tags.length > 0 && <div className="om-motion-template-tags">
            {tags.map(tag => <span key={tag} className="om-badge">{t(tag)}</span>)}
          </div>} />;
      })}
    </div>}
    {/* Announce the number of cards shown, including on the capped home preview. */}
    {visible.length > 0 && <span className="sr-only" aria-live="polite">{t('{count} templates', { count: visible.length })}</span>}
    {catalog && !matches.length && <p className="om-muted">{t('No matching templates.')}</p>}
    {hasMore && <div ref={sentinel} className="om-shelf-sentinel" aria-hidden="true" />}
    {/* The library cannot carry the inline query, so a filtered preview expands in place. */}
    {capped && hasInlineQueryState && <Button size="sm" variant="ghost" className="om-button h-auto om-home-more" onClick={() => {
      reportCreativeClick(tracking.page, tracking.area, 'load_more', { studio: 'motion' });
      setExpanded(true);
    }}>{t('Show more')}</Button>}
    {emptySearch ? <div data-search-recovery="">
      <TemplateSearchRecovery visible expanded query={query} context={listContext()} reason="no_results"
        onOpenSkill={onOpenSkill} onExpand={recoveryActivity} onActivity={recoveryActivity} showToast={notify}
        searchAction={<>
          {suggestion && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => applyFilters(suggestion.next)}>
            {t('Remove {condition} · Show {results}', { condition: t(suggestion.value), results: suggestion.count === 1 ? t('1 template') : t('{count} templates', { count: suggestion.count }) })}
          </Button>}
          <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => {
            reportRecoveryAction('clear_search', recoveryActivity());
            changeQuery('');
            controls.current?.querySelector('input')?.focus();
          }}>{t('Clear search')}</Button>
        </>} />
    </div> : catalog && !resultSize && !keyword && <p className="om-muted">{t('No matching templates.')}</p>}
    {active && story && <BrandStoriesDialog series={story.series} covered={false} onClose={closeStory}
      onTemplate={item => { setStory(null); openTemplate(item, story.trigger); }}
      onCompare={purpose => {
        const excludedBrand = story.series.name;
        closeStory();
        setQuery('');
        setCollection(`purpose:${purpose}`);
        setFilters({});
        setCompareWithout(excludedBrand);
        resetBatch();
        send('ui_click', { page_name: tracking.page, area: tracking.area, element: 'category_select', studio_id: 'motion',
          filter_group: 'uses', ...optionId(purpose) });
        trackV2ElementClicked(
          {
            page: v2Page,
            area: 'motion_templates',
            element: 'compare_toggle',
            option_value: sanitizeSnakeEnum(purpose),
          },
          { studio: 'motion', workType: 'motion' },
        );
      }}
      onCopy={(item, submit = false) => copyBrandInstruction(item, submit, locale, t, notify, async () =>
        (integration.current ??= await motionApi<IntegrationInfo>('/integration')))}
      onDownload={item => downloadMotionGuide(item, notify)} />}
    <StudioToastViewport toasts={toasts} dismissToast={dismissToast} />
    {failed && <div className="om-discovery-empty" role="alert"><span>{t('Templates could not be loaded.')}</span>
      <Button size="sm" variant="ghost" className="om-button h-auto" onClick={retry}>{t('Retry')}</Button></div>}
  </ExploreShelf>;
}


function matchesFacets(item: GalleryTemplate, filters: GalleryFilters) {
  return matchesGalleryFilters(filters, key => facetValues(item, key as Facet));
}
