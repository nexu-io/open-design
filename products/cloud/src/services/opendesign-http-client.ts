import path from 'node:path';
import type {
  InternalDesignAddVersionRequest,
  InternalDesignCommentDto,
  InternalDesignCommitRequest,
  InternalDesignCommitResponse,
  InternalDesignCreateRequest,
  InternalDesignCreateResponse,
  InternalDesignDeleteRequest,
  InternalDesignExportLatestRequest,
  InternalDesignExportReadRequest,
  InternalDesignExportReadResponse,
  InternalDesignExportSaveRequest,
  InternalDesignFileDto,
  InternalDesignGetRequest,
  InternalDesignGetResponse,
  InternalDesignListRequest,
  InternalDesignListResponse,
  InternalDesignProjectDto,
  InternalDesignReadFileRequest,
  InternalDesignReadFileResponse,
  InternalDesignReceiptGetRequest,
  InternalDesignReceiptGetResponse,
  InternalDesignReceiptPutRequest,
  InternalDesignSaveRequest,
  InternalDesignSetCurrentVersionRequest,
  InternalDesignShareSourceRequest,
  InternalDesignShareSourceResponse,
  InternalDesignSnapshotRequest,
  InternalDesignSnapshotResponse,
  InternalDesignReviewCommentsRequest,
  InternalDesignSyncCommentsRequest,
  InternalDesignUpdateVisibilityRequest,
  InternalDesignUpdateVisibilityResponse,
  InternalDesignVersionDto,
  SuperAgentDesignActor,
} from '../../packages/opendesign-contracts/src/index.ts';
import type {
  DesignComment,
  DesignExportFormat,
  DesignFile,
  DesignScenarioId,
  DesignVersion,
} from '../../shared/design-project.ts';
import { designScenarioToV2WorkType } from '../../shared/cloud-tracking-bridge.ts';
import type { AmrIdentityClient } from '../auth/amr-identity.ts';
import { resolveCloudPilotWriteAccess } from '../auth/cloud-pilot-session.ts';
import type { AuthStore } from '../auth/store.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import type {
  DesignExportRecord,
  DesignExportStore,
  DesignFileStore,
  DesignOwner,
  DesignReceipt,
  DesignRecordStore,
  DesignSnapshot,
  StoredDesignProject,
} from '../contracts/design-store.ts';
import { CloudError } from '../contracts/errors.ts';
import type { AssetLibraryService } from './asset-library-service.ts';
import type { DesignShareSource } from './design-share-source.ts';

export interface OpenDesignHttpClientOptions {
  authMode?: 'dev' | 'oidc';
  baseUrl: string;
  serviceToken: string;
  authStore?: Pick<AuthStore, 'findMembership'> & Partial<Pick<AuthStore, 'findUsersByAppUserIds'>>;
  amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
  getAmrIdentity?: () => Pick<AmrIdentityClient, 'lookupIdentity'> | undefined;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

export interface RemoteDesignStores {
  records: DesignRecordStore;
  files: DesignFileStore;
  exports: DesignExportStore;
}

const VALID_SCENARIOS = new Set<DesignScenarioId>([
  'prototype', 'mobile-app', 'deck', 'document', 'poster', 'web-clone', 'live-artifact', 'webgl',
]);

function normalizeScenario(raw: string | undefined): DesignScenarioId {
  if (raw && VALID_SCENARIOS.has(raw as DesignScenarioId)) return raw as DesignScenarioId;
  return 'prototype';
}

function fileKindForPath(filePath: string): DesignFile['kind'] {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html' || ext === '.htm') return 'html';
  if (ext === '.css') return 'css';
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return 'js';
  if (ext === '.json') return 'json';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.txt' || ext === '.svg') return 'text';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.ico'].includes(ext)) return 'image';
  if (['.woff', '.woff2', '.ttf', '.otf', '.eot'].includes(ext)) return 'font';
  if (['.mp4', '.webm', '.mp3', '.wav', '.m4a', '.ogg'].includes(ext)) return 'media';
  return 'other';
}

