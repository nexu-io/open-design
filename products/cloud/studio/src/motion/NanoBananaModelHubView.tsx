import { aspectRatioLabel } from './showcaseAspectRatio';
import './nanoBananaHub.css';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { Slider } from 'open-design-ui/slider';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { findMediaStudio } from '../../../shared/studio-catalog';
import { sceneDestination, studioDestination, type StudioDestination } from './creativeStudios';
import type { AssetDraft } from './AssetComposer';
import type { ModelHub } from './modelHubs';
import { useUnsentContent } from './unsentContent';
import { useNanoPrompts } from './model-hubs/useNanoPrompts';
import catalog from './model-hubs/nano-banana-3/catalog.json';
import { RiArrowLeftLine, RiArrowLeftSLine, RiArrowRightLine, RiArrowRightSLine, RiArrowRightUpLine, RiCloseLine, RiFileCopyLine, RiImageLine, RiSearchLine, RiSparklingLine } from 'open-design-ui/icons';

type AestheticTemplate = typeof catalog.aestheticTemplates[number];

const design = findMediaStudio('design')!;
const defaultImageDestination = studioDestination(design, 'text-to-image');

function columnsForWidth(width: number): number {
  return width >= 1180 ? 4 : width >= 820 ? 3 : width >= 520 ? 2 : 1;
}

function packMasonry<T extends { aspectRatio: number }>(items: T[], columnCount: number): T[][] {
  const cols: T[][] = Array.from({ length: columnCount }, () => []);
  const heights = new Array<number>(columnCount).fill(0);
  for (const item of items) {
    const target = heights.indexOf(Math.min(...heights));
    cols[target].push(item);
    heights[target] += 1 / Math.max(0.5, item.aspectRatio || 1) + 0.06;
  }
  return cols;
}

const DEFAULT_BRAND_TITLE = 'HYDRA 3 BOTANICAL SERUM';
const INITIAL_AESTHETIC_VISIBLE = 28;
const AESTHETIC_PAGE_STEP = 28;

type CoreFeatureTab = 'inpaint' | 'layers' | 'color-text' | 'upscale';
type LayerSubTab = 'cutout' | 'layers' | 'relight';
type UpscaleRes = '0.5K' | '2K' | '4K' | '8K';

const CORE_FEATURE_TABS: readonly { id: CoreFeatureTab; label: string }[] = [
  { id: 'inpaint', label: 'Local Inpainting' },
  { id: 'layers', label: 'Layers & Alpha' },
  { id: 'color-text', label: 'Color & Typography' },
  { id: 'upscale', label: '8K Upscale' },
];

const LAYER_MODES: Record<LayerSubTab, {
  label: string;
  badge: string;
  title: string;
  description: string;
  imageUrl: string;
  sceneId: string;
  prompt: string;
}> = {
  cutout: {
    label: 'Cutout',
    badge: 'Alpha PNG Cutout',
    title: 'One-click transparent PNG cutout with razor-clean hair and glass edges',
    description: 'Export production-ready transparent assets directly for e-commerce, posters, and Figma layouts.',
    imageUrl: 'https://banana3.live/showcase/sofa-cutout.webp',
    sceneId: 'remove-background',
    prompt: 'Clean isolated transparent PNG cutout of a modern boucle armchair with crisp edges and preserved fabric texture.',
  },
  layers: {
    label: 'Layers',
    badge: 'Smart Layer Split',
    title: 'Automatic subject, shadow, and background separation for effortless editing',
    description: 'Export separated subject and shadow layers directly for product pages, posters, and Figma layouts.',
    imageUrl: 'https://banana3.live/showcase/sofa-edit.webp',
    sceneId: 'image-edit',
    prompt: 'Separate the cream boucle armchair subject, soft contact shadow, and architectural room backdrop into clean editable layers.',
  },
  relight: {
    label: 'Relight',
    badge: 'Studio Relighting',
    title: 'Reshape studio lighting and natural cast shadows without altering product structure',
    description: 'Control color temperature, key-light angle, and soft shadow intensity using natural language.',
    imageUrl: 'https://banana3.live/showcase/sofa-relight.webp',
    sceneId: 'relight',
    prompt: 'Relight the boucle armchair with warm golden-hour window key light and soft architectural shadows while preserving upholstery texture.',
  },
};

