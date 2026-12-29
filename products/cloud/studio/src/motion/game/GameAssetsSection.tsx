import { isDeferredP2Error } from '../p2Deferred';
import '../assets.css';
import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { rankSearchResults } from '../../../../shared/fuzzy-search';
import { findTechniqueStudio } from '../../../../shared/studio-catalog';
import { useI18n } from '../../i18n/I18n';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  ASSET_WORKSPACE_NARROW_MAX_WIDTH,
  contentInlineSize,
  resolveAssetGridLayout,
} from '../../hooks/useVirtualGridRows';
import { isClientCacheEnabled } from '../../utils/clientCacheMode';
import { getCachedCloudDisklessMode, isKnownCloudGuest } from '../../utils/cloudRuntime';
import { initializeWorkspaceHistory, workspaceHistoryIndex, writeWorkspaceHistory } from '../../utils/workspaceHistory';
import { workspacePageHref } from '../workspacePageRouting';
import { useWorkspaceScopeVersion } from '../StudioProjectsSection';
import { coverUrl, gameApi, genreCovers, genreLabels } from './gameCatalogRuntime';
import { reportGameAssetClick } from './gameTracking';
import {
  buildProjectMenuCallbacks,
  ProjectCardMoreMenu,
  ProjectCoverVisibilityBadge,
  ProjectCreatorMeta,
  ProjectListRowShell,
  type ProjectOwnerFallback,
} from '../ProjectCardPrimitives';
import {
  formatRelativeTime,
  type AssetCardSize,
  type AssetLibraryViewMode,
  type AssetVisibilityFilter,
  type StudioProjectCardActions,
  type StudioProjectSelection,
} from '../StudioProjectsSection';

/**
 * Games the user made in Game Studio, shown in Assets. They are read from the game catalogue and merged into the
 * Assets view only; they are not stored in the asset library.
 */
export type MyGames = { games: GameCard[] | null; error: boolean; retry: () => void; refresh?: () => void };

// Drafts change state while the Agent builds them, so the list refreshes while Assets is visible.
const refreshMs = 5000;
const HAS_MY_GAMES_KEY = 'openmotion.assets.has-my-games';

let cachedMyGames: GameCard[] | null = null;

function cacheLocalGames(): boolean {
  return isClientCacheEnabled() && !getCachedCloudDisklessMode();
}

function readCachedHasMyGames(): boolean {
  if (!cacheLocalGames() || typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(HAS_MY_GAMES_KEY) !== '0';
  } catch {
    return true;
  }
}

function writeCachedHasMyGames(hasGames: boolean): void {
  if (!cacheLocalGames() || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(HAS_MY_GAMES_KEY, hasGames ? '1' : '0');
  } catch { /* ignore unavailable storage */ }
}

export function useMyGames(active: boolean, workspaceKey = ''): MyGames {
  const scopeVersion = useWorkspaceScopeVersion(workspaceKey);
  const [state, setState] = useState<{ scopeVersion: number; games: GameCard[] | null; error: boolean }>(() => ({
    scopeVersion,
    games: cacheLocalGames() ? cachedMyGames : null,
    error: false,
  }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (scopeVersion > 0) cachedMyGames = null;
    setState(current => (
      current.scopeVersion === scopeVersion
        ? current
        : { scopeVersion, games: null, error: false }
    ));
  }, [scopeVersion]);
  useEffect(() => {
    if (!active) return;
    if (isKnownCloudGuest()) {
      setState({ scopeVersion, games: [], error: false });
      return;
    }
    let cancelled = false, pending = false, deferred = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const load = async () => {
      if (pending || deferred || document.hidden) return; pending = true;
      try {
        const { games: all } = await gameApi.catalog();
        if (cancelled) return;
        const mine = all.filter(game => game.source === 'mine').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        if (cacheLocalGames()) {
          cachedMyGames = mine;
          writeCachedHasMyGames(mine.length > 0);
        }
        setState(current => (
          current.scopeVersion === scopeVersion && JSON.stringify(current.games) === JSON.stringify(mine) && !current.error
            ? current
            : { scopeVersion, games: mine, error: false }
        ));
      } catch (err) {
        if (cancelled) return;
        const status = err && typeof err === 'object' && 'status' in err ? (err as { status?: number }).status : undefined;
        if (isDeferredP2Error(err) || status === 401) {
          deferred = true;
          if (timer) { clearInterval(timer); timer = null; }
          setState({ scopeVersion, games: [], error: false });
          return;
        }
        setState(current => ({
          scopeVersion,
          games: current.scopeVersion === scopeVersion ? current.games : null,
          error: true,
        }));
      } finally { pending = false; }
    };
    void load();
    timer = setInterval(() => void load(), refreshMs);
    return () => { cancelled = true; if (timer) clearInterval(timer); };
  }, [active, attempt, scopeVersion]);
  const currentScopeMatch = state.scopeVersion === scopeVersion;
  const triggerReload = useCallback(() => {
    setState(current => ({ ...current, error: false }));
    setAttempt(value => value + 1);
  }, []);
  return {
    games: currentScopeMatch ? state.games : null,
    error: currentScopeMatch ? state.error : false,
    retry: triggerReload,
    refresh: triggerReload,
  };
}

