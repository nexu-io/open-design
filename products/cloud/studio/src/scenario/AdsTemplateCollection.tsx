import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import type { ScenarioId } from '../../../shared/scenarios';
import { Menu, MenuItem } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import type { AssetDraft } from '../motion/AssetComposer';
import { cinemaTemplates, type CinemaTemplate } from '../motion/cinemaTemplates';
import { mediaEditorDestination, type StudioDestination } from '../motion/creativeStudios';
import { GallerySearchField } from '../motion/GalleryFilters';
import { useStageFilterBar } from '../utils/stageFilterBar';
import { StageFilterSearch } from '../components/ui/StageFilterSearch';
import {
  classifyTemplateIndustry,
  formatKitStyleTitle,
  KIT_INDUSTRY_OPTIONS,
  type KitIndustryCategoryId,
} from './adsKitStyleCatalog';
import { seedAdsStudioFromTemplate } from './adsStudioSeed';
import { CollectionCinemaCard, CollectionCuratedCard } from './AdsTemplateCards';
import {
  chunkIntoJustifiedRows,
  classifyCuratedFormatTab,
  COLLECTION_TABS,
  CURATED_MOBILE_TALL_IDS,
  CURATED_SQUARE_IDS,
  interleaveMixedFormats,
  PRODUCT_CINEMA_IDS,
  resolveCuratedTemplateTrackingModality,
  resolveItemFormat,
  sTierCuratedPool,
  type AdsCollectionTabId,
  type FormattedItem,
  type TemplateFormatSpec,
  type UnifiedCollectionItem,
} from './adsTemplateLayout';
import { AdsTemplateRecreateDialog, type AdsTemplateDraft, type RecreateSinglePayload } from './AdsTemplateRecreateDialog';
import { reportAdsClick, reportAdsTemplateFilterClear, reportAdsTemplateSearch } from './adsTracking';
import type { CuratedAdTemplate } from './curatedAdTemplates';
import {
  MARKETPLACE_INDUSTRY_BY_ID,
  MARKETPLACE_TEMPLATE_IDS,
  marketplaceImageTemplates,
} from './marketplaceImageTemplates';
import { SQUARE_CURATED_SUITE_IDS, WIDE_CURATED_SUITE_IDS } from './sTierAdTemplates';
import {
  TIKTOK_UGC_INDUSTRY_BY_ID,
  tiktokUgcVideoTemplates,
} from './tiktokUgcVideoTemplates';
import { RiArrowDownSLine, RiCheckLine } from 'open-design-ui/icons';

export type AdsVerticalTrack = 'game' | 'commerce';

