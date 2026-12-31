import { RemixIcon } from '../icons/RemixIcons';
import { useStudioPortalContainer } from '../components/ui/PortalContainer';
import { useEffect, useRef, useState } from 'react';
import type { gamePropPalettes } from '../../../shared/game-prop-palettes';
import { Select } from '../components/ui/Select';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Skeleton } from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18n';
import { newTrackingId } from '../motion/reporting';
import { trackV2ElementClicked, trackV2SearchFinished } from '../motion/trackingV2';
import { motionApi } from '../motion/useWorkspace';
import { catalogDownloadPrompt, catalogUseInGamePrompt, type CatalogDimension, type CatalogModel } from '../../../shared/model-catalog';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import './modelCatalog.css';
import { RiCloseLine, RiExternalLinkLine, RiPauseFill, RiPlayFill, RiSearchLine, RiStackLine } from 'open-design-ui/icons';

export type { CatalogDimension };

const modelQueries = [
  ['Built-in Kits', 'opengame-kits'],
  ['Characters', 'character'], ['Animals', 'animal'], ['Vegetation', 'tree'],
  ['Buildings', 'building'], ['Furniture', 'furniture'], ['Vehicles', 'vehicle'], ['Props', 'crate'], ['Animation', 'animation'],
] as const;

const paletteLabels = { original: 'Original', glacier: 'Glacier', ember: 'Ember' } satisfies Record<keyof typeof gamePropPalettes, string>;

const spriteQueries = [
  ['Character sprites', 'character'], ['Animation frames', 'sprite animation'], ['Visual effects', 'explosion'],
  ['Tilesets', 'tileset'], ['UI icons', 'icon'], ['Backgrounds', 'background'],
] as const;

const textureQueries = [
  ['Brick', 'brick'], ['Grass', 'grass'], ['Wood', 'wood'], ['Stone', 'stone'],
  ['Metal', 'metal'], ['Sand', 'sand'], ['Asphalt', 'asphalt'], ['Snow ground', 'snow'],
] as const;

const audioQueries = [
  ['UI sounds', 'ui'], ['Impacts', 'impact'], ['Arcade', 'digital'], ['Sci-Fi', 'sci-fi'],
  ['RPG', 'rpg'], ['Casino', 'casino'], ['Jingles', 'jingles'],
] as const;

const dimensionTabs: readonly [CatalogDimension, string][] = [
  ['2d', '2D'],
  ['3d', '3D'],
  ['texture', 'Textures'],
  ['audio', 'Audio'],
];

const providersByHost: Record<string, string> = {
  '3dassets.dev': '3DAssets.dev', 'polyfork.dev': 'PolyFork', 'grab3d.com': 'Grab3D',
  'polyhaven.com': 'Poly Haven', 'ambientcg.com': 'ambientCG', 'blenderkit.com': 'BlenderKit', 'blendkit.com': 'BlenderKit',
  'commons.wikimedia.org': 'Wikimedia Commons', 'opengameart.org': 'OpenGameArt',
  'app.gazebosim.org': 'Gazebo Fuel', 'kenney.nl': 'Kenney', 'itch.io': 'itch.io',
};

function officialPage(model: CatalogModel) {
  if (!model.sourceUrl || !URL.canParse(model.sourceUrl)) return undefined;
  const url = new URL(model.sourceUrl);
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : undefined;
}

function providerName(model: CatalogModel) {
  if (model.provider === 'opengame-kits') return 'OpenGame Kits';
  const source = officialPage(model);
  if (source?.hostname.endsWith('.itch.io')) return 'itch.io';
  return source && providersByHost[source.hostname.replace(/^www\./, '')] || model.provider;
}

