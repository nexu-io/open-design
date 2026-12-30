import { Button } from 'open-design-ui/button';
import { useMemo } from 'react';
import { rankSearchResults } from '../../../../shared/fuzzy-search';
import { useI18n, type Translate } from '../../i18n/I18n';
import { useCloudFeatureEnabled } from '../../utils/cloudFeatures';
import { TvProjectsEmptyState } from '../studioAssetsEmptyState';
import {
  formatRelativeTime,
  ProjectSkeletonGrid,
  type AssetCardSize,
  type AssetLibraryViewMode,
  type AssetVisibilityFilter,
  type StudioProjectCardActions,
  type StudioProjectSelection,
} from '../StudioProjectsSection';
import {
  buildProjectMenuCallbacks,
  ProjectCardCaption,
  ProjectCardMoreMenu,
  ProjectCoverVisibilityBadge,
  ProjectListRowShell,
  ProjectSelectableTileShell,
  type ProjectOwnerFallback,
} from '../ProjectCardPrimitives';
import '../assets.css';
import '../studioProjects.css';
import { RiArrowRightSLine, RiMovieLine } from 'open-design-ui/icons';
import { buildProjectCoversMap, openTvProject, parseTimestamp, type MyTvWorkspace, type TvMediaAssetCard, type TvProjectCard } from './useMyTvWorkspace';

export { buildProjectCoversMap, openTvProject, tvProjectUrl, useMyTvWorkspace, type MyTvWorkspace, type TvMediaAssetCard, type TvProjectCard } from './useMyTvWorkspace';

function tvKindLabel(kind: string | null | undefined, t: Translate): string {
  switch (kind) {
    case 'short-drama':
      return t('Short Drama');
    case 'comic-drama':
      return t('Motion Comic');
    case 'commercial':
      return t('Commercial');
    case 'music-video':
      return t('Music Video');
    case 'video':
      return t('Short Drama Video');
    default:
      return t('Short Drama');
  }
}

export function TvCoverMedia({ item, className }: { item: TvMediaAssetCard; className?: string }) {
  const src = item.previewUrl || item.url;
  if (!src) return null;
  if (item.kind === 'image') {
    return <img src={src} alt="" className={className ?? 'om-asset-tv-thumb'} loading="lazy" decoding="async" />;
  }
  return <video src={src} className={className ?? 'om-asset-tv-thumb'} muted playsInline preload="metadata" />;
}

function TvProjectTile({
  project,
  covers = [],
  isTeamWorkspace,
  readOnly = false,
  currentUser,
  actions,
  selection,
  t,
}: {
  project: TvProjectCard;
  covers?: TvMediaAssetCard[];
  isTeamWorkspace: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<TvProjectCard>;
  selection?: StudioProjectSelection;
  t: Translate;
}) {
  const timeLabel = formatRelativeTime(project.updatedAt ?? project.createdAt, t);
  const typeLabel = tvKindLabel(project.kind, t);
  const canManage = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
  const canSelect = !readOnly;
  const selecting = Boolean(selection?.active);
  const isSelected = selecting && canSelect && Boolean(selection?.isSelected(project.id));
  const collageCount = Math.min(3, covers.length);

  return (
    <ProjectSelectableTileShell
      selecting={selecting}
      canManage={canManage}
      canSelect={canSelect}
      isSelected={isSelected}
      onOpen={() => openTvProject(project.id, project.activeCanvasId)}
      onToggle={() => selection?.onToggle(project.id)}
      onQuickToggle={selection?.onQuickToggle ? () => selection.onQuickToggle!(project.id) : undefined}
      onQuickCreate={actions?.onCreateWithProject ? () => actions.onCreateWithProject!(project) : undefined}
      preview={
        <span className="om-asset-preview om-media-surface" data-kind="tv">
          {collageCount >= 2 ? (
            <span className="om-tv-collage" data-count={collageCount} aria-hidden="true">
              {covers.slice(0, 3).map((item, idx) => (
                <span key={item.assetId} className={idx === 0 ? 'om-tv-collage-cell is-primary' : 'om-tv-collage-cell'}>
                  <TvCoverMedia item={item} className="om-asset-tv-thumb om-tv-collage-media" />
                </span>
              ))}
            </span>
          ) : collageCount === 1 ? (
            <TvCoverMedia item={covers[0]} />
          ) : (
            <RiMovieLine size={30} />
          )}
          <ProjectCoverVisibilityBadge visibility={project.visibility} isTeamWorkspace={isTeamWorkspace} />
        </span>
      }
      caption={
        <ProjectCardCaption
          title={project.title}
          ownerName={project.ownerName}
          ownerAvatarUrl={project.ownerAvatarUrl}
          isOwner={project.isOwner}
          currentUser={currentUser}
          fallbackLabel={t('Short Drama Studio')}
          timeLabel={timeLabel}
          typePill={`# ${typeLabel}`}
        />
      }
      menu={actions ? (
        <ProjectCardMoreMenu
          visibility={project.visibility}
          isTeamWorkspace={isTeamWorkspace}
          canToggleVisibility={canManage && Boolean(actions.onToggleVisibility)}
          canRename={canManage && Boolean(actions.onEdit || actions.onRename)}
          canDelete={canManage && Boolean(actions.onDelete)}
          callbacks={buildProjectMenuCallbacks(project, actions, 'delete')}
        />
      ) : undefined}
    />
  );
}

