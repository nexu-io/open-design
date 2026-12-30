import { z } from 'zod';

export const QUEUE_NAMES = {
  mediaIngest: 'media-ingest',
  mcpImageIngest: 'mcp-image-ingest',
  mediaGenerate: 'media-generate',
  renderExport: 'render-export',
  blobGc: 'blob-gc',
} as const;
export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const JOB_KINDS = [
  'export_render',
  'media_generate',
  'media_ingest',
  'media_thumbnail',
  'archive_export',
  'archive_import',
  'game_trailer',
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STATES = [
  'queued',
  'running',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
] as const;
export type JobState = (typeof JOB_STATES)[number];

const uuidSchema = z.string().uuid();
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const blobScopeSchema = z.enum(['workspace', 'catalog']);
/** A file in Shelf pinned to a revision (OPEND-6234). */
const shelfLocationSchema = z.object({
  projectId: z.string().min(1).max(128),
  path: z.string().min(1).max(1024),
  revision: z.string().min(1).max(256),
  etag: z.string().min(1).max(256).optional(),
  size: z.number().int().nonnegative(),
});

// ---------------------------------------------------------------------------
// Queue 1: media-ingest (worker-media, concurrency 20-50)
// ---------------------------------------------------------------------------

export const uploadCommitPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  uploadId: uuidSchema,
  mcpImage: z.literal(true).optional(),
  userId: uuidSchema.optional(),
  ownerMemberId: z.string().min(1).max(128).optional(),
  purpose: z.enum(['library_asset', 'project_asset', 'project_archive']),
  targetProjectId: uuidSchema.optional(),
  targetAssetId: uuidSchema.optional(),
  parentVersionId: uuidSchema.optional(),
  targetPath: z.string().max(240).optional(),
  name: z.string().min(1).max(200),
  requestId: z.string().min(1).max(128).optional(),
  expectedModality: z.enum(['image', 'video', 'audio']).optional(),
  expectedSha256: sha256Schema.optional(),
});

export const urlFetchPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  userId: uuidSchema.optional(),
  ownerMemberId: z.string().min(1).max(128).optional(),
  url: z.string().url().max(2048),
  targetProjectId: uuidSchema.optional(),
  targetAssetId: uuidSchema.optional(),
  targetPath: z.string().max(240).optional(),
  parentVersionId: uuidSchema.optional(),
  itemId: z.string().max(128).optional(),
  name: z.string().min(1).max(200),
  requestId: z.string().min(1).max(128),
  expectedModality: z.enum(['image', 'video', 'audio']).optional(),
  expectedSha256: sha256Schema.optional(),
});

export const mediaProbePayloadSchema = z.object({
  workspaceId: uuidSchema,
  blobScope: blobScopeSchema,
  sha256: sha256Schema,
  s3Key: z.string().min(1).max(512),
  projectId: uuidSchema.optional(),
});

export const imageThumbnailPayloadSchema = z.object({
  workspaceId: uuidSchema,
  blobScope: blobScopeSchema,
  sha256: sha256Schema,
  spec: z.string().regex(/^[a-z0-9_-]{1,64}$/),
  width: z.number().int().min(16).max(2048),
  height: z.number().int().min(16).max(2048).optional(),
  timestampSec: z.number().min(0).optional(),
  projectId: uuidSchema.optional(),
  /** Library versions in Shelf are read from here instead of the S3 blob store. */
  location: shelfLocationSchema.optional(),
});

export const extractWaveformPeaksPayloadSchema = z.object({
  workspaceId: uuidSchema,
  blobScope: blobScopeSchema,
  sha256: sha256Schema,
  samples: z.number().int().min(16).max(16384).default(2048),
  projectId: uuidSchema.optional(),
});

export const generateVideoSpritePayloadSchema = z.object({
  workspaceId: uuidSchema,
  blobScope: blobScopeSchema,
  sha256: sha256Schema,
  projectId: uuidSchema.optional(),
  durationSec: z.number().positive().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

export const loudnessClipSchema = z.object({
  mediaStart: z.number().finite().nonnegative(),
  duration: z.number().finite().positive().nullable(),
  playbackRate: z.number().finite().positive(),
  volume: z.number().finite().nonnegative(),
}).refine(({ mediaStart, duration, playbackRate }) => {
  const span = duration === null ? 0 : duration * playbackRate;
  return (duration === null || span > 0) && (mediaStart + span) * 1e6 <= Number.MAX_SAFE_INTEGER;
});

export const loudnessNormalizePayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  projectId: uuidSchema,
  blobScope: blobScopeSchema,
  sha256: sha256Schema,
  targetPath: z.string().min(1).max(240),
  clip: loudnessClipSchema.optional(),
  targetLufs: z.number().min(-36).max(-5).default(-16),
});

