import { AsyncLocalStorage } from 'node:async_hooks';
import { sha256Canonical } from '../shared/idempotency-key.ts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicJson, jsonFile } from '../phase1-versions.ts';
import { withProcessLock } from '../shared/process-lock.ts';
import { currentProductId, type ProductId } from '../shared/product-identity.ts';
import type { AccountSummary } from '../shared/provider-directory.ts';
import type {
  WebPublicationRecord,
  WebPublishAccountState,
  WebPublishFreshness,
  WebPublishListResponse,
  WebPublishMode,
  WebPublishStats,
  WebPublishStatusResponse,
  WebPublishTarget,
  WebPublishTargetKind,
} from '../shared/web-publish.ts';
import { OpenDesignAccount, type OpenDesignWorkspaceInfo } from './account.ts';
import { buildPublishBundle, stagePublishFiles, type PublishBundle } from './web-publish-bundle.ts';
import { legacyDesignStateFilePath } from './web-publish-legacy-path.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';

type ShareReservation = {
  slug: string;
  sourceFileId: string;
  sourceKey: string;
  workspaceId: string;
  ownerMemberId: string;
  cloudProjectId?: string;
};

type StoredPublishFile = {
  schemaVersion: 1;
  reservations: Record<string, ShareReservation>;
  publications: Record<string, WebPublicationRecord>;
  /** Legacy field preserved when migrating records from design-projects/deployments. */
  deployments?: Record<string, WebPublicationRecord>;
};

type LegacyCloudShareFile = {
  kind?: string;
  projectId?: string;
  cloudProjectId?: string;
  workspaceId?: string;
  ownerMemberId?: string;
  workspaceName?: string;
  slug?: string;
  sourceFileId?: string;
  sourceKey?: string;
  resourceId?: string;
  entryPath?: string;
  status?: 'none' | 'active' | 'stopped';
  url?: string | null;
  version?: number;
  versionId?: string;
  publishedAt?: number;
  contentFingerprint?: string;
  updatedAt?: number;
};

export interface WebPublishAccountClient {
  readLocalSessionState?(): Promise<{ identity?: string; signedIn: boolean }>;
  isSignedIn(): Promise<boolean>;
  listWorkspaces(signal?: AbortSignal, expectedIdentity?: string): Promise<OpenDesignWorkspaceInfo[]>;
  runWithEnv(
    args: string[],
    extraEnv?: Record<string, string>,
    options?: { signal?: AbortSignal; timeoutMs?: number; maxBuffer?: number; expectedIdentity?: string },
  ): Promise<string>;
  summary?: (refresh?: boolean) => Promise<AccountSummary>;
}

function publicationDigest(publication: WebPublicationRecord | undefined) {
  return sha256Canonical(publication ? [publication.cloudProjectId, publication.workspaceId, publication.slug, publication.versionId, publication.status, publication.version] : null);
}

export type PublishAuthorization = { identity: string; publicationDigest: string; contentFingerprint?: string };
type PublishOptions = {
  authorization?: PublishAuthorization;
  filePath?: string;
  workspaceId?: string;
  mode?: WebPublishMode;
  name?: string;
};

function normalizeEntryPath(raw?: string | null, fallback = 'index.html'): string {
  const value = (raw || fallback).replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!value || value.includes('\0')) {
    throw new Error('INVALID_ARGUMENT: Entry file path is required');
  }
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) {
    throw new Error('INVALID_ARGUMENT: Entry file path contains invalid segments');
  }
  if (!/\.html?$/i.test(value)) {
    throw new Error('INVALID_ARGUMENT: Web publishing requires an .html or .htm entry file');
  }
  return value;
}

function storageKey(kind: WebPublishTargetKind, targetId: string): string {
  const cleanId = targetId.trim();
  const safeId = /^[a-zA-Z0-9._-]{1,120}$/.test(cleanId)
    ? cleanId
    : createHash('sha256').update(cleanId, 'utf8').digest('hex').slice(0, 32);
  return `${kind}--${safeId}`;
}

/**
 * Resolve the remote OpenDesign project ID associated with a published target.
 * Design targets preserve their native ID; non-Design HTML targets receive a
 * collision-free deterministic UUID derived from (kind, targetId).
 */
export function cloudProjectIdFor(kind: WebPublishTargetKind, targetId: string): string {
  if (kind === 'design') {
    return targetId;
  }
  const digest = createHash('sha256')
    .update(`openmotion:web-publish:${kind}:${targetId}`, 'utf8')
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function publicFileResourceIdFor(scope: {
  workspaceId: string;
  ownerMemberId: string;
  projectId: string;
  filePath: string;
}): string {
  const scoped = Buffer.from(
    JSON.stringify([scope.workspaceId, scope.ownerMemberId, scope.projectId, scope.filePath]),
    'utf8',
  ).toString('base64url');
  return `project-file-${scoped}`;
}

export function commentFileSourceKey(projectId: string, sourceFileId: string): string {
  if (!projectId.trim() || !sourceFileId.trim()) {
    throw new Error('INVALID_ARGUMENT: projectId and sourceFileId are required');
  }
  return `comment-file-v1:${Buffer.from(projectId, 'utf8').toString('base64url')}:${sourceFileId}`;
}

export function verifiedShareUrl(rawUrl: unknown, projectId: string, slug: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
      return null;
    }
    const expectedPath = `/artifact/${encodeURIComponent(projectId)}/${encodeURIComponent(slug)}`;
    if (parsed.pathname !== expectedPath) {
      return null;
    }
    return `${parsed.origin}${expectedPath}`;
  } catch {
    return null;
  }
}

/**
 * Game shares are meant to be played, not reviewed: with `kind=game` the cloud
 * share viewer hides its comments UI and shows the product bar with one-click
 * Remix. Under OpenGame, also attach `product=opengame` and
 * `od_entry_source=opengame_share_play` for share-to-play attribution without
 * altering OpenMotion share URLs.
 */
export const SHARE_VIEWER_KIND_PARAM = 'kind';
export const SHARE_VIEWER_GAME_KIND = 'game';
export const SHARE_VIEWER_PRODUCT_PARAM = 'product';
export const SHARE_VIEWER_ENTRY_SOURCE_PARAM = 'od_entry_source';
export const SHARE_VIEWER_OPENGAME_ENTRY_SOURCE = 'opengame_share_play';

