import { ensureLocaleNamespaces, isLocale } from '../i18n/messages';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { apiPath } from '../../../shared/public-base';
import { embeddedEditors } from '../gameHostBoundary/editor';
import { gameFetch } from '../gameHostBoundary/api';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { designRoutes } from '../../../shared/design-project';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { fetchWorkspaceResources, subscribeSuperAgentCacheOwner, superAgentCacheOwner } from './superAgentClient';
import { designSkillToAttachment, loadCloudMotionTemplatesForMention, loadPublicDesignTemplates, motionTemplateToAttachment } from './composerCatalog';
import { useCloudAccountEpoch, useCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { useWorkspaceResourceList } from './useWorkspaceResourceList';
import { designClient } from '../design/designClient';
import { motionApi, type ProjectCatalog } from '../motion/useWorkspace';
import { useAccountSummary } from '../motion/AccountSettings';

type TvProjectSummary = {
  id?: string;
  projectId?: string;
  title?: string;
  name?: string;
  createdAt?: string | number;
  updatedAt?: string | number;
};

const TV_PROJECTS_CACHE_TTL_MS = 15_000;
const tvProjectsCache = new Map<string, { expiresAt: number; items: SuperAgentResourceAttachment[] }>();

export function clearTvReferenceProjectsCache(): void {
  tvProjectsCache.clear();
}

export async function fetchTvProjectOverview(
  projectId: string,
  workspaceId?: string | null,
  options?: { needCanvasId?: boolean },
): Promise<{ title?: string; canvasId?: string } | null> {
  const pid = projectId.trim();
  if (!pid || !isCloudFeatureEnabled('opentvCloud')) return null;
  try {
    const validWs = readValidTvWorkspaceId(workspaceId);
    const headers = validWs ? { [OPENTV_WORKSPACE_HEADER]: validWs } : undefined;
    const res = await gameFetch(apiPath(`${OPENTV_API_PREFIX}/projects/${encodeURIComponent(pid)}`), {
      credentials: 'include',
      ...(headers ? { headers } : {}),
    });
    if (!res.ok) return null;
    const raw = (await res.json().catch(() => {
      // fail-open: malformed OpenTV project payload falls back to default title/canvas
      return null;
    })) as
      | {
          project?: { name?: string; title?: string; activeCanvasId?: string; canvases?: Array<{ id?: string }> };
          name?: string;
          title?: string;
          activeCanvasId?: string;
          canvases?: Array<{ id?: string }>;
        }
      | null;
    const proj = raw?.project ?? raw;
    const title = (proj?.name ?? proj?.title ?? '').trim() || undefined;
    let canvasId = (proj?.activeCanvasId ?? proj?.canvases?.[0]?.id ?? '').trim() || undefined;
    if (!canvasId && options?.needCanvasId) {
      const canvasesRes = await gameFetch(apiPath(`${OPENTV_API_PREFIX}/projects/${encodeURIComponent(pid)}/canvases`), {
        credentials: 'include',
        ...(headers ? { headers } : {}),
      });
      if (canvasesRes.ok) {
        const canvasesData = (await canvasesRes.json().catch(() => {
          // fail-open: malformed OpenTV canvases payload leaves canvasId unresolved
          return null;
        })) as
          | { canvases?: Array<{ id?: string }> }
          | Array<{ id?: string }>
          | null;
        const list = Array.isArray(canvasesData) ? canvasesData : canvasesData?.canvases;
        const firstId = list?.find(c => typeof c?.id === 'string' && c.id.trim())?.id?.trim();
        if (firstId) canvasId = firstId;
      }
    }
    return { ...(title ? { title } : {}), ...(canvasId ? { canvasId } : {}) };
  } catch {
    // fail-open: OpenTV project metadata lookup is best-effort during companion open
    return null;
  }
}

/**
 * Fetches cloud OpenTV workspace projects for SuperAgent `@` / quick-open references.
 * Fails open to `[]` when OpenTV is not mounted or unavailable so other studios never break.
 */
export async function fetchTvReferenceProjects(
  workspaceId?: string,
  options?: { signal?: AbortSignal; cacheKey?: string; bypassCache?: boolean },
): Promise<SuperAgentResourceAttachment[]> {
  if (!isCloudFeatureEnabled('opentvCloud')) return [];
  try {
    const validWs = readValidTvWorkspaceId(workspaceId);
    const cacheKey = options?.cacheKey ? `${options.cacheKey}:${validWs ?? 'default'}` : undefined;
    if (cacheKey && !options?.bypassCache) {
      const hit = tvProjectsCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        return hit.items;
      }
    }
    const res = await gameFetch(apiPath(`${OPENTV_API_PREFIX}/projects`), {
      credentials: 'include',
      ...(options?.signal ? { signal: options.signal } : {}),
      ...(validWs ? { headers: { [OPENTV_WORKSPACE_HEADER]: validWs } } : {}),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => {
      // fail-open: malformed OpenTV projects payload should not block other Studio references
      return null;
    })) as { projects?: TvProjectSummary[] } | null;
    if (!Array.isArray(data?.projects)) return [];
    const out: SuperAgentResourceAttachment[] = [];
    for (const item of data.projects) {
      const id = (item.id ?? item.projectId ?? '').trim();
      if (!id) continue;
      const title = (item.title ?? item.name ?? id).trim() || id;
      const rawUpdated = item.updatedAt ?? item.createdAt;
      const updatedAt =
        typeof rawUpdated === 'number' && Number.isFinite(rawUpdated)
          ? rawUpdated
          : typeof rawUpdated === 'string' && rawUpdated
            ? Date.parse(rawUpdated)
            : undefined;
      out.push({
        kind: 'tv-project',
        id,
        title,
        subtitle: 'Short Drama Studio',
        ...(typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? { updatedAt } : {}),
      });
    }
    if (cacheKey) {
      tvProjectsCache.set(cacheKey, { expiresAt: Date.now() + TV_PROJECTS_CACHE_TTL_MS, items: out });
    }
    return out;
  } catch {
    // fail-open: OpenTV may be unmounted, aborted, or unavailable in this environment
    return [];
  }
}

