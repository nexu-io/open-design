import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  InteractiveShareFreshness,
  InteractiveShareMode,
  InteractiveSharePublishRequest,
  InteractiveSharePublishResponse,
  InteractiveShareRecord,
  InteractiveShareStats,
  InteractiveShareStatusResponse,
  InteractiveShareSummary,
  InteractiveShareUnpublishResponse,
} from '../../../../packages/opentv-shared/interactive-share.ts';
import type { ProjectStore } from '../projects/store.ts';
import type { InteractiveStoryService } from './service.ts';
import {
  createOpenDesignShareAccount,
  type InteractiveShareAccountClient,
  type InteractiveShareWorkspace,
  type OpenDesignShareAccountOptions,
} from './share-account.ts';
import {
  buildInteractiveShareBundle,
  computeStoryRevision,
  stageInteractiveShareBundle,
} from './share-bundle.ts';

const SHARE_ENTRY_PATH = 'index.html';

interface ShareReservation {
  slug: string;
  sourceFileId: string;
  sourceKey: string;
  workspaceId: string;
  ownerMemberId: string;
  cloudProjectId: string;
}

interface StoredShareState {
  schemaVersion: 1;
  reservation?: ShareReservation;
  publication?: InteractiveShareRecord;
}

export function cloudProjectIdForInteractive(projectId: string, storyId: string): string {
  const digest = createHash('sha256')
    .update(`opentv:interactive-share:${projectId}:${storyId}`, 'utf8')
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function publicFileResourceIdForInteractive(scope: {
  workspaceId: string;
  ownerMemberId: string;
  cloudProjectId: string;
  filePath?: string;
}): string {
  const scoped = Buffer.from(
    JSON.stringify([scope.workspaceId, scope.ownerMemberId, scope.cloudProjectId, scope.filePath ?? SHARE_ENTRY_PATH]),
    'utf8',
  ).toString('base64url');
  return `project-file-${scoped}`;
}

export function commentFileSourceKeyForInteractive(cloudProjectId: string, sourceFileId: string): string {
  return `comment-file-v1:${Buffer.from(cloudProjectId, 'utf8').toString('base64url')}:${sourceFileId}`;
}

export function verifiedInteractiveShareUrl(rawUrl: unknown, cloudProjectId: string, slug: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) return null;
  const parsed = URL.parse(trimmed);
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) return null;
  const expectedPath = `/artifact/${encodeURIComponent(cloudProjectId)}/${encodeURIComponent(slug)}`;
  if (parsed.pathname !== expectedPath) return null;
  return `${parsed.origin}${expectedPath}`;
}

export function formatInteractiveViewerUrl(url: string | null): string | null {
  if (!url) return null;
  const parsed = URL.parse(url);
  if (!parsed) return url;
  parsed.searchParams.set('comments', 'off');
  return parsed.toString();
}

export function parseShareStats(raw: unknown): InteractiveShareStats | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const nonNegInt = (val: unknown): number | null =>
    typeof val === 'number' && Number.isSafeInteger(val) && val >= 0 ? val : null;
  const nullableInt = (val: unknown): number | null | undefined =>
    val === null || val === undefined ? null : (nonNegInt(val) ?? undefined);
  const plays = nonNegInt(obj.plays);
  const uniquePlayers = nonNegInt(obj.uniquePlayers);
  const last7dPlays = nonNegInt(obj.last7dPlays);
  const last7dUniquePlayers = nonNegInt(obj.last7dUniquePlayers);
  const errorCount = nonNegInt(obj.errorCount);
  const avgDurationSec = nullableInt(obj.avgDurationSec);
  const lastPlayedAt = nullableInt(obj.lastPlayedAt);
  const updatedAt = nullableInt(obj.updatedAt);
  const mobileRatio = obj.mobileRatio === null || obj.mobileRatio === undefined
    ? null
    : typeof obj.mobileRatio === 'number' && Number.isFinite(obj.mobileRatio) && obj.mobileRatio >= 0 && obj.mobileRatio <= 1
      ? obj.mobileRatio
      : undefined;
  if (
    plays === null || uniquePlayers === null || last7dPlays === null || last7dUniquePlayers === null
    || errorCount === null || avgDurationSec === undefined || mobileRatio === undefined
    || lastPlayedAt === undefined || updatedAt === undefined
  ) {
    return undefined;
  }
  return {
    plays, uniquePlayers, last7dPlays, last7dUniquePlayers,
    avgDurationSec, mobileRatio, errorCount, lastPlayedAt, updatedAt,
  };
}