export function shareViewerUrlForTarget(
  kind: WebPublishTargetKind,
  url: string | null,
  product: ProductId = currentProductId(),
): string | null {
  if (!url || kind !== 'game') return url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.set(SHARE_VIEWER_KIND_PARAM, SHARE_VIEWER_GAME_KIND);
    if (product === 'opengame') {
      parsed.searchParams.set(SHARE_VIEWER_PRODUCT_PARAM, 'opengame');
      parsed.searchParams.set(SHARE_VIEWER_ENTRY_SOURCE_PARAM, SHARE_VIEWER_OPENGAME_ENTRY_SOURCE);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

export function parseShareStatsFromRecord(raw: unknown): WebPublishStats | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const nonNegInt = (val: unknown): number | null =>
    typeof val === 'number' && Number.isSafeInteger(val) && val >= 0 ? val : null;
  const nullableNonNegInt = (val: unknown): number | null | undefined => {
    if (val === null || val === undefined) return null;
    return nonNegInt(val) ?? undefined;
  };
  const plays = nonNegInt(obj.plays);
  const uniquePlayers = nonNegInt(obj.uniquePlayers);
  const last7dPlays = nonNegInt(obj.last7dPlays);
  const last7dUniquePlayers = nonNegInt(obj.last7dUniquePlayers);
  const errorCount = nonNegInt(obj.errorCount);
  const avgDurationSec = nullableNonNegInt(obj.avgDurationSec);
  const lastPlayedAt = nullableNonNegInt(obj.lastPlayedAt);
  const updatedAt = nullableNonNegInt(obj.updatedAt);
  const mobileRatio =
    obj.mobileRatio === null || obj.mobileRatio === undefined
      ? null
      : typeof obj.mobileRatio === 'number' && Number.isFinite(obj.mobileRatio) && obj.mobileRatio >= 0 && obj.mobileRatio <= 1
        ? obj.mobileRatio
        : undefined;
  if (
    plays === null
    || uniquePlayers === null
    || last7dPlays === null
    || last7dUniquePlayers === null
    || errorCount === null
    || avgDurationSec === undefined
    || mobileRatio === undefined
    || lastPlayedAt === undefined
    || updatedAt === undefined
  ) {
    return undefined;
  }
  return {
    plays,
    uniquePlayers,
    last7dPlays,
    last7dUniquePlayers,
    avgDurationSec,
    mobileRatio,
    errorCount,
    lastPlayedAt,
    updatedAt,
  };
}

export function parseShareLinkFromRecord(
  record: Record<string, unknown>,
  projectId: string,
  slug: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const candidates: unknown[] = [
    record.url,
    record.link && typeof record.link === 'object' ? (record.link as Record<string, unknown>).url : undefined,
  ];
  for (const candidate of candidates) {
    const verified = verifiedShareUrl(candidate, projectId, slug);
    if (verified) return verified;
  }
  const overrideOrigin = (env.OD_SHARE_VIEWER_URL || runtimeEnv.with(env).raw('cloudShareViewerOrigin'))?.trim();
  if (overrideOrigin && overrideOrigin.toLowerCase().startsWith('https://')) {
    try {
      const originUrl = new URL(overrideOrigin);
      if (originUrl.protocol === 'https:' && !originUrl.username && !originUrl.password) {
        return `${originUrl.origin}/artifact/${encodeURIComponent(projectId)}/${encodeURIComponent(slug)}`;
      }
    } catch {
      // Ignore invalid override origin.
    }
  }
  return null;
}

function selectTargetWorkspace(
  workspaces: OpenDesignWorkspaceInfo[],
  requestedWorkspaceId?: string,
): OpenDesignWorkspaceInfo {
  if (!workspaces.length) {
    throw new Error('DEPLOY_FAILED: No active OpenDesign workspace found for signed-in account');
  }
  if (requestedWorkspaceId?.trim()) {
    const exact = workspaces.find(w => w.workspaceId === requestedWorkspaceId.trim());
    if (!exact) {
      throw new Error(`INVALID_ARGUMENT: OpenDesign workspace "${requestedWorkspaceId}" not found for account`);
    }
    return exact;
  }
  return (
    workspaces.find(w => w.workspaceType === 'personal' && w.isDefault)
    ?? workspaces.find(w => w.workspaceType === 'personal')
    ?? workspaces[0]
  );
}

function normalizeStoredRecord(
  record: Partial<WebPublicationRecord>,
  fallbackKind: WebPublishTargetKind,
  fallbackId: string,
  fallbackFilePath?: string,
): WebPublicationRecord {
  const targetKind = record.targetKind ?? fallbackKind;
  const targetId = record.targetId ?? record.projectId ?? fallbackId;
  const cloudProjectId = record.cloudProjectId ?? cloudProjectIdFor(targetKind, targetId);
  const filePath = record.filePath ?? record.entryPath ?? fallbackFilePath ?? 'index.html';
  return {
    ...(record as WebPublicationRecord),
    schemaVersion: 1,
    targetKind,
    targetId,
    cloudProjectId,
    projectId: record.projectId ?? targetId,
    filePath,
    entryPath: record.entryPath ?? filePath,
  };
}

function fromLegacyCloudShareRecord(raw: LegacyCloudShareFile): StoredPublishFile | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind !== 'game-project' && raw.kind !== 'design-project') return null;
  const targetKind: WebPublishTargetKind = raw.kind === 'game-project' ? 'game' : 'design';
  const targetId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  if (!targetId) return null;

  const entryPath = normalizeEntryPath(raw.entryPath, 'index.html');
  const cloudProjectId = typeof raw.cloudProjectId === 'string' && raw.cloudProjectId.trim()
    ? raw.cloudProjectId.trim()
    : cloudProjectIdFor(targetKind, targetId);

  const reservations: Record<string, ShareReservation> = {};
  if (raw.slug && raw.sourceFileId && raw.sourceKey && raw.workspaceId && raw.ownerMemberId) {
    reservations[entryPath] = {
      slug: raw.slug,
      sourceFileId: raw.sourceFileId,
      sourceKey: raw.sourceKey,
      workspaceId: raw.workspaceId,
      ownerMemberId: raw.ownerMemberId,
      cloudProjectId,
    };
  }

  const publications: Record<string, WebPublicationRecord> = {};
  if (raw.status === 'active' || raw.status === 'stopped') {
    publications[entryPath] = {
      schemaVersion: 1,
      targetKind,
      targetId,
      cloudProjectId,
      projectId: targetId,
      filePath: entryPath,
      entryPath,
      name: raw.workspaceName || targetId,
      workspaceId: raw.workspaceId || '',
      workspaceName: raw.workspaceName,
      ownerMemberId: raw.ownerMemberId || '',
      resourceId: raw.resourceId || '',
      sourceFileId: raw.sourceFileId || '',
      sourceKey: raw.sourceKey || '',
      slug: raw.slug || '',
      version: raw.version ?? 1,
      versionId: raw.versionId || '',
      status: raw.status === 'stopped' ? 'stopped' : 'published',
      url: raw.url ?? null,
      publishedAt: raw.publishedAt ?? raw.updatedAt ?? Date.now(),
      updatedAt: raw.updatedAt ?? Date.now(),
      fileCount: 1,
      totalBytes: 0,
      contentFingerprint: raw.contentFingerprint,
      sourceRevision: '',
    };
  }

  return {
    schemaVersion: 1,
    reservations,
    publications,
  };
}

