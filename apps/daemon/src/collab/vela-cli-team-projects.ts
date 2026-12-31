import type { ProjectMetadata, PublicShareProjectRegistration, TeamProject } from '@open-design/contracts';
import type {
  UpsertVelaTeamProjectInput,
  VelaTeamProjectCatalogClient,
  VelaTeamProjectRecord,
  VelaTeamProjectSyncState,
} from '../integrations/vela-team-projects.js';
import {
  runVelaCommand,
  velaWorkspaceCommandOptions,
} from '../integrations/vela-command.js';
import type { ResourceHubPrincipal } from './resource-principal.js';
import { createSwrCache, type SwrCache } from './swr-cache.js';
import { parseCommentFileState } from './comment-file-facts.js';

const PROJECT_RESOURCE_PREFIX = 'project-';

/**
 * Wall-clock budget for the bounded get/list reads that confirm a catalog
 * removal. A hung CLI must settle as "unverified" instead of parking the
 * delete request forever.
 */
const CATALOG_CONFIRM_TIMEOUT_MS = 15_000;

/** Latest paired CLI only: no catalog/list or root-upload fallback. */
export async function ensurePrivateVelaTeamProject(
  projectId: string,
  principal: ResourceHubPrincipal,
  run: typeof runVelaCommand,
): Promise<PublicShareProjectRegistration> {
  const record = JSON.parse(await run(['team-projects', 'ensure-private', projectId])) as Partial<PublicShareProjectRegistration>;
  if (record.projectId !== projectId || record.workspaceId !== principal.teamId
    || record.ownerMemberId !== principal.memberId
    || typeof record.resourceId !== 'string' || !record.resourceId.trim()
    || (record.visibility !== 'private' && record.visibility !== 'team')
    || typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))) {
    throw new Error('PUBLIC_SHARE_PROJECT_CATALOG_UNAVAILABLE');
  }
  return record as PublicShareProjectRegistration;
}

/** Await the association ACK before any selected-file version/blob transport. */
export async function registerVelaTeamProjectResource(
  projectId: string, resourceId: string, run: typeof runVelaCommand,
): Promise<void> {
  const result = JSON.parse(await run(['team-projects', 'register-resource', projectId, resourceId])) as { ok?: unknown };
  if (result?.ok !== true) throw new Error('PUBLIC_SHARE_RESOURCE_REGISTRATION_UNAVAILABLE');
}

export type RunVelaTeamProjects = (
  args: string[],
  workspaceId?: string,
  options?: { timeoutMs?: number },
) => Promise<string>;
export type RunVelaResources = (
  args: string[],
  workspaceId?: string,
) => Promise<string>;

interface VelaCliTeamProjectCatalogOptions {
  run?: RunVelaTeamProjects;
  runResource?: RunVelaResources;
  supportsTeamProjects?: () => boolean | Promise<boolean>;
}

export type VelaOwnerProjectRegistration = Omit<PublicShareProjectRegistration, 'resourceId'> & { resourceId: string | null };

export interface VelaTeamProjectCatalog {
  list(workspaceId: string): Promise<TeamProject[]>;
  get(projectId: string, workspaceId: string): Promise<TeamProject | null>;
  upsert(input: {
    projectId: string;
    resourceId?: string;
    displayName?: string | null;
    syncState?: 'pending_upload' | 'syncing' | 'synced' | 'failed';
    lastSyncedVersionId?: string | null;
    metadata?: Record<string, unknown> | null;
  }, principal?: ResourceHubPrincipal | null): Promise<void>;
  remove(projectId: string, principal?: ResourceHubPrincipal | null): Promise<void>;
  ensurePrivate(projectId: string, principal: ResourceHubPrincipal): Promise<PublicShareProjectRegistration>;
  setVisibility(projectId: string, visibility: 'private' | 'team', principal: ResourceHubPrincipal): Promise<void>;
  /** Exact owner authority, independent of readable versions or team membership. */
  getRegistration(projectId: string, principal: ResourceHubPrincipal): Promise<VelaOwnerProjectRegistration | null>;
}

export interface ScopedVelaTeamProjectCatalogClientCache
  extends VelaTeamProjectCatalogClient {
  /**
   * Invalidate one verified principal, or every principal when a caller only
   * knows that the shared catalog changed (for example after an unshare or a
   * hub event).
   */
  invalidate(principal?: ResourceHubPrincipal): void;
  /** Invalidate every member-scoped entry for one exact Workspace. */
  invalidateWorkspace(workspaceId: string): void;
}

type TeamProjectWire = {
  projectId?: unknown;
  resourceId?: unknown;
  ownerMemberId?: unknown;
  displayName?: unknown;
  syncState?: unknown;
  lastSyncedVersionId?: unknown;
  publishedVersionId?: unknown;
  metadata?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  visibility?: unknown;
  workspaceId?: unknown;
};

type TeamProjectsListWire = {
  workspaceId?: unknown;
  projects?: unknown;
  ok?: unknown;
};

type SharedResourceWire = {
  id: string;
  teamId: string;
  kind: 'project';
  ownerMemberId: string;
  metadata?: unknown;
  createdAt: string;
  deletedAt?: null;
};

type SharedResourcesListWire = {
  resources?: unknown;
};

export function projectResourceId(projectId: string): string {
  return `${PROJECT_RESOURCE_PREFIX}${projectId}`;
}