// Titles follow Game Studio: the game's own translation, 做同款 drafts and option-only drafts are shown readably.
import { useGameTitle } from './useGameTitle';
import { RiArrowRightSLine, RiCheckLine, RiErrorWarningLine, RiGamepadLine, RiGroupLine, RiLoader4Line, RiLockLine, RiSearchLine, RiSparklingLine } from 'open-design-ui/icons';

const statusLabels: Record<GameCard['status'], string> = { draft: 'Waiting for your Agent', building: 'Agent is running', ready: 'Ready to publish', failed: 'Not finished', published: 'Published' };

export function gameProjectUrl(id?: string): string {
  const studio = findTechniqueStudio('game');
  if (!studio) return location.href;
  const target = new URL(workspacePageHref(location.href, { specialty: studio, skill: null, templates: false }), location.href);
  target.searchParams.delete('game');
  if (id) target.searchParams.set('game', id);
  return target.href;
}

/** Game Studio opens the game's detail page from `/studios/game?game=<id>` (legacy `?page=game&game=<id>` redirects). */
export function openGameStudio(id?: string) {
  const studio = findTechniqueStudio('game');
  if (!studio) return;
  const target = new URL(gameProjectUrl(id), location.href);
  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex();
  // Back returns to Assets, like other pages opened from a page.
  writeWorkspaceHistory(target, false, {
    page: index === null ? null : { href: location.href, index },
    settings: null,
    selectedAgentMode: id ? null : 'game',
  });
}

function GameAssetTileSkeleton() {
  return <div className="om-asset-tile om-card om-asset-skeleton-tile" aria-hidden="true">
    <div className="om-asset-open">
      <span className="om-asset-preview om-media-surface" data-kind="game">
        <Skeleton className="om-asset-poster-skeleton" />
      </span>
      <span className="om-asset-tile-caption">
        <Skeleton className="om-asset-skeleton-line" style={{ width: '72%' }} />
        <Skeleton className="om-asset-skeleton-subline" style={{ width: '44%' }} />
      </span>
    </div>
  </div>;
}