function webPublishStoreRoot(dataDirectory: string): string {
  return path.join(path.resolve(dataDirectory), 'web-publications');
}

function stateFilePath(dataDirectory: string, kind: WebPublishTargetKind, targetId: string): string {
  return path.join(webPublishStoreRoot(dataDirectory), `${storageKey(kind, targetId)}.json`);
}

function legacyCloudShareFilePath(dataDirectory: string, kind: WebPublishTargetKind, targetId: string): string | null {
  if (kind !== 'game' && kind !== 'design') return null;
  const legacyKind = kind === 'game' ? 'game-project' : 'design-project';
  const safeKey = Buffer.from(`${legacyKind}:${targetId}`, 'utf8').toString('base64url');
  return path.join(path.resolve(dataDirectory), 'cloud-shares', `${legacyKind}__${safeKey}.json`);
}

function parseStoredPublishFile(
  raw: Partial<StoredPublishFile>,
  kind: WebPublishTargetKind,
  targetId: string,
): StoredPublishFile {
  const mapSource =
    raw.publications && typeof raw.publications === 'object'
      ? raw.publications
      : raw.deployments && typeof raw.deployments === 'object'
        ? raw.deployments
        : {};
  const publications: Record<string, WebPublicationRecord> = {};
  for (const [entryKey, item] of Object.entries(mapSource)) {
    if (item && typeof item === 'object') {
      publications[entryKey] = normalizeStoredRecord(item, kind, targetId, entryKey);
    }
  }
  return {
    schemaVersion: 1,
    reservations: raw.reservations && typeof raw.reservations === 'object' ? { ...raw.reservations } : {},
    publications,
  };
}

async function readStoredPublishState(
  dataDirectory: string,
  kind: WebPublishTargetKind,
  targetId: string,
): Promise<StoredPublishFile> {
  const primary = stateFilePath(dataDirectory, kind, targetId);
  if (!existsSync(primary)) {
    if (kind === 'design') {
      const legacyDesign = legacyDesignStateFilePath(dataDirectory, targetId);
      if (legacyDesign && existsSync(legacyDesign)) {
        const raw = await jsonFile<Partial<StoredPublishFile>>(legacyDesign, {});
        return parseStoredPublishFile(raw, kind, targetId);
      }
    }
    const legacyCloud = legacyCloudShareFilePath(dataDirectory, kind, targetId);
    if (legacyCloud && existsSync(legacyCloud)) {
      const raw = await jsonFile<LegacyCloudShareFile>(legacyCloud, {});
      return fromLegacyCloudShareRecord(raw) ?? { schemaVersion: 1, reservations: {}, publications: {} };
    }
  }
  const raw = await jsonFile<Partial<StoredPublishFile>>(primary, {});
  return parseStoredPublishFile(raw, kind, targetId);
}

/**
 * Pick the active publication record for a target entry using the exact
 * precedence rules exposed by `WebPublishService.status()`.
 */
export function selectActivePublication(
  publicationsMap: Record<string, WebPublicationRecord>,
  targetEntry: string,
): { active: WebPublicationRecord | null; publications: WebPublicationRecord[] } {
  const publications = Object.values(publicationsMap).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const active =
    publications.find(item => item.filePath === targetEntry && item.status === 'published')
    ?? publications.find(item => item.status === 'published')
    ?? publications.find(item => item.filePath === targetEntry)
    ?? null;
  return { active, publications };
}

/**
 * Read cached play-count summary from the local web-publish store using the
 * same storage key, legacy fallback, and entry-selection rules as
 * `WebPublishService.status()`.
 */
export async function readCachedWebPublishShareStats(
  dataDirectory: string,
  kind: WebPublishTargetKind,
  targetId: string,
  entryPath = 'index.html',
): Promise<{ status: 'published' | 'stopped'; plays: number; uniquePlayers: number } | undefined> {
  let targetEntry: string;
  try {
    targetEntry = normalizeEntryPath(entryPath, 'index.html');
  } catch {
    targetEntry = 'index.html';
  }
  const state = await readStoredPublishState(dataDirectory, kind, targetId).catch(
    (): StoredPublishFile => ({ schemaVersion: 1, reservations: {}, publications: {} }),
  );
  const { active } = selectActivePublication(state.publications, targetEntry);
  if (!active || (active.status !== 'published' && active.status !== 'stopped')) {
    return undefined;
  }
  const plays = typeof active.stats?.plays === 'number' && Number.isSafeInteger(active.stats.plays) && active.stats.plays >= 0
    ? active.stats.plays
    : 0;
  const uniquePlayers = typeof active.stats?.uniquePlayers === 'number' && Number.isSafeInteger(active.stats.uniquePlayers) && active.stats.uniquePlayers >= 0
    ? active.stats.uniquePlayers
    : 0;
  return { status: active.status, plays, uniquePlayers };
}

export class WebPublishService {
  readonly dataDirectory: string;
  readonly storeRoot: string;
  readonly legacyDesignRoot: string;
  readonly legacyCloudShareRoot: string;
  private _account: WebPublishAccountClient;
  private hasExplicitAccount: boolean;
  private readonly approvedAccount = new AsyncLocalStorage<string>();

