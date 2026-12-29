import { designApiPrefix } from '../platform/hosted-runtime';
import type {
  DesignProjectDetail,
  DesignProjectSummary,
  DesignSystemSummary,
  DesignTemplate,
} from './design-cloud-client';

export interface CachedDesignSessionWorkspace {
  workspaceId: string;
  workspaceName: string;
  workspaceType: 'personal' | 'team';
  workspaceMemberId: string;
  role: 'owner' | 'admin' | 'member';
  lifecycleState: 'active' | 'frozen' | 'archived' | 'deleted';
  effectiveWriteAccess: 'writable' | 'read_only' | 'unknown';
  isDefault?: boolean;
  planTier?: string | null;
}

export interface CachedDesignSessionPayload {
  authenticated: boolean;
  mode?: 'oidc' | 'dev';
  user?: {
    authUserId: string;
    appUserId: string;
    displayName: string;
    email: string | null;
    avatarUrl: string | null;
  };
  activeWorkspaceId?: string | null;
  canSwitchWorkspace?: boolean;
  amrConsoleUrl?: string | null;
  workspaces?: CachedDesignSessionWorkspace[];
}

interface Timestamped<T> {
  value: T;
  fetchedAt: number;
}

interface SeededProjectEntry {
  detail: DesignProjectDetail;
  justCreated: boolean;
  seededAt: number;
}

interface PrefetchedPreviewEntry {
  promise: Promise<string>;
  startedAt: number;
}

const CATALOG_FRESH_TTL_MS = 60_000;
const SESSION_FRESH_TTL_MS = 10_000;
const PROJECT_SEED_TTL_MS = 15_000;
const PREVIEW_PREFETCH_TTL_MS = 15_000;
const PROJECT_LIST_MAX_ENTRIES = 12;

let lastGlobalFetchRef: typeof globalThis.fetch | undefined =
  typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined;

const templatesByPrefix = new Map<string, Timestamped<DesignTemplate[]>>();
const templatesInflight = new Map<string, Promise<DesignTemplate[]>>();
const systemsByPrefix = new Map<string, Timestamped<DesignSystemSummary[]>>();
const systemsInflight = new Map<string, Promise<DesignSystemSummary[]>>();
const projectsByScope = new Map<string, Timestamped<DesignProjectSummary[]>>();

const sessionByPrefix = new Map<string, Timestamped<CachedDesignSessionPayload>>();
const sessionInflight = new Map<string, Promise<CachedDesignSessionPayload>>();

const seededProjects = new Map<string, SeededProjectEntry>();
const prefetchedPreviews = new Map<string, PrefetchedPreviewEntry>();

let accountListenerInstalled = false;

function ensureCacheEpoch(): void {
  const currentFetch =
    typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined;
  if (currentFetch !== lastGlobalFetchRef) {
    lastGlobalFetchRef = currentFetch;
    clearDesignCloudCaches();
  }
  if (!accountListenerInstalled && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    accountListenerInstalled = true;
    window.addEventListener('motion:account-changed', () => {
      invalidateDesignSessionCache();
    });
  }
}

export function currentDesignApiPrefix(): string {
  return designApiPrefix();
}

export function clearDesignCloudCaches(): void {
  templatesByPrefix.clear();
  templatesInflight.clear();
  systemsByPrefix.clear();
  systemsInflight.clear();
  projectsByScope.clear();
  sessionByPrefix.clear();
  sessionInflight.clear();
  seededProjects.clear();
  prefetchedPreviews.clear();
}

export function invalidateDesignSessionCache(): void {
  sessionByPrefix.clear();
  sessionInflight.clear();
  projectsByScope.clear();
  seededProjects.clear();
  prefetchedPreviews.clear();
}

export function peekCachedDesignTemplates(prefix = currentDesignApiPrefix()): DesignTemplate[] | undefined {
  ensureCacheEpoch();
  return templatesByPrefix.get(prefix)?.value;
}

export function isDesignTemplatesFresh(prefix = currentDesignApiPrefix(), ttlMs = CATALOG_FRESH_TTL_MS): boolean {
  ensureCacheEpoch();
  const entry = templatesByPrefix.get(prefix);
  return Boolean(entry && Date.now() - entry.fetchedAt < ttlMs);
}