export function createVelaCliTeamProjectCatalog(
  options: VelaCliTeamProjectCatalogOptions = {},
): VelaTeamProjectCatalog {
  const run = options.run ?? defaultRunVelaTeamProjects;
  const runResource = options.runResource ?? defaultRunVelaResources;
  const supportsTeamProjects = createTeamProjectsCapabilityCheck(
    run,
    options.supportsTeamProjects,
  );

  async function runJson<T>(
    args: string[],
    workspaceId: string,
  ): Promise<T> {
    const stdout = await run(args, workspaceId);
    const trimmed = stdout.trim();
    if (!trimmed) return {} as T;
    return JSON.parse(trimmed) as T;
  }

  async function list(workspaceId: string): Promise<TeamProject[]> {
    const resolvedWorkspaceId = requireWorkspaceId(workspaceId);
    if (!(await supportsTeamProjects(resolvedWorkspaceId))) {
      const resources = await listSharedProjectResources(
        runResource,
        resolvedWorkspaceId,
      );
      return resources.map(toFallbackTeamProject);
    }
    const stdout = await run(['list'], resolvedWorkspaceId);
    const payload = stdout.trim()
      ? JSON.parse(stdout.trim()) as TeamProjectsListWire
      : {};
    // The CLI command is workspace-scoped, but its response is still an
    // untrusted transport boundary. In particular a Personal workspace may
    // now use this catalog, so an active Team selection must never lend its
    // rows to the Personal caller if a CLI build ignores the explicit scope.
    if (payload.workspaceId !== undefined && payload.workspaceId !== resolvedWorkspaceId) {
      throw new Error('incomplete team project catalog: workspace mismatch');
    }
    if (Array.isArray(payload.projects) && payload.projects.some((row) => {
      const workspace = recordObject(row)?.workspaceId;
      return workspace !== undefined && workspace !== resolvedWorkspaceId;
    })) {
      throw new Error('incomplete team project catalog: workspace mismatch');
    }
    return Array.isArray(payload.projects)
      ? payload.projects.map(toTeamProject).filter((project): project is TeamProject => project != null)
      : [];
  }

  /**
   * Raw catalog rows for removal verification, without the display projection
   * that `list()` applies.
   *
   * `list()` hides rows a reader should not see: `visibility !== 'team'`,
   * rows without a readable published version (for example `syncState:
   * failed`), and rows missing display fields. A removal that reused those
   * filtered rows would read a still-present hidden row as an empty catalog
   * and report a false success (#9418), so this reader validates the transport
   * envelope and the workspace scope only. Anything it cannot trust — a
   * failure envelope (`ok: false`), a non-array `projects`, a foreign
   * workspace, an unparseable row — returns `null` (unverified) rather than an
   * empty row set.
   */
  async function readCatalogRows(
    workspaceId: string,
  ): Promise<Record<string, unknown>[] | null> {
    const resolvedWorkspaceId = requireWorkspaceId(workspaceId);
    let payload: TeamProjectsListWire;
    try {
      const stdout = await run(
        ['list'],
        resolvedWorkspaceId,
        { timeoutMs: CATALOG_CONFIRM_TIMEOUT_MS },
      );
      const trimmed = stdout.trim();
      if (!trimmed) return null;
      const record = recordObject(JSON.parse(trimmed));
      if (!record) return null;
      payload = record as TeamProjectsListWire;
    } catch {
      return null;
    }
    if (payload.ok === false) return null;
    // Older CLI builds omit `workspaceId`; the command is workspace-scoped, so
    // only a populated, different value is a mismatch.
    if (payload.workspaceId !== undefined && payload.workspaceId !== resolvedWorkspaceId) {
      return null;
    }
    if (!Array.isArray(payload.projects)) return null;
    const rows: Record<string, unknown>[] = [];
    for (const value of payload.projects) {
      const row = recordObject(value);
      if (!row) return null;
      if (row.workspaceId !== undefined && row.workspaceId !== resolvedWorkspaceId) {
        return null;
      }
      rows.push(row);
    }
    return rows;
  }

  let exactLookupUnavailable = false;

  return {
    list,
    ensurePrivate(projectId, principal) {
      return ensurePrivateVelaTeamProject(projectId, principal, (args) => run(args.slice(1), requirePrincipalWorkspaceId(principal)));
    },
    async setVisibility(projectId, visibility, principal) {
      const record = await runJson<TeamProjectWire>(['visibility', projectId, visibility], requirePrincipalWorkspaceId(principal));
      if (record.projectId !== projectId || record.workspaceId !== principal.teamId
        || record.ownerMemberId !== principal.memberId || record.visibility !== visibility
        || typeof record.resourceId !== 'string' || !record.resourceId.trim()) {
        throw new Error('TEAM_PROJECT_VISIBILITY_UNAVAILABLE');
      }
    },
    async getRegistration(projectId, principal) {
      try {
        const record = await runJson<TeamProjectWire>(['get', projectId, '--json'], requirePrincipalWorkspaceId(principal));
        if (record.projectId !== projectId || record.workspaceId !== principal.teamId
          || record.ownerMemberId !== principal.memberId
          || (record.visibility !== 'private' && record.visibility !== 'team')
          || (record.resourceId != null && typeof record.resourceId !== 'string')
          || typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))) {
          throw new Error('TEAM_PROJECT_REGISTRATION_UNAVAILABLE');
        }
        // A pending private row has owner authority even without a readable root.
        return { projectId, workspaceId: principal.teamId, ownerMemberId: principal.memberId,
          visibility: record.visibility, resourceId: typeof record.resourceId === 'string' ? record.resourceId : null, createdAt: record.createdAt };
      } catch (error) {
        if (isAuthoritativeTeamProjectNotFound(error)) return null;
        throw error;
      }
    },

    async get(projectId, workspaceId): Promise<TeamProject | null> {
      const resolvedWorkspaceId = requireWorkspaceId(workspaceId);
      if (exactLookupUnavailable) {
        return (await list(resolvedWorkspaceId))
          .find((project) => project.projectId === projectId) ?? null;
      }

      try {
        const payload = await runJson<TeamProjectWire>([
          'get',
          projectId,
          '--json',
        ], resolvedWorkspaceId);
        // A missing `workspaceId` is an older CLI build, not a foreign row:
        // the command is already workspace-scoped, so it is tolerated. Only a
        // populated, different value is a mismatch.
        if (payload.workspaceId !== undefined && payload.workspaceId !== resolvedWorkspaceId) {
          throw new Error('incomplete team project catalog: workspace mismatch');
        }
        return toTeamProject(payload);
      } catch (error) {
        if (isAuthoritativeTeamProjectNotFound(error)) return null;
        if (!isExactTeamProjectLookupUnavailable(error)) throw error;
        exactLookupUnavailable = true;
        return (await list(resolvedWorkspaceId))
          .find((project) => project.projectId === projectId) ?? null;
      }
    },

    async upsert(input, principal): Promise<void> {
      const workspaceId = requirePrincipalWorkspaceId(principal);
      // Explicit root synchronization cannot claim success when its catalog
      // transport is unavailable; no resource-index fallback is authority.
      if (!(await supportsTeamProjects(workspaceId))) throw new Error('TEAM_PROJECT_CATALOG_UNAVAILABLE');
      const args = [
        'upsert',
        input.projectId,
        '--resource-id',
        input.resourceId ?? projectResourceId(input.projectId),
      ];
      if (input.displayName?.trim()) args.push('--display-name', input.displayName.trim());
      if (input.syncState) args.push('--sync-state', input.syncState);
      if (input.lastSyncedVersionId?.trim()) {
        args.push('--last-synced-version-id', input.lastSyncedVersionId.trim());
      }
      if (input.metadata && Object.keys(input.metadata).length > 0) {
        args.push('--metadata-json', JSON.stringify(input.metadata));
      }
      await run(args, workspaceId);
    },

    async remove(projectId, principal): Promise<void> {
      const workspaceId = requirePrincipalWorkspaceId(principal);
      // The resource adapter removes the resource-index row in compatibility
      // mode; there is no separate catalog row to delete.
      if (!(await supportsTeamProjects(workspaceId))) return;
      const stdout = await run(['remove', projectId], workspaceId);
      // `vela team-projects remove` answers `{ "ok": true, "project": null }`
      // both when it deleted nothing and when the row was already gone (retry
      // or concurrent delete), so null alone is not proof of failure. Confirm
      // with one bounded get/list read: a row that still exists is the failure
      // this guard exists for; an absent row is idempotent success. Anything
      // the read cannot settle becomes a retryable unverified error instead of
      // a false success or a false permanent failure (#9418).
      const { verdict: payload, nonObjectJson } = readCatalogJsonVerdict(stdout);
      const verdict = payload !== null
        && (Object.prototype.hasOwnProperty.call(payload, 'project')
          || Object.prototype.hasOwnProperty.call(payload, 'ok'))
        ? payload
        : null;
      if (!verdict) {
        // JSON-looking output that carries no verdict (or cannot be parsed) is
        // not proof of success. JSON in an unsupported shape (a top-level
        // array or scalar) is a printed answer too, so it fails closed. Plain
        // text or empty output keeps the pre-guard legacy behavior.
        if (nonObjectJson || looksLikeCatalogJson(stdout)) {
          throw new Error('TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED');
        }
        return;
      }
      // An explicit failure answer is never success, even when it also carries
      // `project: null`; the null is not evidence that the row is gone.
      if (verdict.ok === false) {
        throw new Error('TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED');
      }
      if (verdict.project === null) {
        const exists = await catalogRowExistsAfterRemove(
          projectId,
          workspaceId,
          run,
          () => readCatalogRows(workspaceId),
        );
        if (exists === true) throw new Error('TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE');
        if (exists === null) throw new Error('TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED');
        return;
      }
    },
  };
}