function ModelThumbnail({ model, preview, audioPlaying, onToggleAudio }: {
  model: CatalogModel;
  preview: boolean;
  audioPlaying?: boolean;
  onToggleAudio?: () => void;
}) {
  const { t } = useI18n();
  const portalContainer = useStudioPortalContainer();
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const ready = imageState === 'ready';
  return <div className="om-model-thumbnail motion-asset-stage">
    {model.thumbnailUrl && imageState !== 'failed' ? <>
      {!ready && <Skeleton className="om-model-image-placeholder" />}
      <img alt="" loading="lazy" decoding="async" src={model.thumbnailUrl} data-ready={ready} onLoad={async event => {
        const image = event.currentTarget;
        try { await image.decode?.(); setImageState('ready'); }
        catch { setImageState('failed'); }
      }} onError={() => setImageState('failed')} />
    </> : <span className="om-model-image-fallback"><RiStackLine size={24} />{t('Preview unavailable')}</span>}
    {model.audioPreviewUrl && onToggleAudio && <Button type="button" variant="secondary" size="xs" className="om-model-preview-button"
      aria-pressed={Boolean(audioPlaying)} onClick={onToggleAudio}>
      {audioPlaying ? <RiPauseFill size={13} /> : <RiPlayFill size={13} />}
      {audioPlaying ? t('Pause') : t('Listen')}
    </Button>}
    {preview && !model.audioPreviewUrl && ready && <Dialog.Root>
      <Dialog.Trigger render={<Button variant="secondary" size="xs" className="om-model-preview-button" />}>
        {t('Preview image')}
      </Dialog.Trigger>
      <Dialog.Portal container={portalContainer}>
        <Dialog.Backdrop className="om-sa-lightbox-backdrop" />
        <Dialog.Popup className="om-sa-lightbox-popup">
          <div className="om-sa-lightbox-head">
            <div className="om-sa-lightbox-title">
              <Dialog.Title className="om-sa-lightbox-heading">{model.title}</Dialog.Title>
              <span className="om-sa-lightbox-sub">{t('Preview image')} · {providerName(model)}</span>
            </div>
            <Dialog.Close render={<Button size="xs" variant="ghost" aria-label={t('Close')} icon={<RiCloseLine size={16} />} />} />
          </div>
          <div className="om-sa-lightbox-stage"><img className="om-sa-lightbox-img" src={model.thumbnailUrl} alt={model.title} /></div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>}
  </div>;
}

type Notify = (message: string, tone: 'info' | 'error') => void;

function CatalogPlaceholders({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => <li key={index} aria-hidden="true" className="om-model-placeholder">
    <Skeleton className="om-model-thumbnail" />
    <div className="om-model-details">
      <div className="om-model-placeholder-title"><Skeleton animated={false} /></div>
      <div className="om-model-credit"><Skeleton animated={false} /></div>
      <Skeleton className="om-model-placeholder-action" animated={false} />
    </div>
  </li>);
}