function GameAssetTile({
  game,
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
}: {
  game: GameCard;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<GameCard>;
  selection?: StudioProjectSelection;
}) {
  const { t } = useI18n();
  const title = useGameTitle()(game);
  const cover = coverUrl(game) ?? genreCovers[game.genre];
  const imgRef = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);
  useLayoutEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) setLoaded(true);
  }, [cover]);
  const timeLabel = formatRelativeTime(game.updatedAt || game.createdAt, t);
  const genreText = `${t(genreLabels[game.genre])}${game.multiplayer ? ` · ${t('Multiplayer')}` : ''}`;
  const canManage = !readOnly && (isTeamWorkspace ? game.isOwner !== false : true);
  const selectable = !readOnly;
  const selecting = Boolean(selection?.active);
  const canSelect = selecting && selectable;
  const isSelected = canSelect && Boolean(selection?.isSelected(game.id));
  const showHoverCheck = selectable && (selecting || Boolean(selection?.onQuickToggle));
  return <div
    className="om-asset-tile om-card"
    data-project-card=""
    data-selectable={selecting ? 'true' : undefined}
    data-selected={isSelected ? 'true' : undefined}
    data-select-disabled={selecting && !selectable ? 'true' : undefined}
  >
    <Button
      variant="plain"
      className="om-nav-item om-asset-open"
      disabled={selecting && !selectable}
      aria-label={t('Open {title} in Game Studio', { title })}
      aria-pressed={canSelect ? isSelected : undefined}
      onClick={() => {
        if (selecting) {
          if (canSelect) selection?.onToggle(game.id);
          return;
        }
        reportGameAssetClick('open_game', game);
        openGameStudio(game.id);
      }}
    >
      <span className="om-asset-preview om-media-surface" data-kind="game">
        {cover ? <>{!loaded && <Skeleton className="om-asset-poster-skeleton" />}<img ref={imgRef} src={cover} alt="" loading="lazy" decoding="async" onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} /></> : <RiGamepadLine size={32} />}
        <span className="om-asset-game-status" data-tone={game.status}>{game.status === 'building' && <RiLoader4Line size={13} />}{t(statusLabels[game.status])}</span>
        <ProjectCoverVisibilityBadge visibility={game.visibility} isTeamWorkspace={isTeamWorkspace} />
      </span>
      <span className="om-asset-tile-caption">
        <strong title={title}>{title}</strong>
        <ProjectCreatorMeta
          ownerName={game.ownerName}
          ownerAvatarUrl={game.ownerAvatarUrl}
          isOwner={game.isOwner}
          currentUser={currentUser}
          fallbackLabel={genreText}
          timeLabel={timeLabel}
        />
        <span className="om-asset-tile-meta">
          <span className="om-asset-type-pill">{`# ${t(genreLabels[game.genre])}`}</span>
        </span>
      </span>
    </Button>
    {showHoverCheck && (
      <Button
        variant="plain"
        type="button"
        className="om-asset-hover-check"
        data-checked={isSelected ? 'true' : undefined}
        data-always-visible={selecting || isSelected ? 'true' : undefined}
        aria-label={isSelected ? t('Deselect asset') : t('Select asset')}
        aria-pressed={isSelected}
        onClick={event => {
          event.stopPropagation();
          if (selecting) selection?.onToggle(game.id);
          else selection?.onQuickToggle?.(game.id);
        }}
      >
        {isSelected && <RiCheckLine size={13} />}
      </Button>
    )}
    {!selecting && actions?.onCreateWithProject && (
      <div className="om-asset-cover-cta-frame">
        <div className="om-asset-cover-cta-bar">
          <Button
            size="xs"
            variant="plain"
            type="button"
            className="om-asset-cover-cta-btn"
            data-testid="project-card-quick-create"
            aria-label={t('Create from asset')}
            title={t('Create from asset')}
            onClick={event => {
              event.stopPropagation();
              actions.onCreateWithProject!(game);
            }}
          >
            <RiSparklingLine size={12} />
            <span>{t('Create', undefined, 'asset card quick action')}</span>
          </Button>
        </div>
      </div>
    )}
    {!selecting && (
      <ProjectCardMoreMenu
        visibility={game.visibility}
        isTeamWorkspace={isTeamWorkspace}
        canToggleVisibility={canManage}
        canRename={canManage}
        canDelete={canManage}
        callbacks={buildProjectMenuCallbacks(game, actions, 'delete')}
      />
    )}
  </div>;
}