export function createVelaCliTeamProjectCatalogClient(
  options: VelaCliTeamProjectCatalogOptions = {},
): VelaTeamProjectCatalogClient {
  const run = options.run ?? defaultRunVelaTeamProjects;
  const runResource = options.runResource ?? defaultRunVelaResources;
  const supportsTeamProjects = createTeamProjectsCapabilityCheck(
    run,
    options.supportsTeamProjects,
  );

  async function runJson<T>(args: string[], workspaceId: string): Promise<T> {
    const stdout = await run(args, workspaceId);
    const trimmed = stdout.trim();
    if (!trimmed) return {} as T;
    return JSON.parse(trimmed) as T;
  }

  return {
    async list(principal): Promise<VelaTeamProjectRecord[]> {
      // Capture before the first await. Capability detection may itself await,
      // during which another tab can switch the daemon's active Workspace.
      const workspaceId = principal.teamId.trim();
      if (!workspaceId) throw new Error('explicit workspace scope is required');
      if (!(await supportsTeamProjects(workspaceId))) {
        const resources = await listSharedProjectResources(
          runResource,
          workspaceId,
        );
        const records = resources.map(toFallbackVelaTeamProjectRecord);
        if (records.some((record) => record.workspaceId !== workspaceId)) {
          throw new Error('incomplete team project catalog: workspace mismatch');
        }
        return records;
      }
      const payload = await runJson<TeamProjectsListWire>(['list'], workspaceId);
      if (!Array.isArray(payload.projects)) {
        throw new Error('incomplete team project catalog: projects are missing');
      }
      const records = payload.projects
        .filter((project) => recordObject(project)?.visibility !== 'private')
        .map((project) => toVelaTeamProjectRecord(project));
      if (records.some((project) => project == null)) {
        throw new Error('incomplete team project catalog: invalid project row');
      }
      const completeRecords = (records as VelaTeamProjectRecord[]).filter((project) => project.visibility === undefined || project.visibility === 'team');
      if (completeRecords.some((project) => project.workspaceId !== workspaceId)) {
        throw new Error('incomplete team project catalog: workspace mismatch');
      }
      return completeRecords;
    },

    async upsert(
      input: UpsertVelaTeamProjectInput,
      principal,
    ): Promise<VelaTeamProjectRecord | null> {
      const workspaceId = principal.teamId.trim();
      if (!workspaceId) throw new Error('explicit workspace scope is required');
      // See the catalog adapter above: resource push owns the fallback index.
      if (!(await supportsTeamProjects(workspaceId))) return null;
      const args = [
        'upsert',
        input.projectId,
        '--resource-id',
        input.resourceId,
      ];
      if (input.displayName?.trim()) args.push('--display-name', input.displayName.trim());
      if (input.syncState) args.push('--sync-state', input.syncState);
      if (input.lastSyncedVersionId?.trim()) {
        args.push('--last-synced-version-id', input.lastSyncedVersionId.trim());
      }
      const stdout = await run(args, workspaceId);
      return toVelaTeamProjectRecord(JSON.parse(stdout.trim()) as unknown);
    },
  };
}

