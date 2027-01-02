import { createHash, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import { brandWebsite, publicBrandAddress } from '../../gateway/brand-network.ts';
import { MAX_ASSET_BYTES } from '../../shared/asset-limits.ts';
import type { AssetListInput, AssetReference, AssetVersion, LibraryAsset } from '../../shared/asset-library.ts';
import { classifyAudioKind, isAudioKind } from '../../shared/audio-kind.ts';
import { openDesignModelLabel } from '../../shared/opendesign-models.ts';
import {
  computeProjectRevision,
  isSha256Hex,
  projectPath,
  validateStableRequestId,
  type SourceFile,
} from '../../shared/project-validation.ts';
import {
  canManageWorkspaceResourceVisibility,
  canReadWorkspaceResource,
  canWriteWorkspaceResource,
  isResourceVisibility,
  resolveVisibilityForWorkspace,
  type ResourceVisibility,
} from '../auth/resource-visibility.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { ProjectEvent } from '../contracts/events.ts';
import type { BlobMetadata, MultipartPartInfo, StoragePort } from '../contracts/storage.ts';
import { applyWorkspaceBlobRefDeltas, type BlobRefDelta } from '../db/cas.ts';
import type { Database, DbTransaction } from '../db/client.ts';
import { createLibraryQuotaGuard, settleLibraryCopyReservation, type LibraryQuotaGuard } from './library-quota-ledger.ts';
import { requireUuid, validateMimeType, validateSafeFilename } from './asset-library-validation.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { workspaces } from '../db/schema/auth.ts';
import {
  assets,
  assetVersions,
  libraryShelfTombstones,
  uploadTickets,
  workspaceBlobs,
  type AssetModality,
  type UploadTicketPurpose,
  type UploadTicketState,
} from '../db/schema/blobs-assets.ts';
import { idempotencyReceipts, jobs } from '../db/schema/jobs.ts';
import {
  projectFiles,
  projectVersionFiles,
  projectVersions,
} from '../db/schema/project-files.ts';
import { projects } from '../db/schema/projects.ts';
import { libraryCopyName } from '../contracts/jobs.ts';
import { buildShelfIndexJobId, type QueueService } from '../infra/queues.ts';
import { projectChannel, type RedisEventBus } from '../infra/redis.ts';
import {
  assertTenantScopedKey,
  assetReadPreviewPrefix,
  thumbnailKey,
  uploadLicenseStagingKey,
  uploadStagingKey,
  workspaceBlobKey,
} from '../infra/storage.ts';
import { loadProjectOrThrow } from './project-files-service.ts';
import {
  SHELF_MAX_FILE_BYTES,
  libraryFileGone,
  libraryFilePath,
  movableVersionColumns,
  moveVersionToShelf,
  versionLocation,
  type LibraryFileLocation,
  type LibraryFileStore,
} from './shelf-asset-store.ts';
import {
  commitProjectVersionAndHistory,
  resolveProjectHistoryActor,
} from './project-snapshot.ts';
import {
  INLINE_THUMBNAIL_TIMEOUT_SECONDS,
  isInlineThumbnailEligible,
  matchesIfNoneMatch,
  MAX_INLINE_THUMBNAIL_CONCURRENCY,
  MAX_INLINE_THUMBNAIL_INPUT_PIXELS,
  MAX_INLINE_THUMBNAIL_SOURCE_BYTES,
  MAX_INLINE_THUMBNAIL_WAITERS,
  renderImageThumbnailBuffer,
  thumbnailContentTypeForSpec,
  thumbnailEtag,
  thumbnailFormatForSpec,
  thumbnailWidthForSpec,
} from './image-thumbnail.ts';

export const MAX_FONT_LICENSE_BYTES = 131_072; // 128 KiB per Spike 2 §3.2.5
export const DEFAULT_UPLOAD_TICKET_TTL_SEC = 900;
export const MULTIPART_MIN_PART_BYTES = 5 * 1024 * 1024; // 5 MiB S3 protocol minimum
export const MULTIPART_DEFAULT_PART_BYTES = 8 * 1024 * 1024; // 8 MiB default chunk
export const MULTIPART_MAX_PART_BYTES = 64 * 1024 * 1024;
export const MULTIPART_MAX_PARTS_PER_SIGN_BATCH = 32;
const ASSET_MODALITY_SET: ReadonlySet<string> = new Set(['image', 'video', 'audio']);
function isCloudAssetModality(value: string): value is AssetModality {
  return ASSET_MODALITY_SET.has(value);
}
const UPLOAD_PURPOSE_SET: ReadonlySet<string> = new Set(['library_asset', 'project_asset', 'project_archive']);

export interface AssetLibraryServiceDeps {
  readonly db: Database;
  readonly storage: StoragePort;
  readonly queues: Pick<QueueService, 'enqueueMediaIngest'> & Partial<Pick<QueueService, 'shelfIndexState' | 'shelfIndexPayload'>>;
  readonly eventBus?: Pick<RedisEventBus, 'publish'>;
  readonly presignPutTtlSec?: number;
  /** Shelf store of library files; versions without a Shelf location are read from S3. */
  readonly library?: LibraryFileStore | null;
  /** Library storage quota gate (OPEND-8106); defaults to an observe-only guard. */
  readonly libraryQuota?: LibraryQuotaGuard;
}

export interface CreateUploadTicketInput {
  purpose?: UploadTicketPurpose;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  expectedModality?: AssetModality;
  expectedSha256?: string;
  allowInstantCommit?: boolean;
  multipart?: boolean;
  partSize?: number;
  targetProjectId?: string;
  targetAssetId?: string;
  targetPath?: string;
  requestId?: string;
  licenseFilename?: string;
  licenseBytes?: number;
}

export interface UploadTicketResponse {
  ticketId: string;
  uploadId: string;
  purpose: UploadTicketPurpose;
  s3StagingKey: string;
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
  maxBytes: number;
  mode?: 'single' | 'multipart';
  partSize?: number;
  totalParts?: number;
  instantCommitted?: boolean;
  projectPath?: string;
  sha256?: string;
  licenseUpload?: {
    s3StagingKey: string;
    filename: string;
    uploadUrl: string;
    method: 'PUT';
    headers: Record<string, string>;
    maxBytes: number;
  };
}

export interface PrepareMultipartPartsResponse {
  uploadId: string;
  partSize: number;
  totalParts: number;
  expiresAt: string;
  uploadedParts: MultipartPartInfo[];
  urls: Array<{
    partNumber: number;
    uploadUrl: string;
    sizeBytes: number;
  }>;
}

export interface CompleteMultipartTicketResponse {
  uploadId: string;
  completed: boolean;
  partsCount: number;
}

export interface ConfirmUploadTicketInput {
  mcpImage?: boolean;
  name?: string;
  parentVersionId?: string;
  requestId?: string;
  expectedSha256?: string;
}

export interface ConfirmUploadTicketResponse {
  ticketId: string;
  jobId: string | null;
  state: UploadTicketState | 'queued';
  replayed: boolean;
  result?: Record<string, unknown> | null;
}

export interface ImportPublicUrlInput {
  url: string;
  name: string;
  requestId: string;
  targetProjectId?: string;
  targetAssetId?: string;
  parentVersionId?: string;
  itemId?: string;
  expectedModality?: AssetModality;
}

export interface ImportPublicUrlResponse {
  jobId: string;
  state: string;
  url: string;
  replayed: boolean;
}

export interface AssetUpdatePatch {
  name?: string;
  trashed?: boolean;
  currentVersionId?: string;
  visibility?: ResourceVisibility;
}

export interface AssetFileMetadata {
  downloadTitle?: string;
  assetId: string;
  versionId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  etag: string;
  s3Key: string;
  metadata: BlobMetadata | null;
  /** Where the file is in Shelf; absent for versions still in the S3 blob store. */
  location?: LibraryFileLocation;
}

type ResolvedAssetReference = AssetFileMetadata & AssetReference & { modality: AssetModality };

/** An opened library file: the bytes to send (all, or the requested range) and the headers that describe them. */
export interface OpenedAssetFile {
  metadata: AssetFileMetadata;
  status: 200 | 206 | 304;
  contentLength: number;
  contentRange?: string;
  body: AsyncIterable<Uint8Array>;
}

/** A game file to index into the library (OPEND-6234). */
export interface ShelfIndexFile {
  path: string;
  etag: string;
  size: number;
}

export type ShelfIndexReceipt =
  | { path: string; status: 'confirmed'; assetId: string; versionId: string }
  | { path: string; status: 'pending'; jobId: string }
  | { path: string; status: 'failed'; reason: 'invalid_media' | 'version_unavailable' | 'worker_failed' | 'not_media' | 'deleted' };

/** The media extensions a game or attachment file must have to enter the library. */
const INDEXABLE_MEDIA = /\.(png|jpe?g|webp|gif|avif|mp4|mov|m4v|webm|mkv|mp3|wav|m4a|aac|ogg|opus|flac)$/i;

/** Parses one `bytes=start-end` / `bytes=start-` / `bytes=-suffix` range against `size`; null for a full read. */
export function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (suffix === 0) throw rangeNotSatisfiable(size);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) throw rangeNotSatisfiable(size);
  return { start, end };
}

function rangeNotSatisfiable(size: number): CloudError {
  return new CloudError('INVALID_ARGUMENT', 'Requested range is not satisfiable', {
    status: 416,
    details: { contentRange: `bytes */${size}` },
  });
}

/**
 * Reads the first piece before the response starts, so a file that is gone or unreadable becomes an error status
 * instead of a 200 whose body breaks off.
 */
async function startedChunks(body: AsyncIterable<Uint8Array>): Promise<AsyncIterable<Uint8Array>> {
  const iterator = body[Symbol.asyncIterator]();
  const first = await iterator.next();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    void iterator.return?.().catch(() => {
      // fail-open: ignore upstream iterator teardown error after stream close.
    });
  };
  return Object.assign(
    {
      async *[Symbol.asyncIterator]() {
        try {
          if (first.done) return;
          yield first.value;
          for (let next = await iterator.next(); !next.done; next = await iterator.next()) yield next.value;
        } finally {
          close();
        }
      },
    },
    { destroy: close },
  );
}

function nodeStreamChunks(stream: AsyncIterable<unknown>): AsyncIterable<Uint8Array> {
  const close = () => {
    const maybeReadable = stream as { destroy?: () => void };
    if (typeof maybeReadable.destroy === 'function') {
      maybeReadable.destroy();
    }
  };
  return Object.assign(
    {
      async *[Symbol.asyncIterator]() {
        try {
          for await (const chunk of stream) yield chunk instanceof Uint8Array ? chunk : Buffer.from(String(chunk));
        } finally {
          close();
        }
      },
    },
    { destroy: close },
  );
}

const EMPTY_CHUNKS: AsyncIterable<Uint8Array> = {
  async *[Symbol.asyncIterator]() {},
};

function singleBufferChunks(buffer: Buffer): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator]() {
      yield buffer;
    },
  };
}

class AssetByteLimitExceeded extends Error {}

async function collectChunksBounded(body: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new AssetByteLimitExceeded();
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

function isMissingStorageObjectError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if (isCloudError(error) && error.status === 404) return true;
  const err = error as { name?: string; Code?: string; message?: string; $metadata?: { httpStatusCode?: number } };
  if (
    err.name === 'NoSuchKey' ||
    err.name === 'NotFound' ||
    err.name === 'NoSuchBucket' ||
    err.Code === 'NoSuchKey' ||
    err.Code === 'NoSuchBucket' ||
    err.$metadata?.httpStatusCode === 404
  ) {
    return true;
  }
  return typeof err.message === 'string' && /NoSuchKey|NotFound|not found|Missing key/i.test(err.message);
}

function sha256Json(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const MEDIA_FILENAME_QUERY_RE = /\S.*\.(png|jpe?g|webp|gif|avif|svg|mp4|mov|webm|mkv|m4v|ogv|mp3|wav|m4a|aac|ogg|oga|opus|flac|glb|gltf)$/i;
const SYNTHETIC_STORAGE_FILENAME_RE = /^media\.[a-z0-9]+$/i;

function normalizeAssetSearchText(value: string): string {
  return value.trim().normalize('NFC').toLowerCase();
}

function matchesModelLabel(model: string | null, needle: string): boolean {
  if (!model) return false;
  const modelId = model.slice(model.indexOf(':') + 1).trim().toLowerCase();
  const label = openDesignModelLabel(modelId);
  return typeof label === 'string' && normalizeAssetSearchText(label).replace(/\s+/g, '') === needle;
}

function searchableVersionFilename(
  row: Pick<LibraryVersionRow, 'assetId' | 'id' | 'source' | 'filename' | 'shelfPath'>,
): string | undefined {
  if (!row.filename) return undefined;
  if (row.source === 'game') return row.filename;
  if (!SYNTHETIC_STORAGE_FILENAME_RE.test(row.filename)) return row.filename;
  // Library uploads/generations store synthetic `media.<ext>` in S3 (no shelfPath) or at
  // `<assetId>/<versionId>/media.<ext>`, whereas Shelf-indexed chat attachments keep the real user basename.
  if (row.shelfPath && row.shelfPath !== libraryFilePath(row.assetId, row.id, row.filename)) {
    return row.filename;
  }
  return undefined;
}

function matchesExactAssetFilename(
  asset: LibraryAsset,
  versionRows: readonly LibraryVersionRow[],
  normalizedNeedle: string,
): boolean {
  if (normalizeAssetSearchText(asset.name) === normalizedNeedle) return true;
  for (const row of versionRows) {
    if (row.displayName && normalizeAssetSearchText(row.displayName) === normalizedNeedle) return true;
    const filename = searchableVersionFilename(row);
    if (filename && normalizeAssetSearchText(filename) === normalizedNeedle) return true;
  }
  return false;
}

function validateAssetName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200 || /[\x00-\x1f]/.test(value)) {
    throw new CloudError('INVALID_ARGUMENT', 'Asset name must contain 1-200 printable characters', {
      status: 400,
      applied: false,
    });
  }
  return value.trim();
}

/**
 * Hardened public IPv4/IPv6 check layered atop `gateway/brand-network.ts` (`publicBrandAddress`),
 * additionally rejecting RFC 5737 TEST-NET-2/3, 6to4 relay (192.88.99.0/24), and IPv4-mapped IPv6.
 */