export const freezeFramePayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  projectId: uuidSchema,
  blobScope: blobScopeSchema,
  sha256: sha256Schema,
  timestampSec: z.number().min(0),
  targetPath: z.string().min(1).max(240),
});

export const extractAssetReadPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  assetId: uuidSchema,
  versionId: uuidSchema,
  timestamps: z.array(z.number().min(0)).max(4).optional(),
  start: z.number().min(0).optional(),
  duration: z.number().min(0.1).max(15).optional(),
});

/** What `extract_asset_read` returns: preview locations in object storage, never the media bytes themselves. */
export type ExtractAssetReadJobResult = {
  previews: Array<{
    key: string;
    mimeType: string;
    bytes: number;
    width?: number;
    height?: number;
    timestamp?: number;
    start?: number;
    duration?: number;
  }>;
};

export const inlineVideoPreviewPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  exportJobId: uuidSchema,
  sourceS3Key: z.string().min(1).max(512),
  sourceSha256: sha256Schema,
});

export const generatePreviewProxyPayloadSchema = z.object({
  kind: z.literal('generate_preview_proxy').default('generate_preview_proxy'),
  workspaceId: uuidSchema,
  sha256: sha256Schema,
  mimeType: z.string().min(1).max(128),
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  projectId: uuidSchema.optional(),
});

/**
 * Index one media file of a game (or a conversation upload) into the library: read it at `revision`, probe it,
 * store a thumbnail and record a version pointing at the file. The file itself stays where it is.
 */
export const shelfIndexPayloadSchema = z.object({
  workspaceId: uuidSchema,
  ownerUserId: uuidSchema.optional(),
  ownerMemberId: z.string().min(1).max(128).optional(),
  projectId: z.string().min(1).max(128),
  revision: z.string().min(1).max(256),
  path: z.string().min(1).max(1024),
  etag: z.string().min(1).max(256),
  size: z.number().int().nonnegative(),
  source: z.enum(['game', 'upload', 'generated']),
  displayName: z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/).optional(),
  gameId: z.string().min(1).max(128).optional(),
  gameTitle: z.string().min(1).max(200).optional(),
});

/**
 * Move a library version written before the Shelf library from the S3 blob store into Shelf. Queued when such a
 * version's file is read, so old versions move lazily as they are used.
 */
export const libraryMovePayloadSchema = z.object({
  workspaceId: uuidSchema,
  versionId: uuidSchema,
});

/**
 * Save a finished cloud export to the workspace asset library (OPEND-6767). `jobId` is the `media_ingest` job that
 * records the save; its ID and the saved asset version derive from the export job, so a retry saves once.
 */
export const exportArchivePayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  exportJobId: uuidSchema,
});

/**
 * Copy media a project upload committed into the workspace library (OPEND-6773), so other projects can reuse it.
 * `sourceId` is the upload job or instant-commit ticket that committed the project file; it keys the copy's IDs.
 */
export const LIBRARY_COPY_NAME_MAX = 200;

/** A library copy's asset name: at most `LIBRARY_COPY_NAME_MAX` UTF-16 units, never ending in half a surrogate pair. */
export function libraryCopyName(name: string): string {
  let clipped = name.slice(0, LIBRARY_COPY_NAME_MAX);
  if (/[\uD800-\uDBFF]$/.test(clipped)) clipped = clipped.slice(0, -1);
  return clipped || 'media';
}

export const libraryCopyPayloadSchema = z.object({
  workspaceId: uuidSchema,
  ownerUserId: uuidSchema.optional(),
  ownerMemberId: z.string().min(1).max(128).optional(),
  sha256: sha256Schema,
  sourceId: uuidSchema,
  name: z.string().min(1).max(LIBRARY_COPY_NAME_MAX),
});