/**
 * Short-lived read cache for request-scoped project catalogs.
 *
 * One cache instance is created per complete principal identity. The fetcher
 * closes over that immutable principal, so a daemon-wide Workspace switch can
 * neither change the request sent to Vela nor place B's response in A's entry.
 */
export function createScopedVelaTeamProjectCatalogClientCache(
  client: VelaTeamProjectCatalogClient,
  freshMs = 3000,
): ScopedVelaTeamProjectCatalogClientCache {
  const lists = new Map<string, SwrCache<VelaTeamProjectRecord[]>>();
  const workspaceIds = new Map<string, string>();
  const scopeKey = (principal: ResourceHubPrincipal): string =>
    JSON.stringify([
      principal.teamId,
      principal.memberId,
      principal.role,
      principal.lifecycleState,
      principal.workspaceType ?? null,
    ]);

  const invalidate = (principal?: ResourceHubPrincipal): void => {
    if (principal) {
      const key = scopeKey(principal);
      lists.get(key)?.invalidate();
      lists.delete(key);
      workspaceIds.delete(key);
      return;
    }
    for (const list of lists.values()) list.invalidate();
    lists.clear();
    workspaceIds.clear();
  };

  const invalidateWorkspace = (workspaceIdInput: string): void => {
    const workspaceId = workspaceIdInput.trim();
    if (!workspaceId) return;
    for (const [key, cachedWorkspaceId] of workspaceIds) {
      if (cachedWorkspaceId !== workspaceId) continue;
      lists.get(key)?.invalidate();
      lists.delete(key);
      workspaceIds.delete(key);
    }
  };

  return {
    list(principal) {
      const key = scopeKey(principal);
      let list = lists.get(key);
      if (!list) {
        const capturedPrincipal = { ...principal };
        list = createSwrCache(
          () => client.list(capturedPrincipal),
          () => key,
          freshMs,
        );
        lists.set(key, list);
        workspaceIds.set(key, capturedPrincipal.teamId);
      }
      return list();
    },
    async upsert(input, principal) {
      const result = await client.upsert(input, principal);
      invalidate(principal);
      return result;
    },
    invalidate,
    invalidateWorkspace,
  };
}

export function createVelaCliTeamProjectCatalogClientFromEnv(
  options: VelaCliTeamProjectCatalogOptions = {},
): VelaTeamProjectCatalogClient | null {
  return shouldUseVelaCliTeamProjectCatalog()
    ? createVelaCliTeamProjectCatalogClient(options)
    : null;
}

export function createVelaCliTeamProjectCatalogFromEnv(
  options: VelaCliTeamProjectCatalogOptions = {},
): VelaTeamProjectCatalog | null {
  return shouldUseVelaCliTeamProjectCatalog()
    ? createVelaCliTeamProjectCatalog(options)
    : null;
}

export function shouldUseVelaCliTeamProjectCatalog(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.OD_WORKSPACE_CONTEXT_SOURCE?.trim() === 'vela') return true;
  const explicitTransport = env.OD_TEAM_PROJECTS_TRANSPORT?.trim();
  if (explicitTransport) return explicitTransport === 'vela-cli';
  return env.OD_RESOURCE_TRANSPORT?.trim() === 'vela-cli';
}