export function getOrFetchDesignTemplates(
  fetcher: () => Promise<DesignTemplate[]>,
  options: { prefix?: string; force?: boolean } = {},
): Promise<DesignTemplate[]> {
  ensureCacheEpoch();
  const prefix = options.prefix ?? currentDesignApiPrefix();
  if (!options.force && isDesignTemplatesFresh(prefix)) {
    return Promise.resolve(templatesByPrefix.get(prefix)!.value);
  }
  const existing = templatesInflight.get(prefix);
  if (existing) return existing;
  const promise = fetcher()
    .then(list => {
      if (Array.isArray(list)) {
        templatesByPrefix.set(prefix, { value: list, fetchedAt: Date.now() });
      }
      return list;
    })
    .finally(() => {
      if (templatesInflight.get(prefix) === promise) templatesInflight.delete(prefix);
    });
  templatesInflight.set(prefix, promise);
  return promise;
}

export function peekCachedDesignSystems(prefix = currentDesignApiPrefix()): DesignSystemSummary[] | undefined {
  ensureCacheEpoch();
  return systemsByPrefix.get(prefix)?.value;
}

export function isDesignSystemsFresh(prefix = currentDesignApiPrefix(), ttlMs = CATALOG_FRESH_TTL_MS): boolean {
  ensureCacheEpoch();
  const entry = systemsByPrefix.get(prefix);
  return Boolean(entry && Date.now() - entry.fetchedAt < ttlMs);
}

export function getOrFetchDesignSystems(
  fetcher: () => Promise<DesignSystemSummary[]>,
  options: { prefix?: string; force?: boolean } = {},
): Promise<DesignSystemSummary[]> {
  ensureCacheEpoch();
  const prefix = options.prefix ?? currentDesignApiPrefix();
  if (!options.force && isDesignSystemsFresh(prefix)) {
    return Promise.resolve(systemsByPrefix.get(prefix)!.value);
  }
  const existing = systemsInflight.get(prefix);
  if (existing) return existing;
  const promise = fetcher()
    .then(list => {
      if (Array.isArray(list)) {
        systemsByPrefix.set(prefix, { value: list, fetchedAt: Date.now() });
      }
      return list;
    })
    .finally(() => {
      if (systemsInflight.get(prefix) === promise) systemsInflight.delete(prefix);
    });
  systemsInflight.set(prefix, promise);
  return promise;
}

function projectScopeKey(workspaceId: string, workspaceMemberId?: string): string {
  return `${currentDesignApiPrefix()}::${workspaceId}::${workspaceMemberId ?? ''}`;
}

export function peekCachedWorkspaceProjects(
  workspaceId: string,
  workspaceMemberId?: string,
): DesignProjectSummary[] | undefined {
  ensureCacheEpoch();
  return projectsByScope.get(projectScopeKey(workspaceId, workspaceMemberId))?.value;
}

export function setCachedWorkspaceProjects(
  workspaceId: string,
  workspaceMemberId: string | undefined,
  projects: DesignProjectSummary[],
): void {
  ensureCacheEpoch();
  const key = projectScopeKey(workspaceId, workspaceMemberId);
  projectsByScope.set(key, { value: projects, fetchedAt: Date.now() });
  while (projectsByScope.size > PROJECT_LIST_MAX_ENTRIES) {
    const oldest = projectsByScope.keys().next().value;
    if (oldest === undefined) break;
    projectsByScope.delete(oldest);
  }
}

export function invalidateWorkspaceProjectsCache(workspaceId?: string): void {
  ensureCacheEpoch();
  if (!workspaceId) {
    projectsByScope.clear();
    return;
  }
  for (const key of projectsByScope.keys()) {
    if (key.includes(`::${workspaceId}::`)) projectsByScope.delete(key);
  }
}

export function peekCachedDesignSession(
  options: { prefix?: string; maxAgeMs?: number } = {},
): CachedDesignSessionPayload | undefined {
  ensureCacheEpoch();
  const prefix = options.prefix ?? currentDesignApiPrefix();
  const entry = sessionByPrefix.get(prefix);
  if (!entry) return undefined;
  if (options.maxAgeMs !== undefined && Date.now() - entry.fetchedAt >= options.maxAgeMs) {
    return undefined;
  }
  return entry.value;
}

export function setCachedDesignSession(
  payload: CachedDesignSessionPayload,
  prefix = currentDesignApiPrefix(),
): void {
  ensureCacheEpoch();
  sessionByPrefix.set(prefix, { value: payload, fetchedAt: Date.now() });
}

