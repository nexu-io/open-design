import { cloudPublicationDigest } from './publish-approval.ts';
import { randomUUID } from 'node:crypto';
import { injectWebFallbackSdkHtml, type WebFallbackAnalyticsOptions } from '../../shared/game-sdk/web-fallback-script.ts';
import type { WebPublicationRecord, WebPublishStatusResponse } from '../../shared/web-publish.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { normalizeClientApp } from '../../tracking/v2/contract.ts';
import type { V2Caller } from '../../tracking/v2/enums.ts';
import { canManageWorkspaceResourceShare } from '../auth/resource-visibility.ts';
import { hasMinRole, hasScope, resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { canReadGameDraft, type GamePlayContentSource, type GameProjectReadPort, type GameProjectRecord, type GameShareSnapshotPort, type GameSourceReadOptions } from './game-ports.ts';
import type { GamePublication, GamePublicationStore } from './game-publication-store.ts';
import { isGameWebFile, type GameBundleFiles } from './game-bundle-files.ts';
import { gameMimeForPath, normalizeGamePlayAssetPath } from './game-play-service.ts';
import { fileContentVersion } from '../studio/etag.ts';

const forbidden = () => new CloudError('FORBIDDEN', 'You do not have access to this game.');
const notFound = () => new CloudError('NOT_FOUND', 'Game share was not found.');
function locked(error?: unknown) {
  const ms = (error as { retryAfterMs?: number })?.retryAfterMs;
  return new CloudError('GAME_LOCKED', 'The game workspace is still saving changes. Try publishing again shortly.', {
    applied: false, details: { retryAfterSeconds: Math.max(1, Math.ceil((ms ?? 3000) / 1000)) },
  });
}
export function publicationRecord(
  row: GamePublication,
  kind: 'game' | 'motion' | 'design',
  origin: string,
  projectId = row.gameId,
  entryPath = 'index.html',
  shellBaseUrl?: string,
): WebPublicationRecord {
  const encodedEntry = entryPath.split('/').map(encodeURIComponent).join('/');
  const publicShareUrl =
    kind === 'game' && shellBaseUrl
      ? `${shellBaseUrl.replace(/\/$/, '')}/${encodeURIComponent(row.slug)}`
      : `${origin}/share/${kind}/${row.slug}/${encodedEntry}`;
  return {
    schemaVersion: 1, targetKind: kind, targetId: projectId, projectId, cloudProjectId: row.id,
    name: row.title, filePath: entryPath, entryPath, workspaceId: row.workspaceId,
    ownerMemberId: row.ownerId, resourceId: row.id, sourceFileId: projectId, sourceKey: projectId,
    slug: row.slug, status: row.status, url: row.status === 'published' ? publicShareUrl : null,
    sourceRevision: row.frozenRevision, version: row.version, versionId: row.frozenRevision,
    publishedAt: row.publishedAt.getTime(), updatedAt: row.updatedAt.getTime(), fileCount: row.fileCount, totalBytes: row.totalBytes,
  };
}

const MAX_SHARE_ASSET_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_SHARE_ASSET_CACHE_ENTRIES = 512;
const MAX_SHARE_ASSET_CACHE_ITEM_BYTES = 8 * 1024 * 1024;

export class GameWebPublishService implements GameShareSnapshotPort, GamePlayContentSource {
  readonly kind = 'share' as const;
  readonly files: GameBundleFiles;
  readonly origin: string;
  private readonly shareShellBaseUrl?: string;
  private readonly projects: GameProjectReadPort;
  private readonly store: GamePublicationStore;
  private readonly retire?: (projectId: string) => Promise<void>;
  private readonly cloudTracking?: CloudTrackingHandle;
  private readonly analytics?: WebFallbackAnalyticsOptions;
  private readonly assetCache = new Map<string, { data: Buffer; etag: string }>();
  private assetCacheBytes = 0;
  private readonly inFlightAssetReads = new Map<string, Promise<{ data: Buffer; etag: string }>>();
  constructor(options: {
    files: GameBundleFiles; projects: GameProjectReadPort; store: GamePublicationStore;
    origin: string; shareShellBaseUrl?: string; retire?: (projectId: string) => Promise<void>;
    cloudTracking?: CloudTrackingHandle;
    analytics?: WebFallbackAnalyticsOptions;
  }) {
    this.files = options.files;
    this.projects = options.projects;
    this.store = options.store;
    this.origin = new URL(options.origin).origin;
    this.shareShellBaseUrl = options.shareShellBaseUrl?.replace(/\/$/, '');
    this.retire = options.retire;
    this.cloudTracking = options.cloudTracking;
    this.analytics = options.analytics;
  }

  async readableProject(auth: AuthContext | null | undefined, id: string) {
    if (!auth) throw new CloudError('UNAUTHORIZED', 'Sign in to access game files.');
    if (!hasScope(auth, 'projects:read')) throw forbidden();
    const project = await this.projects.getProject(auth, id);
    if (!project) throw new CloudError('NOT_FOUND', 'Game not found.');
    if (!canReadGameDraft(auth, project, 'resource-visibility')) throw forbidden();
    return project;
  }

  async project(auth: AuthContext | null | undefined, id: string, write = false) {
    if (!auth) throw new CloudError('UNAUTHORIZED', 'Sign in to access game files.');
    if (!hasScope(auth, write ? 'projects:write' : 'projects:read')) throw forbidden();
    const project = await this.projects.getProject(auth, id);
    if (!project) throw write ? forbidden() : new CloudError('NOT_FOUND', 'Game not found.');
    if (!canManageWorkspaceResourceShare(auth, project)) throw forbidden();
    if (write && (!hasMinRole(auth, 'editor') || (auth.effectiveWriteAccess !== undefined && auth.effectiveWriteAccess !== 'writable'))) throw forbidden();
    return project;
  }

  async status(auth: AuthContext, id: string, revision?: string, shellBaseUrl?: string): Promise<WebPublishStatusResponse> {
    const game = await this.project(auth, id);
    const owner = { workspaceId: game.workspaceId, ownerId: game.ownerUserId };
    const row = await this.store.byGame(id, owner);
    if (row && !canManageWorkspaceResourceShare(auth, {
      workspaceId: row.workspaceId,
      ownerUserId: row.ownerId,
      visibility: game.visibility,
    })) throw forbidden();
    const active = row ? publicationRecord(row, 'game', this.origin, row.gameId, 'index.html', shellBaseUrl ?? this.shareShellBaseUrl) : null;
    const list = active ? [active] : [];
    const latest = row ? await this.files.inspect(game, false, 'web', undefined, revision) : null;
    const current = row && latest && row.frozenRevision === latest.revision
      && (row.webSdkFallback == null || row.webSdkFallback === !game.playableAd)
      && row.shelfProjectId === (game.shelfProjectId ?? null);
    return {
      targetKind: 'game', targetId: id, projectId: id, title: game.title, entryPath: 'index.html',
      accountSignedIn: true, accountState: 'signed-in', publications: list, deployments: list, active,
      freshness: latest ? (current ? 'current' : 'outdated') : 'unknown',
      fileCount: latest?.fileCount, totalBytes: latest?.totalBytes,
    };
  }

  private async freeze(game: GameProjectRecord, pinnedRevision?: string) {
    const projectId = game.shelfProjectId;
    const shelf = this.files.shelf;
    if (!projectId || !shelf) return this.files.inspect(game, true);
    if (pinnedRevision) return this.files.inspect(game, true, 'web', undefined, pinnedRevision);
    const inspect = async () => {
      const lock = await shelf.getLockState?.({ projectId });
      if (lock?.locked) throw locked();
      return this.files.inspect(game, true);
    };
    try { return await inspect(); }
    catch (error) {
      if ((error as { status?: number }).status !== 423) throw error;
      if (!this.retire) throw locked(error);
      // A concurrent release or a timed-out retirement may already have cleared the lock.
      await this.retire(projectId).catch(() => undefined);
      try { return await inspect(); }
      catch (retryError) {
        if ((retryError as { status?: number }).status === 423) throw locked(retryError);
        throw retryError;
      }
    }
  }

  async approvalSelection(
    auth: AuthContext,
    id: string,
    mode: 'publish' | 'new_link' | 'resume' | 'stop',
    pinnedRevision?: string,
    shellBaseUrl?: string,
  ) {
    const game = await this.project(auth, id, true);
    const owner = { workspaceId: game.workspaceId, ownerId: game.ownerUserId };
    const row = await this.store.byGame(id, owner);
    if (row && !canManageWorkspaceResourceShare(auth, {
      workspaceId: row.workspaceId,
      ownerUserId: row.ownerId,
      visibility: game.visibility,
    })) throw forbidden();
    const revision = mode === 'publish' || mode === 'new_link'
      ? (await this.files.inspect(game, false, 'web', undefined, pinnedRevision)).revision
      : undefined;
    return {
      digest: cloudPublicationDigest(row),
      revision,
      publication: row
        ? publicationRecord({ ...row, status: 'published' }, 'game', this.origin, row.gameId, 'index.html', shellBaseUrl ?? this.shareShellBaseUrl).url ?? undefined
        : undefined,
    };
  }

  async change(
    auth: AuthContext,
    id: string,
    mode: 'publish' | 'new_link' | 'resume' | 'stop',
    expectedRevision?: string,
    expectedPublication?: string,
    options?: { pinRevision?: boolean; shellBaseUrl?: string },
  ) {
    const game = await this.project(auth, id, true);
    const owner = { workspaceId: game.workspaceId, ownerId: game.ownerUserId };
    let updated = false;
    const next = await this.store.mutate(id, async previous => {
      if (previous && !canManageWorkspaceResourceShare(auth, {
        workspaceId: previous.workspaceId,
        ownerUserId: previous.ownerId,
        visibility: game.visibility,
      })) throw forbidden();
      if (expectedPublication && expectedPublication !== cloudPublicationDigest(previous)) {
        throw new CloudError('REVISION_CONFLICT', 'The public link changed. Request another approval.', { applied: false });
      }
      updated = Boolean(previous);
      const now = new Date();
      if (mode === 'stop' || mode === 'resume') {
        if (!previous) throw notFound();
        const status = mode === 'stop' ? 'stopped' : 'published';
        return previous.status === status ? previous : { ...previous, status, updatedAt: now };
      }
      const pinned = Boolean(options?.pinRevision && expectedRevision);
      const snapshot = await this.freeze(game, pinned ? expectedRevision : undefined);
      if (!pinned && expectedRevision && expectedRevision !== snapshot.revision) {
        throw new CloudError('REVISION_CONFLICT', 'The selected game revision is no longer current. Refresh the game before publishing.',
          { applied: false, details: { currentRevision: snapshot.revision } });
      }
      const shelfProjectId = this.files.shelf ? game.shelfProjectId ?? null : null;
      if (mode === 'publish' && expectedRevision && previous?.status === 'published'
        && previous.frozenRevision === snapshot.revision && previous.shelfProjectId === shelfProjectId
        && previous.webSdkFallback === !game.playableAd && previous.title === game.title) return previous;
      return {
        id: previous?.id ?? randomUUID(), gameId: id,
        ownerId: previous?.ownerId ?? game.ownerUserId, workspaceId: game.workspaceId,
        targetKind: 'game', title: game.title, shelfProjectId,
        slug: mode === 'new_link' ? randomUUID() : previous?.slug ?? randomUUID(),
        frozenRevision: snapshot.revision, webSdkFallback: !game.playableAd, status: 'published', publishedAt: now, updatedAt: now,
        version: (previous?.version ?? 0) + 1, fileCount: snapshot.fileCount, totalBytes: snapshot.totalBytes,
      };
    }, owner);
    const publication = publicationRecord(next, 'game', this.origin, next.gameId, 'index.html', options?.shellBaseUrl ?? this.shareShellBaseUrl);
    if ((mode === 'publish' && !updated) || mode === 'new_link') {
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
      this.cloudTracking?.trackShareCreated(
        {
          accountId: auth.appUserId ?? auth.userId,
          workspaceId: auth.externalWorkspaceId ?? null,
          workspaceType: auth.workspaceType ?? 'personal',
          email: auth.email ?? null,
          studio: 'game',
          workType: 'game',
          surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
          traceId: next.id,
        },
        {
          share_id: next.slug,
          work_id: id,
          share_target: 'cloud_link',
          is_regenerated: mode === 'new_link',
          caller,
          ...(clientApp ? { client_app: clientApp } : {}),
        },
      );
    }
    return { publication, deployment: publication, url: publication.url, updated };
  }

  async getShareSnapshot(slug: string) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(slug)) return null;
    const row = await this.store.bySlug(slug);
    return row && {
      slug, gameId: row.gameId, title: row.title, description: '', coverUrl: null, revision: row.frozenRevision,
      version: row.version,
      webSdkFallback: row.webSdkFallback,
      status: row.status === 'published' ? 'active' as const : 'revoked' as const, updatedAt: row.updatedAt.toISOString(),
      location: { id: row.gameId, ownerUserId: row.ownerId, workspaceId: row.workspaceId, shelfProjectId: row.shelfProjectId },
    };
  }

  async resolveEntry(slug: string, options?: GameSourceReadOptions) {
    const snapshot = await this.getShareSnapshot(slug);
    if (!snapshot || snapshot.status !== 'active' || (options?.revision && snapshot.revision !== options.revision)) return null;
    return { id: slug, kind: this.kind, revision: snapshot.revision, title: snapshot.title,
      externalUrl: `${this.origin}/share/game/${slug}/index.html` };
  }

  private readCachedFrozenAsset(location: { id: string; workspaceId: string; ownerUserId: string; shelfProjectId?: string | null }, asset: string, revision: string): Promise<{ data: Buffer; etag: string }> {
    const scope = location.shelfProjectId
      ? `shelf:${location.shelfProjectId}`
      : `disk:${location.workspaceId}:${location.ownerUserId}:${location.id}`;
    const key = `${scope}\0${revision}\0${asset}`;
    const cached = this.assetCache.get(key);
    if (cached) {
      // Refresh LRU recency.
      this.assetCache.delete(key);
      this.assetCache.set(key, cached);
      return Promise.resolve(cached);
    }
    const existing = this.inFlightAssetReads.get(key);
    if (existing) return existing;
    const promise = this.files.read(location, asset, revision).then((buf) => {
      const entry = { data: buf, etag: fileContentVersion(buf) };
      if (buf.byteLength <= MAX_SHARE_ASSET_CACHE_ITEM_BYTES) {
        const prior = this.assetCache.get(key);
        if (prior) {
          this.assetCacheBytes -= prior.data.byteLength;
          this.assetCache.delete(key);
        }
        while (
          this.assetCache.size >= MAX_SHARE_ASSET_CACHE_ENTRIES
          || (this.assetCacheBytes + buf.byteLength > MAX_SHARE_ASSET_CACHE_BYTES && this.assetCache.size > 0)
        ) {
          const oldest = this.assetCache.entries().next().value;
          if (!oldest) break;
          this.assetCache.delete(oldest[0]);
          this.assetCacheBytes -= oldest[1].data.byteLength;
        }
        this.assetCache.set(key, entry);
        this.assetCacheBytes += buf.byteLength;
      }
      return entry;
    }).finally(() => {
      if (this.inFlightAssetReads.get(key) === promise) {
        this.inFlightAssetReads.delete(key);
      }
    });
    this.inFlightAssetReads.set(key, promise);
    return promise;
  }

  private async readShareFile(slug: string, path: string, options?: GameSourceReadOptions) {
    const snapshot = await this.getShareSnapshot(slug);
    if (!snapshot || snapshot.status !== 'active' || (options?.revision && snapshot.revision !== options.revision)) return null;
    if (snapshot.location.shelfProjectId && !this.files.shelf) throw new CloudError('SERVICE_UNAVAILABLE', 'Game storage is unavailable.');
    const asset = normalizeGamePlayAssetPath(path);
    if (!isGameWebFile(asset)) throw notFound();
    const { data: rawData, etag: rawEtag } = await this.readCachedFrozenAsset(snapshot.location, asset, snapshot.revision);
    const shouldInjectFallback = asset === 'index.html' && snapshot.webSdkFallback;
    const data = shouldInjectFallback
      ? injectWebFallbackSdkHtml(rawData, {
          gameId: snapshot.gameId,
          ...(this.analytics
            ? {
                publicationId: snapshot.slug,
                publishVersion: `v${snapshot.version}`,
                channel: 'web_publish',
                analytics: this.analytics,
              }
            : {}),
        })
      : rawData;
    return {
      path: asset,
      revision: snapshot.revision,
      mime: gameMimeForPath(asset),
      gameId: snapshot.gameId,
      etag: shouldInjectFallback ? undefined : rawEtag,
      data,
    };
  }

  async readFile(slug: string, path: string, options?: GameSourceReadOptions) {
    const file = await this.readShareFile(slug, path, options);
    if (!file) return null;
    return { path: file.path, revision: file.revision, mime: file.mime, data: file.data };
  }

  async readShareWithMeta(slug: string, path: string) {
    const file = await this.readShareFile(slug, path);
    if (!file) throw notFound();
    return { data: file.data, projectId: file.gameId };
  }

  async readShareWithEtag(slug: string, path: string) {
    const file = await this.readShareFile(slug, path);
    if (!file) throw notFound();
    return { data: file.data, etag: file.etag };
  }

  async readShare(slug: string, path: string) {
    const file = await this.readFile(slug, path);
    if (!file) throw notFound();
    return file.data;
  }

  async getShareTrackingMeta(slug: string): Promise<{ workId: string; ownerId: string } | null> {
    const row = await this.store.bySlug(slug);
    if (!row || row.targetKind !== 'game' || row.status !== 'published') return null;
    return { workId: row.gameId, ownerId: row.ownerId };
  }
}