function toTeamProject(input: unknown): TeamProject | null {
  if (!input || typeof input !== 'object') return null;
  const record = input as TeamProjectWire;
  if (record.visibility !== undefined && record.visibility !== 'team') return null;
  // The published ref is the durable read boundary. A failed newer sync must
  // not hide the last successfully published version. Older Vela responses do
  // not carry this field, so retain their last known successful-version hint;
  // a genuine first failure still has neither signal and remains hidden.
  if (!hasReadablePublishedVersion(record)) {
    return null;
  }
  if (
    typeof record.projectId !== 'string' ||
    typeof record.ownerMemberId !== 'string' ||
    typeof record.createdAt !== 'string'
  ) {
    return null;
  }
  const project: TeamProject = {
    projectId: record.projectId,
    ownerMemberId: record.ownerMemberId,
    sharedAt: record.createdAt,
  };
  if (typeof record.displayName === 'string' && record.displayName.trim()) {
    project.name = record.displayName.trim();
  }
  const metadata = recordObject(record.metadata);
  if (metadata) {
    if (typeof metadata.skillId === 'string') project.skillId = metadata.skillId;
    if (typeof metadata.designSystemId === 'string') project.designSystemId = metadata.designSystemId;
    const projectMetadata = recordObject(metadata.metadata);
    if (projectMetadata) {
      // SAFETY: this opaque app-owned DTO round-trips persisted catalog metadata.
      const unreserved = { ...projectMetadata };
      delete unreserved._commentFiles;
      project.metadata = unreserved as unknown as ProjectMetadata;
    }
    if (typeof metadata.createdAt === 'number') project.createdAt = metadata.createdAt;
    if (typeof metadata.updatedAt === 'number') project.updatedAt = metadata.updatedAt;
  }
  if (typeof record.updatedAt === 'string') {
    const updatedAt = Date.parse(record.updatedAt);
    if (Number.isFinite(updatedAt) && project.updatedAt === undefined) project.updatedAt = updatedAt;
  }
  const commentFiles = parseCommentFileState(metadata?._commentFiles);
  if (metadata?._commentFiles !== undefined && !commentFiles) throw new Error('COMMENT_FILE_AUTHORITY_UNAVAILABLE');
  if (commentFiles) project.metadata = { kind: project.metadata?.kind ?? 'other', ...project.metadata, _commentFiles: commentFiles };
  const createdAt = Date.parse(record.createdAt);
  if (Number.isFinite(createdAt) && project.createdAt === undefined) project.createdAt = createdAt;
  return project;
}

function toVelaTeamProjectRecord(input: unknown): VelaTeamProjectRecord | null {
  if (!input || typeof input !== 'object') return null;
  const record = input as TeamProjectWire & {
    id?: unknown;
    workspaceId?: unknown;
    access?: unknown;
    lastSyncedVersionId?: unknown;
  };
  if (
    typeof record.id !== 'string' ||
    typeof record.workspaceId !== 'string' ||
    typeof record.projectId !== 'string' ||
    typeof record.resourceId !== 'string' ||
    typeof record.ownerMemberId !== 'string' ||
    typeof record.syncState !== 'string' ||
    typeof record.createdAt !== 'string' ||
    typeof record.updatedAt !== 'string'
  ) {
    return null;
  }
  const access = record.access && typeof record.access === 'object' && !Array.isArray(record.access)
    ? record.access as Partial<VelaTeamProjectRecord['access']>
    : {};
  const metadata = recordObject(record.metadata);
  const originProjectUpdatedAt = metadata?.updatedAt;
  return {
    id: record.id,
    ...(record.visibility !== undefined ? { visibility: record.visibility as 'private' | 'team' } : {}),
    workspaceId: record.workspaceId,
    projectId: record.projectId,
    resourceId: record.resourceId,
    ownerMemberId: record.ownerMemberId,
    displayName: typeof record.displayName === 'string' ? record.displayName : null,
    syncState: toVelaSyncState(record.syncState),
    lastSyncedVersionId: typeof record.lastSyncedVersionId === 'string' ? record.lastSyncedVersionId : null,
    ...(Object.hasOwn(record, 'publishedVersionId')
      ? {
          publishedVersionId:
            typeof record.publishedVersionId === 'string' && record.publishedVersionId.trim()
              ? record.publishedVersionId.trim()
              : null,
        }
      : {}),
    createdAt: record.createdAt,
    originProjectUpdatedAt:
      typeof originProjectUpdatedAt === 'number' && Number.isFinite(originProjectUpdatedAt)
        ? originProjectUpdatedAt
        : null,
    updatedAt: record.updatedAt,
    access: {
      canView: access.canView ?? true,
      canComment: access.canComment ?? true,
      canEdit: access.canEdit ?? false,
      frozen: access.frozen ?? false,
    },
  };
}

function hasReadablePublishedVersion(record: TeamProjectWire): boolean {
  if (Object.hasOwn(record, 'publishedVersionId')) {
    return typeof record.publishedVersionId === 'string'
      && record.publishedVersionId.trim().length > 0;
  }
  // The original team-project response did not include publication fields or
  // sync state. Preserve its established visibility until Vela explicitly
  // supplies one of the newer publication signals.
  if (typeof record.syncState !== 'string') return true;
  return record.syncState === 'synced'
    || (typeof record.lastSyncedVersionId === 'string'
      && record.lastSyncedVersionId.trim().length > 0);
}

function toVelaSyncState(value: string): VelaTeamProjectSyncState {
  if (value === 'syncing' || value === 'synced' || value === 'failed') return value;
  return 'pending_upload';
}

/**
 * Parse the CLI's result object.
 *
 * A log envelope (`{"level":"warn","message":…}`) and the verdict can share
 * stdout. The `level` field alone is not what makes a record a diagnostic: a
 * real answer may report its own level (`{"level":"info","ok":true,
 * "project":null}`), and dropping it would turn a null answer into silence.
 * So a record is a diagnostic only when it carries `level` without `ok` or
 * `project`. Records without `level` outrank level-tagged verdicts; the
 * level-tagged ones are still merged in for the decision fields
 * (`project`/`projectId`/`workspaceId`), so a hidden row cannot be lost, while
 * their `ok` can never veto the non-level result. Disagreement about a decision
 * field is a conflict that returns `null` (unverified): for a remove verdict
 * that means `UNVERIFIED`, and for the `get` confirmation read it means the
 * raw list decides instead. A `project: null` in any candidate survives the
 * merge, so it still forces the caller's get/list confirmation instead of
 * collapsing into success.
 */