export const syncPrismGameBundlesPayloadSchema = z.object({
  environment: z.enum(['dev', 'prod']),
  publicationId: uuidSchema,
  mainUrl: z.string().url().optional(),
});

export const mediaIngestJobSchemas = {
  upload_commit: uploadCommitPayloadSchema,
  url_fetch: urlFetchPayloadSchema,
  media_probe: mediaProbePayloadSchema,
  image_thumbnail: imageThumbnailPayloadSchema,
  extract_waveform_peaks: extractWaveformPeaksPayloadSchema,
  generate_video_sprite: generateVideoSpritePayloadSchema,
  loudness_normalize: loudnessNormalizePayloadSchema,
  freeze_frame: freezeFramePayloadSchema,
  extract_asset_read: extractAssetReadPayloadSchema,
  inline_video_preview: inlineVideoPreviewPayloadSchema,
  generate_preview_proxy: generatePreviewProxyPayloadSchema,
  shelf_index: shelfIndexPayloadSchema,
  index_chat_outputs: z.object({
    workspaceId: uuidSchema,
    projectId: z.string().min(1).max(128),
    ownerUserId: uuidSchema.optional(),
    ownerMemberId: z.string().min(1).max(128).optional(),
  }),
  library_move: libraryMovePayloadSchema,
  export_archive: exportArchivePayloadSchema,
  library_copy: libraryCopyPayloadSchema,
  sync_prism_game_bundles: syncPrismGameBundlesPayloadSchema,
} as const;

export type MediaIngestJobName = keyof typeof mediaIngestJobSchemas;
export type MediaIngestPayloadMap = {
  [K in MediaIngestJobName]: z.infer<(typeof mediaIngestJobSchemas)[K]>;
};

// ---------------------------------------------------------------------------
// Queue 2: media-generate (worker-media, attempts: 1 — never auto-repay!)
// ---------------------------------------------------------------------------

export const generateMediaPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
});

export const resumeGenerationPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  remoteId: z.string().min(1).max(200),
});

export const MAX_MEDIA_SAVE_PENDING_RETRIES = 10;

export const retrySaveGenerationPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  saveRetryCount: z.number().int().min(0).max(MAX_MEDIA_SAVE_PENDING_RETRIES).optional(),
  saveRetryCycle: z.number().int().min(1).optional(),
  saveRetryToken: uuidSchema.optional(),
});

/**
 * Reads the requestId of the retry_save call that started a media job's current save.
 * The API writes it when a retry starts and the worker keeps it when that save completes,
 * so both sides must read it the same way.
 */
export function readRetrySaveRequestId(resultJson: unknown): string | null {
  if (!resultJson || typeof resultJson !== 'object' || Array.isArray(resultJson)) return null;
  const value = (resultJson as Record<string, unknown>).retrySaveRequestId;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export const mediaGenerateJobSchemas = {
  generate_media: generateMediaPayloadSchema,
  resume_generation: resumeGenerationPayloadSchema,
  retry_save_generation: retrySaveGenerationPayloadSchema,
} as const;

export type MediaGenerateJobName = keyof typeof mediaGenerateJobSchemas;
export type MediaGeneratePayloadMap = {
  [K in MediaGenerateJobName]: z.infer<(typeof mediaGenerateJobSchemas)[K]>;
};

// ---------------------------------------------------------------------------
// Queue 3: render-export (worker-render, concurrency 1-2, attempts: 1)
// ---------------------------------------------------------------------------

export const exportRenderPayloadSchema = z.object({
  jobId: uuidSchema,
  workspaceId: uuidSchema,
  projectId: uuidSchema,
  versionId: uuidSchema,
  revision: sha256Schema,
  compositionPath: z.string().max(240).optional(),
  outputName: z.string().min(1).max(255),
  format: z.enum(['mp4', 'mov', 'webm', 'gif']).default('mp4'),
  phase1: z.boolean().default(true),
  userId: z.string().min(1).max(256).optional(),
  externalWorkspaceId: z.string().min(1).max(128).optional(),
  workspaceType: z.enum(['personal', 'team', 'none']).optional(),
  attemptNo: z.number().int().min(1).optional(),
  hasManualEdit: z.boolean().optional(),
  chatId: z.string().min(1).max(128).optional(),
  caller: z.enum(['user', 'own_agent', 'external_client']).optional(),
  clientApp: z.string().min(1).max(64).optional(),
  traceId: z.string().min(1).max(128).optional(),
  workId: uuidSchema.optional(),
  exportRoute: z.enum(['mcp', 'studio']).optional(),
  skipArchive: z.boolean().optional(),
  isSynthetic: z.boolean().optional(),
  telemetryOptOut: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  expected: z
    .object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      fps: z.number().positive(),
      duration: z.number().positive(),
      audio: z.enum(['silent', 'optional', 'required']),
    })
    .optional(),
});