/** The Games category: every game the user made, or a way into Game Studio when there are none. */
export function GameAssetsGrid({
  data,
  query,
  visibilityFilter = 'all',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  sort = 'newest',
  viewMode = 'grid',
}: {
  data: MyGames;
  query: string;
  visibilityFilter?: AssetVisibilityFilter;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<GameCard>;
  selection?: StudioProjectSelection;
  sort?: string;
  viewMode?: AssetLibraryViewMode;
}) {
  const { t } = useI18n();
  const title = useGameTitle();
  const shown = useMemo(
    () => {
      const base = (data.games ?? []).filter(game => {
        if (visibilityFilter === 'all') return true;
        if (visibilityFilter === 'team') return game.visibility === 'team';
        return game.visibility !== 'team';
      });
      const matched = rankSearchResults(base, query, game => ({
        id: game.id,
        title: title(game),
        subtitle: t(genreLabels[game.genre]),
        description: game.description,
        tags: [game.genre, ...(game.style ? [game.style] : []), ...(game.setting ? [game.setting] : [])],
        aliases: [
          game.title,
          ...Object.values(game.i18n ?? {}).flatMap(loc => [loc?.title ?? '', loc?.description ?? '']),
        ],
      })).map(r => r.item);
      return [...matched].sort((a, b) => {
        if (sort === 'name') return title(a).localeCompare(title(b));
        if (sort === 'oldest') return (a.updatedAt || a.createdAt || '').localeCompare(b.updatedAt || b.createdAt || '');
        return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
      });
    },
    [data.games, visibilityFilter, query, sort, title, t],
  );
  if (data.error && !data.games) return <div className="om-empty"><RiErrorWarningLine size={32} /><p>{t('Could not load games')}</p><Button size="sm" variant="ghost" className="om-button h-auto" onClick={data.retry}>{t('Retry')}</Button></div>;
  if (!data.games) return <div className="om-asset-grid">{Array.from({ length: estimateGameRowColumns() }, (_, i) => <GameAssetTileSkeleton key={i} />)}</div>;
  if (!data.games.length) return <div className="om-empty om-asset-empty"><RiGamepadLine size={40} /><h2 className="om-subtitle">{t('No games yet')}</h2>
    <p className="om-muted">{t('Games you make in Game Studio appear here, including drafts your Agent is still building.')}</p>
    <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => { reportGameAssetClick('open_game_studio'); openGameStudio(); }}><RiGamepadLine size={16} />{t('Go to Game Studio')}</Button></div>;
  if (!shown.length) return <div className="om-empty om-asset-empty"><RiSearchLine size={40} /><h2 className="om-subtitle">{t('No matching games')}</h2></div>;
  if (viewMode === 'list') {
    const selecting = Boolean(selection?.active);
    return (
      <div className="om-asset-list" role="list" aria-label={t('Games')}>
        {shown.map(game => {
          const canManage = !readOnly && (isTeamWorkspace ? game.isOwner !== false : true);
          return (
            <ProjectListRowShell
              key={game.id}
              title={title(game)}
              thumb={<RiGamepadLine size={18} />}
              ownerName={game.ownerName}
              ownerAvatarUrl={game.ownerAvatarUrl}
              isOwner={game.isOwner}
              currentUser={currentUser}
              fallbackLabel={t(genreLabels[game.genre])}
              timeLabel={formatRelativeTime(game.updatedAt || game.createdAt, t)}
              visibility={game.visibility}
              isTeamWorkspace={isTeamWorkspace}
              typePill={`# ${t(genreLabels[game.genre])}`}
              selecting={selecting}
              canManage={canManage}
              canSelect={!readOnly}
              isSelected={selecting && !readOnly && Boolean(selection?.isSelected(game.id))}
              onToggle={() => selection?.onToggle(game.id)}
              onOpen={() => { reportGameAssetClick('open_game', game); openGameStudio(game.id); }}
              menu={
                <ProjectCardMoreMenu
                  variant="list"
                  visibility={game.visibility}
                  isTeamWorkspace={isTeamWorkspace}
                  canToggleVisibility={canManage}
                  canRename={canManage}
                  canDelete={canManage}
                  callbacks={buildProjectMenuCallbacks(game, actions, 'delete')}
                />
              }
            />
          );
        })}
      </div>
    );
  }
  return <div className="om-asset-grid" data-card-size={cardSize}>{shown.map(game => <GameAssetTile key={game.id} game={game} isTeamWorkspace={isTeamWorkspace} readOnly={readOnly} currentUser={currentUser} actions={actions} selection={selection} />)}</div>;
}

