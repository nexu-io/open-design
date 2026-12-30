import { useCallback, useMemo } from 'react';
import { assetMediaUrl, assetVersion, type AssetVersion, type LibraryAsset } from '../../../shared/asset-library';
import { buildSuperAgentHandoff, capabilityRefToAttachment, type SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { designRoutes, type DesignProject } from '../../../shared/design-project';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { designClient } from '../design/designClient';
import type { Translate } from '../i18n/I18n';
import { publicUrl } from '../utils/publicBase';
import type { AssetKind } from './AssetBrowser';
import type { AssetDraft } from './AssetComposer';
import type { AssetQuickStudioAction } from './AssetDetailWorkspace';
import type { AssetToolbarTabCounts } from './AssetGalleryToolbar';
import { mediaEditorDestination, type StudioDestination } from './studioDestinations';
import type { AssetVisibilityFilter, StudioProjectSelection } from './StudioProjectsSection';
import type { GameCard } from '../../../shared/game-contract';
import type { TvProjectCard } from './tv/TvAssetsSection';
import { motionApi, type SavedProject } from './useWorkspace';

type RefreshableProjects<T> = {
  projects: T[];
  refresh: () => void;
};

type RefreshableNullableProjects<T> = {
  projects: T[] | null;
  refresh: () => void;
};

export function useTrashedProjectBatchActions({
  trashedDesignProjects,
  trashedMotionProjects,
  myDesignProjects,
  myMotionProjects,
}: {
  trashedDesignProjects: RefreshableProjects<DesignProject>;
  trashedMotionProjects: RefreshableProjects<SavedProject>;
  myDesignProjects: RefreshableNullableProjects<DesignProject>;
  myMotionProjects: RefreshableNullableProjects<SavedProject>;
}) {
  const restoreTrashedProjectByKind = useCallback(async (projectKind: 'design' | 'motion', projectId: string) => {
    if (projectKind === 'design') {
      await designClient.restoreProject(projectId);
    } else {
      await motionApi(`/projects/${encodeURIComponent(projectId)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
    }
  }, []);

  const deleteTrashedProjectByKind = useCallback(async (projectKind: 'design' | 'motion', projectId: string) => {
    if (projectKind === 'design') {
      await designClient.deleteProject(projectId);
    } else {
      await motionApi(`/projects/${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
      });
    }
  }, []);

  const refreshAfterTrashProjectMutation = useCallback((kinds: ReadonlySet<'design' | 'motion'>) => {
    if (kinds.has('design')) {
      trashedDesignProjects.refresh();
      myDesignProjects.refresh();
    }
    if (kinds.has('motion')) {
      trashedMotionProjects.refresh();
      myMotionProjects.refresh();
    }
  }, [myDesignProjects, myMotionProjects, trashedDesignProjects, trashedMotionProjects]);

  const restoreAllTrashedProjects = useCallback(async () => {
    let restored = 0;
    let failed = 0;
    for (const project of trashedDesignProjects.projects) {
      try {
        await designClient.restoreProject(project.id);
        restored++;
      } catch {
        failed++;
      }
    }
    for (const project of trashedMotionProjects.projects) {
      try {
        await motionApi(`/projects/${encodeURIComponent(project.id)}/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        restored++;
      } catch {
        failed++;
      }
    }
    if (trashedDesignProjects.projects.length > 0) {
      trashedDesignProjects.refresh();
      myDesignProjects.refresh();
    }
    if (trashedMotionProjects.projects.length > 0) {
      trashedMotionProjects.refresh();
      myMotionProjects.refresh();
    }
    return { restored, failed };
  }, [myDesignProjects, myMotionProjects, trashedDesignProjects, trashedMotionProjects]);

  const emptyTrashedProjects = useCallback(async () => {
    let deleted = 0;
    let failed = 0;
    for (const project of trashedDesignProjects.projects) {
      try {
        await designClient.deleteProject(project.id);
        deleted++;
      } catch {
        failed++;
      }
    }
    for (const project of trashedMotionProjects.projects) {
      try {
        await motionApi(`/projects/${encodeURIComponent(project.id)}`, {
          method: 'DELETE',
        });
        deleted++;
      } catch {
        failed++;
      }
    }
    if (trashedDesignProjects.projects.length > 0) trashedDesignProjects.refresh();
    if (trashedMotionProjects.projects.length > 0) trashedMotionProjects.refresh();
    return { deleted, failed };
  }, [trashedDesignProjects, trashedMotionProjects]);

  return {
    restoreTrashedProjectByKind,
    deleteTrashedProjectByKind,
    refreshAfterTrashProjectMutation,
    restoreAllTrashedProjects,
    emptyTrashedProjects,
  };
}

export function useAssetsLibrarySummary({
  studio,
  kind,
  studioProjectView,
  designScenarioFilter = null,
  visibilityFilter = 'all',
  showAllProjectsShelf,
  workspaceReadOnly,
  isTeamWorkspace,
  query,
  source,
  browserTotal,
  visibleAssets,
  designProjects,
  motionProjects,
  games,
  tvProjects,
  trashedDesignProjects,
  trashedMotionProjects,
  gameStudioEnabled,
  opentvCloudEnabled,
  gameRowColumns,
}: {
  studio: boolean;
  kind: AssetKind;
  studioProjectView: string | null;
  designScenarioFilter?: string | null;
  visibilityFilter?: AssetVisibilityFilter;
  showAllProjectsShelf: boolean;
  workspaceReadOnly: boolean;
  isTeamWorkspace: boolean;
  query: string;
  source: string;
  browserTotal: number | null;
  visibleAssets: LibraryAsset[];
  designProjects: DesignProject[] | null;
  motionProjects: SavedProject[] | null;
  games: GameCard[] | null;
  tvProjects: TvProjectCard[] | null;
  trashedDesignProjects: DesignProject[];
  trashedMotionProjects: SavedProject[];
  gameStudioEnabled: boolean;
  opentvCloudEnabled: boolean;
  gameRowColumns: number;
}) {
  const trashedProjectCount = trashedDesignProjects.length + trashedMotionProjects.length;

  const toGameSearchable = (g: GameCard) => ({
    id: g.id,
    title: g.title,
    description: g.description,
    tags: [g.genre, ...(g.style ? [g.style] : []), ...(g.setting ? [g.setting] : [])],
    aliases: [
      g.title,
      ...Object.values(g.i18n ?? {}).flatMap(loc => [loc?.title ?? '', loc?.description ?? '']),
    ],
  });

  const {
    filteredDesignProjects,
    filteredMotionProjects,
    filteredGames,
    filteredTvProjects,
    allMatchingProjectsCount,
    hasMatchingProjectsInAll,
    activeSearchResultCount,
    hasRenderedProjectCreateAction,
  } = useMemo(() => {
    const matchesVisibility = (visibility?: 'private' | 'team') => (
      visibilityFilter === 'all'
        ? true
        : visibilityFilter === 'team'
          ? visibility === 'team'
          : visibility !== 'team'
    );
    const trimmed = query.trim();
    const designBase = (designProjects ?? []).filter(project => {
      const scenarioOk = !designScenarioFilter
        || project.scenario === designScenarioFilter
        || (designScenarioFilter === 'design-system' && Boolean(project.designSystemId));
      return scenarioOk && matchesVisibility(project.visibility);
    });
    const nextFilteredDesign = trimmed
      ? rankSearchResults(designBase, trimmed, p => ({ id: p.id, title: p.title, subtitle: p.scenario ?? 'design', tags: [p.scenario ?? 'design'] })).map(r => r.item)
      : designBase;

    const motionBase = (motionProjects ?? []).filter(project => matchesVisibility(project.visibility));
    const nextFilteredMotion = trimmed
      ? rankSearchResults(motionBase, trimmed, p => ({ id: p.id, title: p.title, subtitle: 'Motion' })).map(r => r.item)
      : motionBase;

    const gamesBase = gameStudioEnabled ? (games ?? []).filter(game => matchesVisibility(game.visibility)) : [];
    const nextFilteredGames = trimmed
      ? rankSearchResults(gamesBase, trimmed, toGameSearchable).map(r => r.item)
      : gamesBase;

    const tvBase = opentvCloudEnabled ? (tvProjects ?? []).filter(project => matchesVisibility(project.visibility)) : [];
    const nextFilteredTv = trimmed
      ? rankSearchResults(tvBase, trimmed, p => ({ id: p.id, title: p.title, subtitle: p.kind ?? 'tv', tags: [p.kind ?? 'tv'] })).map(r => r.item)
      : tvBase;

    const allDesignMatches = trimmed
      ? rankSearchResults(designProjects ?? [], trimmed, p => ({ id: p.id, title: p.title, subtitle: p.scenario ?? 'design', tags: [p.scenario ?? 'design'] })).length
      : (designProjects ?? []).length;
    const allMotionMatches = trimmed
      ? rankSearchResults(motionProjects ?? [], trimmed, p => ({ id: p.id, title: p.title, subtitle: 'Motion' })).length
      : (motionProjects ?? []).length;
    const allGameMatches = gameStudioEnabled
      ? (trimmed ? rankSearchResults(games ?? [], trimmed, toGameSearchable).length : (games ?? []).length)
      : 0;
    const allTvMatches = opentvCloudEnabled
      ? (trimmed ? rankSearchResults(tvProjects ?? [], trimmed, p => ({ id: p.id, title: p.title, subtitle: p.kind ?? 'tv', tags: [p.kind ?? 'tv'] })).length : (tvProjects ?? []).length)
      : 0;
    const nextAllProjectsCount = showAllProjectsShelf
      ? allDesignMatches + allMotionMatches + allGameMatches + allTvMatches
      : 0;

    let nextActiveSearchResultCount = browserTotal ?? 0;
    let nextHasRenderedProjectCreateAction = false;
    if (!studio && studioProjectView === 'design') {
      nextActiveSearchResultCount = nextFilteredDesign.length;
      nextHasRenderedProjectCreateAction = nextFilteredDesign.length > 0;
    } else if (!studio && studioProjectView === 'motion') {
      nextActiveSearchResultCount = nextFilteredMotion.length;
      nextHasRenderedProjectCreateAction = nextFilteredMotion.length > 0;
    } else if (!studio && studioProjectView === 'games' && gameStudioEnabled) {
      nextActiveSearchResultCount = nextFilteredGames.length;
      nextHasRenderedProjectCreateAction = nextFilteredGames.length > 0;
    } else if (!studio && studioProjectView === 'tv' && opentvCloudEnabled) {
      nextActiveSearchResultCount = nextFilteredTv.length;
      nextHasRenderedProjectCreateAction = nextFilteredTv.length > 0;
    } else if (showAllProjectsShelf) {
      nextActiveSearchResultCount = (browserTotal ?? 0) + nextAllProjectsCount;
      nextHasRenderedProjectCreateAction = nextAllProjectsCount > 0;
    }

    return {
      filteredDesignProjects: nextFilteredDesign,
      filteredMotionProjects: nextFilteredMotion,
      filteredGames: nextFilteredGames,
      filteredTvProjects: nextFilteredTv,
      allMatchingProjectsCount: nextAllProjectsCount,
      hasMatchingProjectsInAll: Boolean(showAllProjectsShelf && trimmed && nextAllProjectsCount > 0),
      activeSearchResultCount: nextActiveSearchResultCount,
      hasRenderedProjectCreateAction: !studio && !workspaceReadOnly && nextHasRenderedProjectCreateAction,
    };
  }, [
    studio,
    studioProjectView,
    designScenarioFilter,
    visibilityFilter,
    showAllProjectsShelf,
    workspaceReadOnly,
    query,
    browserTotal,
    designProjects,
    motionProjects,
    gameStudioEnabled,
    games,
    opentvCloudEnabled,
    tvProjects,
  ]);

  const tabCounts = useMemo<AssetToolbarTabCounts>(() => {
    const counts: AssetToolbarTabCounts = {};
    if (designProjects) counts.design = designProjects.length;
    if (motionProjects) counts.motion = motionProjects.length;
    if (gameStudioEnabled && games) counts.games = games.length;
    if (opentvCloudEnabled && tvProjects) counts.tv = tvProjects.length;
    if (!studioProjectView && browserTotal !== null && !query && source === 'all') {
      if (kind === 'trash') {
        counts.trash = browserTotal + trashedProjectCount;
      } else if (kind === 'all') {
        counts.all = browserTotal
          + (counts.design ?? 0)
          + (counts.motion ?? 0)
          + (counts.games ?? 0)
          + (counts.tv ?? 0);
      } else {
        counts[kind] = browserTotal;
      }
    }
    return counts;
  }, [
    designProjects,
    motionProjects,
    gameStudioEnabled,
    games,
    opentvCloudEnabled,
    tvProjects,
    studioProjectView,
    browserTotal,
    query,
    source,
    kind,
    trashedProjectCount,
  ]);

  const { visibleBulkIds, unmanageableBulkIds } = useMemo(() => {
    const ids: string[] = [];
    const unmanageable = new Set<string>();
    const canManage = (isOwner?: boolean) => (isTeamWorkspace ? isOwner !== false : true);
    const pushProject = (prefix: 'design' | 'motion' | 'game' | 'tv', id: string, isOwner?: boolean) => {
      const fullId = `${prefix}:${id}`;
      ids.push(fullId);
      if (!canManage(isOwner)) unmanageable.add(fullId);
    };
    const q = query.trim();
    if (!studio && kind === 'trash' && !workspaceReadOnly) {
      for (const project of trashedDesignProjects) ids.push(`trash-design:${project.id}`);
      for (const project of trashedMotionProjects) ids.push(`trash-motion:${project.id}`);
      for (const asset of visibleAssets) ids.push(asset.id);
      return { visibleBulkIds: ids, unmanageableBulkIds: unmanageable };
    }
    if (!studio && !workspaceReadOnly && studioProjectView === 'design') {
      for (const project of filteredDesignProjects) pushProject('design', project.id, project.isOwner);
      return { visibleBulkIds: ids, unmanageableBulkIds: unmanageable };
    }
    if (!studio && !workspaceReadOnly && studioProjectView === 'motion') {
      for (const project of filteredMotionProjects) pushProject('motion', project.id, project.isOwner);
      return { visibleBulkIds: ids, unmanageableBulkIds: unmanageable };
    }
    if (!studio && !workspaceReadOnly && studioProjectView === 'games' && gameStudioEnabled) {
      for (const game of filteredGames) pushProject('game', game.id, game.isOwner);
      return { visibleBulkIds: ids, unmanageableBulkIds: unmanageable };
    }
    if (!studio && !workspaceReadOnly && studioProjectView === 'tv' && opentvCloudEnabled) {
      for (const project of filteredTvProjects) pushProject('tv', project.id, project.isOwner);
      return { visibleBulkIds: ids, unmanageableBulkIds: unmanageable };
    }
    if (showAllProjectsShelf && !workspaceReadOnly) {
      const designBase = designProjects ?? [];
      const designShelf = (q
        ? rankSearchResults(designBase, q, p => ({ id: p.id, title: p.title, tags: [p.scenario ?? 'design'] })).map(r => r.item)
        : [...designBase].sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))
      ).slice(0, 5);
      for (const project of designShelf) pushProject('design', project.id, project.isOwner);
      const motionBase = motionProjects ?? [];
      const motionShelf = (q
        ? rankSearchResults(motionBase, q, p => ({ id: p.id, title: p.title, subtitle: 'Motion' })).map(r => r.item)
        : [...motionBase].sort((a, b) => (b.openedAt ?? b.createdAt ?? 0) - (a.openedAt ?? a.createdAt ?? 0))
      ).slice(0, 5);
      for (const project of motionShelf) pushProject('motion', project.id, project.isOwner);
      if (gameStudioEnabled) {
        const gameBase = games ?? [];
        const gameShelf = (q
          ? rankSearchResults(gameBase, q, toGameSearchable).map(r => r.item)
          : gameBase
        ).slice(0, gameRowColumns);
        for (const game of gameShelf) pushProject('game', game.id, game.isOwner);
      }
      if (opentvCloudEnabled) {
        const tvBase = tvProjects ?? [];
        const tvShelf = (q
          ? rankSearchResults(tvBase, q, p => ({ id: p.id, title: p.title, tags: [p.kind ?? 'tv'] })).map(r => r.item)
          : [...tvBase].sort((a, b) => Date.parse(b.updatedAt ?? b.createdAt ?? '') - Date.parse(a.updatedAt ?? a.createdAt ?? ''))
        ).slice(0, 5);
        for (const project of tvShelf) pushProject('tv', project.id, project.isOwner);
      }
    }
    for (const asset of visibleAssets) ids.push(asset.id);
    return { visibleBulkIds: ids, unmanageableBulkIds: unmanageable };
  }, [
    studio,
    kind,
    studioProjectView,
    filteredDesignProjects,
    filteredMotionProjects,
    filteredGames,
    filteredTvProjects,
    trashedDesignProjects,
    trashedMotionProjects,
    showAllProjectsShelf,
    workspaceReadOnly,
    isTeamWorkspace,
    query,
    designProjects,
    motionProjects,
    gameStudioEnabled,
    gameRowColumns,
    games,
    opentvCloudEnabled,
    tvProjects,
    visibleAssets,
  ]);

  return {
    trashedProjectCount,
    hasMatchingProjectsInAll,
    allMatchingProjectsCount,
    activeSearchResultCount,
    hasRenderedProjectCreateAction,
    tabCounts,
    visibleBulkIds,
    unmanageableBulkIds,
  };
}

export function resolveBulkSuperAgentAttachments({
  selectedIds,
  visibleAssets,
  designProjects,
  motionProjects,
  games,
  tvProjects,
}: {
  selectedIds: readonly string[];
  visibleAssets: readonly LibraryAsset[];
  designProjects?: readonly DesignProject[] | null;
  motionProjects?: readonly SavedProject[] | null;
  games?: readonly GameCard[] | null;
  tvProjects?: readonly TvProjectCard[] | null;
}): SuperAgentResourceAttachment[] {
  if (!selectedIds.length) return [];
  const assetById = new Map(visibleAssets.map(item => [item.id, item]));
  const designById = new Map((designProjects ?? []).map(item => [item.id, item]));
  const motionById = new Map((motionProjects ?? []).map(item => [item.id, item]));
  const gameById = new Map((games ?? []).map(item => [item.id, item]));
  const tvById = new Map((tvProjects ?? []).map(item => [item.id, item]));
  const out: SuperAgentResourceAttachment[] = [];
  for (const id of selectedIds) {
    const projectMatch = /^(design|motion|game|tv):(.+)$/.exec(id);
    if (projectMatch) {
      const [, projectKind, projectId] = projectMatch;
      if (projectKind === 'design') {
        const project = designById.get(projectId);
        if (project) {
          out.push({
            kind: 'design-project',
            id: project.id,
            title: project.title,
            scenario: project.scenario,
            subtitle: project.scenario,
            updatedAt: project.updatedAt,
            previewUrl: project.previewBase ? project.previewBase + project.entry : designRoutes.raw(project.id, project.entry),
          });
        }
      } else if (projectKind === 'motion') {
        const project = motionById.get(projectId);
        if (project) {
          out.push({
            kind: 'motion-project',
            id: project.id,
            title: project.title,
            subtitle: 'Video',
            updatedAt: project.openedAt ?? project.createdAt,
          });
        }
      } else if (projectKind === 'game') {
        const game = gameById.get(projectId);
        if (game) {
          const updatedAt = Date.parse(game.updatedAt);
          out.push({
            kind: 'game-project',
            id: game.id,
            title: game.title,
            subtitle: 'Game project',
            ...(Number.isFinite(updatedAt) ? { updatedAt } : {}),
            ...(game.playableAd !== undefined ? { playableAd: game.playableAd } : {}),
          });
        }
      } else if (projectKind === 'tv') {
        const project = tvById.get(projectId);
        if (project) {
          const rawUpdated = project.updatedAt ?? project.createdAt;
          const updatedAt = typeof rawUpdated === 'string' ? Date.parse(rawUpdated) : undefined;
          out.push({
            kind: 'tv-project',
            id: project.id,
            title: project.title,
            subtitle: 'Short Drama Studio',
            ...(typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? { updatedAt } : {}),
          });
        }
      }
      continue;
    }
    const asset = assetById.get(id);
    const current = asset ? assetVersion(asset) : undefined;
    if (!asset || !current) continue;
    const attachment = capabilityRefToAttachment({
      kind: 'asset',
      id: asset.id,
      title: asset.name,
      modality: asset.modality,
      versionId: current.id,
      previewUrl: assetMediaUrl(asset.id, current.id),
      model: current.model,
      prompt: current.prompt,
    });
    if (attachment) out.push(attachment);
  }
  return out;
}

function inferBulkHandoffMode(
  attachments: readonly SuperAgentResourceAttachment[],
): SuperAgentHandoffPayload['mode'] {
  const kinds = new Set(attachments.map(item => item.kind));
  if (kinds.size !== 1) return undefined;
  const [only] = kinds;
  if (only === 'design-project') return 'design';
  if (only === 'motion-project') return 'motion';
  if (only === 'game-project') return 'game';
  if (only === 'tv-project') return 'tv';
  return undefined;
}

export function buildBulkSuperAgentHandoff(
  attachments: readonly SuperAgentResourceAttachment[],
  locale: string,
  t?: Translate,
): SuperAgentHandoffPayload | null {
  if (!attachments.length) return null;
  const first = attachments[0];
  if (attachments.length === 1 && first.kind === 'asset' && first.modality && first.versionId) {
    return buildSuperAgentHandoff({
      kind: 'asset',
      id: first.id,
      title: first.title,
      modality: first.modality,
      versionId: first.versionId,
      previewUrl: first.previewUrl,
    }, {
      locale,
      newChat: true,
      autoSend: false,
    });
  }
  const prompt = attachments.length === 1
    ? (t ? t('Continue creating with "{title}".', { title: first.title }) : `Continue creating with "${first.title}".`)
    : (t ? t('Create with these {count} selected workspace items.', { count: attachments.length }) : `Create with these ${attachments.length} selected workspace items.`);
  const lines = attachments.map(item => (
    item.kind === 'asset'
      ? `- asset (${item.modality ?? 'media'}) "${item.title}" (assetId="${item.id}"${item.versionId ? `, versionId="${item.versionId}"` : ''})`
      : `- ${item.kind} "${item.title}" (projectId="${item.id}")`
  ));
  const hiddenInstructions = [
    `Use the following ${attachments.length} attached workspace items as references/context and present the result in the Artifact Viewer:`,
    ...lines,
    locale ? `Reply to the user in ${locale}.` : '',
  ].filter(Boolean).join('\n');
  const mode = inferBulkHandoffMode(attachments);
  return {
    prompt,
    hiddenInstructions,
    attachments: [...attachments],
    ...(mode ? { mode } : {}),
    newChat: true,
    autoSend: false,
  };
}

export function useProjectShelfSelections(
  active: boolean,
  selectedIdSet: ReadonlySet<string>,
  toggleId: (id: string) => void,
  quickToggleId?: (id: string) => void,
) {
  return useMemo(() => {
    const makeSelection = (prefix: string): StudioProjectSelection => ({
      active,
      isSelected: (id: string) => selectedIdSet.has(`${prefix}:${id}`),
      onToggle: (id: string) => toggleId(`${prefix}:${id}`),
      ...(quickToggleId ? { onQuickToggle: (id: string) => quickToggleId(`${prefix}:${id}`) } : {}),
    });
    return {
      trashedDesign: makeSelection('trash-design'),
      trashedMotion: makeSelection('trash-motion'),
      design: makeSelection('design'),
      motion: makeSelection('motion'),
      game: makeSelection('game'),
      tv: makeSelection('tv'),
    };
  }, [active, selectedIdSet, toggleId, quickToggleId]);
}

export function useAssetDetailQuickActions({
  selected,
  version,
  onOpenStudio,
  validateLibraryReference,
  reportUseAsReference,
  onToastInfo,
  onError,
  t,
}: {
  selected?: LibraryAsset;
  version?: AssetVersion;
  onOpenStudio?: (destination: StudioDestination, initialDraft?: AssetDraft) => void;
  validateLibraryReference: (asset: LibraryAsset, versionId: string, strict?: boolean) => string | undefined;
  reportUseAsReference: () => void;
  onToastInfo: (message: string) => void;
  onError: (message: string) => void;
  t: Translate;
}) {
  const copySelectedUrl = useCallback(async () => {
    if (!selected || !version) return;
    const path = publicUrl(assetMediaUrl(selected.id, version.id));
    const absoluteUrl = typeof window !== 'undefined' ? new URL(path, window.location.origin).toString() : path;
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      onToastInfo(t('Link copied'));
    } catch {
      onError(t('Could not copy link'));
    }
  }, [onError, onToastInfo, selected, t, version]);

  const copySelectedImage = useCallback(async () => {
    if (!selected || !version || selected.modality !== 'image') return;
    const url = assetMediaUrl(selected.id, version.id);
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('Clipboard image write unsupported');
      }
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to fetch image');
      const rawBlob = await res.blob();
      let pngBlob = rawBlob;
      if (rawBlob.type !== 'image/png') {
        const bitmap = await createImageBitmap(rawBlob);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not encode PNG'))), 'image/png');
        });
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      onToastInfo(t('Image copied'));
    } catch {
      onError(t('Could not copy image to clipboard'));
    }
  }, [onError, onToastInfo, selected, t, version]);

  const handleQuickStudioAction = useCallback((sceneId: AssetQuickStudioAction) => {
    if (!selected || !version || selected.modality !== 'image' || !onOpenStudio) return;
    const invalidReason = validateLibraryReference(selected, version.id, true);
    if (invalidReason) { onError(invalidReason); return; }
    reportUseAsReference();
    onOpenStudio(mediaEditorDestination(sceneId), {
      modality: sceneId === 'image-to-video' ? 'video' : 'image',
      prompt: '',
      references: [{
        reference: {
          assetId: selected.id,
          versionId: version.id,
          ...(sceneId === 'image-to-video' ? { role: 'first_frame' as const } : {}),
        },
        name: selected.name,
      }],
    });
  }, [onError, onOpenStudio, reportUseAsReference, selected, validateLibraryReference, version]);

  return { copySelectedUrl, copySelectedImage, handleQuickStudioAction };
}