  constructor(dataDirectory: string, account?: WebPublishAccountClient) {
    this.dataDirectory = path.resolve(dataDirectory);
    this.storeRoot = webPublishStoreRoot(this.dataDirectory);
    this.legacyDesignRoot = path.join(this.dataDirectory, 'design-projects', 'deployments');
    this.legacyCloudShareRoot = path.join(this.dataDirectory, 'cloud-shares');
    this.hasExplicitAccount = Boolean(account);
    this._account = account ?? new OpenDesignAccount(this.dataDirectory);
  }

  get account(): WebPublishAccountClient {
    return this._account;
  }

  bindAccount(account: WebPublishAccountClient): void {
    if (!this.hasExplicitAccount) {
      this._account = account;
      this.hasExplicitAccount = true;
    }
  }

  private stateFile(kind: WebPublishTargetKind, targetId: string): string {
    return stateFilePath(this.dataDirectory, kind, targetId);
  }

  private shouldInjectWebSdk(
    target: Pick<WebPublishTarget, 'kind'> & Partial<Pick<WebPublishTarget, 'sourcePath' | 'virtualEntryHtml'>>,
  ): boolean {
    if (target.kind !== 'game' || target.virtualEntryHtml !== undefined) return false;
    if (!target.sourcePath) return false;
    const wrapperRoot = `${path.join(this.dataDirectory, 'web-publish-cache', 'games')}${path.sep}`;
    return !path.resolve(target.sourcePath).startsWith(wrapperRoot);
  }

  private lockFile(kind: WebPublishTargetKind, targetId: string): string {
    return path.join(this.storeRoot, `${storageKey(kind, targetId)}.lock`);
  }

  private operationLock(target: Pick<WebPublishTarget, 'kind' | 'id'>, filePath: string): string {
    const entry = createHash('sha256').update(filePath).digest('hex').slice(0, 16);
    return path.join(this.storeRoot, `${storageKey(target.kind, target.id)}-${entry}.operation.lock`);
  }

  private async readState(kind: WebPublishTargetKind, targetId: string): Promise<StoredPublishFile> {
    const state = await this.readStoredState(kind, targetId);
    if (kind !== 'game') return state;
    for (const record of Object.values(state.publications)) {
      record.url = shareViewerUrlForTarget(kind, record.url);
    }
    return state;
  }

  private async readStoredState(kind: WebPublishTargetKind, targetId: string): Promise<StoredPublishFile> {
    return readStoredPublishState(this.dataDirectory, kind, targetId);
  }

  private async saveState(kind: WebPublishTargetKind, targetId: string, state: StoredPublishFile): Promise<void> {
    await mkdir(this.storeRoot, { recursive: true, mode: 0o700 });
    await atomicJson(this.stateFile(kind, targetId), {
      schemaVersion: 1,
      reservations: state.reservations,
      publications: state.publications,
    });
  }

  private async verifyApprovedAccount() {
    const expectedIdentity = this.approvedAccount.getStore();
    if (expectedIdentity) {
      const session = await this.account.readLocalSessionState?.();
      if (!session?.signedIn || session.identity !== expectedIdentity) {
        throw Object.assign(new Error('The approved OpenDesign account changed. Request a new approval.'), { code: 'PUBLISH_ACCOUNT_CHANGED', applied: false });
      }
    }
    return expectedIdentity;
  }

  private async runVelaJson(
    args: string[],
    workspaceId: string,
  ): Promise<Record<string, unknown>> {
    const expectedIdentity = await this.verifyApprovedAccount();
    const stdout = await this.account.runWithEnv(
      args,
      {
        VELA_INVOCATION_SOURCE: 'open-design',
        ...(workspaceId ? { VELA_WORKSPACE_ID: workspaceId } : {}),
      },
      { timeoutMs: 120_000, expectedIdentity },
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new Error(`DEPLOY_FAILED: OpenDesign CLI returned non-JSON output for "${args.slice(0, 2).join(' ')}"`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`DEPLOY_FAILED: Unexpected OpenDesign CLI response for "${args.slice(0, 2).join(' ')}"`);
    }
    return parsed as Record<string, unknown>;
  }

  private async admitCommentFileReceipt(params: {
    cloudProjectId: string;
    workspaceId: string;
    ownerMemberId: string;
    resourceId: string;
    versionId: string;
    filePath: string;
    sourceFileId: string;
  }): Promise<void> {
    const parseCommentFiles = (raw: unknown): { revision: number; files: Array<Record<string, unknown>> } => {
      if (raw === undefined || raw === null) {
        return { revision: 0, files: [] };
      }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('DEPLOY_FAILED: Invalid OpenDesign comment-files catalog state');
      }
      const state = raw as Record<string, unknown>;
      if (
        state.schemaVersion !== 1
        || typeof state.revision !== 'number'
        || !Number.isSafeInteger(state.revision)
        || state.revision < 0
        || !Array.isArray(state.files)
      ) {
        throw new Error('DEPLOY_FAILED: Invalid OpenDesign comment-files catalog state');
      }
      return {
        revision: state.revision,
        files: state.files.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')),
      };
    };

    const readCatalog = async () => {
      const row = await this.runVelaJson(
        ['team-projects', 'get', params.cloudProjectId, '--json'],
        params.workspaceId,
      );
      const rootResourceId = typeof row.resourceId === 'string' ? row.resourceId.trim() : '';
      if (
        row.projectId !== params.cloudProjectId
        || row.workspaceId !== params.workspaceId
        || row.ownerMemberId !== params.ownerMemberId
        || !rootResourceId
      ) {
        throw new Error('DEPLOY_FAILED: OpenDesign project catalog ownership mismatch');
      }
      const metadata =
        row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {};
      const state = parseCommentFiles(metadata._commentFiles);
      return { rootResourceId, metadata, state };
    };

    const matches = (files: Array<Record<string, unknown>>) =>
      files.some(
        fact =>
          fact.sourceFileId === params.sourceFileId
          && fact.sourceFilePath === params.filePath
          && fact.entryPath === params.filePath
          && fact.resourceId === params.resourceId
          && fact.versionId === params.versionId
          && fact.retired === false,
      );

    const { rootResourceId, metadata, state } = await readCatalog();
    if (matches(state.files)) {
      return;
    }

