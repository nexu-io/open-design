import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import { FeaturedTemplateCard } from './FeaturedTemplateCard';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { LazyStyle } from '../common/LazyStyle';
import featuredTemplateWallCss from './featured-template-wall.css?inline';
import { normalizeTrackingTemplateId } from '@shared/tracking-config';
import { trackUiClick } from '../../tracking/tracert';
import { useLocation, useNavigate } from 'react-router';
import { ensureNonOverlappingLayout } from '@shared/canvas-graph';
import type { WorkflowTemplateCategory } from '@shared/types';
import {
  FEATURED_CANVAS_CASES,
  FEATURED_CATEGORIES as CATEGORIES,
  localizedFeaturedCategory,
  remixMetaLine,
  resolveFeaturedCaseCopy,
  type FeaturedCanvasCase,
  type FeaturedCategory,
} from '../../data/featuredCases';
import { resolveTemplateLocalization } from '@shared/prism-templates';
import { buildTemplatePreviewPath, buildWorkspacePath } from '../../router/paths';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { markCanvasPendingTemplateLayout } from '../canvas/useTemplateAutoLayout';
import {
  buildTemplateRemixPrompt,
  resolveTemplateMode,
  TemplateDetailModal,
} from './TemplateDetailModal';
import {
  filterVisibleCategories,
  sanitizeTemplateDisplayText,
  selectFeaturedCatalogTemplates,
} from './templateHelpers';
import { requestSuperAgentHandoff } from './superAgentHandoff';
import { isStudioEmbed } from '../../utils/studioEmbed';
import { stageFilterBar } from '../../../../../../shared/stage-filter-bar.ts';
import { cloudEnabled, isCloudGuest, requestHostAuth } from '../../api/cloud';

interface FeaturedTemplateWallProps {
  variant?: 'home' | 'page';
  headerRight?: ReactNode;
  busy: boolean;
  openingCaseId: string | null;
  onOpeningChange: (id: string | null) => void;
}

type ModeFilter = 'all' | 'canvas' | 'agent-remix';

const HOME_VISIBLE_LIMIT = 18;

function mapTemplateCategory(cat: WorkflowTemplateCategory): Exclude<FeaturedCategory, 'recommended'> {
  switch (cat) {
    case 'short-drama':
    case 'comic-drama':
    case 'pet-ip':
    case 'game-ad':
    case 'commercial':
    case 'mv':
      return cat;
    case 'lipsync':
    case '3d-stage':
    case 'custom':
    default:
      return 'workflow';
  }
}

const OFFICIAL_ORDER = new Map(FEATURED_CANVAS_CASES.map((item, index) => [item.id, index]));

function rankTemplate(item: FeaturedCanvasCase): number {
  if (!item.coverImage) return 2000 + (OFFICIAL_ORDER.get(item.id) ?? 0);
  const officialIdx = OFFICIAL_ORDER.get(item.id);
  if (officialIdx !== undefined) return 1000 + officialIdx;
  return 0;
}