function dtoToDesignFile(item: InternalDesignFileDto): DesignFile {
  return {
    path: item.path,
    size: item.size,
    sha256: item.sha256,
    kind: fileKindForPath(item.path),
  };
}

type OwnerProfile = { displayName: string; avatarUrl: string | null };

function dtoToStoredProject(
  dto: InternalDesignProjectDto,
  ownerProfile?: OwnerProfile,
): StoredDesignProject {
  return {
    id: dto.id,
    title: dto.title,
    scenario: normalizeScenario(dto.scenario),
    entry: dto.entry || 'index.html',
    designSystemId: dto.designSystemId ?? null,
    templateId: dto.templateId ?? null,
    source: dto.templateId ? 'template' : 'blank',
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
    trashedAt: dto.trashedAt ?? null,
    ...(dto.shelfProjectId ? { shelfProjectId: dto.shelfProjectId } : {}),
    ...(dto.exportsShelfProjectId ? { exportsShelfProjectId: dto.exportsShelfProjectId } : {}),
    ...(dto.visibility === 'private' || dto.visibility === 'team' ? { visibility: dto.visibility } : {}),
    ...(typeof dto.writable === 'boolean' ? { writable: dto.writable } : {}),
    ...(typeof dto.isOwner === 'boolean' ? { isOwner: dto.isOwner } : {}),
    ...(ownerProfile ? { ownerName: ownerProfile.displayName, ownerAvatarUrl: ownerProfile.avatarUrl } : {}),
  };
}

function storedProjectToDto(project: StoredDesignProject): InternalDesignProjectDto {
  return {
    id: project.id,
    title: project.title,
    scenario: project.scenario,
    entry: project.entry,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    templateId: project.templateId ?? null,
    designSystemId: project.designSystemId ?? null,
    trashedAt: project.trashedAt ?? null,
    ...(project.shelfProjectId ? { shelfProjectId: project.shelfProjectId } : {}),
    ...(project.exportsShelfProjectId ? { exportsShelfProjectId: project.exportsShelfProjectId } : {}),
    ...(project.visibility === 'private' || project.visibility === 'team' ? { visibility: project.visibility } : {}),
  };
}

function dtoToVersion(dto: InternalDesignVersionDto): DesignVersion {
  const source: DesignVersion['source'] =
    dto.source === 'agent' || dto.source === 'manual' || dto.source === 'restore' || dto.source === 'import' || dto.source === 'create'
      ? dto.source
      : 'create';
  return {
    id: dto.id,
    label: dto.label,
    number: dto.number,
    createdAt: dto.createdAt,
    source,
    summary: dto.summary,
    prompt: dto.prompt,
    restoredFrom: dto.restoredFrom,
    ...(dto.entry ? { entry: dto.entry } : {}),
    ...(dto.revision ? { revision: dto.revision } : {}),
    files: dto.files,
  };
}

function versionToDto(version: DesignVersion): InternalDesignVersionDto {
  return {
    id: version.id,
    number: version.number,
    label: version.label,
    source: version.source,
    createdAt: version.createdAt,
    summary: version.summary,
    prompt: version.prompt,
    restoredFrom: version.restoredFrom,
    ...(version.entry ? { entry: version.entry } : {}),
    ...(version.revision ? { revision: version.revision } : {}),
    files: version.files,
  };
}

function dtoToComment(projectId: string, dto: InternalDesignCommentDto): DesignComment {
  const target = dto.target ?? {};
  const viewport = (target.viewport && typeof target.viewport === 'object'
    ? target.viewport
    : { id: 'desktop', width: 1440, height: 900 }) as DesignComment['anchor']['viewport'];
  const commentRevision = typeof target.commentRevision === 'number' ? target.commentRevision : 1;
  const sourceRevision = typeof target.sourceRevision === 'string' ? target.sourceRevision : '1';
  return {
    id: dto.id,
    projectId,
    text: dto.body,
    status: dto.status === 'resolved' ? 'resolved' : 'open',
    anchor: {
      ...(target as Record<string, unknown>),
      filePath: typeof target.filePath === 'string' ? target.filePath : dto.file || 'index.html',
      viewport,
    },
    sourceRevision,
    author: dto.author === 'agent' ? 'agent' : 'user',
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
    commentRevision,
  };
}