const UPSCALE_LEVELS: readonly UpscaleRes[] = ['0.5K', '2K', '4K', '8K'];

const INPAINT_BEFORE_URL = 'https://banana3.live/showcase/speaker-studio.webp';
const INPAINT_AFTER_URL = 'https://banana3.live/showcase/speaker-room.webp';
const COLOR_TEXT_POSTER_URL = 'https://banana3.live/showcase/influencer-serum.webp';
const UPSCALE_MACRO_URL = 'https://banana3.live/showcase/piano-macro.webp';

export function NanoBananaModelHubView({
  hub,
  preferredModelId,
  pinDestinationModel = true,
  cloudNotice,
  onLaunchDraft,
}: {
  hub: ModelHub;
  preferredModelId?: string;
  pinDestinationModel?: boolean;
  cloudNotice?: { summary: string; gift?: string };
  onLaunchDraft: (destination: StudioDestination, draft: AssetDraft) => void;
}) {
  const { t, locale } = useI18n();
  const templateTitle = (item: AestheticTemplate) => locale === 'zh-CN' ? item.titleZh : item.titleEn;

  const [coreTab, setCoreTab] = useState<CoreFeatureTab>('layers');
  const [inpaintSplit, setInpaintSplit] = useState(52);
  const [layerMode, setLayerMode] = useState<LayerSubTab>('cutout');
  const [brandTitle, setBrandTitle] = useState(DEFAULT_BRAND_TITLE);
  useUnsentContent(() => Boolean(brandTitle.trim()) && brandTitle.trim() !== DEFAULT_BRAND_TITLE);
  const [brandHex, setBrandHex] = useState(catalog.colorTextSwatches[0]);
  const [upscaleRes, setUpscaleRes] = useState<UpscaleRes>('2K');
  const [upscaleZoom, setUpscaleZoom] = useState(145);

  const [aestheticCat, setAestheticCat] = useState<string>('all');
  const [aestheticQuery, setAestheticQuery] = useState('');
  const [aestheticLimit, setAestheticLimit] = useState(INITIAL_AESTHETIC_VISIBLE);

  const [activeId, setActiveId] = useState<string | null>(null);
  const { prompts, withPrompt } = useNanoPrompts(locale, `${aestheticCat}:${aestheticQuery}`, true);
  const [edit, setEdit] = useState<{ id: string; text: string }>();

  const toast = useToast();
  const masonryRef = useRef<HTMLDivElement>(null);
  const [masonryCount, setMasonryCount] = useState(() => columnsForWidth(typeof window !== 'undefined' ? window.innerWidth : 1280));

  useEffect(() => {
    const sync = () => {
      const width = masonryRef.current?.clientWidth || window.innerWidth;
      const next = columnsForWidth(width);
      setMasonryCount(prev => (prev === next ? prev : next));
    };
    sync();
    const el = masonryRef.current;
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (el) ro?.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, []);

  const aestheticCategoryMap = useMemo(
    () => new Map(catalog.aestheticCategories.map(cat => [cat.id, cat])),
    [],
  );

  const filteredAesthetics = useMemo(() => {
    const q = aestheticQuery.trim().toLowerCase();
    return catalog.aestheticTemplates.filter(item => {
      if (aestheticCat !== 'all' && item.category !== aestheticCat) return false;
      if (!q) return true;
      return (
        item.titleZh.toLowerCase().includes(q)
        || item.titleEn.toLowerCase().includes(q)
        || item.subtitleZh.toLowerCase().includes(q)
        || item.subtitleEn.toLowerCase().includes(q)
        || item.prompt.toLowerCase().includes(q)
        || prompts?.[item.id]?.toLowerCase().includes(q)
      );
    });
  }, [aestheticCat, aestheticQuery, prompts]);

  const visibleAesthetics = useMemo(
    () => filteredAesthetics.slice(0, aestheticLimit),
    [filteredAesthetics, aestheticLimit],
  );

  const masonryColumns = useMemo(
    () => packMasonry(visibleAesthetics, Math.min(masonryCount, Math.max(1, visibleAesthetics.length))),
    [visibleAesthetics, masonryCount],
  );

  const activeIndex = activeId ? visibleAesthetics.findIndex(item => item.id === activeId) : -1;
  const activeItem = activeIndex >= 0 ? visibleAesthetics[activeIndex] : null;

  const originalPrompt = activeItem && (prompts?.[activeItem.id] || activeItem.prompt);
  const lightboxPrompt = edit && edit.id === activeId ? edit.text : originalPrompt ?? '';
  useEffect(() => setEdit(undefined), [activeId]);

  useEffect(() => {
    if (!activeId || visibleAesthetics.length <= 1) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (activeIndex < 0) return;
        event.preventDefault();
        const nextIdx = (activeIndex + (event.key === 'ArrowRight' ? 1 : -1) + visibleAesthetics.length) % visibleAesthetics.length;
        setActiveId(visibleAesthetics[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeId, activeIndex, visibleAesthetics]);

  const copyPrompt = async (prompt: string) => {
    const text = prompt.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.showToast(t('Copied'), 'info', 'feedback');
    } catch {
      toast.showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
    }
  };

  const launchRemix = (item: AestheticTemplate, text: string) => {
    const destination = pinDestinationModel && preferredModelId
      ? sceneDestination(defaultImageDestination.scene, defaultImageDestination, preferredModelId)
      : defaultImageDestination;
    const prompt = text.trim();
    const title = templateTitle(item);
    const draft: AssetDraft = {
      modality: 'image',
      prompt,
      preferredModel: preferredModelId,
      shotPreferences: { aspect: aspectRatioLabel(item.aspectRatio) },
      guideExample: {
        title,
        prompt,
        poster: item.imageUrl,
        posterAspect: item.aspectRatio,
      },
      references: [],
    };
    setActiveId(null);
    onLaunchDraft(destination, draft);
  };

  const launchFeaturePrompt = (prompt: string, title: string, poster: string, sceneId?: string) => {
    const baseDest = sceneId ? studioDestination(design, sceneId) : defaultImageDestination;
    const destination = pinDestinationModel && preferredModelId
      ? sceneDestination(baseDest.scene, baseDest, preferredModelId)
      : baseDest;
    const draft: AssetDraft = {
      modality: 'image',
      prompt: prompt.trim(),
      preferredModel: preferredModelId,
      shotPreferences: { aspect: '16:9' },
      guideExample: {
        title,
        prompt: prompt.trim(),
        poster,
        posterAspect: 16 / 9,
      },
      references: [],
    };
    onLaunchDraft(destination, draft);
  };

  const activeLayer = LAYER_MODES[layerMode];
  const upscaleBlurPx = upscaleRes === '0.5K' ? 2.4 : upscaleRes === '2K' ? 0.6 : 0;

  return (
    <main className="om-explore om-model-hub-page">
      <div className="om-discovery-page om-model-hub om-model-hub-showcase" data-hub={hub.id}>
        <h1 className="sr-only">{hub.latestModel}</h1>
        {cloudNotice && (
          <div className="om-muted" role="status">
            <p>{cloudNotice.summary}</p>
            {cloudNotice.gift && <p>{cloudNotice.gift}</p>}
          </div>
        )}

        <section className="om-nb3-core" aria-label={t('Core Features')}>
          <div className="om-nb3-core-head">
            <h2 className="om-nb3-core-title">{t('Core Features')}</h2>
            <Tabs
              variant="text"
              size="mini"
              value={coreTab}
              onValueChange={value => setCoreTab(value as CoreFeatureTab)}
              className="contents"
            >
              <TabsList className="om-nb3-filter-bar" aria-label={t('Core feature tabs')}>
                {CORE_FEATURE_TABS.map(tab => (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    className="om-nb3-filter-pill"
                    data-active={coreTab === tab.id ? 'true' : undefined}
                  >
                    <span>{t(tab.label)}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>

          <div className="om-nb3-core-grid">
            {coreTab === 'inpaint' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-compare">
                  <img
                    src={INPAINT_AFTER_URL}
                    alt={t('Background replaced')}
                    className="om-nb3-stage-img"
                    referrerPolicy="no-referrer"
                  />
                  <div
                    className="om-nb3-compare-before"
                    style={{ clipPath: `inset(0 ${100 - inpaintSplit}% 0 0)` }}
                  >
                    <img
                      src={INPAINT_BEFORE_URL}
                      alt={t('Original image')}
                      className="om-nb3-stage-img"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <div className="om-nb3-compare-divider" style={{ left: `${inpaintSplit}%` }} aria-hidden="true">
                    <span className="om-nb3-compare-handle">
                      <RiArrowLeftLine size={11} />
                      <RiArrowRightLine size={11} />
                    </span>
                  </div>
                  <span className="om-nb3-stage-pill om-nb3-stage-pill-left">{t('Original image')}</span>
                  <span className="om-nb3-stage-pill om-nb3-stage-pill-right">{t('Background only')}</span>
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{t('Local Inpainting')}</span>
                  <h3 className="om-nb3-panel-heading">{t('Local Inpainting')}</h3>
                  <p className="om-nb3-panel-desc">
                    {t('Natural-language guided editing for fast background and object swaps.')}
                  </p>
                  <div className="om-nb3-slider-row">
                    <div className="om-nb3-slider-meta">
                      <span>{t('Compare')}</span>
                      <strong>{inpaintSplit}%</strong>
                    </div>
                    <Slider
                      label={t('Inpaint comparison slider')}
                      min={4}
                      max={96}
                      step={1}
                      value={inpaintSplit}
                      onPreview={value => setInpaintSplit(Math.round(value))}
                      onCommit={value => setInpaintSplit(Math.round(value))}
                      className="om-nb3-range"
                    />
                  </div>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        'Place the minimalist studio smart speaker into a sunlit Scandinavian living room on a warm oak console while keeping the speaker body intact.',
                        t('Local Inpainting'),
                        INPAINT_AFTER_URL,
                        'image-edit',
                      )}
                    >
                      <RiSparklingLine size={15} />
                      <span>{t('Try now')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}

            {coreTab === 'layers' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-checker">
                  <img
                    src={activeLayer.imageUrl}
                    alt={t(activeLayer.title)}
                    className="om-nb3-stage-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{t(activeLayer.badge)}</span>
                  <h3 className="om-nb3-panel-heading">{t(activeLayer.title)}</h3>
                  <Tabs
                    variant="text"
                    size="mini"
                    value={layerMode}
                    onValueChange={value => setLayerMode(value as LayerSubTab)}
                    className="contents"
                  >
                    <TabsList className="om-nb3-subtabs" aria-label={t('Layer studio modes')}>
                      {(['cutout', 'layers', 'relight'] as const).map(modeId => {
                        const mode = LAYER_MODES[modeId];
                        return (
                          <TabsTrigger
                            key={modeId}
                            value={modeId}
                            className="om-nb3-subtab"
                            data-active={layerMode === modeId ? 'true' : undefined}
                          >
                            <span>{t(mode.label)}</span>
                          </TabsTrigger>
                        );
                      })}
                    </TabsList>
                  </Tabs>
                  <p className="om-nb3-panel-desc">{t(activeLayer.description)}</p>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        activeLayer.prompt,
                        t(activeLayer.badge),
                        activeLayer.imageUrl,
                        activeLayer.sceneId,
                      )}
                    >
                      <RiSparklingLine size={15} />
                      <span>{t('Try now')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}

            {coreTab === 'color-text' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-poster">
                  <img
                    src={COLOR_TEXT_POSTER_URL}
                    alt={brandTitle}
                    className="om-nb3-stage-img"
                    referrerPolicy="no-referrer"
                  />
                  <div className="om-nb3-poster-scrim" aria-hidden="true" />
                  <span className="om-nb3-poster-hex" style={{ backgroundColor: brandHex }}>
                    {`HEX · ${brandHex} · Albert Sans`}
                  </span>
                  <div className="om-nb3-poster-overlay">
                    <strong className="om-nb3-poster-title">{brandTitle || DEFAULT_BRAND_TITLE}</strong>
                    <span className="om-nb3-poster-sub">
                      {t('Precision multilingual poster typography locked to your brand HEX palette')}
                    </span>
                  </div>
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{t('Editable SVG & Brand Lock')}</span>
                  <p className="om-nb3-panel-desc">
                    {t('Render exact brand HEX palettes and crisp multilingual typography with live copy and color control.')}
                  </p>
                  <label className="om-nb3-field">
                    <span className="om-nb3-field-meta">
                      <span>{t('Headline')}</span>
                      <small>{t('Editable')}</small>
                    </span>
                    <Input
                      size="large"
                      type="text"
                      value={brandTitle}
                      className="om-nb3-text-input"
                      inputClassName="px-0"
                      onChange={event => setBrandTitle(event.target.value)}
                    />
                  </label>
                  <div className="om-nb3-field">
                    <span className="om-nb3-field-meta">
                      <span>{t('Brand color')}</span>
                      <strong>{brandHex}</strong>
                    </span>
                    <div className="om-nb3-swatches">
                      {catalog.colorTextSwatches.map(hex => (
                        <Button
                          key={hex}
                          type="button"
                          variant="plain"
                          aria-label={hex}
                          aria-pressed={brandHex === hex}
                          className="om-nb3-swatch"
                          data-active={brandHex === hex ? 'true' : undefined}
                          style={{ backgroundColor: hex }}
                          onClick={() => setBrandHex(hex)}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        `Editorial skincare campaign poster featuring a botanical serum bottle with crisp headline typography "${brandTitle.trim() || DEFAULT_BRAND_TITLE}" locked to brand accent color ${brandHex}, studio lighting, 8K print clarity.`,
                        brandTitle.trim() || DEFAULT_BRAND_TITLE,
                        COLOR_TEXT_POSTER_URL,
                        'text-to-image',
                      )}
                    >
                      <RiSparklingLine size={15} />
                      <span>{t('Generate')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}

            {coreTab === 'upscale' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-zoom">
                  <img
                    src={UPSCALE_MACRO_URL}
                    alt={t('Piano strings macro preview')}
                    className="om-nb3-stage-img om-nb3-stage-zoom-img"
                    style={{
                      transform: `scale(${upscaleZoom / 100})`,
                      filter: upscaleBlurPx ? `blur(${upscaleBlurPx}px)` : 'none',
                    }}
                    referrerPolicy="no-referrer"
                  />
                  <span className="om-nb3-stage-pill om-nb3-stage-pill-left">{`${upscaleRes} · ${upscaleZoom}%`}</span>
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{t('Ultra HD Upscale')}</span>
                  <h3 className="om-nb3-panel-heading">
                    {t('Go from 0.5K drafts to 4K / 8K print-ready macro clarity')}
                  </h3>
                  <Tabs
                    variant="text"
                    size="mini"
                    value={upscaleRes}
                    onValueChange={value => setUpscaleRes(value as UpscaleRes)}
                    className="contents"
                  >
                    <TabsList className="om-nb3-subtabs" aria-label={t('Resolution presets')}>
                      {UPSCALE_LEVELS.map(level => (
                        <TabsTrigger
                          key={level}
                          value={level}
                          className="om-nb3-subtab"
                          data-active={upscaleRes === level ? 'true' : undefined}
                        >
                          <span>{level}</span>
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                  <div className="om-nb3-slider-row">
                    <div className="om-nb3-slider-meta">
                      <span>{t('Zoom')}</span>
                      <strong>{upscaleZoom}%</strong>
                    </div>
                    <Slider
                      label={t('Upscale zoom level')}
                      min={100}
                      max={220}
                      step={5}
                      value={upscaleZoom}
                      onPreview={value => setUpscaleZoom(Math.round(value))}
                      onCommit={value => setUpscaleZoom(Math.round(value))}
                      className="om-nb3-range"
                    />
                  </div>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        `Ultra-sharp ${upscaleRes} macro photography of grand piano copper strings and brass tuning pins, fine metallic brush grain, shallow depth of field, print-ready clarity.`,
                        t('Ultra HD Upscale'),
                        UPSCALE_MACRO_URL,
                        'text-to-image',
                      )}
                    >
                      <RiSparklingLine size={15} />
                      <span>{t('Try now')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="om-nb3-section" aria-label={t('Creative Visual Templates')}>
          <h2 className="om-nb3-core-title">{t('Creative Visual Templates')}</h2>
          <div className="om-nb3-toolbar">
            <Tabs
              variant="text"
              size="mini"
              value={aestheticCat}
              onValueChange={value => {
                setAestheticCat(String(value));
                setAestheticLimit(INITIAL_AESTHETIC_VISIBLE);
              }}
              className="contents"
            >
              <TabsList className="om-nb3-filter-bar" aria-label={t('Visual template categories')}>
                {catalog.aestheticCategories.map(cat => (
                  <TabsTrigger
                    key={cat.id}
                    value={cat.id}
                    className="om-nb3-filter-pill"
                    data-active={aestheticCat === cat.id ? 'true' : undefined}
                  >
                    <span>{t(cat.en, undefined, 'visual template category')}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <Input
              size="default"
              type="search"
              className="om-nb3-search rounded-full"
              prefix={<RiSearchLine size={14} className="text-text-muted" />}
              value={aestheticQuery}
              placeholder={t('Search visual templates…')}
              aria-label={t('Search visual templates')}
              onChange={event => {
                setAestheticQuery(event.target.value);
                setAestheticLimit(INITIAL_AESTHETIC_VISIBLE);
              }}
            />
          </div>

          <div ref={masonryRef}>
            {visibleAesthetics.length === 0 ? (
              <div className="om-nb3-empty">
                {t('No matching visual templates found.')}
              </div>
            ) : (
              <div key={`nb3-aesthetic-${aestheticCat}`} className="om-hub-masonry">
                {masonryColumns.map((column, colIndex) => (
                  <div
                    key={colIndex}
                    className="om-hub-masonry-col"
                    style={{ animationDelay: `${colIndex * 24}ms` }}
                  >
                    {column.map(item => {
                      const title = templateTitle(item);
                      return (
                        <div key={item.id} className="om-hub-showcase-card">
                          <div className="om-hub-showcase-media" style={{ aspectRatio: String(item.aspectRatio) }}>
                            <Button
                              type="button"
                              variant="plain"
                              className="om-hub-showcase-open"
                              aria-label={title}
                              onClick={() => withPrompt(item.id, item.prompt, () => setActiveId(item.id))}
                            >
                              <img src={item.imageUrl} alt={title} loading="lazy" referrerPolicy="no-referrer" />
                              <span
                                className="om-hub-showcase-kind"
                                data-kind="image"
                                title={t('Image template')}
                              >
                                <RiImageLine size={11} />
                              </span>
                            </Button>
                            <div className="om-hub-showcase-overlay">
                              <strong className="om-hub-showcase-title" title={title} aria-hidden="true">{title}</strong>
                              <Button
                                type="button"
                                variant="plain"
                                className="om-hub-showcase-cta"
                                onClick={() => withPrompt(item.id, item.prompt, prompt => launchRemix(item, prompt))}
                              >
                                <span>{t('Remix this')}</span>
                                <RiArrowRightUpLine size={13} />
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {filteredAesthetics.length > visibleAesthetics.length && (
            <div className="om-nb3-more-row">
              <Button
                type="button"
                variant="plain"
                className="om-nb3-more-btn"
                onClick={() => setAestheticLimit(prev => prev + AESTHETIC_PAGE_STEP)}
              >
                <span>
                  {t('Load more ({count} remaining)', { count: filteredAesthetics.length - visibleAesthetics.length })}
                </span>
              </Button>
            </div>
          )}
        </section>
      </div>

      {activeItem && prompts && (
        <Modal
          open
          title={templateTitle(activeItem)}
          footer={null}
          className="om-od-modal-shell"
          onOpenChange={open => {
            if (!open) setActiveId(null);
          }}
        >
          <div
            className="om-hub-lightbox-shell w-[min(1240px,calc(100vw-32px))]!"
            onClick={event => {
              if (event.target === event.currentTarget) setActiveId(null);
            }}
          >
            {visibleAesthetics.length > 1 && activeIndex >= 0 && (
              <Button
                type="button"
                variant="plain"
                className="om-hub-lightbox-nav"
                aria-label={t('Previous showcase')}
                onClick={() => {
                  const nextIdx = (activeIndex - 1 + visibleAesthetics.length) % visibleAesthetics.length;
                  setActiveId(visibleAesthetics[nextIdx].id);
                }}
              >
                <RiArrowLeftSLine size={22} />
              </Button>
            )}

            <div className="om-hub-lightbox">
              <img
                className="om-hub-lightbox-aura"
                src={activeItem.imageUrl}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
              />
              <div className="om-hub-lightbox-stage">
                <div
                  className="om-hub-lightbox-media"
                  data-portrait={activeItem.aspectRatio < 0.9 ? 'true' : undefined}
                  style={{ aspectRatio: String(activeItem.aspectRatio) }}
                >
                  <img src={activeItem.imageUrl} alt={templateTitle(activeItem)} referrerPolicy="no-referrer" />
                </div>
              </div>

              <aside className="om-hub-lightbox-panel">
                <div className="om-hub-lightbox-top">
                  <span className="om-hub-lightbox-index">
                    {activeIndex >= 0
                      ? `${String(activeIndex + 1).padStart(2, '0')} / ${String(visibleAesthetics.length).padStart(2, '0')}`
                      : hub.latestModel}
                  </span>
                  <div className="om-hub-lightbox-top-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-lightbox-close"
                      aria-label={t('Close preview')}
                      onClick={() => setActiveId(null)}
                    >
                      <RiCloseLine size={18} />
                    </Button>
                  </div>
                </div>

                <div className="om-hub-lightbox-heading">
                  <h2 className="om-hub-lightbox-title">{templateTitle(activeItem)}</h2>
                  <div className="om-hub-lightbox-chips">
                    <span>{hub.latestModel}</span>
                    <span>{(() => {
                      const cat = aestheticCategoryMap.get(activeItem.category);
                      return cat ? t(cat.en, undefined, 'visual template category') : activeItem.category;
                    })()}</span>
                    <span>{aspectRatioLabel(activeItem.aspectRatio)}</span>
                  </div>
                </div>

                <div className="om-hub-lightbox-prompt-box">
                  <div className="om-hub-lightbox-prompt-head">
                    <span>{t('Prompt')}</span>
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-lightbox-copy"
                      onClick={() => void copyPrompt(lightboxPrompt)}
                    >
                      <RiFileCopyLine size={13} />
                      <span>{t('Copy')}</span>
                    </Button>
                  </div>
                  <div
                    className="om-hub-lightbox-prompt-field"
                    onMouseDown={event => {
                      if (event.target === event.currentTarget) {
                        event.preventDefault();
                        event.currentTarget.querySelector('textarea')?.focus();
                      }
                    }}
                  >
                    <textarea
                      className="om-hub-lightbox-prompt"
                      aria-label={t('Prompt')}
                      value={lightboxPrompt}
                      onChange={event => setEdit({ id: activeItem.id, text: event.target.value })}
                      rows={6}
                    />
                  </div>
                </div>

                <div className="om-hub-lightbox-actions">
                  <Button
                    type="button"
                    variant="plain"
                    className="om-hub-lightbox-cta"
                    onClick={() => launchRemix(activeItem, lightboxPrompt)}
                  >
                    <span>{t('Remix this look')}</span>
                  </Button>
                </div>
              </aside>
            </div>

            {visibleAesthetics.length > 1 && activeIndex >= 0 && (
              <Button
                type="button"
                variant="plain"
                className="om-hub-lightbox-nav"
                aria-label={t('Next showcase')}
                onClick={() => {
                  const nextIdx = (activeIndex + 1) % visibleAesthetics.length;
                  setActiveId(visibleAesthetics[nextIdx].id);
                }}
              >
                <RiArrowRightSLine size={22} />
              </Button>
            )}
          </div>
        </Modal>
      )}
      <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
    </main>
  );
}