export function FeaturedTemplateWall({
  variant = 'home',
  headerRight,
  busy,
  openingCaseId,
  onOpeningChange,
}: FeaturedTemplateWallProps) {
  const t = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const locale = useAppStore((s) => s.locale);
  const templates = useAppStore((s) => s.templates);
  const createProject = useAppStore((s) => s.createProject);
  const createProjectFromTemplate = useAppStore((s) => s.createProjectFromTemplate);
  const setNodes = useAppStore((s) => s.setNodes);
  const setEdges = useAppStore((s) => s.setEdges);
  const requestFocusNode = useAppStore((s) => s.requestFocusNode);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const [category, setCategory] = useState<FeaturedCategory>('recommended');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const handledQueryCategoryRef = useRef<string | null>(null);
  const handledQueryTemplateRef = useRef<string | null>(null);

  const featuredItems = useMemo<FeaturedCanvasCase[]>(() => {
    const serverById = new Map(templates.map((tpl) => [tpl.id, tpl]));
    const fallbackByServerId = new Map(
      FEATURED_CANVAS_CASES.filter((item) => item.serverTemplateId).map((item) => [item.serverTemplateId!, item]),
    );

    const toFeaturedCase = (tpl: (typeof templates)[number]): FeaturedCanvasCase => {
      const local = fallbackByServerId.get(tpl.id);
      const en = resolveTemplateLocalization(tpl.i18n, 'en-US');
      const cn = resolveTemplateLocalization(tpl.i18n, 'zh-CN');
      const mappedCategory = mapTemplateCategory(tpl.category);
      const kind: FeaturedCanvasCase['kind'] =
        tpl.kind ??
        (tpl.category === 'comic-drama'
          ? 'comic-drama'
          : tpl.category === 'short-drama'
            ? 'short-drama'
            : 'video');
      const coverImage = tpl.coverImageUrl ?? local?.coverImage;
      const sample =
        local?.sample ??
        (tpl.previewVideoUrl ? { poster: coverImage ?? '', video: tpl.previewVideoUrl } : undefined);
      return {
        id: local?.id ?? tpl.id,
        sample,
        serverTemplateId: tpl.id,
        category: mappedCategory,
        kind,
        aspectRatio: tpl.aspectRatio,
        titleZh: sanitizeTemplateDisplayText(cn?.name) || sanitizeTemplateDisplayText(tpl.name),
        titleEn: sanitizeTemplateDisplayText(en?.name) || sanitizeTemplateDisplayText(local?.titleEn) || sanitizeTemplateDisplayText(tpl.name),
        subtitleZh: sanitizeTemplateDisplayText(cn?.description) || sanitizeTemplateDisplayText(tpl.description),
        subtitleEn: sanitizeTemplateDisplayText(en?.description) || sanitizeTemplateDisplayText(local?.subtitleEn) || sanitizeTemplateDisplayText(tpl.description),
        badgeZh: sanitizeTemplateDisplayText(cn?.badge) || sanitizeTemplateDisplayText(tpl.badge) || '官方模板',
        badgeEn: sanitizeTemplateDisplayText(en?.badge) || sanitizeTemplateDisplayText(local?.badgeEn) || sanitizeTemplateDisplayText(tpl.badge) || 'Featured',
        nodeCount: tpl.nodeCount ?? tpl.nodes.length,
        estCost: tpl.estCost ?? '~$0.25',
        posterGradient: tpl.posterGradient ?? 'var(--otv-elevated)',
        posterAccent: tpl.posterAccent ?? 'var(--od-brand-primary, var(--otv-brand-primary))',
        posterTagZh: sanitizeTemplateDisplayText(cn?.posterTag) || sanitizeTemplateDisplayText(tpl.posterTag) || sanitizeTemplateDisplayText(tpl.tags[0]) || '模板',
        posterTagEn: sanitizeTemplateDisplayText(en?.posterTag) || sanitizeTemplateDisplayText(local?.posterTagEn) || sanitizeTemplateDisplayText(tpl.posterTag) || 'TEMPLATE',
        coverImage,
        coverPosition: tpl.coverImageUrl ? undefined : local?.coverPosition,
        durationLabel: tpl.durationLabel,
        episodesLabel: tpl.episodesLabel,
        sourceUrl: tpl.sourceUrl,
        creationPrompt: tpl.creationPrompt,
        models: tpl.models,
        beats: tpl.beats,
        workflowMode: tpl.workflowMode,
        nodes: tpl.nodes.length > 0 ? tpl.nodes : undefined,
        hasBundle: Boolean(tpl.bundleSha256),
        tags: tpl.tags,
        author: tpl.author,
        featured: tpl.featured,
        isOfficial: Boolean(local),
        ...(tpl.i18n ? { i18n: tpl.i18n } : {}),
      };
    };

    const selected = selectFeaturedCatalogTemplates(templates);
    if (selected.mode === 'catalog') {
      return selected.items.map(toFeaturedCase).sort((a, b) => rankTemplate(a) - rankTemplate(b));
    }

    const mappedRepoNew: FeaturedCanvasCase[] = selected.repoExtra
      .filter((tpl) => !fallbackByServerId.has(tpl.id))
      .map(toFeaturedCase);

    const fallbackItems = FEATURED_CANVAS_CASES.map((item): FeaturedCanvasCase => {
      const matched = item.serverTemplateId ? serverById.get(item.serverTemplateId) : undefined;
      if (!matched) return { ...item, isOfficial: true };
      const coverImage = matched.coverImageUrl ?? item.coverImage;
      const sample =
        item.sample ??
        (matched.previewVideoUrl ? { poster: coverImage ?? '', video: matched.previewVideoUrl } : undefined);
      return {
        ...item,
        isOfficial: true,
        category: mapTemplateCategory(matched.category),
        coverImage,
        sample,
        nodeCount: matched.nodeCount ?? (matched.nodes.length || item.nodeCount),
        creationPrompt: matched.creationPrompt ?? item.creationPrompt,
        durationLabel: matched.durationLabel ?? item.durationLabel,
        episodesLabel: matched.episodesLabel ?? item.episodesLabel,
        sourceUrl: matched.sourceUrl ?? item.sourceUrl,
        models: matched.models ?? item.models,
        beats: matched.beats ?? item.beats,
        workflowMode: matched.workflowMode ?? item.workflowMode,
        nodes: matched.nodes.length > 0 ? matched.nodes : item.nodes,
        hasBundle: Boolean(matched.bundleSha256),
        tags: matched.tags.length > 0 ? matched.tags : item.tags,
        author: matched.author ?? item.author,
      };
    });

    return [...mappedRepoNew, ...fallbackItems].sort((a, b) => {
      const diff = rankTemplate(a) - rankTemplate(b);
      return diff !== 0 ? diff : 0;
    });
  }, [templates]);

  // Resolve explicit modal previews/deep links (?template=...) against the visible catalog first,
  // then legacy inline cases so previously shared links still open while staying hidden from lists.
  const preview = useMemo(() => {
    if (!previewId) return null;
    const direct = featuredItems.find((item) => item.id === previewId || item.serverTemplateId === previewId);
    if (direct) return direct;
    const legacy = FEATURED_CANVAS_CASES.find((item) => item.id === previewId || item.serverTemplateId === previewId);
    return legacy ? { ...legacy, isOfficial: true } : null;
  }, [featuredItems, previewId]);

  useEffect(() => {
    const catParam = new URLSearchParams(location.search).get('category');
    if (catParam === handledQueryCategoryRef.current) return;
    handledQueryCategoryRef.current = catParam;
    if (catParam && CATEGORIES.some((c) => c.id === catParam)) {
      setCategory(catParam as FeaturedCategory);
    }
  }, [location.search]);

  useEffect(() => {
    const tplParam = new URLSearchParams(location.search).get('template');
    if (handledQueryTemplateRef.current === tplParam) return;
    if (isStudioEmbed() && handledQueryTemplateRef.current) {
      handledQueryTemplateRef.current = null;
      setPreviewId(null);
    }
    if (!tplParam) return;
    const found =
      featuredItems.find((item) => item.id === tplParam || item.serverTemplateId === tplParam) ??
      FEATURED_CANVAS_CASES.find((item) => item.id === tplParam || item.serverTemplateId === tplParam);
    if (found) {
      handledQueryTemplateRef.current = tplParam;
      setPreviewId(found.id);
    }
  }, [featuredItems, location.search]);

  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setModeFilter('all');
  }, [category]);

  const categoryItems = useMemo(() => {
    const byCat = category === 'recommended'
      ? featuredItems
      : featuredItems.filter((item) => item.category === category);
    const q = variant === 'page' ? searchQuery.trim().toLowerCase() : '';
    if (!q) return byCat;
    return byCat.filter((item) => {
      const locCopy = resolveFeaturedCaseCopy(item, locale);
      const hay = [
        locCopy.title,
        locCopy.subtitle,
        item.titleZh,
        item.titleEn,
        item.subtitleZh,
        item.subtitleEn,
        ...(locCopy.tags ?? []),
        ...(item.tags ?? []),
        ...(item.models ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [category, featuredItems, locale, searchQuery, variant]);

  const modeCounts = useMemo(() => {
    let canvas = 0;
    let remix = 0;
    for (const item of categoryItems) {
      const mode = resolveTemplateMode(item);
      if (mode === 'agent-remix') remix += 1;
      else canvas += 1;
    }
    return { all: categoryItems.length, canvas, remix };
  }, [categoryItems]);

  const items = useMemo(() => {
    const filtered = variant !== 'page' || modeFilter === 'all'
      ? categoryItems
      : categoryItems.filter((item) => {
          const mode = resolveTemplateMode(item);
          return modeFilter === 'agent-remix' ? mode === 'agent-remix' : mode !== 'agent-remix';
        });
    const visible = [...filtered];
    const title = (item: FeaturedCanvasCase) => resolveFeaturedCaseCopy(item, locale).title.trim().toLowerCase();
    // Only move a nearby alternative forward. Small catalogs can still show repeats.
    for (let i = 1; i < visible.length; i++) {
      const previous = visible[i - 1];
      const different = (item: FeaturedCanvasCase) =>
        (!previous.coverImage || previous.coverImage !== item.coverImage) && title(previous) !== title(item);
      if (different(visible[i])) continue;
      const offset = visible.slice(i + 1, i + 4).findIndex(different);
      if (offset >= 0) visible.splice(i, 0, ...visible.splice(i + 1 + offset, 1));
    }
    return visible;
  }, [categoryItems, locale, modeFilter, variant]);

  const displayedItems = variant === 'home'
    ? items.slice(0, HOME_VISIBLE_LIMIT)
    : items;
  const remainingCount = items.length - displayedItems.length;

  const onOpenCanvas = async (
    item: FeaturedCanvasCase,
    trigger: 'card_direct' | 'detail_modal' = 'card_direct',
    position?: number,
  ) => {
    if (item.route) {
      void navigate(item.route);
      return;
    }
    if (busy) return;
    if (isCloudGuest()) {
      const tplId = item.serverTemplateId ?? item.id;
      requestHostAuth(`/featured?template=${encodeURIComponent(tplId)}`, 'template_use');
      return;
    }
    const mode = resolveTemplateMode(item);
    const trackedTemplateId = normalizeTrackingTemplateId(item.serverTemplateId ?? item.id, true);
    trackUiClick(trigger === 'detail_modal' ? 'template_detail' : 'featured_wall', 'use_template', {
      ...(trackedTemplateId ? { template_id: trackedTemplateId } : {}),
      option_value: mode,
      trigger,
      ...(typeof position === 'number' ? { position } : {}),
    });
    onOpeningChange(item.id);
    try {
      const locCopy = resolveFeaturedCaseCopy(item, locale);
      const title = locCopy.title;
      const subtitle = locCopy.subtitle;
      let created;
      if (item.serverTemplateId && mode === 'canvas') {
        created = await createProjectFromTemplate(item.serverTemplateId, title);
        const targetCid = useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
        markCanvasPendingTemplateLayout(created.id, targetCid);
      } else if (item.buildGraph) {
        created = await createProject({
          name: title,
          kind: item.kind,
          aspectRatio: item.aspectRatio,
          description: subtitle,
        });
        const graph = item.buildGraph();
        const { nodes: laidOutNodes } = ensureNonOverlappingLayout(graph.nodes, graph.edges);
        const targetCid = useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
        markCanvasPendingTemplateLayout(created.id, targetCid);
        setNodes(laidOutNodes, false);
        setEdges(graph.edges, true);
      } else {
        const prompt = buildTemplateRemixPrompt(item, locale);
        const handoffToSuperAgent = isStudioEmbed() && !cloudEnabled('CanvasDirector');
        created = await createProject({
          name: title,
          kind: item.kind,
          aspectRatio: item.aspectRatio,
          description: subtitle,
          initialPrompt: prompt,
          launchAgent: false,
        });
        if (handoffToSuperAgent) {
          const cid = useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
          const handoff = await requestSuperAgentHandoff({
            prompt,
            title,
            projectId: created.id,
            ...(cid ? { canvasId: cid } : {}),
            aspectRatio: item.aspectRatio,
            autoSend: false,
          });
          if (handoff.handedOff && handoff.ok) {
            pushToast(
              zh ? `已基于「${title}」创建复刻项目，提示词已带入 SuperAgent` : `Created remix project for "${title}" in Super Agent`,
              'success',
            );
            return;
          }
        }
        const activeCanvas = useAppStore.getState().getActiveCanvas();
        const briefNode = activeCanvas?.nodes.find((n) => n.id === 'node-initial-prompt') ?? activeCanvas?.nodes[0];
        if (briefNode) {
          requestFocusNode(briefNode.id);
        }
      }
      const cid = useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
      void navigate(buildWorkspacePath(created.id, 'canvas', cid), {
        state: { remixedTemplateId: item.serverTemplateId },
      });
      pushToast(
        mode === 'canvas'
          ? (zh ? `已打开「${title}」，可直接微调或运行` : `Opened "${title}" in canvas`)
          : (!cloudEnabled('CanvasDirector')
            ? (zh ? `已基于「${title}」创建复刻项目，复刻提示词已写入画布首节点` : `Created remix project for "${title}" with a starter brief node`)
            : (zh ? `已基于「${title}」创建复刻项目，提示词已写入 AI 导演台` : `Created remix project for "${title}"`)),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to open template', 'error');
    } finally {
      onOpeningChange(null);
    }
  };

  const visibleCategories = useMemo(
    () => filterVisibleCategories(CATEGORIES, featuredItems, category),
    [featuredItems, category],
  );

  const openDetail = (item: FeaturedCanvasCase, position?: number) => {
    const trackedTemplateId = normalizeTrackingTemplateId(item.serverTemplateId ?? item.id, true);
    trackUiClick('featured_wall', 'open_template_detail', {
      ...(trackedTemplateId ? { template_id: trackedTemplateId } : {}),
      option_value: resolveTemplateMode(item),
      ...(typeof position === 'number' ? { position } : {}),
    });
    setPreviewId(item.id);
  };

  return (
    <section
      className={variant === 'home' ? 'otv-home-templates' : 'otv-featured-section'}
      data-testid={variant === 'home' ? 'home-featured-wall' : 'featured-wall'}
    >
      <LazyStyle id="otv-featured-template-wall" css={featuredTemplateWallCss} />
      {variant === 'page' ? (
        <div className="otv-featured-page-header">
          <div>
            <h1 className="otv-page-title">{t.community.featuredTitle}</h1>
            <div className="otv-muted otv-featured-page-subtitle">
              {t.community.featuredSubtitle}
              {featuredItems.length > 0 && !(modeCounts.canvas > 0 && modeCounts.remix > 0) &&
                ` · ${t.featuredWall.totalCount(featuredItems.length)}`}
            </div>
          </div>
          <div className="otv-featured-page-actions">
            <Input
              type="text"
              className="otv-featured-search"
              prefix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
              suffix={
                searchQuery ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label={t.featuredWall.clearSearch}
                    icon={<RiCloseLine size={12} aria-hidden="true" />}
                    onClick={() => setSearchQuery('')}
                  />
                ) : undefined
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.featuredWall.searchPlaceholder}
              aria-label={t.featuredWall.searchAria}
              data-testid="featured-search-input"
            />
            {headerRight}
          </div>
        </div>
      ) : (
        <div className="otv-featured-header">
          <h1>{t.home.featuredTemplates}</h1>
          <Button
            type="button"
            variant="ghost"
            className="otv-template-link"
            size="md"
            onClick={() => {
              trackUiClick('featured_wall', 'view_all_templates');
              void navigate('/featured');
            }}
          >
            {featuredItems.length > 8 ? `${t.featuredWall.allTemplates} (${featuredItems.length})` : t.featuredWall.allTemplates}
            <RiArrowRightLine size={13} aria-hidden="true" />
          </Button>
        </div>
      )}
      <div ref={isStudioEmbed() ? stageFilterBar : undefined} className="otv-featured-toolbar" data-pin-on-overlap="">
        <div className="otv-featured-tabs">
          {visibleCategories.map((tab) => (
            <Button
              key={tab.id}
              type="button"
              variant="plain"
              className={`otv-featured-tab ${category === tab.id ? 'active' : ''}`}
              aria-pressed={category === tab.id}
              onClick={() => {
                setCategory(tab.id);
                trackUiClick('featured_wall', 'filter_category', { option_value: tab.id });
              }}
            >
              {localizedFeaturedCategory(tab.id, locale)}
            </Button>
          ))}
        </div>

        {variant === 'page' && (modeCounts.canvas > 0 && modeCounts.remix > 0) && (
          <div className="otv-featured-mode-filters" role="group" aria-label={t.featuredWall.filterByMode}>
            {(
              [
                { id: 'all', label: `${t.featuredWall.all} ${modeCounts.all}` },
                { id: 'canvas', label: `${t.featuredWall.canvas} ${modeCounts.canvas}` },
                { id: 'agent-remix', label: `${t.featuredWall.aiRemix} ${modeCounts.remix}` },
              ] as const
            ).map((opt) => (
              <Button
                key={opt.id}
                type="button"
                variant="plain"
                className={`otv-featured-mode-btn ${modeFilter === opt.id ? 'active' : ''}`}
                aria-pressed={modeFilter === opt.id}
                data-testid={`featured-mode-${opt.id}`}
                onClick={() => {
                  setModeFilter(opt.id);
                  trackUiClick('featured_wall', 'filter_mode', { option_value: opt.id });
                }}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        )}
      </div>

      {displayedItems.length === 0 ? (
        <div className="otv-featured-empty">
          {searchQuery.trim()
            ? t.featuredWall.noMatchingTemplates
            : t.featuredWall.noCategoryTemplates}
        </div>
      ) : (
        <div className="otv-featured-grid" data-category={category}>
          {displayedItems.map((item, idx) => {
            const position = idx + 1;
            const locCopy = resolveFeaturedCaseCopy(item, locale);
            const title = locCopy.title;
            const subtitle = locCopy.subtitle;
            const durationOrEpisodes = locCopy.durationLabel || locCopy.episodesLabel;
            const sample = item.sample;
            const mode = resolveTemplateMode(item);
            const metaLine =
              mode === 'canvas'
                ? `${t.featuredWall.canvas} · ${item.nodeCount} ${t.featuredWall.nodes} · ${locCopy.durationLabel || item.estCost}${subtitle ? ` · ${subtitle}` : ''}`
                : mode === 'reference'
                  ? `${t.featuredWall.blueprint} · ${item.nodeCount} ${t.featuredWall.nodes}${locCopy.durationLabel ? ` · ${locCopy.durationLabel}` : ''}${subtitle ? ` · ${subtitle}` : ''}`
                  : remixMetaLine(locale, item.category, item.aspectRatio, durationOrEpisodes);

            return (
              <FeaturedTemplateCard
                key={item.id}
                mode={mode}
                title={title}
                subtitle={subtitle}
                metaLine={metaLine}
                coverImage={item.coverImage}
                coverPosition={item.coverPosition}
                coverLoading={idx < 6 ? 'eager' : 'lazy'}
                posterGradient={item.posterGradient}
                hasSample={!!sample}
                preview={{
                  label: `${t.home.previewSample} ${title}`,
                  testId: `home-poster-${item.id}`,
                  showPlay: variant === 'page' && !!sample,
                  onOpen: () => openDetail(item, position),
                }}
                actionTestId={variant === 'page' && item.serverTemplateId
                  ? `remix-template-${item.serverTemplateId}`
                  : `featured-case-${item.id}`}
                actionLabel={`${t.home.useTemplate} ${title}`}
                disabled={busy}
                loading={openingCaseId === item.id}
                onUse={() => void onOpenCanvas(item, 'card_direct', position)}
              />
            );
          })}
        </div>
      )}

      {variant === 'home' && remainingCount > 0 && (
        <div className="otv-featured-more">
          <Button
            type="button"
            variant="secondary"
            className="otv-template-link"
            size="md"
            onClick={() => {
              const target = category === 'recommended' ? '/featured' : `/featured?category=${encodeURIComponent(category)}`;
              void navigate(target);
            }}
          >
            {t.featuredWall.viewAllTemplates(items.length)}
            <RiArrowRightLine size={13} aria-hidden="true" />
          </Button>
        </div>
      )}

      <TemplateDetailModal
        item={preview}
        categories={CATEGORIES}
        allItems={featuredItems}
        busy={busy}
        openingCaseId={openingCaseId}
        onClose={() => {
          setPreviewId(null);
          if (isStudioEmbed() && handledQueryTemplateRef.current) {
            const params = new URLSearchParams(location.search);
            params.delete('template');
            void navigate({ search: params.toString() }, { replace: true });
          }
        }}
        onSelect={(next) => setPreviewId(next.id)}
        onSelectCategory={(nextCat) => setCategory(nextCat)}
        onRemix={(target) => void onOpenCanvas(target, 'detail_modal')}
        onPreviewCanvas={(target) => {
          const targetId = target.serverTemplateId ?? target.id;
          const trackedTemplateId = normalizeTrackingTemplateId(targetId, true);
          trackUiClick('template_detail', 'preview_template_canvas', {
            ...(trackedTemplateId ? { template_id: trackedTemplateId } : {}),
            option_value: resolveTemplateMode(target),
          });
          void navigate(buildTemplatePreviewPath(targetId));
        }}
      />
    </section>
  );
}
