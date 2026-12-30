import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiPath } from '../../../../shared/public-base';
import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../../packages/opentv-contracts';
import { tvStudioProjects, type ProjectCreationSource } from '../../../../packages/opentv-shared/project-source';
import { useHomeCanvasProjectIds } from './useHomeCanvasProjectIds';
import { readValidTvWorkspaceId } from '../../../../shared/tv-studio-host';
import { isKnownCloudGuest } from '../../utils/cloudRuntime';
import { initializeWorkspaceHistory, workspaceHistoryIndex, writeWorkspaceHistory } from '../../utils/workspaceHistory';
import { browserRequest } from '../diagnosticRequests';
import { getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from '../swrCache';
import { useWorkspaceScopeVersion } from '../useWorkspaceScopeVersion';

export interface TvProjectCard {
  id: string;
  creationSource?: ProjectCreationSource;
  title: string;
  visibility?: 'private' | 'team';
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  isOwner?: boolean;
  createdAt?: string;
  updatedAt?: string;
  activeCanvasId?: string | null;
  aspectRatio?: string | null;
  kind?: string | null;
}

export interface TvMediaAssetCard {
  assetId: string;
  projectId: string;
  projectName?: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'script' | 'model3d' | 'other';
  url?: string;
  previewUrl?: string;
  prompt?: string;
  canvasId?: string;
  createdAt?: string;
}

export interface MyTvWorkspace {
  projects: TvProjectCard[] | null;
  assets: TvMediaAssetCard[] | null;
  error: boolean;
  retry: () => void;
}

export function tvProjectUrl(projectId: string, canvasId?: string | null): string {
  const cleanProject = encodeURIComponent(projectId);
  const path = canvasId
    ? `/studios/tv/projects/${cleanProject}/canvas/${encodeURIComponent(canvasId)}`
    : `/studios/tv/projects/${cleanProject}/canvas`;
  return new URL(path, location.href).href;
}

export function openTvProject(projectId: string, canvasId?: string | null) {
  const target = new URL(tvProjectUrl(projectId, canvasId), location.href);
  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex();
  writeWorkspaceHistory(target, false, { page: index === null ? null : { href: location.href, index }, settings: null });
}

export function parseTimestamp(value: string | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function normalizeTvProjects(raw: unknown): TvProjectCard[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { projects?: unknown }).projects)
    ? (raw as { projects: unknown[] }).projects
    : [];
  const projects: TvProjectCard[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) continue;
    const title = (typeof rec.title === 'string' && rec.title.trim())
      || (typeof rec.name === 'string' && rec.name.trim())
      || id;
    projects.push({
      id,
      creationSource: rec.creationSource === 'home' || rec.creationSource === 'tv' ? rec.creationSource : undefined,
      title,
      visibility: rec.visibility === 'private' ? 'private' : rec.visibility === 'team' ? 'team' : undefined,
      ownerName: typeof rec.ownerName === 'string' ? rec.ownerName : null,
      ownerAvatarUrl: typeof rec.ownerAvatarUrl === 'string' ? rec.ownerAvatarUrl : null,
      isOwner: typeof rec.isOwner === 'boolean' ? rec.isOwner : undefined,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
      activeCanvasId: typeof rec.activeCanvasId === 'string' ? rec.activeCanvasId : null,
      aspectRatio: typeof rec.aspectRatio === 'string' ? rec.aspectRatio : null,
      kind: typeof rec.kind === 'string' ? rec.kind : null,
    });
  }
  return projects;
}

function normalizeTvAssets(raw: unknown): TvMediaAssetCard[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { assets?: unknown }).assets)
    ? (raw as { assets: unknown[] }).assets
    : [];
  const assets: TvMediaAssetCard[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const assetId = typeof rec.assetId === 'string' ? rec.assetId.trim() : '';
    const projectId = typeof rec.projectId === 'string' ? rec.projectId.trim() : '';
    if (!assetId || !projectId) continue;
    const rawKind = typeof rec.kind === 'string' ? rec.kind : 'other';
    const kind: TvMediaAssetCard['kind'] =
      rawKind === 'image' || rawKind === 'video' || rawKind === 'audio' || rawKind === 'script' || rawKind === 'model3d'
        ? rawKind
        : 'other';
    const name = (typeof rec.name === 'string' && rec.name.trim())
      || (typeof rec.relativePath === 'string' && rec.relativePath.split('/').pop()?.trim())
      || assetId;
    if (/^(orig-shot-|orig-clip-|orig-audio-|remake-image-|remake-video-|remake-audio-|role-)/i.test(name)) {
      continue;
    }
    assets.push({
      assetId,
      projectId,
      projectName: typeof rec.projectName === 'string' ? rec.projectName : undefined,
      name,
      kind,
      url: typeof rec.url === 'string' ? rec.url : undefined,
      previewUrl: typeof rec.previewUrl === 'string' ? rec.previewUrl : undefined,
      prompt: typeof rec.prompt === 'string' ? rec.prompt : undefined,
      canvasId: typeof rec.canvasId === 'string' ? rec.canvasId : undefined,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
    });
  }
  return assets;
}