function commentToDto(comment: DesignComment): InternalDesignCommentDto {
  return {
    id: comment.id,
    file: comment.anchor?.filePath || 'index.html',
    target: {
      ...comment.anchor,
      commentRevision: comment.commentRevision,
      sourceRevision: comment.sourceRevision,
    },
    body: comment.text,
    author: comment.author,
    status: comment.status,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
  };
}

type ErrorBody = {
  code?: string;
  error?: string | { code?: string; message?: string; retryable?: boolean };
  message?: string;
};

function mapHttpError(status: number, body: ErrorBody | null): Error {
  const nested = body?.error && typeof body.error === 'object' ? body.error : null;
  const code = nested?.code || body?.code || (typeof body?.error === 'string' ? body.error : undefined) || 'SERVICE_UNAVAILABLE';
  const message =
    nested?.message
    || body?.message
    || (typeof body?.error === 'string' ? body.error : undefined)
    || `opendesign-api request failed (${status})`;
  if (status === 409) {
    const err = new Error(message) as Error & { code: string; status: number };
    err.code = code === 'CONFLICT' || code === 'REVISION_CONFLICT' || code === 'VERSION_CONFLICT' ? 'VERSION_CONFLICT' : code;
    err.status = 409;
    return err;
  }
  if (status === 423) {
    const err = new Error(message) as Error & { code: string; status: number };
    err.code = 'PROJECT_BUSY';
    err.status = 423;
    return err;
  }
  if (status === 404) {
    const err = new Error(message) as Error & { code: string; status: number };
    err.code = 'NOT_FOUND';
    err.status = 404;
    return err;
  }
  if (status === 403) {
    const err = new Error(message) as Error & { code: string; status: number };
    err.code = 'FORBIDDEN';
    err.status = 403;
    return err;
  }
  if (status === 400 || status === 413) {
    const err = new Error(message) as Error & { code: string; status: number };
    err.code = 'INVALID_ARGUMENT';
    err.status = status;
    return err;
  }
  return new CloudError('SERVICE_UNAVAILABLE', message, {
    status: 503, retryable: typeof nested?.retryable === 'boolean' ? nested.retryable : undefined,
  });
}

/**
 * Contract 2 HTTP client inside `opengame-api` communicating strictly over
 * `/api/internal/design/*` with `opendesign-api`.
 *
 * Guarantees zero cross-DB SQL and zero direct Shelf access for Design projects.
 */