/** Shelf row inside the host `/assets` "All" tab showing recent TV Studio projects. */
export function TvProjectsRow({
  data,
  query = '',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  onViewAll,
}: {
  data: MyTvWorkspace;
  query?: string;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<TvProjectCard>;
  selection?: StudioProjectSelection;
  onViewAll: () => void;
}) {
  const { t } = useI18n();
  const covers = useMemo(() => buildProjectCoversMap(data.assets), [data.assets]);
  const items = useMemo(() => {
    const base = data.projects ?? [];
    const matched = query.trim()
      ? rankSearchResults(base, query, project => ({
          id: project.id,
          title: project.title,
          subtitle: tvKindLabel(project.kind, t),
          tags: [project.kind ?? 'tv'],
        })).map(entry => entry.item)
      : [...base].sort((a, b) => parseTimestamp(b.updatedAt ?? b.createdAt) - parseTimestamp(a.updatedAt ?? a.createdAt));
    return matched.slice(0, 5);
  }, [data.projects, query, t]);
  if (!items.length) return null;
  const heading = t('Short Drama projects');
  return (
    <section className="om-asset-games" aria-label={heading}>
      <header className="om-asset-games-heading">
        <h2 className="om-subtitle">{heading}</h2>
        <Button variant="plain" className="om-nav-item" data-compact onClick={onViewAll}>
          {t('View all')}
          <RiArrowRightSLine size={14} />
        </Button>
      </header>
      <div className="om-asset-grid" data-card-size={cardSize}>
        {items.map(project => (
          <TvProjectTile
            key={project.id}
            project={project}
            covers={covers.get(project.id)}
            isTeamWorkspace={isTeamWorkspace}
            readOnly={readOnly}
            currentUser={currentUser}
            actions={actions}
            selection={selection}
            t={t}
          />
        ))}
      </div>
    </section>
  );
}

/** Dedicated `TV` category view on host `/assets`: flat project grid/list matching Design, Motion, and Game tabs. */
export function TvAssetsGrid({
  data,
  query,
  visibilityFilter = 'all',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  sort,
  viewMode,
}: {
  data: MyTvWorkspace;
  query: string;
  visibilityFilter?: AssetVisibilityFilter;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<TvProjectCard>;
  selection?: StudioProjectSelection;
  sort: string;
  viewMode: AssetLibraryViewMode;
}) {
  const { t } = useI18n();
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const covers = useMemo(() => buildProjectCoversMap(data.assets), [data.assets]);

  const shownProjects = useMemo(() => {
    const base = (data.projects ?? []).filter(project => {
      if (visibilityFilter === 'all') return true;
      if (visibilityFilter === 'team') return project.visibility === 'team';
      return project.visibility !== 'team';
    });
    const filtered = query.trim()
      ? rankSearchResults(base, query, project => ({
          id: project.id,
          title: project.title,
          subtitle: tvKindLabel(project.kind, t),
          tags: [project.kind ?? 'tv'],
        })).map(entry => entry.item)
      : base;
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title);
      if (sort === 'oldest') return parseTimestamp(a.createdAt) - parseTimestamp(b.createdAt);
      return parseTimestamp(b.updatedAt ?? b.createdAt) - parseTimestamp(a.updatedAt ?? a.createdAt);
    });
  }, [data.projects, visibilityFilter, query, sort, t]);

  if (data.error && !data.projects) {
    return (
      <div className="om-asset-empty">
        <p>{t('Could not load Short Drama projects')}</p>
        <Button size="sm" variant="secondary" onClick={data.retry}>{t('Retry')}</Button>
      </div>
    );
  }
  if (!data.projects) return <ProjectSkeletonGrid previewKind="tv" />;

  const projectsHeading = t('Short Drama projects');

  if (shownProjects.length === 0) {
    return (
      <TvProjectsEmptyState
        icon={<RiMovieLine size={36} />}
        filtered={Boolean(query.trim() || visibilityFilter !== 'all')}
        opentvCloudEnabled={opentvCloudEnabled}
        t={t}
      />
    );
  }

  if (viewMode === 'list') {
    const selecting = Boolean(selection?.active);
    return (
      <div className="om-asset-list" role="list" aria-label={projectsHeading}>
        {shownProjects.map(project => {
          const canManage = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
          const projectCovers = covers.get(project.id) ?? [];
          return (
            <ProjectListRowShell
              key={project.id}
              title={project.title}
              thumb={projectCovers[0] ? <TvCoverMedia item={projectCovers[0]} /> : <RiMovieLine size={18} />}
              ownerName={project.ownerName}
              ownerAvatarUrl={project.ownerAvatarUrl}
              isOwner={project.isOwner}
              currentUser={currentUser}
              fallbackLabel={t('Short Drama Studio')}
              timeLabel={formatRelativeTime(project.updatedAt ?? project.createdAt, t)}
              visibility={project.visibility}
              isTeamWorkspace={isTeamWorkspace}
              typePill={`# ${tvKindLabel(project.kind, t)}`}
              selecting={selecting}
              canManage={canManage}
              canSelect={!readOnly}
              isSelected={selecting && !readOnly && Boolean(selection?.isSelected(project.id))}
              onToggle={() => selection?.onToggle(project.id)}
              onOpen={() => openTvProject(project.id, project.activeCanvasId)}
              menu={actions ? (
                <ProjectCardMoreMenu
                  variant="list"
                  visibility={project.visibility}
                  isTeamWorkspace={isTeamWorkspace}
                  canToggleVisibility={canManage && Boolean(actions.onToggleVisibility)}
                  canRename={canManage && Boolean(actions.onEdit || actions.onRename)}
                  canDelete={canManage && Boolean(actions.onDelete)}
                  callbacks={buildProjectMenuCallbacks(project, actions, 'delete')}
                />
              ) : undefined}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div className="om-asset-grid" data-card-size={cardSize} aria-label={projectsHeading}>
      {shownProjects.map(project => (
        <TvProjectTile
          key={project.id}
          project={project}
          covers={covers.get(project.id)}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={actions}
          selection={selection}
          t={t}
        />
      ))}
    </div>
  );
}