export function isHardenedPublicIp(address: string): boolean {
  const normalized = address.trim().toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (isIP(mapped) === 4) return isHardenedPublicIp(mapped);
    return false;
  }
  if (!publicBrandAddress(normalized)) return false;
  if (isIP(normalized) === 4) {
    const [a, b, c] = normalized.split('.').map(Number);
    // Reject TEST-NET-2 (198.51.100.0/24), TEST-NET-3 (203.0.113.0/24), 6to4 relay (192.88.99.0/24).
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a === 192 && b === 88 && c === 99) return false;
  }
  return true;
}

/**
 * Validate a user-supplied public HTTPS URL using `gateway/brand-network.ts` SSRF checks
 * plus cloud cluster-internal hostname and RFC 5737 / IPv4-mapped IPv6 guards.
 */
export function validatePublicImportUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) {
    throw new CloudError('SSRF_BLOCKED', 'A public HTTPS URL is required', { status: 400, applied: false });
  }
  const trimmed = raw.trim();
  // Explicitly reject non-HTTPS schemes before brandWebsite could prepend https:// to bare strings.
  if (!trimmed.toLowerCase().startsWith('https://')) {
    throw new CloudError('SSRF_BLOCKED', 'Only public HTTPS URLs are permitted', { status: 400, applied: false });
  }
  let normalized: string;
  try {
    normalized = brandWebsite(trimmed);
  } catch (error) {
    throw new CloudError(
      'SSRF_BLOCKED',
      error instanceof Error ? error.message : 'URL rejected by SSRF guard',
      { status: 400, applied: false },
    );
  }

  const parsed = new URL(normalized);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.svc.cluster.local') ||
    hostname.endsWith('.cluster.local') ||
    !hostname.includes('.') ||
    (isIP(hostname) !== 0 && !isHardenedPublicIp(hostname))
  ) {
    throw new CloudError('SSRF_BLOCKED', 'URL targets a private, loopback, or internal host', {
      status: 400,
      applied: false,
    });
  }
  return normalized;
}

type LibraryVersionRow = typeof assetVersions.$inferSelect & {
  generationMode: string | null;
  /** For `render` versions: the export the video came from, its project's title and the rendered version number. */
  exportJobId?: string | null;
  sourceProjectTitle?: string | null;
  sourceProjectVersionNumber?: number | null;
};

/**
 * Remembers deleted versions that point at Shelf files, so indexing does not bring a deleted game asset back until
 * the game changes the file.
 */
async function recordShelfTombstones(
  tx: Pick<Database, 'insert'>,
  workspaceId: string,
  rows: readonly { shelfProjectId: string | null; shelfPath: string | null; shelfEtag: string | null }[],
): Promise<void> {
  const deletedAt = new Date();
  for (const row of rows) {
    if (!row.shelfProjectId || !row.shelfPath || !row.shelfEtag) continue;
    await tx
      .insert(libraryShelfTombstones)
      .values(asInsert(libraryShelfTombstones, {
        workspaceId,
        shelfProjectId: row.shelfProjectId,
        shelfPath: row.shelfPath,
        shelfEtag: row.shelfEtag,
        deletedAt,
      }))
      .onConflictDoUpdate({
        target: [libraryShelfTombstones.workspaceId, libraryShelfTombstones.shelfProjectId, libraryShelfTombstones.shelfPath],
        set: asUpdate(libraryShelfTombstones, { shelfEtag: row.shelfEtag, deletedAt }),
      });
  }
}

function toAssetVersionDto(row: LibraryVersionRow, modality: AssetModality): AssetVersion {
  return {
    id: row.id,
    createdAt: row.createdAt.getTime(),
    source: row.source,
    ...(modality === 'audio' ? { audioKind: classifyAudioKind(row.model ?? undefined, row.generationMode ?? undefined, row.source) } : {}),
    filename: row.filename,
    ...(row.displayName ? { name: row.displayName } : {}),
    ...(row.sourceGameId ? { game: { id: row.sourceGameId, title: row.sourceGameTitle ?? row.sourceGameId } } : {}),
    ...(row.sourceProjectId && row.sourceProjectVersionId
      ? {
          project: {
            id: row.sourceProjectId,
            versionId: row.sourceProjectVersionId,
            ...(row.exportJobId ? { exportJobId: row.exportJobId } : {}),
            ...(row.sourceProjectTitle ? { title: row.sourceProjectTitle } : {}),
            ...(typeof row.sourceProjectVersionNumber === 'number' ? { versionNumber: row.sourceProjectVersionNumber } : {}),
          },
        }
      : {}),
    mimeType: row.mimeType,
    bytes: Number(row.sizeBytes),
    sha256: row.sha256,
    ...(row.width !== null && row.width !== undefined ? { width: row.width } : {}),
    ...(row.height !== null && row.height !== undefined ? { height: row.height } : {}),
    ...(row.durationSec !== null && row.durationSec !== undefined ? { duration: row.durationSec } : {}),
    ...(row.prompt !== null && row.prompt !== undefined ? { prompt: row.prompt } : {}),
    ...(row.model !== null && row.model !== undefined ? { model: row.model } : {}),
    ...(row.parameters ? { parameters: row.parameters } : {}),
    references: Array.isArray(row.references) ? row.references : [],
    ...(row.parentVersionId ? { parentVersionId: row.parentVersionId } : {}),
    ...(row.jobId ? { jobId: row.jobId } : {}),
    ...(row.requestId ? { requestId: row.requestId } : {}),
    ...(row.requestHash ? { requestHash: row.requestHash } : {}),
    ...(row.providerResult ? { result: row.providerResult } : {}),
  };
}