export function ModelCatalogView({ query, dimension, conversationId, onAskAgent, onDimension, onQuery, reloadKey, acquire, notify, inline = false }: {
  inline?: boolean;
  query: string;
  dimension: CatalogDimension;
  conversationId?: string;
  onAskAgent?: (conversationId: string, prompt: string) => void;
  onDimension: (dimension: CatalogDimension) => void;
  onQuery: (query: string) => void;
  reloadKey: number;
  acquire: (id: string) => Promise<{ filePath?: string } | void>;
  notify?: Notify;
}) {
  const { t, locale } = useI18n();
  const [draft, setDraft] = useState(query);
  const [attempt, setAttempt] = useState(0);
  const [results, setResults] = useState<CatalogModel[] | 'failed' | 'loading'>('loading');
  const [more, setMore] = useState<'end' | 'ready' | 'loading' | 'manual' | 'failed'>('end');
  const loadMore = useRef<() => void>(() => {});
  const sentinel = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const [appendCount, setAppendCount] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [failedImports, setFailedImports] = useState<Set<string>>(() => new Set());
  const [games, setGames] = useState<{ id: string; title: string }[]>([]);
  const [gameId, setGameId] = useState(':workspace');
  const [palette, setPalette] = useState('original');
  const hasHostedProps = useCloudDisklessMode() && Array.isArray(results) && results.some(model => model.provider === 'opengame-kits');
  useEffect(() => {
    if (!hasHostedProps) return;
    const controller = new AbortController();
    void motionApi<{ games: { id: string; title: string; source: string; shelfProjectId?: string }[] }>(`/games?locale=${encodeURIComponent(locale)}&view=cards`, { signal: controller.signal })
      .then(({ games }) => {
        if (!controller.signal.aborted) setGames(games.filter(game => game.source === 'mine' && game.shelfProjectId));
      })
      .catch(() => { if (!controller.signal.aborted) notify?.(t('Could not load games'), 'error'); });
    return () => controller.abort();
  }, [hasHostedProps, locale]);
  const targetGame = games.find(game => game.id === gameId);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopAudio = () => {
    const el = audioRef.current;
    audioRef.current = null;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    setPlayingAudioId(null);
  };
  useEffect(() => stopAudio, [dimension, query]);
  const toggleAudio = (model: CatalogModel) => {
    if (!model.audioPreviewUrl) return;
    if (playingAudioId === model.id) {
      stopAudio();
      return;
    }
    stopAudio();
    trackV2ElementClicked(
      {
        page: 'studio',
        area: 'free_asset_library',
        element: 'preview_audio',
        option_value: sanitizeSnakeEnum(model.provider),
      },
      { studio: 'game', workType: 'game' },
    );
    const el = new Audio(model.audioPreviewUrl);
    audioRef.current = el;
    setPlayingAudioId(model.id);
    el.addEventListener('ended', () => { if (audioRef.current === el) setPlayingAudioId(null); });
    el.addEventListener('error', () => {
      if (audioRef.current !== el) return;
      audioRef.current = null;
      setPlayingAudioId(null);
      notify?.(t('Could not play audio preview'), 'error');
    });
    void el.play().catch(() => {
      if (audioRef.current !== el) return;
      audioRef.current = null;
      setPlayingAudioId(null);
      notify?.(t('Could not play audio preview'), 'error');
    });
  };
  const is2d = dimension === '2d';
  const browseQueries = dimension === '2d' ? spriteQueries : dimension === 'texture' ? textureQueries : dimension === 'audio' ? audioQueries : modelQueries;
  useEffect(() => {
    const controller = new AbortController();
    const cards = new Map<string, CatalogModel>();
    const consumed = new Set<string>();
    let cursor: string | null = null;
    let busy = false;
    let placeholderTimer: ReturnType<typeof setTimeout> | undefined;
    setResults('loading');
    setAppendCount(0);
    setMore('end');
    async function load(first = false) {
      if (busy || controller.signal.aborted) return;
      busy = true;
      if (!first) {
        setMore('loading');
        placeholderTimer = setTimeout(() => {
          const tracks = grid.current && getComputedStyle(grid.current).gridTemplateColumns;
          const columns = tracks?.match(/[\d.]+px/g)?.length || 2;
          const firstCard = grid.current?.firstElementChild;
          const featured = firstCard && getComputedStyle(firstCard).display === 'grid';
          const occupied = cards.size + (featured ? 1 : 0);
          setAppendCount(columns + (columns - occupied % columns) % columns);
        }, 120);
      }
      const dimParam = dimension === '3d' ? '' : `&dimension=${dimension}`;
      const localizedSearch = Boolean(query) || dimension === 'texture' || dimension === 'audio';
      const localeParam = localizedSearch && locale && locale !== 'en' ? `&locale=${encodeURIComponent(locale)}` : '';
      const path = `/model-catalog/search?q=${encodeURIComponent(query)}${dimParam}${localeParam}`;
      const startedAt = Date.now();
      try {
        const page = await motionApi<{ models: CatalogModel[]; nextCursor?: string | null }>(path + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (cursor) consumed.add(cursor);
        const before = cards.size;
        for (const model of page.models) if (!cards.has(model.id)) cards.set(model.id, model);
        cursor = page.nextCursor && !consumed.has(page.nextCursor) ? page.nextCursor : null;
        setResults([...cards.values()]);
        setMore(!cursor ? 'end' : cards.size > before ? 'ready' : 'manual');
        const trimmedQuery = query.trim();
        if (first && trimmedQuery) {
          trackV2SearchFinished(
            {
              search_id: newTrackingId(),
              search_scope: 'asset',
              query_text: trimmedQuery,
              result_count: cards.size,
              filter_category: 'all',
              duration_ms: Math.max(0, Date.now() - startedAt),
            },
            { studio: 'game', workType: 'game' },
          );
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (first) setResults('failed');
        else {
          if (error instanceof Error && error.message.includes('Catalog cursor expired')) { cursor = null; consumed.clear(); }
          setMore('failed');
        }
      } finally {
        busy = false;
        clearTimeout(placeholderTimer);
        if (!controller.signal.aborted) setAppendCount(0);
      }
    }
    loadMore.current = () => { void load(); };
    // The new-tab search box updates on each keystroke. Standalone searches are submitted explicitly.
    const delay = inline && query ? setTimeout(() => void load(true), 180) : undefined;
    if (!delay) void load(true);
    return () => { controller.abort(); clearTimeout(delay); clearTimeout(placeholderTimer); };
  }, [query, dimension, locale, attempt, reloadKey, inline]);

  useEffect(() => {
    const target = sentinel.current;
    if (!target || more !== 'ready' || typeof IntersectionObserver === 'undefined') return;
    let root = target.parentElement;
    while (root && !/^(auto|scroll|overlay)$/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const load = loadMore.current;
    let active = true;
    let observer: IntersectionObserver | undefined;
    let margin = 0;
    function observe() {
      if (!active || document.hidden) { observer?.disconnect(); observer = undefined; return; }
      const height = root ? root.clientHeight : window.innerHeight;
      const nextMargin = Math.round(Math.max(320, Math.min(1200, height * 0.9)));
      if (observer && margin === nextMargin) return;
      margin = nextMargin;
      observer?.disconnect();
      observer = new IntersectionObserver((entries, source) => {
        if (active && source === observer && !document.hidden && entries.some(entry => entry.isIntersecting && entry.boundingClientRect.height > 0)) load();
      }, { root, rootMargin: `0px 0px ${margin}px 0px` });
      observer.observe(target!);
    }
    observe();
    const resize = root && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(observe) : undefined;
    if (resize && root) resize.observe(root);
    else window.addEventListener('resize', observe);
    document.addEventListener('visibilitychange', observe);
    return () => {
      active = false;
      observer?.disconnect();
      resize?.disconnect();
      window.removeEventListener('resize', observe);
      document.removeEventListener('visibilitychange', observe);
    };
  }, [more, results]);

  function search(term: string) {
    const next = term.trim();
    setResults('loading');
    setDraft(next);
    if (next === query) setAttempt(value => value + 1);
    else onQuery(next);
  }

  async function add(model: CatalogModel) {
    setAdding(model.id);
    let acquired: { filePath?: string } | void;
    try {
      if (hasHostedProps && targetGame && model.id.startsWith('opengame-kits:')) {
        await motionApi('/model-catalog/import', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gameId: targetGame.id, catalogId: model.id, palette }),
        });
        notify?.(t('Added to {game}', { game: targetGame.title }), 'info');
        return;
      }
      acquired = await acquire(model.id);
    }
    catch {
      setFailedImports(ids => new Set(ids).add(model.id));
      notify?.(t('Could not add asset'), 'error');
      return;
    }
    finally { setAdding(null); }
    if (conversationId) {
      onAskAgent?.(conversationId, catalogUseInGamePrompt(model, { filePath: acquired?.filePath, locale }));
    }
  }

  const category = browseQueries.find(([, term]) => query === term);
  return <section className="om-model-catalog" aria-label={t('Game asset catalog')}>
    {!inline && <header className="om-model-intro">
      <span className="om-model-mark" aria-hidden="true"><RemixIcon name="stack-line" size={24} /></span>
      <div>
      <h2>{t('Game asset catalog')}</h2>
      <p className="om-model-sources">{t('Add supported assets directly or ask the Agent to download an item.')}</p>
      </div>
    </header>}
    <div className="om-segmented om-model-dimensions" role="group" aria-label={t('Asset dimension')}>
      {dimensionTabs.map(([value, label]) => <Button key={value} variant="plain" className="om-nav-item"
        aria-pressed={dimension === value} onClick={() => {
          if (value === dimension) return;
          trackV2ElementClicked(
            {
              page: 'studio',
              area: 'free_asset_library',
              element: 'filter',
              option_value: sanitizeSnakeEnum(value),
            },
            { studio: 'game', workType: 'game' },
          );
          setDraft('');
          setResults('loading');
          onDimension(value);
        }}>{value === '2d' || value === '3d' ? label : t(label)}</Button>)}
    </div>
    {!inline && <form className="om-control-row" onSubmit={event => {
      event.preventDefault();
      search(draft);
    }}>
      <div className="om-field om-search-field"><RiSearchLine size={16} />
        <Input
          type="search"
          maxLength={200}
          className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
          inputClassName="px-0"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          aria-label={t('Search assets')}
          placeholder={t('Search assets')}
        />
        {(draft || query) && <Button type="button" variant="ghost" size="xs" className="size-ctl-sm" aria-label={t('Clear search')} icon={<RiCloseLine size={14} />} onClick={() => search('')} />}
      </div>
      <Button type="submit" variant="primary" size="md" className="shrink-0">{t('Search')}</Button>
    </form>}
    <div className="om-model-categories" role="group" aria-label={t('Browse by category')}>
      <Button type="button" variant="plain" className="om-button om-filter-pill" aria-pressed={!query} onClick={() => {
        trackV2ElementClicked(
          {
            page: 'studio',
            area: 'free_asset_library',
            element: 'category_select',
            option_value: 'discover',
          },
          { studio: 'game', workType: 'game' },
        );
        search('');
      }}>{t('Discover')}</Button>
      {browseQueries.map(([label, term]) => <Button key={term} type="button" variant="plain" className="om-button om-filter-pill"
        aria-pressed={query === term} onClick={() => {
          trackV2ElementClicked(
            {
              page: 'studio',
              area: 'free_asset_library',
              element: 'category_select',
              option_value: sanitizeSnakeEnum(term),
            },
            { studio: 'game', workType: 'game' },
          );
          search(term);
        }}>{t(label)}</Button>)}
    </div>
    <h3 className="om-model-shelf-title">{category ? t(category[0]) : query ? t('Results for “{query}”', { query }) : dimension === 'texture' ? t('Featured textures') : dimension === 'audio' ? t('Featured audio') : is2d ? t('Featured assets') : t('Featured models')}</h3>
    {hasHostedProps && games.length > 0 && <div className="om-control-row">
      <Select label={t('Add built-in props to')} value={targetGame?.id ?? ':workspace'} onCommit={setGameId}
        options={[{ value: ':workspace', label: t('Workspace') }, ...games.map(game => ({ value: game.id, label: game.title }))]} />
      {targetGame && <Select label={t('Palette')} value={palette} onCommit={setPalette}
        options={Object.entries(paletteLabels).map(([value, label]) => ({ value, label: t(label) }))} />}
    </div>}
    <span className="sr-only" role="status">{(results === 'loading' || more === 'loading') && t('Loading…')}</span>
    {results === 'failed' ? <div role="status">{t('Could not load assets')} <Button size="sm" type="button" variant="ghost" onClick={() => setAttempt(value => value + 1)}>{t('Retry')}</Button></div>
      : Array.isArray(results) && !results.length && more === 'end' ? <p role="status">{t('No assets found')}</p>
      : <ul ref={grid} className="om-model-grid" data-discovery={!query || undefined} aria-busy={results === 'loading' || more === 'loading'}>{Array.isArray(results) && results.map((model, index) => <li key={model.id}>
        <ModelThumbnail key={model.thumbnailUrl} model={model} preview={is2d || dimension === 'texture' || model.provider === 'opengame-kits'}
          audioPlaying={playingAudioId === model.id}
          onToggleAudio={model.audioPreviewUrl ? () => toggleAudio(model) : undefined} />
        <div className="om-model-details">
        <strong>{model.title}</strong>
        <div className="om-model-credit">
          {officialPage(model) ? <a href={officialPage(model)?.href} target="_blank" rel="noopener noreferrer">{providerName(model)} <RiExternalLinkLine size={12} /></a>
            : providerName(model)}
          {' · '}{model.license || t('License not specified')}
        </div>
        <div className="om-model-actions">
          {model.downloadable && <Button type="button" size="xs" variant="ghost" loading={adding === model.id} disabled={adding !== null} onClick={() => {
            trackV2ElementClicked(
              {
                page: 'studio',
                area: 'free_asset_library',
                element: 'add_to_game',
                position: index + 1,
                option_value: sanitizeSnakeEnum(dimension),
              },
              { studio: 'game', workType: 'game' },
            );
            void add(model);
          }}>{t(model.provider === 'opengame-kits' && targetGame ? 'Add to game' : 'Add to workspace')}</Button>}
          {(model.provider !== 'opengame-kits' && (!model.downloadable || failedImports.has(model.id))) && <Button type="button" variant="ghost" size="xs" disabled={!conversationId || !onAskAgent}
            onClick={() => {
              trackV2ElementClicked(
                {
                  page: 'studio',
                  area: 'free_asset_library',
                  element: 'use_in_chat',
                  position: index + 1,
                  option_value: sanitizeSnakeEnum(dimension),
                },
                { studio: 'game', workType: 'game' },
              );
              if (conversationId) onAskAgent?.(conversationId, catalogDownloadPrompt({ ...model, sourceUrl: officialPage(model) ? model.sourceUrl : undefined }, { dimension, conversationId, locale }));
            }}>{t('Use in chat')}</Button>}
        </div>
        </div>
      </li>)}<CatalogPlaceholders count={results === 'loading' ? 6 : appendCount} /></ul>}
    {Array.isArray(results) && more !== 'end' && <div ref={sentinel} className="om-control-row">
      {more === 'failed' && <span role="status">{t('Could not load assets')}</span>}
      <Button size="sm" type="button" variant="ghost" aria-disabled={more === 'loading'} onClick={() => {
        if (more !== 'loading') {
          trackV2ElementClicked(
            {
              page: 'studio',
              area: 'free_asset_library',
              element: 'load_more',
              option_value: sanitizeSnakeEnum(dimension),
            },
            { studio: 'game', workType: 'game' },
          );
          loadMore.current();
        }
      }}>
        {more === 'failed' ? t('Retry') : t('Load more')}
      </Button>
    </div>}
  </section>;
}