export function estimateGameRowColumns(): number {
  if (typeof window === 'undefined') return 4;
  // Approximate .om-assets-host (workspace) and .om-assets-main (gallery) content widths.
  const sidebarWidth = window.innerWidth >= 768 ? 232 : 0;
  const workspaceWidth = Math.max(0, window.innerWidth - sidebarWidth);
  const galleryPadding = workspaceWidth <= ASSET_WORKSPACE_NARROW_MAX_WIDTH ? 32 : 48;
  const galleryWidth = Math.max(1, workspaceWidth - galleryPadding);
  return resolveAssetGridLayout({
    galleryWidth,
    workspaceWidth,
    inAssetsMain: true,
    compact: false,
  }).columns;
}

/** The All category: one row of the newest games above the library, hidden when there are none. */
export function GameAssetsRow({
  data,
  query = '',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  onColumnsChange,
  onViewAll,
}: {
  data: MyGames;
  query?: string;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<GameCard>;
  selection?: StudioProjectSelection;
  onColumnsChange?: (columns: number) => void;
  onViewAll: () => void;
}) {
  const { t } = useI18n();
  const title = useGameTitle();
  const row = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(estimateGameRowColumns);
  useEffect(() => {
    onColumnsChange?.(columns);
  }, [columns, onColumnsChange]);
  const loadingSkeleton = !query.trim() && data.games === null && !data.error && readCachedHasMyGames();
  const matchedGames = useMemo(() => {
    const base = data.games ?? [];
    if (!query.trim()) return base;
    return rankSearchResults(base, query, game => ({
      id: game.id,
      title: title(game),
      subtitle: t(genreLabels[game.genre]),
      description: game.description,
      tags: [game.genre, ...(game.style ? [game.style] : []), ...(game.setting ? [game.setting] : [])],
      aliases: [
        game.title,
        ...Object.values(game.i18n ?? {}).flatMap(loc => [loc?.title ?? '', loc?.description ?? '']),
      ],
    })).map(r => r.item);
  }, [data.games, query, title, t]);
  const count = matchedGames.length;
  const visible = loadingSkeleton || count > 0;
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const main = element.closest<HTMLElement>('.om-assets-main');
    const workspace = element.closest<HTMLElement>('.om-assets-host');
    const measure = () => {
      const mainWidth = main ? contentInlineSize(main) : 0;
      const galleryWidth = mainWidth > 0 ? mainWidth : Math.round(element.clientWidth);
      const workspaceWidth = workspace ? contentInlineSize(workspace) : 0;
      if (galleryWidth <= 0 && workspaceWidth <= 0) return;
      const next = resolveAssetGridLayout({
        galleryWidth,
        workspaceWidth,
        inAssetsMain: Boolean(main) || galleryWidth > 0,
        compact: false,
      }).columns;
      setColumns(prev => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (main && main !== element) observer.observe(main);
    if (workspace && workspace !== element && workspace !== main) observer.observe(workspace);
    return () => observer.disconnect();
  }, [visible]);
  if (!visible) return null;
  if (loadingSkeleton) {
    return <section className="om-asset-games om-asset-games-skeleton" aria-busy="true" aria-label={t('Games')}>
      <header className="om-asset-games-heading">
        <h2 className="om-subtitle">{t('Games')}</h2>
        <Skeleton style={{ width: 64, height: 22 }} />
      </header>
      <div ref={row} className="om-asset-grid">
        {Array.from({ length: columns }, (_, index) => <GameAssetTileSkeleton key={index} />)}
      </div>
    </section>;
  }
  return <section className="om-asset-games" aria-label={t('Games')}>
    <header className="om-asset-games-heading"><h2 className="om-subtitle">{t('Games')}</h2>
      <Button variant="plain" className="om-nav-item" data-compact onClick={() => { reportGameAssetClick('view_all_games'); onViewAll(); }}>{t('View all')}<RiArrowRightSLine size={14} /></Button></header>
    <div ref={row} className="om-asset-grid" data-card-size={cardSize}>{matchedGames.slice(0, columns).map(game => <GameAssetTile key={game.id} game={game} isTeamWorkspace={isTeamWorkspace} readOnly={readOnly} currentUser={currentUser} actions={actions} selection={selection} />)}</div>
  </section>;
}