function toLibraryAssetDto(
  assetRow: typeof assets.$inferSelect,
  versionRows: readonly LibraryVersionRow[],
): LibraryAsset {
  const sortedVersions = [...versionRows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const currentVersionId = assetRow.currentVersionId ?? sortedVersions.at(-1)?.id ?? '';
  return {
    id: assetRow.id,
    name: assetRow.name,
    modality: assetRow.modality,
    createdAt: assetRow.createdAt.getTime(),
    updatedAt: assetRow.updatedAt.getTime(),
    currentVersionId,
    versions: sortedVersions.map(row => toAssetVersionDto(row, assetRow.modality)),
    visibility: assetRow.visibility ?? 'team',
    ownerUserId: assetRow.ownerUserId ?? null,
    ...(assetRow.trashedAt ? { trashedAt: assetRow.trashedAt.getTime() } : {}),
  };
}


/** Serialize generated-file commits with the scan that skips already indexed content.
 * Otherwise a scan can skip a reverted file while an older job is about to replace it. */
export async function lockChatOutputs(tx: DbTransaction, workspaceId: string, projectId: string): Promise<void> {
  const key = `chat-outputs:${workspaceId}:${projectId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

export class AssetLibraryService {
  private readonly db: Database;
  private readonly storage: StoragePort;
  private readonly queues: AssetLibraryServiceDeps['queues'];
  private readonly eventBus?: Pick<RedisEventBus, 'publish'>;
  private readonly presignPutTtlSec: number;
  private readonly library: LibraryFileStore | null;
  readonly libraryQuota: LibraryQuotaGuard;
  private readonly inflightThumbnails = new Map<
    string,
    Promise<{ rendered: Buffer | null; sourceBytes?: Buffer } | null>
  >();
  private activeInlineThumbnails = 0;
  private readonly inlineThumbnailWaiters: Array<() => void> = [];

  constructor(deps: AssetLibraryServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
    this.queues = deps.queues;
    this.eventBus = deps.eventBus;
    this.presignPutTtlSec = deps.presignPutTtlSec ?? DEFAULT_UPLOAD_TICKET_TTL_SEC;
    this.library = deps.library ?? null;
    this.libraryQuota = deps.libraryQuota ?? createLibraryQuotaGuard({ db: deps.db });
  }

  /**
   * Issue a presigned S3 PUT upload ticket (including optional companion font license staging key).
   */
  async createUploadTicket(ctx: AuthContext, input: CreateUploadTicketInput): Promise<UploadTicketResponse> {
    const purpose: UploadTicketPurpose = input.purpose ?? 'library_asset';
    if (!UPLOAD_PURPOSE_SET.has(purpose)) {
      throw new CloudError('INVALID_ARGUMENT', `Invalid upload purpose: ${String(purpose)}`, { status: 400 });
    }
    const filename = validateSafeFilename(input.filename, 'filename');
    const mimeType = validateMimeType(input.mimeType);
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > MAX_ASSET_BYTES) {
      throw new CloudError(
        'INVALID_ARGUMENT',
        `Upload sizeBytes must be between 1 and ${MAX_ASSET_BYTES} bytes`,
        { status: 400 },
      );
    }
    if (input.expectedModality !== undefined && !ASSET_MODALITY_SET.has(input.expectedModality)) {
      throw new CloudError('INVALID_ARGUMENT', `Invalid expectedModality: ${String(input.expectedModality)}`, {
        status: 400,
      });
    }
    if (input.expectedSha256 !== undefined && !isSha256Hex(input.expectedSha256)) {
      throw new CloudError('INVALID_ARGUMENT', 'expectedSha256 must be a 64-character lowercase hex digest', {
        status: 400,
      });
    }
    if (input.requestId !== undefined) {
      validateStableRequestId(input.requestId);
    }

    let validatedTargetPath: string | null = null;
    if (input.targetPath !== undefined) {
      try {
        validatedTargetPath = projectPath(input.targetPath);
      } catch (error) {
        throw new CloudError(
          'INVALID_PATH',
          error instanceof Error ? error.message : 'Invalid targetPath',
          { status: 400 },
        );
      }
    }

    let targetProjectId: string | null = null;
    if (input.targetProjectId !== undefined) {
      targetProjectId = requireUuid(input.targetProjectId, 'targetProjectId');
      await loadProjectOrThrow(this.db, ctx.workspaceId, targetProjectId, {
        allowTrashed: false,
        auth: ctx,
        requireWrite: true,
      });
    }

    let targetAssetId: string | null = null;
    if (input.targetAssetId !== undefined) {
      targetAssetId = requireUuid(input.targetAssetId, 'targetAssetId', 'ASSET_NOT_FOUND');
      const assetRows = await this.db
        .select({
          id: assets.id,
          workspaceId: assets.workspaceId,
          ownerUserId: assets.ownerUserId,
          visibility: assets.visibility,
          trashed: assets.trashed,
        })
        .from(assets)
        .where(and(eq(assets.id, targetAssetId), eq(assets.workspaceId, ctx.workspaceId)))
        .limit(1);
      if (assetRows.length === 0 || !canReadWorkspaceResource(ctx, assetRows[0])) {
        throw new CloudError('ASSET_NOT_FOUND', 'Target asset was not found in this workspace', { status: 404 });
      }
      if (!canWriteWorkspaceResource(ctx, assetRows[0])) {
        throw new CloudError('FORBIDDEN', 'Only the asset owner can upload a new version to this asset.', {
          status: 403,
        });
      }
      if (assetRows[0].trashed) {
        throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Restore this asset before adding a new version', {
          status: 400,
        });
      }
    }

    let licenseFilename: string | null = null;
    let licenseMaxBytes: number | null = null;
    const hasLicense = input.licenseFilename !== undefined || input.licenseBytes !== undefined;
    if (hasLicense) {
      licenseFilename = validateSafeFilename(input.licenseFilename, 'licenseFilename');
      const bytes = input.licenseBytes;
      if (bytes === undefined || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_FONT_LICENSE_BYTES) {
        throw new CloudError(
          'INVALID_ARGUMENT',
          `licenseBytes must be between 1 and ${MAX_FONT_LICENSE_BYTES} bytes`,
          { status: 400 },
        );
      }
      licenseMaxBytes = bytes;
    }

    const uploadId = randomUUID();
    const enforceProjectQuota = purpose === 'project_asset' && this.libraryQuota.settings.hardBlockEnabled;
    const gateUpload = (contentType: string, instantCommit: boolean) =>
      this.libraryQuota.gateUpload(ctx, uploadId, { purpose, mimeType: contentType, sizeBytes: input.sizeBytes, instantCommit });
    const releaseProjectHold = async () => {
      if (!enforceProjectQuota) return;
      // Cleanup must preserve the ticket error or the already committed project file.
      await settleLibraryCopyReservation(this.db, ctx.workspaceId, uploadId, 'released').catch(() => {});
    };
    if (!enforceProjectQuota) await gateUpload(mimeType, input.allowInstantCommit === true);
    const s3StagingKey = uploadStagingKey(ctx.workspaceId, uploadId);
    const licenseS3StagingKey = hasLicense ? uploadLicenseStagingKey(ctx.workspaceId, uploadId) : null;
    const expiresAt = new Date(Date.now() + this.presignPutTtlSec * 1000);

    // Same-workspace CAS instant commit ("秒传"): strictly tenant-scoped inside `ctx.workspaceId`,
    // verified against PG `workspace_blobs(active)` + S3 `headObject`, AND in team workspaces
    // gated so a teammate who only knows the sha256/size of another member's private asset cannot
    // instant-reuse that private blob (OPEND-8266 review #06).
    if (
      input.allowInstantCommit === true &&
      input.expectedSha256 &&
      purpose === 'project_asset' &&
      targetProjectId &&
      validatedTargetPath &&
      !hasLicense
    ) {
      const existingBlobs = await this.db
        .select()
        .from(workspaceBlobs)
        .where(
          and(
            eq(workspaceBlobs.workspaceId, ctx.workspaceId),
            eq(workspaceBlobs.sha256, input.expectedSha256),
          ),
        )
        .limit(1);
      const blob = existingBlobs[0];
      let callerCanReuseBlob = Boolean(blob && blob.gcState === 'active' && Number(blob.sizeBytes) === input.sizeBytes);
      if (callerCanReuseBlob && blob && ctx.workspaceType === 'team') {
        // Require at least one non-trashed visible library asset or visible project file referencing
        // this digest that the caller is permitted to read; otherwise fall back to normal upload.
        const referencingAssets = await this.db
          .select({
            workspaceId: assets.workspaceId,
            ownerUserId: assets.ownerUserId,
            visibility: assets.visibility,
            trashed: assets.trashed,
          })
          .from(assetVersions)
          .innerJoin(
            assets,
            and(eq(assets.id, assetVersions.assetId), eq(assets.workspaceId, assetVersions.workspaceId)),
          )
          .where(
            and(
              eq(assetVersions.workspaceId, ctx.workspaceId),
              eq(assetVersions.sha256, blob.sha256),
            ),
          )
          .limit(25);
        const visibleAssetHit = referencingAssets.some(
          (row) => !row.trashed && canReadWorkspaceResource(ctx, row),
        );
        if (!visibleAssetHit) {
          const referencingProjectFiles = await this.db
            .select({
              workspaceId: projects.workspaceId,
              ownerUserId: projects.ownerUserId,
              visibility: projects.visibility,
              trashed: projects.trashed,
            })
            .from(projectFiles)
            .innerJoin(
              projects,
              and(eq(projects.id, projectFiles.projectId), eq(projects.workspaceId, projectFiles.workspaceId)),
            )
            .where(
              and(
                eq(projectFiles.workspaceId, ctx.workspaceId),
                eq(projectFiles.sha256, blob.sha256),
              ),
            )
            .limit(25);
          callerCanReuseBlob = referencingProjectFiles.some(
            (row) => !row.trashed && canReadWorkspaceResource(ctx, row),
          );
        }
      }
      if (callerCanReuseBlob && blob) {
        const casKey = workspaceBlobKey(ctx.workspaceId, blob.sha256);
        const head = await this.storage.headObject(casKey).catch(() => null);
        if (head && head.contentLength === input.sizeBytes) {
          const resolvedMime = blob.mimeType || mimeType;
          const needsCopy = /^(image|video|audio)\//.test(resolvedMime);
          if (enforceProjectQuota && needsCopy) await gateUpload(resolvedMime, true);
          const committed = await this.db.transaction(async (tx) => {
            const lockedProject = await tx
              .select()
              .from(projects)
              .where(and(eq(projects.workspaceId, ctx.workspaceId), eq(projects.id, targetProjectId)))
              .for('update')
              .limit(1);
            const project = lockedProject[0];
            if (!project || !canReadWorkspaceResource(ctx, project)) {
              throw new CloudError('PROJECT_NOT_FOUND', 'Target project was not found in this workspace', {
                status: 404,
              });
            }
            if (!canWriteWorkspaceResource(ctx, project)) {
              throw new CloudError('FORBIDDEN', 'Only the project owner can modify this project.', {
                status: 403,
              });
            }
            if (project.trashed) {
              throw new CloudError('PROJECT_TRASHED', 'Restore the project before uploading assets', {
                status: 400,
              });
            }

            const existingFiles = await tx
              .select()
              .from(projectFiles)
              .where(
                and(
                  eq(projectFiles.workspaceId, ctx.workspaceId),
                  eq(projectFiles.projectId, targetProjectId),
                ),
              );
            const replaced = existingFiles.find((f) => f.path === validatedTargetPath);

            await tx
              .insert(projectFiles)
              .values(
                asInsert(projectFiles, {
                  workspaceId: ctx.workspaceId,
                  projectId: targetProjectId,
                  path: validatedTargetPath,
                  blobScope: 'workspace',
                  sha256: blob.sha256,
                  sizeBytes: Number(blob.sizeBytes),
                  mimeType: resolvedMime,
                  isText: false,
                }),
              )
              .onConflictDoUpdate({
                target: [projectFiles.projectId, projectFiles.path],
                set: asUpdate(projectFiles, {
                  blobScope: 'workspace',
                  sha256: blob.sha256,
                  sizeBytes: Number(blob.sizeBytes),
                  mimeType: resolvedMime,
                  isText: false,
                  updatedAt: sql`now()`,
                }),
              });

            const nextFiles = [
              ...existingFiles.filter((f) => f.path !== validatedTargetPath),
              {
                workspaceId: ctx.workspaceId,
                projectId: targetProjectId,
                path: validatedTargetPath,
                blobScope: 'workspace' as const,
                sha256: blob.sha256,
                sizeBytes: Number(blob.sizeBytes),
                mimeType: resolvedMime,
                isText: false,
              },
            ];
            const sourceFiles: SourceFile[] = nextFiles.map((f) => ({
              path: f.path,
              size: Number(f.sizeBytes),
              hash: f.sha256,
            }));
            const nextRevision = computeProjectRevision(sourceFiles);
            const summary = `Instant import ${filename}`.slice(0, 256);
            const historyActor = resolveProjectHistoryActor(ctx);

            const snapshot = await commitProjectVersionAndHistory(tx, {
              workspaceId: ctx.workspaceId,
              projectId: targetProjectId,
              currentVersionNumber: project.currentVersionNumber,
              currentHistorySeq: project.currentHistorySeq,
              revision: nextRevision,
              source: 'studio',
              summary,
              requestId: input.requestId ? input.requestId.slice(0, 128) : null,
              actorKind: historyActor.actorKind,
              actorName: historyActor.actorName,
              afterVersionInsert: async (versionId) => {
                for (const file of nextFiles) {
                  await tx.insert(projectVersionFiles).values(
                    asInsert(projectVersionFiles, {
                      versionId,
                      workspaceId: ctx.workspaceId,
                      projectId: targetProjectId,
                      path: file.path,
                      blobScope: file.blobScope,
                      sha256: file.sha256,
                      sizeBytes: Number(file.sizeBytes),
                      mimeType: file.mimeType,
                    }),
                  );
                }

                const deltas: BlobRefDelta[] = [
                  {
                    sha256: blob.sha256,
                    delta: 1,
                    sizeBytes: Number(blob.sizeBytes),
                    mimeType: resolvedMime,
                  },
                ];
                if (replaced && replaced.blobScope === 'workspace') {
                  deltas.push({ sha256: replaced.sha256, delta: -1 });
                }
                for (const file of nextFiles) {
                  if (file.blobScope === 'workspace') {
                    deltas.push({
                      sha256: file.sha256,
                      delta: 1,
                      sizeBytes: Number(file.sizeBytes),
                      mimeType: file.mimeType,
                    });
                  }
                }
                await applyWorkspaceBlobRefDeltas(tx, ctx.workspaceId, deltas);
              },
            });

            const resultPayload = {
              instantCommitted: true,
              projectPath: validatedTargetPath,
              sha256: blob.sha256,
              projectRevision: nextRevision,
              projectVersionId: snapshot.versionId,
            };
            await tx.insert(uploadTickets).values(
              asInsert(uploadTickets, {
                id: uploadId,
                workspaceId: ctx.workspaceId,
                userId: ctx.userId,
                purpose,
                targetProjectId,
                targetAssetId,
                targetPath: validatedTargetPath,
                filename,
                expectedMimeType: resolvedMime,
                expectedModality: input.expectedModality ?? null,
                expectedSha256: blob.sha256,
                maxBytes: input.sizeBytes,
                s3StagingKey,
                state: 'committed',
                requestId: input.requestId ?? null,
                resultPayload,
                expiresAt,
              }),
            );

            return { nextRevision, versionId: snapshot.versionId, historySeq: snapshot.historySeq };
          }).catch(async (error) => {
            if (needsCopy) await releaseProjectHold();
            throw error;
          });

          if (this.eventBus) {
            const ts = Date.now();
            const evt: ProjectEvent = {
              type: 'file-change',
              workspaceId: ctx.workspaceId,
              projectId: targetProjectId,
              revision: committed.nextRevision,
              versionId: committed.versionId,
              paths: [validatedTargetPath],
              affectsPreview: true,
              ts,
            };
            await this.eventBus.publish(projectChannel(ctx.workspaceId, targetProjectId), evt).catch(() => {});
            const historyEvt: ProjectEvent = {
              type: 'history-changed',
              workspaceId: ctx.workspaceId,
              projectId: targetProjectId,
              revision: committed.nextRevision,
              versionId: committed.versionId,
              historySeq: committed.historySeq,
              ts,
            };
            await this.eventBus.publish(projectChannel(ctx.workspaceId, targetProjectId), historyEvt).catch(() => {});
          }
          // An instant upload skips the media worker, so queue its library copy here (OPEND-6773). The project file
          // is committed either way; the copy job probes the bytes and skips anything that is not media.
          if (needsCopy) {
            await this.queues
              .enqueueMediaIngest('library_copy', {
                workspaceId: ctx.workspaceId,
                ownerUserId: ctx.userId,
                ...(ctx.amrWorkspaceMemberId ? { ownerMemberId: ctx.amrWorkspaceMemberId } : {}),
                sha256: blob.sha256,
                sourceId: uploadId,
                name: libraryCopyName(filename),
              })
              .catch(releaseProjectHold);
          }

          return {
            ticketId: uploadId,
            uploadId,
            purpose,
            s3StagingKey,
            uploadUrl: '',
            method: 'PUT',
            headers: {},
            expiresAt: expiresAt.toISOString(),
            maxBytes: input.sizeBytes,
            mode: 'single',
            instantCommitted: true,
            projectPath: validatedTargetPath,
            sha256: blob.sha256,
          };
        }
      }
    }

    // A CAS miss still needs a normal upload hold until the worker probes the bytes.
    if (enforceProjectQuota) await gateUpload(mimeType, false);
    return this.issueStagedUploadTicket(ctx, input, {
      uploadId, purpose, filename, mimeType, targetProjectId, targetAssetId, validatedTargetPath,
      s3StagingKey, hasLicense, licenseS3StagingKey, licenseFilename, licenseMaxBytes, expiresAt,
    }).catch(async (error) => {
      await releaseProjectHold();
      throw error;
    });
  }

  private async issueStagedUploadTicket(
    ctx: AuthContext,
    input: CreateUploadTicketInput,
    ticket: {
      uploadId: string;
      purpose: UploadTicketPurpose;
      filename: string;
      mimeType: string;
      targetProjectId: string | null;
      targetAssetId: string | null;
      validatedTargetPath: string | null;
      s3StagingKey: string;
      hasLicense: boolean;
      licenseS3StagingKey: string | null;
      licenseFilename: string | null;
      licenseMaxBytes: number | null;
      expiresAt: Date;
    },
  ): Promise<UploadTicketResponse> {
    const {
      uploadId, purpose, filename, mimeType, targetProjectId, targetAssetId, validatedTargetPath,
      s3StagingKey, hasLicense, licenseS3StagingKey, licenseFilename, licenseMaxBytes, expiresAt,
    } = ticket;

    // S3 Multipart upload mode for large files (resumable via ListParts + concurrent chunk upload).
    const useMultipart =
      input.multipart === true &&
      !hasLicense &&
      typeof this.storage.createMultipartUpload === 'function' &&
      typeof this.storage.presignUploadPart === 'function' &&
      typeof this.storage.completeMultipartUpload === 'function';

    if (useMultipart) {
      const requestedPartSize =
        typeof input.partSize === 'number' && Number.isFinite(input.partSize)
          ? Math.floor(input.partSize)
          : MULTIPART_DEFAULT_PART_BYTES;
      const partSize = Math.max(
        MULTIPART_MIN_PART_BYTES,
        Math.min(MULTIPART_MAX_PART_BYTES, requestedPartSize),
      );
      const totalParts = Math.max(1, Math.ceil(input.sizeBytes / partSize));
      if (totalParts > 10_000) {
        throw new CloudError('INVALID_ARGUMENT', 'Multipart upload exceeds S3 10,000-part limit', {
          status: 400,
        });
      }
      const mp = await this.storage.createMultipartUpload!(s3StagingKey, mimeType);
      await this.db.insert(uploadTickets).values(
        asInsert(uploadTickets, {
          id: uploadId,
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          purpose,
          targetProjectId,
          targetAssetId,
          targetPath: validatedTargetPath,
          filename,
          expectedMimeType: mimeType,
          expectedModality: input.expectedModality ?? null,
          expectedSha256: input.expectedSha256 ?? null,
          maxBytes: input.sizeBytes,
          s3StagingKey,
          state: 'issued',
          requestId: input.requestId ?? null,
          resultPayload: {
            mode: 'multipart',
            s3UploadId: mp.uploadId,
            partSize,
            totalParts,
          },
          expiresAt,
        }),
      );
      return {
        ticketId: uploadId,
        uploadId,
        purpose,
        s3StagingKey,
        uploadUrl: '',
        method: 'PUT',
        headers: {
          'Content-Type': mimeType,
        },
        expiresAt: expiresAt.toISOString(),
        maxBytes: input.sizeBytes,
        mode: 'multipart',
        partSize,
        totalParts,
      };
    }

    const [uploadUrl, licenseUploadUrl] = await Promise.all([
      this.storage.presignPut(s3StagingKey, {
        contentType: mimeType,
        contentLength: input.sizeBytes,
        expiresInSec: this.presignPutTtlSec,
      }),
      licenseS3StagingKey && licenseMaxBytes !== null
        ? this.storage.presignPut(licenseS3StagingKey, {
            contentType: 'text/plain; charset=utf-8',
            contentLength: licenseMaxBytes,
            expiresInSec: this.presignPutTtlSec,
          })
        : Promise.resolve(null),
    ]);

    await this.db.insert(uploadTickets).values(
      asInsert(uploadTickets, {
        id: uploadId,
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        purpose,
        targetProjectId,
        targetAssetId,
        targetPath: validatedTargetPath,
        filename,
        expectedMimeType: mimeType,
        expectedModality: input.expectedModality ?? null,
        expectedSha256: input.expectedSha256 ?? null,
        maxBytes: input.sizeBytes,
        s3StagingKey,
        licenseS3StagingKey,
        licenseFilename,
        licenseMaxBytes,
        state: 'issued',
        requestId: input.requestId ?? null,
        expiresAt,
      }),
    );

    return {
      ticketId: uploadId,
      uploadId,
      purpose,
      s3StagingKey,
      uploadUrl,
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(input.sizeBytes),
      },
      expiresAt: expiresAt.toISOString(),
      maxBytes: input.sizeBytes,
      mode: 'single',
      ...(licenseS3StagingKey && licenseUploadUrl && licenseFilename && licenseMaxBytes !== null
        ? {
            licenseUpload: {
              s3StagingKey: licenseS3StagingKey,
              filename: licenseFilename,
              uploadUrl: licenseUploadUrl,
              method: 'PUT',
              headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Content-Length': String(licenseMaxBytes),
              },
              maxBytes: licenseMaxBytes,
            },
          }
        : {}),
    };
  }

  /**
   * List already-uploaded parts (resumable upload state) and mint presigned S3 UploadPart URLs
   * for the next batch of missing parts.
   */
  async prepareMultipartParts(
    ctx: AuthContext,
    uploadId: string,
    input: { partNumbers?: readonly number[] } = {},
  ): Promise<PrepareMultipartPartsResponse> {
    requireUuid(uploadId, 'uploadId');
    if (
      typeof this.storage.presignUploadPart !== 'function' ||
      typeof this.storage.listMultipartParts !== 'function'
    ) {
      throw new CloudError('FEATURE_DEFERRED_P2', 'Multipart uploads are not enabled on this storage backend', {
        status: 501,
        applied: false,
      });
    }

    const rows = await this.db
      .select()
      .from(uploadTickets)
      .where(and(eq(uploadTickets.id, uploadId), eq(uploadTickets.workspaceId, ctx.workspaceId)))
      .limit(1);
    const ticket = rows[0];
    if (!ticket) {
      throw new CloudError('NOT_FOUND', 'Upload ticket not found', { status: 404, applied: false });
    }
    if (
      ticket.userId &&
      ticket.userId !== ctx.userId &&
      ctx.role !== 'owner' &&
      ctx.role !== 'admin'
    ) {
      throw new CloudError('FORBIDDEN', 'Upload ticket belongs to another workspace member', {
        status: 403,
        applied: false,
      });
    }
    if (ticket.state !== 'issued' || ticket.expiresAt.getTime() <= Date.now()) {
      throw new CloudError('INVALID_ARGUMENT', 'Upload ticket is expired or no longer active', {
        status: 410,
        applied: false,
      });
    }

    const mp = ticket.resultPayload as {
      mode?: string;
      s3UploadId?: string;
      partSize?: number;
      totalParts?: number;
    } | null;
    if (
      !mp ||
      mp.mode !== 'multipart' ||
      typeof mp.s3UploadId !== 'string' ||
      typeof mp.partSize !== 'number' ||
      typeof mp.totalParts !== 'number'
    ) {
      throw new CloudError('INVALID_ARGUMENT', 'Upload ticket is not a multipart upload', {
        status: 400,
        applied: false,
      });
    }

    assertTenantScopedKey(ctx.workspaceId, ticket.s3StagingKey);
    const uploadedParts = await this.storage.listMultipartParts(ticket.s3StagingKey, mp.s3UploadId);
    const uploadedSet = new Set(uploadedParts.map((p) => p.partNumber));

    let requested: number[];
    if (Array.isArray(input.partNumbers) && input.partNumbers.length > 0) {
      requested = [...new Set(input.partNumbers)]
        .filter((n) => Number.isSafeInteger(n) && n >= 1 && n <= mp.totalParts!)
        .sort((a, b) => a - b)
        .slice(0, MULTIPART_MAX_PARTS_PER_SIGN_BATCH);
    } else {
      requested = [];
      for (let n = 1; n <= mp.totalParts && requested.length < MULTIPART_MAX_PARTS_PER_SIGN_BATCH; n += 1) {
        if (!uploadedSet.has(n)) requested.push(n);
      }
    }

    const totalBytes = Number(ticket.maxBytes);
    const remainingTtl = Math.max(
      60,
      Math.min(this.presignPutTtlSec, Math.floor((ticket.expiresAt.getTime() - Date.now()) / 1000)),
    );
    const urls = await Promise.all(
      requested.map(async (partNumber) => {
        const start = (partNumber - 1) * mp.partSize!;
        const sizeBytes = Math.min(mp.partSize!, Math.max(1, totalBytes - start));
        const uploadUrl = await this.storage.presignUploadPart!(
          ticket.s3StagingKey,
          mp.s3UploadId!,
          partNumber,
          { contentLength: sizeBytes, expiresInSec: remainingTtl },
        );
        return { partNumber, uploadUrl, sizeBytes };
      }),
    );

    return {
      uploadId: ticket.id,
      partSize: mp.partSize,
      totalParts: mp.totalParts,
      expiresAt: ticket.expiresAt.toISOString(),
      uploadedParts,
      urls,
    };
  }

  /**
   * Complete an S3 multipart upload into the ticket's staging key before calling `/confirm`.
   */
  async completeMultipartTicket(
    ctx: AuthContext,
    uploadId: string,
    input: { parts?: ReadonlyArray<{ partNumber: number; etag: string }> } = {},
  ): Promise<CompleteMultipartTicketResponse> {
    requireUuid(uploadId, 'uploadId');
    if (typeof this.storage.completeMultipartUpload !== 'function') {
      throw new CloudError('FEATURE_DEFERRED_P2', 'Multipart uploads are not enabled on this storage backend', {
        status: 501,
        applied: false,
      });
    }

    const rows = await this.db
      .select()
      .from(uploadTickets)
      .where(and(eq(uploadTickets.id, uploadId), eq(uploadTickets.workspaceId, ctx.workspaceId)))
      .limit(1);
    const ticket = rows[0];
    if (!ticket) {
      throw new CloudError('NOT_FOUND', 'Upload ticket not found', { status: 404, applied: false });
    }
    if (
      ticket.userId &&
      ticket.userId !== ctx.userId &&
      ctx.role !== 'owner' &&
      ctx.role !== 'admin'
    ) {
      throw new CloudError('FORBIDDEN', 'Upload ticket belongs to another workspace member', {
        status: 403,
        applied: false,
      });
    }

    const mp = ticket.resultPayload as {
      mode?: string;
      s3UploadId?: string;
      partSize?: number;
      totalParts?: number;
      multipartCompleted?: boolean;
    } | null;
    if (mp?.multipartCompleted) {
      return { uploadId: ticket.id, completed: true, partsCount: mp.totalParts ?? 0 };
    }
    if (ticket.state !== 'issued' || ticket.expiresAt.getTime() <= Date.now()) {
      throw new CloudError('INVALID_ARGUMENT', 'Upload ticket is expired or no longer active', {
        status: 410,
        applied: false,
      });
    }
    if (!mp || mp.mode !== 'multipart' || typeof mp.s3UploadId !== 'string' || typeof mp.totalParts !== 'number') {
      throw new CloudError('INVALID_ARGUMENT', 'Upload ticket is not a multipart upload', {
        status: 400,
        applied: false,
      });
    }

    assertTenantScopedKey(ctx.workspaceId, ticket.s3StagingKey);

    let resolvedParts: Array<{ partNumber: number; etag: string }> = [];
    if (Array.isArray(input.parts) && input.parts.length > 0) {
      for (const item of input.parts) {
        if (
          !item ||
          !Number.isSafeInteger(item.partNumber) ||
          item.partNumber < 1 ||
          item.partNumber > mp.totalParts ||
          typeof item.etag !== 'string' ||
          item.etag.trim().length === 0
        ) {
          throw new CloudError('INVALID_ARGUMENT', 'Invalid multipart part entry', { status: 400 });
        }
        resolvedParts.push({ partNumber: item.partNumber, etag: item.etag.trim() });
      }
    } else if (typeof this.storage.listMultipartParts === 'function') {
      const listed = await this.storage.listMultipartParts(ticket.s3StagingKey, mp.s3UploadId);
      resolvedParts = listed.map((p) => ({ partNumber: p.partNumber, etag: p.etag }));
    }

    const byNumber = new Map<number, string>();
    for (const part of resolvedParts) {
      byNumber.set(part.partNumber, part.etag);
    }
    if (byNumber.size !== mp.totalParts) {
      throw new CloudError(
        'INVALID_ARGUMENT',
        `Incomplete multipart upload: received ${byNumber.size} of ${mp.totalParts} parts`,
        { status: 400, applied: false },
      );
    }

    const ordered = Array.from(byNumber.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([partNumber, etag]) => ({ partNumber, etag }));

    await this.storage.completeMultipartUpload(ticket.s3StagingKey, mp.s3UploadId, ordered);

    await this.db
      .update(uploadTickets)
      .set(
        asUpdate(uploadTickets, {
          resultPayload: {
            ...mp,
            multipartCompleted: true,
          },
          updatedAt: new Date(),
        }),
      )
      .where(and(eq(uploadTickets.id, ticket.id), eq(uploadTickets.workspaceId, ctx.workspaceId)));

    return {
      uploadId: ticket.id,
      completed: true,
      partsCount: ordered.length,
    };
  }

  /**
   * Abort an active upload ticket (and clean up any incomplete S3 multipart upload / staging bytes).
   */
  async abortUploadTicket(ctx: AuthContext, uploadId: string): Promise<{ uploadId: string; aborted: boolean }> {
    requireUuid(uploadId, 'uploadId');
    const rows = await this.db
      .select()
      .from(uploadTickets)
      .where(and(eq(uploadTickets.id, uploadId), eq(uploadTickets.workspaceId, ctx.workspaceId)))
      .limit(1);
    const ticket = rows[0];
    if (!ticket) {
      throw new CloudError('NOT_FOUND', 'Upload ticket not found', { status: 404, applied: false });
    }
    if (ticket.resultPayload?.mcpImage === true) {
      throw new CloudError('FORBIDDEN', 'Abort this upload through MCP.', { status: 403 });
    }
    if (
      ticket.userId &&
      ticket.userId !== ctx.userId &&
      ctx.role !== 'owner' &&
      ctx.role !== 'admin'
    ) {
      throw new CloudError('FORBIDDEN', 'Upload ticket belongs to another workspace member', {
        status: 403,
        applied: false,
      });
    }
    assertTenantScopedKey(ctx.workspaceId, ticket.s3StagingKey);
    const [aborted] = await this.db.update(uploadTickets)
      .set(asUpdate(uploadTickets, { state: 'expired', updatedAt: new Date() }))
      .where(and(eq(uploadTickets.id, ticket.id), eq(uploadTickets.workspaceId, ctx.workspaceId),
        eq(uploadTickets.state, 'issued')))
      .returning({ id: uploadTickets.id });
    if (!aborted) return { uploadId: ticket.id, aborted: false };

    const mp = ticket.resultPayload as { mode?: string; s3UploadId?: string } | null;
    if (mp?.mode === 'multipart' && typeof mp.s3UploadId === 'string' && this.storage.abortMultipartUpload) {
      await this.storage.abortMultipartUpload(ticket.s3StagingKey, mp.s3UploadId).catch(() => {});
    }
    await this.storage.deleteObject(ticket.s3StagingKey).catch(() => {});

    return { uploadId: ticket.id, aborted: true };
  }

  /**
   * Confirm a completed presigned PUT upload, verify tenant ownership and staged S3 bytes,
   * record a durable `media_ingest` job, and enqueue `upload_commit` onto `worker-media`.
   */
  async confirmUploadTicket(
    ctx: AuthContext,
    uploadId: string,
    input: ConfirmUploadTicketInput = {},
  ): Promise<ConfirmUploadTicketResponse> {
    requireUuid(uploadId, 'uploadId');
    if (input.name !== undefined) validateAssetName(input.name);
    if (input.parentVersionId !== undefined) requireUuid(input.parentVersionId, 'parentVersionId');
    if (input.requestId !== undefined) validateStableRequestId(input.requestId);
    if (input.expectedSha256 !== undefined && !isSha256Hex(input.expectedSha256)) {
      throw new CloudError('INVALID_ARGUMENT', 'expectedSha256 must be a 64-character lowercase hex digest', {
        status: 400,
      });
    }

    // Read ticket outside tx first so S3 HEAD never holds a PostgreSQL row lock.
    const initialRows = await this.db
      .select()
      .from(uploadTickets)
      .where(and(eq(uploadTickets.id, uploadId), eq(uploadTickets.workspaceId, ctx.workspaceId)))
      .limit(1);

    if (initialRows.length === 0) {
      throw new CloudError('NOT_FOUND', 'Upload ticket not found', { status: 404, applied: false });
    }
    const ticket = initialRows[0];

    if (ticket.resultPayload?.mcpImage === true && (!input.mcpImage || ticket.userId !== ctx.userId ||
        (ticket.state === 'issued' && ticket.resultPayload.phase !== 'ready'))) {
      throw new CloudError('FORBIDDEN', 'Only the issuing MCP user can confirm a completed image upload.', { status: 403 });
    }

    // Enforce ticket creator ownership unless caller is a workspace admin/owner.
    if (
      ticket.userId &&
      ticket.userId !== ctx.userId &&
      ctx.role !== 'owner' &&
      ctx.role !== 'admin'
    ) {
      throw new CloudError('FORBIDDEN', 'Upload ticket belongs to another workspace member', {
        status: 403,
        applied: false,
      });
    }

    if (ticket.state === 'committed') {
      return {
        ticketId: ticket.id,
        jobId: typeof ticket.resultPayload?.jobId === 'string' ? ticket.resultPayload.jobId : null,
        state: 'committed',
        replayed: true,
        result: ticket.resultPayload ?? null,
      };
    }

    if (ticket.state === 'uploaded' || ticket.state === 'processing') {
      return {
        ticketId: ticket.id,
        jobId: typeof ticket.resultPayload?.jobId === 'string' ? ticket.resultPayload.jobId : null,
        state: ticket.state,
        replayed: true,
        result: ticket.resultPayload ?? null,
      };
    }

    if (ticket.state === 'failed') {
      throw new CloudError('INVALID_ARGUMENT', ticket.error ?? 'Upload ticket has already failed', {
        status: 400,
        applied: false,
      });
    }

    if (ticket.state === 'expired' || ticket.expiresAt.getTime() <= Date.now()) {
      await this.db
        .update(uploadTickets)
        .set(asUpdate(uploadTickets, { state: 'expired', updatedAt: new Date() }))
        .where(
          and(
            eq(uploadTickets.id, ticket.id),
            eq(uploadTickets.workspaceId, ctx.workspaceId),
            eq(uploadTickets.state, 'issued'),
          ),
        );
      throw new CloudError('INVALID_ARGUMENT', 'Upload ticket has expired', { status: 410, applied: false });
    }

    assertTenantScopedKey(ctx.workspaceId, ticket.s3StagingKey);
    const stagedHead = await this.storage.headObject(ticket.s3StagingKey);
    if (!stagedHead || stagedHead.contentLength <= 0) {
      throw new CloudError('INVALID_ARGUMENT', 'Staged upload object was not found in storage', {
        status: 400,
        applied: false,
      });
    }
    if (input.mcpImage && (stagedHead.contentLength !== Number(ticket.maxBytes) ||
        stagedHead.contentType !== ticket.expectedMimeType)) {
      throw new CloudError('INVALID_ARGUMENT', 'Staged image size or content type changed.', { status: 400 });
    }
    if (stagedHead.contentLength > Number(ticket.maxBytes) || stagedHead.contentLength > MAX_ASSET_BYTES) {
      throw new CloudError('INVALID_ARGUMENT', 'Staged upload object exceeds declared byte limit', {
        status: 413,
        applied: false,
      });
    }

    if (ticket.licenseS3StagingKey) {
      assertTenantScopedKey(ctx.workspaceId, ticket.licenseS3StagingKey);
      const licenseHead = await this.storage.headObject(ticket.licenseS3StagingKey);
      if (!licenseHead || licenseHead.contentLength <= 0) {
        throw new CloudError('INVALID_ARGUMENT', 'Companion font license upload was not found in storage', {
          status: 400,
          applied: false,
        });
      }
      const maxLicense = Number(ticket.licenseMaxBytes ?? MAX_FONT_LICENSE_BYTES);
      if (licenseHead.contentLength > maxLicense) {
        throw new CloudError('INVALID_ARGUMENT', 'Companion font license exceeds maximum allowed size', {
          status: 413,
          applied: false,
        });
      }
    }

    const effectiveName = validateAssetName(input.name ?? ticket.filename);
    const effectiveRequestId = input.requestId ?? ticket.requestId ?? undefined;
    const effectiveExpectedSha256 = input.expectedSha256 ?? ticket.expectedSha256 ?? undefined;

    const txOutcome = await this.db.transaction(async (tx) => {
      const locked = await tx
        .select()
        .from(uploadTickets)
        .where(and(eq(uploadTickets.id, uploadId), eq(uploadTickets.workspaceId, ctx.workspaceId)))
        .for('update')
        .limit(1);

      if (locked.length === 0) {
        throw new CloudError('NOT_FOUND', 'Upload ticket not found', { status: 404, applied: false });
      }
      const current = locked[0];
      if (current.state === 'committed' || current.state === 'uploaded' || current.state === 'processing') {
        return {
          replayed: true,
          state: current.state,
          jobId: typeof current.resultPayload?.jobId === 'string' ? current.resultPayload.jobId : null,
          result: current.resultPayload ?? null,
          ticket: current,
        };
      }
      if (current.state !== 'issued' || current.expiresAt.getTime() <= Date.now()) {
        throw new CloudError('INVALID_ARGUMENT', 'Upload ticket is no longer confirmable', {
          status: 410,
          applied: false,
        });
      }

      const jobId = randomUUID();
      const now = new Date();
      const existingTicketPayload = (current.resultPayload ?? {}) as Record<string, unknown>;
      const ingestSource: 'mcp_upload' | 'web_upload' =
        existingTicketPayload.source === 'mcp_upload' ? 'mcp_upload' : 'web_upload';
      await tx.insert(jobs).values(
        asInsert(jobs, {
          id: jobId,
          workspaceId: ctx.workspaceId,
          projectId: current.targetProjectId ?? null,
          kind: 'media_ingest',
          state: 'queued',
          stage: 'queued',
          progress: 0,
          requestId: effectiveRequestId ?? null,
          inputPayload: {
            operation: 'upload_commit',
            source: ingestSource,
            uploadId: current.id,
            purpose: current.purpose,
            name: effectiveName,
            targetAssetId: current.targetAssetId,
            targetProjectId: current.targetProjectId,
            targetPath: current.targetPath,
          },
          createdAt: now,
          updatedAt: now,
        }),
      );

      await tx
        .update(uploadTickets)
        .set(
          asUpdate(uploadTickets, {
            state: 'uploaded',
            resultPayload: { ...existingTicketPayload, jobId },
            updatedAt: now,
          }),
        )
        .where(and(eq(uploadTickets.id, current.id), eq(uploadTickets.workspaceId, ctx.workspaceId)));

      return {
        replayed: false,
        state: 'queued' as const,
        jobId,
        result: null,
        ticket: current,
      };
    });

    if (txOutcome.replayed || !txOutcome.jobId) {
      return {
        ticketId: uploadId,
        jobId: txOutcome.jobId,
        state: txOutcome.state,
        replayed: true,
        result: txOutcome.result,
      };
    }

    try {
      await this.queues.enqueueMediaIngest('upload_commit', {
        jobId: txOutcome.jobId,
        workspaceId: ctx.workspaceId,
        uploadId: txOutcome.ticket.id,
        ...(txOutcome.ticket.resultPayload?.mcpImage === true ? { mcpImage: true as const } : {}),
        userId: ctx.userId,
        ...(ctx.amrWorkspaceMemberId ? { ownerMemberId: ctx.amrWorkspaceMemberId } : {}),
        purpose: txOutcome.ticket.purpose,
        ...(txOutcome.ticket.targetProjectId ? { targetProjectId: txOutcome.ticket.targetProjectId } : {}),
        ...(txOutcome.ticket.targetAssetId ? { targetAssetId: txOutcome.ticket.targetAssetId } : {}),
        ...(input.parentVersionId ? { parentVersionId: input.parentVersionId } : {}),
        ...(txOutcome.ticket.targetPath ? { targetPath: txOutcome.ticket.targetPath } : {}),
        name: effectiveName,
        ...(effectiveRequestId ? { requestId: effectiveRequestId } : {}),
        ...(txOutcome.ticket.expectedModality ? { expectedModality: txOutcome.ticket.expectedModality } : {}),
        ...(effectiveExpectedSha256 ? { expectedSha256: effectiveExpectedSha256 } : {}),
      });
    } catch (error) {
      // A lost enqueue response can race a worker or a replacement confirmation.
      // Only undo this dispatch while it still owns an unclaimed upload.
      const jobId = txOutcome.jobId;
      await this.db.transaction(async tx => {
        const now = new Date();
        const failed = await tx.update(jobs).set(asUpdate(jobs, {
          state: 'failed',
          stage: 'failed',
          errorCode: 'QUEUE_ENQUEUE_FAILED',
          errorMessage: error instanceof Error ? error.message : 'Failed to enqueue upload_commit job',
          terminalAt: now,
          updatedAt: now,
        })).where(and(
          eq(jobs.id, jobId), eq(jobs.workspaceId, ctx.workspaceId),
          eq(jobs.state, 'queued'), isNull(jobs.claimToken),
        ));
        if (!failed.rowCount) return;
        await tx.update(uploadTickets).set(asUpdate(uploadTickets, {
          state: 'issued', resultPayload: txOutcome.ticket.resultPayload, updatedAt: now,
        })).where(and(
          eq(uploadTickets.id, uploadId), eq(uploadTickets.workspaceId, ctx.workspaceId),
          eq(uploadTickets.state, 'uploaded'), sql`${uploadTickets.resultPayload}->>'jobId' = ${jobId}`,
        ));
      });
      throw error;
    }

    return {
      ticketId: uploadId,
      jobId: txOutcome.jobId,
      state: 'queued',
      replayed: false,
    };
  }

  /**
   * Validate a public HTTPS media URL against SSRF rules (`gateway/brand-network.ts`)
   * and enqueue an asynchronous `url_fetch` job onto `media-ingest`.
   */
  async importFromPublicUrl(ctx: AuthContext, input: ImportPublicUrlInput): Promise<ImportPublicUrlResponse> {
    const normalizedUrl = validatePublicImportUrl(input.url);
    const name = validateAssetName(input.name);
    const requestId = validateStableRequestId(input.requestId);
    if (input.expectedModality !== undefined && !ASSET_MODALITY_SET.has(input.expectedModality)) {
      throw new CloudError('INVALID_ARGUMENT', `Invalid expectedModality: ${String(input.expectedModality)}`, {
        status: 400,
      });
    }
    if (input.targetProjectId !== undefined) requireUuid(input.targetProjectId, 'targetProjectId');
    if (input.targetAssetId !== undefined) requireUuid(input.targetAssetId, 'targetAssetId', 'ASSET_NOT_FOUND');
    if (input.parentVersionId !== undefined) requireUuid(input.parentVersionId, 'parentVersionId');

    const inputHash = sha256Json({
      url: normalizedUrl,
      name,
      targetProjectId: input.targetProjectId ?? null,
      targetAssetId: input.targetAssetId ?? null,
      parentVersionId: input.parentVersionId ?? null,
      itemId: input.itemId ?? null,
      expectedModality: input.expectedModality ?? null,
    });

    const scope = 'asset:url_fetch';
    const txOutcome = await this.db.transaction(async (tx) => {
      if (input.targetAssetId) {
        const existingAsset = await tx
          .select({
            id: assets.id,
            workspaceId: assets.workspaceId,
            ownerUserId: assets.ownerUserId,
            visibility: assets.visibility,
            trashed: assets.trashed,
          })
          .from(assets)
          .where(and(eq(assets.id, input.targetAssetId), eq(assets.workspaceId, ctx.workspaceId)))
          .limit(1);
        if (existingAsset.length === 0 || !canReadWorkspaceResource(ctx, existingAsset[0])) {
          throw new CloudError('ASSET_NOT_FOUND', 'Target asset not found', { status: 404 });
        }
        if (!canWriteWorkspaceResource(ctx, existingAsset[0])) {
          throw new CloudError('FORBIDDEN', 'Only the asset owner can add versions to this asset.', { status: 403 });
        }
        if (existingAsset[0].trashed) {
          throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Restore asset before adding versions', { status: 400 });
        }
      }

      if (input.targetProjectId) {
        await loadProjectOrThrow(tx, ctx.workspaceId, input.targetProjectId, {
          allowTrashed: false,
          auth: ctx,
          requireWrite: true,
        });
      }

      const priorReceipt = await tx
        .select()
        .from(idempotencyReceipts)
        .where(
          and(
            eq(idempotencyReceipts.workspaceId, ctx.workspaceId),
            eq(idempotencyReceipts.scope, scope),
            eq(idempotencyReceipts.requestId, requestId),
          ),
        )
        .for('update')
        .limit(1);

      if (priorReceipt.length > 0) {
        const receipt = priorReceipt[0];
        if (receipt.inputHash !== inputHash) {
          throw new CloudError(
            'REQUEST_ID_CONFLICT',
            'requestId was already used with a different URL import payload',
            { status: 409, applied: false },
          );
        }
        const existingJobId = receipt.resourceId;
        if (existingJobId) {
          const jobRows = await tx
            .select({ state: jobs.state })
            .from(jobs)
            .where(and(eq(jobs.id, existingJobId), eq(jobs.workspaceId, ctx.workspaceId)))
            .limit(1);
          return {
            jobId: existingJobId,
            state: jobRows[0]?.state ?? 'queued',
            replayed: true,
          };
        }
      }

      // Only a genuinely new import is capacity-checked; invalid input (400) and replays never reach this.
      await this.libraryQuota.assertImport(ctx, tx);
      const jobId = randomUUID();
      const now = new Date();
      await tx.insert(jobs).values(
        asInsert(jobs, {
          id: jobId,
          workspaceId: ctx.workspaceId,
          projectId: input.targetProjectId ?? null,
          kind: 'media_ingest',
          state: 'queued',
          stage: 'queued',
          progress: 0,
          requestId,
          requestHash: inputHash,
          inputPayload: {
            operation: 'url_fetch',
            url: normalizedUrl,
            name,
            targetProjectId: input.targetProjectId ?? null,
            targetAssetId: input.targetAssetId ?? null,
            itemId: input.itemId ?? null,
          },
          createdAt: now,
          updatedAt: now,
        }),
      );

      await tx.insert(idempotencyReceipts).values(
        asInsert(idempotencyReceipts, {
          workspaceId: ctx.workspaceId,
          scope,
          requestId,
          inputHash,
          state: 'completed',
          resourceId: jobId,
          responsePayload: { jobId, url: normalizedUrl },
          createdAt: now,
          updatedAt: now,
        }),
      );

      return { jobId, state: 'queued', replayed: false };
    });

    if (!txOutcome.replayed) {
      try {
        await this.queues.enqueueMediaIngest('url_fetch', {
          jobId: txOutcome.jobId,
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          ...(ctx.amrWorkspaceMemberId ? { ownerMemberId: ctx.amrWorkspaceMemberId } : {}),
          url: normalizedUrl,
          ...(input.targetProjectId ? { targetProjectId: input.targetProjectId } : {}),
          ...(input.targetAssetId ? { targetAssetId: input.targetAssetId } : {}),
          ...(input.parentVersionId ? { parentVersionId: input.parentVersionId } : {}),
          ...(input.itemId ? { itemId: input.itemId } : {}),
          name,
          requestId,
          ...(input.expectedModality ? { expectedModality: input.expectedModality } : {}),
        });
      } catch (error) {
        const failNow = new Date();
        await Promise.allSettled([
          this.db
            .update(jobs)
            .set(
              asUpdate(jobs, {
                state: 'failed',
                stage: 'failed',
                failureStage: 'enqueue',
                errorCode: 'QUEUE_ENQUEUE_FAILED',
                errorMessage: error instanceof Error ? error.message : 'Failed to enqueue url_fetch job',
                terminalAt: failNow,
                updatedAt: failNow,
              }),
            )
            .where(and(eq(jobs.id, txOutcome.jobId), eq(jobs.workspaceId, ctx.workspaceId))),
          this.db
            .delete(idempotencyReceipts)
            .where(
              and(
                eq(idempotencyReceipts.workspaceId, ctx.workspaceId),
                eq(idempotencyReceipts.scope, scope),
                eq(idempotencyReceipts.requestId, requestId),
              ),
            ),
        ]);
        throw error;
      }
    }

    return {
      jobId: txOutcome.jobId,
      state: txOutcome.state,
      url: normalizedUrl,
      replayed: txOutcome.replayed,
    };
  }

  private loadLibraryVersions(workspaceId: string, assetIds: string[]) {
    return this.db.select({
      ...getTableColumns(assetVersions),
      generationMode: sql<string | null>`${jobs.inputPayload} ->> 'mode'`,
      exportJobId: sql<string | null>`${jobs.inputPayload} ->> 'exportJobId'`,
      sourceProjectTitle: projects.title,
      sourceProjectVersionNumber: projectVersions.versionNumber,
    })
      .from(assetVersions)
      .leftJoin(jobs, and(eq(jobs.id, assetVersions.jobId), eq(jobs.workspaceId, assetVersions.workspaceId)))
      .leftJoin(projects, and(eq(projects.id, assetVersions.sourceProjectId), eq(projects.workspaceId, assetVersions.workspaceId)))
      .leftJoin(projectVersions, and(
        eq(projectVersions.id, assetVersions.sourceProjectVersionId),
        eq(projectVersions.workspaceId, assetVersions.workspaceId),
      ))
      .where(and(eq(assetVersions.workspaceId, workspaceId), inArray(assetVersions.assetId, assetIds)));
  }

  /** List workspace assets with filtering, search, sorting, and pagination. */
  async listAssets(
    ctx: AuthContext,
    input: AssetListInput = {},
  ): Promise<{ assets: LibraryAsset[]; total: number; nextOffset: number | null }> {
    const offset = input.offset ?? 0;
    const limit = input.limit ?? 60;
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid asset pagination parameters', { status: 400 });
    }
    if (input.source && !['upload', 'generated', 'game', 'render'].includes(input.source)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid source filter', { status: 400 });
    }
    if (input.audioKind !== undefined && !isAudioKind(input.audioKind)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid audio kind filter', { status: 400 });
    }
    if (input.sort && !['newest', 'oldest', 'name'].includes(input.sort)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid sort order', { status: 400 });
    }
    if (input.visibility !== undefined && !isResourceVisibility(input.visibility)) {
      throw new CloudError('INVALID_ARGUMENT', "visibility filter must be 'private' or 'team'", { status: 400 });
    }
    if (input.query !== undefined && (typeof input.query !== 'string' || input.query.length > 200)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid search query', { status: 400 });
    }

    const conditions = [
      eq(assets.workspaceId, ctx.workspaceId),
      eq(assets.trashed, Boolean(input.trash)),
    ];
    if (input.visibility) {
      conditions.push(eq(assets.visibility, input.visibility));
    }
    if (input.modality) {
      if (!isCloudAssetModality(input.modality)) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid modality filter', { status: 400 });
      }
      conditions.push(eq(assets.modality, input.modality));
    }
    if (input.audioKind) conditions.push(eq(assets.modality, 'audio'));

    const orderBy =
      input.sort === 'name'
        ? [asc(assets.name), desc(assets.updatedAt)]
        : input.sort === 'oldest'
          ? [asc(assets.updatedAt), asc(assets.id)]
          : [desc(assets.updatedAt), desc(assets.id)];

    const rawAssetRows = await this.db
      .select()
      .from(assets)
      .where(and(...conditions))
      .orderBy(...orderBy);

    const assetRows = rawAssetRows.filter((row) =>
      canReadWorkspaceResource(ctx, row.workspaceId ? row : { ...row, workspaceId: ctx.workspaceId }),
    );

    if (assetRows.length === 0) {
      return { assets: [], total: 0, nextOffset: null };
    }

    const assetIds = assetRows.map((row) => row.id);
    const versionRows = await this.loadLibraryVersions(ctx.workspaceId, assetIds);

    const versionsByAsset = new Map<string, LibraryVersionRow[]>();
    for (const row of versionRows) {
      const bucket = versionsByAsset.get(row.assetId) ?? [];
      bucket.push(row);
      versionsByAsset.set(row.assetId, bucket);
    }

    const query = input.query?.trim() ?? '';
    const needle = query ? normalizeAssetSearchText(query) : '';
    const modelNeedle = needle.replace(/\s+/g, '');
    const exactFilenameQuery = Boolean(query && MEDIA_FILENAME_QUERY_RE.test(query));
    const filtered = assetRows
      .map((row) => {
        const rows = versionsByAsset.get(row.id) ?? [];
        return { asset: toLibraryAssetDto(row, rows), rows };
      })
      .filter(({ asset, rows }) => {
        if (input.source || input.audioKind) {
          const current = asset.versions.find((v) => v.id === asset.currentVersionId) ?? asset.versions.at(-1);
          if (input.source && current?.source !== input.source) return false;
          if (input.audioKind && current?.audioKind !== input.audioKind) return false;
        }
        if (needle) {
          if (exactFilenameQuery) {
            if (!matchesExactAssetFilename(asset, rows, needle)) return false;
          } else {
            const haystack = `${asset.name} ${rows.map((row) => `${searchableVersionFilename(row) ?? ''} ${row.displayName ?? ''} ${row.prompt ?? ''} ${row.model ?? ''} ${row.sourceGameId ? (row.sourceGameTitle ?? row.sourceGameId) : ''} ${row.sourceProjectTitle ?? ''}`).join(' ')}`.normalize('NFC').toLowerCase();
            if (!haystack.includes(needle) && !rows.some(row => matchesModelLabel(row.model, modelNeedle))) return false;
          }
        }
        return true;
      })
      .map(({ asset }) => asset);

    const page = filtered.slice(offset, offset + limit);
    return {
      assets: page,
      total: filtered.length,
      nextOffset: offset + limit < filtered.length ? offset + limit : null,
    };
  }

  /** Verify caller can write to an existing asset (404 when unreadable/missing, 403 when non-owner). */
  async assertAssetWritable(ctx: AuthContext, assetId: string): Promise<void> {
    requireUuid(assetId, 'assetId', 'ASSET_NOT_FOUND');
    const [row] = await this.db
      .select({
        workspaceId: assets.workspaceId,
        ownerUserId: assets.ownerUserId,
        visibility: assets.visibility,
        trashed: assets.trashed,
      })
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!row || !canReadWorkspaceResource(ctx, row)) {
      throw new CloudError('ASSET_NOT_FOUND', 'Asset not found', { status: 404 });
    }
    if (!canWriteWorkspaceResource(ctx, row)) {
      throw new CloudError('FORBIDDEN', 'Only the asset owner can modify this asset.', { status: 403 });
    }
    if (row.trashed) {
      throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Restore asset before adding versions', { status: 400 });
    }
  }

  /** Fetch one workspace asset and all of its versions. */
  async getAsset(
    ctx: AuthContext,
    assetId: string,
    versionId?: string,
  ): Promise<{ asset: LibraryAsset; version?: AssetVersion }> {
    requireUuid(assetId, 'assetId', 'ASSET_NOT_FOUND');
    if (versionId !== undefined) requireUuid(versionId, 'versionId', 'ASSET_NOT_FOUND');

    const assetRows = await this.db
      .select({
        asset: assets,
        workspaceType: workspaces.workspaceType,
      })
      .from(assets)
      .leftJoin(workspaces, eq(workspaces.id, assets.workspaceId))
      .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)))
      .limit(1);

    const matched = assetRows[0];
    const assetRecord = matched && 'asset' in matched && matched.asset ? matched.asset : (matched as unknown as typeof assets.$inferSelect | undefined);
    const effectiveWorkspaceType =
      ctx.workspaceType ?? (matched?.workspaceType === 'team' ? 'team' : 'personal');
    if (
      !assetRecord ||
      !canReadWorkspaceResource(
        {
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          workspaceType: effectiveWorkspaceType,
        },
        assetRecord.workspaceId ? assetRecord : { ...assetRecord, workspaceId: ctx.workspaceId },
      )
    ) {
      throw new CloudError('ASSET_NOT_FOUND', 'Asset not found', { status: 404 });
    }

    const versionRows = await this.loadLibraryVersions(ctx.workspaceId, [assetId]);

    const asset = toLibraryAssetDto(assetRecord, versionRows);
    if (!versionId) {
      return { asset };
    }
    const version = asset.versions.find((v) => v.id === versionId);
    if (!version) {
      throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset version not found', { status: 404 });
    }
    return { asset, version };
  }

  /** Update asset name, soft-trash state, or active `currentVersionId`. */
  async updateAsset(ctx: AuthContext, assetId: string, patch: AssetUpdatePatch): Promise<LibraryAsset> {
    requireUuid(assetId, 'assetId', 'ASSET_NOT_FOUND');
    if (patch.name !== undefined) validateAssetName(patch.name);
    if (patch.trashed !== undefined && typeof patch.trashed !== 'boolean') {
      throw new CloudError('INVALID_ARGUMENT', 'trashed must be a boolean', { status: 400 });
    }
    if (patch.currentVersionId !== undefined) {
      requireUuid(patch.currentVersionId, 'currentVersionId');
    }

    await this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(assets)
        .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)))
        .for('update')
        .limit(1);

      const existingTarget = existing[0]
        ? (existing[0].workspaceId ? existing[0] : { ...existing[0], workspaceId: ctx.workspaceId })
        : undefined;
      if (!existingTarget || !canReadWorkspaceResource(ctx, existingTarget)) {
        throw new CloudError('ASSET_NOT_FOUND', 'Asset not found', { status: 404 });
      }
      if (
        (patch.name !== undefined || patch.currentVersionId !== undefined || patch.trashed !== undefined) &&
        !canWriteWorkspaceResource(ctx, existingTarget)
      ) {
        throw new CloudError('FORBIDDEN', 'Only the asset owner can modify this asset.', { status: 403 });
      }

      let nextVisibility: ResourceVisibility | undefined;
      if (patch.visibility !== undefined) {
        nextVisibility = resolveVisibilityForWorkspace(patch.visibility, ctx.workspaceType);
        if (!canManageWorkspaceResourceVisibility(ctx, existingTarget)) {
          throw new CloudError(
            'FORBIDDEN',
            'Only the asset owner can change asset visibility.',
            { status: 403 },
          );
        }
      }

      if (patch.currentVersionId !== undefined) {
        const versionMatch = await tx
          .select({ id: assetVersions.id })
          .from(assetVersions)
          .where(
            and(
              eq(assetVersions.id, patch.currentVersionId),
              eq(assetVersions.assetId, assetId),
              eq(assetVersions.workspaceId, ctx.workspaceId),
            ),
          )
          .limit(1);
        if (versionMatch.length === 0) {
          throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Selected version does not belong to this asset', {
            status: 404,
          });
        }
      }

      const now = new Date();
      const updates: Record<string, unknown> = { updatedAt: now };
      if (patch.name !== undefined) updates.name = patch.name.trim();
      if (nextVisibility !== undefined) updates.visibility = nextVisibility;
      if (patch.currentVersionId !== undefined) updates.currentVersionId = patch.currentVersionId;
      if (patch.trashed === true) {
        updates.trashed = true;
        updates.trashedAt = existing[0].trashedAt ?? now;
      } else if (patch.trashed === false) {
        updates.trashed = false;
        updates.trashedAt = null;
      }

      await tx
        .update(assets)
        .set(asUpdate(assets, updates))
        .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)));
    });

    const { asset } = await this.getAsset(ctx, assetId);
    return asset;
  }

  /**
   * Soft delete (move to trash) or hard delete an asset.
   * Hard delete removes all `asset_versions` rows. Versions still in the S3 blob store decrement
   * `workspace_blobs.ref_count` atomically; files in the library's Shelf project are removed after the commit,
   * while files of games and attachments stay where they are.
   */
  async deleteAsset(
    ctx: AuthContext,
    assetId: string,
    options: { permanent?: boolean } = {},
  ): Promise<{ assetId: string; trashed?: boolean; deleted?: boolean; decrementedBlobs?: number }> {
    requireUuid(assetId, 'assetId', 'ASSET_NOT_FOUND');
    if (!options.permanent) {
      await this.updateAsset(ctx, assetId, { trashed: true });
      return { assetId, trashed: true };
    }

    const { result, removed } = await this.db.transaction(async (tx) => {
      const existing = await tx
        .select({
          id: assets.id,
          workspaceId: assets.workspaceId,
          ownerUserId: assets.ownerUserId,
          visibility: assets.visibility,
        })
        .from(assets)
        .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)))
        .for('update')
        .limit(1);

      const existingTarget = existing[0]
        ? (existing[0].workspaceId ? existing[0] : { ...existing[0], workspaceId: ctx.workspaceId })
        : undefined;
      if (!existingTarget || !canReadWorkspaceResource(ctx, existingTarget)) {
        throw new CloudError('ASSET_NOT_FOUND', 'Asset not found', { status: 404 });
      }
      if (!canWriteWorkspaceResource(ctx, existingTarget)) {
        throw new CloudError('FORBIDDEN', 'Only the asset owner can delete this asset.', { status: 403 });
      }

      const versionRows = await tx
        .select({
          id: assetVersions.id,
          sha256: assetVersions.sha256,
          sizeBytes: assetVersions.sizeBytes,
          shelfProjectId: assetVersions.shelfProjectId,
          shelfPath: assetVersions.shelfPath,
          shelfRevision: assetVersions.shelfRevision,
          shelfEtag: assetVersions.shelfEtag,
        })
        .from(assetVersions)
        .where(and(eq(assetVersions.assetId, assetId), eq(assetVersions.workspaceId, ctx.workspaceId)));

      // Delete asset first (cascades asset_versions, freeing FK references before refcount decrement).
      await tx
        .delete(assets)
        .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)));

      await recordShelfTombstones(tx, ctx.workspaceId, versionRows);
      const legacy = versionRows.filter((row) => !versionLocation(row));
      if (legacy.length > 0) {
        await applyWorkspaceBlobRefDeltas(
          tx,
          ctx.workspaceId,
          legacy.map((row) => ({ sha256: row.sha256, delta: -1 })),
        );
      }

      return {
        result: { assetId, deleted: true, decrementedBlobs: legacy.length },
        removed: versionRows.filter((row) => versionLocation(row)),
      };
    });
    for (const row of removed) await this.removeLibraryFile(ctx.workspaceId, row);
    return result;
  }

  /**
   * Removes a deleted version's file from the library project, and the read previews stored for its bytes
   * (blob GC never sees library files). A failure only leaves unreferenced objects.
   */
  private async removeLibraryFile(
    workspaceId: string,
    row: { id: string; sha256: string; shelfProjectId: string | null; shelfPath: string | null },
  ): Promise<void> {
    if (!this.library || !row.shelfProjectId || !row.shelfPath) return;
    await this.library
      .remove(workspaceId, { projectId: row.shelfProjectId, path: row.shelfPath }, row.id)
      .catch(() => {});
    await this.storage.deletePrefix(assetReadPreviewPrefix(workspaceId, row.sha256)).catch(() => 0);
  }

  /**
   * Hard-delete a single version from an asset. A version still in the S3 blob store decrements its CAS
   * `workspace_blobs.ref_count` atomically via `src/db/cas.ts`; a library file in Shelf is removed after the commit.
   */
  async deleteAssetVersion(
    ctx: AuthContext,
    assetId: string,
    versionId: string,
  ): Promise<{ assetId: string; versionId: string; deleted: boolean; remainingVersions: number }> {
    requireUuid(assetId, 'assetId', 'ASSET_NOT_FOUND');
    requireUuid(versionId, 'versionId', 'ASSET_NOT_FOUND');

    const { result, removed } = await this.db.transaction(async (tx) => {
      const assetRows = await tx
        .select()
        .from(assets)
        .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)))
        .for('update')
        .limit(1);

      if (assetRows.length === 0 || !canReadWorkspaceResource(ctx, assetRows[0])) {
        throw new CloudError('ASSET_NOT_FOUND', 'Asset not found', { status: 404 });
      }
      if (!canWriteWorkspaceResource(ctx, assetRows[0])) {
        throw new CloudError('FORBIDDEN', 'Only the asset owner can delete versions of this asset.', {
          status: 403,
        });
      }

      const versions = await tx
        .select()
        .from(assetVersions)
        .where(and(eq(assetVersions.assetId, assetId), eq(assetVersions.workspaceId, ctx.workspaceId)))
        .orderBy(asc(assetVersions.createdAt));

      const target = versions.find((row) => row.id === versionId);
      if (!target) {
        throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset version not found', { status: 404 });
      }

      const remaining = versions.filter((row) => row.id !== versionId);
      if (remaining.length === 0) {
        // Delete the parent asset cleanly when removing its sole version.
        await tx
          .delete(assets)
          .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)));
      } else {
        await tx
          .delete(assetVersions)
          .where(and(eq(assetVersions.id, versionId), eq(assetVersions.workspaceId, ctx.workspaceId)));

        if (assetRows[0].currentVersionId === versionId) {
          const nextCurrent = remaining.at(-1)!;
          await tx
            .update(assets)
            .set(asUpdate(assets, { currentVersionId: nextCurrent.id, updatedAt: new Date() }))
            .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId)));
        }
      }

      const inShelf = Boolean(versionLocation(target));
      await recordShelfTombstones(tx, ctx.workspaceId, [target]);
      if (!inShelf) await applyWorkspaceBlobRefDeltas(tx, ctx.workspaceId, [{ sha256: target.sha256, delta: -1 }]);

      return {
        result: { assetId, versionId, deleted: true, remainingVersions: remaining.length },
        removed: inShelf ? target : null,
      };
    });
    if (removed) await this.removeLibraryFile(ctx.workspaceId, removed);
    return result;
  }

  /**
   * Resolve PG + CAS metadata for an asset version (used directly for `HEAD` responses
   * without signing or redirecting to S3).
   */
  async getAssetVersionMetadata(
    ctx: Pick<AuthContext, 'workspaceId' | 'userId'> & Partial<Pick<AuthContext, 'workspaceType'>>,
    reference: AssetReference,
    options: { allowTrash?: boolean } = {},
  ): Promise<AssetFileMetadata> {
    requireUuid(reference.assetId, 'assetId', 'ASSET_NOT_FOUND');
    requireUuid(reference.versionId, 'versionId', 'ASSET_NOT_FOUND');

    const rows = await this.db
      .select({
        workspaceType: workspaces.workspaceType,
        assetWorkspaceId: assets.workspaceId,
        assetOwnerUserId: assets.ownerUserId,
        assetVisibility: assets.visibility,
        assetTrashed: assets.trashed,
        versionId: assetVersions.id,
        assetId: assetVersions.assetId,
        filename: assetVersions.filename,
        source: assetVersions.source,
        assetName: assets.name,
        mimeType: assetVersions.mimeType,
        sizeBytes: assetVersions.sizeBytes,
        sha256: assetVersions.sha256,
        shelfProjectId: assetVersions.shelfProjectId,
        shelfPath: assetVersions.shelfPath,
        shelfRevision: assetVersions.shelfRevision,
        shelfEtag: assetVersions.shelfEtag,
        blobMetadata: workspaceBlobs.metadata,
      })
      .from(assetVersions)
      .innerJoin(
        assets,
        and(eq(assets.id, assetVersions.assetId), eq(assets.workspaceId, assetVersions.workspaceId)),
      )
      .leftJoin(workspaces, eq(workspaces.id, assets.workspaceId))
      .leftJoin(
        workspaceBlobs,
        and(
          eq(workspaceBlobs.workspaceId, assetVersions.workspaceId),
          eq(workspaceBlobs.sha256, assetVersions.sha256),
        ),
      )
      .where(
        and(
          eq(assetVersions.workspaceId, ctx.workspaceId),
          eq(assetVersions.assetId, reference.assetId),
          eq(assetVersions.id, reference.versionId),
        ),
      )
      .limit(1);

    if (rows.length === 0) {
      throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset version not found', { status: 404 });
    }
    const row = rows[0];
    const effectiveWorkspaceType = ctx.workspaceType ?? (row.workspaceType === 'team' ? 'team' : 'personal');
    // Fail closed when caller identity is absent in a team workspace (OPEND-8266 review).
    if (
      (effectiveWorkspaceType === 'team' && !ctx.userId) ||
      !canReadWorkspaceResource(
        {
          workspaceId: ctx.workspaceId,
          userId: ctx.userId ?? '',
          workspaceType: effectiveWorkspaceType,
        },
        {
          workspaceId: row.assetWorkspaceId ?? ctx.workspaceId,
          ownerUserId: row.assetOwnerUserId,
          visibility: row.assetVisibility,
        },
      )
    ) {
      throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset version not found', { status: 404 });
    }
    if (row.assetTrashed && !options.allowTrash) {
      throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset is in trash', { status: 404 });
    }

    const s3Key = workspaceBlobKey(ctx.workspaceId, row.sha256);
    assertTenantScopedKey(ctx.workspaceId, s3Key);
    const location = versionLocation(row);

    return {
      assetId: row.assetId,
      versionId: row.versionId,
      filename: row.filename,
      ...(row.source === 'generated' && row.mimeType.startsWith('image/') ? { downloadTitle: row.assetName } : {}),
      mimeType: row.mimeType,
      sizeBytes: Number(row.sizeBytes),
      sha256: row.sha256,
      etag: `"sha256:${row.sha256}"`,
      s3Key,
      metadata: row.blobMetadata ?? null,
      ...(location ? { location } : {}),
    };
  }

  /**
   * Read verified workspace asset bytes for controlled internal cross-studio bridges
   * (e.g. attaching a workspace-library or chat-uploaded image/video/audio into an OpenTV
   * canvas node via `bind_node_asset` — OPEND-8555). Enforces full workspace isolation,
   * team visibility, non-trash status, and an upper byte bound before reading.
   */
  async readAssetVersionBytes(
    ctx: AuthContext,
    reference: { assetId: string; versionId?: string },
    options: { maxBytes?: number } = {},
  ): Promise<{
    assetId: string;
    versionId: string;
    filename: string;
    mimeType: string;
    sha256: string;
    sizeBytes: number;
    bytes: Buffer;
  }> {
    const maxBytes = options.maxBytes ?? 50 * 1024 * 1024;
    let versionId = reference.versionId?.trim() || undefined;
    if (!versionId) {
      const { asset } = await this.getAsset(ctx, reference.assetId);
      if (asset.trashedAt !== undefined) {
        throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset is in trash', { status: 404 });
      }
      versionId = asset.currentVersionId?.trim() || undefined;
      if (!versionId) {
        throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset has no readable version', { status: 404 });
      }
    }
    const metadata = await this.getAssetVersionMetadata(ctx, {
      assetId: reference.assetId,
      versionId,
    });
    if (metadata.sizeBytes > maxBytes) {
      throw new CloudError(
        'ASSET_TOO_LARGE',
        `Asset '${reference.assetId}' (${metadata.sizeBytes} bytes) exceeds the ${maxBytes}-byte bridge limit.`,
        { status: 413, applied: false },
      );
    }
    const body = await this.openFileBodyFromMetadata(ctx, metadata, { moveToShelf: false });
    let bytes: Buffer;
    try {
      // An overrun of a pinned version is a storage mismatch. Only the saved
      // metadata can establish that the requested asset exceeds the caller's limit.
      bytes = await collectChunksBounded(body, metadata.sizeBytes);
    } catch (error) {
      if (isCloudError(error)) throw error;
      if (error instanceof AssetByteLimitExceeded) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Asset bytes exceed the saved version size.', { status: 503, applied: false });
      }
      throw new CloudError('SERVICE_UNAVAILABLE', 'Asset stream interrupted.', { status: 503, applied: false, cause: error });
    }
    if (bytes.length !== metadata.sizeBytes ||
        (metadata.sha256 && createHash('sha256').update(bytes).digest('hex') !== metadata.sha256.toLowerCase())) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Asset bytes do not match the saved version.', { status: 503, applied: false });
    }
    return {
      assetId: metadata.assetId,
      versionId: metadata.versionId,
      filename: metadata.filename,
      mimeType: metadata.mimeType,
      sha256: metadata.sha256,
      sizeBytes: metadata.sizeBytes,
      bytes,
    };
  }

  /**
   * A version's file in Shelf, for handing it to an Agent turn, which reads library files from Shelf only. A version
   * still in the S3 blob store is moved to Shelf first.
   */
  async getAssetVersionShelfFile(
    ctx: Pick<AuthContext, 'workspaceId' | 'userId'> & Partial<Pick<AuthContext, 'workspaceType'>>,
    reference: AssetReference,
  ): Promise<Awaited<ReturnType<AssetLibraryService['getAssetVersionMetadata']>> & { location: LibraryFileLocation }> {
    const metadata = await this.getAssetVersionMetadata(ctx, reference);
    if (metadata.location) return { ...metadata, location: metadata.location };
    if (!this.library) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Library files are temporarily unavailable', { status: 503 });
    }
    const [row] = await this.db
      .select(movableVersionColumns)
      .from(assetVersions)
      .where(and(eq(assetVersions.id, metadata.versionId), eq(assetVersions.workspaceId, ctx.workspaceId)))
      .limit(1);
    const moved = row ? await moveVersionToShelf({ db: this.db, storage: this.storage, library: this.library }, row) : { status: 'gone' as const };
    if (moved.status === 'gone') throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset version not found', { status: 404 });
    return { ...metadata, location: moved.location };
  }

  private async withInlineThumbnailSlot<T>(task: () => Promise<T>): Promise<T | null> {
    if (this.activeInlineThumbnails >= MAX_INLINE_THUMBNAIL_CONCURRENCY) {
      if (this.inlineThumbnailWaiters.length >= MAX_INLINE_THUMBNAIL_WAITERS) {
        return null;
      }
      // Slot ownership transfers directly from the releasing holder to this waiter,
      // keeping `activeInlineThumbnails` bounded without allowing a newcomer to steal the slot.
      await new Promise<void>((resolve) => {
        this.inlineThumbnailWaiters.push(resolve);
      });
    } else {
      this.activeInlineThumbnails++;
    }
    try {
      return await task();
    } finally {
      const next = this.inlineThumbnailWaiters.shift();
      if (next) {
        next();
      } else {
        this.activeInlineThumbnails--;
      }
    }
  }

  private async openFileBodyFromMetadata(
    ctx: AuthContext,
    metadata: AssetFileMetadata,
    options: { range?: { start: number; end: number } | null; moveToShelf?: boolean } = {},
  ): Promise<AsyncIterable<Uint8Array>> {
    const range = options.range ?? null;
    if (metadata.location) {
      if (!this.library) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Library files are temporarily unavailable', { status: 503 });
      }
      return startedChunks(this.library.read(metadata.location, range ?? undefined));
    }
    const object = await this.storage
      .getObjectStream(metadata.s3Key, range ? `bytes=${range.start}-${range.end}` : undefined)
      .catch(() => {
        throw libraryFileGone();
      });
    const body = nodeStreamChunks(object.stream);
    // A version from before the Shelf library is served from S3 this time and moved in the background.
    // Versions exceeding Shelf's per-file limit stay in workspace S3 CAS permanently.
    if (this.library && options.moveToShelf !== false && metadata.sizeBytes <= SHELF_MAX_FILE_BYTES) {
      await this.queues
        .enqueueMediaIngest('library_move', { workspaceId: ctx.workspaceId, versionId: metadata.versionId })
        .catch(() => {});
    }
    return body;
  }

  private generateInlineThumbnail(
    ctx: AuthContext,
    metadata: AssetFileMetadata,
    thumbKey: string,
    spec: string,
  ): Promise<{ rendered: Buffer | null; sourceBytes?: Buffer } | null> {
    const existing = this.inflightThumbnails.get(thumbKey);
    if (existing) return existing;
    if (
      this.activeInlineThumbnails >= MAX_INLINE_THUMBNAIL_CONCURRENCY &&
      this.inlineThumbnailWaiters.length >= MAX_INLINE_THUMBNAIL_WAITERS
    ) {
      return Promise.resolve(null);
    }

    const task = this.withInlineThumbnailSlot(async () => {
      let sourceBytes: Buffer;
      try {
        const body = await this.openFileBodyFromMetadata(ctx, metadata, { moveToShelf: false });
        sourceBytes = await collectChunksBounded(body, MAX_INLINE_THUMBNAIL_SOURCE_BYTES);
      } catch (error) {
        // Propagate missing-file / Shelf-unavailable errors so openAssetThumbnail fails fast
        // without enqueueing doomed jobs or doubling Shelf/S3 load during outages.
        if (isCloudError(error)) throw error;
        return null;
      }
      try {
        const rendered = await renderImageThumbnailBuffer(sourceBytes, {
          width: thumbnailWidthForSpec(spec),
          format: thumbnailFormatForSpec(spec),
          limitInputPixels: MAX_INLINE_THUMBNAIL_INPUT_PIXELS,
          timeoutSeconds: INLINE_THUMBNAIL_TIMEOUT_SECONDS,
        });
        if (rendered.byteLength === 0) return { rendered: null, sourceBytes };
        const contentType = thumbnailContentTypeForSpec(spec);
        await this.storage.putObject(thumbKey, rendered, contentType, rendered.byteLength).catch(() => {});
        return { rendered, sourceBytes };
      } catch {
        return { rendered: null, sourceBytes };
      }
    }).finally(() => {
      if (this.inflightThumbnails.get(thumbKey) === task) {
        this.inflightThumbnails.delete(thumbKey);
      }
    });

    this.inflightThumbnails.set(thumbKey, task);
    return task;
  }

  /**
   * Opens an asset version's file for the api to send. The caller's workspace access is checked on every call
   * (no presigned URL outlives it); the bytes come from Shelf, in pieces, or from the S3 blob store for versions
   * that have not moved yet. `range` is a request `Range` header value. Reading a version that is still in S3
   * queues its move to Shelf unless `moveToShelf` is false (the thumbnail fallback, so browsing moves nothing).
   */
  async openAssetVersionFile(
    ctx: AuthContext,
    reference: AssetReference,
    options: { range?: string; ifNoneMatch?: string | null; allowTrash?: boolean; moveToShelf?: boolean; maxBytes?: number } = {},
  ): Promise<OpenedAssetFile> {
    const metadata = await this.getAssetVersionMetadata(ctx, reference, {
      allowTrash: options.allowTrash ?? true,
    });
    const range = parseByteRange(options.range, metadata.sizeBytes);
    if (!range && matchesIfNoneMatch(options.ifNoneMatch, metadata.etag)) {
      return { metadata, status: 304, contentLength: 0, body: EMPTY_CHUNKS };
    }
    const contentLength = range ? range.end - range.start + 1 : metadata.sizeBytes;
    if (options.maxBytes !== undefined && contentLength > options.maxBytes) {
      throw new CloudError('QUOTA_EXCEEDED', 'The asset exceeds the remaining byte budget.', { status: 413, applied: false });
    }
    const contentRange = range ? `bytes ${range.start}-${range.end}/${metadata.sizeBytes}` : undefined;
    const body = await this.openFileBodyFromMetadata(ctx, metadata, { range, moveToShelf: options.moveToShelf });
    return { metadata, status: range ? 206 : 200, contentLength, ...(contentRange ? { contentRange } : {}), body };
  }

  /**
   * Opens a version's thumbnail from S3 after the caller's access is checked. On an S3 miss for an eligible
   * raster image, generates and caches the thumbnail inline under bounded concurrency before falling back to
   * queueing a worker job and streaming the original file.
   */
  async openAssetThumbnail(
    ctx: AuthContext,
    reference: AssetReference,
    options: { spec?: string; width?: number; enqueueOnMiss?: boolean; headOnly?: boolean; ifNoneMatch?: string | null } = {},
  ): Promise<{
    contentType: string;
    contentLength?: number;
    etag: string;
    cached: boolean;
    notModified?: boolean;
    body?: AsyncIterable<Uint8Array>;
  }> {
    const spec = options.spec ?? 'w320';
    const metadata = await this.getAssetVersionMetadata(ctx, reference, { allowTrash: true });
    const thumbKey = thumbnailKey(ctx.workspaceId, metadata.sha256, spec);
    assertTenantScopedKey(ctx.workspaceId, thumbKey);
    const expectedEtag = thumbnailEtag(metadata.sha256, spec);
    const expectedContentType = thumbnailContentTypeForSpec(spec);

    if (!options.headOnly && matchesIfNoneMatch(options.ifNoneMatch, expectedEtag, { allowWildcard: false })) {
      return {
        contentType: expectedContentType,
        contentLength: 0,
        etag: expectedEtag,
        cached: true,
        notModified: true,
      };
    }

    let prefetchedSourceBytes: Buffer | undefined;
    if (options.headOnly) {
      const thumbHead = await this.storage.headObject(thumbKey);
      if (thumbHead && thumbHead.contentLength > 0) {
        return {
          contentType: thumbHead.contentType ?? expectedContentType,
          contentLength: thumbHead.contentLength,
          etag: expectedEtag,
          cached: true,
        };
      }
    } else {
      let thumbObject: Awaited<ReturnType<StoragePort['getObjectStream']>> | null = null;
      if (this.storage.getObjectStreamIfExists) {
        thumbObject = await this.storage.getObjectStreamIfExists(thumbKey);
      } else {
        try {
          thumbObject = await this.storage.getObjectStream(thumbKey);
        } catch (error) {
          if (!isMissingStorageObjectError(error)) throw error;
        }
      }
      if (thumbObject && (thumbObject.contentLength === undefined || thumbObject.contentLength > 0)) {
        return {
          contentType: thumbObject.contentType ?? expectedContentType,
          ...(thumbObject.contentLength !== undefined ? { contentLength: thumbObject.contentLength } : {}),
          etag: expectedEtag,
          cached: true,
          body: nodeStreamChunks(thumbObject.stream),
        };
      }
      thumbObject?.stream.destroy();

      if (isInlineThumbnailEligible(spec, metadata.mimeType, metadata.sizeBytes)) {
        const inlineResult = await this.generateInlineThumbnail(ctx, metadata, thumbKey, spec);
        if (inlineResult?.rendered && inlineResult.rendered.byteLength > 0) {
          return {
            contentType: expectedContentType,
            contentLength: inlineResult.rendered.byteLength,
            etag: expectedEtag,
            cached: true,
            body: singleBufferChunks(inlineResult.rendered),
          };
        }
        prefetchedSourceBytes = inlineResult?.sourceBytes;
      }
    }

    const targetWidth = thumbnailWidthForSpec(spec, options.width);
    if (options.enqueueOnMiss !== false && (metadata.mimeType.startsWith('image/') || metadata.mimeType.startsWith('video/'))) {
      await this.queues
        .enqueueMediaIngest('image_thumbnail', {
          workspaceId: ctx.workspaceId,
          blobScope: 'workspace',
          sha256: metadata.sha256,
          spec,
          width: targetWidth,
          ...(metadata.location ? { location: metadata.location } : {}),
        })
        .catch(() => {});
    }

    if (metadata.mimeType.startsWith('image/')) {
      const body = options.headOnly
        ? undefined
        : prefetchedSourceBytes
          ? singleBufferChunks(prefetchedSourceBytes)
          : await this.openFileBodyFromMetadata(ctx, metadata, { moveToShelf: false });
      return {
        contentType: metadata.mimeType,
        contentLength: prefetchedSourceBytes ? prefetchedSourceBytes.byteLength : metadata.sizeBytes,
        etag: metadata.etag,
        cached: false,
        ...(body ? { body } : {}),
      };
    }

    throw new CloudError('NOT_FOUND', 'Thumbnail is being generated and is not yet available', {
      status: 404,
      details: { spec, assetId: reference.assetId, versionId: reference.versionId },
    });
  }

  /** Pilot can hold the writable mount for 15 seconds after reporting cancellation (OPEND-6857).
   * BullMQ retries at 1, 2, 4, 8, 16 and 32 seconds, even if the API process exits. */
  async queueCancelledOutputs(workspaceId: string, projectId: string, ownerUserId?: string): Promise<void> {
    await this.queues.enqueueMediaIngest(
      'index_chat_outputs',
      { workspaceId, projectId, ...(ownerUserId ? { ownerUserId } : {}) },
      {
        delay: 500,
        attempts: 7,
        backoff: { type: 'exponential', delay: 500 },
      },
    );
  }

  /**
   * Queues the media files of a Shelf project for the library (OPEND-6234): a game's files after an Agent turn, a
   * conversation upload in the attachments project, or what the Agent made in a conversation's outputs project
   * (OPEND-6755). Files whose recorded etag is unchanged are skipped here; each
   * `shelf_index` job is keyed by the file content, so repeating a call queues nothing new. The caller has already
   * checked that the project belongs to `workspaceId`.
   */
  async indexShelfFiles(input: {
    workspaceId: string;
    ownerUserId?: string;
    ownerMemberId?: string;
    projectId: string;
    revision: string;
    files: readonly ShelfIndexFile[];
    checkJobId?: string;
    checkPath?: string;
    source: 'game' | 'upload' | 'generated';
    game?: { id: string; title: string };
  }): Promise<{ queued: number; receipts: ShelfIndexReceipt[] }> {
    let expired: { path: string; jobId: string } | undefined;
    if (input.checkPath !== undefined) {
      if (!input.checkJobId || !/^shelfidx__[a-f0-9]{64}$/.test(input.checkJobId) || input.files.length) {
        throw new CloudError('INVALID_ARGUMENT', 'Receipt does not match this file and revision.', { status: 400, applied: false });
      }
      const job = await this.queues.shelfIndexPayload?.(input.checkJobId);
      if (job === undefined) {
        expired = { path: input.checkPath, jobId: input.checkJobId };
      } else {
        if (job.workspaceId !== input.workspaceId || job.projectId !== input.projectId
          || job.source !== input.source || job.gameId !== input.game?.id || job.path !== input.checkPath) {
          throw new CloudError('INVALID_ARGUMENT', 'Receipt does not match this file and revision.', { status: 400, applied: false });
        }
        // The original revision and etag must also reproduce the opaque job ID below.
        input = { ...input, revision: job.revision, files: [job] };
      }
    }
    const jobIdFor = (file: ShelfIndexFile) =>
      buildShelfIndexJobId(input.workspaceId, input.projectId, file.path, file.etag, input.revision);
    if (!expired && input.checkJobId !== undefined && (input.files.length !== 1 || input.checkJobId !== jobIdFor(input.files[0]))) {
      throw new CloudError('INVALID_ARGUMENT', 'Receipt does not match this file and revision.', { status: 400, applied: false });
    }
    const receipts: ShelfIndexReceipt[] = [];
    const media = input.files.filter(file => {
      if (INDEXABLE_MEDIA.test(file.path) && file.size > 0 && file.size <= MAX_ASSET_BYTES) return true;
      receipts.push({ path: file.path, status: 'failed', reason: 'invalid_media' });
      return false;
    });
    if (!expired && media.length === 0) return { queued: 0, receipts };
    const readKnown = (executor: Pick<Database, 'select'>) => executor
      .select({
        path: assetVersions.shelfPath, etag: assetVersions.shelfEtag, revision: assetVersions.shelfRevision, createdAt: assetVersions.createdAt,
        assetId: assets.id, versionId: assetVersions.id, versionAssetId: assetVersions.assetId,
      })
      .from(assetVersions)
      // Historical and trashed versions still suppress duplicate jobs, but cannot confirm availability.
      .leftJoin(assets, and(
        eq(assets.workspaceId, input.workspaceId),
        eq(assets.id, assetVersions.assetId),
        eq(assets.currentVersionId, assetVersions.id),
        eq(assets.trashed, false),
      ))
      .where(
        and(
          eq(assetVersions.workspaceId, input.workspaceId),
          eq(assetVersions.shelfProjectId, input.projectId),
          inArray(assetVersions.shelfPath, expired ? [expired.path] : media.map((file) => file.path)),
        ),
      );
    const known = input.source === 'generated'
      ? await this.db.transaction(async tx => {
          await lockChatOutputs(tx, input.workspaceId, input.projectId);
          return readKnown(tx);
        })
      : await readKnown(this.db);
    const deletedEtag = async (path: string) => {
      const [row] = await this.db.select({ etag: libraryShelfTombstones.shelfEtag })
        .from(libraryShelfTombstones).where(and(
          eq(libraryShelfTombstones.workspaceId, input.workspaceId),
          eq(libraryShelfTombstones.shelfProjectId, input.projectId),
          eq(libraryShelfTombstones.shelfPath, path),
        )).limit(1);
      return row?.etag;
    };
    // A user can make an older version current. Only deduplication follows creation order.
    const latest = new Map<string, (typeof known)[number]>();
    const active = new Map<string, (typeof known)[number]>();
    for (const row of known) {
      if (!row.path) continue;
      if (row.assetId && row.versionId) active.set(row.path, row);
      const seen = latest.get(row.path);
      if (!seen || row.createdAt > seen.createdAt) latest.set(row.path, row);
    }
    if (expired) {
      const { path, jobId } = expired;
      // An unchanged job may reuse a version from another revision. Try both known revisions,
      // never infer the receipt's content from the current path alone.
      const matches = (etag: string, revision: string) =>
        buildShelfIndexJobId(input.workspaceId, input.projectId, path, etag, revision) === jobId;
      const original = known.find(row => row.path === path && row.etag
        && (matches(row.etag, input.revision) || (row.revision && matches(row.etag, row.revision))));
      const current = active.get(path);
      const etag = original?.etag ?? await deletedEtag(path);
      if (!etag || (!original && !matches(etag, input.revision))) {
        return { queued: 0, receipts: [{ path, status: 'pending', jobId }] };
      }
      if (current?.assetId && current.versionId && current.etag === etag) {
        return { queued: 0, receipts: [{ path, status: 'confirmed', assetId: current.assetId, versionId: current.versionId }] };
      }
      return { queued: 0, receipts: [{ path, status: 'failed', reason: 'version_unavailable' }] };
    }
    let queued = 0;
    for (const file of media) {
      const row = active.get(file.path);
      if (row?.assetId && row.versionId && row.etag === file.etag) {
        receipts.push({ path: file.path, status: 'confirmed', assetId: row.assetId, versionId: row.versionId });
        continue;
      }
      if (latest.get(file.path)?.etag === file.etag) {
        receipts.push({ path: file.path, status: 'failed', reason: 'version_unavailable' });
        continue;
      }
      const jobId = jobIdFor(file);
      // A retained terminal job silently suppresses a duplicate BullMQ add. Do not report it as newly queued.
      const state = await this.queues.shelfIndexState?.(jobId);
      if (input.checkJobId !== undefined && (typeof state === 'object' || state === undefined)
        && await deletedEtag(file.path) === file.etag) {
        receipts.push({ path: file.path, status: 'failed', reason: 'version_unavailable' });
        continue;
      }
      if (typeof state === 'object') {
        // A worker may finish before its row is visible. Require both the original version and a different
        // active version of that asset at this path. Matching active content was handled above.
        const replaced = input.checkJobId !== undefined && row?.assetId === state.assetId
          && row.etag && row.versionId !== state.versionId
          && known.some(previous => previous.versionId === state.versionId && previous.versionAssetId === state.assetId
            && previous.path === file.path && previous.etag === file.etag);
        receipts.push(replaced
          ? { path: file.path, status: 'failed', reason: 'version_unavailable' }
          : { path: file.path, status: 'pending', jobId });
        continue;
      }
      if (state || input.checkJobId !== undefined) {
        receipts.push(state && state !== 'pending'
          ? { path: file.path, status: 'failed', reason: state }
          : { path: file.path, status: 'pending', jobId });
        continue;
      }
      await this.queues.enqueueMediaIngest('shelf_index', {
        workspaceId: input.workspaceId,
        ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}),
        ...(input.ownerMemberId ? { ownerMemberId: input.ownerMemberId } : {}),
        projectId: input.projectId,
        revision: input.revision,
        path: file.path,
        etag: file.etag,
        size: file.size,
        source: input.source,
        ...(input.game ? { gameId: input.game.id.slice(0, 128), gameTitle: input.game.title.slice(0, 200) || input.game.id.slice(0, 128) } : {}),
      });
      receipts.push({ path: file.path, status: 'pending', jobId });
      queued += 1;
    }
    return { queued, receipts };
  }

  /** Helper query verifying workspace has active non-trashed asset versions for references. */
  async resolveReferences(
    ctx: AuthContext,
    references: readonly AssetReference[],
  ): Promise<ResolvedAssetReference[]> {
    const resolved: ResolvedAssetReference[] = [];
    for (const ref of references) {
      const meta = await this.getAssetVersionMetadata(ctx, ref, { allowTrash: false });
      const assetRows = await this.db
        .select({ modality: assets.modality })
        .from(assets)
        .where(and(eq(assets.id, ref.assetId), eq(assets.workspaceId, ctx.workspaceId)))
        .limit(1);
      if (assetRows.length === 0) {
        throw new CloudError('ASSET_NOT_FOUND', 'Referenced asset not found', { status: 404 });
      }
      resolved.push({ ...meta, modality: assetRows[0].modality, ...(ref.role ? { role: ref.role } : {}) });
    }
    return resolved;
  }
}

export function isSqlUniqueViolation(error: unknown, constraintName?: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = err.code ?? err.cause?.code;
  const constraint = err.constraint ?? err.cause?.constraint;
  if (code !== '23505') return false;
  if (constraintName && constraint && constraint !== constraintName) return false;
  return true;
}

export function normalizeSqlCount(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

export function sqlNowExpr() {
  return sql`now()`;
}