function parseCatalogJson(stdout: string): Record<string, unknown> | null {
  return readCatalogJsonVerdict(stdout).verdict;
}

/**
 * Read one command's stdout as a verdict, keeping "no JSON at all" apart from
 * "JSON in a shape a catalog answer never takes" (a top-level array, a string,
 * a number, `null`). The caller must not treat the second case as legacy
 * success: `[{"error":"forbidden"}]` is a printed answer, not silence.
 */
function readCatalogJsonVerdict(stdout: string): {
  verdict: Record<string, unknown> | null;
  nonObjectJson: boolean;
} {
  const trimmed = stdout.trim();
  if (!trimmed) return { verdict: null, nonObjectJson: false };
  const { records, nonObjectJson } = readCatalogJsonRecords(trimmed);
  return { verdict: parseCatalogRecords(records), nonObjectJson };
}

function parseCatalogRecords(
  records: Record<string, unknown>[],
): Record<string, unknown> | null {
  const has = (record: Record<string, unknown>, key: string) =>
    Object.prototype.hasOwnProperty.call(record, key);
  // A project-only record is a verdict too: `{ "project": null }` must merge
  // with an `{ "ok": true }` answer instead of being dropped.
  const isVerdict = (record: Record<string, unknown>) =>
    has(record, 'ok') || has(record, 'project');
  const plain = records.filter((record) => !has(record, 'level'));
  const levelled = records.filter((record) => has(record, 'level'));
  const plainVerdicts = plain.filter(isVerdict);
  const levelledVerdicts = levelled.filter(isVerdict);

  if (plainVerdicts.length > 0) {
    const decided = decideCatalogVerdict(plainVerdicts);
    if (decided === null) return null;
    if (levelledVerdicts.length === 0) return decided;
    // Keep the level-tagged decision fields (a warning row is still a row),
    // but never let a log line's `ok` decide over the real answer. When the
    // real answer only carries `project`, it has no `ok` to prefer: the log
    // line's value is dropped so the null still confirms instead of failing.
    const merged = mergeCatalogVerdicts([...plainVerdicts, ...levelledVerdicts]);
    if (merged === null) return null;
    if (has(decided, 'ok')) return { ...merged, ok: decided.ok };
    delete merged.ok;
    return merged;
  }
  if (levelledVerdicts.length > 0) return decideCatalogVerdict(levelledVerdicts);
  // A single plain row (for example a `get --json` payload) is not a verdict,
  // but callers still read it as the row. More than one is ambiguous.
  return plain.length === 1 ? plain[0] ?? null : null;
}

function decideCatalogVerdict(
  verdictRecords: Record<string, unknown>[],
): Record<string, unknown> | null {
  const has = (record: Record<string, unknown>, key: string) =>
    Object.prototype.hasOwnProperty.call(record, key);
  // Only a top-level boolean `ok` is a verdict; other shapes (for example
  // `"false"` or `OK`) are ambiguous and must not seed a success.
  if (verdictRecords.some((record) => has(record, 'ok') && typeof record.ok !== 'boolean')) {
    return null;
  }
  const okRecords = verdictRecords.filter((record) => typeof record.ok === 'boolean');
  if (okRecords.length > 0
    && new Set(okRecords.map((record) => record.ok)).size > 1) {
    return null;
  }
  return mergeCatalogVerdicts(verdictRecords);
}

/**
 * Read the JSON records from one command's stdout.
 *
 * The whole output is authoritative when it parses as a JSON value: a nested
 * object inside a pretty-printed result must never be promoted to a verdict,
 * and a top-level array is not a catalog answer. Otherwise a small scanner
 * extracts every complete top-level object, so a text prefix, a text suffix, a
 * pretty-printed object, or several line-oriented objects all work without
 * promoting a nested `project`. Diagnostics are filtered later, so a trailing
 * JSON warning object is still handled there.
 */
function readCatalogJsonRecords(trimmed: string): {
  records: Record<string, unknown>[];
  nonObjectJson: boolean;
} {
  const whole = parseJsonValue(trimmed);
  if (whole.parsed) {
    const record = recordObject(whole.value);
    // A top-level array or scalar is JSON, but never a catalog answer: report
    // it so the caller fails closed instead of falling back to legacy success.
    return { records: record ? [record] : [], nonObjectJson: record === null };
  }
  const records: Record<string, unknown>[] = [];
  for (const candidate of scanTopLevelJsonObjects(trimmed)) {
    const record = parseCatalogRecord(candidate);
    if (record) records.push(record);
  }
  return { records, nonObjectJson: false };
}

function parseJsonValue(text: string): { parsed: boolean; value: unknown } {
  try {
    return { parsed: true, value: JSON.parse(text) };
  } catch {
    return { parsed: false, value: null };
  }
}

function parseCatalogRecord(text: string): Record<string, unknown> | null {
  const parsed = parseJsonValue(text);
  return parsed.parsed ? recordObject(parsed.value) : null;
}

/**
 * Every complete `{...}` span at nesting depth 0.
 *
 * Braces inside strings and escapes are ignored, nested objects stay part of
 * their enclosing span, and a span that never closes (truncated output) is
 * dropped. Prefix/suffix prose is skipped rather than parsed.
 */