export function AdsTemplateCollection({
  templateDraft,
  active = true,
  onSelectSkill,
  onOpenScenario,
  onApplyStyleTemplate,
  onCreate,
}: {
  root?: RefObject<HTMLElement | null>;
  templateDraft?: RefObject<AdsTemplateDraft | null>;
  defaultTab?: AdsCollectionTabId;
  verticalTrack?: AdsVerticalTrack;
  active?: boolean;
  activeSkillId?: string | null;
  onSelectSkill: (skillId: string) => void;
  onOpenScenario?: (id: ScenarioId) => void;
  onApplyStyleTemplate?: (
    template: CuratedAdTemplate,
    scenarioId: ScenarioId,
    uploadedReference?: RecreateSinglePayload['uploadedReference'],
    customProductPreview?: string | null,
  ) => void;
  onCreate?: (destination: StudioDestination, draft?: AssetDraft) => void;
}) {
  const { locale, t } = useI18n();
  const [tab, setTab] = useState<AdsCollectionTabId>('all');
  const [tabSlide, setTabSlide] = useState<{ dir: 'left' | 'right' | 'none'; seq: number }>({
    dir: 'none',
    seq: 0,
  });
  const tabsNavRef = useRef<HTMLElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<AdsCollectionTabId, HTMLButtonElement | null>>>({});
  const [tabIndicator, setTabIndicator] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
    ready: boolean;
    animated: boolean;
  }>({ x: 0, y: 0, width: 0, height: 0, ready: false, animated: false });

  const syncTabIndicator = useCallback((animate: boolean) => {
    const navEl = tabsNavRef.current;
    const activeEl = tabButtonRefs.current[tab];
    if (!navEl || !activeEl) return;
    const x = activeEl.offsetLeft;
    const y = activeEl.offsetTop;
    const width = activeEl.offsetWidth;
    const height = activeEl.offsetHeight;
    if (width <= 0 || height <= 0) return;
    setTabIndicator(prev => {
      if (prev.ready && prev.x === x && prev.y === y && prev.width === width && prev.height === height) {
        return prev;
      }
      return { x, y, width, height, ready: true, animated: prev.ready && animate };
    });
  }, [tab]);

  useLayoutEffect(() => {
    syncTabIndicator(true);
    const navEl = tabsNavRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => syncTabIndicator(false));
    observer.observe(navEl);
    for (const entry of COLLECTION_TABS) {
      const btn = tabButtonRefs.current[entry.id];
      if (btn) observer.observe(btn);
    }
    return () => observer.disconnect();
  }, [syncTabIndicator, locale]);

  const handleSelectTab = (nextTab: AdsCollectionTabId) => {
    if (nextTab === tab) return;
    const prevIdx = COLLECTION_TABS.findIndex(entry => entry.id === tab);
    const nextIdx = COLLECTION_TABS.findIndex(entry => entry.id === nextTab);
    const dir: 'left' | 'right' = nextIdx >= prevIdx ? 'right' : 'left';
    setTab(nextTab);
    setTabSlide(prev => ({ dir, seq: prev.seq + 1 }));
    tabButtonRefs.current[nextTab]?.scrollIntoView({
      behavior: 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
    reportAdsClick('ads_templates', 'category_select', { filter: nextTab });
  };

  const [industry, setIndustry] = useState<KitIndustryCategoryId>('all');
  const [query, setQuery] = useState('');
  const filtersBar = useStageFilterBar();
  const searchStartedAtRef = useRef<number>(Date.now());
  const lastTrackedSearchRef = useRef<string>('');
  const handleQueryChange = useCallback((next: string) => {
    searchStartedAtRef.current = Date.now();
    setQuery(next);
  }, []);
  const [recreateTarget, setRecreateTarget] = useState<{
    template: CuratedAdTemplate;
    aspect: string;
  } | null>(null);

  const productCinemas = useMemo(
    () => cinemaTemplates.filter(item => PRODUCT_CINEMA_IDS.has(item.id)),
    [],
  );

  const allItemsByTab = useMemo<Record<AdsCollectionTabId, UnifiedCollectionItem[]>>(() => {
    const toCuratedItem = (item: CuratedAdTemplate): UnifiedCollectionItem => ({
      key: `curated:${item.id}`,
      kind: 'curated',
      badgeEn: item.badgeEn,
      curated: item,
    });

    const curatedByTab = (targetTab: Exclude<AdsCollectionTabId, 'all'>): UnifiedCollectionItem[] =>
      sTierCuratedPool
        .filter(item => classifyCuratedFormatTab(item) === targetTab)
        .map(toCuratedItem);

    const cinemaItems: UnifiedCollectionItem[] = productCinemas.map(cinema => ({
      key: `cinema:${cinema.id}`,
      kind: 'cinema',
      badgeEn: 'PRODUCT FILM',
      cinema,
    }));

    const mixStage = (
      curatedPool: readonly UnifiedCollectionItem[],
      extraWide: readonly UnifiedCollectionItem[] = [],
      extraMobile: readonly UnifiedCollectionItem[] = [],
    ): UnifiedCollectionItem[] => {
      const isWide = (it: UnifiedCollectionItem) =>
        it.kind === 'curated' && (WIDE_CURATED_SUITE_IDS.has(it.curated.id) || it.curated.aspect === '16:9');
      const isSquare = (it: UnifiedCollectionItem) =>
        it.kind === 'curated' &&
        (CURATED_SQUARE_IDS.has(it.curated.id) || SQUARE_CURATED_SUITE_IDS.has(it.curated.id) || it.curated.aspect === '1:1');
      const isMobile = (it: UnifiedCollectionItem) =>
        it.kind === 'curated' && (CURATED_MOBILE_TALL_IDS.has(it.curated.id) || it.curated.aspect === '9:16');

      const wideCurated = curatedPool.filter(isWide);
      const squareCurated = curatedPool.filter(it => !isWide(it) && isSquare(it));
      const mobileCurated = curatedPool.filter(it => !isWide(it) && !isSquare(it) && isMobile(it));
      const portraitCurated = curatedPool.filter(
        it => it.kind === 'curated' && !isWide(it) && !isSquare(it) && !isMobile(it),
      );
      return interleaveMixedFormats(
        portraitCurated,
        [...wideCurated, ...extraWide],
        squareCurated,
        [...mobileCurated, ...extraMobile],
      );
    };

    const ugcVideoItems = tiktokUgcVideoTemplates.filter(item => item.ugcTrack === 'ugc').map(toCuratedItem);
    const tiktokVideoItems = tiktokUgcVideoTemplates.filter(item => item.ugcTrack === 'tiktok').map(toCuratedItem);
    const mpProductItems = marketplaceImageTemplates.filter(item => item.formatTab === 'product').map(toCuratedItem);
    const mpLandingItems = marketplaceImageTemplates.filter(item => item.formatTab === 'landing').map(toCuratedItem);
    const mpPromoItems = marketplaceImageTemplates.filter(item => item.formatTab === 'promo').map(toCuratedItem);

    const productItems = [...mpProductItems, ...mixStage(curatedByTab('product'))];
    const landingItems = [
      ...mpLandingItems,
      ...mixStage(
        curatedByTab('landing'),
        cinemaItems.filter(it => resolveItemFormat(it).isWide),
        cinemaItems.filter(it => !resolveItemFormat(it).isWide),
      ),
    ];
    const ugcItems = [...ugcVideoItems, ...mixStage(curatedByTab('ugc'))];
    const tiktokItems = [...tiktokVideoItems, ...mixStage(curatedByTab('tiktok'))];
    const promoItems = [...mpPromoItems, ...mixStage(curatedByTab('promo'))];

    const allCurated = [
      ...mpProductItems,
      ...mpPromoItems,
      ...mpLandingItems,
      ...sTierCuratedPool.map(toCuratedItem),
    ];
    const featuredMix = mixStage(
      allCurated,
      cinemaItems.filter(it => resolveItemFormat(it).isWide),
      cinemaItems.filter(it => !resolveItemFormat(it).isWide),
    );

    return {
      all: [...ugcVideoItems, ...tiktokVideoItems, ...featuredMix],
      product: productItems,
      landing: landingItems,
      ugc: ugcItems,
      tiktok: tiktokItems,
      promo: promoItems,
    };
  }, [productCinemas]);

  const normalizedQuery = query.trim().toLowerCase();

  const currentItems = useMemo(() => {
    const base = allItemsByTab[tab];
    return base.filter(item => {
      if (industry !== 'all') {
        if (item.kind === 'curated') {
          const itemIndustry =
            TIKTOK_UGC_INDUSTRY_BY_ID[item.curated.id] ??
            MARKETPLACE_INDUSTRY_BY_ID[item.curated.id] ??
            classifyTemplateIndustry(item.curated);
          if (itemIndustry !== industry) return false;
        } else if (industry !== 'beauty') {
          return false;
        }
      }
      if (!normalizedQuery) return true;
      const format = resolveItemFormat(item);
      const formatHay = `${format.tagEn} ${format.ratio}`.toLowerCase();
      if (item.kind === 'curated') {
        const kitTitle = (item.curated.previewVideo || MARKETPLACE_TEMPLATE_IDS.has(item.curated.id))
          ? t(item.curated.titleEn)
          : formatKitStyleTitle(item.curated, t);
        const hay = `${kitTitle} ${item.curated.brand} ${item.curated.ugcTrack ?? ''} ${item.curated.titleEn} ${item.curated.subEn} ${t(item.curated.subEn)} ${item.badgeEn} ${t(item.badgeEn)} ${formatHay}`.toLowerCase();
        return hay.includes(normalizedQuery);
      }
      const hay = `${item.cinema.en.title} ${t(item.cinema.en.title)} ${item.badgeEn} ${formatHay}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [allItemsByTab, industry, normalizedQuery, t, tab]);

  const activeIndustryOption =
    KIT_INDUSTRY_OPTIONS.find(opt => opt.id === industry) ?? KIT_INDUSTRY_OPTIONS[0];

  const latestQueryRef = useRef(query);
  latestQueryRef.current = query;
  const latestResultCountRef = useRef(currentItems.length);
  latestResultCountRef.current = currentItems.length;

  useEffect(() => {
    if (!normalizedQuery) {
      lastTrackedSearchRef.current = '';
      return;
    }
    if (!active) return;
    if (lastTrackedSearchRef.current === normalizedQuery) return;
    const startedAt = searchStartedAtRef.current;
    const timer = window.setTimeout(() => {
      lastTrackedSearchRef.current = normalizedQuery;
      reportAdsTemplateSearch(
        latestQueryRef.current.trim(),
        latestResultCountRef.current,
        Math.max(0, Date.now() - startedAt),
      );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [active, normalizedQuery]);

  const justifiedRows = useMemo(() => {
    const formatted: FormattedItem[] = currentItems.map(item => ({
      item,
      format: resolveItemFormat(item),
    }));
    return chunkIntoJustifiedRows(formatted);
  }, [currentItems]);

  const curatedNavEntries = useMemo(
    () =>
      currentItems
        .filter((item): item is Extract<UnifiedCollectionItem, { kind: 'curated' }> => item.kind === 'curated')
        .map(item => ({
          template: item.curated,
          aspect: resolveItemFormat(item).ratio,
        })),
    [currentItems],
  );

  const recreateIndex = recreateTarget
    ? curatedNavEntries.findIndex(entry => entry.template.id === recreateTarget.template.id)
    : -1;

  const handleStepRecreate = useCallback(
    (delta: -1 | 1) => {
      if (curatedNavEntries.length <= 1 || recreateIndex < 0) return;
      const nextIndex = (recreateIndex + delta + curatedNavEntries.length) % curatedNavEntries.length;
      const nextEntry = curatedNavEntries[nextIndex];
      if (nextEntry) {
        setRecreateTarget({ template: nextEntry.template, aspect: nextEntry.aspect });
      }
    },
    [curatedNavEntries, recreateIndex],
  );

  const handleOpenCurated = (item: CuratedAdTemplate, format: TemplateFormatSpec, position: number) => {
    const trackingModality = resolveCuratedTemplateTrackingModality(item);
    reportAdsClick('ads_templates', 'open_template', {
      templateId: item.id,
      position,
      modality: trackingModality === 'video' ? 'video' : 'image',
      workTypeHint: trackingModality,
    });
    setRecreateTarget({ template: item, aspect: format.ratio });
  };

  const handleCreateSingleFromModal = (payload: RecreateSinglePayload) => {
    const resolvedPrompt = locale === 'zh-CN'
      ? (payload.template.promptZh || payload.template.promptEn)
      : (payload.template.promptEn || payload.template.promptZh);
    const customLines = [
      t('Brand / Product: {brand}', { brand: payload.brand }),
      payload.sellingPoint ? t('Selling point: {text}', { text: payload.sellingPoint }) : '',
      payload.priceTag ? t('Offer badge: {text}', { text: payload.priceTag }) : '',
      t('Aspect ratio: {aspect}', { aspect: payload.aspect }),
      resolvedPrompt,
    ].filter(Boolean).join('\n');
    setRecreateTarget(null);
    if (onCreate) {
      const modality = payload.template.createModality === 'video' ? 'video' : 'image';
      const references = payload.uploadedReference ? [payload.uploadedReference] : [];
      onCreate(
        mediaEditorDestination(modality === 'video' ? 'text-to-video' : 'text-to-image'),
        {
          modality,
          prompt: customLines,
          shotPreferences: { aspect: payload.aspect },
          references,
        },
      );
      return;
    }
    if (payload.template.skillId) {
      onSelectSkill(payload.template.skillId);
    }
  };

  const handleUpgradeToKitFromModal = (scenarioId: ScenarioId, payload: RecreateSinglePayload) => {
    setRecreateTarget(null);
    if (onApplyStyleTemplate) {
      onApplyStyleTemplate(
        payload.template,
        scenarioId,
        payload.uploadedReference ?? null,
        payload.customProductPreview ?? null,
      );
      return;
    }
    seedAdsStudioFromTemplate(scenarioId, payload, locale === 'zh-CN');
    onOpenScenario?.(scenarioId);
  };

  const handleOpenCinema = (cinema: CinemaTemplate, position: number) => {
    if (!onCreate) return;
    reportAdsClick('ads_templates', 'open_template', {
      templateId: cinema.id,
      position,
      modality: 'video',
    });
    onCreate(mediaEditorDestination(cinema.scene), {
      modality: 'video',
      prompt: cinema.en.prompt,
      shotPreferences: { aspect: cinema.aspect, duration: cinema.duration },
      references: [],
    });
  };

  return (
    <div className="om-ads-collection">
      <div ref={filtersBar.ref} className="om-ads-collection-nav" data-pin-on-overlap="">
        <div className="om-ads-collection-bar">
          <nav
            ref={tabsNavRef}
            className="om-design-scene-tabs om-ads-collection-tabs"
            data-indicator-ready={tabIndicator.ready ? 'true' : undefined}
            aria-label={t('Ad template categories')}
          >
            {tabIndicator.ready && (
              <span
                className="om-ads-tab-indicator"
                data-animated={tabIndicator.animated ? 'true' : undefined}
                aria-hidden="true"
                style={{
                  width: `${tabIndicator.width}px`,
                  height: `${tabIndicator.height}px`,
                  transform: `translate3d(${tabIndicator.x}px, ${tabIndicator.y}px, 0)`,
                }}
              />
            )}
            {COLLECTION_TABS.map(entry => {
              const isSelected = tab === entry.id;
              return (
                <Button
                  key={entry.id}
                  ref={node => {
                    tabButtonRefs.current[entry.id] = node;
                  }}
                  type="button"
                  size="sm"
                  variant="plain"
                  className="om-nav-item"
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() => handleSelectTab(entry.id)}
                >
                  {t(entry.labelKey)}
                </Button>
              );
            })}
          </nav>

          <div className="om-ads-collection-tools">
            <Menu
              align="end"
              className="om-sume-select-menu"
              aria-label={t('Filter by category')}
              trigger={
                <Button
                  variant="plain"
                  type="button"
                  className="om-ads-industry-select"
                  data-filtered={industry !== 'all' ? 'true' : undefined}
                  aria-label={t('Filter by category')}
                >
                  <span>{t(activeIndustryOption.labelKey)}</span>
                  <RiArrowDownSLine size={13} className="om-sume-select-caret" aria-hidden="true" />
                </Button>
              }
            >
              {KIT_INDUSTRY_OPTIONS.map(opt => (
                <MenuItem
                  key={opt.id}
                  className="om-sume-select-item"
                  data-selected={opt.id === industry ? 'true' : undefined}
                  onClick={() => {
                    if (opt.id !== industry) {
                      reportAdsClick('ads_templates', 'filter_option', { filterValue: opt.id });
                    }
                    setIndustry(opt.id);
                  }}
                >
                  <span className="om-sume-select-item-row">
                    <span>{t(opt.labelKey)}</span>
                    {opt.id === industry ? <RiCheckLine size={13} aria-hidden="true" /> : null}
                  </span>
                </MenuItem>
              ))}
            </Menu>
            <StageFilterSearch pinned={filtersBar.pinned} label={t('Search templates or category…')}
              value={query} onClear={() => handleQueryChange('')}>
              <GallerySearchField
                className="om-ads-template-search"
                label={t('Search templates or category…')}
                value={query}
                onChange={handleQueryChange}
              />
            </StageFilterSearch>
          </div>
        </div>
      </div>

      {currentItems.length === 0 ? (
        <div className="om-discovery-empty om-ads-collection-empty">
          <span>{t('No matching templates.')}</span>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            onClick={() => {
              reportAdsTemplateFilterClear();
              setQuery('');
              setIndustry('all');
            }}
          >
            {t('Clear search')}
          </Button>
        </div>
      ) : (
        <div
          key={`tab-panel-${tab}-${tabSlide.seq}`}
          className="om-ads-styles-section"
          data-slide-dir={tabSlide.dir}
        >
          <div className="om-ads-justified-rows">
            {justifiedRows.map((row, rowIndex) => {
              const trackList = row.entries.map(entry => `${entry.format.aspectNum.toFixed(4)}fr`);
              if (row.trailingSpacer > 0.05) {
                trackList.push(`${row.trailingSpacer.toFixed(4)}fr`);
              }
              // Keep below-the-fold template rows lazy so they never compete with the hero showcase on cold start.
              const eagerRow = false;
              return (
                <div
                  key={`row-${rowIndex}-${row.entries[0]?.item.key ?? 'empty'}`}
                  className="om-ads-justified-row"
                  style={{ gridTemplateColumns: trackList.join(' ') }}
                >
                  {row.entries.map(({ item, format }, colIndex) => {
                    const position = rowIndex * 4 + colIndex;
                    if (item.kind === 'curated') {
                      return (
                        <CollectionCuratedCard
                          key={item.key}
                          item={item.curated}
                          format={format}
                          eager={eagerRow}
                          active={active}
                          onSelect={() => handleOpenCurated(item.curated, format, position)}
                        />
                      );
                    }

                    return (
                      <CollectionCinemaCard
                        key={item.key}
                        cinema={item.cinema}
                        format={format}
                        eager={eagerRow}
                        onSelect={() => handleOpenCinema(item.cinema, position)}
                      />
                    );
                  })}
                  {row.trailingSpacer > 0.05 && <div className="om-ads-justified-spacer" aria-hidden="true" />}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {recreateTarget && (
        <AdsTemplateRecreateDialog
          draft={templateDraft}
          template={recreateTarget.template}
          initialAspect={recreateTarget.aspect}
          currentIndex={recreateIndex >= 0 ? recreateIndex : undefined}
          totalCount={curatedNavEntries.length > 0 ? curatedNavEntries.length : undefined}
          onStep={curatedNavEntries.length > 1 ? handleStepRecreate : undefined}
          onClose={() => setRecreateTarget(null)}
          onCreateSingle={handleCreateSingleFromModal}
          onUpgradeToKit={handleUpgradeToKitFromModal}
          onOpenSkill={onSelectSkill}
        />
      )}
    </div>
  );
}