/**
 * Loads TV Studio projects and media assets for the active workspace so host `/assets`
 * can render both the `TV` filter tab and the `All` shelf row cleanly (OPEND-8412).
 */
export function useMyTvWorkspace(
  active: boolean,
  workspaceKey = '',
  externalWorkspaceId?: string | null,
  scope: 'tv' | 'all' = 'tv',
): MyTvWorkspace {
  const scopeVersion = useWorkspaceScopeVersion(workspaceKey);
  const [state, setState] = useState<{
    scopeVersion: number;
    projects: TvProjectCard[] | null;
    assets: TvMediaAssetCard[] | null;
    error: boolean;
  }>({
    scopeVersion,
    projects: null,
    assets: null,
    error: false,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => subscribePrivateCacheInvalidation(() => {
    setState(current => ({ scopeVersion: current.scopeVersion, projects: null, assets: null, error: false }));
    if (getPrivateSwrIdentity()) setAttempt(v => v + 1);
  }), []);

  useEffect(() => {
    setState(current => (
      current.scopeVersion === scopeVersion
        ? current
        : { scopeVersion, projects: null, assets: null, error: false }
    ));
  }, [scopeVersion]);

  const validWs = readValidTvWorkspaceId(externalWorkspaceId);
  const homeIds = useHomeCanvasProjectIds(active && scope === 'tv' ? validWs : null);

  useEffect(() => {
    if (!active) return;
    if (isKnownCloudGuest()) {
      setState({ scopeVersion, projects: [], assets: [], error: false });
      return;
    }
    if (!validWs) return;
    const controller = new AbortController();
    let cancelled = false;
    const headers = { Accept: 'application/json', [OPENTV_WORKSPACE_HEADER]: validWs };

    const load = async () => {
      try {
        const [projRes, assetRes] = await Promise.all([
          browserRequest(apiPath(`${OPENTV_API_PREFIX}/projects`), { credentials: 'include', headers, signal: controller.signal }),
          browserRequest(apiPath(`${OPENTV_API_PREFIX}/assets`), { credentials: 'include', headers, signal: controller.signal }),
        ]);
        if (cancelled) return;
        if (projRes.status === 401 || projRes.status === 403 || projRes.status === 404) {
          setState({ scopeVersion, projects: [], assets: [], error: false });
          return;
        }
        if (!projRes.ok) {
          throw Object.assign(new Error(`TV projects request failed (${projRes.status})`), { status: projRes.status });
        }
        const projJson = await projRes.json().catch(() => ({ projects: [] }));
        const assetJson = assetRes.ok ? await assetRes.json().catch(() => ({ assets: [] })) : { assets: [] };
        if (cancelled) return;
        setState({
          scopeVersion,
          projects: normalizeTvProjects(projJson),
          assets: normalizeTvAssets(assetJson),
          error: false,
        });
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return;
        const status = err && typeof err === 'object' && 'status' in err ? (err as { status?: number }).status : undefined;
        if (status === undefined) {
          // Local/test environments without mounted /api/opentv should degrade silently to empty.
          setState({ scopeVersion, projects: [], assets: [], error: false });
          return;
        }
        setState(current => ({
          scopeVersion,
          projects: current.scopeVersion === scopeVersion ? current.projects : null,
          assets: current.scopeVersion === scopeVersion ? current.assets : null,
          error: true,
        }));
      }
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [active, attempt, scopeVersion, validWs]);

  const currentScopeMatch = state.scopeVersion === scopeVersion;
  const projects = useMemo(() => scope === 'tv' && state.projects
    ? tvStudioProjects(state.projects, homeIds)
    : state.projects, [scope, state.projects, homeIds]);
  return {
    projects: currentScopeMatch ? projects : null,
    assets: currentScopeMatch ? state.assets : null,
    error: currentScopeMatch ? state.error : false,
    retry: useCallback(() => {
      setState(current => ({ ...current, error: false }));
      setAttempt(v => v + 1);
    }, []),
  };
}

export function buildProjectCoversMap(assets: readonly TvMediaAssetCard[] | null): Map<string, TvMediaAssetCard[]> {
  const covers = new Map<string, TvMediaAssetCard[]>();
  if (!assets) return covers;
  const mediaByProject = new Map<string, TvMediaAssetCard[]>();
  for (const asset of assets) {
    if ((asset.kind !== 'image' && asset.kind !== 'video') || !(asset.previewUrl || asset.url)) continue;
    const list = mediaByProject.get(asset.projectId);
    if (list) list.push(asset);
    else mediaByProject.set(asset.projectId, [asset]);
  }
  for (const [projectId, list] of mediaByProject) {
    const ordered = [...list].sort((a, b) => {
      const aImg = a.kind === 'image' ? 0 : 1;
      const bImg = b.kind === 'image' ? 0 : 1;
      if (aImg !== bImg) return aImg - bImg;
      return parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt);
    });
    covers.set(projectId, ordered.slice(0, 3));
  }
  return covers;
}