export function getOrFetchDesignSession(
  fetcher: () => Promise<CachedDesignSessionPayload>,
  options: { prefix?: string; force?: boolean; maxAgeMs?: number } = {},
): Promise<CachedDesignSessionPayload> {
  ensureCacheEpoch();
  const prefix = options.prefix ?? currentDesignApiPrefix();
  const maxAgeMs = options.maxAgeMs ?? SESSION_FRESH_TTL_MS;
  if (!options.force) {
    const cached = peekCachedDesignSession({ prefix, maxAgeMs });
    if (cached) return Promise.resolve(cached);
    const existing = sessionInflight.get(prefix);
    if (existing) return existing;
  }
  const promise = fetcher()
    .then(payload => {
      sessionByPrefix.set(prefix, { value: payload, fetchedAt: Date.now() });
      return payload;
    })
    .finally(() => {
      if (sessionInflight.get(prefix) === promise) sessionInflight.delete(prefix);
    });
  sessionInflight.set(prefix, promise);
  return promise;
}

function projectKey(workspaceId: string, projectId: string): string {
  return `${currentDesignApiPrefix()}::${workspaceId}::${projectId}`;
}

export function seedDesignProjectDetail(
  workspaceId: string,
  detail: DesignProjectDetail,
  options: { justCreated?: boolean } = {},
): void {
  ensureCacheEpoch();
  if (!workspaceId || !detail?.projectId) return;
  seededProjects.set(projectKey(workspaceId, detail.projectId), {
    detail,
    justCreated: options.justCreated === true,
    seededAt: Date.now(),
  });
}

export function peekSeededDesignProjectDetail(
  workspaceId: string,
  projectId: string,
  maxAgeMs = PROJECT_SEED_TTL_MS,
): SeededProjectEntry | undefined {
  ensureCacheEpoch();
  const key = projectKey(workspaceId, projectId);
  const entry = seededProjects.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.seededAt >= maxAgeMs) {
    seededProjects.delete(key);
    return undefined;
  }
  return entry;
}

export function peekSeededDesignProjectDetailByProjectId(
  projectId: string,
  maxAgeMs = PROJECT_SEED_TTL_MS,
): SeededProjectEntry | undefined {
  ensureCacheEpoch();
  const prefix = currentDesignApiPrefix();
  const suffix = `::${projectId}`;
  const now = Date.now();
  for (const [key, entry] of seededProjects.entries()) {
    if (!key.startsWith(`${prefix}::`) || !key.endsWith(suffix)) continue;
    if (now - entry.seededAt >= maxAgeMs) {
      seededProjects.delete(key);
      continue;
    }
    return entry;
  }
  return undefined;
}

export function consumeSeededDesignProjectDetail(
  workspaceId: string,
  projectId: string,
  maxAgeMs = PROJECT_SEED_TTL_MS,
): SeededProjectEntry | undefined {
  const entry = peekSeededDesignProjectDetail(workspaceId, projectId, maxAgeMs);
  if (entry) {
    seededProjects.delete(projectKey(workspaceId, projectId));
  }
  return entry;
}

export function invalidateDesignProjectCache(workspaceId: string, projectId: string): void {
  ensureCacheEpoch();
  seededProjects.delete(projectKey(workspaceId, projectId));
  const prefix = `${currentDesignApiPrefix()}::${workspaceId}::${projectId}::`;
  for (const key of prefetchedPreviews.keys()) {
    if (key.startsWith(prefix)) prefetchedPreviews.delete(key);
  }
}

function previewKey(workspaceId: string, projectId: string, versionId: string | undefined, filePath: string): string {
  return `${currentDesignApiPrefix()}::${workspaceId}::${projectId}::${versionId ?? ''}::${filePath}`;
}

export function prefetchDesignPreviewText(
  workspaceId: string,
  projectId: string,
  versionId: string | undefined,
  filePath: string,
  loader: () => Promise<string>,
): void {
  ensureCacheEpoch();
  if (!workspaceId || !projectId || !filePath) return;
  const key = previewKey(workspaceId, projectId, versionId, filePath);
  if (prefetchedPreviews.has(key)) return;
  const promise = loader().catch(error => {
    if (prefetchedPreviews.get(key)?.promise === promise) {
      prefetchedPreviews.delete(key);
    }
    throw error;
  });
  // Attach a no-op rejection handler so an unused failed prefetch never causes an unhandled rejection.
  promise.catch(() => {});
  prefetchedPreviews.set(key, { promise, startedAt: Date.now() });
}

export function consumePrefetchedDesignPreviewText(
  workspaceId: string,
  projectId: string,
  versionId: string | undefined,
  filePath: string,
): Promise<string> | undefined {
  ensureCacheEpoch();
  const key = previewKey(workspaceId, projectId, versionId, filePath);
  const entry = prefetchedPreviews.get(key);
  if (!entry) return undefined;
  prefetchedPreviews.delete(key);
  if (Date.now() - entry.startedAt >= PREVIEW_PREFETCH_TTL_MS) {
    return undefined;
  }
  return entry.promise;
}