// The mixed resource catalog includes public templates and applies a global result cap.
// Read each project list before filtering so templates cannot crowd out workspace projects.
async function loadReferenceProjects(
  cloud: boolean,
  workspaceId?: string,
  tvOptions?: { signal?: AbortSignal; cacheKey?: string; bypassCache?: boolean },
) {
  const results = await Promise.allSettled([
    ...(embeddedEditors ? [designClient.listProjects({ trashed: false }).then(({ projects }) => projects
      .filter(project => !project.trashedAt)
      .map((project): SuperAgentResourceAttachment => ({
        kind: 'design-project', id: project.id, title: project.title, updatedAt: project.updatedAt,
        scenario: project.scenario, subtitle: project.scenario, previewUrl: project.previewBase ? project.previewBase + project.entry : designRoutes.raw(project.id, project.entry),
      }))),
    motionApi<ProjectCatalog>('/projects', { suppressAuthRecovery: true }).then(({ projects }) => (Array.isArray(projects) ? projects : [])
      .filter(project => !project.trashedAt && project.titleKey !== 'OpenMotion Sample Video')
      .map((project): SuperAgentResourceAttachment => ({
        kind: 'motion-project', id: project.id, title: project.title, subtitle: 'Video',
        updatedAt: project.openedAt ?? project.createdAt,
      }))),
    ] : []),
    ...(cloud ? [fetchTvReferenceProjects(workspaceId, tvOptions)] : []),
    import('../motion/game/gameCatalogRuntime').then(({ gameApi }) => gameApi.catalog()).then(({ games }) => games
      .filter(game => game.source === 'mine')
      .map((game): SuperAgentResourceAttachment => ({
        kind: 'game-project', id: game.id, title: game.title, subtitle: 'Game project',
        updatedAt: Date.parse(game.updatedAt), playableAd: game.playableAd,
      }))),
  ]);
  const items = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  items.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return { items, failed: results.some(result => result.status === 'rejected') };
}

type CatalogKind = 'projects' | 'skills' | 'templates';
export type ComposerSubmenuKind = CatalogKind | 'asset' | 'brand-kit';

async function loadResources(
  kind: CatalogKind,
  locale: string,
  cloud: boolean,
  guest: boolean,
  query: string,
  workspaceId?: string,
  tvOptions?: { signal?: AbortSignal; cacheKey?: string; bypassCache?: boolean },
) {
  if (guest && kind === 'projects') return { items: [], failed: false };
  if (embeddedEditors && cloud && kind === 'templates') {
    const lists = await Promise.allSettled([
      loadPublicDesignTemplates(),
      loadCloudMotionTemplatesForMention(locale, query).then(items => items.map(motionTemplateToAttachment)),
    ]);
    return {
      items: lists.flatMap(list => list.status === 'fulfilled' ? list.value : []),
      failed: lists.some(list => list.status === 'rejected'),
    };
  }
  if (embeddedEditors && guest && kind === 'skills') {
    const { skills } = await designClient.listSkills();
    return { items: skills.map(designSkillToAttachment), failed: false };
  }
  if (kind === 'projects') return loadReferenceProjects(cloud, workspaceId, tvOptions);
  const kinds = kind === 'skills' ? ['workflow', 'skills'] : ['templates'];
  const results = await Promise.allSettled(kinds.map(category =>
    fetchWorkspaceResources({ kind: category, limit: 1000, locale }),
  ));
  return {
    items: results.flatMap(result => result.status === 'fulfilled' ? result.value.items : []),
    failed: results.some(result => result.status === 'rejected'),
  };
}