function scanTopLevelJsonObjects(text: string): string[] {
  const objects: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      if (depth === 0) start = index;
      depth += 1;
    } else if (char === '}') {
      if (depth === 0) continue;
      depth -= 1;
      if (depth === 0 && start >= 0) {
        objects.push(text.slice(start, index + 1));
        start = -1;
      }
    }
  }
  return objects;
}

/**
 * Combine verdict records without relying on their order.
 *
 * `project`, `projectId`, and `workspaceId` are decision fields: if the
 * records disagree (null vs a row, two different rows, two different ids, or
 * two different workspaces) the whole answer is unverified, because dropping
 * the disagreement would let a foreign or ambiguous row pass the caller's
 * identity/workspace check. Every other field that appears in more than one
 * record must also agree; a conflicting one is dropped, which keeps the merge
 * commutative.
 */
function mergeCatalogVerdicts(
  records: Record<string, unknown>[],
): Record<string, unknown> | null {
  const conflicts = (key: string): boolean => {
    const values = records
      .filter((record) => Object.prototype.hasOwnProperty.call(record, key))
      .map((record) => record[key]);
    return values.some((value) => !jsonValuesEqual(value, values[0]));
  };
  if (conflicts('project') || conflicts('projectId') || conflicts('workspaceId')) return null;
  // Null-prototype output: a `__proto__` key in the CLI's JSON becomes an own
  // property instead of touching a prototype.
  const merged = Object.create(null) as Record<string, unknown>;
  const keys = new Set(records.flatMap((record) => Object.keys(record)));
  for (const key of keys) {
    const values = records
      .filter((record) => Object.prototype.hasOwnProperty.call(record, key))
      .map((record) => record[key]);
    if (values.every((value) => jsonValuesEqual(value, values[0]))) {
      merged[key] = values[0];
    }
  }
  return merged;
}

/** Structural equality for parsed JSON values. */
function jsonValuesEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => jsonValuesEqual(value, right[index]));
  }
  const leftRecord = recordObject(left);
  const rightRecord = recordObject(right);
  if (!leftRecord || !rightRecord) return false;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => Object.prototype.hasOwnProperty.call(rightRecord, key)
      && jsonValuesEqual(leftRecord[key], rightRecord[key]));
}

/**
 * Whether stdout looks like it was trying to be a catalog verdict.
 *
 * A bare `{` anywhere is too broad: plain-text legacy successes such as
 * `removed p1 from team {team-1}` contain one and would become a permanent
 * unverified failure, and so would ordinary log lines that merely mention
 * `"project"` or `"ok"`. Only a line that opens a JSON object, or a line
 * carrying the verdict field syntax, is treated as a malformed verdict.
 */