function parseShareLink(record: Record<string, unknown>, cloudProjectId: string, slug: string): string | null {
  const candidates: unknown[] = [
    record.url,
    record.link && typeof record.link === 'object' ? (record.link as Record<string, unknown>).url : undefined,
  ];
  for (const candidate of candidates) {
    const verified = verifiedInteractiveShareUrl(candidate, cloudProjectId, slug);
    if (verified) return formatInteractiveViewerUrl(verified);
  }
  return null;
}

function selectWorkspace(workspaces: InteractiveShareWorkspace[]): InteractiveShareWorkspace {
  return (
    workspaces.find(w => w.isSelected)
    ?? workspaces.find(w => w.workspaceType === 'personal' && w.isDefault)
    ?? workspaces.find(w => w.workspaceType === 'personal')
    ?? workspaces.find(w => w.isDefault)
    ?? workspaces[0]
  );
}

function shareFileKey(projectId: string, storyId: string): string {
  return createHash('sha256').update(`${projectId}\0${storyId}`, 'utf8').digest('hex').slice(0, 32);
}

export class InteractiveShareService {
  private readonly store: ProjectStore;
  private readonly stories: InteractiveStoryService;
  private readonly account: InteractiveShareAccountClient;
  private readonly optimizeMedia: boolean;
  private readonly locks = new Map<string, Promise<void>>();

  constructor(
    store: ProjectStore,
    stories: InteractiveStoryService,
    options: {
      account?: InteractiveShareAccountClient;
      accountOptions?: OpenDesignShareAccountOptions;
      env?: NodeJS.ProcessEnv;
      optimizeMedia?: boolean;
    } = {},
  ) {
    this.store = store;
    this.stories = stories;
    this.account = options.account ?? createOpenDesignShareAccount({
      ...options.accountOptions,
      ...(options.env ? { explicitEnv: options.env } : {}),
    });
    this.optimizeMedia = options.optimizeMedia ?? true;
  }

  private shareDir(): string {
    const root = this.store.userDataRoot;
    if (this.store.hosted || !root) {
      throw Object.assign(new Error('Cloud sharing is only available in standalone mode.'), {
        status: 403, code: 'SHARE_SCOPE_UNAVAILABLE',
      });
    }
    return path.join(root, '.interactive-shares');
  }

  private statePath(projectId: string, storyId: string): string {
    return path.join(this.shareDir(), `${shareFileKey(projectId, storyId)}.json`);
  }