    const mutation = {
      schemaVersion: 1,
      baseRevision: state.revision,
      resourceId: params.resourceId,
      versionId: params.versionId,
      files: [
        {
          sourceFilePath: params.filePath,
          entryPath: params.filePath,
          sourceFileId: params.sourceFileId,
          retired: false,
        },
      ],
    };

    let failure: unknown;
    try {
      const expectedIdentity = await this.verifyApprovedAccount();
      await this.account.runWithEnv(
        [
          'team-projects',
          'upsert',
          params.cloudProjectId,
          '--resource-id',
          rootResourceId,
          '--metadata-json',
          JSON.stringify({ ...metadata, _commentFiles: mutation }),
        ],
        {
          VELA_INVOCATION_SOURCE: 'open-design',
          VELA_WORKSPACE_ID: params.workspaceId,
        },
        { timeoutMs: 60_000, expectedIdentity },
      );
    } catch (error) {
      failure = error;
    }

    const admitted = await readCatalog();
    if (!matches(admitted.state.files)) {
      if (failure instanceof Error) {
        throw failure;
      }
      throw new Error('DEPLOY_FAILED: OpenDesign file receipt admission failed');
    }
  }

  async status(
    target: Pick<WebPublishTarget, 'kind' | 'id' | 'entryPath'>
      & Partial<Pick<WebPublishTarget, 'sourcePath' | 'title' | 'multiplayer' | 'virtualEntryHtml'>>,
    options: { filePath?: string; refresh?: boolean } = {},
  ): Promise<WebPublishStatusResponse> {
    const accountSignedIn = await this.account.isSignedIn();
    const accountSummary = this.account.summary ? await this.account.summary().catch(() => null) : null;
    const accountState: WebPublishAccountState =
      accountSummary?.state ?? (accountSignedIn ? 'signed-in' : 'signed-out');
    const accountEmail = accountSummary?.user?.email;

    const state = await this.readState(target.kind, target.id);
    const targetEntry = options.filePath
      ? normalizeEntryPath(options.filePath, target.entryPath)
      : normalizeEntryPath(target.entryPath, 'index.html');
    const defaultCloudProjectId = cloudProjectIdFor(target.kind, target.id);
    const { active: initialActive } = selectActivePublication(state.publications, targetEntry);

    let refreshFailed = false;
    let refreshError: string | undefined;

    if (options.refresh && accountSignedIn && initialActive) {
      const currentEntryKey =
        Object.entries(state.publications).find(
          ([key, item]) => item === initialActive || (key === initialActive.filePath && item.slug === initialActive.slug),
        )?.[0] ?? initialActive.filePath;
      try {
        const remoteProjectId = initialActive.cloudProjectId || defaultCloudProjectId;
        const remote = await this.runVelaJson(
          ['share', 'status', initialActive.slug, '--project-id', remoteProjectId, '--json'],
          initialActive.workspaceId,
        );
        if (remote.status === 'active' || remote.status === 'stopped') {
          const nextStatus = remote.status === 'stopped' ? 'stopped' : 'published';
          const refreshedUrl = shareViewerUrlForTarget(
            target.kind,
            parseShareLinkFromRecord(remote, remoteProjectId, initialActive.slug) ?? initialActive.url,
          );
          const refreshedStats = parseShareStatsFromRecord(remote.stats);
          await withProcessLock(this.lockFile(target.kind, target.id), async () => {
            const latest = await this.readState(target.kind, target.id);
            const entry = latest.publications[currentEntryKey] ?? latest.publications[initialActive.filePath];
            if (entry && entry.slug === initialActive.slug) {
              entry.status = nextStatus;
              entry.url = refreshedUrl;
              if (refreshedStats) {
                entry.stats = refreshedStats;
                entry.statsFetchedAt = Date.now();
              }
              entry.updatedAt = Date.now();
              await this.saveState(target.kind, target.id, latest);
            }
          });
        } else {
          refreshFailed = true;
          refreshError = 'Unexpected cloud share status response';
        }
      } catch (err) {
        // Non-fatal: preserve locally persisted status while flagging that live refresh failed.
        refreshFailed = true;
        refreshError = err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Could not refresh live share status';
      }
    }

    const updated = await this.readState(target.kind, target.id);
    const { active, publications } = selectActivePublication(updated.publications, targetEntry);

    let bundle: PublishBundle | null = null;
    if (target.sourcePath || target.virtualEntryHtml !== undefined) {
      bundle = await buildPublishBundle({
        dataDirectory: this.dataDirectory,
        kind: target.kind,
        targetId: target.id,
        sourcePath: target.sourcePath ?? '',
        entryPath: targetEntry,
        injectWebSdk: this.shouldInjectWebSdk(target),
        ...(target.virtualEntryHtml !== undefined ? { virtualEntryHtml: target.virtualEntryHtml } : {}),
      }).catch(() => null);
    }

    const freshness: WebPublishFreshness =
      !active || !active.contentFingerprint || !bundle
        ? 'unknown'
        : active.contentFingerprint === bundle.contentFingerprint
          ? 'fresh'
          : 'outdated';

    return {
      targetKind: target.kind,
      targetId: target.id,
      projectId: target.id,
      ...(target.title ? { title: target.title } : active?.name ? { title: active.name } : {}),
      entryPath: bundle?.entryPath ?? active?.entryPath ?? targetEntry,
      accountSignedIn,
      accountState,
      ...(accountEmail ? { accountEmail } : {}),
      freshness,
      fileCount: bundle?.fileCount ?? active?.fileCount ?? 0,
      totalBytes: bundle?.totalBytes ?? active?.totalBytes ?? 0,
      bundledAssetCount: bundle?.bundledAssetCount ?? active?.bundledAssetCount ?? 0,
      ...((bundle?.optimization ?? active?.optimization)
        ? { optimization: bundle?.optimization ?? active?.optimization }
        : {}),
      ...(target.multiplayer !== undefined
        ? { multiplayer: target.multiplayer }
        : active?.multiplayer !== undefined
          ? { multiplayer: active.multiplayer }
          : {}),
      publications,
      deployments: publications,
      active,
      ...(refreshFailed ? { refreshFailed: true, ...(refreshError ? { refreshError } : {}) } : {}),
    };
  }

  private publishBundle(target: WebPublishTarget, filePath: string) {
    return buildPublishBundle({
      dataDirectory: this.dataDirectory,
      kind: target.kind,
      targetId: target.id,
      sourcePath: target.sourcePath,
      entryPath: filePath,
      injectWebSdk: this.shouldInjectWebSdk(target),
      ...(target.virtualEntryHtml !== undefined ? { virtualEntryHtml: target.virtualEntryHtml } : {}),
    });
  }

  async publishSelection(target: WebPublishTarget, filePath?: string) {
    const selection = await this.publicationSelection(target, filePath);
    const bundle = await this.publishBundle(target, selection.filePath);
    return { ...selection, contentFingerprint: bundle.contentFingerprint };
  }

  async publish(target: WebPublishTarget, options: PublishOptions = {}) {
    const filePath = normalizeEntryPath(options.filePath, target.entryPath || 'index.html');
    const run = () => withProcessLock(this.operationLock(target, filePath), () => this.publishEntry(target, filePath, options));
    return options.authorization ? this.approvedAccount.run(options.authorization.identity, run) : run();
  }

  private async publishEntry(target: WebPublishTarget, filePath: string, options: PublishOptions): Promise<{
    publication: WebPublicationRecord;
    deployment: WebPublicationRecord;
    url: string | null;
    updated: boolean;
  }> {
    const mode: WebPublishMode = options.mode ?? 'publish';
    if (!['publish', 'resume', 'new_link'].includes(mode)) throw new Error('INVALID_ARGUMENT: Unknown publish mode');
    const defaultBrandName = currentProductId() === 'opengame' ? 'OpenGame Web' : 'OpenMotion Web';
    const displayName = (options.name || target.title || filePath).trim().slice(0, 120) || defaultBrandName;

    const existingState = await this.readState(target.kind, target.id);
    const existingPublication = existingState.publications[filePath];

    if (options.authorization && options.authorization.publicationDigest !== publicationDigest(existingPublication)) {
      throw new Error('DEPLOY_CONFLICT: The public link changed. Request a new approval.');
    }
    if (existingPublication?.status === 'stopped' && mode === 'publish') {
      throw new Error(
        'SHARE_STOPPED_RESUME_REQUIRED: Existing share link is stopped. Pass deployMode="resume" to reopen it or deployMode="new_link" to create a new link.',
      );
    }

    const existingProjectId = existingPublication?.cloudProjectId || cloudProjectIdFor(target.kind, target.id);
    const bundle = await this.publishBundle(target, filePath);
    if (options.authorization && options.authorization.contentFingerprint !== bundle.contentFingerprint) {
      throw new Error('DEPLOY_CONFLICT: The project content changed. Request a new approval.');
    }
    const expectedIdentity = await this.verifyApprovedAccount();
    const workspaces = await this.account.listWorkspaces(undefined, expectedIdentity);
    const workspace = selectTargetWorkspace(workspaces, options.workspaceId);

    const contentMatches =
      existingPublication?.contentFingerprint
        ? existingPublication.contentFingerprint === bundle.contentFingerprint
        : existingPublication?.sourceRevision === target.sourceRevision;

    // Fast path: resume an existing stopped share link when content hasn't changed.
    if (
      existingPublication
      && existingPublication.status === 'stopped'
      && mode === 'resume'
      && contentMatches
      && existingPublication.workspaceId === workspace.workspaceId
    ) {
      const resumedRecord = await this.runVelaJson(
        [
          'share',
          'resume-existing',
          existingPublication.slug,
          '--project-id',
          existingProjectId,
          '--source-file-path',
          filePath,
          '--json',
        ],
        workspace.workspaceId,
      );
      if (resumedRecord.status !== 'active') {
        throw new Error('DEPLOY_FAILED: OpenDesign could not resume the stopped share link');
      }
      const resumedUrl = shareViewerUrlForTarget(
        target.kind,
        parseShareLinkFromRecord(resumedRecord, existingProjectId, existingPublication.slug)
          ?? existingPublication.url,
      );
      const resumedPublication: WebPublicationRecord = {
        ...existingPublication,
        cloudProjectId: existingProjectId,
        status: 'published',
        url: resumedUrl,
        fileCount: bundle.fileCount,
        totalBytes: bundle.totalBytes,
        bundledAssetCount: bundle.bundledAssetCount,
        ...(bundle.optimization ? { optimization: bundle.optimization } : {}),
        contentFingerprint: bundle.contentFingerprint,
        ...(target.multiplayer !== undefined ? { multiplayer: target.multiplayer } : {}),
        updatedAt: Date.now(),
        publishedAt:
          typeof resumedRecord.publishedAt === 'number'
            ? resumedRecord.publishedAt
            : existingPublication.publishedAt,
      };
      await withProcessLock(this.lockFile(target.kind, target.id), async () => {
        const latest = await this.readState(target.kind, target.id);
        latest.publications[filePath] = resumedPublication;
        await this.saveState(target.kind, target.id, latest);
      });
      return {
        publication: resumedPublication,
        deployment: resumedPublication,
        url: resumedPublication.url,
        updated: true,
      };
    }

    // A cloud file path has one live file identity and that identity has one share
    // binding. A replacement uses a separate cloud project and keeps its reservation on retry.
    const rotating = mode === 'new_link' && Boolean(existingPublication);
    const reservation = await withProcessLock(this.lockFile(target.kind, target.id), async () => {
      const latest = await this.readState(target.kind, target.id);
      const matchesWorkspace = (record: Pick<ShareReservation, 'workspaceId' | 'ownerMemberId'>) =>
        record.workspaceId === workspace.workspaceId && record.ownerMemberId === workspace.workspaceMemberId;
      const current = latest.reservations[filePath];
      if (!rotating && existingPublication?.slug && existingPublication.sourceFileId
          && existingPublication.sourceKey && matchesWorkspace(existingPublication)) {
        const { slug, sourceFileId, sourceKey, workspaceId, ownerMemberId } = existingPublication;
        return { slug, sourceFileId, sourceKey, workspaceId, ownerMemberId, cloudProjectId: existingProjectId };
      }
      if (
        current && matchesWorkspace(current)
        && (rotating
          ? current.cloudProjectId && current.cloudProjectId !== existingProjectId && current.slug !== existingPublication?.slug
          : !current.cloudProjectId || current.cloudProjectId === existingProjectId)
      ) {
        return current;
      }
      const cloudProjectId = rotating ? randomUUID() : existingProjectId;
      const nextSourceFileId = randomUUID();
      const next: ShareReservation = {
        slug: randomUUID(),
        sourceFileId: nextSourceFileId,
        sourceKey: commentFileSourceKey(cloudProjectId, nextSourceFileId),
        workspaceId: workspace.workspaceId,
        ownerMemberId: workspace.workspaceMemberId,
        cloudProjectId,
      };
      latest.reservations[filePath] = next;
      await this.saveState(target.kind, target.id, latest);
      return next;
    });
    const cloudProjectId = reservation.cloudProjectId || existingProjectId;

    const resourceId = publicFileResourceIdFor({
      workspaceId: workspace.workspaceId,
      ownerMemberId: workspace.workspaceMemberId,
      projectId: cloudProjectId,
      filePath,
    });

    // 1. Register project & resource association under the pinned OpenDesign workspace.
    const ensured = await this.runVelaJson(
      ['team-projects', 'ensure-private', cloudProjectId],
      workspace.workspaceId,
    );
    if (ensured.projectId !== cloudProjectId) {
      throw new Error('DEPLOY_FAILED: OpenDesign workspace project verification mismatch');
    }

    const registered = await this.runVelaJson(
      ['team-projects', 'register-resource', cloudProjectId, resourceId],
      workspace.workspaceId,
    );
    if (registered.ok !== true) {
      throw new Error('DEPLOY_FAILED: Could not register project resource in OpenDesign workspace');
    }

    // 2. Stage bundled files (rewriting local media assets & internal URLs) & push content-addressed tree.
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'om-web-publish-'));
    try {
      await stagePublishFiles(tempDir, bundle.files);
      const uploadKey = createHash('sha256')
        .update(JSON.stringify([workspace.workspaceId, cloudProjectId, filePath, reservation.slug, bundle.contentFingerprint]))
        .digest('hex');

      const pushResult = await this.runVelaJson(
        [
          'resource',
          'push',
          'project',
          resourceId,
          tempDir,
          '--public-upload-key',
          uploadKey,
          '--metadata-json',
          JSON.stringify({
            source: 'open-design',
            product: currentProductId(),
            projectId: cloudProjectId,
            targetKind: target.kind,
            targetId: target.id,
            fileName: filePath,
          }),
          '--json',
        ],
        workspace.workspaceId,
      );
      const versionId = typeof pushResult.id === 'string' && pushResult.id.trim() ? pushResult.id.trim() : '';
      if (!versionId) {
        throw new Error('DEPLOY_FAILED: OpenDesign resource push did not return a version ID');
      }

      // 3. Admit the immutable file receipt into the project catalog before publishing.
      await this.admitCommentFileReceipt({
        cloudProjectId,
        workspaceId: workspace.workspaceId,
        ownerMemberId: workspace.workspaceMemberId,
        resourceId,
        versionId,
        filePath,
        sourceFileId: reservation.sourceFileId,
      });

      // If resuming a stopped share whose contents changed, resume the remote slug first.
      if (existingPublication?.status === 'stopped' && mode === 'resume') {
        await this.runVelaJson(
          [
            'share',
            'resume-existing',
            reservation.slug,
            '--project-id',
            cloudProjectId,
            '--source-file-path',
            filePath,
            '--json',
          ],
          workspace.workspaceId,
        ).catch(() => {});
      }

      // 4. Publish immutable version behind the reserved stable share slug.
      const publishResult = await this.runVelaJson(
        [
          'share',
          'publish',
          resourceId,
          '--project-id',
          cloudProjectId,
          '--source-file-path',
          filePath,
          '--slug',
          reservation.slug,
          '--source-key',
          reservation.sourceKey,
          '--entry-path',
          filePath,
          '--name',
          displayName,
          '--version-id',
          versionId,
          '--json',
        ],
        workspace.workspaceId,
      );

      if (publishResult.status !== 'published') {
        throw new Error('DEPLOY_FAILED: OpenDesign share publish did not confirm published status');
      }
      if (publishResult.slug !== reservation.slug) {
        throw new Error('DEPLOY_FAILED: OpenDesign share publish returned mismatched slug');
      }
      const snapshot = publishResult.snapshot as Record<string, unknown> | undefined;
      if (!snapshot || snapshot.versionId !== versionId) {
        throw new Error('DEPLOY_FAILED: OpenDesign share publish returned mismatched version snapshot');
      }

      const publishedVersion =
        typeof publishResult.version === 'number' && Number.isSafeInteger(publishResult.version)
          ? publishResult.version
          : (existingPublication?.version ?? 0) + 1;
      const publishedAt =
        typeof publishResult.publishedAt === 'number' && Number.isSafeInteger(publishResult.publishedAt)
          ? publishResult.publishedAt
          : Date.now();
      const shareUrl = shareViewerUrlForTarget(
        target.kind,
        parseShareLinkFromRecord(publishResult, cloudProjectId, reservation.slug),
      );

      if (rotating && !shareUrl) {
        throw new Error('DEPLOY_FAILED: OpenDesign did not return a valid URL for the new link');
      }
      if (rotating && existingPublication?.status === 'published') {
        await this.stopPublication(existingPublication, existingProjectId);
      }

      const wasExisting = Boolean(existingPublication && existingPublication.slug === reservation.slug);
      const record: WebPublicationRecord = {
        schemaVersion: 1,
        targetKind: target.kind,
        targetId: target.id,
        cloudProjectId,
        projectId: target.id,
        filePath,
        entryPath: filePath,
        name: displayName,
        workspaceId: workspace.workspaceId,
        workspaceName: workspace.workspaceName,
        ownerMemberId: workspace.workspaceMemberId,
        resourceId,
        sourceFileId: reservation.sourceFileId,
        sourceKey: reservation.sourceKey,
        slug: reservation.slug,
        version: publishedVersion,
        versionId,
        status: 'published',
        url: shareUrl,
        publishedAt,
        updatedAt: Date.now(),
        fileCount: bundle.fileCount,
        totalBytes: bundle.totalBytes,
        bundledAssetCount: bundle.bundledAssetCount,
        ...(bundle.optimization ? { optimization: bundle.optimization } : {}),
        contentFingerprint: bundle.contentFingerprint,
        ...(target.multiplayer !== undefined ? { multiplayer: target.multiplayer } : {}),
        sourceRevision: target.sourceRevision,
        ...(wasExisting && existingPublication?.stats ? { stats: existingPublication.stats } : {}),
        ...(wasExisting && existingPublication?.statsFetchedAt !== undefined
          ? { statsFetchedAt: existingPublication.statsFetchedAt }
          : {}),
      };
      await withProcessLock(this.lockFile(target.kind, target.id), async () => {
        const latest = await this.readState(target.kind, target.id);
        latest.publications[filePath] = record;
        await this.saveState(target.kind, target.id, latest);
      });

      return { publication: record, deployment: record, url: record.url, updated: wasExisting };
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async findStoredEntryPath(
    kind: WebPublishTargetKind,
    id: string,
    filePath?: string,
  ): Promise<string | undefined> {
    const state = await this.readState(kind, id);
    if (filePath) {
      const normalized = normalizeEntryPath(filePath, 'index.html');
      if (state.publications[normalized]) return normalized;
    }
    const records = Object.values(state.publications);
    const active = records.find(r => r.status === 'published');
    const chosen = active ?? records[0];
    return chosen?.filePath || chosen?.entryPath;
  }

  async publicationSelection(target: Pick<WebPublishTarget, 'kind' | 'id' | 'entryPath'>, filePath?: string) {
    const entry = normalizeEntryPath(filePath, target.entryPath || 'index.html');
    const publication = (await this.readState(target.kind, target.id)).publications[entry];
    return {
      filePath: entry,
      publication: publication?.url ?? undefined,
      digest: publicationDigest(publication),
    };
  }

  async unpublish(
    target: Pick<WebPublishTarget, 'kind' | 'id' | 'entryPath'>,
    options: { filePath?: string; authorization?: PublishAuthorization } = {},
  ): Promise<{ publication: WebPublicationRecord; deployment: WebPublicationRecord }> {
    const filePath = normalizeEntryPath(options.filePath, target.entryPath || 'index.html');
    const run = () => withProcessLock(this.operationLock(target, filePath), async () => {
      if (options.authorization) {
        const selection = await this.publicationSelection(target, filePath);
        if (selection.digest !== options.authorization.publicationDigest) {
          throw new Error('DEPLOY_CONFLICT: The public link changed. Request a new approval.');
        }
        await this.verifyApprovedAccount();
      }
      return this.unpublishEntry(target, filePath);
    });
    return options.authorization ? this.approvedAccount.run(options.authorization.identity, run) : run();
  }

  private async stopPublication(current: WebPublicationRecord, cloudProjectId: string) {
    const receipt = await this.runVelaJson(
      ['share', 'stop', current.slug, '--project-id', cloudProjectId, '--json'],
      current.workspaceId,
    );
    if (receipt.status !== 'stopped' || receipt.slug !== current.slug) {
      throw new Error('DEPLOY_FAILED: OpenDesign share stop confirmation failed');
    }
  }

  private async unpublishEntry(target: Pick<WebPublishTarget, 'kind' | 'id'>, filePath: string) {
    const state = await this.readState(target.kind, target.id);
    const current = state.publications[filePath];
    if (!current) {
      throw new Error(`NOT_FOUND: No live publication found for "${filePath}"`);
    }

    if (current.status === 'stopped') {
      return { publication: current, deployment: current };
    }

    const remoteProjectId = current.cloudProjectId || cloudProjectIdFor(target.kind, target.id);
    await this.stopPublication(current, remoteProjectId);

    const stopped: WebPublicationRecord = {
      ...current,
      status: 'stopped',
      updatedAt: Date.now(),
    };

    await withProcessLock(this.lockFile(target.kind, target.id), async () => {
      const latest = await this.readState(target.kind, target.id);
      latest.publications[filePath] = stopped;
      await this.saveState(target.kind, target.id, latest);
    });

    return { publication: stopped, deployment: stopped };
  }

  async listAll(): Promise<WebPublishListResponse> {
    const accountSignedIn = await this.account.isSignedIn();
    const collected = new Map<string, WebPublicationRecord>();

    const recordCandidate = (normalized: WebPublicationRecord) => {
      normalized.url = shareViewerUrlForTarget(normalized.targetKind, normalized.url);
      const key = `${normalized.targetKind}:${normalized.targetId}:${normalized.filePath}`;
      const prev = collected.get(key);
      if (!prev || normalized.updatedAt >= prev.updatedAt) {
        collected.set(key, normalized);
      }
    };

    const absorbDir = async (dir: string, defaultKind: WebPublishTargetKind) => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const raw = await jsonFile<Partial<StoredPublishFile>>(path.join(dir, entry.name), {});
        const mapSource =
          raw.publications && typeof raw.publications === 'object'
            ? raw.publications
            : raw.deployments && typeof raw.deployments === 'object'
              ? raw.deployments
              : {};
        const stem = entry.name.slice(0, -5);
        const sep = stem.indexOf('--');
        const inferredKind = sep > 0 ? (stem.slice(0, sep) as WebPublishTargetKind) : defaultKind;
        const inferredId = sep > 0 ? stem.slice(sep + 2) : stem;
        for (const item of Object.values(mapSource)) {
          if (!item || typeof item !== 'object') continue;
          recordCandidate(normalizeStoredRecord(item, inferredKind, inferredId));
        }
      }
    };

    const absorbLegacyCloudShares = async () => {
      const entries = await readdir(this.legacyCloudShareRoot, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const raw = await jsonFile<LegacyCloudShareFile>(path.join(this.legacyCloudShareRoot, entry.name), {});
        const converted = fromLegacyCloudShareRecord(raw);
        if (!converted) continue;
        for (const pub of Object.values(converted.publications)) {
          recordCandidate(pub);
        }
      }
    };

    await absorbDir(this.legacyDesignRoot, 'design');
    await absorbLegacyCloudShares();
    await absorbDir(this.storeRoot, 'html');

    const publications = [...collected.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    return { accountSignedIn, publications };
  }
}

const publishServices = new Map<string, WebPublishService>();

export function webPublishFor(
  dataDirectory: string,
  account?: WebPublishAccountClient,
): WebPublishService {
  const key = path.resolve(dataDirectory);
  let instance = publishServices.get(key);
  if (!instance) {
    instance = new WebPublishService(key, account);
    publishServices.set(key, instance);
  } else if (account) {
    instance.bindAccount(account);
  }
  return instance;
}

export function closeWebPublishFor(dataDirectory: string): void {
  publishServices.delete(path.resolve(dataDirectory));
}