async function loadCreationSkills(locale: string, cloud: boolean, guest: boolean) {
  const [workspace, motion] = await Promise.allSettled([
    loadResources('skills', locale, cloud, guest, ''),
    Promise.all([
      import('../motion/skillCatalog'),
      ensureLocaleNamespaces(isLocale(locale) ? locale : 'en', ['skills']),
    ]),
  ]);
  const entries = new Map<string, SuperAgentResourceAttachment>();
  if (workspace.status === 'fulfilled') {
    for (const item of workspace.value.items) entries.set(resourceAttachmentKey(item), item);
  }
  // Guests only receive design skills from the workspace API. Include the public
  // Motion catalog for everyone, preserving workspace metadata for matching IDs.
  if (motion.status === 'fulfilled') {
    for (const skill of motion.value[0].motionSkills) {
      const key = resourceAttachmentKey({ kind: 'skill', id: skill.id });
      entries.set(key, {
        ...entries.get(key),
        id: skill.id, kind: 'skill', title: skill.title, subtitle: skill.useWhen,
        previewUrl: skill.cover?.poster ?? entries.get(key)?.previewUrl,
        tags: [...new Set([...(entries.get(key)?.tags ?? []), skill.category, 'Motion'])],
      });
    }
  }
  // Keep the first screen representative without changing order within each source.
  const groups = new Map<string, SuperAgentResourceAttachment[]>();
  for (const item of entries.values()) {
    const group = groups.get(item.kind) ?? [];
    group.push(item);
    groups.set(item.kind, group);
  }
  const items: SuperAgentResourceAttachment[] = [];
  for (let i = 0; items.length < entries.size; i++) {
    for (const group of groups.values()) if (group[i]) items.push(group[i]);
  }
  return {
    items,
    failed: workspace.status === 'rejected' || workspace.value.failed || motion.status === 'rejected',
  };
}

export function useComposerResources(kind: ComposerSubmenuKind, open: boolean, locale: string, query: string, creationSkills = false) {
  const cloud = useCloudDisklessMode();
  const guest = useIsKnownCloudGuest();
  const epoch = useCloudAccountEpoch();
  const { account } = useAccountSummary({ eager: false });
  const activeWorkspaceId = readValidTvWorkspaceId(
    account?.activeWorkspace?.externalWorkspaceId ?? account?.activeWorkspace?.id ?? null,
  );
  const owner = useSyncExternalStore(subscribeSuperAgentCacheOwner, superAgentCacheOwner, superAgentCacheOwner);
  const templateQuery = cloud && kind === 'templates' ? query.trim() : '';
  const libraryKind = kind === 'asset' || kind === 'brand-kit' ? kind : null;
  const library = useWorkspaceResourceList(libraryKind, open, undefined, libraryKind ? query.trim() : '', locale);
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadResources>> | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setResult(null);
    if (!open || kind === 'asset' || kind === 'brand-kit') return;
    let cancelled = false;
    const controller = new AbortController();
    const tvCacheKey = `${owner}:${epoch}`;
    const load = () => {
      const request = creationSkills && kind === 'skills'
        ? loadCreationSkills(locale, cloud, guest)
        : loadResources(kind, locale, cloud, guest, templateQuery, activeWorkspaceId, {
            signal: controller.signal,
            cacheKey: tvCacheKey,
            bypassCache: attempt > 0,
          });
      void request.then(next => {
        if (!cancelled) setResult(next);
      }).catch(() => {
        if (!cancelled) setResult({ items: [], failed: true });
      });
    };
    const timer = templateQuery ? setTimeout(load, 160) : undefined;
    if (!timer) load();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, kind, creationSkills, locale, attempt, cloud, guest, epoch, owner, templateQuery, activeWorkspaceId]);
  if (libraryKind) {
    const { state, loadingMore, loadMore, retry } = library;
    const ready = state.status === 'ready';
    return {
      result: state.status === 'loading' ? null : {
        items: ready ? state.items : [],
        failed: !ready || Boolean(state.pageError),
      },
      retry: ready && state.pageError ? loadMore : retry,
      loadMore: ready && state.nextOffset !== null && !loadingMore && !state.pageError ? loadMore : undefined,
    };
  }
  return { result, retry: () => setAttempt(value => value + 1) };
}