  private async withStoryLock<T>(projectId: string, storyId: string, fn: () => Promise<T>): Promise<T> {
    const key = `${projectId}:${storyId}`;
    const prev = this.locks.get(key) ?? Promise.resolve();
    // fail-open: prior queued rejection was already delivered to its caller; keep mutex chain alive.
    const next = prev.catch(() => undefined).then(fn);
    // fail-open: tail promise only tracks completion for subsequent queued operations.
    const tail = next.then(() => undefined, () => undefined);
    this.locks.set(key, tail);
    try {
      return await next;
    } finally {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  private async readState(projectId: string, storyId: string): Promise<StoredShareState> {
    try {
      const raw = await readFile(this.statePath(projectId, storyId), 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredShareState>;
      if (parsed && typeof parsed === 'object') {
        return {
          schemaVersion: 1,
          ...(parsed.reservation ? { reservation: parsed.reservation } : {}),
          ...(parsed.publication ? { publication: parsed.publication } : {}),
        };
      }
    } catch {
      // fail-open: missing or corrupt local share metadata means this story has no active local share record.
    }
    return { schemaVersion: 1 };
  }

  private async writeState(projectId: string, storyId: string, state: StoredShareState): Promise<void> {
    const dir = this.shareDir();
    await mkdir(dir, { recursive: true });
    const target = this.statePath(projectId, storyId);
    const tmp = `${target}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
    await rename(tmp, target);
  }

  private async runVelaJson(args: string[], workspaceId: string, timeoutMs = 120_000): Promise<Record<string, unknown>> {
    const stdout = await this.account.runVela(args, { VELA_WORKSPACE_ID: workspaceId }, { timeoutMs });
    try {
      const parsed = JSON.parse(stdout.trim()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // fail-open: non-JSON CLI stdout falls through to the structured 502 error below.
    }
    throw Object.assign(new Error('OpenDesign cloud share returned an unexpected response.'), {
      status: 502, code: 'SHARE_FAILED',
    });
  }

  private async admitFileReceipt(params: {
    cloudProjectId: string;
    workspaceId: string;
    ownerMemberId: string;
    resourceId: string;
    versionId: string;
    sourceFileId: string;
  }): Promise<void> {
    const readCatalog = async () => {
      const row = await this.runVelaJson(['team-projects', 'get', params.cloudProjectId, '--json'], params.workspaceId, 60_000);
      const rootResourceId = typeof row.resourceId === 'string' ? row.resourceId.trim() : '';
      if (
        row.projectId !== params.cloudProjectId
        || row.workspaceId !== params.workspaceId
        || row.ownerMemberId !== params.ownerMemberId
        || !rootResourceId
      ) {
        throw Object.assign(new Error('OpenDesign project catalog ownership mismatch.'), { status: 502, code: 'SHARE_FAILED' });
      }
      const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {};
      const rawState = metadata._commentFiles;
      let revision = 0;
      let files: Record<string, unknown>[] = [];
      if (rawState !== undefined) {
        if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) {
          throw Object.assign(new Error('Invalid OpenDesign comment-files catalog state.'), { status: 502, code: 'SHARE_FAILED' });
        }
        const obj = rawState as Record<string, unknown>;
        if (obj.schemaVersion !== 1 || typeof obj.revision !== 'number' || !Number.isInteger(obj.revision) || obj.revision < 0 || !Array.isArray(obj.files)) {
          throw Object.assign(new Error('Invalid OpenDesign comment-files catalog state.'), { status: 502, code: 'SHARE_FAILED' });
        }
        revision = obj.revision;
        files = obj.files.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
      }
      return { rootResourceId, metadata, revision, files };
    };

    const matches = (files: Record<string, unknown>[]) => files.some(fact =>
      fact.sourceFileId === params.sourceFileId
      && fact.sourceFilePath === SHARE_ENTRY_PATH
      && fact.entryPath === SHARE_ENTRY_PATH
      && fact.resourceId === params.resourceId
      && fact.versionId === params.versionId
      && fact.retired === false,
    );

    const { rootResourceId, metadata, revision, files } = await readCatalog();
    if (matches(files)) return;

    const mutation = {
      schemaVersion: 1,
      baseRevision: revision,
      resourceId: params.resourceId,
      versionId: params.versionId,
      files: [{
        sourceFilePath: SHARE_ENTRY_PATH,
        entryPath: SHARE_ENTRY_PATH,
        sourceFileId: params.sourceFileId,
        retired: false,
      }],
    };

    let failure: unknown;
    try {
      await this.account.runVela(
        [
          'team-projects', 'upsert', params.cloudProjectId,
          '--resource-id', rootResourceId,
          '--metadata-json', JSON.stringify({ ...metadata, _commentFiles: mutation }),
        ],
        { VELA_WORKSPACE_ID: params.workspaceId },
        { timeoutMs: 60_000 },
      );
    } catch (error) {
      failure = error;
    }

    const admitted = await readCatalog();
    if (!matches(admitted.files)) {
      if (failure instanceof Error) throw failure;
      throw Object.assign(new Error('OpenDesign share file receipt admission failed.'), { status: 502, code: 'SHARE_FAILED' });
    }
  }

  private async stopRemote(publication: InteractiveShareRecord): Promise<void> {
    const receipt = await this.runVelaJson(
      ['share', 'stop', publication.slug, '--project-id', publication.cloudProjectId, '--json'],
      publication.workspaceId,
      60_000,
    );
    if (receipt.status !== 'stopped' || receipt.slug !== publication.slug) {
      throw Object.assign(new Error('OpenDesign share stop confirmation failed.'), { status: 502, code: 'SHARE_FAILED' });
    }
  }

  async listShareSummaries(): Promise<Map<string, InteractiveShareSummary>> {
    const map = new Map<string, InteractiveShareSummary>();
    const root = this.store.userDataRoot;
    if (this.store.hosted || !root) return map;
    const dir = path.join(root, '.interactive-shares');
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      // fail-open: shares directory does not exist until the user shares their first story.
      return map;
    }
    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      try {
        const raw = await readFile(path.join(dir, name), 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoredShareState>;
        const pub = parsed?.publication;
        if (!pub || typeof pub.projectId !== 'string' || typeof pub.storyId !== 'string') continue;
        map.set(`${pub.projectId}:${pub.storyId}`, {
          status: pub.status,
          url: formatInteractiveViewerUrl(pub.url),
          version: pub.version,
          updatedAt: pub.updatedAt,
          ...(pub.stats ? { plays: pub.stats.plays } : {}),
        });
      } catch {
        // fail-open: ignore a single unreadable share record while listing summaries for all stories.
      }
    }
    return map;
  }

  async getShareStatus(
    projectId: string,
    storyId: string,
    options: { refresh?: boolean } = {},
  ): Promise<InteractiveShareStatusResponse> {
    // Fail fast in hosted mode without userDataRoot before touching local account status.
    this.shareDir();
    const { story } = await this.stories.getStory(projectId, storyId);
    const accountState = await this.account.getStatus();
    const currentRevision = computeStoryRevision(story);

    let state = await this.readState(projectId, storyId);
    let refreshFailed = false;
    let refreshError: string | undefined;

    if (options.refresh && accountState.signedIn && state.publication) {
      const currentPub = state.publication;
      try {
        const remote = await this.runVelaJson(
          ['share', 'status', currentPub.slug, '--project-id', currentPub.cloudProjectId, '--json'],
          currentPub.workspaceId,
          30_000,
        );
        if (remote.status === 'active' || remote.status === 'stopped') {
          const nextStatus = remote.status === 'stopped' ? 'stopped' : 'published';
          const nextUrl = parseShareLink(remote, currentPub.cloudProjectId, currentPub.slug)
            ?? formatInteractiveViewerUrl(currentPub.url);
          const nextStats = parseShareStats(remote.stats);
          state = await this.withStoryLock(projectId, storyId, async () => {
            const latest = await this.readState(projectId, storyId);
            if (
              latest.publication
              && latest.publication.slug === currentPub.slug
              && latest.publication.updatedAt === currentPub.updatedAt
              && latest.publication.status === currentPub.status
            ) {
              latest.publication = {
                ...latest.publication,
                status: nextStatus,
                url: nextUrl,
                ...(nextStats ? { stats: nextStats, statsFetchedAt: Date.now() } : {}),
                updatedAt: Date.now(),
              };
              await this.writeState(projectId, storyId, latest);
            }
            return latest;
          });
        } else {
          refreshFailed = true;
          refreshError = 'Unexpected cloud share status response.';
        }
      } catch (error) {
        refreshFailed = true;
        refreshError = error instanceof Error && error.message.trim()
          ? error.message.trim()
          : 'Could not refresh live share status.';
      }
    }

    const active = state.publication
      ? { ...state.publication, url: formatInteractiveViewerUrl(state.publication.url) }
      : null;
    const freshness: InteractiveShareFreshness = !active || !active.storyRevision
      ? 'unknown'
      : active.storyRevision === currentRevision
        ? 'fresh'
        : 'outdated';

    return {
      projectId,
      storyId,
      title: story.title,
      accountSignedIn: accountState.signedIn,
      ...(accountState.email ? { accountEmail: accountState.email } : {}),
      connectorInstalled: accountState.connectorInstalled,
      freshness,
      active,
      ...(refreshFailed ? { refreshFailed: true, ...(refreshError ? { refreshError } : {}) } : {}),
    };
  }

  async deleteShareState(projectId: string, storyId: string): Promise<void> {
    if (this.store.hosted || !this.store.userDataRoot) return;
    await this.withStoryLock(projectId, storyId, async () => {
      await rm(this.statePath(projectId, storyId), { force: true }).catch(() => undefined);
    });
  }

  async publishShare(
    projectId: string,
    storyId: string,
    options: InteractiveSharePublishRequest = {},
  ): Promise<InteractiveSharePublishResponse> {
    return this.withStoryLock(projectId, storyId, async () => {
      // Fail fast in hosted mode without user data scope before running FFmpeg or Vela.
      this.shareDir();
      const mode: InteractiveShareMode = options.mode ?? 'publish';
      const { story } = await this.stories.getStory(projectId, storyId);
      const workspaces = await this.account.listWorkspaces();
      const workspace = selectWorkspace(workspaces);

      const existingState = await this.readState(projectId, storyId);
      const existingPub = existingState.publication;
      const matchesWs = (rec: Pick<ShareReservation, 'workspaceId' | 'ownerMemberId'>) =>
        rec.workspaceId === workspace.workspaceId && rec.ownerMemberId === workspace.workspaceMemberId;
      const matchingPub = existingPub && matchesWs(existingPub) ? existingPub : undefined;

      if (matchingPub?.status === 'stopped' && mode === 'publish') {
        throw Object.assign(
          new Error('This share link is stopped. Resume it or create a new link.'),
          { status: 409, code: 'SHARE_STOPPED_RESUME_REQUIRED' },
        );
      }

      const bundle = await buildInteractiveShareBundle(this.store, story, {
        allowPlaceholders: options.allowPlaceholders,
        title: options.title,
        optimizeMedia: this.optimizeMedia,
      });

      const contentMatches = Boolean(
        matchingPub?.contentFingerprint && matchingPub.contentFingerprint === bundle.contentFingerprint,
      );

      // Fast path: resume a stopped link without re-uploading when bundle contents match.
      if (
        matchingPub
        && matchingPub.status === 'stopped'
        && mode === 'resume'
        && contentMatches
      ) {
        const resumed = await this.runVelaJson(
          [
            'share', 'resume-existing', matchingPub.slug,
            '--project-id', matchingPub.cloudProjectId,
            '--source-file-path', SHARE_ENTRY_PATH,
            '--json',
          ],
          workspace.workspaceId,
          60_000,
        );
        if (resumed.status !== 'active') {
          throw Object.assign(new Error('Could not resume the stopped share link.'), { status: 502, code: 'SHARE_FAILED' });
        }
        const resumedUrl = parseShareLink(resumed, matchingPub.cloudProjectId, matchingPub.slug)
          ?? formatInteractiveViewerUrl(matchingPub.url);
        const publication: InteractiveShareRecord = {
          ...matchingPub,
          status: 'published',
          url: resumedUrl,
          storyRevision: bundle.storyRevision,
          updatedAt: Date.now(),
          publishedAt: typeof resumed.publishedAt === 'number' ? resumed.publishedAt : matchingPub.publishedAt,
        };
        await this.writeState(projectId, storyId, { ...existingState, publication });
        return {
          publication,
          url: publication.url,
          updated: true,
          bundleBytes: bundle.totalBytes,
          fileCount: bundle.fileCount,
          optimizedVideos: bundle.optimizedVideos,
          validation: bundle.validation,
        };
      }

      const defaultCloudProjectId = matchingPub?.cloudProjectId
        || (existingPub ? randomUUID() : cloudProjectIdForInteractive(projectId, storyId));
      const rotating = mode === 'new_link' && Boolean(matchingPub);

      let reservation: ShareReservation;
      if (!rotating && matchingPub) {
        reservation = {
          slug: matchingPub.slug,
          sourceFileId: matchingPub.sourceFileId,
          sourceKey: matchingPub.sourceKey,
          workspaceId: matchingPub.workspaceId,
          ownerMemberId: matchingPub.ownerMemberId,
          cloudProjectId: matchingPub.cloudProjectId,
        };
      } else if (
        existingState.reservation && matchesWs(existingState.reservation)
        && (rotating
          ? existingState.reservation.cloudProjectId !== defaultCloudProjectId && existingState.reservation.slug !== matchingPub?.slug
          : (!existingPub || existingState.reservation.cloudProjectId !== existingPub.cloudProjectId))
      ) {
        reservation = existingState.reservation;
      } else {
        const cloudProjectId = rotating ? randomUUID() : defaultCloudProjectId;
        const sourceFileId = randomUUID();
        reservation = {
          slug: randomUUID(),
          sourceFileId,
          sourceKey: commentFileSourceKeyForInteractive(cloudProjectId, sourceFileId),
          workspaceId: workspace.workspaceId,
          ownerMemberId: workspace.workspaceMemberId,
          cloudProjectId,
        };
        await this.writeState(projectId, storyId, { ...existingState, reservation });
      }

      const resourceId = publicFileResourceIdForInteractive({
        workspaceId: workspace.workspaceId,
        ownerMemberId: workspace.workspaceMemberId,
        cloudProjectId: reservation.cloudProjectId,
      });

      const ensured = await this.runVelaJson(
        ['team-projects', 'ensure-private', reservation.cloudProjectId],
        workspace.workspaceId,
        60_000,
      );
      if (ensured.projectId !== reservation.cloudProjectId) {
        throw Object.assign(new Error('OpenDesign workspace project verification mismatch.'), { status: 502, code: 'SHARE_FAILED' });
      }

      const registered = await this.runVelaJson(
        ['team-projects', 'register-resource', reservation.cloudProjectId, resourceId],
        workspace.workspaceId,
        60_000,
      );
      if (registered.ok !== true) {
        throw Object.assign(new Error('Could not register interactive share resource in OpenDesign workspace.'), {
          status: 502, code: 'SHARE_FAILED',
        });
      }

      const tempDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-ig-share-'));
      try {
        await stageInteractiveShareBundle(tempDir, bundle.files);
        const uploadKey = createHash('sha256')
          .update(JSON.stringify([workspace.workspaceId, reservation.cloudProjectId, SHARE_ENTRY_PATH, reservation.slug, bundle.contentFingerprint]))
          .digest('hex');

        const pushResult = await this.runVelaJson(
          [
            'resource', 'push', 'project', resourceId, tempDir,
            '--public-upload-key', uploadKey,
            '--metadata-json', JSON.stringify({
              source: 'open-design',
              product: 'opentv',
              projectId: reservation.cloudProjectId,
              targetKind: 'interactive',
              targetId: `${projectId}:${storyId}`,
              fileName: SHARE_ENTRY_PATH,
            }),
            '--json',
          ],
          workspace.workspaceId,
          180_000,
        );
        const versionId = typeof pushResult.id === 'string' && pushResult.id.trim() ? pushResult.id.trim() : '';
        if (!versionId) {
          throw Object.assign(new Error('OpenDesign resource upload did not return a version ID.'), { status: 502, code: 'SHARE_FAILED' });
        }

        await this.admitFileReceipt({
          cloudProjectId: reservation.cloudProjectId,
          workspaceId: workspace.workspaceId,
          ownerMemberId: workspace.workspaceMemberId,
          resourceId,
          versionId,
          sourceFileId: reservation.sourceFileId,
        });

        if (matchingPub?.status === 'stopped' && mode === 'resume') {
          await this.runVelaJson(
            [
              'share', 'resume-existing', reservation.slug,
              '--project-id', reservation.cloudProjectId,
              '--source-file-path', SHARE_ENTRY_PATH,
              '--json',
            ],
            workspace.workspaceId,
            60_000,
          ).catch(() => {
            // fail-open: share publish below authoritatively re-publishes if the link is already active.
            return undefined;
          });
        }

        const publishResult = await this.runVelaJson(
          [
            'share', 'publish', resourceId,
            '--project-id', reservation.cloudProjectId,
            '--source-file-path', SHARE_ENTRY_PATH,
            '--slug', reservation.slug,
            '--source-key', reservation.sourceKey,
            '--entry-path', SHARE_ENTRY_PATH,
            '--name', bundle.title,
            '--version-id', versionId,
            '--json',
          ],
          workspace.workspaceId,
          60_000,
        );
        const snapshot = publishResult.snapshot as Record<string, unknown> | undefined;
        if (publishResult.status !== 'published' || publishResult.slug !== reservation.slug || snapshot?.versionId !== versionId) {
          throw Object.assign(new Error('OpenDesign share publish confirmation mismatch.'), { status: 502, code: 'SHARE_FAILED' });
        }

        const wasExisting = Boolean(matchingPub && matchingPub.slug === reservation.slug);
        const resolvedUrl = parseShareLink(publishResult, reservation.cloudProjectId, reservation.slug)
          ?? (wasExisting ? formatInteractiveViewerUrl(matchingPub?.url ?? null) : null);
        if (!resolvedUrl) {
          throw Object.assign(new Error('OpenDesign did not return a valid public share URL.'), {
            status: 502, code: 'SHARE_FAILED',
          });
        }

        const version = typeof publishResult.version === 'number' && Number.isSafeInteger(publishResult.version)
          ? publishResult.version
          : (wasExisting ? matchingPub!.version : 0) + 1;
        const publishedAt = typeof publishResult.publishedAt === 'number' ? publishResult.publishedAt : Date.now();

        const publication: InteractiveShareRecord = {
          schemaVersion: 1,
          projectId,
          storyId,
          cloudProjectId: reservation.cloudProjectId,
          filePath: SHARE_ENTRY_PATH,
          name: bundle.title,
          workspaceId: workspace.workspaceId,
          workspaceName: workspace.workspaceName,
          ownerMemberId: workspace.workspaceMemberId,
          resourceId,
          sourceFileId: reservation.sourceFileId,
          sourceKey: reservation.sourceKey,
          slug: reservation.slug,
          version,
          versionId,
          status: 'published',
          url: resolvedUrl,
          publishedAt,
          updatedAt: Date.now(),
          fileCount: bundle.fileCount,
          totalBytes: bundle.totalBytes,
          contentFingerprint: bundle.contentFingerprint,
          storyRevision: bundle.storyRevision,
          ...(wasExisting && matchingPub?.stats ? { stats: matchingPub.stats } : {}),
          ...(wasExisting && matchingPub?.statsFetchedAt !== undefined ? { statsFetchedAt: matchingPub.statsFetchedAt } : {}),
        };
        await this.writeState(projectId, storyId, { schemaVersion: 1, reservation, publication });

        if (rotating && matchingPub?.status === 'published') {
          await this.stopRemote(matchingPub).catch(() => {
            // fail-open: the new link is already persisted and live; ignore if the previous slug was already stopped remotely.
            return undefined;
          });
        }

        return {
          publication,
          url: publication.url,
          updated: wasExisting,
          bundleBytes: bundle.totalBytes,
          fileCount: bundle.fileCount,
          optimizedVideos: bundle.optimizedVideos,
          validation: bundle.validation,
        };
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  async unpublishShare(projectId: string, storyId: string): Promise<InteractiveShareUnpublishResponse> {
    return this.withStoryLock(projectId, storyId, async () => {
      this.shareDir();
      await this.stories.getStory(projectId, storyId);
      const state = await this.readState(projectId, storyId);
      const current = state.publication;
      if (!current) {
        throw Object.assign(new Error('This interactive story does not have an active share link.'), {
          status: 404, code: 'NOT_FOUND',
        });
      }
      if (current.status === 'stopped') return { publication: current };
      await this.stopRemote(current);
      const stopped: InteractiveShareRecord = {
        ...current,
        status: 'stopped',
        updatedAt: Date.now(),
      };
      await this.writeState(projectId, storyId, { ...state, publication: stopped });
      return { publication: stopped };
    });
  }
}
