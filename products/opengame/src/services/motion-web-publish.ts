import { cloudPublicationDigest } from './publish-approval.ts';
import { randomUUID } from 'node:crypto';
import type { PublishBundle } from '../../gateway/web-publish-bundle.ts';
import { cloudDataKey } from '../../shared/cloud-data-dir.ts';
import { isUuid } from '../../shared/project-validation.ts';
import type { WebPublishMode, WebPublishStatusResponse } from '../../shared/web-publish.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { normalizeClientApp } from '../../tracking/v2/contract.ts';
import type { V2Caller, V2WorkType } from '../../tracking/v2/enums.ts';
import { canManageWorkspaceResourceShare, type ResourceVisibility } from '../auth/resource-visibility.ts';
import { hasMinRole, hasScope, resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { GamePublication, GamePublicationStore, PublicationOwnerScope } from './game-publication-store.ts';
import { publicationRecord } from './game-web-publish.ts';
import { buildMotionSnapshot, type MotionShareSource } from './motion-share-source.ts';
import type { MotionShareStorage, SnapshotShareMeta } from './motion-share-storage.ts';

const forbidden = () => new CloudError('FORBIDDEN', 'Only the project owner can manage this preview.');

const CLOUD_DATA_PROJECT_KEY_RE = /^ws\/[0-9a-f-]+\/u\/[0-9a-f-]+\/project$/i;

// The built-in disk project has the same local ID in every owner's directory.
function motionPublicationKey(auth: AuthContext, id: string) {
  return id === 'project' ? cloudDataKey(auth) + '/project' : id.toLowerCase();
}

function publicMotionWorkId(storedKey: string): string {
  return CLOUD_DATA_PROJECT_KEY_RE.test(storedKey) ? 'project' : storedKey;
}

export interface SnapshotPublishTargetSpec<
  TSource extends { title: string; ownerUserId?: string | null; visibility?: ResourceVisibility | null },
> {
  readonly kind: 'motion' | 'design';
  readonly studio: 'motion' | 'design';
  readonly label: 'Motion' | 'Design';
  readonly ownerScoped: boolean;
  publicationKey(auth: AuthContext, id: string): string;
  publicWorkId(storedKey: string): string;
  entryPath?(source: TSource): string;
  workType(source: TSource): V2WorkType;
  buildSnapshot(id: string, source: TSource): Promise<PublishBundle>;
}

export interface SnapshotWebPublishDeps<
  TSource extends { title: string; ownerUserId?: string | null; visibility?: ResourceVisibility | null },
> {
  store: GamePublicationStore;
  storage: MotionShareStorage;
  source(auth: AuthContext, id: string): Promise<TSource>;
  cloudTracking?: CloudTrackingHandle;
}

export class SnapshotWebPublishService<
  TSource extends { title: string; ownerUserId?: string | null; visibility?: ResourceVisibility | null },
> {
  readonly origin: string;
  private readonly spec: SnapshotPublishTargetSpec<TSource>;
  private readonly deps: SnapshotWebPublishDeps<TSource>;

  constructor(
    spec: SnapshotPublishTargetSpec<TSource>,
    options: SnapshotWebPublishDeps<TSource> & { origin: string },
  ) {
    this.origin = new URL(options.origin).origin;
    this.spec = spec;
    this.deps = options;
  }

  private missing() {
    return new CloudError('NOT_FOUND', `${this.spec.label} share was not found.`);
  }

  private ownerScope(auth: AuthContext, ownerUserId?: string | null): PublicationOwnerScope | undefined {
    return this.spec.ownerScoped
      ? { workspaceId: auth.workspaceId, ownerId: ownerUserId ?? auth.userId }
      : undefined;
  }

  private checkOwner(
    row: GamePublication | null,
    auth: AuthContext,
    project?: Pick<TSource, 'ownerUserId' | 'visibility'> | null,
  ) {
    if (!row) return;
    if (row.workspaceId !== auth.workspaceId || row.targetKind !== this.spec.kind) {
      throw forbidden();
    }
    if (row.ownerId === auth.userId) return;
    if (project?.ownerUserId && project.ownerUserId === auth.userId) return;
    if (
      canManageWorkspaceResourceShare(auth, {
        workspaceId: row.workspaceId,
        ownerUserId: project?.ownerUserId ?? row.ownerId,
        visibility: project?.visibility ?? 'team',
      })
    ) {
      return;
    }
    throw forbidden();
  }

  private assertAccess(auth: AuthContext, write = false, allowPilotTurn = false) {
    if (!auth) throw new CloudError('UNAUTHORIZED', 'Sign in to manage this preview.');
    if (
      auth.authMethod === 'preview_token'
      || (auth.authMethod === 'pilot_turn' && (write || !allowPilotTurn))
      || !hasScope(auth, write ? 'projects:write' : 'projects:read')
    ) {
      throw forbidden();
    }
    if (write && (!hasMinRole(auth, 'editor') || (auth.effectiveWriteAccess && auth.effectiveWriteAccess !== 'writable'))) {
      throw forbidden();
    }
  }

  private project(auth: AuthContext, id: string, write = false, allowPilotTurn = false) {
    this.assertAccess(auth, write, allowPilotTurn);
    return this.deps.source(auth, isUuid(id) ? id.toLowerCase() : id);
  }

  private async frozenMeta(row: GamePublication | null): Promise<SnapshotShareMeta> {
    if (!row || typeof this.deps.storage.readMeta !== 'function') return {};
    return (await this.deps.storage.readMeta(row.frozenRevision).catch(() => null)) ?? {};
  }

  async status(
    auth: AuthContext,
    id: string,
    _revision?: string,
    options?: { allowPilotTurn?: boolean },
  ): Promise<WebPublishStatusResponse> {
    this.assertAccess(auth, false, options?.allowPilotTurn === true);
    const normalizedId = isUuid(id) ? id.toLowerCase() : id;
    let project: TSource | null = null;
    try {
      project = await this.deps.source(auth, normalizedId);
    } catch (error) {
      if (!(error instanceof CloudError && (error.code === 'PROJECT_NOT_FOUND' || error.code === 'NOT_FOUND'))) {
        throw error;
      }
    }
    const row = await this.deps.store.byGame(
      this.spec.publicationKey(auth, id),
      this.ownerScope(auth, project?.ownerUserId),
    );
    this.checkOwner(row, auth, project);
    if (!project && !row) {
      throw new CloudError('PROJECT_NOT_FOUND', `${this.spec.label} project was not found.`);
    }
    const savedMeta = await this.frozenMeta(row);
    const liveEntryPath = project ? (this.spec.entryPath?.(project) ?? 'index.html') : 'index.html';
    const activeEntryPath = row ? (savedMeta.entryPath ?? liveEntryPath) : liveEntryPath;
    const active = row && publicationRecord(row, this.spec.kind, this.origin, id, activeEntryPath);
    const publications = active ? [active] : [];
    let freshness: WebPublishStatusResponse['freshness'] = 'unknown';
    let refreshFailed = false;
    if (row && project) {
      try {
        const bundle = await this.spec.buildSnapshot(normalizedId, project);
        freshness = bundle.contentFingerprint === row.frozenRevision ? 'current' : 'outdated';
      } catch (error) {
        // A removed entry or asset still leaves the frozen link available to manage.
        if (error instanceof CloudError && [401, 403].includes(error.status)) throw error;
        if (error instanceof CloudError && [400, 404].includes(error.status)) freshness = 'outdated';
        else refreshFailed = true;
      }
    }
    return {
      targetKind: this.spec.kind, targetId: id, projectId: id, title: project?.title ?? id, entryPath: activeEntryPath,
      accountState: 'signed-in', accountSignedIn: true, active, publications, deployments: publications,
      freshness, fileCount: row?.fileCount, totalBytes: row?.totalBytes,
      ...(refreshFailed && { refreshFailed, refreshError: `Could not check the current ${this.spec.label} preview.` }),
    };
  }

  async approvalSelection(auth: AuthContext, id: string, mode: WebPublishMode | 'stop', _pinnedRevision?: string) {
    this.assertAccess(auth, true);
    const normalizedId = isUuid(id) ? id.toLowerCase() : id;
    const key = this.spec.publicationKey(auth, id);
    if (mode === 'stop') {
      let project: TSource | null = null;
      let owner = this.ownerScope(auth);
      let row = await this.deps.store.byGame(key, owner);
      if (!row || row.ownerId !== auth.userId) {
        try {
          project = await this.deps.source(auth, normalizedId);
        } catch (error) {
          if (error instanceof CloudError && error.status === 403) throw error;
          if (!row) throw error;
        }
        if (project && !row) {
          owner = this.ownerScope(auth, project.ownerUserId);
          row = await this.deps.store.byGame(key, owner);
        }
      }
      this.checkOwner(row, auth, project);
      const savedMeta = await this.frozenMeta(row);
      const entryPath = savedMeta.entryPath ?? 'index.html';
      return {
        digest: cloudPublicationDigest(row),
        revision: undefined,
        publication: row ? publicationRecord({ ...row, status: 'published' }, this.spec.kind, this.origin, id, entryPath).url ?? undefined : undefined,
      };
    }
    const project = await this.deps.source(auth, normalizedId);
    const owner = this.ownerScope(auth, project.ownerUserId);
    const row = await this.deps.store.byGame(key, owner);
    this.checkOwner(row, auth, project);
    const bundle = mode === 'publish' || mode === 'new_link'
      ? await this.spec.buildSnapshot(normalizedId, project)
      : null;
    const savedMeta = await this.frozenMeta(row);
    const entryPath = bundle?.entryPath ?? savedMeta.entryPath ?? this.spec.entryPath?.(project) ?? 'index.html';
    return {
      digest: cloudPublicationDigest(row),
      revision: bundle?.contentFingerprint,
      publication: row ? publicationRecord({ ...row, status: 'published' }, this.spec.kind, this.origin, id, entryPath).url ?? undefined : undefined,
    };
  }

  async change(
    auth: AuthContext,
    id: string,
    mode: WebPublishMode | 'stop',
    expectedRevision?: string,
    expectedPublication?: string,
    _options?: { pinRevision?: boolean },
  ) {
    this.assertAccess(auth, true);
    const normalizedId = isUuid(id) ? id.toLowerCase() : id;
    const key = this.spec.publicationKey(auth, id);
    let owner = this.ownerScope(auth);
    const freeze = mode === 'publish' || mode === 'new_link';

    // Stopping an owned live share link must still succeed after the source project is trashed/deleted or while Shelf is degraded.
    let project: TSource | null = null;
    if (mode === 'stop') {
      let existing = await this.deps.store.byGame(key, owner);
      if (!existing || existing.ownerId !== auth.userId) {
        try {
          project = await this.deps.source(auth, normalizedId);
        } catch (error) {
          if (error instanceof CloudError && error.status === 403) throw error;
          if (!existing) throw error;
        }
        if (project && !existing) {
          owner = this.ownerScope(auth, project.ownerUserId);
          existing = await this.deps.store.byGame(key, owner);
        }
      }
      this.checkOwner(existing, auth, project);
    } else {
      project = await this.deps.source(auth, normalizedId);
      owner = this.ownerScope(auth, project.ownerUserId);
    }

    const before = freeze ? await this.deps.store.byGame(key, owner) : null;
    this.checkOwner(before, auth, project);
    const bundle = freeze && project ? await this.spec.buildSnapshot(normalizedId, project) : null;
    if (bundle && project) {
      if (expectedRevision && expectedRevision !== bundle.contentFingerprint) {
        throw new CloudError('REVISION_CONFLICT', `The ${this.spec.label} preview changed before publication.`);
      }
      await this.deps.storage.save(bundle, {
        entryPath: bundle.entryPath,
        workType: this.spec.workType(project),
      });
    }
    let updated = false;
    const row = await this.deps.store.mutate(key, async previous => {
      this.checkOwner(previous, auth, project);
      if (expectedPublication && expectedPublication !== cloudPublicationDigest(previous)) {
        throw new CloudError('REVISION_CONFLICT', 'The public link changed. Request another approval.', { applied: false });
      }
      // Compilation and storage happen outside the database lock. A slow publish cannot undo a later stop or update.
      if (bundle && (
        previous?.version !== before?.version || previous?.status !== before?.status
        || previous?.updatedAt.getTime() !== before?.updatedAt.getTime()
      )) {
        throw new CloudError('REVISION_CONFLICT', 'The share link changed during publication. Refresh and try again.');
      }
      updated = Boolean(previous);
      const now = new Date();
      if (!bundle) {
        if (!previous) throw this.missing();
        return { ...previous, status: mode === 'stop' ? 'stopped' : 'published', updatedAt: now };
      }
      return {
        id: previous?.id ?? randomUUID(), targetKind: this.spec.kind, gameId: key, title: project!.title,
        workspaceId: auth.workspaceId, ownerId: previous?.ownerId ?? project?.ownerUserId ?? auth.userId,
        shelfProjectId: null, webSdkFallback: null,
        slug: mode === 'new_link' ? randomUUID() : previous?.slug ?? randomUUID(),
        status: 'published', frozenRevision: bundle.contentFingerprint, version: (previous?.version ?? 0) + 1,
        fileCount: bundle.fileCount, totalBytes: bundle.totalBytes, publishedAt: now, updatedAt: now,
      };
    }, owner);
    const savedMeta = bundle ? { entryPath: bundle.entryPath } : await this.frozenMeta(row);
    const entryPath = savedMeta.entryPath ?? (project ? (this.spec.entryPath?.(project) ?? 'index.html') : 'index.html');
    const publication = publicationRecord(row, this.spec.kind, this.origin, id, entryPath);
    if (project && ((mode === 'publish' && !updated) || mode === 'new_link')) {
      const caller: V2Caller =
        auth.authMethod === 'pilot_turn'
          ? 'own_agent'
          : auth.entry === 'mcp' || auth.authMethod === 'oauth_bearer'
            ? 'external_client'
            : 'user';
      const clientApp =
        caller === 'external_client'
          ? normalizeClientApp(resolveAuthClientAppRaw(auth)).clientApp
          : undefined;
      this.deps.cloudTracking?.trackShareCreated(
        {
          accountId: auth.appUserId ?? auth.userId,
          workspaceId: auth.externalWorkspaceId ?? null,
          workspaceType: auth.workspaceType ?? 'personal',
          email: auth.email ?? null,
          studio: this.spec.studio,
          workType: this.spec.workType(project),
          surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
          traceId: row.id,
        },
        {
          share_id: row.slug,
          work_id: this.spec.publicWorkId(key),
          share_target: 'cloud_link',
          is_regenerated: mode === 'new_link',
          caller,
          ...(clientApp ? { client_app: clientApp } : {}),
        },
      );
    }
    return { publication, deployment: publication, url: publication.url, updated };
  }

  async resolveShareEntryPath(slug: string): Promise<string> {
    const row = isUuid(slug) ? await this.deps.store.bySlug(slug) : null;
    if (row?.targetKind !== this.spec.kind || row.status !== 'published') throw this.missing();
    const meta = await this.frozenMeta(row);
    return meta.entryPath ?? 'index.html';
  }

  async readShare(slug: string, name: string) {
    const row = isUuid(slug) ? await this.deps.store.bySlug(slug) : null;
    if (row?.targetKind !== this.spec.kind || row.status !== 'published') throw this.missing();
    return this.deps.storage.read(row.frozenRevision, name);
  }

  async getShareTrackingMeta(slug: string): Promise<{ workId: string; ownerId: string; entryPath?: string; workType?: V2WorkType } | null> {
    const row = isUuid(slug) ? await this.deps.store.bySlug(slug) : null;
    if (row?.targetKind !== this.spec.kind || row.status !== 'published') return null;
    const meta = await this.frozenMeta(row);
    return {
      workId: this.spec.publicWorkId(row.gameId),
      ownerId: row.ownerId,
      entryPath: meta.entryPath ?? 'index.html',
      ...(meta.workType ? { workType: meta.workType } : {}),
    };
  }
}

const MOTION_SPEC: SnapshotPublishTargetSpec<MotionShareSource> = {
  kind: 'motion',
  studio: 'motion',
  label: 'Motion',
  ownerScoped: false,
  publicationKey: motionPublicationKey,
  publicWorkId: publicMotionWorkId,
  workType: () => 'motion',
  buildSnapshot: buildMotionSnapshot,
};

export class MotionWebPublishService extends SnapshotWebPublishService<MotionShareSource> {
  constructor(options: SnapshotWebPublishDeps<MotionShareSource> & { origin: string }) {
    super(MOTION_SPEC, options);
  }
}