export class OpenDesignHttpClient {
  private readonly authMode?: 'dev' | 'oidc';
  private readonly baseUrl: string;
  private readonly serviceToken: string;
  private readonly authStore?: Pick<AuthStore, 'findMembership'> & Partial<Pick<AuthStore, 'findUsersByAppUserIds'>>;
  private readonly amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
  private readonly getAmrIdentity?: () => Pick<AmrIdentityClient, 'lookupIdentity'> | undefined;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: OpenDesignHttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.serviceToken = options.serviceToken.trim();
    this.authStore = options.authStore;
    this.authMode = options.authMode;
    this.amrIdentity = options.amrIdentity;
    this.getAmrIdentity = options.getAmrIdentity;
    this.fetcher = options.fetcher ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  private async post<TReq extends object, TRes>(route: string, body: TReq): Promise<TRes> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}/api/internal/design/${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-internal-service-token': this.serviceToken,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new CloudError(
        'SERVICE_UNAVAILABLE',
        `opendesign-api is unreachable: ${error instanceof Error ? error.message : String(error)}`,
        { status: 503 },
      );
    }

    const parsed = (await response.json().catch(() => null)) as (TRes & ErrorBody) | null;
    if (!response.ok) {
      if (response.status === 409 && route === 'projects/comments/sync') {
        throw Object.assign(new Error('Comment changed since it was read'), { code: 'COMMENT_CONFLICT', status: 409 });
      }
      throw mapHttpError(response.status, parsed);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Invalid Design service response.', { status: 503 });
    }
    return parsed;
  }

  async resolveActor(owner: DesignOwner): Promise<SuperAgentDesignActor> {
    if (!this.authStore) {
      return {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        appUserId: owner.userId,
        workspaceMemberId: owner.userId,
        workspaceType: 'personal',
        effectiveWriteAccess: 'writable',
      };
    }
    const membership = await this.authStore.findMembership(owner.workspaceId, owner.userId).catch(() => null);
    if (!membership) {
      return {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        appUserId: owner.userId,
        workspaceMemberId: owner.userId,
        workspaceType: 'personal',
        effectiveWriteAccess: 'writable',
      };
    }
    const canonicalWorkspaceId = membership.workspace.externalWorkspaceId?.trim() || membership.workspace.id;
    const canonicalAppUserId = membership.user.appUserId?.trim() || membership.user.id;
    let workspaceMemberId = canonicalAppUserId;
    let effectiveWriteAccess: 'writable' | 'read_only' = membership.role === 'viewer' ? 'read_only' : 'writable';

    const resolvedAmr = this.amrIdentity ?? this.getAmrIdentity?.();
    if (resolvedAmr && membership.workspace.externalWorkspaceId && membership.user.oidcSub) {
      const amr = await resolvedAmr.lookupIdentity(membership.user.oidcSub, {
        externalWorkspaceId: membership.workspace.externalWorkspaceId,
      }).catch(() => null);
      if (amr?.kind === 'ok' && amr.data.workspace) {
        workspaceMemberId = amr.data.workspace.workspaceMemberId || workspaceMemberId;
        effectiveWriteAccess = amr.data.workspace.effectiveWriteAccess === 'writable' ? 'writable' : 'read_only';
      }
    }

    return {
      workspaceId: canonicalWorkspaceId,
      userId: owner.userId,
      appUserId: canonicalAppUserId,
      workspaceMemberId,
      role: membership.role === 'owner' ? 'owner' : membership.role === 'admin' ? 'admin' : 'member',
      workspaceType: membership.workspace.workspaceType === 'team' ? 'team' : 'personal',
      effectiveWriteAccess,
      displayName: membership.user.displayName,
    };
  }

  private async resolveOwnerProfiles(
    dtos: readonly InternalDesignProjectDto[],
    actor: SuperAgentDesignActor,
  ): Promise<Map<string, OwnerProfile>> {
    const profiles = new Map<string, OwnerProfile>();
    const ids = [...new Set(dtos.map(dto => dto.ownerAppUserId?.trim()).filter((id): id is string => Boolean(id)))];
    if (ids.length && this.authStore?.findUsersByAppUserIds) {
      const matched = await this.authStore.findUsersByAppUserIds(ids).catch(() => []);
      for (const user of matched) {
        const profile: OwnerProfile = { displayName: user.displayName, avatarUrl: user.avatarUrl ?? null };
        if (user.appUserId) profiles.set(user.appUserId, profile);
        profiles.set(user.id, profile);
      }
    }
    if (actor.displayName) {
      const selfProfile: OwnerProfile = { displayName: actor.displayName, avatarUrl: null };
      if (actor.appUserId && !profiles.has(actor.appUserId)) profiles.set(actor.appUserId, selfProfile);
      if (actor.userId && !profiles.has(actor.userId)) profiles.set(actor.userId, selfProfile);
    }
    return profiles;
  }

  createStoresForOwner(owner: DesignOwner): RemoteDesignStores {
    const actorOf = () => this.resolveActor(owner);
    // In-process promise queue per owner ensures serial multi-step updates from one replica;
    // authoritative cross-replica locking happens inside opendesign-api transactions (`FOR UPDATE`).
    let queue: Promise<unknown> = Promise.resolve();

    const records: DesignRecordStore = {
      list: async () => {
        const actor = await actorOf();
        const res = await this.post<InternalDesignListRequest, InternalDesignListResponse>('projects/list', {
          actor,
        });
        const list = res.projects ?? [];
        const profiles = await this.resolveOwnerProfiles(list, actor);
        return list.map(dto => dtoToStoredProject(dto, dto.ownerAppUserId ? profiles.get(dto.ownerAppUserId) : undefined));
      },

      read: async (id) => {
        const actor = await actorOf();
        const res = await this.post<InternalDesignGetRequest, InternalDesignGetResponse>('projects/get', {
          actor,
          projectId: id,
        });
        if (!res.project) return null;
        const profiles = await this.resolveOwnerProfiles([res.project], actor);
        return dtoToStoredProject(
          res.project,
          res.project.ownerAppUserId ? profiles.get(res.project.ownerAppUserId) : undefined,
        );
      },

      save: async (project) => {
        await this.post<InternalDesignSaveRequest, { project: InternalDesignProjectDto }>('projects/save', {
          actor: await actorOf(),
          project: storedProjectToDto(project),
        });
      },

      updateVisibility: async (id, visibility) => {
        const actor = await actorOf();
        const res = await this.post<InternalDesignUpdateVisibilityRequest, InternalDesignUpdateVisibilityResponse>(
          'projects/visibility',
          {
            actor,
            projectId: id,
            visibility,
          },
        );
        if (!res.project) return null;
        const profiles = await this.resolveOwnerProfiles([res.project], actor);
        return dtoToStoredProject(
          res.project,
          res.project.ownerAppUserId ? profiles.get(res.project.ownerAppUserId) : undefined,
        );
      },

      remove: async (id) => {
        await this.post<InternalDesignDeleteRequest, { ok: true }>('projects/delete', {
          actor: await actorOf(),
          projectId: id,
        });
      },

      versions: async (id) => {
        const res = await this.post<InternalDesignGetRequest, InternalDesignGetResponse>('projects/get', {
          actor: await actorOf(),
          projectId: id,
        });
        return {
          currentVersionId: res.currentVersionId ?? null,
          versions: (res.versions ?? []).map(dtoToVersion),
        };
      },

      addVersion: async (id, version, pilotTurnKey) => {
        const result = await this.post<InternalDesignAddVersionRequest, { ok: true; versionId: string }>('projects/versions/add', {
          actor: await actorOf(), projectId: id, version: versionToDto(version),
          ...(version.source === 'agent' && { requireCurrent: true }),
          ...(pilotTurnKey && { pilotTurnKey }),
        });
        return result.versionId;
      },

      setCurrentVersion: async (id, versionId) => {
        await this.post<InternalDesignSetCurrentVersionRequest, { ok: true }>('projects/versions/current', {
          actor: await actorOf(),
          projectId: id,
          versionId,
        });
      },

      comments: async (id) => {
        const res = await this.post<InternalDesignGetRequest, InternalDesignGetResponse>('projects/get', {
          actor: await actorOf(),
          projectId: id,
        });
        return (res.comments ?? []).map(item => dtoToComment(id, item));
      },

      reviewSavedComments: async (projectId, versionId, comments) => {
        if (!this.authMode || !this.authStore || !comments.length) return;
        let actor: SuperAgentDesignActor | undefined;
        const allowed = await resolveCloudPilotWriteAccess(this.authStore, owner, {
          authMode: this.authMode, fresh: true,
          amrIdentity: this.getAmrIdentity?.() ?? this.amrIdentity,
          onVerified: identity => {
            actor = { ...identity, userId: owner.userId, effectiveWriteAccess: 'writable' };
          },
        });
        if (!allowed) return;
        if (this.authMode === 'dev') actor = await actorOf();
        if (!actor) return;
        await this.post<InternalDesignReviewCommentsRequest, { ok: true }>('projects/comments/review', {
          actor, projectId, versionId, comments: [...new Map(comments.map(note => [note.id, note])).values()],
        });
      },

      setComments: async (id, comments, change) => {
        await this.post<InternalDesignSyncCommentsRequest, { ok: true }>('projects/comments/sync', {
          actor: await actorOf(),
          projectId: id,
          comments: comments.map(commentToDto),
          ...(change && { change }),
        });
      },

      readReceipt: async (key): Promise<DesignReceipt | null> => {
        const res = await this.post<InternalDesignReceiptGetRequest, InternalDesignReceiptGetResponse>('receipts/get', {
          actor: await actorOf(),
          key,
        });
        return res.receipt ?? null;
      },

      writeReceipt: async (key, receipt) => {
        await this.post<InternalDesignReceiptPutRequest, { ok: true }>('receipts/put', {
          actor: await actorOf(),
          key,
          inputHash: receipt.inputHash,
          result: receipt.result,
        });
      },

      withLock: async <T>(work: () => Promise<T>): Promise<T> => {
        const prev = queue;
        let release!: () => void;
        queue = new Promise<void>(resolve => {
          release = resolve;
        });
        await prev.catch(() => {});
        try {
          return await work();
        } finally {
          release();
        }
      },
    };

    const files: DesignFileStore = {
      snapshot: async (project, options): Promise<DesignSnapshot> => {
        const res = await this.post<InternalDesignSnapshotRequest, InternalDesignSnapshotResponse>(
          'projects/files/snapshot',
          {
            ...(options?.agentHead && { agentHead: true }),
            actor: await actorOf(),
            projectId: project.id,
          },
        );
        return {
          revision: res.revision,
          files: (res.files ?? []).map(dtoToDesignFile),
        };
      },

      revision: async (project): Promise<string> => {
        const snap = await files.snapshot(project);
        return snap.revision;
      },

      read: async (project, filePath, version): Promise<Buffer | null> => {
        if (version && !version.revision) return null;
        const res = await this.post<InternalDesignReadFileRequest, InternalDesignReadFileResponse>(
          'projects/files/read',
          {
            actor: await actorOf(),
            projectId: project.id,
            filePath,
            ...(version?.revision ? { revision: version.revision } : {}),
          },
        );
        if (!res.found || !res.contentBase64) return null;
        return Buffer.from(res.contentBase64, 'base64');
      },

      create: async (project, initialFiles) => {
        const encodedFiles = [...initialFiles.entries()].map(([filePath, bytes]) => ({
          path: filePath,
          contentBase64: bytes.toString('base64'),
        }));
        const res = await this.post<InternalDesignCreateRequest, InternalDesignCreateResponse>('projects/create', {
          actor: await actorOf(),
          project: storedProjectToDto(project),
          files: encodedFiles,
          source: 'create',
        });
        return {
          ...(res.project?.shelfProjectId ? { shelfProjectId: res.project.shelfProjectId } : {}),
        };
      },

      commit: async (project, change): Promise<DesignSnapshot> => {
        const puts = [...change.puts.entries()].map(([filePath, bytes]) => ({
          path: filePath,
          contentBase64: bytes.toString('base64'),
        }));
        const res = await this.post<InternalDesignCommitRequest, InternalDesignCommitResponse>('projects/commit', {
          actor: await actorOf(),
          projectId: project.id,
          basis: change.basis,
          puts,
          deletes: [...change.deletes],
          requestKey: change.requestKey,
          entry: project.entry,
          title: project.title,
          source: 'agent',
        });
        return {
          revision: res.revision,
          files: (res.files ?? []).map(dtoToDesignFile),
        };
      },

      retain: async (_project, snapshot) => ({ revision: snapshot.revision }),

      remove: async () => {},

      directory: () => undefined,
    };

    const exportsStore: DesignExportStore = {
      save: async (project, record, data) => {
        const res = await this.post<InternalDesignExportSaveRequest, { ok: true; exportsShelfProjectId?: string }>(
          'exports/save',
          {
            actor: await actorOf(),
            projectId: project.id,
            record: {
              ...record,
              format: record.format,
            },
            dataBase64: data.toString('base64'),
          },
        );
        return res.exportsShelfProjectId ? { exportsShelfProjectId: res.exportsShelfProjectId } : {};
      },

      read: async (exportId) => {
        const res = await this.post<InternalDesignExportReadRequest, InternalDesignExportReadResponse>('exports/read', {
          actor: await actorOf(),
          exportId,
        });
        if (!res.found || !res.record || !res.dataBase64) return null;
        return {
          record: res.record as unknown as DesignExportRecord,
          data: Buffer.from(res.dataBase64, 'base64'),
        };
      },

      latest: async (projectId, format: DesignExportFormat) => {
        const res = await this.post<InternalDesignExportLatestRequest, InternalDesignExportReadResponse>(
          'exports/latest',
          {
            actor: await actorOf(),
            projectId,
            format,
          },
        );
        if (!res.found || !res.record || !res.dataBase64) return null;
        return {
          record: res.record as unknown as DesignExportRecord,
          data: Buffer.from(res.dataBase64, 'base64'),
        };
      },

      removeProject: async (project) => {
        await this.post<InternalDesignDeleteRequest, { ok: true }>('exports/remove-project', {
          actor: await actorOf(),
          projectId: project.id,
        });
      },
    };

    return { records, files, exports: exportsStore };
  }

  async listExternalProjects(owner: DesignOwner): Promise<InternalDesignProjectDto[]> {
    const actor = await this.resolveActor(owner);
    const res = await this.post<InternalDesignListRequest, InternalDesignListResponse>('projects/list', { actor });
    return res.projects ?? [];
  }

  async getExternalProjectDetail(owner: DesignOwner, projectId: string, commitRequestKeys?: string[]): Promise<InternalDesignGetResponse> {
    return this.post<InternalDesignGetRequest, InternalDesignGetResponse>('projects/get', {
      actor: await this.resolveActor(owner),
      projectId,
      commitRequestKeys,
    });
  }

  async createExternalProject(
    owner: DesignOwner,
    input: {
      project: InternalDesignProjectDto;
      files: Array<{ path: string; contentBase64: string }>;
      requestId?: string;
      summary?: string;
    },
  ): Promise<InternalDesignCreateResponse> {
    const actor = await this.resolveActor(owner);
    return this.post<InternalDesignCreateRequest, InternalDesignCreateResponse>('projects/create', {
      actor,
      project: input.project,
      files: input.files,
      source: 'create',
      ...(input.requestId ? { requestId: input.requestId } : {}),
      ...(input.summary ? { summary: input.summary } : {}),
    });
  }

  async snapshotExternalProjectFiles(owner: DesignOwner, projectId: string): Promise<InternalDesignSnapshotResponse> {
    const actor = await this.resolveActor(owner);
    return this.post<InternalDesignSnapshotRequest, InternalDesignSnapshotResponse>('projects/files/snapshot', {
      actor,
      projectId,
    });
  }

  async readExternalProjectFile(
    owner: DesignOwner,
    projectId: string,
    filePath: string,
    revision?: string,
  ): Promise<InternalDesignReadFileResponse> {
    const actor = await this.resolveActor(owner);
    return this.post<InternalDesignReadFileRequest, InternalDesignReadFileResponse>('projects/files/read', {
      actor,
      projectId,
      filePath,
      ...(revision ? { revision } : {}),
    });
  }

  async commitExternalProjectFiles(
    owner: DesignOwner,
    input: {
      projectId: string;
      basis: string;
      requestKey: string;
      inputHash?: string;
      importPath?: string;
      puts: Array<{ path: string; contentBase64: string }>;
      deletes?: string[];
      entry?: string;
      title?: string;
      summary?: string;
    },
  ): Promise<InternalDesignCommitResponse> {
    const actor = await this.resolveActor(owner);
    return this.post<InternalDesignCommitRequest, InternalDesignCommitResponse>('projects/commit', {
      actor,
      projectId: input.projectId,
      basis: input.basis,
      puts: input.puts,
      deletes: input.deletes ?? [],
      requestKey: input.requestKey,
      inputHash: input.inputHash,
      importPath: input.importPath,
      ...(input.entry ? { entry: input.entry } : {}),
      ...(input.title ? { title: input.title } : {}),
      ...(input.summary ? { summary: input.summary } : {}),
      source: 'agent',
    });
  }

  async readExternalReceipt(owner: DesignOwner, key: string): Promise<DesignReceipt | null> {
    const actor = await this.resolveActor(owner);
    const res = await this.post<InternalDesignReceiptGetRequest, InternalDesignReceiptGetResponse>('receipts/get', {
      actor,
      key,
    });
    return res.receipt ?? null;
  }

  async writeExternalReceipt(owner: DesignOwner, key: string, receipt: DesignReceipt): Promise<void> {
    const actor = await this.resolveActor(owner);
    await this.post<InternalDesignReceiptPutRequest, { ok: true }>('receipts/put', {
      actor,
      key,
      inputHash: receipt.inputHash,
      result: receipt.result,
    });
  }

  async loadShareSource(
    auth: AuthContext,
    projectId: string,
    deps: { assets: AssetLibraryService; appOrigin: string; maxBytes: number },
  ): Promise<DesignShareSource> {
    const actor = await this.resolveActor({ workspaceId: auth.workspaceId, userId: auth.userId });
    const res = await this.post<InternalDesignShareSourceRequest, InternalDesignShareSourceResponse>(
      'projects/share-source',
      { actor, projectId },
    );
    if (res.forbidden) {
      throw new CloudError('FORBIDDEN', 'Only the project owner can manage this preview.');
    }
    if (!res.found || !res.project) {
      throw new CloudError('PROJECT_NOT_FOUND', 'Design project was not found.');
    }
    const proj = res.project;
    return {
      title: proj.title || projectId,
      entryPath: proj.entryPath || 'index.html',
      workType: designScenarioToV2WorkType(proj.scenario),
      appOrigin: deps.appOrigin,
      files: async () =>
        proj.files.map(file => ({
          path: file.path,
          size: file.size,
          read: async () => {
            const readRes = await this.post<InternalDesignReadFileRequest, InternalDesignReadFileResponse>(
              'projects/files/read',
              { actor, projectId: proj.projectId, filePath: file.path, revision: proj.revision },
            );
            if (!readRes.found || !readRes.contentBase64) {
              throw new CloudError('NOT_FOUND', 'Design project file was not found.');
            }
            const buf = Buffer.from(readRes.contentBase64, 'base64');
            if (buf.byteLength > deps.maxBytes) {
              throw new CloudError('INVALID_ARGUMENT', 'The Design preview exceeds the publication size limit.');
            }
            return buf;
          },
        })),
      resolveAsset: async (assetId, versionId) => {
        if (!hasScope(auth, 'assets:read')) {
          throw new CloudError('FORBIDDEN', 'Only the project owner can manage this preview.');
        }
        const { metadata, body } = await deps.assets.openAssetVersionFile(auth, { assetId, versionId }, {
          allowTrash: false,
          moveToShelf: false,
        });
        const chunks: Uint8Array[] = [];
        let length = 0;
        for await (const chunk of body) {
          length += chunk.length;
          if (length > deps.maxBytes) {
            throw new CloudError('INVALID_ARGUMENT', 'The Design preview exceeds the publication size limit.');
          }
          chunks.push(chunk);
        }
        return { data: Buffer.concat(chunks), filename: metadata.filename, mimeType: metadata.mimeType };
      },
    };
  }

  /**
   * Server-side revocation of all `share_auth_sessions` on the public share subdomain for a user
   * signing out or being replaced on the main host (OPEND-8962). Because `__Host-od_design_share_session`
   * is host-locked to the share origin, deleting the backing session rows guarantees the next
   * `/api/design/share-auth/session` call returns `{ authenticated: false }` and clears the stale cookie.
   */
  async revokeShareAuthUserSessions(identity: {
    appUserId?: string | null;
    authUserId?: string | null;
  }): Promise<{ ok: true; revokedCount: number }> {
    const appUserId = typeof identity.appUserId === 'string' && identity.appUserId.trim()
      ? identity.appUserId.trim()
      : undefined;
    const authUserId = typeof identity.authUserId === 'string' && identity.authUserId.trim()
      ? identity.authUserId.trim()
      : undefined;
    if (!appUserId && !authUserId) {
      return { ok: true, revokedCount: 0 };
    }
    return this.post<
      { appUserId?: string; authUserId?: string },
      { ok: true; revokedCount: number }
    >('share-auth/revoke-user', {
      ...(appUserId ? { appUserId } : {}),
      ...(authUserId ? { authUserId } : {}),
    });
  }
}