function looksLikeCatalogJson(stdout: string): boolean {
  return stdout.split('\n').some((line) => {
    const trimmed = line.trim();
    return trimmed.startsWith('{')
      || /\{\s*"(?:ok|project)"\s*:/.test(trimmed);
  });
}

/** One bounded read after a `project: null` remove answer. */
async function catalogRowExistsAfterRemove(
  projectId: string,
  workspaceId: string,
  run: RunVelaTeamProjects,
  readRows: () => Promise<Record<string, unknown>[] | null>,
): Promise<boolean | null> {
  try {
    const record = parseCatalogJson(await run(
      ['get', projectId, '--json'],
      workspaceId,
      { timeoutMs: CATALOG_CONFIRM_TIMEOUT_MS },
    ));
    if (record?.projectId === projectId) {
      // Same workspace check as the shared list/get paths: a foreign row is
      // not evidence about this workspace, so the answer stays unverified.
      if (record.workspaceId !== undefined && record.workspaceId !== workspaceId) return null;
      return true;
    }
  } catch {
    // `team_project_not_found` (and an older CLI without `get`) must not
    // short-circuit: #9418's orphan row may be listed while get cannot read it.
  }
  // Raw rows, not the display projection: a hidden row still proves the
  // catalog was not actually emptied.
  const rows = await readRows();
  if (rows === null) return null;
  return rows.some((row) => row.projectId === projectId);
}

function recordObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isAuthoritativeTeamProjectNotFound(error: unknown): boolean {
  return errorMessage(error).includes('team_project_not_found');
}

/**
 * Compatibility is deliberately narrow. Only a CLI that lacks `get` (or its
 * `--json` flag), or a pre-endpoint API returning an untyped 404, may fall back
 * to the full catalog. Auth, permission, server, and network failures remain
 * hard failures so a pull can never authorize itself from stale/partial data.
 */
function isExactTeamProjectLookupUnavailable(error: unknown): boolean {
  const message = errorMessage(error);
  if (isAuthoritativeTeamProjectNotFound(error)) return false;
  return /unknown command ["']?(?:get|team-projects)["']?/i.test(message) ||
    /unknown flag:\s*--json/i.test(message) ||
    /API request failed with status 404(?!\s*:)/i.test(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createTeamProjectsCapabilityCheck(
  run: RunVelaTeamProjects,
  injected?: () => boolean | Promise<boolean>,
): (workspaceId: string) => Promise<boolean> {
  // The packaged dependency can lag the source-built CLI. Probe once per
  // adapter so source builds use the richer catalog while older builds retain
  // resource-index discovery without a version pin.
  let result: Promise<boolean> | null = null;
  return (workspaceId) => {
    const exactWorkspaceId = requireWorkspaceId(workspaceId);
    if (!injected && run === defaultRunVelaTeamProjects) {
      defaultTeamProjectsCapability ??= run(
        ['--help'],
        exactWorkspaceId,
      ).then(
        () => true,
        () => false,
      );
      return defaultTeamProjectsCapability;
    }
    result ??= injected
      ? Promise.resolve().then(injected)
      : run(['--help'], exactWorkspaceId).then(
          () => true,
          () => false,
        );
    return result;
  };
}

let defaultTeamProjectsCapability: Promise<boolean> | null = null;

async function listSharedProjectResources(
  runResource: RunVelaResources,
  workspaceId: string,
): Promise<SharedResourceWire[]> {
  const stdout = await runResource(['shared', '--json'], workspaceId);
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error('incomplete shared project catalog: empty response');
  }
  const payload = JSON.parse(trimmed) as SharedResourcesListWire;
  if (!Array.isArray(payload.resources)) {
    throw new Error('incomplete shared project catalog: resources are missing');
  }
  const projectRows = payload.resources.filter(
    (value) =>
      Boolean(value)
      && typeof value === 'object'
      && (value as Record<string, unknown>).kind === 'project',
  );
  if (projectRows.some((value) => !isSharedProjectResource(value))) {
    throw new Error('incomplete shared project catalog: invalid project row');
  }
  return projectRows as SharedResourceWire[];
}

function requireWorkspaceId(workspaceId: string): string {
  const exactWorkspaceId = workspaceId.trim();
  if (!exactWorkspaceId) {
    throw new Error('explicit workspace scope is required');
  }
  return exactWorkspaceId;
}

function requirePrincipalWorkspaceId(
  principal: ResourceHubPrincipal | null | undefined,
): string {
  return requireWorkspaceId(principal?.teamId ?? '');
}

function isSharedProjectResource(value: unknown): value is SharedResourceWire {
  if (!value || typeof value !== 'object') return false;
  const resource = value as Record<string, unknown>;
  return resource.kind === 'project' &&
    typeof resource.id === 'string' &&
    typeof resource.teamId === 'string' &&
    typeof resource.ownerMemberId === 'string' &&
    typeof resource.createdAt === 'string' &&
    (resource.deletedAt === null || resource.deletedAt === undefined);
}

function toFallbackTeamProject(resource: SharedResourceWire): TeamProject {
  const metadata = recordObject(resource.metadata) ?? {};
  const project: TeamProject = {
    projectId: fallbackProjectId(resource, metadata),
    ownerMemberId: resource.ownerMemberId,
    sharedAt: resource.createdAt,
  };
  if (typeof metadata.name === 'string' && metadata.name.trim()) {
    project.name = metadata.name.trim();
  }
  if (metadata.skillId === null || typeof metadata.skillId === 'string') {
    project.skillId = metadata.skillId;
  }
  if (metadata.designSystemId === null || typeof metadata.designSystemId === 'string') {
    project.designSystemId = metadata.designSystemId;
  }
  if (typeof metadata.createdAt === 'number') project.createdAt = metadata.createdAt;
  if (typeof metadata.updatedAt === 'number') project.updatedAt = metadata.updatedAt;
  const projectMetadata = recordObject(metadata.metadata);
  if (projectMetadata) {
    const unreserved = { ...projectMetadata };
    delete unreserved._commentFiles;
    // SAFETY: opaque app metadata is round-tripped only after removing authority-bearing fields.
    project.metadata = unreserved as unknown as ProjectMetadata;
  }
  return project;
}

function toFallbackVelaTeamProjectRecord(
  resource: SharedResourceWire,
): VelaTeamProjectRecord {
  const metadata = recordObject(resource.metadata) ?? {};
  const project = toFallbackTeamProject(resource);
  const createdAt = resource.createdAt;
  const updatedAt = typeof metadata.updatedAt === 'number' && Number.isFinite(metadata.updatedAt)
    ? new Date(metadata.updatedAt).toISOString()
    : createdAt;
  return {
    id: resource.id,
    workspaceId: resource.teamId,
    projectId: project.projectId,
    resourceId: resource.id,
    ownerMemberId: resource.ownerMemberId,
    displayName: project.name ?? null,
    syncState: 'synced',
    lastSyncedVersionId: null,
    createdAt,
    originProjectUpdatedAt:
      typeof metadata.updatedAt === 'number' && Number.isFinite(metadata.updatedAt)
        ? metadata.updatedAt
        : null,
    updatedAt,
    access: {
      canView: true,
      canComment: true,
      canEdit: false,
      frozen: false,
    },
  };
}

function fallbackProjectId(
  resource: SharedResourceWire,
  metadata: Record<string, unknown>,
): string {
  if (typeof metadata.projectId === 'string' && metadata.projectId.trim()) {
    return metadata.projectId.trim();
  }
  const resourceId = resource.id;
  const suffix = resourceId.startsWith(PROJECT_RESOURCE_PREFIX)
    ? resourceId.slice(PROJECT_RESOURCE_PREFIX.length)
    : resourceId;
  try {
    const decoded = JSON.parse(Buffer.from(suffix, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(decoded) && typeof decoded[2] === 'string' && decoded[2].trim()) {
      return decoded[2].trim();
    }
  } catch {
    // Legacy resource ids are simply `project-<projectId>`.
  }
  return suffix;
}

const defaultRunVelaTeamProjects: RunVelaTeamProjects = (args, workspaceId, options) =>
  runVelaCommand(
    ['team-projects', ...args],
    {
      ...velaWorkspaceCommandOptions(workspaceId),
      ...(options?.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    },
  );

const defaultRunVelaResources: RunVelaResources = (args, workspaceId) =>
  runVelaCommand(
    ['resource', ...args],
    velaWorkspaceCommandOptions(workspaceId),
  );