export const renderThumbnailPayloadSchema = z.object({
  workspaceId: uuidSchema,
  projectId: uuidSchema,
  versionId: uuidSchema.optional(),
  revision: sha256Schema,
  compositionPath: z.string().min(1).max(240),
  cacheKey: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
  timeSec: z.number().min(0).default(0),
  width: z.number().int().min(32).max(1920).default(320),
  height: z.number().int().min(32).max(1080).default(180),
});

export const catalogFilmstripFileSchema = z.object({
  path: z.string().min(1).max(240),
  sha256: sha256Schema,
  sizeBytes: z.number().int().nonnegative().max(256 * 1024 * 1024),
  mimeType: z.string().min(1).max(128),
  remoteUrl: z.string().url().max(2048),
});

export const bakeCatalogFilmstripsPayloadSchema = z.object({
  templateId: z.string().min(1).max(128),
  catalogVersion: z.string().min(1).max(256),
  templateBakeHash: sha256Schema,
  formatVersion: z.number().int().positive().default(1),
  files: z.array(catalogFilmstripFileSchema).min(1).max(512),
});

/**
 * Records a game trailer's gameplay clips on `worker-render` (OPEND-6533). The api has put the game revision under
 * `gameTrailerStagingPrefix(workspaceId, runId)`; the worker reads only that, never Shelf or the person's credentials.
 */
export const gameTrailerRecordPayloadSchema = z.object({
  workspaceId: uuidSchema,
  runId: uuidSchema,
  gameId: z.string().min(1).max(128),
  mode: z.enum(['default', 'playable_fail_close']).default('default'),
});

export const renderExportJobSchemas = {
  export_render: exportRenderPayloadSchema,
  render_thumbnail: renderThumbnailPayloadSchema,
  bake_catalog_filmstrips: bakeCatalogFilmstripsPayloadSchema,
  game_trailer_record: gameTrailerRecordPayloadSchema,
  game_trailer_scoped: z.object({ workspaceId: uuidSchema, runId: uuidSchema, dispatchId: uuidSchema }).strict(),
} as const;

export type RenderExportJobName = keyof typeof renderExportJobSchemas;
export type RenderExportPayloadMap = {
  [K in RenderExportJobName]: z.infer<(typeof renderExportJobSchemas)[K]>;
};

// ---------------------------------------------------------------------------
// Queue 4: blob-gc (worker-media repeatable sweeper)
// ---------------------------------------------------------------------------

/** Default 7-day grace window before Mark-and-Sweep CAS GC physically deletes unreferenced blobs. */
export const DEFAULT_BLOB_GC_GRACE_SECONDS = 604_800;

export const sweepUnreferencedBlobsPayloadSchema = z.object({
  batchSize: z.number().int().min(1).max(2000).default(500),
  graceSeconds: z.number().int().min(0).default(DEFAULT_BLOB_GC_GRACE_SECONDS),
});

export const sweepExpiredUploadsPayloadSchema = z.object({
  batchSize: z.number().int().min(1).max(2000).default(500),
});

export const sweepExpiredReceiptsPayloadSchema = z.object({
  batchSize: z.number().int().min(1).max(5000).default(1000),
});

export const blobGcJobSchemas = {
  create_text_checkpoints: z.object({ batchSize: z.number().int().min(1).max(32).default(8) }),
  sweep_unreferenced_blobs: sweepUnreferencedBlobsPayloadSchema,
  sweep_expired_uploads: sweepExpiredUploadsPayloadSchema,
  sweep_expired_receipts: sweepExpiredReceiptsPayloadSchema,
} as const;

export type BlobGcJobName = keyof typeof blobGcJobSchemas;
export type BlobGcPayloadMap = {
  [K in BlobGcJobName]: z.infer<(typeof blobGcJobSchemas)[K]>;
};
