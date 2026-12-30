import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { UnrecoverableError } from 'bullmq';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import sharp from 'sharp';
import { ShelfError } from '@powerformer-internal/shelf-sdk';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { verificationBinaries } from '../../scripts/verify-export.ts';
import { classifyMonetizationGateError } from '../../shared/monetization-gate.ts';
import { computeProjectRevision } from '../../shared/project-validation.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { PAT_SCOPES } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import {
  DEFAULT_BLOB_GC_GRACE_SECONDS,
  type MediaIngestJobName,
  type MediaIngestPayloadMap,
  shelfIndexPayloadSchema,
} from '../../src/contracts/jobs.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import {
  finalizeBlobDeletion,
  markZeroRefForDeletion,
  normalizeBlobRefDeltas,
  reconcileDriftedBlobRefCounts,
  type PreviewProxyMetadata,
} from '../../src/db/cas.ts';
import type { Database } from '../../src/db/client.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { assets, assetVersions, uploadTickets, workspaceBlobs } from '../../src/db/schema/blobs-assets.ts';
import { FAKE_LIBRARY_PROJECT, FakeLibraryFileStore } from './fake-library-store.ts';
import { evalW, type Row } from './api-test-pg-where.ts';
import {
  deterministicUuid,
  libraryStorageLimit,
  readLibraryBuffer,
  ShelfLibraryFileStore,
  versionLocation,
} from '../../src/services/shelf-asset-store.ts';
import { buildSavePendingRetryJobId } from '../../src/workers/media-queue-policy.ts';
import { retrySaveWorkspaceMediaJob } from '../../src/entrypoints/media-job-lifecycle.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import {
  projectFiles,
  projectHistoryEntries,
  projectVersionFiles,
  projectVersions,
} from '../../src/db/schema/project-files.ts';
import { projects } from '../../src/db/schema/projects.ts';
import { createLogger } from '../../src/infra/logger.ts';
import {
  buildPreviewProxyJobId,
  buildShelfIndexJobId,
  buildWaveformPeaksJobId,
  QueueService,
  validateMediaIngestPayload,
} from '../../src/infra/queues.ts';
import { jobChannel, projectChannel } from '../../src/infra/redis.ts';
import {
  blobDerivedPrefix,
  blobThumbnailsPrefix,
  derivedAssetKey,
  exportKey,
  StorageService,
  thumbnailKey,
  uploadLicenseStagingKey,
  uploadStagingKey,
  workspaceBlobKey,
} from '../../src/infra/storage.ts';
import {
  CloudImportAssetsService,
  resolveProjectAssetTargetPath,
  type ImportAssetsStore,
  type UploadTicketRecord,
} from '../../src/mcp/import-assets.ts';
import {
  runBlobGcSweep,
  sweepExpiredUploads,
  sweepUnreferencedBlobs,
} from '../../src/workers/blob-gc.ts';
import {
  GATEWAY_ERROR_MESSAGES,
  GatewayError,
} from '../../src/services/model-gateway.ts';
import {
  OpenDesignModelGateway,
  type ModelCatalogCache,
} from '../../src/services/opendesign-adapter.ts';
import { buildMediaWorkerFailureLogFields } from '../../src/workers/worker.ts';
import {
  CLOUD_MEDIA_MODALITY_POLL_TIMEOUT_MS,
  DEFAULT_SAVE_PENDING_RETRY_DELAYS_MS,
  processMediaGenerateJob,
  resolveCloudMediaPollTimeoutMs,
  type PlatformModelGateway,
} from '../../src/workers/media-generate.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { MediaJobCancelledError } from '../../src/workers/media-queue-policy.ts';
import {
  metricsRegistry,
  recordMediaAssetPersist,
  resetMetricsForTests,
} from '../../src/observability/metrics.ts';
import {
  AsyncSemaphore,
  type MediaIngestDeps,
  buildVideoProxyFilterGraph,
  classifyPreviewProxyTarget,
  computeSpriteSamplingPlan,
  computeSpriteTileDimensions,
  computeVideoProxyBitratePlan,
  computeVideoProxyDimensions,
  handleExportArchiveJob,
  handleExtractAssetReadJob,
  handleExtractWaveformPeaksJob,
  handleFreezeFrameJob,
  handleGeneratePreviewProxyJob,
  handleGenerateVideoSpriteJob,
  handleImageThumbnailJob,
  handleLoudnessNormalizeJob,
  handleMediaProbeJob,
  handleUploadCommitJob,
  handleShelfIndexJob,
  handleLibraryMoveJob,
  handleUrlFetchJob,
  processMediaIngestJob,
  safePublicHttpsFetchToFile,
} from '../../src/workers/media-ingest.ts';
import { createFakeDb, InMemoryStorage, JID_A, PID_A, UID_A, WID_A } from './worker-media-fixtures.ts';
const execFileAsync = promisify(execFile);
const JID_B = '55555555-5555-4555-8555-555555555555';
const SHA_A = 'a'.repeat(64);
const SILENT_LOGGER = createLogger({ level: 'error', sink: () => {} });
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}
function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
/** Build a valid PNG with an explicit SDR gAMA chunk so stripSdrPngColourTags actually transforms it. */
async function buildPngWithSdrGamaChunk(): Promise<Buffer> {
  const basePng = await sharp({
    create: { width: 32, height: 32, channels: 4, background: { r: 40, g: 120, b: 220, alpha: 1 } },
  })
    .png()
    .toBuffer();
  // Insert gAMA chunk right after PNG signature (8 bytes) + IHDR chunk (25 bytes = 4 len + 4 type + 13 data + 4 crc).
  const gamaData = Buffer.alloc(4);
  gamaData.writeUInt32BE(45455, 0); // standard sRGB gamma 1/2.2
  const gamaChunk = makePngChunk('gAMA', gamaData);
  const insertOffset = 8 + 25;
  return Buffer.concat([basePng.subarray(0, insertOffset), gamaChunk, basePng.subarray(insertOffset)]);
}
describe('worker-media: upload_commit, SDR PNG stripping, Upload-Before-Reference CAS & /tmp cleanup', () => {
  it('streams staged PNG, strips SDR gAMA tag, writes the library file to Shelf BEFORE PG tx, deletes staging, and cleans /tmp', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-media-'));
    try {
      const storage = new InMemoryStorage();
      const rawPng = await buildPngWithSdrGamaChunk();
      assert.ok(rawPng.includes(Buffer.from('gAMA', 'ascii')), 'Test fixture must contain gAMA chunk');
      const rawSha = createHash('sha256').update(rawPng).digest('hex');
      const stagingKey = uploadStagingKey(WID_A, UID_A);
      await storage.putObject(stagingKey, rawPng, 'image/png');
      storage.trace.length = 0;
      const published: Array<{ channel: string; payload: unknown }> = [];
      const orderTrace: string[] = [];
      const library = new FakeLibraryFileStore();
      const libraryPut = library.put.bind(library);
      library.put = async (input) => {
        orderTrace.push(`shelf:put:${input.versionId}`);
        return libraryPut(input);
      };
      const ticketRow = {
        id: UID_A,
        workspaceId: WID_A,
        userId: UID_A,
        purpose: 'library_asset',
        targetProjectId: null,
        targetAssetId: null,
        targetPath: null,
        filename: 'photo.png',
        expectedMimeType: 'image/png',
        expectedModality: 'image',
        expectedSha256: rawSha,
        maxBytes: 1_000_000,
        s3StagingKey: stagingKey,
        licenseS3StagingKey: null,
        licenseFilename: null,
        licenseMaxBytes: null,
        state: 'uploaded',
        requestId: 'req-1',
        resultPayload: null,
        error: null,
        expiresAt: new Date(Date.now() + 60_000),
      };
      const db = createFakeDb({
        selectQueue: [[ticketRow]],
        trace: orderTrace,
      });
      const result = await handleUploadCommitJob(
        {
          db,
          storage,
          eventBus: {
            publish: async (channel, payload) => {
              published.push({ channel, payload });
              return 1;
            },
          },
          logger: SILENT_LOGGER,
          workerId: 'media-test-1',
          tmpBaseDir: tmpRoot,
          probeMedia: async (filePath) => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: (await stat(filePath)).size,
            width: 32,
            height: 32,
          }),
          applyBlobDeltas: async () => {
            orderTrace.push('cas:applyDeltas');
          },
          library,
        },
        {
          jobId: JID_A,
          workspaceId: WID_A,
          uploadId: UID_A,
          purpose: 'library_asset',
          name: 'Hero Photo',
        },
      );
      const finalSha = String(result.sha256);
      assert.notEqual(finalSha, rawSha, 'Stripping SDR gAMA chunk must change the recorded sha256');
      // The library file is in Shelf, without the gAMA chunk; nothing is written to the S3 blob store.
      const stored = library.bytesAt(`${result.assetId}/${result.versionId}/media.png`);
      assert.ok(stored);
      assert.equal(stored.includes(Buffer.from('gAMA', 'ascii')), false);
      assert.equal(createHash('sha256').update(stored).digest('hex'), finalSha);
      assert.equal(storage.objects.has(workspaceBlobKey(WID_A, finalSha)), false);
      assert.equal(storage.objects.has(thumbnailKey(WID_A, finalSha, 'w320')), false);
      assert.equal(result.thumbnailKey, undefined);
      // Write-Before-Reference: the Shelf write happens before the PG transaction, and no CAS reference is taken.
      const shelfPutIdx = orderTrace.findIndex((entry) => entry.startsWith('shelf:put:'));
      const txBeginIdx = orderTrace.indexOf('db:tx:begin');
      assert.ok(shelfPutIdx >= 0 && txBeginIdx > shelfPutIdx);
      assert.equal(orderTrace.includes('cas:applyDeltas'), false);

      // Verify staging object was deleted after commit and Redis ready event was published.
      assert.equal(storage.objects.has(stagingKey), false);
      assert.ok(published.some((e) => e.channel === jobChannel(JID_A) && (e.payload as { state: string }).state === 'completed'));

      // Verify /tmp/om-ingest-<jobId> was wiped.
      await assert.rejects(() => access(path.join(tmpRoot, `om-ingest-${JID_A}`)));
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('promotes project_asset WOFF2 font + companion license without ffprobe and rejects project_archive', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-font-'));
    try {
      const storage = new InMemoryStorage();
      const fontBytes = Buffer.concat([Buffer.from('wOF2', 'ascii'), Buffer.alloc(64, 0x2a)]);
      const licenseBytes = Buffer.from('SIL Open Font License 1.1\n', 'utf8');
      const fontSha = createHash('sha256').update(fontBytes).digest('hex');
      const licenseSha = createHash('sha256').update(licenseBytes).digest('hex');

      const mainStagingKey = uploadStagingKey(WID_A, UID_A);
      const licStagingKey = uploadLicenseStagingKey(WID_A, UID_A);
      await storage.putObject(mainStagingKey, fontBytes, 'font/woff2');
      await storage.putObject(licStagingKey, licenseBytes, 'text/plain; charset=utf-8');

      const ticketRow = {
        id: UID_A,
        workspaceId: WID_A,
        userId: UID_A,
        purpose: 'project_asset',
        targetProjectId: PID_A,
        targetAssetId: null,
        targetPath: 'assets/fonts/Inter-Bold.woff2',
        filename: 'Inter-Bold.woff2',
        expectedMimeType: 'font/woff2',
        expectedModality: null,
        expectedSha256: fontSha,
        maxBytes: 100_000,
        s3StagingKey: mainStagingKey,
        licenseS3StagingKey: licStagingKey,
        licenseFilename: 'OFL.txt',
        licenseMaxBytes: 10_000,
        state: 'uploaded',
        requestId: 'req-font-upload',
        resultPayload: null,
        error: null,
        expiresAt: new Date(Date.now() + 60_000),
      };

      const appliedDeltas: Array<{ sha256: string; delta: number }> = [];
      let ffprobeCalled = false;
      const db = createFakeDb({
        selectQueue: [
          [ticketRow], // load ticket
          [{ id: PID_A, trashed: false, currentVersionNumber: 1, currentHistorySeq: 1 }], // lock parent project row FOR UPDATE
          [], // existing project_files
          [{ maxVer: 1 }], // MAX(project_versions.version_number)
          [{ maxSeq: 1 }], // MAX(project_history_entries.seq)
          [{ id: '66666666-6666-4666-8666-666666666666' }], // parent history entry
        ],
      });

      const res = await handleUploadCommitJob(
        {
          db,
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-font-1',
          tmpBaseDir: tmpRoot,
          probeMedia: async () => {
            ffprobeCalled = true;
            throw new Error('ffprobe must not run for WOFF2 font uploads');
          },
          applyBlobDeltas: async (_tx, _wid, deltas) => {
            for (const d of deltas) appliedDeltas.push({ sha256: d.sha256, delta: d.delta });
          },
        },
        {
          jobId: JID_A,
          workspaceId: WID_A,
          uploadId: UID_A,
          purpose: 'project_asset',
          targetProjectId: PID_A,
          targetPath: 'assets/fonts/Inter-Bold.woff2',
          name: 'Inter-Bold.woff2',
        },
      );

      assert.equal(ffprobeCalled, false);
      assert.equal(res.modality, 'font');
      assert.equal(res.mimeType, 'font/woff2');
      assert.equal(res.projectPath, 'assets/fonts/Inter-Bold.woff2');
      assert.equal(res.licenseProjectPath, 'assets/fonts/OFL.txt');
      assert.equal(res.projectVersionNumber, 2);
      assert.equal(
        res.projectRevision,
        computeProjectRevision([
          { path: 'assets/fonts/Inter-Bold.woff2', size: fontBytes.byteLength, hash: fontSha },
          { path: 'assets/fonts/OFL.txt', size: licenseBytes.byteLength, hash: licenseSha },
        ]),
      );
      assert.ok(storage.objects.has(workspaceBlobKey(WID_A, fontSha)));
      assert.ok(storage.objects.has(workspaceBlobKey(WID_A, licenseSha)));
      assert.equal(storage.objects.has(mainStagingKey), false);
      assert.equal(storage.objects.has(licStagingKey), false);
      assert.equal(appliedDeltas.length, 2);
      assert.deepEqual(
        appliedDeltas,
        normalizeBlobRefDeltas([
          { sha256: fontSha, delta: 2 },
          { sha256: licenseSha, delta: 2 },
        ]).map(({ sha256, delta }) => ({ sha256, delta })),
      );

      // Explicit rejection of purpose === 'project_archive' (must never fall through into library_asset).
      const archiveTicket = { ...ticketRow, purpose: 'project_archive', licenseS3StagingKey: null, expectedSha256: null };
      await storage.putObject(mainStagingKey, Buffer.from('PK\x03\x04dummy-zip-content'), 'application/zip');
      const archiveDb = createFakeDb({ selectQueue: [[archiveTicket]] });
      await assert.rejects(
        () =>
          handleUploadCommitJob(
            {
              db: archiveDb,
              storage,
              eventBus: { publish: async () => 1 },
              logger: SILENT_LOGGER,
              workerId: 'media-font-1',
              tmpBaseDir: tmpRoot,
            },
            {
              jobId: JID_B,
              workspaceId: WID_A,
              uploadId: UID_A,
              purpose: 'project_archive',
              name: 'export.zip',
            },
          ),
        { code: 'INVALID_ARGUMENT' },
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: url_fetch SSRF & DNS-Pinning Checks', () => {
  it('blocks private IP and Fake-IP DNS answers when ALLOW_DOH_FAKEIP_FALLBACK=false', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-ssrf-'));
    try {
      const dest = path.join(tmpRoot, 'out.bin');
      await assert.rejects(
        () =>
          safePublicHttpsFetchToFile('https://public.example.com/clip.mp4', dest, {
            allowDohFakeIpFallback: false,
            resolveDns: async () => [{ address: '127.0.0.1', family: 4 }],
          }),
        { code: 'SSRF_BLOCKED' },
      );

      await assert.rejects(
        () =>
          safePublicHttpsFetchToFile('https://public.example.com/clip.mp4', dest, {
            allowDohFakeIpFallback: false,
            resolveDns: async () => [{ address: '169.254.169.254', family: 4 }],
          }),
        { code: 'SSRF_BLOCKED' },
      );

      await assert.rejects(
        () =>
          safePublicHttpsFetchToFile('https://public.example.com/clip.mp4', dest, {
            allowDohFakeIpFallback: false,
            resolveDns: async () => [{ address: '198.18.0.2', family: 4 }],
          }),
        { code: 'SSRF_BLOCKED' },
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('promotes validated url_fetch downloads into the Shelf library identically to upload_commit', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-urlfetch-'));
    try {
      const storage = new InMemoryStorage();
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const db = createFakeDb({});
      const published: Array<{ channel: string; payload: unknown }> = [];
      let appliedDeltaCount = 0;
      const library = new FakeLibraryFileStore();

      const promoted = await handleUrlFetchJob(
        {
          db,
          storage,
          eventBus: {
            publish: async (channel, payload) => {
              published.push({ channel, payload });
              return 1;
            },
          },
          logger: SILENT_LOGGER,
          workerId: 'media-test-1',
          tmpBaseDir: tmpRoot,
          fetchPublicUrlToFile: async (_url, destPath) => {
            await writeFile(destPath, pngBytes);
            return {
              finalUrl: 'https://cdn.example.com/image.png',
              bytes: pngBytes.byteLength,
              sha256: createHash('sha256').update(pngBytes).digest('hex'),
            };
          },
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 16,
            height: 16,
          }),
          applyBlobDeltas: async (_tx, _wid, deltas) => {
            appliedDeltaCount += deltas.length;
          },
          library,
        },
        {
          jobId: JID_B,
          workspaceId: WID_A,
          url: 'https://cdn.example.com/image.png',
          name: 'Remote Image',
          requestId: 'req-url-ok',
        },
      );

      assert.equal(appliedDeltaCount, 0);
      assert.equal(storage.objects.has(workspaceBlobKey(WID_A, String(promoted.sha256))), false);
      assert.deepEqual(library.bytesAt(`${promoted.assetId}/${promoted.versionId}/media.png`), pngBytes);
      assert.ok(published.some((p) => p.channel === jobChannel(JID_B)));
      await assert.rejects(() => access(path.join(tmpRoot, `om-ingest-${JID_B}`)));
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: Offloaded Studio Jobs (#11 §3)', () => {
  it('handles image_thumbnail, extract_waveform_peaks, loudness_normalize, and freeze_frame writing derived S3 keys', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-studio-media-'));
    try {
      const storage = new InMemoryStorage();
      const pngBytes = await sharp({
        create: { width: 64, height: 64, channels: 4, background: { r: 200, g: 50, b: 50, alpha: 1 } },
      })
        .png()
        .toBuffer();
      const pngSha = createHash('sha256').update(pngBytes).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, pngSha), pngBytes, 'image/png');
      await storage.putObject(workspaceBlobKey(WID_A, SHA_A), Buffer.from('fake-av-stream'), 'video/mp4');

      const db = createFakeDb({});
      const published: Array<{ channel: string; payload: unknown }> = [];
      const baseDeps = {
        db,
        storage,
        eventBus: {
          publish: async (channel: string, payload: unknown) => {
            published.push({ channel, payload });
            return 1;
          },
        },
        logger: SILENT_LOGGER,
        workerId: 'media-test-1',
        tmpBaseDir: tmpRoot,
      };

      // 1. image_thumbnail
      const thumbRes = await handleImageThumbnailJob(
        {
          ...baseDeps,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 64,
            height: 64,
          }),
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: pngSha,
          spec: 'w32',
          width: 32,
        },
      );
      assert.equal(thumbRes.key, thumbnailKey(WID_A, pngSha, 'w32'));
      assert.ok(storage.objects.has(thumbRes.key));

      // 1b. image_thumbnail WebP spec writes image/webp to a .webp key
      const webpThumbRes = await handleImageThumbnailJob(
        {
          ...baseDeps,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 64,
            height: 64,
          }),
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: pngSha,
          spec: 'w640_webp',
          width: 640,
        },
      );
      assert.equal(webpThumbRes.key, thumbnailKey(WID_A, pngSha, 'w640_webp'));
      assert.ok(webpThumbRes.key.endsWith('/w640_webp.webp'));
      assert.equal(storage.objects.get(webpThumbRes.key)?.contentType, 'image/webp');
      const webpMeta = await sharp(storage.objects.get(webpThumbRes.key)!.bytes).metadata();
      assert.equal(webpMeta.format, 'webp');

      // 2. extract_waveform_peaks
      const peaksRes = await handleExtractWaveformPeaksJob(
        {
          ...baseDeps,
          probeMedia: async () => ({
            modality: 'audio',
            mimeType: 'audio/wav',
            extension: 'wav',
            sizeBytes: 100,
            durationSec: 2,
          }),
          runFfmpegCommand: async (_bin, args) => {
            const outFile = args.at(-1)!;
            const pcm = Buffer.alloc(64);
            pcm.writeInt16LE(16384, 0);
            pcm.writeInt16LE(-32768, 2);
            await writeFile(outFile, pcm);
            return { code: 0, stdout: '', stderr: '' };
          },
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: SHA_A,
          samples: 16,
        },
      );
      assert.equal(peaksRes.key, derivedAssetKey(WID_A, SHA_A, 'waveform-peaks.json'));
      assert.equal(peaksRes.peaks.length, 16);
      assert.ok(peaksRes.peaks[0] >= 0.5);
      assert.ok(storage.objects.has(peaksRes.key));

      // 3. loudness_normalize
      const eburStderr = `
Summary:
  Integrated loudness:
    I:         -22.4 LUFS
    Threshold: -32.4 LUFS
  Loudness range:
    LRA:         4.2 LU
  True peak:
    Peak:       -4.1 dBFS
`;
      const loudRes = await handleLoudnessNormalizeJob(
        {
          ...baseDeps,
          runFfmpegCommand: async () => ({ code: 0, stdout: '', stderr: eburStderr }),
        },
        {
          jobId: JID_A,
          workspaceId: WID_A,
          projectId: PID_A,
          blobScope: 'workspace',
          sha256: SHA_A,
          targetPath: 'assets/voice.wav',
          targetLufs: -16,
        },
      );
      assert.equal(loudRes.measuredLufs, -22.4);
      assert.equal(loudRes.derivedKey, derivedAssetKey(WID_A, SHA_A, 'loudness.json'));
      assert.ok(storage.objects.has(String(loudRes.derivedKey)));

      // 4. freeze_frame (locks parent project row FOR UPDATE before checking existing project_files)
      const freezeDb = createFakeDb({
        selectQueue: [
          [{ id: PID_A, trashed: false }], // locked project row
          [], // existing project_files
        ],
      });
      const freezeRes = await handleFreezeFrameJob(
        {
          ...baseDeps,
          db: freezeDb,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 64,
            height: 64,
          }),
          runFfmpegCommand: async (_bin, args) => {
            await writeFile(args.at(-1)!, pngBytes);
            return { code: 0, stdout: '', stderr: '' };
          },
          applyBlobDeltas: async () => {},
        },
        {
          jobId: JID_B,
          workspaceId: WID_A,
          projectId: PID_A,
          blobScope: 'workspace',
          sha256: SHA_A,
          timestampSec: 1.5,
          targetPath: 'assets/freeze-1500.png',
        },
      );
      assert.equal(freezeRes.path, 'assets/freeze-1500.png');
      assert.equal(freezeRes.derivedKey, derivedAssetKey(WID_A, SHA_A, 'freeze-1500ms.png'));
      assert.ok(storage.objects.has(workspaceBlobKey(WID_A, String(freezeRes.sha256))));
      assert.ok(storage.objects.has(String(freezeRes.derivedKey)));
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: media-generate (remote_id persisted BEFORE polling + resume skips submit)', () => {
  it('persists remote_id in PG BEFORE polling PlatformModelGateway and never re-submits on resume', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-gen-'));
    try {
      const storage = new InMemoryStorage();
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 255, b: 0, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const timeline: string[] = [];
      let persistedRemoteId: string | null = null;
      let submitCount = 0;

      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() {
          return [];
        },
        async uploadReference() {
          return { remoteAssetId: 'ref_1' };
        },
        async submitTask() {
          submitCount += 1;
          timeline.push('gateway:submitTask');
          return { remoteTaskId: 'remote_task_42' };
        },
        async pollTask() {
          timeline.push(`gateway:pollTask(persistedRemoteId=${persistedRemoteId})`);
          return {
            remoteTaskId: 'remote_task_42',
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
          };
        },
        async downloadOutput() {
          throw new Error('inlineBytes path used');
        },
      };

      let capturedClaimToken = '';
      // Wait for claim token capture; prepend running-count check row.
      const db = createFakeDb({ selectQueue: [[{ count: 0 }], [{ state: 'running', get claimToken() { return capturedClaimToken; } }]],
        onUpdate(table, values) {
          const v = values as Record<string, unknown>;
          if (table === jobs && typeof v.claimToken === 'string') {
            capturedClaimToken = v.claimToken;
            return [
              {
                id: JID_A,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken: capturedClaimToken,
                remoteId: null,
                inputPayload: {
                  modality: 'image',
                  mode: 'text-to-image',
                  modelId: 'mock-image-1',
                  prompt: 'A sunrise over mountains',
                  parameters: {},
                  assetName: 'Sunrise',
                },
              },
            ];
          }
          if (table === jobs && typeof v.remoteId === 'string') {
            persistedRemoteId = v.remoteId;
            timeline.push(`db:persist_remote_id:${v.remoteId}`);
            return [{ id: JID_A }];
          }
          return [{ id: JID_A }];
        },
      });

      const published: Array<{ channel: string; payload: unknown }> = [];
      const res = await processMediaGenerateJob(
        {
          db,
          storage,
          eventBus: {
            publish: async (channel, payload) => {
              published.push({ channel, payload });
              return 1;
            },
            subscribe: async () => async () => {},
          },
          logger: SILENT_LOGGER,
          workerId: 'media-gen-1',
          gateway,
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 16,
            height: 16,
          }),
          library: new FakeLibraryFileStore(),
        },
        'generate_media',
        { jobId: JID_A, workspaceId: WID_A },
      );

      assert.equal(res.state, 'completed');
      assert.equal(submitCount, 1);
      assert.equal(persistedRemoteId, 'remote_task_42');
      // Verify strict chronological order: submit -> db persist remote_id -> poll!
      assert.deepEqual(timeline, [
        'gateway:submitTask',
        'db:persist_remote_id:remote_task_42',
        'gateway:pollTask(persistedRemoteId=remote_task_42)',
      ]);
      assert.ok(published.some((e) => e.channel === jobChannel(JID_A)));

      // Resume with existing remote_id MUST NOT call submitTask again.
      let resumeClaimToken = '';
      const resumeDb = createFakeDb({
        selectQueue: [[{ state: 'running', get claimToken() { return resumeClaimToken; } }]],
        onUpdate(table, values) {
          const v = values as Record<string, unknown>;
          if (table === jobs && typeof v.claimToken === 'string') {
            resumeClaimToken = v.claimToken;
            return [
              {
                id: JID_B,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken: resumeClaimToken,
                remoteId: 'remote_task_42',
                inputPayload: {
                  modality: 'image',
                  mode: 'text-to-image',
                  modelId: 'mock-image-1',
                  prompt: 'A sunrise over mountains',
                  parameters: {},
                  assetName: 'Sunrise',
                },
              },
            ];
          }
          return [{ id: JID_B }];
        },
      });
      await processMediaGenerateJob(
        {
          db: resumeDb,
          storage,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'media-gen-1',
          gateway,
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 16,
            height: 16,
          }),
          library: new FakeLibraryFileStore(),
        },
        'resume_generation',
        { jobId: JID_B, workspaceId: WID_A, remoteId: 'remote_task_42' },
      );
      assert.equal(submitCount, 1, 'resume_generation must NEVER re-submit paid upstream task');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('forwards persisted modelProvider, modelId, caller, clientApp, and work_id from job inputPayload to cloudTracking.trackGenerationFinished', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-gen-track-'));
    try {
      const storage = new InMemoryStorage();
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
      }).png().toBuffer();

      const trackedResults: Array<{ actor: Record<string, unknown>; props: Record<string, unknown> }> = [];
      const cloudTracking = {
        isEnabled: () => true,
        trackGenerationFinished: (actor: Record<string, unknown>, props: Record<string, unknown>) => {
          trackedResults.push({ actor, props });
          return true;
        },
      } as unknown as import('../../src/cloud-tracking.ts').CloudTrackingHandle;

      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { return { remoteAssetId: 'ref_1' }; },
        async submitTask() { return { remoteTaskId: 'remote_track_1' }; },
        async pollTask() {
          return {
            remoteTaskId: 'remote_track_1',
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
          };
        },
        async downloadOutput() { throw new Error('inlineBytes path used'); },
      };

      const runWithPayload = async (
        jobId: string,
        projectId: string | null,
        inputPayload: Record<string, unknown>,
      ) => {
        let claimToken = '';
        const db = createFakeDb({
          selectQueue: [[{ count: 0 }], [{ state: 'running', get claimToken() { return claimToken; } }]],
          onUpdate(table, values) {
            const v = values as Record<string, unknown>;
            if (table === jobs && typeof v.claimToken === 'string') {
              claimToken = v.claimToken;
              return [{ id: jobId, workspaceId: WID_A, projectId, state: 'running', claimToken, inputPayload }];
            }
            return [{ id: jobId }];
          },
        });
        await processMediaGenerateJob(
          {
            db,
            storage,
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'media-gen-track',
            gateway,
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            cloudTracking,
            probeMedia: async () => ({
              modality: 'image',
              mimeType: 'image/png',
              extension: 'png',
              sizeBytes: pngBytes.byteLength,
              width: 16,
              height: 16,
            }),
            library: new FakeLibraryFileStore(),
          },
          'generate_media',
          { jobId, workspaceId: WID_A },
        );
      };

      await runWithPayload(JID_A, PID_A, {
        modality: 'image',
        mode: 'text-to-image',
        modelProvider: 'opendesign',
        modelId: 'google/nano-banana-pro',
        caller: 'external_client',
        clientApp: 'codex',
        externalWorkspaceId: 'ws_ext_worker_1',
        prompt: 'pixel knight',
        parameters: {},
        assetName: 'Knight',
        appUserId: 'amr_user_worker_1',
      });
      // Legacy queued job without modelProvider/caller falls back safely; persisted synthetic flag forwards.
      await runWithPayload(JID_B, null, {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'mock-image-1',
        externalWorkspaceId: 'ws_ext_worker_1',
        isSynthetic: true,
        prompt: 'legacy sunrise',
        parameters: {},
        assetName: 'Legacy',
        appUserId: 'amr_user_worker_1',
      });

      assert.equal(trackedResults.length, 2);
      assert.equal(trackedResults[0]?.props.generation_id, JID_A);
      assert.equal(trackedResults[0]?.props.work_id, PID_A);
      assert.equal(trackedResults[0]?.props.model_provider, 'opendesign');
      assert.equal(trackedResults[0]?.props.model_id, 'google/nano-banana-pro');
      assert.equal(trackedResults[0]?.props.caller, 'external_client');
      assert.equal(trackedResults[0]?.props.client_app, 'codex');
      assert.equal(trackedResults[0]?.props.attempt_no, 1);
      assert.equal(trackedResults[0]?.props.outcome, 'success');
      assert.equal(trackedResults[0]?.actor.surface, 'external_mcp');
      assert.equal(trackedResults[0]?.actor.isSynthetic, undefined);
      assert.equal(typeof trackedResults[0]?.props.duration_ms, 'number');

      assert.equal(trackedResults[1]?.props.generation_id, JID_B);
      assert.equal(trackedResults[1]?.props.work_id, undefined);
      assert.equal(trackedResults[1]?.props.model_provider, 'opendesign_gateway');
      assert.equal(trackedResults[1]?.props.model_id, 'mock-image-1');
      assert.equal(trackedResults[1]?.props.caller, 'user');
      assert.equal(trackedResults[1]?.actor.surface, 'cloud_web');
      assert.equal(trackedResults[1]?.actor.isSynthetic, true);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('maps upstream cancelled status to cancelled and emits exactly one failed SSE event on upstream failure', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-gen-term-'));
    try {
      const storage = new InMemoryStorage();

      // 1. Upstream cancelled -> state: 'cancelled', single cancelled event.
      const cancelEvents: Array<Record<string, unknown>> = [];
      const cancelDbUpdates: Array<Record<string, unknown>> = [];
      const cancelDb = createFakeDb({
        onUpdate(table, values) {
          const v = values as Record<string, unknown>;
          if (table === jobs && typeof v.claimToken === 'string') {
            return [
              {
                id: JID_A,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken: v.claimToken,
                remoteId: 'remote_cancel_1',
                inputPayload: {
                  modality: 'image',
                  mode: 'text-to-image',
                  modelId: 'mock-image-1',
                  prompt: 'Cancel test',
                  parameters: {},
                  assetName: 'Cancel Test',
                },
              },
            ];
          }
          cancelDbUpdates.push(v);
          return [{ id: JID_A }];
        },
      });
      const cancelGateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { return { remoteAssetId: 'r' }; },
        async submitTask() { throw new Error('must not submit'); },
        async pollTask() {
          return {
            remoteTaskId: 'remote_cancel_1',
            status: 'cancelled',
            error: { code: 'USER_CANCELLED', upstreamCode: 'user_cancelled', message: 'Cancelled upstream' },
          };
        },
        async downloadOutput() { throw new Error('no output'); },
      };

      const cancelTracked: Array<Record<string, unknown>> = [];
      const cancelRes = await processMediaGenerateJob(
        {
          db: cancelDb,
          storage,
          eventBus: {
            publish: async (_ch, payload) => {
              cancelEvents.push(payload as Record<string, unknown>);
              return 1;
            },
            subscribe: async () => async () => {},
          },
          logger: SILENT_LOGGER,
          workerId: 'media-gen-2',
          gateway: cancelGateway,
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          cloudTracking: {
            isEnabled: () => true,
            trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
              cancelTracked.push(props);
              return true;
            },
          } as never,
        },
        'resume_generation',
        { jobId: JID_A, workspaceId: WID_A, remoteId: 'remote_cancel_1' },
      );
      assert.equal(cancelRes.state, 'cancelled');
      assert.ok(cancelDbUpdates.some((u) => u.state === 'cancelled'));
      assert.equal(cancelEvents.filter((e) => e.state === 'cancelled').length, 1);
      assert.equal(cancelEvents.filter((e) => e.state === 'failed').length, 0);
      // Upstream-initiated cancel without local user cancel must be tracked as upstream failure (never dropped as user cancel).
      assert.equal(cancelTracked.length, 1);
      assert.equal(cancelTracked[0]?.outcome, 'failure');
      assert.equal(cancelTracked[0]?.failure_stage, 'upstream');
      assert.equal(cancelTracked[0]?.failure_code, 'upstream_error');
      assert.equal(cancelTracked[0]?.failure_category, 'upstream');
      assert.equal(cancelTracked[0]?.upstream_error_code, 'user_cancelled');

      // 2. Upstream failed -> exactly ONE failed SSE event carrying upstream errorCode (never duplicate STORAGE_ERROR).
      const failEvents: Array<Record<string, unknown>> = [];
      const failDb = createFakeDb({
        onUpdate(table, values) {
          const v = values as Record<string, unknown>;
          if (table === jobs && typeof v.claimToken === 'string') {
            return [
              {
                id: JID_B,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken: v.claimToken,
                remoteId: 'remote_fail_1',
                inputPayload: {
                  modality: 'image',
                  mode: 'text-to-image',
                  modelId: 'mock-image-1',
                  prompt: 'Fail test',
                  parameters: {},
                  assetName: 'Fail Test',
                },
              },
            ];
          }
          return [{ id: JID_B }];
        },
      });
      const failGateway: PlatformModelGateway = {
        ...cancelGateway,
        async pollTask() {
          return {
            remoteTaskId: 'remote_fail_1',
            status: 'failed',
            error: { code: 'insufficient_balance', message: 'Insufficient balance' },
          };
        },
      };

      await assert.rejects(
        () =>
          processMediaGenerateJob(
            {
              db: failDb,
              storage,
              eventBus: {
                publish: async (_ch, payload) => {
                  failEvents.push(payload as Record<string, unknown>);
                  return 1;
                },
                subscribe: async () => async () => {},
              },
              logger: SILENT_LOGGER,
              workerId: 'media-gen-2',
              gateway: failGateway,
              pollIntervalMs: 1,
              tmpBaseDir: tmpRoot,
            },
            'resume_generation',
            { jobId: JID_B, workspaceId: WID_A, remoteId: 'remote_fail_1' },
          ),
        (err: unknown) => {
          assert.ok(err instanceof GatewayError, 'upstream poll failure must throw GatewayError, not CloudError(STORAGE_ERROR)');
          assert.equal(err.code, 'insufficient_balance');
          return true;
        },
      );
      const failedPublished = failEvents.filter((e) => e.state === 'failed');
      assert.equal(failedPublished.length, 1, 'Must emit exactly one failed event (no duplicate catch event)');
      assert.equal(failedPublished[0].errorCode, 'insufficient_balance');
      assert.equal(failedPublished[0].remoteTerminal, true);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('tracks real failure stage, poll timeout, and http_<status> upstream_error_code without leaking internal CloudError codes', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-gen-v2-diag-'));
    try {
      const storage = new InMemoryStorage();
      const makeDb = (jobId: string, remoteId: string | null) =>
        createFakeDb({
          onUpdate(table, values) {
            const v = values as Record<string, unknown>;
            if (table === jobs && typeof v.claimToken === 'string') {
              return [
                {
                  id: jobId,
                  workspaceId: WID_A,
                  projectId: null,
                  state: 'running',
                  claimToken: v.claimToken,
                  remoteId,
                  inputPayload: {
                    modality: 'image',
                    mode: 'text-to-image',
                    modelId: 'nano-banana-3-lite',
                    prompt: 'Diag test',
                    parameters: {},
                    assetName: 'Diag Test',
                  },
                },
              ];
            }
            return [{ id: jobId }];
          },
        });
      const noopBus = {
        publish: async () => 1,
        subscribe: async () => async () => {},
      };

      // 1. Uncoded HTTP 502 on submit -> upstream_error / upstream + upstream_error_code='http_502'
      const tracked502: Array<Record<string, unknown>> = [];
      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db: makeDb(JID_A, null),
            storage,
            eventBus: noopBus,
            logger: SILENT_LOGGER,
            workerId: 'media-gen-diag',
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { return { remoteAssetId: 'r' }; },
              async submitTask() {
                throw new GatewayError('provider_error', 'Bad Gateway', { status: 502, upstreamCode: 'http_502' });
              },
              async pollTask() { throw new Error('unused'); },
              async downloadOutput() { throw new Error('unused'); },
            },
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            cloudTracking: {
              isEnabled: () => true,
              trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
                tracked502.push(props);
                return true;
              },
            } as never,
          },
          'generate_media',
          { jobId: JID_A, workspaceId: WID_A },
        ),
      );
      assert.equal(tracked502.length, 1);
      assert.equal(tracked502[0]?.failure_stage, 'upstream');
      assert.equal(tracked502[0]?.failure_code, 'upstream_error');
      assert.equal(tracked502[0]?.failure_category, 'upstream');
      assert.equal(tracked502[0]?.upstream_error_code, 'http_502');

      // 2. Download stage failure -> failure_stage='download', failure_code='download_failed', failure_category='infra', no internal code leak
      const trackedDl: Array<Record<string, unknown>> = [];
      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db: makeDb(JID_B, 'mit_dl_fail_1'),
            storage,
            eventBus: noopBus,
            logger: SILENT_LOGGER,
            workerId: 'media-gen-diag',
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { return { remoteAssetId: 'r' }; },
              async submitTask() { throw new Error('unused'); },
              async pollTask() {
                return {
                  remoteTaskId: 'mit_dl_fail_1',
                  status: 'succeeded',
                  outputs: [{ downloadUrl: 'https://cdn.example/out.png', mimeType: 'image/png' }],
                };
              },
              async downloadOutput() {
                throw new Error('CDN stream reset');
              },
            },
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            cloudTracking: {
              isEnabled: () => true,
              trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
                trackedDl.push(props);
                return true;
              },
            } as never,
          },
          'resume_generation',
          { jobId: JID_B, workspaceId: WID_A, remoteId: 'mit_dl_fail_1' },
        ),
      );
      assert.equal(trackedDl.length, 1);
      assert.equal(trackedDl[0]?.failure_stage, 'download');
      assert.equal(trackedDl[0]?.failure_code, 'download_failed');
      assert.equal(trackedDl[0]?.failure_category, 'infra');
      assert.equal(trackedDl[0]?.upstream_error_code, undefined);

      // 3. Poll timeout -> failure_code='upstream_timeout', failure_category='upstream', no SERVICE_UNAVAILABLE leak
      const trackedTimeout: Array<Record<string, unknown>> = [];
      const timeoutJobId = randomUUID();
      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db: makeDb(timeoutJobId, 'mit_timeout_1'),
            storage,
            eventBus: noopBus,
            logger: SILENT_LOGGER,
            workerId: 'media-gen-diag',
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { return { remoteAssetId: 'r' }; },
              async submitTask() { throw new Error('unused'); },
              async pollTask() {
                return { remoteTaskId: 'mit_timeout_1', status: 'running' };
              },
              async downloadOutput() { throw new Error('unused'); },
            },
            maxPollMs: 5,
            pollIntervalMs: 10,
            tmpBaseDir: tmpRoot,
            cloudTracking: {
              isEnabled: () => true,
              trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
                trackedTimeout.push(props);
                return true;
              },
            } as never,
          },
          'resume_generation',
          { jobId: timeoutJobId, workspaceId: WID_A, remoteId: 'mit_timeout_1' },
        ),
      );
      assert.equal(trackedTimeout.length, 1);
      assert.equal(trackedTimeout[0]?.failure_stage, 'upstream');
      assert.equal(trackedTimeout[0]?.failure_code, 'upstream_timeout');
      assert.equal(trackedTimeout[0]?.failure_category, 'upstream');
      assert.equal(trackedTimeout[0]?.upstream_error_code, undefined);

      // 4. retry_save_generation remote failure with synthesized gateway code -> stays upstream (not forced to save) and never emits synthesized code
      const trackedRetryFail: Array<Record<string, unknown>> = [];
      const retryFailJobId = randomUUID();
      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db: makeDb(retryFailJobId, 'mit_retry_fail_1'),
            storage,
            eventBus: noopBus,
            logger: SILENT_LOGGER,
            workerId: 'media-gen-diag',
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { return { remoteAssetId: 'r' }; },
              async submitTask() { throw new Error('unused'); },
              async pollTask() {
                return {
                  remoteTaskId: 'mit_retry_fail_1',
                  status: 'failed',
                  error: { code: 'provider_error', message: 'Upstream failed without AMR error code' },
                };
              },
              async downloadOutput() { throw new Error('unused'); },
            },
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            cloudTracking: {
              isEnabled: () => true,
              trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
                trackedRetryFail.push(props);
                return true;
              },
            } as never,
          },
          'retry_save_generation',
          { jobId: retryFailJobId, workspaceId: WID_A },
        ),
      );
      assert.equal(trackedRetryFail.length, 1);
      assert.equal(trackedRetryFail[0]?.failure_stage, 'upstream');
      assert.equal(trackedRetryFail[0]?.failure_code, 'upstream_error');
      assert.equal(trackedRetryFail[0]?.failure_category, 'upstream');
      assert.equal(trackedRetryFail[0]?.upstream_error_code, undefined);

      // 5. retry_save_generation poll timeout -> upstream_timeout / upstream (not save / timeout / infra)
      const trackedRetryTimeout: Array<Record<string, unknown>> = [];
      const retryTimeoutJobId = randomUUID();
      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db: makeDb(retryTimeoutJobId, 'mit_retry_timeout_1'),
            storage,
            eventBus: noopBus,
            logger: SILENT_LOGGER,
            workerId: 'media-gen-diag',
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { return { remoteAssetId: 'r' }; },
              async submitTask() { throw new Error('unused'); },
              async pollTask() {
                return { remoteTaskId: 'mit_retry_timeout_1', status: 'running' };
              },
              async downloadOutput() { throw new Error('unused'); },
            },
            maxPollMs: 5,
            pollIntervalMs: 10,
            tmpBaseDir: tmpRoot,
            cloudTracking: {
              isEnabled: () => true,
              trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
                trackedRetryTimeout.push(props);
                return true;
              },
            } as never,
          },
          'retry_save_generation',
          { jobId: retryTimeoutJobId, workspaceId: WID_A },
        ),
      );
      assert.equal(trackedRetryTimeout.length, 1);
      assert.equal(trackedRetryTimeout[0]?.failure_stage, 'upstream');
      assert.equal(trackedRetryTimeout[0]?.failure_code, 'upstream_timeout');
      assert.equal(trackedRetryTimeout[0]?.failure_category, 'upstream');
      assert.equal(trackedRetryTimeout[0]?.upstream_error_code, undefined);

      // 6. retry_save_generation actual save failure -> save / storage_failed / infra
      const trackedRetrySaveFail: Array<Record<string, unknown>> = [];
      const retrySaveFailJobId = randomUUID();
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
      })
        .png()
        .toBuffer();
      const failingLibrary = new FakeLibraryFileStore();
      failingLibrary.failNextPut = new Error('Shelf write rejected');
      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db: makeDb(retrySaveFailJobId, 'mit_retry_save_fail_1'),
            storage,
            library: failingLibrary,
            eventBus: noopBus,
            logger: SILENT_LOGGER,
            workerId: 'media-gen-diag',
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { return { remoteAssetId: 'r' }; },
              async submitTask() { throw new Error('unused'); },
              async pollTask() {
                return {
                  remoteTaskId: 'mit_retry_save_fail_1',
                  status: 'succeeded',
                  outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
                };
              },
              async downloadOutput(_ctx, output) {
                return new ReadableStream({
                  start(controller) {
                    controller.enqueue(new Uint8Array(output.inlineBytes!));
                    controller.close();
                  },
                });
              },
            },
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            generateThumbnailBuffer: async () => null,
            cloudTracking: {
              isEnabled: () => true,
              trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
                trackedRetrySaveFail.push(props);
                return true;
              },
            } as never,
          },
          'retry_save_generation',
          { jobId: retrySaveFailJobId, workspaceId: WID_A },
        ),
      );
      assert.equal(trackedRetrySaveFail.length, 1);
      assert.equal(trackedRetrySaveFail[0]?.failure_stage, 'save');
      assert.equal(trackedRetrySaveFail[0]?.failure_code, 'storage_failed');
      assert.equal(trackedRetrySaveFail[0]?.failure_category, 'infra');
      assert.equal(trackedRetrySaveFail[0]?.upstream_error_code, undefined);

      // 7. Upstream cancel with synthesized code (no upstreamCode) -> failure, upstream_error_code omitted
      const trackedSynthCancel: Array<Record<string, unknown>> = [];
      const synthCancelJobId = randomUUID();
      await processMediaGenerateJob(
        {
          db: makeDb(synthCancelJobId, 'mit_synth_cancel_1'),
          storage,
          eventBus: noopBus,
          logger: SILENT_LOGGER,
          workerId: 'media-gen-diag',
          gateway: {
            providerId: 'opendesign' as const,
            async listMediaModels() { return []; },
            async uploadReference() { return { remoteAssetId: 'r' }; },
            async submitTask() { throw new Error('unused'); },
            async pollTask() {
              return {
                remoteTaskId: 'mit_synth_cancel_1',
                status: 'cancelled',
                error: { code: 'cancelled', message: 'Task cancelled without AMR code' },
              };
            },
            async downloadOutput() { throw new Error('unused'); },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          cloudTracking: {
            isEnabled: () => true,
            trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
              trackedSynthCancel.push(props);
              return true;
            },
          } as never,
        },
        'resume_generation',
        { jobId: synthCancelJobId, workspaceId: WID_A, remoteId: 'mit_synth_cancel_1' },
      );
      assert.equal(trackedSynthCancel.length, 1);
      assert.equal(trackedSynthCancel[0]?.outcome, 'failure');
      assert.equal(trackedSynthCancel[0]?.failure_stage, 'upstream');
      assert.equal(trackedSynthCancel[0]?.failure_code, 'upstream_error');
      assert.equal(trackedSynthCancel[0]?.failure_category, 'upstream');
      assert.equal(trackedSynthCancel[0]?.upstream_error_code, undefined);

      // 8. Local cancel already recorded as 'cancelling' in PG before Redis abort arrives -> outcome='cancelled'
      const trackedPgCancelling: Array<Record<string, unknown>> = [];
      const pgCancelJobId = randomUUID();
      const pgCancellingDb = createFakeDb({
        selectQueue: [[{ state: 'cancelling' }]],
        onUpdate(table, values) {
          const v = values as Record<string, unknown>;
          if (table === jobs && typeof v.claimToken === 'string') {
            return [
              {
                id: pgCancelJobId,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken: v.claimToken,
                remoteId: 'mit_pg_cancel_1',
                inputPayload: {
                  modality: 'image',
                  mode: 'text-to-image',
                  modelId: 'nano-banana-3-lite',
                  prompt: 'PG cancel race test',
                  parameters: {},
                  assetName: 'PG Cancel Test',
                  externalWorkspaceId: 'ext_ws_1',
                },
              },
            ];
          }
          return [{ id: pgCancelJobId }];
        },
      });
      await processMediaGenerateJob(
        {
          db: pgCancellingDb,
          storage,
          eventBus: noopBus,
          logger: SILENT_LOGGER,
          workerId: 'media-gen-diag',
          gateway: {
            providerId: 'opendesign' as const,
            async listMediaModels() { return []; },
            async uploadReference() { return { remoteAssetId: 'r' }; },
            async submitTask() { throw new Error('unused'); },
            async pollTask() {
              return {
                remoteTaskId: 'mit_pg_cancel_1',
                status: 'cancelled',
                error: { code: 'cancelled', message: 'Cancelled' },
              };
            },
            async downloadOutput() { throw new Error('unused'); },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          cloudTracking: {
            isEnabled: () => true,
            trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
              trackedPgCancelling.push(props);
              return true;
            },
          } as never,
        },
        'resume_generation',
        { jobId: pgCancelJobId, workspaceId: WID_A, remoteId: 'mit_pg_cancel_1' },
      );
      assert.equal(trackedPgCancelling.length, 1);
      assert.equal(trackedPgCancelling[0]?.outcome, 'cancelled');
      assert.equal(trackedPgCancelling[0]?.failure_stage, undefined);
      assert.equal(trackedPgCancelling[0]?.failure_code, undefined);
      assert.equal(trackedPgCancelling[0]?.failure_category, undefined);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('distinguishes provider failure, rate/concurrency limit, balance exhaustion, and real storage errors across worker logs, jobs, UI gates, and Tracking v2 without leaking user content (OPEND-6961)', async (t) => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-opend-6961-'));
    const CANARY_PROMPT = 'TOP_SECRET_USER_PROMPT_DO_NOT_LOG_6961';
    try {
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const captureWorkerLog = (jobId: string, err: unknown): { raw: string; parsed: Record<string, unknown> } => {
        const lines: string[] = [];
        const logger = createLogger({
          level: 'error',
          sink: (_level, line) => {
            lines.push(line);
          },
        });
        logger.error(
          'Media worker job failed',
          buildMediaWorkerFailureLogFields('media-generate', { id: jobId, name: 'generate_media' }, err),
        );
        assert.equal(lines.length, 1);
        const raw = lines[0]!;
        assert.equal(raw.includes(CANARY_PROMPT), false, 'worker failure log must never leak user prompt');
        return { raw, parsed: JSON.parse(raw) as Record<string, unknown> };
      };

      const runCase = async (options: {
        remoteId: string;
        pollResult: Awaited<ReturnType<PlatformModelGateway['pollTask']>>;
        library?: FakeLibraryFileStore;
        storage?: StoragePort;
        generateThumbnailBuffer?: () => Promise<Buffer | null>;
      }) => {
        const jobId = randomUUID();
        const dbUpdates: Array<Record<string, unknown>> = [];
        const sseEvents: Array<Record<string, unknown>> = [];
        const tracked: Array<Record<string, unknown>> = [];
        const db = createFakeDb({
          onUpdate(table, values) {
            const v = values as Record<string, unknown>;
            if (table === jobs && typeof v.claimToken === 'string') {
              return [
                {
                  id: jobId,
                  workspaceId: WID_A,
                  projectId: null,
                  state: 'running',
                  claimToken: v.claimToken,
                  remoteId: options.remoteId,
                  inputPayload: {
                    modality: 'image',
                    mode: 'text-to-image',
                    modelId: 'nano-banana-3-lite',
                    prompt: CANARY_PROMPT,
                    parameters: {},
                    assetName: 'OPEND-6961 Test',
                  },
                },
              ];
            }
            if (table === jobs) {
              dbUpdates.push(v);
            }
            return [{ id: jobId }];
          },
        });

        let thrown: unknown;
        try {
          await processMediaGenerateJob(
            {
              db,
              storage: options.storage ?? new InMemoryStorage(),
              library: options.library ?? new FakeLibraryFileStore(),
              eventBus: {
                publish: async (_ch, payload) => {
                  sseEvents.push(payload as Record<string, unknown>);
                  return 1;
                },
                subscribe: async () => async () => {},
              },
              logger: SILENT_LOGGER,
              workerId: 'media-gen-6961',
              gateway: {
                providerId: 'opendesign',
                async listMediaModels() { return []; },
                async uploadReference() { return { remoteAssetId: 'ref_1' }; },
                async submitTask() { throw new Error('unused'); },
                async pollTask() { return options.pollResult; },
                async downloadOutput(_ctx, output) {
                  return new ReadableStream({
                    start(controller) {
                      controller.enqueue(new Uint8Array(output.inlineBytes!));
                      controller.close();
                    },
                  });
                },
              },
              pollIntervalMs: 1,
              tmpBaseDir: tmpRoot,
              generateThumbnailBuffer: options.generateThumbnailBuffer ?? (async () => null),
              cloudTracking: {
                isEnabled: () => true,
                trackGenerationFinished: (_actor: Record<string, unknown>, props: Record<string, unknown>) => {
                  tracked.push(props);
                  return true;
                },
              } as never,
            },
            'generate_media',
            { jobId, workspaceId: WID_A },
          );
        } catch (error) {
          thrown = error;
        }
        assert.ok(thrown, 'expected processMediaGenerateJob to reject');
        assert.equal(tracked.length, 1, 'expected exactly one generation_finished event');
        assert.equal(JSON.stringify(tracked[0]).includes(CANARY_PROMPT), false, 'tracking event must never contain user prompt');
        const terminalDb = dbUpdates.find((u) => u.state === 'failed');
        assert.ok(terminalDb, 'expected terminal failed jobs update');
        assert.equal(JSON.stringify(terminalDb).includes(CANARY_PROMPT), false, 'jobs failure update must never contain user prompt');
        const failedSse = sseEvents.filter((e) => e.state === 'failed');
        assert.equal(failedSse.length, 1, 'expected exactly one failed SSE event');
        const workerLog = captureWorkerLog(jobId, thrown);
        return { thrown, terminalDb, failedSse: failedSse[0]!, tracked: tracked[0]!, workerLog };
      };

      // 1a. Provider failure (poll terminal failure) -> GatewayError('provider_error'), never STORAGE_ERROR
      const providerFail = await runCase({
        remoteId: 'mit_provider_fail_1',
        pollResult: {
          remoteTaskId: 'mit_provider_fail_1',
          status: 'failed',
          error: {
            code: 'provider_error',
            message: GATEWAY_ERROR_MESSAGES.provider_error,
            retryable: false,
            outcomeUnknown: false,
            upstreamCode: 'http_502',
          },
        },
      });
      assert.ok(providerFail.thrown instanceof GatewayError);
      assert.equal(providerFail.thrown.code, 'provider_error');
      assert.equal(providerFail.thrown.upstreamCode, 'http_502');
      assert.equal((providerFail.workerLog.parsed.error as Record<string, unknown>).code, 'provider_error');
      assert.equal(providerFail.workerLog.parsed.upstreamErrorCode, 'http_502');
      assert.equal(providerFail.workerLog.raw.includes('STORAGE_ERROR'), false);
      assert.equal(providerFail.terminalDb.errorCode, 'provider_error');
      assert.equal(providerFail.terminalDb.remoteTerminal, true);
      assert.equal(providerFail.failedSse.errorCode, 'provider_error');
      assert.equal(providerFail.tracked.failure_stage, 'upstream');
      assert.equal(providerFail.tracked.failure_code, 'upstream_error');
      assert.equal(providerFail.tracked.failure_category, 'upstream');
      assert.equal(providerFail.tracked.upstream_error_code, 'http_502');
      assert.equal(
        classifyMonetizationGateError(
          { code: String(providerFail.terminalDb.errorCode), message: String(providerFail.terminalDb.errorMessage) },
          { provider: 'opendesign' },
        ),
        null,
      );

      // 1b. Upstream succeeded with empty outputs -> GatewayError('provider_error'), never STORAGE_ERROR / storage_failed
      const emptyOutputsFail = await runCase({
        remoteId: 'mit_empty_outputs_1',
        pollResult: {
          remoteTaskId: 'mit_empty_outputs_1',
          status: 'succeeded',
          outputs: [],
        },
      });
      assert.ok(emptyOutputsFail.thrown instanceof GatewayError);
      assert.equal(emptyOutputsFail.thrown.code, 'provider_error');
      assert.equal(emptyOutputsFail.thrown.status, 502);
      assert.equal((emptyOutputsFail.workerLog.parsed.error as Record<string, unknown>).code, 'provider_error');
      assert.equal(emptyOutputsFail.workerLog.parsed.upstreamErrorCode, undefined);
      assert.equal(emptyOutputsFail.workerLog.raw.includes('STORAGE_ERROR'), false);
      assert.equal(emptyOutputsFail.terminalDb.errorCode, 'provider_error');
      assert.equal(emptyOutputsFail.failedSse.errorCode, 'provider_error');
      assert.equal(emptyOutputsFail.tracked.failure_stage, 'upstream');
      assert.equal(emptyOutputsFail.tracked.failure_code, 'upstream_error');
      assert.equal(emptyOutputsFail.tracked.failure_category, 'upstream');
      assert.equal(emptyOutputsFail.tracked.upstream_error_code, undefined);

      // 2a. Media concurrency / tier rate limit -> GatewayError('tier_limit_exceeded'), concurrency gate, user rate_limited
      const tierLimitFail = await runCase({
        remoteId: 'mit_tier_limit_1',
        pollResult: {
          remoteTaskId: 'mit_tier_limit_1',
          status: 'failed',
          error: {
            code: 'tier_limit_exceeded',
            message: GATEWAY_ERROR_MESSAGES.tier_limit_exceeded,
            retryable: true,
            upstreamCode: 'tier_limit_exceeded',
          },
        },
      });
      assert.ok(tierLimitFail.thrown instanceof GatewayError);
      assert.equal(tierLimitFail.thrown.code, 'tier_limit_exceeded');
      assert.equal(tierLimitFail.thrown.retryable, true);
      assert.equal((tierLimitFail.workerLog.parsed.error as Record<string, unknown>).code, 'tier_limit_exceeded');
      assert.equal(tierLimitFail.workerLog.parsed.upstreamErrorCode, 'tier_limit_exceeded');
      assert.equal(tierLimitFail.workerLog.raw.includes('STORAGE_ERROR'), false);
      assert.equal(tierLimitFail.terminalDb.errorCode, 'tier_limit_exceeded');
      assert.equal(tierLimitFail.tracked.failure_stage, 'upstream');
      assert.equal(tierLimitFail.tracked.failure_code, 'rate_limited');
      assert.equal(tierLimitFail.tracked.failure_category, 'user');
      assert.equal(tierLimitFail.tracked.upstream_error_code, 'tier_limit_exceeded');
      assert.deepEqual(
        classifyMonetizationGateError(
          { code: String(tierLimitFail.terminalDb.errorCode), message: String(tierLimitFail.terminalDb.errorMessage) },
          { provider: 'opendesign' },
        ),
        { kind: 'concurrency', reason: 'concurrency_limit' },
      );

      // 2b. Upstream 429 rate limit -> GatewayError('rate_limited'), upstream rate_limited, no user paywall
      const upstreamRateFail = await runCase({
        remoteId: 'mit_rate_429_1',
        pollResult: {
          remoteTaskId: 'mit_rate_429_1',
          status: 'failed',
          error: {
            code: 'rate_limited',
            message: GATEWAY_ERROR_MESSAGES.rate_limited,
            retryable: true,
            upstreamCode: 'http_429',
          },
        },
      });
      assert.ok(upstreamRateFail.thrown instanceof GatewayError);
      assert.equal(upstreamRateFail.thrown.code, 'rate_limited');
      assert.equal((upstreamRateFail.workerLog.parsed.error as Record<string, unknown>).code, 'rate_limited');
      assert.equal(upstreamRateFail.workerLog.parsed.upstreamErrorCode, 'http_429');
      assert.equal(upstreamRateFail.workerLog.raw.includes('STORAGE_ERROR'), false);
      assert.equal(upstreamRateFail.tracked.failure_stage, 'upstream');
      assert.equal(upstreamRateFail.tracked.failure_code, 'rate_limited');
      assert.equal(upstreamRateFail.tracked.failure_category, 'upstream');
      assert.equal(upstreamRateFail.tracked.upstream_error_code, 'http_429');

      // 3. Balance / quota exhaustion -> GatewayError('insufficient_balance'), balance gate, user insufficient_balance
      const balanceFail = await runCase({
        remoteId: 'mit_balance_1',
        pollResult: {
          remoteTaskId: 'mit_balance_1',
          status: 'failed',
          error: {
            code: 'insufficient_balance',
            message: GATEWAY_ERROR_MESSAGES.insufficient_balance,
            retryable: false,
            upstreamCode: 'insufficient_credits',
          },
        },
      });
      assert.ok(balanceFail.thrown instanceof GatewayError);
      assert.equal(balanceFail.thrown.code, 'insufficient_balance');
      assert.equal((balanceFail.workerLog.parsed.error as Record<string, unknown>).code, 'insufficient_balance');
      assert.equal(balanceFail.workerLog.parsed.upstreamErrorCode, 'insufficient_credits');
      assert.equal(balanceFail.workerLog.raw.includes('STORAGE_ERROR'), false);
      assert.equal(balanceFail.terminalDb.errorCode, 'insufficient_balance');
      assert.equal(balanceFail.tracked.failure_stage, 'upstream');
      assert.equal(balanceFail.tracked.failure_code, 'insufficient_balance');
      assert.equal(balanceFail.tracked.failure_category, 'user');
      assert.equal(balanceFail.tracked.upstream_error_code, 'insufficient_credits');
      assert.deepEqual(
        classifyMonetizationGateError(
          { code: String(balanceFail.terminalDb.errorCode), message: String(balanceFail.terminalDb.errorMessage) },
          { provider: 'opendesign' },
        ),
        { kind: 'balance', reason: 'insufficient_balance' },
      );

      // 4a. Real Shelf storage failure -> preserves CloudError('STORAGE_ERROR') for alerting + savePending retry UX
      const failingLibrary = new FakeLibraryFileStore();
      failingLibrary.failNextPut = new CloudError('STORAGE_ERROR', 'Library files are temporarily unavailable', {
        status: 503,
      });
      const storageSaveFail = await runCase({
        remoteId: 'mit_shelf_fail_1',
        pollResult: {
          remoteTaskId: 'mit_shelf_fail_1',
          status: 'succeeded',
          outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
        },
        library: failingLibrary,
      });
      assert.ok(storageSaveFail.thrown instanceof CloudError);
      assert.equal(storageSaveFail.thrown.code, 'STORAGE_ERROR');
      assert.equal(storageSaveFail.thrown.status, 503);
      assert.equal((storageSaveFail.workerLog.parsed.error as Record<string, unknown>).name, 'CloudError');
      assert.equal((storageSaveFail.workerLog.parsed.error as Record<string, unknown>).code, 'STORAGE_ERROR');
      assert.equal(storageSaveFail.workerLog.parsed.upstreamErrorCode, undefined);
      assert.equal(storageSaveFail.terminalDb.errorCode, 'STORAGE_ERROR');
      assert.equal(storageSaveFail.terminalDb.savePending, true);
      assert.equal(storageSaveFail.terminalDb.failureStage, 'saving');
      assert.equal(storageSaveFail.failedSse.errorCode, 'STORAGE_ERROR');
      assert.equal(storageSaveFail.failedSse.remoteTerminal, false);
      assert.equal(storageSaveFail.tracked.failure_stage, 'save');
      assert.equal(storageSaveFail.tracked.failure_code, 'storage_failed');
      assert.equal(storageSaveFail.tracked.failure_category, 'infra');
      assert.equal(storageSaveFail.tracked.upstream_error_code, undefined);
      assert.equal(
        classifyMonetizationGateError(
          { code: String(storageSaveFail.terminalDb.errorCode), message: String(storageSaveFail.terminalDb.errorMessage) },
          { provider: 'opendesign' },
        ),
        null,
      );

      // 4b. Real S3 thumbnail storage failure during download stage -> preserves CloudError('STORAGE_ERROR') + storage_failed/infra
      const endpoint = createServer((req, res) => {
        req.resume();
        res.writeHead(503, { 'Content-Type': 'application/xml' });
        res.end('<Error><Code>ServiceUnavailable</Code><Message>Storage temporarily unavailable</Message></Error>');
      });
      await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve));
      const address = endpoint.address();
      assert.ok(address && typeof address === 'object');
      const failingThumbStorage = new StorageService({
        region: 'us-east-1',
        bucket: 'qa-media',
        endpoint: `http://127.0.0.1:${address.port}`,
        accessKeyId: 'test',
        secretAccessKey: 'test',
      });
      t.after(async () => {
        failingThumbStorage.internalClient.destroy();
        await new Promise<void>((resolve, reject) => endpoint.close((err) => err ? reject(err) : resolve()));
      });
      const thumbStorageFail = await runCase({
        remoteId: 'mit_s3_thumb_fail_1',
        pollResult: {
          remoteTaskId: 'mit_s3_thumb_fail_1',
          status: 'succeeded',
          outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
        },
        storage: failingThumbStorage,
        generateThumbnailBuffer: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      });
      assert.ok(thumbStorageFail.thrown instanceof CloudError);
      assert.equal(thumbStorageFail.thrown.code, 'STORAGE_ERROR');
      assert.ok(thumbStorageFail.thrown.cause instanceof Error);
      assert.equal(thumbStorageFail.thrown.cause.name, 'ServiceUnavailable');
      assert.equal((thumbStorageFail.workerLog.parsed.error as Record<string, unknown>).code, 'STORAGE_ERROR');
      assert.equal(thumbStorageFail.terminalDb.errorCode, 'STORAGE_ERROR');
      assert.equal(thumbStorageFail.failedSse.errorCode, 'STORAGE_ERROR');
      assert.equal(thumbStorageFail.tracked.failure_stage, 'download');
      assert.equal(thumbStorageFail.tracked.failure_code, 'storage_failed');
      assert.equal(thumbStorageFail.tracked.failure_category, 'infra');
      assert.equal(thumbStorageFail.tracked.upstream_error_code, undefined);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('hydrates image model metadata via OpenDesignModelGateway for already-queued generation, edit, remove-background, and relight jobs while preserving resume idempotency (OPEND-6733)', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-gen-hydrate-'));
    try {
      const storage = new InMemoryStorage();
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 220, g: 40, b: 40, alpha: 1 } },
      })
        .png()
        .toBuffer();
      const refSha = createHash('sha256').update(pngBytes).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, refSha), pngBytes, 'image/png');

      const cacheStore = new Map<string, string>();
      const cache: ModelCatalogCache = {
        async get(key) {
          return cacheStore.get(key) ?? null;
        },
        async set(key, value) {
          cacheStore.set(key, value);
        },
        async del(key) {
          cacheStore.delete(key);
        },
      };

      const multiRatioCatalog = [
        {
          model: 'seedream-5.5',
          label: 'Seedream 5.5',
          kind: 'image',
          enabled: true,
          capabilities: {
            edits: true,
            max_input_images: 4,
            profiles: {
              generations: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '1K' },
                  { aspect_ratio: '16:9', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '1K' },
              },
              edits: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '1K' },
                  { aspect_ratio: '16:9', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '1K' },
              },
            },
          },
        },
        {
          model: 'seedream-5.0-flash',
          label: 'Seedream 5.0 Flash',
          kind: 'image',
          enabled: true,
          capabilities: {
            edits: true,
            max_input_images: 10,
            profiles: {
              generations: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '2K' },
                  { aspect_ratio: '16:9', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '2K' },
              },
            },
          },
        },
        {
          model: 'gpt-image-2.6-flare',
          label: 'GPT Image 2.6 Flare',
          kind: 'image',
          enabled: true,
          capabilities: {
            edits: true,
            max_input_images: 16,
            quality: { values: ['low', 'medium', 'high'], default: 'low' },
            profiles: {
              generations: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '1K' },
                  { aspect_ratio: '4:3', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '1K' },
              },
              edits: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '1K' },
                  { aspect_ratio: '4:3', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '1K' },
              },
            },
          },
        },
        {
          model: 'gpt-image-2.6-sunburst',
          label: 'GPT Image 2.6 Sunburst',
          kind: 'image',
          enabled: true,
          capabilities: {
            edits: true,
            max_input_images: 16,
            quality: { values: ['low', 'medium', 'high'], default: 'low' },
            profiles: {
              generations: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '1K' },
                  { aspect_ratio: '16:9', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '1K' },
              },
              edits: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '1K' },
                  { aspect_ratio: '16:9', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '1K' },
              },
            },
          },
        },
      ];

      let catalogGets = 0;
      const submittedRequests: Array<{ url: string; payload: Record<string, unknown> }> = [];
      let taskCounter = 0;
      let catalogOverride: 'normal' | 'still-missing' | 'http-503' | 'http-408-once' | 'fixed-size' = 'normal';
      let transient408Count = 0;

      const gateway = new OpenDesignModelGateway({
        apiUrl: 'https://amr.example.test',
        linkUrl: 'https://link.example.test',
        internalToken: 'test-internal-token',
        cache,
        retryBaseDelayMs: 1,
        fetcher: async (input, init = {}) => {
          const url = String(input);
          const method = (init.method ?? 'GET').toUpperCase();
          if (url.endsWith('/api/v1/media/models?include_audio=true')) {
            catalogGets += 1;
            const hdrs = new Headers(init.headers);
            assert.equal(hdrs.get('x-workspace-team-id'), 'ext-ws-worker-6733');
            assert.equal(hdrs.get('x-workspace-member-id'), 'mem-worker-6733');
            if (catalogOverride === 'http-503') {
              return new Response(JSON.stringify({ error: { code: 'service_unavailable' } }), { status: 503 });
            }
            if (catalogOverride === 'http-408-once') {
              transient408Count += 1;
              if (transient408Count === 1) {
                return new Response('', { status: 408 });
              }
              return Response.json({ models: multiRatioCatalog });
            }
            if (catalogOverride === 'still-missing') {
              return Response.json({ models: [{ model: 'other-only', kind: 'image', enabled: true }] });
            }
            if (catalogOverride === 'fixed-size') {
              return Response.json({
                models: [
                  {
                    model: 'seedream-5.5',
                    kind: 'image',
                    enabled: true,
                    capabilities: { edits: true, sizes: { values: ['1K', '2K'], default: '1K' } },
                  },
                ],
              });
            }
            return Response.json({ models: multiRatioCatalog });
          }
          if (url.endsWith('/api/v1/media/uploads') && method === 'POST') {
            return Response.json({
              asset_id: 'remote_ref_mug',
              upload_url: 'https://upload.example.test/put/remote_ref_mug',
            });
          }
          if (url === 'https://upload.example.test/put/remote_ref_mug' && method === 'PUT') {
            return new Response(null, { status: 200 });
          }
          if (url.endsWith('/api/v1/media/uploads/remote_ref_mug/commit') && method === 'POST') {
            return Response.json({ status: 'ready', asset_id: 'remote_ref_mug' });
          }
          if (
            (url.endsWith('/api/v1/media/images/generations') || url.endsWith('/api/v1/media/images/edits')) &&
            method === 'POST'
          ) {
            taskCounter += 1;
            const payload = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
            submittedRequests.push({ url, payload });
            return Response.json({ task_id: `remote_img_${taskCounter}` }, { status: 202 });
          }
          if (/\/api\/v1\/media\/images\/tasks\/remote_img_\d+$/.test(url) && method === 'GET') {
            const taskId = url.split('/').pop()!;
            return Response.json({
              task_id: taskId,
              status: 'succeeded',
              assets: [
                {
                  asset_id: `out_${taskId}`,
                  url: `https://cdn.example.test/out/${taskId}.png`,
                  mime_type: 'image/png',
                  size_bytes: pngBytes.byteLength,
                },
              ],
            });
          }
          if (url.startsWith('https://cdn.example.test/out/') && method === 'GET') {
            return new Response(new Uint8Array(pngBytes), {
              status: 200,
              headers: { 'Content-Type': 'image/png' },
            });
          }
          return new Response(JSON.stringify({ error: { code: 'not_found' } }), { status: 404 });
        },
      });

      const runWorkerJob = async (
        jobId: string,
        inputPayload: Record<string, unknown>,
        options: { name?: 'generate_media' | 'resume_generation'; remoteId?: string } = {},
      ) => {
        let claimToken = '';
        const failedUpdates: Array<Record<string, unknown>> = [];
        const jobName = options.name ?? 'generate_media';
        const jobPayload =
          jobName === 'resume_generation'
            ? { jobId, workspaceId: WID_A, remoteId: options.remoteId! }
            : { jobId, workspaceId: WID_A };
        const db = createFakeDb({
          selectQueue: [...(jobName === 'generate_media' && !options.remoteId ? [[{ count: 0 }]] : []), [{ state: 'running', get claimToken() { return claimToken; } }]],
          onUpdate(table, values) {
            const v = values as Record<string, unknown>;
            if (table === jobs && typeof v.claimToken === 'string') {
              claimToken = v.claimToken;
              return [{ id: jobId, workspaceId: WID_A, projectId: null, state: 'running', claimToken, remoteId: options.remoteId ?? null, inputPayload }];
            }
            if (table === jobs && v.state === 'failed') {
              failedUpdates.push(v);
            }
            return [{ id: jobId }];
          },
        });
        const result = await processMediaGenerateJob(
          {
            db,
            storage,
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'media-gen-6733',
            gateway,
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            probeMedia: async () => ({
              modality: 'image',
              mimeType: 'image/png',
              extension: 'png',
              sizeBytes: pngBytes.byteLength,
              width: 16,
              height: 16,
            }),
            library: new FakeLibraryFileStore(),
          },
          jobName,
          jobPayload as never,
        ).catch((err) => ({ error: err, failedUpdates }));
        return { result, failedUpdates };
      };

      const actorScope = {
        externalWorkspaceId: 'ext-ws-worker-6733',
        appUserId: 'app-user-worker-6733',
        amrWorkspaceMemberId: 'mem-worker-6733',
        amrWorkspaceRole: 'owner',
        amrWorkspaceLifecycleState: 'active',
      };
      const pinnedRef = {
        assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        sha256: refSha,
        mimeType: 'image/png',
        role: 'reference',
      };

      // 1. All 4 models across text-to-image, reference-image edit, remove-background, and relight (already-queued payload without model metadata).
      const scenarios: Array<{
        id: string;
        payload: Record<string, unknown>;
        expectedEndpoint: '/images/generations' | '/images/edits';
        expectedOutput: { aspect_ratio: string; resolution: string };
        expectedExtra?: Record<string, unknown>;
      }> = [
        {
          id: randomUUID(),
          payload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'seedream-5.5',
            prompt: 'A red ceramic mug',
            parameters: { aspect_ratio: '1:1', resolution: '1K' },
            assetName: 'Seedream 5.5 Gen',
            ...actorScope,
          },
          expectedEndpoint: '/images/generations',
          expectedOutput: { aspect_ratio: '1:1', resolution: '1K' },
        },
        {
          id: randomUUID(),
          payload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'seedream-5.0-flash',
            prompt: 'A red ceramic mug',
            parameters: { aspect_ratio: '16:9', resolution: '2K' },
            assetName: 'Seedream 5.0 Flash Gen',
            ...actorScope,
          },
          expectedEndpoint: '/images/generations',
          expectedOutput: { aspect_ratio: '16:9', resolution: '2K' },
        },
        {
          id: randomUUID(),
          payload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'gpt-image-2.6-flare',
            capabilityId: 'relight',
            prompt: 'Relight this mug with warm studio key light',
            parameters: { aspect_ratio: '4:3', resolution: '2K', quality: 'high' },
            references: [pinnedRef],
            assetName: 'Flare Relight',
            ...actorScope,
          },
          expectedEndpoint: '/images/edits',
          expectedOutput: { aspect_ratio: '4:3', resolution: '2K' },
          expectedExtra: { quality: 'high', images: ['remote_ref_mug'] },
        },
        {
          id: randomUUID(),
          payload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'gpt-image-2.6-sunburst',
            capabilityId: 'remove-background',
            prompt: 'Remove the entire background',
            parameters: { aspect_ratio: '1:1', resolution: '1K', background: 'transparent', quality: 'low' },
            references: [pinnedRef],
            assetName: 'Sunburst Remove BG',
            ...actorScope,
          },
          expectedEndpoint: '/images/edits',
          expectedOutput: { aspect_ratio: '1:1', resolution: '1K' },
          expectedExtra: { background: 'transparent', quality: 'low', images: ['remote_ref_mug'] },
        },
        {
          id: randomUUID(),
          payload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'seedream-5.5',
            prompt: 'Edit mug handle to gold',
            parameters: { aspect_ratio: '16:9', resolution: '2K' },
            references: [pinnedRef],
            assetName: 'Seedream 5.5 Edit',
            ...actorScope,
          },
          expectedEndpoint: '/images/edits',
          expectedOutput: { aspect_ratio: '16:9', resolution: '2K' },
          expectedExtra: { images: ['remote_ref_mug'] },
        },
      ];

      for (const [idx, scenario] of scenarios.entries()) {
        const { result } = await runWorkerJob(scenario.id, scenario.payload);
        assert.equal('error' in result, false, `scenario ${idx} (${scenario.payload.modelId}) should succeed`);
        assert.equal((result as { state: string }).state, 'completed');
        const req = submittedRequests[idx];
        assert.ok(req.url.endsWith(scenario.expectedEndpoint));
        assert.deepEqual(req.payload.output, scenario.expectedOutput);
        if (scenario.expectedExtra) {
          for (const [k, v] of Object.entries(scenario.expectedExtra)) {
            assert.deepEqual(req.payload[k], v);
          }
        }
      }
      assert.equal(catalogGets, 1, 'all 5 submissions in same actor/workspace scope share the hydrated catalog cache');

      // 2. Worker resume with existing remoteId skips both catalog hydration and submitTask.
      cacheStore.clear();
      const resumeRun = await runWorkerJob(
        randomUUID(),
        scenarios[0].payload,
        { name: 'resume_generation', remoteId: 'remote_img_1' },
      );
      assert.equal('error' in resumeRun.result, false);
      assert.equal((resumeRun.result as { state: string }).state, 'completed');
      assert.equal(catalogGets, 1, 'resume_generation must not fetch model catalog');
      assert.equal(submittedRequests.length, 5, 'resume_generation must not resubmit paid task');

      // 3. Invalid ratio/resolution combination fails with invalid_request and zero upstream POSTs.
      const invalidRun = await runWorkerJob(randomUUID(), {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        prompt: 'Bad ratio pair',
        parameters: { aspect_ratio: '16:9', resolution: '1K' },
        assetName: 'Invalid Pair',
        ...actorScope,
      });
      assert.ok('error' in invalidRun.result);
      assert.ok(invalidRun.result.error instanceof GatewayError);
      assert.equal(invalidRun.result.error.code, 'invalid_request');
      assert.equal(invalidRun.failedUpdates[0]?.errorCode, 'invalid_request');
      assert.equal(submittedRequests.length, 5);

      // 4. Stale cache miss -> single refresh -> post-refresh missing returns model_unavailable.
      catalogOverride = 'still-missing';
      const unavailableRun = await runWorkerJob(randomUUID(), {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'missing-image-model',
        prompt: 'Unavailable model',
        parameters: { aspect_ratio: '1:1', resolution: '1K' },
        assetName: 'Missing Model',
        ...actorScope,
      });
      assert.ok('error' in unavailableRun.result);
      assert.ok(unavailableRun.result.error instanceof GatewayError);
      assert.equal(unavailableRun.result.error.code, 'model_unavailable');
      assert.equal(unavailableRun.result.error.retryable, false);
      assert.equal(unavailableRun.failedUpdates[0]?.errorCode, 'model_unavailable');
      assert.equal(submittedRequests.length, 5);

      // 5. Transient 503 during catalog hydration surfaces a retryable error; transient 408 recovers.
      cacheStore.clear();
      catalogOverride = 'http-503';
      const transientRun = await runWorkerJob(randomUUID(), {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        prompt: 'Transient 503',
        parameters: { aspect_ratio: '1:1', resolution: '1K' },
        assetName: 'Transient 503',
        ...actorScope,
      });
      assert.ok('error' in transientRun.result);
      assert.ok(transientRun.result.error instanceof GatewayError);
      assert.equal(transientRun.result.error.retryable, true);
      assert.equal(transientRun.result.error.status, 503);
      assert.equal(submittedRequests.length, 5);

      cacheStore.clear();
      catalogOverride = 'http-408-once';
      const recovered408Run = await runWorkerJob(randomUUID(), {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        prompt: 'Recover after catalog 408',
        parameters: { aspect_ratio: '16:9', resolution: '2K' },
        assetName: 'Recovered 408',
        ...actorScope,
      });
      assert.equal('error' in recovered408Run.result, false);
      assert.equal((recovered408Run.result as { state: string }).state, 'completed');
      assert.equal(submittedRequests.length, 6);
      assert.deepEqual(submittedRequests[5].payload.output, { aspect_ratio: '16:9', resolution: '2K' });

      // 6. Genuine fixed-size model rejects aspect_ratio/resolution and accepts valid size.
      cacheStore.clear();
      catalogOverride = 'fixed-size';
      const fixedReject = await runWorkerJob(randomUUID(), {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        prompt: 'Fixed-size rejected',
        parameters: { aspect_ratio: '16:9', resolution: '2K' },
        assetName: 'Fixed Reject',
        ...actorScope,
      });
      assert.ok('error' in fixedReject.result);
      assert.ok(fixedReject.result.error instanceof GatewayError);
      assert.equal(fixedReject.result.error.code, 'invalid_request');
      assert.match(fixedReject.result.error.message, /does not support aspect_ratio, resolution/);
      assert.equal(submittedRequests.length, 6);

      const fixedAccept = await runWorkerJob(randomUUID(), {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        prompt: 'Fixed-size accepted',
        parameters: { size: '2K' },
        assetName: 'Fixed Accept',
        ...actorScope,
      });
      assert.equal('error' in fixedAccept.result, false);
      assert.equal((fixedAccept.result as { state: string }).state, 'completed');
      assert.equal(submittedRequests.length, 7);
      assert.equal(submittedRequests[6].payload.size, '2K');

      // 7. Wrapped HTTPS catalog timeout exhausts retries and records retryable provider_error (never raw ABORT_ERR),
      // while genuine Redis cancel during catalog hydration transitions cleanly to cancelled.
      let timeoutCatalogCalls = 0;
      let timeoutPosts = 0;
      const timeoutGateway = new OpenDesignModelGateway({
        apiUrl: 'https://amr.example.test',
        linkUrl: 'https://link.example.test',
        internalToken: 'test-internal-token',
        requestTimeoutMs: 20,
        retryBaseDelayMs: 1,
        fetcher: async (input, init = {}) => {
          const url = String(input);
          if (url.endsWith('/api/v1/media/models?include_audio=true')) {
            timeoutCatalogCalls += 1;
            return new Promise<Response>((_resolve, reject) => {
              const onAbort = () =>
                reject(
                  Object.assign(new Error('The operation was aborted', { cause: init.signal?.reason }), {
                    name: 'AbortError',
                    code: 'ABORT_ERR',
                  }),
                );
              if (init.signal?.aborted) onAbort();
              else init.signal?.addEventListener('abort', onAbort, { once: true });
            });
          }
          timeoutPosts += 1;
          return Response.json({ task_id: 'must_not_submit' }, { status: 202 });
        },
      });

      const timeoutJobId = randomUUID();
      const timeoutFailedUpdates: Array<Record<string, unknown>> = [];
      let timeoutClaimToken = '';
      const timeoutDb = createFakeDb({
        onUpdate(table, values) {
          const v = values as Record<string, unknown>;
          if (table === jobs && typeof v.claimToken === 'string') {
            timeoutClaimToken = v.claimToken;
            return [
              {
                id: timeoutJobId,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken: timeoutClaimToken,
                remoteId: null,
                inputPayload: {
                  modality: 'image',
                  mode: 'text-to-image',
                  modelId: 'seedream-5.5',
                  prompt: 'Timeout test',
                  parameters: { aspect_ratio: '16:9', resolution: '2K' },
                  assetName: 'Timeout Test',
                  ...actorScope,
                },
              },
            ];
          }
          if (table === jobs && v.state === 'failed') timeoutFailedUpdates.push(v);
          return [{ id: timeoutJobId }];
        },
      });
      await assert.rejects(
        () =>
          processMediaGenerateJob(
            {
              db: timeoutDb,
              storage,
              eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
              logger: SILENT_LOGGER,
              workerId: 'media-gen-6733',
              gateway: timeoutGateway,
              pollIntervalMs: 1,
              tmpBaseDir: tmpRoot,
              library: new FakeLibraryFileStore(),
            },
            'generate_media',
            { jobId: timeoutJobId, workspaceId: WID_A },
          ),
        (err: unknown) =>
          err instanceof GatewayError &&
          err.code === 'provider_error' &&
          err.status === 503 &&
          err.retryable === true,
      );
      assert.equal(timeoutCatalogCalls, 3, 'worker catalog timeout must retry 3 times via retryRead');
      assert.equal(timeoutPosts, 0);
      assert.equal(timeoutFailedUpdates[0]?.errorCode, 'provider_error');

      // Genuine worker cancel via Redis cancel channel during slow catalog hydration records cancelled, not failed.
      const cancelJobId = randomUUID();
      const cancelStates: Array<unknown> = [];
      const cancelFetchGate = Promise.withResolvers<void>();
      let triggerCancel: (() => void) | null = null;
      let cancelClaimToken = '';
      const cancelCatalogGateway = new OpenDesignModelGateway({
        apiUrl: 'https://amr.example.test',
        linkUrl: 'https://link.example.test',
        internalToken: 'test-internal-token',
        requestTimeoutMs: 5_000,
        retryBaseDelayMs: 1,
        fetcher: async () => {
          queueMicrotask(() => triggerCancel?.());
          await cancelFetchGate.promise;
          return Response.json({ models: multiRatioCatalog });
        },
      });
      const cancelHydrateDb = createFakeDb({
        onUpdate(table, values) {
          const v = values as Record<string, unknown>;
          if (table === jobs && typeof v.claimToken === 'string') {
            cancelClaimToken = v.claimToken;
            return [
              {
                id: cancelJobId,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken: cancelClaimToken,
                remoteId: null,
                inputPayload: {
                  modality: 'image',
                  mode: 'text-to-image',
                  modelId: 'seedream-5.5',
                  prompt: 'Cancel during catalog hydrate',
                  parameters: { aspect_ratio: '16:9', resolution: '2K' },
                  assetName: 'Cancel Hydrate',
                  ...actorScope,
                },
              },
            ];
          }
          if (table === jobs && v.state) cancelStates.push(v.state);
          return [{ id: cancelJobId }];
        },
      });
      try {
        await assert.rejects(
          () =>
            processMediaGenerateJob(
              {
                db: cancelHydrateDb,
                storage,
                eventBus: {
                  publish: async () => 1,
                  subscribe: async (channel, handler) => {
                    triggerCancel = () => handler({ type: 'cancel' }, channel);
                    return async () => {};
                  },
                },
                logger: SILENT_LOGGER,
                workerId: 'media-gen-6733',
                gateway: cancelCatalogGateway,
                pollIntervalMs: 1,
                tmpBaseDir: tmpRoot,
                library: new FakeLibraryFileStore(),
              },
              'generate_media',
              { jobId: cancelJobId, workspaceId: WID_A },
            ),
          /COMMAND_CANCELLED/,
        );
        assert.deepEqual(cancelStates, ['cancelled']);
      } finally {
        cancelFetchGate.resolve();
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: Two-Phase CAS blob-gc & Expired Upload Sweeper', () => {
  it('deletes blob + thumbnails/{sha256}/ + derived/{sha256}/ and resurrects on transient S3 failure', async () => {
    const storage = new InMemoryStorage();
    const shaOk = 'a'.repeat(64);
    const shaFail = 'b'.repeat(64);

    await storage.putObject(workspaceBlobKey(WID_A, shaOk), Buffer.from('blob-ok'), 'video/mp4');
    await storage.putObject(thumbnailKey(WID_A, shaOk, 'w320'), Buffer.from('thumb'), 'image/jpeg');
    await storage.putObject(derivedAssetKey(WID_A, shaOk, 'waveform-peaks.json'), Buffer.from('{}'), 'application/json');

    await storage.putObject(workspaceBlobKey(WID_A, shaFail), Buffer.from('blob-fail'), 'video/mp4');
    storage.failDeleteKey = workspaceBlobKey(WID_A, shaFail);

    const finalized: string[] = [];
    const resurrected: string[] = [];

    const result = await sweepUnreferencedBlobs(
      {
        db: createFakeDb({}),
        storage,
        logger: SILENT_LOGGER,
        casOps: {
          markZeroRefForDeletion: async () => [
            { workspaceId: WID_A, sha256: shaOk, s3Key: workspaceBlobKey(WID_A, shaOk) },
            { workspaceId: WID_A, sha256: shaFail, s3Key: workspaceBlobKey(WID_A, shaFail) },
          ],
          finalizeBlobDeletion: async (_db, _wid, sha) => {
            finalized.push(sha);
            return true;
          },
          resurrectBlobIfReferenced: async (_db, _wid, sha) => {
            resurrected.push(sha);
            return true;
          },
        },
      },
      { batchSize: 500, graceSeconds: 86_400 },
    );

    assert.equal(result.claimed, 2);
    assert.equal(result.deleted, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.thumbnailsDeleted, 1);
    assert.equal(result.derivedDeleted, 1);
    assert.deepEqual(finalized, [shaOk]);
    assert.deepEqual(resurrected, [shaFail]);

    // Verify all 3 keyspaces for shaOk were removed from S3.
    assert.equal(storage.objects.has(workspaceBlobKey(WID_A, shaOk)), false);
    assert.ok(storage.trace.includes(`deletePrefix:${blobThumbnailsPrefix(WID_A, shaOk)}`));
    assert.ok(storage.trace.includes(`deletePrefix:${blobDerivedPrefix(WID_A, shaOk)}`));
  });

  it('sweeps expired upload tickets and deletes both main and companion font license staging keys', async () => {
    const storage = new InMemoryStorage();
    const mainKey = uploadStagingKey(WID_A, UID_A);
    const licKey = uploadLicenseStagingKey(WID_A, UID_A);
    await storage.putObject(mainKey, Buffer.from('stale'), 'font/woff2');
    await storage.putObject(licKey, Buffer.from('license'), 'text/plain');

    let updatedToExpired = false;
    const db = createFakeDb({
      selectQueue: [
        [
          {
            id: UID_A,
            workspaceId: WID_A,
            s3StagingKey: mainKey,
            licenseS3StagingKey: licKey,
            state: 'issued',
            expiresAt: new Date(Date.now() - 10_000),
          },
        ],
      ],
      onUpdate(table, values) {
        if (table === uploadTickets && (values as Record<string, unknown>).state === 'expired') {
          updatedToExpired = true;
        }
        return [];
      },
    });

    const res = await sweepExpiredUploads({ db, storage, logger: SILENT_LOGGER }, { batchSize: 100 });
    assert.equal(res.swept, 1);
    assert.equal(res.failed, 0);
    assert.equal(updatedToExpired, true);
    assert.equal(storage.objects.has(mainKey), false);
    assert.equal(storage.objects.has(licKey), false);
  });

  it('heals drifted ref_count=0 live blobs, enforces 7-day grace window, and protects concurrent references on finalize (c3)', async () => {
    assert.equal(runBlobGcSweep, sweepUnreferencedBlobs);

    const nowMs = Date.UTC(2026, 10, 20, 12, 0, 0);
    const dayMs = 86_400_000;
    const shaProjectFile = '1'.repeat(64);
    const shaVersionFile = '2'.repeat(64);
    const shaAssetVersion = '3'.repeat(64);
    const shaUploadTicket = '4'.repeat(64);
    const shaDriftedHigh = '5'.repeat(64);
    const shaWithinGrace = '6'.repeat(64);
    const shaPastGrace = '7'.repeat(64);

    interface BlobRow {
      workspaceId: string;
      sha256: string;
      s3Key: string;
      refCount: number;
      zeroRefSince: Date | null;
      gcState: 'active' | 'deleting';
    }

    const blobs = new Map<string, BlobRow>([
      [
        shaProjectFile,
        {
          workspaceId: WID_A,
          sha256: shaProjectFile,
          s3Key: workspaceBlobKey(WID_A, shaProjectFile),
          refCount: 0,
          zeroRefSince: new Date(nowMs - 10 * dayMs),
          gcState: 'active',
        },
      ],
      [
        shaVersionFile,
        {
          workspaceId: WID_A,
          sha256: shaVersionFile,
          s3Key: workspaceBlobKey(WID_A, shaVersionFile),
          refCount: 0,
          zeroRefSince: new Date(nowMs - 10 * dayMs),
          gcState: 'deleting',
        },
      ],
      [
        shaAssetVersion,
        {
          workspaceId: WID_A,
          sha256: shaAssetVersion,
          s3Key: workspaceBlobKey(WID_A, shaAssetVersion),
          refCount: 0,
          zeroRefSince: new Date(nowMs - 10 * dayMs),
          gcState: 'active',
        },
      ],
      [
        shaUploadTicket,
        {
          workspaceId: WID_A,
          sha256: shaUploadTicket,
          s3Key: workspaceBlobKey(WID_A, shaUploadTicket),
          refCount: 0,
          zeroRefSince: new Date(nowMs - 10 * dayMs),
          gcState: 'active',
        },
      ],
      [
        shaDriftedHigh,
        {
          workspaceId: WID_A,
          sha256: shaDriftedHigh,
          s3Key: workspaceBlobKey(WID_A, shaDriftedHigh),
          refCount: 2,
          zeroRefSince: null,
          gcState: 'active',
        },
      ],
      [
        shaWithinGrace,
        {
          workspaceId: WID_A,
          sha256: shaWithinGrace,
          s3Key: workspaceBlobKey(WID_A, shaWithinGrace),
          refCount: 0,
          zeroRefSince: new Date(nowMs - 6 * dayMs),
          gcState: 'active',
        },
      ],
      [
        shaPastGrace,
        {
          workspaceId: WID_A,
          sha256: shaPastGrace,
          s3Key: workspaceBlobKey(WID_A, shaPastGrace),
          refCount: 0,
          zeroRefSince: new Date(nowMs - 8 * dayMs),
          gcState: 'active',
        },
      ],
    ]);

    const pfRefs = [{ workspaceId: WID_A, blobScope: 'workspace', sha256: shaProjectFile }];
    const pvfRefs = [
      { workspaceId: WID_A, blobScope: 'workspace', sha256: shaVersionFile },
      { workspaceId: WID_A, blobScope: 'workspace', sha256: shaVersionFile },
    ];
    const avRefs = [{ workspaceId: WID_A, sha256: shaAssetVersion }];
    const activeUploadTickets = [{ workspaceId: WID_A, expectedSha256: shaUploadTicket, state: 'processing' }];

    const liveRefCount = (wid: string, sha: string) =>
      pfRefs.filter((r) => r.workspaceId === wid && r.blobScope === 'workspace' && r.sha256 === sha).length +
      pvfRefs.filter((r) => r.workspaceId === wid && r.blobScope === 'workspace' && r.sha256 === sha).length +
      avRefs.filter((r) => r.workspaceId === wid && r.sha256 === sha).length;
    const hasActiveUpload = (wid: string, sha: string) =>
      activeUploadTickets.some(
        (ut) =>
          ut.workspaceId === wid &&
          ut.expectedSha256 === sha &&
          ['issued', 'uploaded', 'processing'].includes(ut.state),
      );

    const storage = new InMemoryStorage();
    for (const row of blobs.values()) {
      await storage.putObject(row.s3Key, Buffer.from(`bytes-${row.sha256.slice(0, 4)}`), 'video/mp4');
      await storage.putObject(thumbnailKey(WID_A, row.sha256, 'w320'), Buffer.from('thumb'), 'image/jpeg');
      await storage.putObject(derivedAssetKey(WID_A, row.sha256, 'proxy.mp4'), Buffer.from('proxy'), 'video/mp4');
    }

    const dialect = new PgDialect();
    const callOrder: string[] = [];

    const markAndSweepDb = {
      execute: async (query: SQL) => {
        const compiled = dialect.sqlToQuery(query);
        if (compiled.sql.includes('WITH drifted_live AS')) {
          callOrder.push('reconcile:heal_live');
          const healed: Array<Record<string, unknown>> = [];
          for (const row of blobs.values()) {
            const count = liveRefCount(row.workspaceId, row.sha256);
            if (count > 0 && (row.refCount === 0 || row.zeroRefSince !== null || row.gcState === 'deleting')) {
              row.refCount = count;
              row.zeroRefSince = null;
              row.gcState = 'active';
              healed.push({ workspaceId: row.workspaceId, sha256: row.sha256, liveCount: count });
            }
          }
          return { rows: healed };
        }
        if (compiled.sql.includes('WITH drifted_unreferenced AS')) {
          callOrder.push('reconcile:mark_unref');
          const marked: Array<Record<string, unknown>> = [];
          for (const row of blobs.values()) {
            if (
              row.gcState === 'active' &&
              (row.refCount > 0 || row.zeroRefSince === null) &&
              liveRefCount(row.workspaceId, row.sha256) === 0 &&
              !hasActiveUpload(row.workspaceId, row.sha256)
            ) {
              row.refCount = 0;
              row.zeroRefSince = row.zeroRefSince ?? new Date(nowMs);
              marked.push({ workspaceId: row.workspaceId, sha256: row.sha256 });
            }
          }
          return { rows: marked };
        }
        if (compiled.sql.includes('WITH candidates AS')) {
          callOrder.push('mark_for_deletion');
          const graceSec = Number(compiled.params[0]);
          const cutoffMs = nowMs - graceSec * 1000;
          const claimed: Array<Record<string, unknown>> = [];
          for (const row of blobs.values()) {
            if (
              row.gcState === 'active' &&
              row.zeroRefSince !== null &&
              row.zeroRefSince.getTime() <= cutoffMs &&
              liveRefCount(row.workspaceId, row.sha256) === 0 &&
              !hasActiveUpload(row.workspaceId, row.sha256)
            ) {
              row.gcState = 'deleting';
              row.refCount = 0;
              claimed.push({ workspaceId: row.workspaceId, sha256: row.sha256, s3Key: row.s3Key });
            }
          }
          return { rows: claimed };
        }
        if (compiled.sql.includes('DELETE FROM workspace_blobs wb')) {
          callOrder.push('finalize_delete');
          const [wid, sha] = compiled.params as [string, string];
          const row = blobs.get(sha);
          if (
            row &&
            row.workspaceId === wid &&
            row.gcState === 'deleting' &&
            row.refCount === 0 &&
            liveRefCount(wid, sha) === 0 &&
            !hasActiveUpload(wid, sha)
          ) {
            blobs.delete(sha);
            return { rows: [{ sha256: sha }] };
          }
          return { rows: [] };
        }
        throw new Error(`Unexpected SQL in Mark-and-Sweep test: ${compiled.sql}`);
      },
    } as unknown as Database;

    const sweepRes = await runBlobGcSweep(
      {
        db: markAndSweepDb,
        storage,
        logger: SILENT_LOGGER,
      },
      { batchSize: 500, graceSeconds: DEFAULT_BLOB_GC_GRACE_SECONDS },
    );

    assert.deepEqual(callOrder, [
      'reconcile:heal_live',
      'reconcile:mark_unref',
      'mark_for_deletion',
      'finalize_delete',
    ]);
    assert.equal(sweepRes.reconciledLive, 3);
    assert.equal(sweepRes.markedUnreferenced, 1);
    assert.equal(sweepRes.claimed, 1);
    assert.equal(sweepRes.deleted, 1);
    assert.equal(sweepRes.failed, 0);

    // Drifted live blobs were healed and NEVER deleted.
    assert.equal(blobs.get(shaProjectFile)?.refCount, 1);
    assert.equal(blobs.get(shaProjectFile)?.zeroRefSince, null);
    assert.equal(blobs.get(shaProjectFile)?.gcState, 'active');
    assert.equal(blobs.get(shaVersionFile)?.refCount, 2);
    assert.equal(blobs.get(shaVersionFile)?.gcState, 'active');
    assert.equal(blobs.get(shaAssetVersion)?.refCount, 1);
    assert.equal(storage.objects.has(workspaceBlobKey(WID_A, shaProjectFile)), true);
    assert.equal(storage.objects.has(workspaceBlobKey(WID_A, shaVersionFile)), true);
    assert.equal(storage.objects.has(workspaceBlobKey(WID_A, shaAssetVersion)), true);

    // Active upload ticket, newly zeroed drifted-high blob, and within-grace blob all survived.
    assert.equal(blobs.has(shaUploadTicket), true);
    assert.equal(storage.objects.has(workspaceBlobKey(WID_A, shaUploadTicket)), true);
    assert.equal(blobs.get(shaDriftedHigh)?.refCount, 0);
    assert.equal(blobs.get(shaDriftedHigh)?.zeroRefSince?.getTime(), nowMs);
    assert.equal(blobs.has(shaWithinGrace), true);

    // Only the truly unreferenced 8-day-old blob (plus thumb + proxy) was deleted.
    assert.equal(blobs.has(shaPastGrace), false);
    assert.equal(storage.objects.has(workspaceBlobKey(WID_A, shaPastGrace)), false);
    assert.equal(storage.objects.has(thumbnailKey(WID_A, shaPastGrace, 'w320')), false);
    assert.equal(storage.objects.has(derivedAssetKey(WID_A, shaPastGrace, 'proxy.mp4')), false);

    // Concurrent live reference before finalize prevents PG deletion.
    const shaRace = '8'.repeat(64);
    blobs.set(shaRace, {
      workspaceId: WID_A,
      sha256: shaRace,
      s3Key: workspaceBlobKey(WID_A, shaRace),
      refCount: 0,
      zeroRefSince: new Date(nowMs - 9 * dayMs),
      gcState: 'deleting',
    });
    pfRefs.push({ workspaceId: WID_A, blobScope: 'workspace', sha256: shaRace });
    assert.equal(await finalizeBlobDeletion(markAndSweepDb, WID_A, shaRace), false);
    assert.equal(blobs.has(shaRace), true);

    // Direct markZeroRefForDeletion also guards NOT EXISTS without running reconcile first.
    const shaDirectLive = '9'.repeat(64);
    blobs.set(shaDirectLive, {
      workspaceId: WID_A,
      sha256: shaDirectLive,
      s3Key: workspaceBlobKey(WID_A, shaDirectLive),
      refCount: 0,
      zeroRefSince: new Date(nowMs - 10 * dayMs),
      gcState: 'active',
    });
    avRefs.push({ workspaceId: WID_A, sha256: shaDirectLive });
    const directClaimed = await markZeroRefForDeletion(markAndSweepDb, {
      graceSeconds: DEFAULT_BLOB_GC_GRACE_SECONDS,
      batchSize: 50,
    });
    assert.equal(directClaimed.some((b) => b.sha256 === shaDirectLive), false);
    const rec = await reconcileDriftedBlobRefCounts(markAndSweepDb);
    assert.equal(rec.healedLive >= 1, true);
    assert.equal(blobs.get(shaDirectLive)?.refCount, 1);
  });
});

describe('MCP CloudImportAssetsService -> worker-media end-to-end project_asset integration', () => {
  it('commits prepare_upload + upload_ticket (image + font/license) and url imports into project_files, revision, versions, snapshots, history, and exact CAS refcounts', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-mcp-ingest-e2e-'));
    try {
      const storage = new InMemoryStorage();
      const published: Array<{ channel: string; payload: unknown }> = [];

      // Seed an active project with 1 workspace-scoped file (refCount=2: live + v1 snapshot)
      // and 1 catalog-scoped file (not tracked in workspace_blobs).
      const indexHtmlBytes = Buffer.from('<div data-composition-id="main">Hello</div>', 'utf8');
      const indexHtmlSha = createHash('sha256').update(indexHtmlBytes).digest('hex');
      const catalogBgSha = 'c'.repeat(64);
      const v1Id = randomUUID();
      const h1Id = randomUUID();

      const projectFilesMap = new Map<
        string,
        {
          workspaceId: string;
          projectId: string;
          path: string;
          blobScope: 'workspace' | 'catalog';
          sha256: string;
          sizeBytes: number;
          mimeType: string;
          isText: boolean;
        }
      >([
        [
          'index.html',
          {
            workspaceId: WID_A,
            projectId: PID_A,
            path: 'index.html',
            blobScope: 'workspace',
            sha256: indexHtmlSha,
            sizeBytes: indexHtmlBytes.byteLength,
            mimeType: 'text/html',
            isText: true,
          },
        ],
        [
          'assets/bg.webp',
          {
            workspaceId: WID_A,
            projectId: PID_A,
            path: 'assets/bg.webp',
            blobScope: 'catalog',
            sha256: catalogBgSha,
            sizeBytes: 4096,
            mimeType: 'image/webp',
            isText: false,
          },
        ],
      ]);

      const initialRevision = computeProjectRevision(
        [...projectFilesMap.values()].map((f) => ({ path: f.path, size: f.sizeBytes, hash: f.sha256 })),
      );
      const projectRow = {
        id: PID_A,
        workspaceId: WID_A,
        trashed: false,
        revision: initialRevision,
        currentVersionId: v1Id,
        currentVersionNumber: 1,
        currentHistorySeq: 1,
      };
      const versionRows: Array<Record<string, unknown>> = [
        {
          id: v1Id,
          workspaceId: WID_A,
          projectId: PID_A,
          versionNumber: 1,
          revision: initialRevision,
          source: 'baseline',
          summary: 'Baseline',
          requestId: null,
        },
      ];
      const versionFileRows: Array<Record<string, unknown>> = [
        {
          versionId: v1Id,
          workspaceId: WID_A,
          projectId: PID_A,
          path: 'index.html',
          blobScope: 'workspace',
          sha256: indexHtmlSha,
          sizeBytes: indexHtmlBytes.byteLength,
          mimeType: 'text/html',
        },
        {
          versionId: v1Id,
          workspaceId: WID_A,
          projectId: PID_A,
          path: 'assets/bg.webp',
          blobScope: 'catalog',
          sha256: catalogBgSha,
          sizeBytes: 4096,
          mimeType: 'image/webp',
        },
      ];
      const historyRows: Array<Record<string, unknown>> = [
        {
          id: h1Id,
          workspaceId: WID_A,
          projectId: PID_A,
          seq: 1,
          versionId: v1Id,
          parentEntryId: null,
          actorKind: 'system',
          actorName: 'bootstrap',
          label: 'Baseline',
          undone: false,
        },
      ];

      // Workspace CAS refcounts (catalog blobs must never appear here).
      const blobRefCounts = new Map<string, number>([[indexHtmlSha, 2]]);
      const receipts = new Map<
        string,
        { inputHash: string; state: string; responsePayload: Record<string, unknown> | null }
      >();
      const ticketMap = new Map<string, UploadTicketRecord & { resultPayload?: Record<string, unknown> | null }>();
      const jobMap = new Map<string, Record<string, unknown>>();

      let activeTicketId: string | null = null;
      let activeJobId: string | null = null;

      // Stateful Drizzle-compatible fake DB enforcing unique constraints on versions & history.
      const statefulDb = {
        select(cols?: Record<string, unknown>) {
          let targetTable: unknown;
          const resolve = () => {
            if (targetTable === uploadTickets) {
              const row = activeTicketId ? ticketMap.get(activeTicketId) : undefined;
              return Promise.resolve(row ? [row] : []);
            }
            if (targetTable === projects) {
              return Promise.resolve([{ ...projectRow }]);
            }
            if (targetTable === projectFiles) {
              return Promise.resolve([...projectFilesMap.values()]);
            }
            if (targetTable === projectVersions) {
              const maxVer = versionRows.reduce((m, r) => Math.max(m, Number(r.versionNumber ?? 0)), 0);
              return Promise.resolve([{ maxVer }]);
            }
            if (targetTable === projectHistoryEntries) {
              if (cols && 'maxSeq' in cols) {
                const maxSeq = historyRows.reduce((m, r) => Math.max(m, Number(r.seq ?? 0)), 0);
                return Promise.resolve([{ maxSeq }]);
              }
              const parent = historyRows.find((h) => h.seq === projectRow.currentHistorySeq);
              return Promise.resolve(parent ? [{ id: parent.id }] : []);
            }
            return Promise.resolve([]);
          };
          const chain: Record<string, unknown> = {
            from(table: unknown) {
              targetTable = table;
              return chain;
            },
            where: () => chain,
            limit: () => chain,
            for: () => chain,
            then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
          };
          return chain;
        },
        insert(table: unknown) {
          return {
            values(rawValues: unknown) {
              const run = () => {
                const rows = Array.isArray(rawValues) ? rawValues : [rawValues];
                if (table === projectFiles) {
                  for (const row of rows as Array<Record<string, unknown>>) {
                    projectFilesMap.set(String(row.path), {
                      workspaceId: String(row.workspaceId),
                      projectId: String(row.projectId),
                      path: String(row.path),
                      blobScope: row.blobScope as 'workspace' | 'catalog',
                      sha256: String(row.sha256),
                      sizeBytes: Number(row.sizeBytes),
                      mimeType: String(row.mimeType),
                      isText: Boolean(row.isText),
                    });
                  }
                } else if (table === projectVersions) {
                  for (const row of rows as Array<Record<string, unknown>>) {
                    assert.equal(
                      versionRows.some((v) => v.versionNumber === row.versionNumber),
                      false,
                      `Duplicate project_versions.version_number ${String(row.versionNumber)}`,
                    );
                    if (row.requestId) {
                      assert.equal(
                        versionRows.some((v) => v.requestId === row.requestId),
                        false,
                        `Duplicate project_versions.request_id ${String(row.requestId)}`,
                      );
                    }
                    versionRows.push({ ...row });
                  }
                } else if (table === projectVersionFiles) {
                  for (const row of rows as Array<Record<string, unknown>>) {
                    versionFileRows.push({ ...row });
                  }
                } else if (table === projectHistoryEntries) {
                  for (const row of rows as Array<Record<string, unknown>>) {
                    assert.equal(
                      historyRows.some((h) => h.seq === row.seq),
                      false,
                      `Duplicate project_history_entries.seq ${String(row.seq)}`,
                    );
                    historyRows.push({ ...row });
                  }
                }
                return Promise.resolve(rows);
              };
              const chain: Record<string, unknown> = {
                onConflictDoUpdate: () => chain,
                returning: () => run(),
                then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => run().then(ok, err),
              };
              return chain;
            },
          };
        },
        update(table: unknown) {
          return {
            set(values: Record<string, unknown>) {
              const run = () => {
                if (table === projects) {
                  Object.assign(projectRow, values);
                } else if (table === uploadTickets && activeTicketId) {
                  const row = ticketMap.get(activeTicketId);
                  if (row) Object.assign(row, values);
                } else if (table === jobs && activeJobId) {
                  const row = jobMap.get(activeJobId);
                  if (row) Object.assign(row, values);
                }
                return Promise.resolve([]);
              };
              const chain: Record<string, unknown> = {
                where: () => chain,
                returning: () => run(),
                then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => run().then(ok, err),
              };
              return chain;
            },
          };
        },
        delete() {
          const chain: Record<string, unknown> = {
            where: () => chain,
            then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve([]).then(ok, err),
          };
          return chain;
        },
        transaction: async <T>(fn: (tx: Database) => Promise<T>): Promise<T> => fn(statefulDb as unknown as Database),
      } as unknown as Database;

      const store: ImportAssetsStore = {
        async assertActiveProject(workspaceId, projectId) {
          assert.equal(workspaceId, WID_A);
          assert.equal(projectId, PID_A);
          return { id: projectId };
        },
        async findReceipt(workspaceId, scope, requestId) {
          return receipts.get(`${workspaceId}:${scope}:${requestId}`) ?? null;
        },
        async saveCompletedReceipt(input) {
          receipts.set(`${input.workspaceId}:${input.scope}:${input.requestId}`, {
            inputHash: input.inputHash,
            state: 'completed',
            responsePayload: input.responsePayload,
          });
        },
        async insertUploadTicket(input) {
          const rec: UploadTicketRecord = { ...input, state: 'issued' };
          ticketMap.set(rec.id, rec);
          return rec;
        },
        async findUploadTicket(_workspaceId, ticketId) {
          return ticketMap.get(ticketId) ?? null;
        },
        async markUploadTicketProcessing(_workspaceId, ticketId) {
          const rec = ticketMap.get(ticketId);
          if (!rec || (rec.state !== 'issued' && rec.state !== 'uploaded')) return false;
          rec.state = 'processing';
          return true;
        },
        async revertUploadTicketProcessing(_workspaceId, ticketId, previousState) {
          const rec = ticketMap.get(ticketId);
          if (rec) rec.state = previousState;
        },
        async createMediaIngestJob(input) {
          jobMap.set(input.id, { ...input, state: 'queued' });
        },
        async markMediaIngestJobFailed(_workspaceId, jobId, errorCode, errorMessage) {
          const row = jobMap.get(jobId);
          if (row) Object.assign(row, { state: 'failed', errorCode, errorMessage });
        },
        async commitLibraryAssetZeroCopy() {
          throw new Error('not used');
        },
      };
      const enqueued: Array<{ name: MediaIngestJobName; payload: MediaIngestPayloadMap[MediaIngestJobName] }> = [], quotaGates: string[] = [];
      const importService = new CloudImportAssetsService({
        store,
        storage,
        queues: {
          async enqueueMediaIngest(name, payload) {
            // Run the REAL BullMQ Zod payload validator to prove targetPath survives queue validation!
            const validated = validateMediaIngestPayload(name, payload);
            enqueued.push({ name, payload: validated });
            return {} as never;
          },
        },
        config: {
          S3_PRESIGN_PUT_TTL_SEC: 900,
          ALLOW_DOH_FAKEIP_FALLBACK: false,
        },
        libraryQuota: { gateUpload: async (_auth: unknown, uploadId: string) => { quotaGates.push(uploadId); } } as never,
        urlValidation: {
          resolveDns: true,
          dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
        },
      });

      const auth = {
        workspaceId: WID_A,
        userId: UID_A,
        role: 'editor' as const,
        scopes: [...PAT_SCOPES],
        authMode: 'dev' as const,
        authMethod: 'pat' as const,
      };

      // Build deterministic PNG + WOFF2 + license + remote URL PNG fixtures.
      const uploadPngBytes = await sharp({
        create: { width: 24, height: 16, channels: 4, background: { r: 20, g: 160, b: 90, alpha: 1 } },
      })
        .png()
        .toBuffer();
      const uploadPngSha = createHash('sha256').update(uploadPngBytes).digest('hex');

      const fontBytes = Buffer.concat([Buffer.from('wOF2', 'ascii'), Buffer.alloc(48, 0x55)]);
      const fontSha = createHash('sha256').update(fontBytes).digest('hex');
      const licenseBytes = Buffer.from('SIL Open Font License 1.1\n', 'utf8');
      const licenseSha = createHash('sha256').update(licenseBytes).digest('hex');

      const remotePngBytes = await sharp({
        create: { width: 32, height: 20, channels: 4, background: { r: 180, g: 60, b: 220, alpha: 1 } },
      })
        .png()
        .toBuffer();
      const remotePngSha = createHash('sha256').update(remotePngBytes).digest('hex');

      // Step 1: prepare_upload for an image + a WOFF2 font with companion license.
      const prepared = await importService.prepareUpload(auth, {
        action: 'prepare_upload',
        projectId: PID_A,
        requestId: 'req-e2e-prep',
        files: [
          {
            itemId: 'img-1',
            filename: 'hero.png',
            mimeType: 'image/png',
            bytes: uploadPngBytes.byteLength,
            sha256: uploadPngSha,
          },
          {
            itemId: 'font-1',
            filename: 'Inter Bold:v2.woff2',
            mimeType: 'font/woff2',
            bytes: fontBytes.byteLength,
            sha256: fontSha,
            licenseFilename: 'OFL.txt',
            licenseBytes: licenseBytes.byteLength,
          },
        ],
      }); assert.equal(quotaGates.length, 2, 'MCP prepare_upload routes project tickets through the quota gate');

      const imgTicket = ticketMap.get(prepared.tickets[0].ticketId)!;
      const fontTicket = ticketMap.get(prepared.tickets[1].ticketId)!;
      assert.equal(imgTicket.targetPath, `assets/imported/${imgTicket.id}.png`);
      assert.equal(fontTicket.targetPath, 'fonts/Inter-Bold-v2.woff2');
      assert.equal(resolveProjectAssetTargetPath('abc', 'clip.mp4', 'video/mp4'), 'assets/imported/abc.mp4');

      // Simulate client presigned PUT uploads into S3 staging.
      await storage.putObject(imgTicket.s3StagingKey, uploadPngBytes, 'image/png');
      await storage.putObject(fontTicket.s3StagingKey, fontBytes, 'font/woff2');
      await storage.putObject(fontTicket.licenseS3StagingKey!, licenseBytes, 'text/plain; charset=utf-8');

      // Step 2: Commit both upload_tickets + a public HTTPS URL in a single batch (same requestId).
      const batchRes = await importService.importItems(auth, {
        projectId: PID_A,
        requestId: 'req-e2e-batch',
        items: [
          { itemId: 'img-1', source: { kind: 'upload_ticket', ticketId: imgTicket.id }, name: 'Hero PNG' },
          { itemId: 'font-1', source: { kind: 'upload_ticket', ticketId: fontTicket.id }, name: 'Inter Bold' },
          {
            itemId: 'url-1',
            source: { kind: 'url', url: 'https://cdn.example.com/banner.png', expectedSha256: remotePngSha },
            name: 'Remote Banner',
          },
        ],
      });

      assert.equal(batchRes.status, 'processing');
      assert.equal(enqueued.length, 3);
      assert.equal(enqueued[0].name, 'upload_commit');
      assert.equal(enqueued[1].name, 'upload_commit');
      assert.equal(enqueued[2].name, 'url_fetch'); assert.equal(quotaGates.length, 3, 'MCP URL project imports reserve through the quota gate'); assert.equal(quotaGates[2], (enqueued[2].payload as { jobId: string }).jobId);
      const blockedImport = new CloudImportAssetsService({ store, storage, queues: { enqueueMediaIngest: async () => ({}) as never }, config: { S3_PRESIGN_PUT_TTL_SEC: 900, ALLOW_DOH_FAKEIP_FALLBACK: false }, libraryQuota: { gateUpload: async () => { throw new CloudError('LIBRARY_QUOTA_EXCEEDED', 'full', { status: 413 }); } } as never, urlValidation: { resolveDns: true, dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }] } });
      const blocked = await blockedImport.importItems(auth, { projectId: PID_A, requestId: 'req-hard-block-url', items: [{ itemId: 'url-blocked', source: { kind: 'url', url: 'https://cdn.example.com/full.png' } }] });
      assert.equal(blocked.status, 'failed'); assert.equal(blocked.items[0]?.error?.code, 'LIBRARY_QUOTA_EXCEEDED');

      const workerDeps = {
        db: statefulDb,
        storage,
        eventBus: {
          publish: async (channel: string, payload: unknown) => {
            published.push({ channel, payload });
            return 1;
          },
        },
        logger: SILENT_LOGGER,
        workerId: 'media-e2e-1',
        tmpBaseDir: tmpRoot,
        probeMedia: async (filePath: string) => {
          const info = await stat(filePath);
          const meta = await sharp(filePath).metadata();
          return {
            modality: 'image' as const,
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: info.size,
            width: meta.width ?? 16,
            height: meta.height ?? 16,
          };
        },
        fetchPublicUrlToFile: async (_url: string, destPath: string) => {
          await writeFile(destPath, remotePngBytes);
          return {
            finalUrl: 'https://cdn.example.com/banner.png',
            bytes: remotePngBytes.byteLength,
            sha256: remotePngSha,
          };
        },
        applyBlobDeltas: async (_tx: unknown, _wid: string, deltas: Parameters<typeof normalizeBlobRefDeltas>[0]) => {
          // Verify deltas arrive already sorted ascending by sha256 to avoid PG deadlocks.
          const shas = deltas.map((d) => d.sha256);
          assert.deepEqual(shas, [...shas].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
          for (const d of normalizeBlobRefDeltas(deltas)) {
            const next = (blobRefCounts.get(d.sha256) ?? 0) + d.delta;
            assert.ok(next >= 0, `CAS refcount underflow for ${d.sha256}`);
            blobRefCounts.set(d.sha256, next);
          }
        },
      };

      // Step 3: Run worker-media handlers end-to-end on the exact enqueued payloads.
      const imgPayload = enqueued[0].payload as MediaIngestPayloadMap['upload_commit'];
      activeTicketId = imgPayload.uploadId;
      activeJobId = imgPayload.jobId;
      const imgCommitted = await handleUploadCommitJob(workerDeps, imgPayload);

      const fontPayload = enqueued[1].payload as MediaIngestPayloadMap['upload_commit'];
      activeTicketId = fontPayload.uploadId;
      activeJobId = fontPayload.jobId;
      const fontCommitted = await handleUploadCommitJob(workerDeps, fontPayload);

      const urlPayload = enqueued[2].payload as MediaIngestPayloadMap['url_fetch'];
      activeTicketId = null;
      activeJobId = urlPayload.jobId;
      const urlCommitted = await handleUrlFetchJob(workerDeps, urlPayload);

      // Step 4: Verify project_files, canonical projects.revision, versions, snapshots, history, events & CAS refcounts.
      const expectedPaths = [
        'index.html',
        'assets/bg.webp',
        `assets/imported/${imgTicket.id}.png`,
        'fonts/Inter-Bold-v2.woff2',
        'fonts/OFL.txt',
        `assets/imported/${urlPayload.jobId}.png`,
      ];
      assert.deepEqual([...projectFilesMap.keys()].sort(), [...expectedPaths].sort());

      const finalExpectedRevision = computeProjectRevision(
        [...projectFilesMap.values()].map((f) => ({ path: f.path, size: f.sizeBytes, hash: f.sha256 })),
      );
      assert.equal(projectRow.revision, finalExpectedRevision);
      assert.notEqual(projectRow.revision, initialRevision);
      assert.equal(projectRow.currentVersionNumber, 4);
      assert.equal(projectRow.currentHistorySeq, 4);
      assert.equal(versionRows.length, 4);
      assert.deepEqual(
        versionRows.map((v) => v.versionNumber),
        [1, 2, 3, 4],
      );
      assert.equal(versionRows[3].id, projectRow.currentVersionId);
      assert.equal(versionRows[3].revision, finalExpectedRevision);
      assert.equal(imgCommitted.projectVersionNumber, 2);
      assert.equal(fontCommitted.projectVersionNumber, 3);
      assert.equal(urlCommitted.projectVersionNumber, 4);
      assert.equal(urlCommitted.projectRevision, finalExpectedRevision);

      // Verify project_version_files snapshots match file counts per version (2 -> 3 -> 5 -> 6).
      const countForVersion = (versionId: unknown) =>
        versionFileRows.filter((row) => row.versionId === versionId).length;
      assert.equal(countForVersion(versionRows[0].id), 2);
      assert.equal(countForVersion(versionRows[1].id), 3);
      assert.equal(countForVersion(versionRows[2].id), 5);
      assert.equal(countForVersion(versionRows[3].id), 6);

      // Verify history chain links parentEntryId sequentially across v1 -> v2 -> v3 -> v4.
      assert.deepEqual(
        historyRows.map((h) => h.seq),
        [1, 2, 3, 4],
      );
      assert.equal(historyRows[1].parentEntryId, historyRows[0].id);
      assert.equal(historyRows[2].parentEntryId, historyRows[1].id);
      assert.equal(historyRows[3].parentEntryId, historyRows[2].id);

      // Verify exact CAS refcounts (live project_files + all project_version_files snapshots).
      const imgCasSha = String(imgCommitted.sha256);
      const urlCasSha = String(urlCommitted.sha256);
      assert.equal(blobRefCounts.get(indexHtmlSha), 5); // 1 live + 4 snapshots (v1..v4)
      assert.equal(blobRefCounts.get(imgCasSha), 4); // 1 live + 3 snapshots (v2..v4)
      assert.equal(blobRefCounts.get(fontSha), 3); // 1 live + 2 snapshots (v3..v4)
      assert.equal(blobRefCounts.get(licenseSha), 3); // 1 live + 2 snapshots (v3..v4)
      assert.equal(blobRefCounts.get(urlCasSha), 2); // 1 live + 1 snapshot (v4)
      assert.equal(blobRefCounts.has(catalogBgSha), false, 'Catalog blobs must never enter workspace_blobs');

      // Verify om:project:{wid}:{pid} file-change events carry the real updated projects.revision (not raw file sha256),
      // alongside independent media-ingest-status progress/completed events.
      const projEvents = published.filter(
        (e) =>
          e.channel === projectChannel(WID_A, PID_A) &&
          (e.payload as { type?: string }).type === 'file-change',
      );
      const ingestEvents = published.filter(
        (e) =>
          e.channel === projectChannel(WID_A, PID_A) &&
          (e.payload as { type?: string }).type === 'media-ingest-status',
      );
      assert.equal(projEvents.length, 3);
      assert.ok(ingestEvents.filter((e) => (e.payload as { state?: string }).state === 'completed').length === 3);
      assert.equal((projEvents[0].payload as { revision: string }).revision, imgCommitted.projectRevision);
      assert.equal((projEvents[1].payload as { revision: string }).revision, fontCommitted.projectRevision);
      assert.equal((projEvents[2].payload as { revision: string }).revision, finalExpectedRevision);
      assert.deepEqual((projEvents[1].payload as { paths: string[] }).paths, [
        'fonts/Inter-Bold-v2.woff2',
        'fonts/OFL.txt',
      ]);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: Dual-Track Preview Proxy Generation (c1)', () => {
  it('classifies eligible media vs skipped formats accurately', () => {
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'video/mp4', sizeBytes: 1024 })?.derivedName, 'proxy.mp4');
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'video/webm', sizeBytes: 1024 })?.derivedName, 'proxy.mp4');
    assert.equal(
      classifyPreviewProxyTarget({ mimeType: 'image/png', sizeBytes: 200 * 1024, width: 800 })?.derivedName,
      'proxy.webp',
    );
    assert.equal(
      classifyPreviewProxyTarget({ mimeType: 'image/jpeg', sizeBytes: 50 * 1024, width: 2560 })?.derivedName,
      'proxy.webp',
    );
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'image/png', sizeBytes: 50 * 1024, width: 800 }), null);
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'image/svg+xml', sizeBytes: 500 * 1024, width: 4000 }), null);
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'image/gif', sizeBytes: 500 * 1024, width: 4000 }), null);
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'image/webp', sizeBytes: 500 * 1024, width: 4000 }), null);
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'audio/wav', sizeBytes: 1024 })?.derivedName, 'proxy.m4a');
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'audio/x-wav', sizeBytes: 1024 })?.derivedName, 'proxy.m4a');
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'audio/wave', sizeBytes: 1024 })?.derivedName, 'proxy.m4a');
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'audio/flac', sizeBytes: 1024 })?.derivedName, 'proxy.m4a');
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'audio/mpeg', sizeBytes: 500 * 1024 }), null);
    assert.equal(classifyPreviewProxyTarget({ mimeType: 'font/woff2', sizeBytes: 500 * 1024 }), null);
  });

  it('generates valid proxy.mp4 (720p H.264 faststart), proxy.webp (<=1920px), and proxy.m4a (AAC), persists metadata, is idempotent, and cleans /tmp', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-proxy-'));
    try {
      const bins = verificationBinaries();
      const storage = new InMemoryStorage();
      const dialect = new PgDialect();
      const blobMetadataBySha = new Map<string, Record<string, unknown>>();

      const createProxyDb = (sha256: string) =>
        ({
          select: () => {
            const chain: Record<string, unknown> = {
              from: () => chain,
              where: () => chain,
              limit: () =>
                Promise.resolve([
                  {
                    metadata: blobMetadataBySha.get(sha256) ?? null,
                    gcState: 'active',
                  },
                ]),
            };
            return chain;
          },
          update: (table: unknown) => ({
            set: (values: Record<string, unknown>) => {
              const run = () => {
                if (table === workspaceBlobs && values.metadata) {
                  const query = dialect.sqlToQuery(values.metadata as SQL);
                  const patchJson = query.params.find((p): p is string => typeof p === 'string');
                  if (patchJson) {
                    const patch = JSON.parse(patchJson) as Record<string, unknown>;
                    blobMetadataBySha.set(sha256, {
                      ...(blobMetadataBySha.get(sha256) ?? {}),
                      ...patch,
                    });
                  }
                }
                return Promise.resolve([{ sha256 }]);
              };
              const chain: Record<string, unknown> = {
                where: () => chain,
                returning: () => run(),
              };
              return chain;
            },
          }),
        }) as unknown as Database;

      // 1. Video -> 720p H.264 faststart proxy.mp4
      const synthVideoPath = path.join(tmpRoot, 'synth-source.mp4');
      await execFileAsync(bins.ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1600x900:rate=30:duration=0.4',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=44100:duration=0.4',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        '-y',
        synthVideoPath,
      ]);
      const videoBytes = await readFile(synthVideoPath);
      const videoSha = createHash('sha256').update(videoBytes).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, videoSha), videoBytes, 'video/mp4');

      const proxyTmpDir = path.join(tmpRoot, 'work');
      const videoRes = await handleGeneratePreviewProxyJob(
        {
          db: createProxyDb(videoSha),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-proxy-1',
          tmpBaseDir: proxyTmpDir,
        },
        {
          kind: 'generate_preview_proxy',
          workspaceId: WID_A,
          sha256: videoSha,
          mimeType: 'video/mp4',
          sizeBytes: videoBytes.byteLength,
          width: 1600,
          height: 900,
        },
      );

      assert.equal(videoRes.status, 'ready');
      const videoProxyKey = derivedAssetKey(WID_A, videoSha, 'proxy.mp4');
      assert.equal(videoRes.previewProxy?.s3Key, videoProxyKey);
      assert.equal(videoRes.previewProxy?.mimeType, 'video/mp4');
      assert.equal(videoRes.previewProxy?.width, 1280);
      assert.equal(videoRes.previewProxy?.height, 720);
      assert.equal(videoRes.previewProxy?.codec, 'h264');
      assert.ok((videoRes.previewProxy?.sizeBytes ?? 0) > 0);

      const storedVideoProxy = storage.objects.get(videoProxyKey);
      assert.ok(storedVideoProxy && storedVideoProxy.bytes.byteLength > 0);
      const moovOffset = storedVideoProxy.bytes.indexOf(Buffer.from('moov', 'ascii'));
      const mdatOffset = storedVideoProxy.bytes.indexOf(Buffer.from('mdat', 'ascii'));
      assert.ok(moovOffset > 0 && mdatOffset > moovOffset, 'proxy.mp4 must have moov before mdat (+faststart)');

      const persistedVideoMeta = blobMetadataBySha.get(videoSha)?.previewProxy as PreviewProxyMetadata;
      assert.equal(persistedVideoMeta.status, 'ready');
      assert.equal(persistedVideoMeta.s3Key, videoProxyKey);

      // Idempotency: re-running skips S3 download & transcoding when status === 'ready'.
      let getStreamCalledOnRerun = false;
      const origGetStream = storage.getObjectStream.bind(storage);
      storage.getObjectStream = async (key) => {
        getStreamCalledOnRerun = true;
        return origGetStream(key);
      };
      const rerunRes = (await processMediaIngestJob(
        {
          db: createProxyDb(videoSha),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-proxy-1',
          tmpBaseDir: proxyTmpDir,
        },
        'generate_preview_proxy',
        {
          kind: 'generate_preview_proxy',
          workspaceId: WID_A,
          sha256: videoSha,
          mimeType: 'video/mp4',
          sizeBytes: videoBytes.byteLength,
          width: 1600,
          height: 900,
        },
      )) as { status: string; reason?: string };
      assert.equal(rerunRes.status, 'skipped');
      assert.equal(rerunRes.reason, 'already_ready');
      assert.equal(getStreamCalledOnRerun, false);
      storage.getObjectStream = origGetStream;

      // 2. High-res PNG (2400x1200) -> <=1920px WebP proxy.webp
      const largePng = await sharp({
        create: { width: 2400, height: 1200, channels: 4, background: { r: 30, g: 140, b: 220, alpha: 1 } },
      })
        .png()
        .toBuffer();
      const pngSha = createHash('sha256').update(largePng).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, pngSha), largePng, 'image/png');

      const imgRes = await handleGeneratePreviewProxyJob(
        {
          db: createProxyDb(pngSha),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-proxy-1',
          tmpBaseDir: proxyTmpDir,
        },
        {
          kind: 'generate_preview_proxy',
          workspaceId: WID_A,
          sha256: pngSha,
          mimeType: 'image/png',
          sizeBytes: largePng.byteLength,
          width: 2400,
          height: 1200,
        },
      );
      assert.equal(imgRes.status, 'ready');
      const imgProxyKey = derivedAssetKey(WID_A, pngSha, 'proxy.webp');
      assert.equal(imgRes.previewProxy?.s3Key, imgProxyKey);
      assert.equal(imgRes.previewProxy?.mimeType, 'image/webp');
      assert.equal(imgRes.previewProxy?.width, 1920);
      assert.equal(imgRes.previewProxy?.height, 960);
      const storedWebp = storage.objects.get(imgProxyKey);
      assert.ok(storedWebp);
      const webpMeta = await sharp(storedWebp.bytes).metadata();
      assert.equal(webpMeta.format, 'webp');
      assert.equal(webpMeta.width, 1920);

      // 3. Uncompressed WAV -> AAC proxy.m4a
      const synthWavPath = path.join(tmpRoot, 'synth-source.wav');
      await execFileAsync(bins.ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=44100:duration=0.4',
        '-c:a',
        'pcm_s16le',
        '-y',
        synthWavPath,
      ]);
      const wavBytes = await readFile(synthWavPath);
      const wavSha = createHash('sha256').update(wavBytes).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, wavSha), wavBytes, 'audio/wav');

      const audioRes = await handleGeneratePreviewProxyJob(
        {
          db: createProxyDb(wavSha),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-proxy-1',
          tmpBaseDir: proxyTmpDir,
        },
        {
          kind: 'generate_preview_proxy',
          workspaceId: WID_A,
          sha256: wavSha,
          mimeType: 'audio/wav',
          sizeBytes: wavBytes.byteLength,
        },
      );
      assert.equal(audioRes.status, 'ready');
      const audioProxyKey = derivedAssetKey(WID_A, wavSha, 'proxy.m4a');
      assert.equal(audioRes.previewProxy?.s3Key, audioProxyKey);
      assert.equal(audioRes.previewProxy?.mimeType, 'audio/mp4');
      assert.equal(audioRes.previewProxy?.codec, 'aac');
      const storedAudioProxy = storage.objects.get(audioProxyKey);
      assert.ok(storedAudioProxy && storedAudioProxy.bytes.byteLength > 0);
      const verifyAudioPath = path.join(tmpRoot, 'verify-proxy.m4a');
      await writeFile(verifyAudioPath, storedAudioProxy.bytes);
      const probeAudio = await execFileAsync(bins.ffprobe, [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_name',
        '-of',
        'json',
        verifyAudioPath,
      ]);
      const audioStreams = (JSON.parse(probeAudio.stdout) as { streams?: Array<{ codec_name?: string }> }).streams;
      assert.equal(audioStreams?.[0]?.codec_name, 'aac');

      // Verify /tmp scratch dirs under proxyTmpDir were all cleaned up in finally.
      const leftovers = await readdir(proxyTmpDir);
      assert.deepEqual(leftovers, []);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('warms no derived jobs for Shelf library uploads, waveform and proxy on probe, and tolerates queue failure during URL ingest', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-proxy-enq-'));
    try {
      const storage = new InMemoryStorage();
      const dummyVideo = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
      const videoSha = createHash('sha256').update(dummyVideo).digest('hex');
      const stagingKey = uploadStagingKey(WID_A, UID_A);
      await storage.putObject(stagingKey, dummyVideo, 'video/mp4');

      const enqueued: Array<{
        name: MediaIngestJobName;
        payload: MediaIngestPayloadMap[MediaIngestJobName];
        jobId?: string;
      }> = [];

      const ticketRow = {
        id: UID_A,
        workspaceId: WID_A,
        userId: UID_A,
        purpose: 'library_asset',
        targetProjectId: null,
        targetAssetId: null,
        targetPath: null,
        filename: 'clip.mp4',
        expectedMimeType: 'video/mp4',
        expectedModality: 'video',
        expectedSha256: videoSha,
        maxBytes: 1_000_000,
        s3StagingKey: stagingKey,
        licenseS3StagingKey: null,
        licenseFilename: null,
        licenseMaxBytes: null,
        state: 'uploaded',
        requestId: 'req-proxy-upload',
        resultPayload: null,
        error: null,
        expiresAt: new Date(Date.now() + 60_000),
      };

      const deps: MediaIngestDeps = {
        db: createFakeDb({ selectQueue: [[ticketRow]] }),
        storage,
        eventBus: { publish: async () => 1 },
        logger: SILENT_LOGGER,
        workerId: 'media-proxy-enq-1',
        tmpBaseDir: tmpRoot,
        queues: {
          enqueueMediaIngest: async (name, payload, opts) => {
            const validated = validateMediaIngestPayload(name, payload);
            enqueued.push({ name, payload: validated, jobId: opts?.jobId });
            return {} as never;
          },
        },
        probeMedia: async () => ({
          modality: 'video',
          mimeType: 'video/mp4',
          extension: 'mp4',
          sizeBytes: dummyVideo.byteLength,
          width: 1920,
          height: 1080,
          durationSec: 5,
        }),
        applyBlobDeltas: async () => {},
        library: new FakeLibraryFileStore(),
      };
      const uploaded = await handleUploadCommitJob(
        deps,
        {
          jobId: JID_A,
          workspaceId: WID_A,
          uploadId: UID_A,
          purpose: 'library_asset',
          name: 'Clip MP4',
        },
      );

      assert.equal(uploaded.sha256, videoSha);
      // Derived jobs read S3 blobs; a library file in Shelf has none, so none are warmed at upload.
      assert.equal(enqueued.length, 0);

      enqueued.length = 0;
      // A project file of the same video keeps its bytes in the S3 blob store.
      await storage.putObject(workspaceBlobKey(WID_A, videoSha), dummyVideo, 'video/mp4');
      const metadata = await handleMediaProbeJob(deps, {
        workspaceId: WID_A,
        blobScope: 'workspace',
        sha256: videoSha,
        s3Key: workspaceBlobKey(WID_A, videoSha),
        projectId: PID_A,
      });
      assert.equal(metadata.durationSec, 5);
      assert.deepEqual(enqueued.map((entry) => entry.name).sort(), ['extract_waveform_peaks', 'generate_preview_proxy']);
      const byName = new Map(enqueued.map((entry) => [entry.name, entry]));
      assert.equal(byName.get('extract_waveform_peaks')?.jobId, buildWaveformPeaksJobId(WID_A, videoSha));
      assert.equal(byName.get('generate_preview_proxy')?.jobId, buildPreviewProxyJobId(WID_A, videoSha));
      assert.ok(enqueued.every((entry) => entry.jobId && !entry.jobId.includes(':')));

      // url_fetch with a failing queue MUST still succeed (best-effort non-blocking enqueue).
      const fetched = await handleUrlFetchJob(
        {
          db: createFakeDb({}),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-proxy-enq-1',
          tmpBaseDir: tmpRoot,
          queues: {
            enqueueMediaIngest: async () => {
              throw new Error('Simulated Redis queue unavailable');
            },
          },
          fetchPublicUrlToFile: async (_url, destPath) => {
            await writeFile(destPath, dummyVideo);
            return {
              finalUrl: 'https://cdn.example.com/audio.wav',
              bytes: dummyVideo.byteLength,
              sha256: videoSha,
            };
          },
          probeMedia: async () => ({
            modality: 'audio',
            mimeType: 'audio/wav',
            extension: 'wav',
            sizeBytes: dummyVideo.byteLength,
            durationSec: 3,
          }),
          applyBlobDeltas: async () => {},
          library: new FakeLibraryFileStore(),
        },
        {
          jobId: JID_B,
          workspaceId: WID_A,
          url: 'https://cdn.example.com/audio.wav',
          name: 'Remote WAV',
          requestId: 'req-proxy-url',
        },
      );

      assert.equal(fetched.sha256, videoSha);
      assert.equal(fetched.mimeType, 'audio/wav');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: Video Sprite Sheets, Silent Waveform, CopyObject Promotion & Concurrency Semaphore', () => {
  it('computes aspect-preserving sprite tile sizes and bounded sampling plans', () => {
    assert.deepEqual(computeSpriteTileDimensions(1920, 1080), { frameWidth: 160, frameHeight: 90 });
    assert.deepEqual(computeSpriteTileDimensions(1080, 1920), { frameWidth: 50, frameHeight: 90 });
    assert.deepEqual(computeSpriteTileDimensions(1080, 1080), { frameWidth: 90, frameHeight: 90 });

    const shortPlan = computeSpriteSamplingPlan(1.5);
    assert.equal(shortPlan.targetFrames, 3);
    const mediumPlan = computeSpriteSamplingPlan(30);
    assert.equal(mediumPlan.targetFrames, 30);
    const longPlan = computeSpriteSamplingPlan(600);
    assert.equal(longPlan.targetFrames, 120);
    assert.equal(longPlan.intervalSec, 5);
  });

  it('generates real WebP sprite sheets + manifest, handles silent-video waveforms, publishes media-derived-ready, and cleans /tmp', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-sprite-'));
    const spriteTmpDir = path.join(tmpRoot, 'work');
    await stat(tmpRoot);
    const bins = verificationBinaries();
    try {
      const storage = new InMemoryStorage();
      const published: Array<{ channel: string; payload: unknown }> = [];

      // 1. Real 2.5s 16:9 H.264 + AAC video -> WebP sprite + waveform with bins & binSeconds
      const videoPath = path.join(tmpRoot, 'clip.mp4');
      await execFileAsync(bins.ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=2.5:size=320x180:rate=15',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=44100:duration=2.5',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        '-y',
        videoPath,
      ]);
      const videoBytes = await readFile(videoPath);
      const videoSha = createHash('sha256').update(videoBytes).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, videoSha), videoBytes, 'video/mp4');

      const blobStore = new Map<string, { metadata: Record<string, unknown> | null; gcState: string }>();
      blobStore.set(videoSha, { metadata: null, gcState: 'active' });

      const makeSpriteDb = (sha: string) =>
        createFakeDb({
          selectQueue: [
            [blobStore.get(sha) ?? { metadata: null, gcState: 'active' }],
            [{ projectId: PID_A, path: 'assets/clip.mp4' }],
          ],
          onUpdate: (_table, values) => {
            const v = values as { metadata?: Record<string, unknown> };
            const cur = blobStore.get(sha);
            if (cur && v.metadata) cur.metadata = { ...(cur.metadata ?? {}), ...v.metadata };
            return [{ sha256: sha }];
          },
        });

      const spriteRes = await handleGenerateVideoSpriteJob(
        {
          db: makeSpriteDb(videoSha),
          storage,
          eventBus: {
            publish: async (channel, payload) => {
              published.push({ channel, payload });
              return 1;
            },
          },
          logger: SILENT_LOGGER,
          workerId: 'media-sprite-1',
          tmpBaseDir: spriteTmpDir,
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: videoSha,
          projectId: PID_A,
        },
      );

      assert.equal(spriteRes.status, 'ready');
      assert.ok(spriteRes.sprite && spriteRes.sprite.frameCount >= 2);
      assert.equal(spriteRes.sprite.frameWidth, 160);
      assert.equal(spriteRes.sprite.frameHeight, 90);
      assert.equal(spriteRes.sprite.sheetCount, 1);

      const sheetObj = storage.objects.get(derivedAssetKey(WID_A, videoSha, 'sprite-0.webp'));
      assert.ok(sheetObj && sheetObj.contentType === 'image/webp');
      const webpInfo = await sharp(sheetObj.bytes).metadata();
      assert.equal(webpInfo.format, 'webp');
      assert.ok((webpInfo.width ?? 0) >= 160);

      const manifestObj = storage.objects.get(derivedAssetKey(WID_A, videoSha, 'sprite-manifest.json'));
      assert.ok(manifestObj);
      const manifest = JSON.parse(manifestObj.bytes.toString('utf8')) as {
        version: number;
        frameCount: number;
        sheets: Array<{ index: number; s3Key: string }>;
      };
      assert.equal(manifest.version, 1);
      assert.equal(manifest.sheets.length, 1);

      const derivedEvt = published.find(
        (p) => p.channel === projectChannel(WID_A, PID_A) && (p.payload as { type?: string }).type === 'media-derived-ready',
      );
      assert.ok(derivedEvt);
      assert.equal((derivedEvt.payload as { kind?: string }).kind, 'sprite');
      assert.equal((derivedEvt.payload as { status?: string }).status, 'ready');

      // Second run with sprite.status='ready' + existing manifest in S3 is idempotent.
      const idempotentRes = await handleGenerateVideoSpriteJob(
        {
          db: createFakeDb({
            selectQueue: [[{ metadata: { sprite: spriteRes.sprite }, gcState: 'active' }]],
          }),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-sprite-1',
          tmpBaseDir: spriteTmpDir,
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: videoSha,
          projectId: PID_A,
        },
      );
      assert.equal(idempotentRes.status, 'skipped');
      assert.equal(idempotentRes.reason, 'already_ready');

      // 2. Waveform on audio video emits BOTH peaks and bins + binSeconds + hasAudio: true
      const wfRes = await handleExtractWaveformPeaksJob(
        {
          db: createFakeDb({ selectQueue: [[{ projectId: PID_A, path: 'assets/clip.mp4' }]] }),
          storage,
          eventBus: {
            publish: async (channel, payload) => {
              published.push({ channel, payload });
              return 1;
            },
          },
          logger: SILENT_LOGGER,
          workerId: 'media-wf-1',
          tmpBaseDir: spriteTmpDir,
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: videoSha,
          projectId: PID_A,
          samples: 64,
        },
      );
      assert.equal(wfRes.peaks.length, 64);
      const wfJson = JSON.parse(
        (await storage.getObjectBuffer(derivedAssetKey(WID_A, videoSha, 'waveform-peaks.json'))).toString('utf8'),
      ) as { peaks: number[]; bins: number[]; binSeconds: number; hasAudio: boolean };
      assert.deepEqual(wfJson.bins, wfJson.peaks);
      assert.ok(wfJson.binSeconds > 0);
      assert.equal(wfJson.hasAudio, true);

      // 3. Silent video (no audio track) succeeds with empty waveform instead of throwing FFmpeg 400
      const silentPath = path.join(tmpRoot, 'silent.mp4');
      await execFileAsync(bins.ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=160x90:d=1.2',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-an',
        '-y',
        silentPath,
      ]);
      const silentBytes = await readFile(silentPath);
      const silentSha = createHash('sha256').update(silentBytes).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, silentSha), silentBytes, 'video/mp4');

      const silentWf = await handleExtractWaveformPeaksJob(
        {
          db: createFakeDb({ selectQueue: [[{ projectId: PID_A, path: 'assets/silent.mp4' }]] }),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-wf-1',
          tmpBaseDir: spriteTmpDir,
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: silentSha,
          projectId: PID_A,
          samples: 2048,
        },
      );
      assert.deepEqual(silentWf.peaks, []);
      assert.equal(silentWf.samples, 0);
      const silentJson = JSON.parse(
        (await storage.getObjectBuffer(derivedAssetKey(WID_A, silentSha, 'waveform-peaks.json'))).toString('utf8'),
      ) as { hasAudio: boolean; bins: number[] };
      assert.equal(silentJson.hasAudio, false);
      assert.deepEqual(silentJson.bins, []);

      // 4. AsyncSemaphore strictly caps peak in-flight concurrency
      const sem = new AsyncSemaphore(2);
      let active = 0;
      let peak = 0;
      await Promise.all(
        Array.from({ length: 6 }, () =>
          sem.run(async () => {
            active += 1;
            if (active > peak) peak = active;
            await new Promise((r) => setTimeout(r, 10));
            active -= 1;
          }),
        ),
      );
      assert.equal(peak, 2);

      // Verify /tmp scratch dir cleaned up
      const leftovers = await readdir(spriteTmpDir);
      assert.deepEqual(leftovers, []);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('uses zero-RAM S3 copyObject on unmodified project upload_commit instead of buffering file into putBlobIfAbsent', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-copy-'));
    try {
      const storage = new InMemoryStorage();
      const copiedCalls: Array<{ src: string; dst: string; contentType?: string }> = [];
      storage.copyObject = async (src: string, dst: string, contentType?: string) => {
        copiedCalls.push({ src, dst, contentType });
        const item = storage.objects.get(src);
        if (!item) throw new Error(`Missing source ${src}`);
        storage.objects.set(dst, { bytes: Buffer.from(item.bytes), contentType: contentType ?? item.contentType });
      };

      const dummyVideo = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
      const videoSha = createHash('sha256').update(dummyVideo).digest('hex');
      const stagingKey = uploadStagingKey(WID_A, UID_A);
      await storage.putObject(stagingKey, dummyVideo, 'video/mp4');
      storage.trace.length = 0;

      const ticketRow = {
        id: UID_A,
        workspaceId: WID_A,
        userId: UID_A,
        purpose: 'project_asset',
        targetProjectId: PID_A,
        targetAssetId: null,
        targetPath: 'assets/big-clip.mp4',
        filename: 'big-clip.mp4',
        expectedMimeType: 'video/mp4',
        expectedModality: 'video',
        expectedSha256: videoSha,
        maxBytes: 1_000_000,
        s3StagingKey: stagingKey,
        licenseS3StagingKey: null,
        licenseFilename: null,
        licenseMaxBytes: null,
        state: 'uploaded',
        requestId: 'req-copy-zero-ram',
        resultPayload: null,
        error: null,
        expiresAt: new Date(Date.now() + 60_000),
      };

      await handleUploadCommitJob(
        {
          db: createFakeDb({
            selectQueue: [
              [ticketRow],
              [{ id: PID_A, trashed: false, currentVersionNumber: 1, currentHistorySeq: 1 }],
              [],
              [{ maxVer: 1 }],
              [{ maxSeq: 1 }],
              [{ id: '66666666-6666-4666-8666-666666666666' }],
            ],
          }),
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-copy-1',
          tmpBaseDir: tmpRoot,
          probeMedia: async () => ({
            modality: 'video',
            mimeType: 'video/mp4',
            extension: 'mp4',
            sizeBytes: dummyVideo.byteLength,
            width: 1920,
            height: 1080,
            durationSec: 12,
          }),
          applyBlobDeltas: async () => {},
        },
        {
          jobId: JID_A,
          workspaceId: WID_A,
          uploadId: UID_A,
          purpose: 'project_asset',
          targetProjectId: PID_A,
          targetPath: 'assets/big-clip.mp4',
          name: 'Big Clip',
        },
      );

      assert.equal(copiedCalls.length, 1);
      assert.equal(copiedCalls[0].src, stagingKey);
      assert.equal(copiedCalls[0].dst, workspaceBlobKey(WID_A, videoSha));
      assert.equal(
        storage.trace.some((entry) => entry.startsWith('putBlobIfAbsent:')),
        false,
        'Unmodified video must promote via server-side copyObject instead of putBlobIfAbsent',
      );
      assert.ok(storage.objects.has(workspaceBlobKey(WID_A, videoSha)));
      assert.equal(storage.objects.has(stagingKey), false);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('bounds portrait/landscape proxy dimensions, caps low-bitrate proxy bloat, caps >30fps proxy framerate, and skips SVG media_probe gracefully', async () => {
    assert.deepEqual(computeVideoProxyDimensions(1920, 1080), { width: 1280, height: 720 });
    assert.deepEqual(computeVideoProxyDimensions(3840, 2160), { width: 1280, height: 720 });
    assert.deepEqual(computeVideoProxyDimensions(1080, 1440), { width: 720, height: 960 });
    assert.deepEqual(computeVideoProxyDimensions(1080, 1920), { width: 720, height: 1280 });
    assert.deepEqual(computeVideoProxyDimensions(540, 960), { width: 540, height: 960 });

    // Low-bitrate 6.24 MiB / 228.6s video (~223 kbps) stays bounded near 320k video + 64k audio.
    const lowPlan = computeVideoProxyBitratePlan(6.24 * 1024 * 1024, 228.6);
    assert.equal(lowPlan.maxrateKbps, 320);
    assert.equal(lowPlan.bufsizeKbps, 640);
    assert.equal(lowPlan.audioBitrateKbps, 64);

    // High-bitrate 200 MiB / 20s 4K video caps at 1800k video + 96k audio.
    const highPlan = computeVideoProxyBitratePlan(200 * 1024 * 1024, 20);
    assert.equal(highPlan.maxrateKbps, 1800);
    assert.equal(highPlan.bufsizeKbps, 3600);
    assert.equal(highPlan.audioBitrateKbps, 96);

    assert.equal(buildVideoProxyFilterGraph(30).includes(',fps=30'), false);
    assert.equal(buildVideoProxyFilterGraph(60).endsWith(',fps=30'), true);

    // SVG blob passed to handleMediaProbeJob returns non-throwing SVG metadata instead of throwing INVALID_ARGUMENT.
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-svg-probe-'));
    try {
      const storage = new InMemoryStorage();
      const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>', 'utf8');
      const svgSha = createHash('sha256').update(svgBytes).digest('hex');
      const s3Key = workspaceBlobKey(WID_A, svgSha);
      await storage.putObject(s3Key, svgBytes, 'image/svg+xml');
      const meta = await handleMediaProbeJob(
        {
          db: {} as unknown as Database,
          storage,
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'probe-svg-1',
          tmpBaseDir: tmpRoot,
        },
        {
          workspaceId: WID_A,
          blobScope: 'workspace',
          sha256: svgSha,
          s3Key,
          projectId: PID_A,
        },
      );
      assert.equal(meta.mimeType, 'image/svg+xml');
      assert.equal(meta.hasAudio, false);
      assert.equal(meta.hasVideo, false);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: cancelled conversation outputs (OPEND-6857)', () => {
  it('hands off the project across replicas, waits for the writer and indexes the committed image once', async () => {
    const storage = new InMemoryStorage();
    const image = { path: 'assets/drawing.png', size: 94, etag: 'blue' };
    const payload = { workspaceId: WID_A, projectId: 'outputs' };
    const queued: Array<{ name: string; data: unknown }> = [];
    const queues: Pick<QueueService, 'enqueueMediaIngest'> = {
      enqueueMediaIngest: async (name, data, options) => {
        if (name === 'index_chat_outputs') {
          assert.equal(options?.attempts, 7);
          assert.equal(options?.delay, 500);
          assert.deepEqual(options?.backoff, { type: 'exponential', delay: 500 });
        }
        queued.push({ name, data: JSON.parse(JSON.stringify(data)) });
        return {} as never;
      },
    };
    const api = new AssetLibraryService({ db: createFakeDb({}), storage, queues });
    await api.queueCancelledOutputs(WID_A, payload.projectId);
    assert.deepEqual(queued, [{ name: 'index_chat_outputs', data: payload }]);
    const job = validateMediaIngestPayload('index_chat_outputs', queued.shift()!.data);
    let lists = 0;
    const trace: string[] = [];
    const attempt = (locked: boolean, known: unknown[] = []) => processMediaIngestJob({
      db: createFakeDb({ selectQueue: [known], trace }), storage, queues, workerId: randomUUID(),
      eventBus: { publish: async () => 1 }, logger: SILENT_LOGGER,
      shelf: {
        getLockState: async () => ({ locked }),
        stat: async () => null,
        list: async () => {
          lists++;
          return { revision: locked ? 'old' : 'saved', entries: [
            { kind: 'file', ...image, etag: locked ? 'red' : image.etag },
            { kind: 'file', ...image, path: 'assets/.draft/hidden.png' },
          ] };
        },
      },
    }, 'index_chat_outputs', job);
    await assert.rejects(attempt(true), /still mounted/);
    assert.equal(lists, 0, 'do not race an old file job against the new one');
    assert.deepEqual(queued, []);
    await attempt(false);
    await attempt(false, [{ ...image, createdAt: new Date() }]);
    assert.equal(trace.filter(event => event === 'db:execute').length, 2, 'both scans acquire the output project lock before deduplication');
    assert.deepEqual(queued, [{ name: 'shelf_index', data: { ...payload, revision: 'saved', source: 'generated', ...image } }]);
  });
});

describe('worker-media: shelf_index (OPEND-6234)', () => {
  const pngProbe = async () => ({ modality: 'image' as const, mimeType: 'image/png', extension: 'png', sizeBytes: 4, width: 8, height: 8 });

  async function run(selectQueue: unknown[][], options: { probe?: MediaIngestDeps['probeMedia']; generated?: boolean; headEtag?: string; displayName?: string } = {}) {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-shelfidx-'));
    const library = new FakeLibraryFileStore();
    const location = library.seed('game-project', 'assets/hero.png', Buffer.from('png!'), 'image/png');
    const storage = new InMemoryStorage();
    const inserted: Array<{ table: unknown; values: Record<string, unknown> }> = [];
    const db = createFakeDb({
      selectQueue,
      onInsert(table, values) {
        inserted.push({ table, values: values as Record<string, unknown> });
        return [values];
      },
    });
    try {
      const result = await handleShelfIndexJob(
        {
          db, storage, library, eventBus: { publish: async () => 1 }, logger: SILENT_LOGGER, workerId: 'shelfidx-1',
          shelf: {
            stat: async () => ({ path: location.path, etag: options.headEtag ?? location.etag!, size: location.size }),
            list: async () => assert.fail('a file job does not list the project'),
            getLockState: async () => assert.fail('a file job does not check mount locks'),
          },
          tmpBaseDir: tmpRoot,
          probeMedia: options.probe ?? pngProbe,
          generateThumbnailBuffer: async () => Buffer.from('jpeg'),
        },
        {
          workspaceId: WID_A, projectId: location.projectId, revision: location.revision, path: location.path,
          etag: location.etag!, size: location.size,
          displayName: options.displayName,
          ...(options.generated ? { source: 'generated' as const } : { source: 'game' as const, gameId: 'game-1', gameTitle: 'Space Run' }),
        },
      );
      return { result, inserted, storage, etag: location.etag! };
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  }

  it('requires a completed skipped result before treating a superseded or duplicate-content job as unavailable', async () => {
    const skipped = { status: 'skipped', reason: 'superseded' };
    for (const [state, returnvalue, expected] of [
      ['waiting', undefined, 'pending'],
      ['active', skipped, 'pending'],
      ['completed', undefined, 'pending'],
      ['completed', { status: 'indexed' }, 'pending'],
      ['completed', { status: 'skipped', reason: 'unknown' }, 'pending'],
      ['completed', skipped, 'version_unavailable'],
      ['completed', { status: 'skipped', reason: 'same_content' }, 'version_unavailable'],
    ] as const) {
      const queue = Object.assign(Object.create(QueueService.prototype), {
        mediaIngest: { getJob: async () => ({ name: 'shelf_index', getState: async () => state, returnvalue }) },
      }) as QueueService;
      assert.equal(await queue.shelfIndexState('job'), expected);
    }
  });

  const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL;
  it('confirms a generated output only after PostgreSQL stores the active version', {
    skip: !connectionString,
  }, async t => {
    await runMigrations({ connectionString: connectionString! });
    const { db, pool, close } = createDbHandle({ connectionString: connectionString! });
    const workspaceId = randomUUID();
    const user = randomUUID();
    const library = new FakeLibraryFileStore();
    const storage = new InMemoryStorage();
    const jobs: MediaIngestPayloadMap['shelf_index'][] = [];
    const retained = new Map<string, { name: string; getState(): Promise<string>; returnvalue?: unknown }>();
    const queue = Object.assign(Object.create(QueueService.prototype), {
      mediaIngest: { getJob: async (id: string) => retained.get(id) },
    }) as QueueService;
    const queues: Pick<QueueService, 'enqueueMediaIngest' | 'shelfIndexState'> = {
      shelfIndexState: id => queue.shelfIndexState(id),
      enqueueMediaIngest: async (name, payload) => {
        assert.equal(name, 'shelf_index');
        const job = shelfIndexPayloadSchema.parse(payload);
        const id = buildShelfIndexJobId(workspaceId, job.projectId, job.path, job.etag, job.revision);
        assert.ok(!retained.has(id), 'a retained job must not be added twice');
        retained.set(id, { name, getState: async () => 'waiting' });
        jobs.push(job);
        return {} as never;
      },
    };
    const service = new AssetLibraryService({ db, storage, library, queues });
    try {
      await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2)', [user, user]);
      await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3)', [workspaceId, workspaceId, user]);
      // Same deterministic large fixture as the Pilot read test.
      const pixels = Buffer.alloc(2048 * 1152 * 3);
      let seed = 6869;
      for (let i = 0; i < 3_950_000; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pixels[i] = seed >>> 24;
      }
      const png = await sharp(pixels, { raw: { width: 2048, height: 1152, channels: 3 } }).png().toBuffer();
      const older = await sharp(png).resize(32).png().toBuffer();
      const oldFile = library.seed('conversation-storage', 'assets/test.png', older, 'image/png');
      const oldInput = {
        workspaceId, projectId: oldFile.projectId, revision: oldFile.revision, source: 'generated' as const,
        files: [{ path: oldFile.path, etag: oldFile.etag!, size: oldFile.size }],
      };
      const oldPending = await service.indexShelfFiles(oldInput);
      const oldReceipt = oldPending.receipts[0];
      assert.equal(oldReceipt.status, 'pending');
      const oldCheck = () => service.indexShelfFiles({ ...oldInput, checkJobId: oldReceipt.jobId });
      const oldJob = jobs.shift()!;
      // The worker can still read the previous revision after the same path is overwritten.
      const pinned = new FakeLibraryFileStore();
      pinned.seed(oldFile.projectId, oldFile.path, older, 'image/png');
      const file = library.seed('conversation-storage', 'assets/test.png', png, 'image/png');
      const input = {
        workspaceId, projectId: file.projectId, revision: file.revision, source: 'generated' as const,
        files: [{ path: file.path, etag: file.etag!, size: file.size }],
      };
      const jobId = buildShelfIndexJobId(workspaceId, file.projectId, file.path, file.etag!, file.revision);
      const index = () => service.indexShelfFiles(input);
      const check = () => service.indexShelfFiles({ ...input, checkJobId: jobId });
      const pending = await index();
      assert.deepEqual(pending, { queued: 1, receipts: [{ path: file.path, status: 'pending', jobId }] });
      assert.deepEqual(await check(), { ...pending, queued: 0 });
      assert.deepEqual(await index(), { ...pending, queued: 0 });
      for (const other of [
        { projectId: 'different-project' }, { revision: 'different-revision' }, { workspaceId: randomUUID() },
        { files: [{ ...input.files[0], path: 'assets/other.png' }] },
        { files: [{ ...input.files[0], etag: 'changed' }] },
      ]) {
        await assert.rejects(service.indexShelfFiles({ ...input, ...other, checkJobId: jobId }),
          (error: unknown) => error instanceof CloudError && error.status === 400 && error.applied === false);
      }
      const shelf: NonNullable<MediaIngestDeps['shelf']> = {
        getLockState: async () => ({ locked: false }),
        list: async () => ({ revision: file.revision, entries: [{ kind: 'file', ...input.files[0] }] }),
        stat: async ({ projectId, path }: { projectId: string; path: string }) => {
          assert.deepEqual([projectId, path], [file.projectId, file.path]);
          return input.files[0];
        },
      };
      const deps = { db, storage, library, queues, shelf, eventBus: { publish: async () => 1 }, logger: SILENT_LOGGER, workerId: 'receipt' };
      const rescan = () => processMediaIngestJob(deps, 'index_chat_outputs', { workspaceId, projectId: file.projectId });
      await rescan();
      assert.equal(jobs.length, 1, 'cancel scan shares the retained import job');
      const versions = async () => (await pool.query('SELECT id, sha256 FROM asset_versions WHERE workspace_id=$1', [workspaceId])).rows;
      assert.notEqual(oldReceipt.jobId, jobId);
      const stale = await handleShelfIndexJob({ ...deps, library: pinned }, oldJob);
      assert.deepEqual(stale, { status: 'skipped', reason: 'superseded' });
      retained.set(oldReceipt.jobId, { name: 'shelf_index', getState: async () => 'completed', returnvalue: stale });
      const replaced = { queued: 0, receipts: [{ path: file.path, status: 'failed', reason: 'version_unavailable' }] };
      assert.deepEqual(await oldCheck(), replaced);
      assert.deepEqual(await oldCheck(), replaced);
      assert.deepEqual(await service.indexShelfFiles(oldInput), replaced);
      assert.deepEqual(await versions(), []);
      assert.deepEqual(await check(), { ...pending, queued: 0 });
      const badFile = library.seed(file.projectId, 'assets/invalid.png', 'invalid', 'image/png');
      const badInput = { ...input, revision: badFile.revision, files: [{ path: badFile.path, etag: badFile.etag!, size: badFile.size }] };
      const badPending = await service.indexShelfFiles(badInput);
      const receipt = badPending.receipts[0];
      assert.equal(receipt.status, 'pending');
      const badCheck = () => service.indexShelfFiles({ ...badInput, checkJobId: receipt.jobId });
      const failed = await handleShelfIndexJob(deps, jobs[1]);
      assert.deepEqual(failed, { status: 'skipped', reason: 'not_media' });
      retained.set(receipt.jobId, { name: 'shelf_index', getState: async () => 'completed', returnvalue: failed });
      const rejected = await badCheck();
      assert.deepEqual(rejected, { queued: 0, receipts: [{ path: badFile.path, status: 'failed', reason: 'not_media' }] });
      assert.deepEqual(await service.indexShelfFiles(badInput), rejected);
      retained.set(receipt.jobId, { name: 'shelf_index', getState: async () => 'failed' });
      assert.deepEqual((await badCheck()).receipts, [{ path: badFile.path, status: 'failed', reason: 'worker_failed' }]);
      retained.delete(receipt.jobId);
      assert.deepEqual(await badCheck(), { ...badPending, queued: 0 });
      assert.deepEqual(await versions(), []);
      const result = await handleShelfIndexJob(deps, jobs[0]);
      assert.equal(result.status, 'indexed');
      assert.deepEqual(await handleShelfIndexJob(deps, jobs[0]), {
        status: 'skipped', reason: 'unchanged', assetId: result.assetId, versionId: result.versionId,
      });
      assert.deepEqual(await versions(), [{ id: result.versionId, sha256: createHash('sha256').update(png).digest('hex') }]);
      const confirmed = await check();
      assert.deepEqual(confirmed, { queued: 0, receipts: [
        { path: file.path, status: 'confirmed', assetId: result.assetId, versionId: result.versionId },
      ] });
      assert.deepEqual(await index(), confirmed);
      assert.deepEqual(await oldCheck(), replaced, 'the new version cannot confirm the superseded input');
      await rescan();
      assert.deepEqual(await check(), confirmed, 'cancel scan preserves the active receipt');
      await pool.query('UPDATE assets SET trashed=true, trashed_at=now() WHERE id=$1', [result.assetId]);
      const unavailable = await check();
      t.diagnostic(JSON.stringify({ pending, replaced, badPending, rejected, confirmed, unavailable, versions: await versions() }));
      assert.deepEqual(unavailable, { queued: 0, receipts: [
        { path: file.path, status: 'failed', reason: 'version_unavailable' },
      ] });
      assert.equal(jobs.length, 2);
    } finally {
      await pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
      await pool.query('DELETE FROM users WHERE id=$1', [user]);
      await close();
    }
  });

  it('lists media the Agent made in a conversation outputs project as generated (OPEND-6755)', async () => {
    assert.equal(shelfIndexPayloadSchema.safeParse({
      workspaceId: WID_A, projectId: 'p-outputs', revision: 'r1', path: 'assets/tree.png', etag: 'e', size: 4, source: 'generated',
    }).success, true);
    const { result, inserted } = await run([[], [], [], []], { generated: true, displayName: '金毛幼犬' });
    assert.equal(result.status, 'indexed');
    const version = inserted.map(item => item.values).find(values => values.source !== undefined);
    assert.equal(inserted.find(item => item.table === assets)?.values.name, '金毛幼犬');
    assert.equal(version?.displayName, '金毛幼犬');
    assert.equal(version?.filename, 'hero.png');
    assert.equal(version?.shelfPath, 'assets/hero.png');
    assert.equal(version?.source, 'generated');
    assert.equal(version?.sourceGameId, null);
  });

  it('skips a file whose etag is already indexed', async () => {
    const library = new FakeLibraryFileStore();
    const etag = library.seed('game-project', 'assets/hero.png', Buffer.from('png!')).etag;
    const { result, inserted } = await run([[{ id: 'v1', assetId: 'a1', shelfEtag: etag }]]);
    assert.deepEqual(result, { status: 'skipped', reason: 'unchanged', assetId: 'a1', versionId: 'v1' });
    assert.equal(inserted.length, 0);
  });

  it('does not promote an older generated image when the same path changed while the worker was probing it', async () => {
    for (const latest of [[], [{ id: 'v1', assetId: 'a1', shelfEtag: 'blue' }]]) {
      const { result, inserted } = await run([latest, [], [], []], { generated: true, headEtag: 'blue' });
      assert.deepEqual(result, { status: 'skipped', reason: 'superseded' });
      assert.equal(inserted.length, 0);
    }
  });

  it('rechecks generated media on retry if another version won the write lock during probing', async () => {
    await assert.rejects(run([
      [{ id: 'v1', assetId: 'a1', shelfEtag: 'old' }], [], [{ id: 'a1' }], [], [{ id: 'v2', assetId: 'a1' }],
    ], { generated: true }), /changed while indexing/);
  });

  it('keeps a game asset the user deleted out of the library until the game changes the file', async () => {
    const library = new FakeLibraryFileStore();
    const etag = library.seed('game-project', 'assets/hero.png', Buffer.from('png!')).etag;
    const { result, inserted } = await run([[], [{ etag }]]);
    assert.deepEqual(result, { status: 'skipped', reason: 'deleted' });
    assert.equal(inserted.length, 0);
    const changed = await run([[], [{ etag: 'older-etag' }], []]);
    assert.equal(changed.result.status, 'indexed');
  });

  it('does not bring back a game asset the user deleted while the job was reading the file', async () => {
    const library = new FakeLibraryFileStore();
    const etag = library.seed('game-project', 'assets/hero.png', Buffer.from('png!')).etag;
    // No tombstone when the job starts; the delete commits before the insert transaction re-reads it.
    const { result, inserted } = await run([[], [], [], [], [{ etag }]]);
    assert.deepEqual(result, { status: 'skipped', reason: 'deleted' });
    assert.equal(inserted.length, 0);
  });

  it('makes a file reverted to earlier content the current version again', async () => {
    // The latest version holds other content; an older version had this etag.
    const { result, inserted } = await run([[{ id: 'v2', assetId: 'a1', shelfEtag: 'e2' }], [], [{ id: 'a1' }]]);
    assert.equal(result.status, 'indexed');
    const version = inserted.find((entry) => entry.table === assetVersions)?.values;
    assert.equal(version?.assetId, 'a1');
    assert.equal(version?.parentVersionId, 'v2');
    // The version is keyed by the revision, so it never collides with the earlier version of the same content.
    assert.equal(buildShelfIndexJobId(WID_A, 'p', 'a.png', 'e1', 'r1') === buildShelfIndexJobId(WID_A, 'p', 'a.png', 'e1', 'r3'), false);
  });

  it('skips files that are not image, video or audio, and content already in the library', async () => {
    const notMedia = await run([[], []], { probe: async () => { throw new Error('not media'); } });
    assert.deepEqual(notMedia.result, { status: 'skipped', reason: 'not_media' });
    const same = await run([[], [], [{ id: 'v9', assetId: 'a9' }]]);
    assert.deepEqual(same.result, { status: 'skipped', reason: 'same_content', assetId: 'a9', versionId: 'v9' });
    assert.equal(same.inserted.length, 0);
  });

  it('indexes game media as a game version pinned to its Shelf revision, with an S3 thumbnail', async () => {
    const { result, inserted, storage, etag } = await run([[], [], [], []]);
    assert.equal(result.status, 'indexed');
    const version = inserted.find((entry) => entry.table === assetVersions)?.values;
    assert.ok(version);
    assert.equal(version.source, 'game');
    assert.equal(version.sourceGameId, 'game-1');
    assert.equal(version.sourceGameTitle, 'Space Run');
    assert.equal(version.shelfProjectId, 'game-project');
    assert.equal(version.shelfPath, 'assets/hero.png');
    assert.equal(version.shelfEtag, etag);
    assert.ok(version.shelfRevision);
    const sha = createHash('sha256').update('png!').digest('hex');
    assert.equal(version.sha256, sha);
    assert.ok(storage.objects.has(thumbnailKey(WID_A, sha, 'w320')));
    assert.ok(storage.objects.has(thumbnailKey(WID_A, sha, 'w640_webp')));
    assert.equal(storage.objects.get(thumbnailKey(WID_A, sha, 'w640_webp'))?.contentType, 'image/webp');
    assert.equal(storage.objects.has(workspaceBlobKey(WID_A, sha)), false);

    // The same file indexed again (a retried job) names the same asset and version.
    const again = await run([[], [], [], []]);
    assert.deepEqual(again.result, result);
  });
});

describe('worker-media: library_move lazy migration (OPEND-6234)', () => {
  const bytes = Buffer.from('legacy-library-bytes');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const legacyRow = {
    id: '33333333-3333-4333-8333-333333333333', workspaceId: WID_A, assetId: '44444444-4444-4444-8444-444444444444',
    filename: 'hero.png', mimeType: 'image/png', sizeBytes: bytes.byteLength, sha256,
    shelfProjectId: null, shelfPath: null, shelfRevision: null, shelfEtag: null,
  };

  async function move(selectQueue: unknown[][], options: { versionUpdated?: boolean; body?: Buffer } = {}) {
    const storage = new InMemoryStorage();
    await storage.putObject(workspaceBlobKey(WID_A, sha256), options.body ?? bytes, 'image/png');
    const library = new FakeLibraryFileStore();
    const updates: Array<{ table: unknown; values: Record<string, unknown> }> = [];
    const db = createFakeDb({
      selectQueue,
      onUpdate(table, values) {
        updates.push({ table, values: values as Record<string, unknown> });
        if (table === assetVersions) return options.versionUpdated === false ? [] : [{ id: legacyRow.id }];
        return [{ sha256 }];
      },
    });
    const run = () => handleLibraryMoveJob(
      { db, storage, library, eventBus: { publish: async () => 1 }, logger: SILENT_LOGGER, workerId: 'libmove-1' },
      { workspaceId: WID_A, versionId: legacyRow.id },
    );
    return { run, library, updates };
  }

  it('commits the S3 bytes to the library project, records the location and releases the S3 reference', async () => {
    const { run, library, updates } = await move([[legacyRow]]);
    assert.deepEqual(await run(), { status: 'moved' });
    const path = `${legacyRow.assetId}/${legacyRow.id}/hero.png`;
    assert.deepEqual(library.bytesAt(path), bytes);
    const recorded = updates.find((entry) => entry.table === assetVersions)?.values;
    assert.equal(recorded?.shelfProjectId, FAKE_LIBRARY_PROJECT);
    assert.equal(recorded?.shelfPath, path);
    assert.ok(recorded?.shelfRevision);
    assert.ok(updates.some((entry) => entry.table === workspaceBlobs), 'the S3 blob reference is released');
  });

  it('skips versions already in Shelf or deleted, and a move another reader recorded first', async () => {
    const inShelf = { ...legacyRow, shelfProjectId: 'p', shelfPath: 'a/b/hero.png', shelfRevision: 'r1', shelfEtag: 'e' };
    const already = await move([[inShelf]]);
    assert.deepEqual(await already.run(), { status: 'already' });
    assert.deepEqual(already.library.trace, []);

    const gone = await move([[]]);
    assert.deepEqual(await gone.run(), { status: 'gone' });

    // A concurrent move recorded the location first: this one releases nothing.
    const raced = await move([[legacyRow], [inShelf]], { versionUpdated: false });
    assert.deepEqual(await raced.run(), { status: 'already' });
    assert.equal(raced.updates.filter((entry) => entry.table === workspaceBlobs).length, 0);
  });

  it('stops a move on a library limit and leaves transient storage failures retryable', async () => {
    const limit = libraryStorageLimit(undefined, 'project_bytes');
    for (const failure of [limit, new CloudError('STORAGE_ERROR', 'Shelf unavailable')]) {
      const { run, library, updates } = await move([[legacyRow]]);
      library.failNextPut = failure;
      await assert.rejects(run, (error: unknown) =>
        failure === limit ? error instanceof UnrecoverableError && error.cause === limit : error === failure,
      );
      assert.equal(updates.length, 0);
    }
  });

  it('refuses S3 bytes that do not match the recorded SHA-256 and leaves the version in S3', async () => {
    const { run, library, updates } = await move([[legacyRow]], { body: Buffer.from('tampered') });
    await assert.rejects(run(), /does not match its recorded SHA-256/);
    assert.deepEqual(library.trace, []);
    assert.equal(updates.length, 0);
  });
});

describe('worker-media: modality poll timeout policy', () => {
  it('matches the generous modality timeout budgets for image, audio, and video', () => {
    assert.equal(resolveCloudMediaPollTimeoutMs('image'), 15 * 60_000);
    assert.equal(resolveCloudMediaPollTimeoutMs('audio'), 15 * 60_000);
    assert.equal(resolveCloudMediaPollTimeoutMs('video'), 30 * 60_000);
    assert.equal(CLOUD_MEDIA_MODALITY_POLL_TIMEOUT_MS.video, 30 * 60_000);
  });
});

describe('worker-media: extract_asset_read (OPEND-6565)', () => {
  it('decodes the requested frames of the pinned version into derived storage and returns only their keys', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-read-'));
    try {
      const storage = new InMemoryStorage();
      const source = Buffer.from('old red video revision');
      const sha256 = createHash('sha256').update(source).digest('hex');
      await storage.putObject(workspaceBlobKey(WID_A, sha256), source, 'video/mp4');
      const assetId = randomUUID(), versionId = randomUUID();
      const db = createFakeDb({ selectQueue: [[{
        modality: 'video',
        version: { id: versionId, assetId, sha256, sizeBytes: source.byteLength, shelfProjectId: null, shelfPath: null, shelfRevision: null },
      }]] });
      const seeks: string[] = [];
      const result = await handleExtractAssetReadJob({
        db, storage, eventBus: { publish: async () => {} } as never, logger: SILENT_LOGGER, workerId: 'test', tmpBaseDir: tmpRoot,
        runFfmpegCommand: async (_binary, args) => {
          const seek = args[args.indexOf('-ss') + 1];
          seeks.push(seek);
          await writeFile(args[args.length - 1], `frame-${seek}`);
          return { code: 0, stdout: '', stderr: '' };
        },
        probeMedia: async () => ({ modality: 'image', mimeType: 'image/png', extension: 'png', sizeBytes: 1, width: 64, height: 36 }) as never,
      }, { jobId: randomUUID(), workspaceId: WID_A, assetId, versionId, timestamps: [0.6, 3.2] });

      assert.deepEqual(seeks, ['0.6', '3.2']);
      assert.equal(result.previews.length, 2);
      assert.deepEqual(result.previews.map(preview => preview.timestamp), [0.6, 3.2]);
      assert.equal(new Set(result.previews.map(preview => preview.key)).size, 2);
      for (const [index, preview] of result.previews.entries()) {
        assert.ok(preview.key.startsWith(`workspaces/${WID_A}/derived/${sha256}/read/`));
        assert.equal((await storage.getObjectBuffer(preview.key)).toString(), `frame-${[0.6, 3.2][index]}`);
        assert.equal(preview.mimeType, 'image/png');
        assert.ok(!('data' in preview));
      }
      assert.deepEqual(await readdir(tmpRoot), []);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('worker-media: extract_asset_read audio and failures (OPEND-6565)', () => {
  async function run(
    modality: 'audio' | 'video',
    payload: Partial<MediaIngestPayloadMap['extract_asset_read']>,
    writeOutput: boolean,
  ) {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-read-'));
    const storage = new InMemoryStorage();
    const source = Buffer.from(`old ${modality} revision`);
    const sha256 = createHash('sha256').update(source).digest('hex');
    await storage.putObject(workspaceBlobKey(WID_A, sha256), source, 'application/octet-stream');
    const assetId = randomUUID(), versionId = randomUUID();
    const db = createFakeDb({ selectQueue: [[{
      modality,
      version: { id: versionId, assetId, sha256, sizeBytes: source.byteLength, shelfProjectId: null, shelfPath: null, shelfRevision: null },
    }]] });
    const calls: string[][] = [];
    try {
      const result = await handleExtractAssetReadJob({
        db, storage, eventBus: { publish: async () => {} } as never, logger: SILENT_LOGGER, workerId: 'test', tmpBaseDir: tmpRoot,
        runFfmpegCommand: async (_binary, args) => {
          calls.push(args);
          if (writeOutput) await writeFile(args[args.length - 1], 'RIFFwave');
          return { code: 0, stdout: '', stderr: '' };
        },
        probeMedia: async () => ({ modality: 'audio', mimeType: 'audio/wav', extension: 'wav', sizeBytes: 8, durationSec: 2.5 }) as never,
      }, { jobId: randomUUID(), workspaceId: WID_A, assetId, versionId, ...payload });
      return { result, calls, storage, sha256 };
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  }

  it('cuts a mono 16 kHz WAV clip of the requested span and stores it under the version bytes', async () => {
    const { result, calls, storage, sha256 } = await run('audio', { start: 1.5, duration: 2.5 }, true);
    const args = calls[0];
    assert.equal(args[args.indexOf('-ss') + 1], '1.5');
    assert.equal(args[args.indexOf('-t') + 1], '2.5');
    assert.equal(args[args.indexOf('-ac') + 1], '1');
    assert.equal(args[args.indexOf('-ar') + 1], '16000');
    const [preview] = result.previews;
    assert.equal(preview.start, 1.5);
    assert.equal(preview.mimeType, 'audio/wav');
    assert.ok(preview.key.startsWith(`workspaces/${WID_A}/derived/${sha256}/read/`) && preview.key.endsWith('.wav'));
    assert.equal((await storage.getObjectBuffer(preview.key)).toString(), 'RIFFwave');
  });

  it('reports a time past the last frame as a coded request failure, not a temporary error', async () => {
    await assert.rejects(
      run('video', { timestamps: [9] }, false),
      (error: Error) => !isCloudErrorLike(error) && /^INVALID_ARGUMENT: /.test(error.message),
    );
  });
});

function isCloudErrorLike(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code: unknown }).code === 'string';
}

describe('worker-media: export_archive (OPEND-6767)', () => {
  const EXPORT_JOB = '66666666-6666-4666-8666-666666666666';
  const ARCHIVE_JOB = '77777777-7777-4777-8777-777777777777';
  const PROJECT_VERSION = '88888888-8888-4888-8888-888888888888';

  async function runArchive(options: {
    archiveRow?: Record<string, unknown>;
    exportRow?: Record<string, unknown> | null;
    bytes?: Buffer;
    streamError?: Error;
    isFinalAttempt?: boolean;
    libraryFailure?: Error;
    libraryQuotaLimitBytes?: number;
  }) {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-archive-'));
    const storage = new InMemoryStorage();
    const bytes = options.bytes ?? Buffer.from('rendered mp4 bytes');
    const s3Key = exportKey(WID_A, EXPORT_JOB, 'launch-film.mp4');
    await storage.putObject(s3Key, bytes, 'video/mp4');
    if (options.streamError) {
      const streamError = options.streamError;
      storage.getObjectStream = async () => ({
        stream: new Readable({ read() { this.destroy(streamError); } }),
        contentLength: bytes.byteLength,
        contentType: 'video/mp4',
      });
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const exportRow = options.exportRow === null ? undefined : {
      projectId: PID_A,
      versionId: PROJECT_VERSION,
      state: 'completed',
      deletedAt: null,
      resultJson: { s3Key, bytes: bytes.byteLength, sha256, outputName: 'launch-film.mp4' },
      ...options.exportRow,
    };
    const inserts: Array<{ table: unknown; values: Record<string, unknown> }> = [];
    const updates: Array<Record<string, unknown>> = [];
    const library = new FakeLibraryFileStore();
    if (options.libraryFailure) library.failNextPut = options.libraryFailure;
    const db = createFakeDb({
      selectQueue: [[options.archiveRow ?? { state: 'queued', resultJson: null }], exportRow ? [exportRow] : []],
      onInsert: (table, values) => {
        inserts.push({ table, values: values as Record<string, unknown> });
        return [values];
      },
      onUpdate: (_table, values) => {
        updates.push(values as Record<string, unknown>);
        return [{ id: ARCHIVE_JOB }];
      },
    });
    const run = () => handleExportArchiveJob(
      {
        db,
        storage,
        eventBus: { publish: async () => 1 },
        logger: SILENT_LOGGER,
        workerId: 'media-test-archive',
        isFinalAttempt: options.isFinalAttempt,
        tmpBaseDir: tmpRoot,
        probeMedia: async () => ({
          modality: 'video',
          mimeType: 'video/mp4',
          extension: 'mp4',
          sizeBytes: bytes.byteLength,
          width: 1920,
          height: 1080,
          durationMs: 5000,
        }),
        applyBlobDeltas: async () => {},
        library,
        libraryQuotaHardBlockEnabled: options.libraryQuotaLimitBytes !== undefined,
        libraryQuotaLimitBytes: options.libraryQuotaLimitBytes,
      },
      { jobId: ARCHIVE_JOB, workspaceId: WID_A, exportJobId: EXPORT_JOB },
    );
    return { tmpRoot, run, inserts, updates, library, bytes };
  }

  it('saves the rendered file as a render version recording the source project and frozen project version', async () => {
    const ctx = await runArchive({});
    try {
      const result = await ctx.run();
      const versionInsert = ctx.inserts.find((entry) => entry.table === assetVersions);
      assert.ok(versionInsert, 'an asset version row is inserted');
      assert.equal(versionInsert.values.source, 'render');
      assert.equal(versionInsert.values.sourceProjectId, PID_A);
      assert.equal(versionInsert.values.sourceProjectVersionId, PROJECT_VERSION);
      assert.deepEqual(ctx.library.bytesAt(`${result.assetId}/${result.versionId}/media.mp4`), ctx.bytes);
      await assert.rejects(() => access(path.join(ctx.tmpRoot, `om-ingest-${ARCHIVE_JOB}`)));

      // A retry of the same archive job saves to the same asset and version IDs.
      const again = await runArchive({});
      try {
        const second = await again.run();
        assert.equal(second.assetId, result.assetId);
        assert.equal(second.versionId, result.versionId);
      } finally {
        await rm(again.tmpRoot, { recursive: true, force: true });
      }

      // A later save, after the saved version was deleted, writes a new asset and version rather than replaying the
      // deleted version's Shelf commit or colliding with an asset that kept other versions.
      const resave = await runArchive({ archiveRow: { state: 'queued', resultJson: null, inputPayload: { saveGeneration: 1 } } });
      try {
        const third = await resave.run();
        assert.notEqual(third.assetId, result.assetId);
        assert.notEqual(third.versionId, result.versionId);
        assert.deepEqual(resave.library.bytesAt(`${third.assetId}/${third.versionId}/media.mp4`), ctx.bytes);
      } finally {
        await rm(resave.tmpRoot, { recursive: true, force: true });
      }
    } finally {
      await rm(ctx.tmpRoot, { recursive: true, force: true });
    }
  });

  it('returns a completed archive result without reading the export again', async () => {
    const saved = { assetId: 'asset-1', versionId: 'version-1' };
    const ctx = await runArchive({ archiveRow: { state: 'completed', resultJson: saved } });
    try {
      assert.deepEqual(await ctx.run(), saved);
      assert.equal(ctx.inserts.length, 0);
      assert.equal(ctx.updates.length, 0);
    } finally {
      await rm(ctx.tmpRoot, { recursive: true, force: true });
    }
  });

  it('fails the archive job, not the export, when the video is over the asset library limit', async () => {
    const ctx = await runArchive({ exportRow: { resultJson: {
      s3Key: exportKey(WID_A, EXPORT_JOB, 'launch-film.mp4'),
      bytes: 600_000_000,
      outputName: 'launch-film.mp4',
    } } });
    try {
      await assert.rejects(() => ctx.run(), (err: unknown) => (
        err instanceof Error && err.name === 'UnrecoverableError' && (err as { code?: string; status?: number }).code === 'ASSET_TOO_LARGE' && (err as { status?: number }).status === 413
      ));
      assert.deepEqual(
        ctx.updates.map((values) => [values.state, values.errorCode, values.failureStage]),
        [['failed', 'ASSET_TOO_LARGE', 'export_archive']],
      );
      assert.equal(ctx.inserts.length, 0);
    } finally {
      await rm(ctx.tmpRoot, { recursive: true, force: true });
    }
  });

  it('permanently rejects an export archive that exceeds the hard library quota', async () => {
    const ctx = await runArchive({ libraryQuotaLimitBytes: Buffer.from('rendered mp4 bytes').byteLength - 1, isFinalAttempt: false });
    try {
      await assert.rejects(() => ctx.run(), (err: unknown) => err instanceof Error && err.name === 'UnrecoverableError' && (err as { code?: string }).code === 'LIBRARY_QUOTA_EXCEEDED');
      assert.deepEqual([ctx.updates.at(-1)?.state, ctx.updates.at(-1)?.errorCode], ['failed', 'LIBRARY_QUOTA_EXCEEDED']);
      assert.equal(ctx.inserts.filter((entry) => entry.table === assetVersions).length, 0);
      assert.equal(ctx.library.files.size, 0);
    } finally { await rm(ctx.tmpRoot, { recursive: true, force: true }); }
  });

  it('records ASSET_TOO_LARGE when the streamed size check rejects an export with no recorded size', async () => {
    const ctx = await runArchive({
      exportRow: { resultJson: { s3Key: exportKey(WID_A, EXPORT_JOB, 'launch-film.mp4'), outputName: 'launch-film.mp4' } },
      streamError: new CloudError('INVALID_ARGUMENT', 'Object exceeds maximum size', { status: 413 }),
    });
    try {
      await assert.rejects(() => ctx.run(), (err: unknown) => (
        err instanceof Error && err.name === 'UnrecoverableError' && (err as { code?: string; status?: number }).code === 'ASSET_TOO_LARGE' && (err as { status?: number }).status === 413
      ));
      const failed = ctx.updates.at(-1);
      assert.deepEqual([failed?.state, failed?.errorCode, failed?.failureStage], ['failed', 'ASSET_TOO_LARGE', 'export_archive']);
      assert.equal(ctx.inserts.length, 0);
    } finally {
      await rm(ctx.tmpRoot, { recursive: true, force: true });
    }
  });

  it('refuses an export that is not completed or was deleted', async () => {
    for (const exportRow of [{ state: 'running' }, { deletedAt: new Date() }, null]) {
      const ctx = await runArchive({ exportRow, isFinalAttempt: false });
      try {
        await assert.rejects(() => ctx.run(), (err: unknown) => (
          err instanceof Error && err.name === 'UnrecoverableError' && (err as { code?: string }).code === 'EXPORT_NOT_FOUND'
        ));
        assert.equal(ctx.updates.at(-1)?.state, 'failed');
        assert.equal(ctx.inserts.length, 0);
      } finally {
        await rm(ctx.tmpRoot, { recursive: true, force: true });
      }
    }
  });

  it('stops queue retries when Shelf refuses the save under its storage limit, and a later save writes one version (OPEND-6960)', async () => {
    const refused = await runArchive({ libraryFailure: libraryStorageLimit(), isFinalAttempt: false });
    try {
      await assert.rejects(() => refused.run(), (err: unknown) => (
        err instanceof Error && err.name === 'UnrecoverableError' &&
        (err as { code?: string }).code === 'LIBRARY_STORAGE_LIMIT' && (err as { status?: number }).status === 413
      ));
      const failed = refused.updates.at(-1);
      assert.deepEqual(
        [failed?.state, failed?.errorCode, failed?.failureStage],
        ['failed', 'LIBRARY_STORAGE_LIMIT', 'export_archive'],
        'the save is reported as failed at once instead of waiting through the retry window',
      );
      assert.ok(failed?.terminalAt instanceof Date);
      assert.equal(refused.inserts.length, 0, 'no asset or version is recorded for the refused write');
      assert.equal(refused.library.files.size, 0);
      await assert.rejects(() => access(path.join(refused.tmpRoot, `om-ingest-${ARCHIVE_JOB}`)));

      // Once the limit no longer applies, saving again writes the IDs the refused save would have used, so repeated
      // saves of the export record one version.
      const first = await runArchive({});
      const second = await runArchive({});
      try {
        const saved = await first.run();
        assert.deepEqual(refused.library.trace, [`put:${saved.assetId}/${saved.versionId}`]);
        const again = await second.run();
        assert.deepEqual([again.assetId, again.versionId], [saved.assetId, saved.versionId]);
        assert.equal(first.inserts.filter((entry) => entry.table === assetVersions).length, 1);
        assert.equal(first.library.files.size, 1);
      } finally {
        await rm(first.tmpRoot, { recursive: true, force: true });
        await rm(second.tmpRoot, { recursive: true, force: true });
      }
    } finally {
      await rm(refused.tmpRoot, { recursive: true, force: true });
    }
  });

  it('keeps the archive job queued on transient errors while BullMQ retries remain', async () => {
    const ctx = await runArchive({
      streamError: new CloudError('STORAGE_ERROR', 'transient S3 timeout', { status: 503 }),
      isFinalAttempt: false,
    });
    try {
      await assert.rejects(() => ctx.run(), (err: unknown) => (
        err instanceof Error && err.name !== 'UnrecoverableError'
      ));
      const lastUpdate = ctx.updates.at(-1);
      assert.equal(lastUpdate?.state, 'queued');
      assert.equal(lastUpdate?.terminalAt, undefined);
      assert.equal(ctx.inserts.length, 0);
    } finally {
      await rm(ctx.tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('OPEND-8245 savePending background 3-retry & asset persistence metrics', () => {
  async function getMetricValue(
    name: string,
    expectedLabels: Record<string, string>,
  ): Promise<number | undefined> {
    const families = await metricsRegistry.getMetricsAsJSON();
    const family = families.find((f) => f.name === name);
    if (!family) return undefined;
    const match = family.values.find((entry) =>
      Object.entries(expectedLabels).every(([k, v]) => entry.labels[k] === v),
    );
    return match?.value;
  }

  function createStatefulJobDb(
    initialJob: Record<string, unknown>,
    hooks?: {
      onJobUpdate?: (patch: Record<string, unknown>, jobRow: Record<string, unknown>, matched: boolean) => void;
      onJobSelect?: (jobRow: Record<string, unknown>) => void;
    },
  ) {
    const jobRow: Record<string, unknown> = { ...initialJob };
    const insertedAssets: Array<Record<string, unknown>> = [];
    const insertedVersions: Array<Record<string, unknown>> = [];
    const pgDialect = new PgDialect();

    const toSnakeRow = (record: Record<string, unknown>): Row => {
      const out: Row = {};
      for (const [k, v] of Object.entries(record)) {
        const snake = k.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);
        out[snake] = v;
        out[k] = v;
      }
      return out;
    };

    const matchesWhere = (record: Record<string, unknown>, whereExpr: SQL | undefined): boolean => {
      if (!whereExpr) return true;
      const compiled = pgDialect.sqlToQuery(whereExpr);
      return evalW(toSnakeRow(record), compiled.sql, compiled.params);
    };

    const tx = {
      select() {
        return {
          from(table: unknown) {
            return {
              where(whereExpr?: SQL) {
                const limitFn = async () => {
                  if (table === jobs) {
                    return matchesWhere(jobRow, whereExpr) ? [{ ...jobRow }] : [];
                  }
                  if (table === assets) {
                    return insertedAssets.filter((row) => matchesWhere(row, whereExpr));
                  }
                  if (table === assetVersions) {
                    return insertedVersions.filter((row) => matchesWhere(row, whereExpr));
                  }
                  return [{ workspaceType: 'personal', ownerUserId: UID_A }];
                };
                return {
                  for() {
                    return { limit: limitFn };
                  },
                  limit: limitFn,
                };
              },
            };
          },
        };
      },
      insert(table: unknown) {
        return {
          values(values: Record<string, unknown>) {
            if (table === assets) insertedAssets.push({ ...values });
            if (table === assetVersions) insertedVersions.push({ ...values });
            return Promise.resolve([values]);
          },
        };
      },
      update(table: unknown) {
        return {
          set(patch: Record<string, unknown>) {
            return {
              where(whereExpr?: SQL) {
                const apply = () => {
                  if (table !== jobs) return [];
                  const matched = matchesWhere(jobRow, whereExpr);
                  if (matched) {
                    Object.assign(jobRow, patch);
                    if ('updatedAt' in patch && !(patch.updatedAt instanceof Date)) {
                      jobRow.updatedAt = new Date();
                    }
                  }
                  hooks?.onJobUpdate?.(patch, jobRow, matched);
                  return matched ? [{ ...jobRow }] : [];
                };
                const result = apply();
                return Object.assign(Promise.resolve(result), {
                  returning: async () => result,
                });
              },
            };
          },
        };
      },
    };

    const db = {
      select() {
        return {
          from(table: unknown) {
            return {
              where(whereExpr?: SQL) {
                const runSelect = async () => {
                  if (table === assetVersions) {
                    return insertedVersions.filter((row) => matchesWhere(row, whereExpr));
                  }
                  if (table === assets) {
                    return insertedAssets.filter((row) => matchesWhere(row, whereExpr));
                  }
                  if (table === jobs) {
                    hooks?.onJobSelect?.(jobRow);
                    return matchesWhere(jobRow, whereExpr) ? [{ ...jobRow }] : [];
                  }
                  return [{ workspaceType: 'personal', ownerUserId: UID_A, projectId: FAKE_LIBRARY_PROJECT, shardProjectIds: [FAKE_LIBRARY_PROJECT] }];
                };
                return { limit: runSelect };
              },
            };
          },
        };
      },
      update(table: unknown) {
        return {
          set(patch: Record<string, unknown>) {
            return {
              where(whereExpr?: SQL) {
                const apply = () => {
                  if (table !== jobs) return [];
                  const matched = matchesWhere(jobRow, whereExpr);
                  if (matched) {
                    Object.assign(jobRow, patch);
                    if ('updatedAt' in patch && !(patch.updatedAt instanceof Date)) {
                      jobRow.updatedAt = new Date();
                    }
                  }
                  hooks?.onJobUpdate?.(patch, jobRow, matched);
                  return matched ? [{ ...jobRow }] : [];
                };
                try {
                  const result = apply();
                  return Object.assign(Promise.resolve(result), {
                    returning: async () => result,
                  });
                } catch (err) {
                  const rejected = Promise.reject(err);
                  // fail-open: silence unhandled rejection when caller awaits .returning() instead of the query promise directly.
                  rejected.catch(() => {});
                  return Object.assign(rejected, {
                    returning: async () => {
                      throw err;
                    },
                  });
                }
              },
            };
          },
        };
      },
      transaction: async <T>(fn: (trx: typeof tx) => Promise<T>): Promise<T> => fn(tx),
    };

    return {
      db: db as unknown as Database,
      jobRow,
      insertedAssets,
      insertedVersions,
    };
  }

  async function buildTestPng(): Promise<Buffer> {
    return sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 30, g: 120, b: 200, alpha: 1 } },
    })
      .png()
      .toBuffer();
  }

  function createTrackingGateway(pngBytes: Buffer, remoteTaskId = 'mit_save_pending_1') {
    let submitCalls = 0;
    let pollCalls = 0;
    const gateway: PlatformModelGateway = {
      providerId: 'opendesign',
      async listMediaModels() { return []; },
      async uploadReference() { return { remoteAssetId: 'ref-1' }; },
      async submitTask() {
        submitCalls += 1;
        return { remoteTaskId };
      },
      async pollTask() {
        pollCalls += 1;
        return {
          remoteTaskId,
          status: 'succeeded',
          outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
        };
      },
      async downloadOutput(_ctx, output) {
        return new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(output.inlineBytes!));
            controller.close();
          },
        });
      },
    };
    return { gateway, getSubmitCalls: () => submitCalls, getPollCalls: () => pollCalls };
  }

  it('records outcome=succeeded and resets consecutive failures to 0 on first-attempt save success', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-ok-'));
    try {
      recordMediaAssetPersist({
        outcome: 'failed_exhausted',
        failureCode: 'storage_failed',
        product: 'opendesign',
        surface: 'cloud',
      });
      assert.equal(
        await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );

      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'sunset' },
        resultJson: null,
        createdAt: new Date(),
      });
      const { gateway, getSubmitCalls } = createTrackingGateway(pngBytes);
      const scheduledRetries: Array<{ saveRetryCount: number; delayMs: number }> = [];

      const result = await processMediaGenerateJob(
        {
          db,
          storage: new InMemoryStorage(),
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async ({ saveRetryCount, delayMs }) => {
            scheduledRetries.push({ saveRetryCount, delayMs });
          },
        },
        'generate_media',
        { jobId, workspaceId: WID_A },
      );

      assert.equal(result.state, 'completed');
      assert.equal(jobRow.state, 'completed');
      assert.equal(jobRow.savePending, false);
      assert.equal(getSubmitCalls(), 1);
      assert.equal(scheduledRetries.length, 0);
      assert.equal(
        await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'succeeded',
          failure_code: 'none',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        }),
        0,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('skips Prometheus mirroring for worker media jobs with persisted isInternal=true and no email under internal email domains', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-internal-job-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: {
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'flux',
          prompt: 'Internal domain persisted job',
          accountId: 'usr_internal_domain_1',
          isInternal: true,
        },
        resultJson: null,
        createdAt: new Date(),
      });
      const events: Array<{ event?: string; properties?: Record<string, unknown> }> = [];
      const tracking = createCloudTracking(
        '1.0.0',
        {
          APP_TRACKING_ENABLED: '1',
          APP_POSTHOG_TOKEN: 'phc_test_v2_token',
          APP_POSTHOG_HOST: 'https://us.i.posthog.com',
          APP_TRACKING_ENV: 'test',
          APP_TRACKING_TEST_RUN_ID: '44444444-4444-4444-8444-444444444444',
          APP_TRACKING_INTERNAL_EMAIL_DOMAINS: '@refly.ai,powerformer.net',
        },
        {
          posthogFetch: async (_input, init) => {
            const parsed = JSON.parse(String(init?.body ?? '{}')) as {
              batch?: Array<{ event?: string; properties?: Record<string, unknown> }>;
            };
            events.push(...(parsed.batch ?? []));
            return Response.json({ status: 1 });
          },
        },
      );
      const { gateway } = createTrackingGateway(pngBytes);

      const result = await processMediaGenerateJob(
        {
          db,
          storage: new InMemoryStorage(),
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          cloudTracking: tracking,
          generateThumbnailBuffer: async () => null,
        },
        'generate_media',
        { jobId, workspaceId: WID_A },
      );
      assert.equal(result.state, 'completed');

      await tracking.flush();
      await tracking.shutdown({ timeoutMs: 2000 });

      const genEvent = events.find((evt) => evt.event === 'generation_finished');
      assert.ok(genEvent, 'generation_finished is emitted with internal marker');
      assert.equal(genEvent.properties?.is_internal, true);
      assert.equal('email' in (genEvent.properties ?? {}), false);
      assert.equal('isInternal' in (genEvent.properties ?? {}), false);

      assert.equal(
        (await getMetricValue('opengame_media_generation_finished_total', {
          surface: 'cloud_web',
          modality: 'image',
          outcome: 'success',
          failure_stage: 'none',
          failure_code: 'none',
          failure_category: 'none',
        })) ?? 0,
        0,
        'internal generation_finished must not mirror to Prometheus',
      );
      assert.equal(
        (await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'succeeded',
          failure_code: 'none',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        })) ?? 0,
        0,
        'internal media asset persist metrics must not mirror to Prometheus',
      );
      assert.equal(
        (await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        })) ?? 0,
        0,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('retries savePending failures in the background up to recovery without re-invoking upstream generation', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-recover-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'retry recover' },
        resultJson: null,
        createdAt: new Date(),
      });
      const { gateway, getSubmitCalls } = createTrackingGateway(pngBytes, 'mit_recover_1');
      const library = new FakeLibraryFileStore();
      let remainingPutFailures = 2;
      const origPut = library.put.bind(library);
      library.put = async (input) => {
        if (remainingPutFailures > 0) {
          remainingPutFailures -= 1;
          throw new Error('Transient Shelf 503');
        }
        return origPut(input);
      };

      const scheduled: Array<{ jobId: string; workspaceId: string; saveRetryCount: number; delayMs: number }> = [];
      const deps = {
        db,
        storage: new InMemoryStorage(),
        library,
        eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'worker-media-1',
        gateway,
        product: 'opendesign',
        surface: 'cloud',
        pollIntervalMs: 1,
        tmpBaseDir: tmpRoot,
        generateThumbnailBuffer: async () => null,
        scheduleSavePendingRetry: async (params: {
          jobId: string;
          workspaceId: string;
          saveRetryCount: number;
          delayMs: number;
        }) => {
          scheduled.push(params);
        },
      };

      // Initial generate_media attempt hits Shelf 503 -> schedules background retry #1 (2000ms).
      const firstRun = await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
      assert.equal(firstRun.state, 'requeued');
      assert.equal(firstRun.saveRetryCount, 1);
      assert.equal(firstRun.delayMs, DEFAULT_SAVE_PENDING_RETRY_DELAYS_MS[0]);
      assert.equal(jobRow.state, 'queued');
      assert.equal(jobRow.stage, 'saving');
      assert.equal(jobRow.savePending, true);
      assert.equal(jobRow.remoteId, 'mit_recover_1');
      assert.equal(scheduled.length, 1);

      // Background retry #1 fails again -> schedules background retry #2 (10000ms).
      const secondRun = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: scheduled[0].saveRetryCount,
      });
      assert.equal(secondRun.state, 'requeued');
      assert.equal(secondRun.saveRetryCount, 2);
      assert.equal(secondRun.delayMs, DEFAULT_SAVE_PENDING_RETRY_DELAYS_MS[1]);
      assert.equal(scheduled.length, 2);

      // Background retry #2 succeeds!
      const thirdRun = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: scheduled[1].saveRetryCount,
      });
      assert.equal(thirdRun.state, 'completed');
      assert.equal(jobRow.state, 'completed');
      assert.equal(jobRow.savePending, false);
      // Critical invariant: upstream generation is NEVER re-invoked on savePending retries.
      assert.equal(getSubmitCalls(), 1);

      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '1',
          outcome: 'scheduled',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '1',
          outcome: 'failed',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '2',
          outcome: 'scheduled',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '2',
          outcome: 'recovered',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'retry_recovered',
          failure_code: 'none',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        }),
        0,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('marks job terminal failed with savePending=true after 3 exhausted retries and remains compatible with manual retry_save_generation', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-exhaust-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'exhaust retries' },
        resultJson: null,
        createdAt: new Date(),
      });
      const { gateway, getSubmitCalls } = createTrackingGateway(pngBytes, 'mit_exhaust_1');
      const library = new FakeLibraryFileStore();
      let failPuts = true;
      const origPut = library.put.bind(library);
      library.put = async (input) => {
        if (failPuts) {
          throw new Error('Persistent Shelf outage');
        }
        return origPut(input);
      };

      const scheduled: Array<{ saveRetryCount: number; delayMs: number }> = [];
      const deps = {
        db,
        storage: new InMemoryStorage(),
        library,
        eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'worker-media-1',
        gateway,
        product: 'opendesign',
        surface: 'cloud',
        pollIntervalMs: 1,
        tmpBaseDir: tmpRoot,
        generateThumbnailBuffer: async () => null,
        scheduleSavePendingRetry: async ({ saveRetryCount, delayMs }: { saveRetryCount: number; delayMs: number }) => {
          scheduled.push({ saveRetryCount, delayMs });
        },
      };

      // Initial attempt + retries 1 and 2 schedule retries 1, 2, 3 with default delays [2000, 10000, 30000].
      await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
      await processMediaGenerateJob(deps, 'retry_save_generation', { jobId, workspaceId: WID_A, saveRetryCount: 1 });
      await processMediaGenerateJob(deps, 'retry_save_generation', { jobId, workspaceId: WID_A, saveRetryCount: 2 });
      assert.deepEqual(scheduled, [
        { saveRetryCount: 1, delayMs: 2_000 },
        { saveRetryCount: 2, delayMs: 10_000 },
        { saveRetryCount: 3, delayMs: 30_000 },
      ]);

      // Retry #3 fails -> retries exhausted -> terminal failed with savePending=true.
      await assert.rejects(() =>
        processMediaGenerateJob(deps, 'retry_save_generation', { jobId, workspaceId: WID_A, saveRetryCount: 3 }),
      );

      assert.equal(jobRow.state, 'failed');
      assert.equal(jobRow.stage, 'failed');
      assert.equal(jobRow.failureStage, 'saving');
      assert.equal(jobRow.savePending, true);
      assert.ok(jobRow.terminalAt instanceof Date);
      assert.equal(getSubmitCalls(), 1);

      for (const attempt of ['1', '2', '3']) {
        assert.equal(
          await getMetricValue('opengame_media_save_pending_retries_total', {
            attempt,
            outcome: 'scheduled',
            product: 'opendesign',
            surface: 'cloud',
          }),
          1,
        );
        assert.equal(
          await getMetricValue('opengame_media_save_pending_retries_total', {
            attempt,
            outcome: 'failed',
            product: 'opendesign',
            surface: 'cloud',
          }),
          1,
        );
      }
      assert.equal(
        await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'failed_exhausted',
          failure_code: 'storage_failed',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );

      // Manual retry_save_generation API compatibility: API resets state to queued & __savePendingRetryCount=0.
      failPuts = false;
      jobRow.state = 'queued';
      jobRow.stage = 'saving';
      jobRow.terminalAt = null;
      const manualInput: Record<string, unknown> = {
        ...(jobRow.inputPayload as Record<string, unknown>),
        attemptNo: 2,
        __savePendingRetryCount: 0,
      };
      delete manualInput.__savePendingRetryToken;
      jobRow.inputPayload = manualInput;
      const manualResult = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
      });
      assert.equal(manualResult.state, 'completed');
      assert.equal(jobRow.state, 'completed');
      assert.equal(jobRow.savePending, false);
      assert.equal(getSubmitCalls(), 1);
      assert.equal(
        await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'retry_recovered',
          failure_code: 'none',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        }),
        0,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  for (const stage of ['upstream', 'save'] as const) {
    it(`stops a pending save on a library limit during ${stage} without incrementing storage alerts`, async () => {
      resetMetricsForTests();
      const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-limit-'));
      const tracking = createCloudTracking('1.0.0', {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_test_v2_token',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'test',
        APP_TRACKING_TEST_RUN_ID: randomUUID(),
      }, { posthogFetch: async () => Response.json({ status: 1 }) });
      try {
        const jobId = randomUUID();
        const remoteId = 'mit_save_limit';
        const { db, jobRow } = createStatefulJobDb({
          id: jobId, workspaceId: WID_A, projectId: null, kind: 'media_generate',
          state: 'queued', stage: 'saving', remoteId, savePending: true, createdAt: new Date(),
          inputPayload: {
            modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'save limit',
            accountId: 'usr_save_limit', __savePendingRetryCount: 1,
          },
        });
        const { gateway, getSubmitCalls } = createTrackingGateway(await buildTestPng(), remoteId);
        const library = new FakeLibraryFileStore();
        const limit = stage === 'save'
          ? libraryStorageLimit(undefined, 'project_bytes')
          : new GatewayError('library_storage_limit', 'Library full', { status: 413 });
        let polls = 0;
        const poll = gateway.pollTask;
        gateway.pollTask = async (...args) => {
          polls += 1;
          if (stage === 'upstream') throw limit;
          return poll(...args);
        };
        if (stage === 'save') library.failNextPut = limit;
        const labels = { product: 'opendesign', surface: 'cloud' };
        const scheduled: unknown[] = [];
        await assert.rejects(
          () => processMediaGenerateJob({
            db, gateway, library, storage: new InMemoryStorage(), ...labels,
            eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER, workerId: 'worker-media-1', tmpBaseDir: tmpRoot,
            cloudTracking: tracking, pollIntervalMs: 1, generateThumbnailBuffer: async () => null,
            scheduleSavePendingRetry: async (params) => { scheduled.push(params); },
          }, 'retry_save_generation', { jobId, workspaceId: WID_A, saveRetryCount: 1 }),
          (error: unknown) => error instanceof UnrecoverableError && error.cause === limit,
        );
        assert.equal(jobRow.state, 'failed');
        assert.equal(jobRow.errorCode, limit.code);
        assert.equal(polls, 1);
        assert.equal(jobRow.savePending, true, 'retain the paid output for manual recovery');
        assert.equal(getSubmitCalls(), 0);
        assert.equal(scheduled.length, 0);
        const failure = { surface: 'cloud_web', modality: 'image', outcome: 'failure', failure_stage: stage };
        assert.equal(await getMetricValue('opengame_media_generation_finished_total', {
          ...failure, failure_code: 'entitlement_required', failure_category: 'user',
        }), 1);
        assert.equal(await getMetricValue('opengame_media_generation_finished_total', {
          ...failure, failure_code: 'storage_failed', failure_category: 'infra',
        }) ?? 0, 0);
        assert.equal(await getMetricValue('opengame_media_asset_persist_total', {
          ...labels, outcome: 'failed_exhausted', failure_code: 'storage_failed',
        }) ?? 0, 0);
        assert.equal(await getMetricValue('opengame_media_save_pending_consecutive_failures', labels) ?? 0, 0);
      } finally {
        await tracking.shutdown({ timeoutMs: 2000 });
        await rm(tmpRoot, { recursive: true, force: true });
      }
    });
  }

  it('does not schedule savePending retries when a job is cancelled during save', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-cancel-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'cancel save' },
        resultJson: null,
        createdAt: new Date(),
      });
      const { gateway } = createTrackingGateway(pngBytes, 'mit_cancel_1');
      const library = new FakeLibraryFileStore();
      library.failNextPut = new MediaJobCancelledError();
      const scheduled: unknown[] = [];

      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db,
            storage: new InMemoryStorage(),
            library,
            eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'worker-media-1',
            gateway,
            product: 'opendesign',
            surface: 'cloud',
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            generateThumbnailBuffer: async () => null,
            scheduleSavePendingRetry: async (params) => {
              scheduled.push(params);
            },
          },
          'generate_media',
          { jobId, workspaceId: WID_A },
        ),
      );

      assert.equal(scheduled.length, 0);
      assert.equal(jobRow.state, 'cancelled');
      assert.equal(jobRow.savePending, false);
      assert.equal(
        await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'failed_exhausted',
          failure_code: 'storage_failed',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        }),
        undefined,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        }),
        undefined,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('excludes synthetic media jobs (is_synthetic=1) from persistence and retry Prometheus metrics', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-synthetic-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: {
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'flux',
          prompt: 'synthetic probe',
          is_synthetic: 1,
        },
        resultJson: null,
        createdAt: new Date(),
      });
      const { gateway } = createTrackingGateway(pngBytes, 'mit_synth_1');
      const library = new FakeLibraryFileStore();
      library.put = async () => {
        throw new Error('Synthetic probe Shelf error');
      };

      const deps = {
        db,
        storage: new InMemoryStorage(),
        library,
        eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'worker-media-1',
        gateway,
        product: 'opendesign',
        surface: 'cloud',
        pollIntervalMs: 1,
        tmpBaseDir: tmpRoot,
        generateThumbnailBuffer: async () => null,
        savePendingRetryDelaysMs: [10],
        scheduleSavePendingRetry: async () => {},
      };

      await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
      await assert.rejects(() =>
        processMediaGenerateJob(deps, 'retry_save_generation', { jobId, workspaceId: WID_A, saveRetryCount: 1 }),
      );

      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '1',
          outcome: 'scheduled',
          product: 'opendesign',
          surface: 'cloud',
        }),
        undefined,
      );
      assert.equal(
        await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'failed_exhausted',
          failure_code: 'storage_failed',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        }),
        undefined,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_consecutive_failures', {
          product: 'opendesign',
          surface: 'cloud',
        }),
        undefined,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('continues scheduling remaining retries if pollTask fails transiently during a retry_save_generation attempt', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-retry-poll-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'saving',
        remoteId: 'mit_retry_poll_1',
        savePending: true,
        inputPayload: {
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'flux',
          prompt: 'retry poll transient',
          __savePendingRetryCount: 1,
        },
        resultJson: null,
        createdAt: new Date(),
      });
      let failPolls = true;
      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { return { remoteAssetId: 'ref-1' }; },
        async submitTask() { throw new Error('submitTask must not be called on retry_save_generation'); },
        async pollTask() {
          if (failPolls) {
            throw new GatewayError('upstream_error', 'Transient upstream 503', { status: 503, retryable: true });
          }
          return {
            remoteTaskId: 'mit_retry_poll_1',
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
          };
        },
        async downloadOutput(_ctx, output) {
          return new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(output.inlineBytes!));
              controller.close();
            },
          });
        },
      };
      const scheduled: Array<{ saveRetryCount: number; delayMs: number }> = [];
      const deps = {
        db,
        storage: new InMemoryStorage(),
        library: new FakeLibraryFileStore(),
        eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'worker-media-1',
        gateway,
        product: 'opendesign',
        surface: 'cloud',
        pollIntervalMs: 1,
        tmpBaseDir: tmpRoot,
        generateThumbnailBuffer: async () => null,
        scheduleSavePendingRetry: async ({ saveRetryCount, delayMs }: { saveRetryCount: number; delayMs: number }) => {
          scheduled.push({ saveRetryCount, delayMs });
        },
      };

      // Retry attempt 1 hits transient pollTask 503 (currentStage='upstream') -> schedules retry attempt 2.
      const firstRetry = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: 1,
      });
      assert.equal(firstRetry.state, 'requeued');
      assert.equal(firstRetry.saveRetryCount, 2);
      assert.deepEqual(scheduled, [{ saveRetryCount: 2, delayMs: 10_000 }]);

      // Retry attempt 2 recovers cleanly.
      failPolls = false;
      const secondRetry = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: 2,
      });
      assert.equal(secondRetry.state, 'completed');
      assert.equal(jobRow.state, 'completed');
      assert.equal(jobRow.savePending, false);
      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '1',
          outcome: 'failed',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '2',
          outcome: 'scheduled',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '2',
          outcome: 'recovered',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
      );
      assert.equal(
        await getMetricValue('opengame_media_asset_persist_total', {
          outcome: 'retry_recovered',
          failure_code: 'none',
          product: 'opendesign',
          surface: 'cloud',
          stability_module: 'multimodal',
        }),
        1,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('resets an expired poll deadlineAt on automatic savePending recovery so retries poll and save instead of timing out 504', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-deadline-reset-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        deadlineAt: null,
        inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'expired deadline recovery' },
        resultJson: null,
        createdAt: new Date(),
      });
      const { gateway, getSubmitCalls, getPollCalls } = createTrackingGateway(pngBytes, 'mit_deadline_reset_1');
      const library = new FakeLibraryFileStore();
      let failOnce = true;
      const origPut = library.put.bind(library);
      library.put = async (input) => {
        if (failOnce) {
          failOnce = false;
          // Simulate original generation poll deadline having already expired by the time save fails.
          jobRow.deadlineAt = new Date(Date.now() - 60_000);
          throw new Error('Transient Shelf 503 near deadline');
        }
        return origPut(input);
      };

      const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string; delayMs: number }> = [];
      const deps = {
        db,
        storage: new InMemoryStorage(),
        library,
        eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'worker-media-1',
        gateway,
        product: 'opendesign',
        surface: 'cloud',
        pollIntervalMs: 1,
        tmpBaseDir: tmpRoot,
        generateThumbnailBuffer: async () => null,
        scheduleSavePendingRetry: async (params: {
          jobId: string;
          workspaceId: string;
          saveRetryCount: number;
          saveRetryCycle?: number;
          saveRetryToken?: string;
          delayMs: number;
        }) => {
          scheduled.push(params);
        },
      };

      const firstRun = await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
      assert.equal(firstRun.state, 'requeued');
      assert.equal(jobRow.deadlineAt, null, 'automatic savePending requeue must clear expired deadlineAt');
      assert.equal(scheduled.length, 1);

      const retryRun = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: scheduled[0].saveRetryCount,
        saveRetryCycle: scheduled[0].saveRetryCycle,
        saveRetryToken: scheduled[0].saveRetryToken,
      });
      assert.equal(retryRun.state, 'completed');
      assert.equal(jobRow.state, 'completed');
      assert.equal(jobRow.savePending, false);
      assert.equal(getSubmitCalls(), 1);
      assert.equal(getPollCalls(), 2, 'retry must actually enter the poll loop with a fresh deadline');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('recovers from an ambiguous requeue DB commit without wedging the job and scopes rollback to the exact retry transition', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-ambiguous-requeue-'));
    try {
      const pngBytes = await buildTestPng();

      // Case 1: PG commits running -> queued (clearing claimToken) then loses the reply -> worker verifies DB and still enqueues.
      {
        const jobId = randomUUID();
        let throwAmbiguousOnce = true;
        const { db, jobRow } = createStatefulJobDb(
          {
            id: jobId,
            workspaceId: WID_A,
            projectId: null,
            kind: 'media_generate',
            state: 'queued',
            stage: 'queued',
            remoteId: null,
            savePending: false,
            inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'ambiguous commit' },
            resultJson: null,
            createdAt: new Date(),
          },
          {
            onJobUpdate(patch, _row, matched) {
              if (matched && patch.state === 'queued' && patch.stage === 'saving' && throwAmbiguousOnce) {
                throwAmbiguousOnce = false;
                throw new Error('ECONNRESET: PG reply lost after COMMIT');
              }
            },
          },
        );
        const { gateway } = createTrackingGateway(pngBytes, 'mit_ambig_1');
        const library = new FakeLibraryFileStore();
        let failFirstPut = true;
        const origPut = library.put.bind(library);
        library.put = async (input) => {
          if (failFirstPut) {
            failFirstPut = false;
            throw new Error('Shelf 503');
          }
          return origPut(input);
        };
        const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library,
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (params: {
            saveRetryCount: number;
            saveRetryCycle?: number;
            saveRetryToken?: string;
          }) => {
            scheduled.push(params);
          },
        };

        const run1 = await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
        assert.equal(run1.state, 'requeued');
        assert.equal(scheduled.length, 1, 'must enqueue delayed retry after verifying ambiguous PG commit');
        assert.equal(jobRow.state, 'queued');

        const run2 = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[0].saveRetryCount,
          saveRetryCycle: scheduled[0].saveRetryCycle,
          saveRetryToken: scheduled[0].saveRetryToken,
        });
        assert.equal(run2.state, 'completed');
        assert.equal(jobRow.state, 'completed');
      }

      // Case 2: Ambiguous PG commit + enqueue failure -> scoped rollback reclaims and transitions to recoverable failed (savePending=true).
      {
        const jobId = randomUUID();
        let throwAmbiguousOnce = true;
        const { db, jobRow } = createStatefulJobDb(
          {
            id: jobId,
            workspaceId: WID_A,
            projectId: null,
            kind: 'media_generate',
            state: 'queued',
            stage: 'queued',
            remoteId: null,
            savePending: false,
            inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'ambiguous + enqueue fail' },
            resultJson: null,
            createdAt: new Date(),
          },
          {
            onJobUpdate(patch, _row, matched) {
              if (matched && patch.state === 'queued' && patch.stage === 'saving' && throwAmbiguousOnce) {
                throwAmbiguousOnce = false;
                throw new Error('ECONNRESET: PG reply lost after COMMIT');
              }
            },
          },
        );
        const { gateway } = createTrackingGateway(pngBytes, 'mit_ambig_2');
        const library = new FakeLibraryFileStore();
        library.put = async () => {
          throw new Error('Shelf 503');
        };
        await assert.rejects(
          () =>
            processMediaGenerateJob(
              {
                db,
                storage: new InMemoryStorage(),
                library,
                eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
                logger: SILENT_LOGGER,
                workerId: 'worker-media-1',
                gateway,
                product: 'opendesign',
                surface: 'cloud',
                pollIntervalMs: 1,
                tmpBaseDir: tmpRoot,
                generateThumbnailBuffer: async () => null,
                scheduleSavePendingRetry: async () => {
                  throw new Error('Redis enqueue timeout');
                },
              },
              'generate_media',
              { jobId, workspaceId: WID_A },
            ),
          /Shelf 503/,
        );
        assert.equal(jobRow.state, 'failed', 'must not leave row wedged in queued when enqueue fails after ambiguous commit');
        assert.equal(jobRow.savePending, true, 'must stay recoverable via manual retry_save');
        assert.equal(jobRow.failureStage, 'saving');
      }

      // Case 3: Attempt-scoped rollback must NOT clobber a newer queued attempt/cycle that replaced the row before enqueue failed.
      {
        const jobId = randomUUID();
        const newerToken = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'queued',
          remoteId: null,
          savePending: false,
          inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'scoped rollback' },
          resultJson: null,
          createdAt: new Date(),
        });
        const { gateway } = createTrackingGateway(pngBytes, 'mit_ambig_3');
        const library = new FakeLibraryFileStore();
        library.put = async () => {
          throw new Error('Shelf 503');
        };
        await assert.rejects(
          () =>
            processMediaGenerateJob(
              {
                db,
                storage: new InMemoryStorage(),
                library,
                eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
                logger: SILENT_LOGGER,
                workerId: 'worker-media-1',
                gateway,
                product: 'opendesign',
                surface: 'cloud',
                pollIntervalMs: 1,
                tmpBaseDir: tmpRoot,
                generateThumbnailBuffer: async () => null,
                scheduleSavePendingRetry: async () => {
                  // Simulate a newer worker having already claimed attempt 1, failed, and requeued attempt 2 before this enqueue errored.
                  jobRow.state = 'queued';
                  jobRow.claimToken = null;
                  jobRow.inputPayload = {
                    ...(jobRow.inputPayload as Record<string, unknown>),
                    attemptNo: 1,
                    __savePendingRetryCount: 2,
                    __savePendingRetryToken: newerToken,
                  };
                  throw new Error('Delayed enqueue timeout after newer attempt already moved forward');
                },
              },
              'generate_media',
              { jobId, workspaceId: WID_A },
            ),
          /Shelf 503/,
        );
        assert.equal(jobRow.state, 'queued', 'scoped rollback must NOT overwrite a newer queued attempt');
        assert.equal((jobRow.inputPayload as Record<string, unknown>).__savePendingRetryCount, 2);
        assert.equal((jobRow.inputPayload as Record<string, unknown>).__savePendingRetryToken, newerToken);
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects stale retry_save_generation redelivery of attempt 1 after attempt 2 is queued without re-running or double-counting metrics', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-stale-delivery-'));
    try {
      const jobId = randomUUID();
      const pngBytes = await buildTestPng();
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'stale delivery guard' },
        resultJson: null,
        createdAt: new Date(),
      });
      const { gateway, getPollCalls } = createTrackingGateway(pngBytes, 'mit_stale_1');
      const library = new FakeLibraryFileStore();
      let remainingFailures = 2;
      const origPut = library.put.bind(library);
      library.put = async (input) => {
        if (remainingFailures > 0) {
          remainingFailures -= 1;
          throw new Error('Transient Shelf 503');
        }
        return origPut(input);
      };

      const scheduled = new Map<
        string,
        { saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string; delayMs: number }
      >();
      const deps = {
        db,
        storage: new InMemoryStorage(),
        library,
        eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'worker-media-1',
        gateway,
        product: 'opendesign',
        surface: 'cloud',
        pollIntervalMs: 1,
        tmpBaseDir: tmpRoot,
        generateThumbnailBuffer: async () => null,
        scheduleSavePendingRetry: async (params: {
          jobId: string;
          saveRetryCount: number;
          saveRetryCycle?: number;
          saveRetryToken?: string;
          delayMs: number;
        }) => {
          const bullJobId = buildSavePendingRetryJobId(
            params.jobId,
            params.saveRetryCycle ?? 1,
            params.saveRetryCount,
          );
          // Match BullMQ deterministic jobId deduplication in src/workers/worker.ts.
          if (!scheduled.has(bullJobId)) {
            scheduled.set(bullJobId, params);
          }
        },
      };

      // Initial attempt fails -> queues attempt 1.
      const initial = await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
      assert.equal(initial.state, 'requeued');
      assert.equal(scheduled.size, 1);
      const retry1Entry = scheduled.get(buildSavePendingRetryJobId(jobId, 1, 1))!;

      // Attempt 1 fails -> queues attempt 2.
      const attempt1 = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: retry1Entry.saveRetryCount,
        saveRetryCycle: retry1Entry.saveRetryCycle,
        saveRetryToken: retry1Entry.saveRetryToken,
      });
      assert.equal(attempt1.state, 'requeued');
      assert.deepEqual(
        [...scheduled.values()].map((s) => s.saveRetryCount),
        [1, 2],
      );
      const retry2Entry = scheduled.get(buildSavePendingRetryJobId(jobId, 1, 2))!;
      const pollsBeforeReplay = getPollCalls();

      // Replay stale attempt 1 delivery (both with token and without token) and a stale manual retry while attempt 2 is queued.
      const staleWithToken = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: retry1Entry.saveRetryCount,
        saveRetryCycle: retry1Entry.saveRetryCycle,
        saveRetryToken: retry1Entry.saveRetryToken,
      });
      const staleLegacy = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: 1,
      });
      const staleManual = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
      });
      assert.equal(staleWithToken.skipped, true);
      assert.equal(staleLegacy.skipped, true);
      assert.equal(staleManual.skipped, true);
      assert.equal(getPollCalls(), pollsBeforeReplay, 'stale deliveries must not poll upstream or execute');
      assert.deepEqual(
        [...scheduled.values()].map((s) => s.saveRetryCount),
        [1, 2],
        'stale deliveries must not produce duplicate schedule [1, 2, 2, 3]',
      );
      assert.equal(
        await getMetricValue('opengame_media_save_pending_retries_total', {
          attempt: '1',
          outcome: 'failed',
          product: 'opendesign',
          surface: 'cloud',
        }),
        1,
        'attempt 1 failure metric must not be double-counted on stale redelivery',
      );

      // Legitimate attempt 2 still runs and recovers cleanly!
      const attempt2 = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: retry2Entry.saveRetryCount,
        saveRetryCycle: retry2Entry.saveRetryCycle,
        saveRetryToken: retry2Entry.saveRetryToken,
      });
      assert.equal(attempt2.state, 'completed');
      assert.equal(jobRow.state, 'completed');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('accounts for retry metrics and preserves manual savePending recovery when pollTask returns failed status during retry_save_generation', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-poll-failed-status-'));
    try {
      const pngBytes = await buildTestPng();

      // 1) Non-retryable returned poll status='failed': preserves savePending=true, records retry failed + persist exhausted, and allows manual retry_save.
      {
        const jobId = randomUUID();
        const token1 = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'saving',
          remoteId: 'mit_poll_fail_1',
          savePending: true,
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'flux',
            prompt: 'poll failed status',
            attemptNo: 1,
            __savePendingRetryCount: 1,
            __savePendingRetryToken: token1,
          },
          resultJson: null,
          createdAt: new Date(),
        });
        let pollMode: 'failed' | 'succeeded' = 'failed';
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { throw new Error('must not re-submit'); },
          async pollTask() {
            if (pollMode === 'failed') {
              return {
                remoteTaskId: 'mit_poll_fail_1',
                status: 'failed',
                error: { code: 'UPSTREAM_ERR', message: 'Upstream returned failed status on poll', retryable: false },
              };
            }
            return {
              remoteTaskId: 'mit_poll_fail_1',
              status: 'succeeded',
              outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
            };
          },
          async downloadOutput(_ctx, output) {
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(output.inlineBytes!));
                controller.close();
              },
            });
          },
        };
        const scheduled: unknown[] = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (p: unknown) => {
            scheduled.push(p);
          },
        };

        await assert.rejects(
          () =>
            processMediaGenerateJob(deps, 'retry_save_generation', {
              jobId,
              workspaceId: WID_A,
              saveRetryCount: 1,
              saveRetryCycle: 1,
              saveRetryToken: token1,
            }),
          /Upstream returned failed status on poll/,
        );
        assert.equal(scheduled.length, 0);
        assert.equal(jobRow.state, 'failed');
        assert.equal(jobRow.failureStage, 'saving');
        assert.equal(jobRow.savePending, true, 'must preserve manual retry_save option on poll failed status');
        assert.equal(
          await getMetricValue('opengame_media_save_pending_retries_total', {
            attempt: '1',
            outcome: 'failed',
            product: 'opendesign',
            surface: 'cloud',
          }),
          1,
        );
        assert.equal(
          await getMetricValue('opengame_media_asset_persist_total', {
            outcome: 'failed_exhausted',
            failure_code: 'upstream_error',
            product: 'opendesign',
            surface: 'cloud',
            stability_module: 'multimodal',
          }),
          1,
        );
        assert.equal(
          await getMetricValue('opengame_media_save_pending_consecutive_failures', {
            product: 'opendesign',
            surface: 'cloud',
          }),
          1,
        );

        // Manual retry_save recovers once upstream poll returns succeeded again.
        pollMode = 'succeeded';
        jobRow.state = 'queued';
        jobRow.stage = 'saving';
        jobRow.terminalAt = null;
        const manualPayload: Record<string, unknown> = {
          ...(jobRow.inputPayload as Record<string, unknown>),
          attemptNo: 2,
          __savePendingRetryCount: 0,
        };
        delete manualPayload.__savePendingRetryToken;
        jobRow.inputPayload = manualPayload;
        const manual = await processMediaGenerateJob(deps, 'retry_save_generation', { jobId, workspaceId: WID_A });
        assert.equal(manual.state, 'completed');
        assert.equal(
          await getMetricValue('opengame_media_save_pending_consecutive_failures', {
            product: 'opendesign',
            surface: 'cloud',
          }),
          0,
        );
      }

      // 2) Retryable returned poll status='failed': schedules next background retry and records metrics properly.
      resetMetricsForTests();
      {
        const jobId = randomUUID();
        const token1 = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'saving',
          remoteId: 'mit_poll_fail_retryable',
          savePending: true,
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'flux',
            prompt: 'poll retryable failed status',
            attemptNo: 1,
            __savePendingRetryCount: 1,
            __savePendingRetryToken: token1,
          },
          resultJson: null,
          createdAt: new Date(),
        });
        let failPollOnce = true;
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { throw new Error('must not re-submit'); },
          async pollTask() {
            if (failPollOnce) {
              failPollOnce = false;
              return {
                remoteTaskId: 'mit_poll_fail_retryable',
                status: 'failed',
                error: { code: 'UPSTREAM_TRANSIENT', message: 'Transient poll status failure', retryable: true },
              };
            }
            return {
              remoteTaskId: 'mit_poll_fail_retryable',
              status: 'succeeded',
              outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
            };
          },
          async downloadOutput(_ctx, output) {
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(output.inlineBytes!));
                controller.close();
              },
            });
          },
        };
        const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (p: { saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }) => {
            scheduled.push(p);
          },
        };

        const retry1 = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: 1,
          saveRetryCycle: 1,
          saveRetryToken: token1,
        });
        assert.equal(retry1.state, 'requeued');
        assert.equal(retry1.saveRetryCount, 2);
        assert.equal(scheduled.length, 1);

        const retry2 = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[0].saveRetryCount,
          saveRetryCycle: scheduled[0].saveRetryCycle,
          saveRetryToken: scheduled[0].saveRetryToken,
        });
        assert.equal(retry2.state, 'completed');
        assert.equal(jobRow.state, 'completed');
        assert.equal(
          await getMetricValue('opengame_media_save_pending_retries_total', {
            attempt: '1',
            outcome: 'failed',
            product: 'opendesign',
            surface: 'cloud',
          }),
          1,
        );
        assert.equal(
          await getMetricValue('opengame_media_save_pending_retries_total', {
            attempt: '2',
            outcome: 'recovered',
            product: 'opendesign',
            surface: 'cloud',
          }),
          1,
        );
      }

      // 3) Returned poll status='failed' during user cancellation (state='cancelling'): resolves cancelled with zero failure metrics.
      resetMetricsForTests();
      {
        const jobId = randomUUID();
        const token1 = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'saving',
          remoteId: 'mit_poll_fail_cancel',
          savePending: true,
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'flux',
            prompt: 'poll failed cancel race',
            attemptNo: 1,
            __savePendingRetryCount: 1,
            __savePendingRetryToken: token1,
          },
          resultJson: null,
          createdAt: new Date(),
        });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { throw new Error('must not re-submit'); },
          async pollTask() {
            jobRow.state = 'cancelling';
            return {
              remoteTaskId: 'mit_poll_fail_cancel',
              status: 'failed',
              error: { code: 'UPSTREAM_ERR', message: 'Failed after cancel', retryable: false },
            };
          },
          async downloadOutput() {
            throw new Error('unused');
          },
        };
        const result = await processMediaGenerateJob(
          {
            db,
            storage: new InMemoryStorage(),
            library: new FakeLibraryFileStore(),
            eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'worker-media-1',
            gateway,
            product: 'opendesign',
            surface: 'cloud',
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            generateThumbnailBuffer: async () => null,
            scheduleSavePendingRetry: async () => {},
          },
          'retry_save_generation',
          { jobId, workspaceId: WID_A, saveRetryCount: 1, saveRetryCycle: 1, saveRetryToken: token1 },
        );
        assert.equal(result.state, 'cancelled');
        assert.equal(jobRow.state, 'cancelled');
        assert.equal(jobRow.savePending, false);
        assert.equal(
          await getMetricValue('opengame_media_asset_persist_total', {
            outcome: 'failed_exhausted',
            failure_code: 'upstream_error',
            product: 'opendesign',
            surface: 'cloud',
            stability_module: 'multimodal',
          }),
          undefined,
        );
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('cleans up uncommitted partial Shelf uploads when the second output fails on every attempt, without touching committed references', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-partial-cleanup-'));
    try {
      const pngBytes = await buildTestPng();

      // 1) Multi-output job: output #0 uploads to Shelf, output #1 fails on every attempt -> zero leaked files in Shelf.
      {
        const jobId = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'queued',
          remoteId: null,
          savePending: false,
          inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'two outputs partial fail' },
          resultJson: null,
          createdAt: new Date(),
        });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { return { remoteTaskId: 'mit_two_outputs_1' }; },
          async pollTask() {
            return {
              remoteTaskId: 'mit_two_outputs_1',
              status: 'succeeded',
              outputs: [
                { inlineBytes: pngBytes, mimeType: 'image/png' },
                { inlineBytes: pngBytes, mimeType: 'image/png' },
              ],
            };
          },
          async downloadOutput(_ctx, output) {
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(output.inlineBytes!));
                controller.close();
              },
            });
          },
        };
        const library = new FakeLibraryFileStore();
        const v1 = deterministicUuid(`${jobId}:version:1`);
        const origPut = library.put.bind(library);
        library.put = async (input) => {
          if (input.versionId === v1) {
            throw new Error('Shelf 503 on second output');
          }
          return origPut(input);
        };
        const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library,
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (p: { saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }) => {
            scheduled.push(p);
          },
        };

        await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
        assert.equal(library.files.size, 0, 'output #0 partial Shelf file must be cleaned up after initial failure');

        for (let idx = 0; idx < 2; idx += 1) {
          await processMediaGenerateJob(deps, 'retry_save_generation', {
            jobId,
            workspaceId: WID_A,
            saveRetryCount: scheduled[idx].saveRetryCount,
            saveRetryCycle: scheduled[idx].saveRetryCycle,
            saveRetryToken: scheduled[idx].saveRetryToken,
          });
          assert.equal(library.files.size, 0, `output #0 partial Shelf file must not leak after retry #${idx + 1}`);
        }

        await assert.rejects(
          () =>
            processMediaGenerateJob(deps, 'retry_save_generation', {
              jobId,
              workspaceId: WID_A,
              saveRetryCount: scheduled[2].saveRetryCount,
              saveRetryCycle: scheduled[2].saveRetryCycle,
              saveRetryToken: scheduled[2].saveRetryToken,
            }),
          /Shelf 503 on second output/,
        );
        assert.equal(jobRow.state, 'failed');
        assert.equal(jobRow.savePending, true);
        assert.equal(library.files.size, 0, 'zero uncommitted partial Shelf files may remain after retry exhaustion');
        assert.ok(library.trace.some((entry) => entry.startsWith('remove:')), 'expected library.remove to clean partial uploads');
      }

      // 2) Committed-reference guard: if PG asset_versions already references output #0, cleanup must NOT delete it from Shelf.
      {
        const jobId = randomUUID();
        const v0 = deterministicUuid(`${jobId}:version:0`);
        const v1 = deterministicUuid(`${jobId}:version:1`);
        const a0 = deterministicUuid(`${jobId}:asset:0`);
        const { db, insertedVersions } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'queued',
          remoteId: null,
          savePending: false,
          inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'committed ref guard' },
          resultJson: null,
          createdAt: new Date(),
        });
        // Simulate another worker having already committed output #0 in PG asset_versions.
        insertedVersions.push({
          id: v0,
          workspaceId: WID_A,
          assetId: a0,
          shelfProjectId: FAKE_LIBRARY_PROJECT,
          shelfPath: `${a0}/${v0}/media.png`,
        });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { return { remoteTaskId: 'mit_committed_ref_1' }; },
          async pollTask() {
            return {
              remoteTaskId: 'mit_committed_ref_1',
              status: 'succeeded',
              outputs: [
                { inlineBytes: pngBytes, mimeType: 'image/png' },
                { inlineBytes: pngBytes, mimeType: 'image/png' },
              ],
            };
          },
          async downloadOutput(_ctx, output) {
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(output.inlineBytes!));
                controller.close();
              },
            });
          },
        };
        const library = new FakeLibraryFileStore();
        const origPut = library.put.bind(library);
        library.put = async (input) => {
          if (input.versionId === v1) {
            throw new Error('Shelf 503 on second output');
          }
          return origPut(input);
        };

        await processMediaGenerateJob(
          {
            db,
            storage: new InMemoryStorage(),
            library,
            eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'worker-media-1',
            gateway,
            product: 'opendesign',
            surface: 'cloud',
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            generateThumbnailBuffer: async () => null,
            scheduleSavePendingRetry: async () => {},
          },
          'generate_media',
          { jobId, workspaceId: WID_A },
        );

        assert.equal(library.files.size, 1, 'committed Shelf file referenced by asset_versions must NOT be removed');
        assert.equal(
          library.trace.some((entry) => entry.startsWith('remove:')),
          false,
          'library.remove must not be called for a committed asset_version',
        );
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('guarantees savePending retry delivery on lost-reply + failed verification read and self-heals crash-after-commit-before-enqueue', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-delivery-guarantee-'));
    try {
      const pngBytes = await buildTestPng();

      // 1) Lost reply + failed verification read when the requeue UPDATE actually committed:
      // worker still enqueues deterministic retry delivery and leaves the committed queued row intact.
      {
        const jobId = randomUUID();
        let lostReplyOnce = true;
        let failVerifySelectOnce = true;
        const { db, jobRow } = createStatefulJobDb(
          {
            id: jobId,
            workspaceId: WID_A,
            projectId: null,
            kind: 'media_generate',
            state: 'queued',
            stage: 'queued',
            remoteId: null,
            savePending: false,
            inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'lost reply + verify fail' },
            resultJson: null,
            createdAt: new Date(),
          },
          {
            onJobUpdate(patch, _row, matched) {
              if (matched && patch.state === 'queued' && patch.stage === 'saving' && lostReplyOnce) {
                lostReplyOnce = false;
                throw new Error('ECONNRESET: PG reply lost after COMMIT');
              }
            },
            onJobSelect() {
              if (!lostReplyOnce && failVerifySelectOnce) {
                failVerifySelectOnce = false;
                throw new Error('ETIMEDOUT: verification SELECT also failed');
              }
            },
          },
        );
        const { gateway, getSubmitCalls } = createTrackingGateway(pngBytes, 'mit_lost_verify_1');
        const library = new FakeLibraryFileStore();
        let failFirstPut = true;
        const origPut = library.put.bind(library);
        library.put = async (input) => {
          if (failFirstPut) {
            failFirstPut = false;
            throw new Error('Transient Shelf 503');
          }
          return origPut(input);
        };
        const scheduled: Array<{
          bullJobId: string;
          saveRetryCount: number;
          saveRetryCycle?: number;
          saveRetryToken?: string;
        }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library,
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (params: {
            jobId: string;
            saveRetryCount: number;
            saveRetryCycle?: number;
            saveRetryToken?: string;
          }) => {
            scheduled.push({
              bullJobId: buildSavePendingRetryJobId(params.jobId, params.saveRetryCycle ?? 1, params.saveRetryCount),
              saveRetryCount: params.saveRetryCount,
              saveRetryCycle: params.saveRetryCycle,
              saveRetryToken: params.saveRetryToken,
            });
          },
        };

        await assert.rejects(
          () => processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A }),
          /Transient Shelf 503/,
        );
        assert.equal(jobRow.state, 'queued', 'committed queued retry row must remain queued, not clobbered');
        assert.equal(jobRow.claimToken, null);
        assert.equal(jobRow.savePending, true);
        assert.equal(scheduled.length, 1, 'must enqueue deterministic retry even when verification read fails');
        assert.equal(scheduled[0].bullJobId, buildSavePendingRetryJobId(jobId, 1, 1));
        assert.equal(scheduled[0].saveRetryCount, 1);

        // The deterministically enqueued retry claims the queued row and finishes saving without re-submitting.
        const recovered = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[0].saveRetryCount,
          saveRetryCycle: scheduled[0].saveRetryCycle,
          saveRetryToken: scheduled[0].saveRetryToken,
        });
        assert.equal(recovered.state, 'completed');
        assert.equal(jobRow.state, 'completed');
        assert.equal(getSubmitCalls(), 1, 'upstream generation must never be re-submitted');
      }

      // 2) Lost reply + failed verification read when the requeue UPDATE actually rolled back:
      // terminal fallback transitions running -> failed (savePending=true) and speculative BullMQ job skips safely.
      {
        const jobId = randomUUID();
        let rolledBackOnce = true;
        let failVerifySelectOnce = true;
        const { db, jobRow } = createStatefulJobDb(
          {
            id: jobId,
            workspaceId: WID_A,
            projectId: null,
            kind: 'media_generate',
            state: 'queued',
            stage: 'queued',
            remoteId: null,
            savePending: false,
            inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'rollback + verify fail' },
            resultJson: null,
            createdAt: new Date(),
          },
          {
            onJobUpdate(patch, row, matched) {
              if (matched && patch.state === 'queued' && patch.stage === 'saving' && rolledBackOnce) {
                rolledBackOnce = false;
                // Simulate DB rollback by restoring the running row before throwing.
                row.state = 'running';
                row.stage = 'saving';
                row.claimToken = (patch.inputPayload as Record<string, unknown>).__savePendingRetryToken;
                const rolledInput: Record<string, unknown> = {
                  ...(patch.inputPayload as Record<string, unknown>),
                  __savePendingRetryCount: 0,
                };
                delete rolledInput.__savePendingRetryToken;
                row.inputPayload = rolledInput;
                throw new Error('PG serialization failure (rolled back)');
              }
            },
            onJobSelect() {
              if (!rolledBackOnce && failVerifySelectOnce) {
                failVerifySelectOnce = false;
                throw new Error('ETIMEDOUT: verification SELECT also failed');
              }
            },
          },
        );
        const { gateway, getPollCalls } = createTrackingGateway(pngBytes, 'mit_rollback_verify_1');
        const library = new FakeLibraryFileStore();
        library.put = async () => {
          throw new Error('Transient Shelf 503');
        };
        const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library,
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (params: {
            saveRetryCount: number;
            saveRetryCycle?: number;
            saveRetryToken?: string;
          }) => {
            scheduled.push(params);
          },
        };

        await assert.rejects(
          () => processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A }),
          /Transient Shelf 503/,
        );
        assert.equal(jobRow.state, 'failed', 'rolled-back requeue must transition to recoverable failed state');
        assert.equal(jobRow.savePending, true);
        assert.equal(scheduled.length, 1);

        const pollsBefore = getPollCalls();
        const speculative = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[0].saveRetryCount,
          saveRetryCycle: scheduled[0].saveRetryCycle,
          saveRetryToken: scheduled[0].saveRetryToken,
        });
        assert.equal(speculative.skipped, true, 'speculative BullMQ retry must skip safely when DB rolled back to failed');
        assert.equal(getPollCalls(), pollsBefore);
      }

      // 3) Crash-after-commit-before-enqueue:
      // (a) Redelivered attempt 1 sees persisted queued attempt 2 in DB -> re-enqueues missing attempt 2 -> recovers.
      {
        const jobId = randomUUID();
        const token1 = randomUUID();
        const token2 = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'saving',
          remoteId: 'mit_crash_after_commit_2',
          savePending: true,
          claimToken: null,
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'flux',
            prompt: 'crash after commit before enqueue (retry)',
            attemptNo: 1,
            __savePendingRetryCount: 2,
            __savePendingRetryToken: token2,
          },
          resultJson: null,
          createdAt: new Date(),
        });
        const { gateway, getSubmitCalls, getPollCalls } = createTrackingGateway(pngBytes, 'mit_crash_after_commit_2');
        const scheduled: Array<{
          bullJobId: string;
          saveRetryCount: number;
          saveRetryCycle?: number;
          saveRetryToken?: string;
        }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (params: {
            jobId: string;
            saveRetryCount: number;
            saveRetryCycle?: number;
            saveRetryToken?: string;
          }) => {
            scheduled.push({
              bullJobId: buildSavePendingRetryJobId(params.jobId, params.saveRetryCycle ?? 1, params.saveRetryCount),
              saveRetryCount: params.saveRetryCount,
              saveRetryCycle: params.saveRetryCycle,
              saveRetryToken: params.saveRetryToken,
            });
          },
        };

        // BullMQ redelivers attempt 1 after the worker crashed right after committing attempt 2 to PG.
        const redelivered = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: 1,
          saveRetryCycle: 1,
          saveRetryToken: token1,
        });
        assert.equal(redelivered.skipped, true);
        assert.equal(getPollCalls(), 0, 'skipped redelivery must not execute attempt 1');
        assert.equal(scheduled.length, 1, 'skipped redelivery must enqueue missing persisted attempt 2');
        assert.equal(scheduled[0].bullJobId, buildSavePendingRetryJobId(jobId, 1, 2));
        assert.equal(scheduled[0].saveRetryCount, 2);
        assert.equal(scheduled[0].saveRetryToken, token2);

        const healed = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[0].saveRetryCount,
          saveRetryCycle: scheduled[0].saveRetryCycle,
          saveRetryToken: scheduled[0].saveRetryToken,
        });
        assert.equal(healed.state, 'completed');
        assert.equal(jobRow.state, 'completed');
        assert.equal(getSubmitCalls(), 0);
      }

      // (b) Redelivered initial generate_media sees persisted queued attempt 1 -> does not steal it, enqueues attempt 1 -> recovers.
      {
        const jobId = randomUUID();
        const token1 = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'saving',
          remoteId: 'mit_crash_after_commit_1',
          savePending: true,
          claimToken: null,
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'flux',
            prompt: 'crash after commit before enqueue (initial)',
            attemptNo: 1,
            __savePendingRetryCount: 1,
            __savePendingRetryToken: token1,
          },
          resultJson: null,
          createdAt: new Date(),
        });
        const { gateway, getSubmitCalls, getPollCalls } = createTrackingGateway(pngBytes, 'mit_crash_after_commit_1');
        const scheduled: Array<{
          bullJobId: string;
          saveRetryCount: number;
          saveRetryCycle?: number;
          saveRetryToken?: string;
        }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (params: {
            jobId: string;
            saveRetryCount: number;
            saveRetryCycle?: number;
            saveRetryToken?: string;
          }) => {
            scheduled.push({
              bullJobId: buildSavePendingRetryJobId(params.jobId, params.saveRetryCycle ?? 1, params.saveRetryCount),
              saveRetryCount: params.saveRetryCount,
              saveRetryCycle: params.saveRetryCycle,
              saveRetryToken: params.saveRetryToken,
            });
          },
        };

        const redeliveredInitial = await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
        assert.equal(redeliveredInitial.skipped, true);
        assert.equal(getPollCalls(), 0);
        assert.equal(scheduled.length, 1);
        assert.equal(scheduled[0].bullJobId, buildSavePendingRetryJobId(jobId, 1, 1));
        assert.equal(scheduled[0].saveRetryToken, token1);

        const healed = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[0].saveRetryCount,
          saveRetryCycle: scheduled[0].saveRetryCycle,
          saveRetryToken: scheduled[0].saveRetryToken,
        });
        assert.equal(healed.state, 'completed');
        assert.equal(jobRow.state, 'completed');
        assert.equal(getSubmitCalls(), 0);
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('uses fresh Shelf put/delete request IDs across retries so receipt replay and revision pruning never break reads and exhausted retries leave zero orphans', async () => {
    resetMetricsForTests();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-save-shelf-receipt-replay-'));
    try {
      const pngBytes = await buildTestPng();

      /**
       * Realistic Shelf client stub that replays prior commit receipts on duplicate `requestId`
       * (without recreating deleted files), tracks per-revision snapshots, and throws ShelfError
       * `not_found` for pruned revisions so `readRecordedShelfFile` falls back to HEAD.
       */
      function createReceiptReplayingShelf(options: { failCommitWhen?: (path: string) => boolean } = {}) {
        const blobs = new Map<string, Buffer>();
        const receipts = new Map<
          string,
          { revision: string; files: Array<{ path: string; etag: string; size: number }> }
        >();
        const headFiles = new Map<string, { body: Buffer; etag: string }>();
        const snapshots = new Map<string, Map<string, { body: Buffer; etag: string }>>();
        const prunedRevisions = new Set<string>();
        const commitRequestIds: string[] = [];
        let revSeq = 0;
        let currentRevision = 'rev-0';

        const readStreamToBuffer = async (body: Uint8Array | string | ReadableStream<Uint8Array>): Promise<Buffer> => {
          if (typeof body === 'string') return Buffer.from(body);
          if (body instanceof Uint8Array) return Buffer.from(body);
          const chunks: Uint8Array[] = [];
          const reader = body.getReader();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              chunks.push(value);
            }
          } finally {
            reader.releaseLock();
          }
          return Buffer.concat(chunks);
        };

        const client = {
          async headBlob(input: { sha256: string }) {
            return blobs.has(input.sha256);
          },
          async uploadBlob(input: { sha256: string; body: Uint8Array | string | ReadableStream<Uint8Array> }) {
            blobs.set(input.sha256, await readStreamToBuffer(input.body));
          },
          async commit(input: {
            projectId: string;
            requestId: string;
            puts?: Array<{ path: string; body: Uint8Array; contentType?: string }>;
            wirePuts?: Array<{ path: string; blobSha256: string; contentType?: string }>;
            deletes?: string[];
          }) {
            commitRequestIds.push(input.requestId);
            const existing = receipts.get(input.requestId);
            if (existing) {
              // Exact Shelf idempotency behavior: replay original receipt without mutating HEAD.
              return existing;
            }
            for (const p of input.wirePuts ?? []) {
              if (options.failCommitWhen?.(p.path)) {
                throw new ShelfError('unavailable', 'Transient Shelf 503 on second output', { status: 503 });
              }
            }
            for (const p of input.puts ?? []) {
              if (options.failCommitWhen?.(p.path)) {
                throw new ShelfError('unavailable', 'Transient Shelf 503 on second output', { status: 503 });
              }
            }
            const committedFiles: Array<{ path: string; etag: string; size: number }> = [];
            for (const wp of input.wirePuts ?? []) {
              const body = blobs.get(wp.blobSha256);
              if (!body) throw new ShelfError('not_found', 'blob missing', { status: 404 });
              const etag = `"sha256:${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
              headFiles.set(wp.path, { body: Buffer.from(body), etag });
              committedFiles.push({ path: wp.path, etag, size: body.byteLength });
            }
            for (const p of input.puts ?? []) {
              const body = Buffer.from(p.body);
              const etag = `"sha256:${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
              headFiles.set(p.path, { body, etag });
              committedFiles.push({ path: p.path, etag, size: body.byteLength });
            }
            for (const delPath of input.deletes ?? []) {
              headFiles.delete(delPath);
            }
            currentRevision = `rev-${++revSeq}`;
            snapshots.set(currentRevision, new Map(headFiles));
            const receipt = { revision: currentRevision, files: committedFiles };
            receipts.set(input.requestId, receipt);
            return receipt;
          },
          async read(input: { projectId: string; path: string; revision?: string; range?: string }) {
            if (input.revision && prunedRevisions.has(input.revision)) {
              throw new ShelfError('not_found', 'revision not found', { status: 404 });
            }
            const table = input.revision ? snapshots.get(input.revision) : headFiles;
            const entry = table?.get(input.path);
            if (!entry) {
              throw new ShelfError('not_found', 'file not found', { status: 404 });
            }
            const match = /^bytes=(\d+)-(\d+)$/.exec(input.range ?? '');
            const slice = match ? entry.body.subarray(Number(match[1]), Number(match[2]) + 1) : entry.body;
            return {
              status: 'ok' as const,
              body: slice,
              revision: input.revision ?? currentRevision,
              etag: entry.etag,
            };
          },
        } as unknown as ShelfClient;

        return {
          client,
          headFiles,
          snapshots,
          prunedRevisions,
          commitRequestIds,
        };
      }

      // 1) Fail-once second output with real ShelfLibraryFileStore + receipt replay + revision pruning:
      // output 0 must be recreated on retry with a fresh requestId and remain readable after pruning earlier revisions.
      {
        const jobId = randomUUID();
        const v0 = deterministicUuid(`${jobId}:version:0`);
        const v1 = deterministicUuid(`${jobId}:version:1`);
        const { db, jobRow, insertedVersions } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'queued',
          remoteId: null,
          savePending: false,
          inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'fail-once second output' },
          resultJson: null,
          createdAt: new Date(),
        });
        let failSecondOutputOnce = true;
        const shelf = createReceiptReplayingShelf({
          failCommitWhen(filePath) {
            if (filePath.includes(v1) && failSecondOutputOnce) {
              failSecondOutputOnce = false;
              return true;
            }
            return false;
          },
        });
        const library = new ShelfLibraryFileStore({ db, client: () => shelf.client });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { return { remoteTaskId: 'mit_shelf_replay_1' }; },
          async pollTask() {
            return {
              remoteTaskId: 'mit_shelf_replay_1',
              status: 'succeeded',
              outputs: [
                { inlineBytes: pngBytes, mimeType: 'image/png' },
                { inlineBytes: pngBytes, mimeType: 'image/png' },
              ],
            };
          },
          async downloadOutput(_ctx, output) {
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(output.inlineBytes!));
                controller.close();
              },
            });
          },
        };
        const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library,
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (p: { saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }) => {
            scheduled.push(p);
          },
        };

        // Initial attempt uploads output 0 (rev-1), fails on output 1, and cleans up output 0 (rev-2).
        const run1 = await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
        assert.equal(run1.state, 'requeued');
        assert.equal(shelf.headFiles.size, 0, 'output 0 partial upload must be cleaned up before requeue');

        // Retry #1 succeeds using fresh put requestIds (no stale receipt replay!).
        const run2 = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[0].saveRetryCount,
          saveRetryCycle: scheduled[0].saveRetryCycle,
          saveRetryToken: scheduled[0].saveRetryToken,
        });
        assert.equal(run2.state, 'completed');
        assert.equal(jobRow.state, 'completed');
        assert.equal(shelf.headFiles.size, 2, 'both outputs must exist in Shelf HEAD after retry completes');

        // Verify distinct put requestIds were sent for output 0 across attempts.
        const v0PutIds = shelf.commitRequestIds.filter((id) => id.startsWith(`og-library-put:${v0}:`));
        assert.equal(new Set(v0PutIds).size, 2, 'retry must use a fresh Shelf put requestId for output 0');

        // Prune the original revisions (rev-1, rev-2, and even output 0's recorded rev-3) and read via ShelfLibraryFileStore.
        const committedV0 = insertedVersions.find((row) => row.id === v0)!;
        const committedV1 = insertedVersions.find((row) => row.id === v1)!;
        assert.ok(committedV0 && committedV1);
        shelf.prunedRevisions.add('rev-1');
        shelf.prunedRevisions.add('rev-2');
        shelf.prunedRevisions.add(String(committedV0.shelfRevision));

        const loc0 = versionLocation(committedV0 as unknown as Parameters<typeof versionLocation>[0])!;
        const loc1 = versionLocation(committedV1 as unknown as Parameters<typeof versionLocation>[0])!;
        assert.ok(loc0 && loc1);
        const bytes0 = await readLibraryBuffer(library, loc0);
        const bytes1 = await readLibraryBuffer(library, loc1);
        assert.ok(bytes0.equals(pngBytes), 'output 0 must still be readable after original revisions are pruned');
        assert.ok(bytes1.equals(pngBytes), 'output 1 must be readable');
      }

      // 2) Fail-every-attempt on output 1 leaves 0 orphan files in Shelf HEAD (even with delete receipt replay),
      // and subsequent manual retry_save still recreates output 0 and reads cleanly after revision pruning.
      {
        const jobId = randomUUID();
        const v0 = deterministicUuid(`${jobId}:version:0`);
        const v1 = deterministicUuid(`${jobId}:version:1`);
        const { db, jobRow, insertedVersions } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'queued',
          remoteId: null,
          savePending: false,
          inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'fail every attempt then manual' },
          resultJson: null,
          createdAt: new Date(),
        });
        let blockSecondOutput = true;
        const shelf = createReceiptReplayingShelf({
          failCommitWhen(filePath) {
            return blockSecondOutput && filePath.includes(v1);
          },
        });
        const library = new ShelfLibraryFileStore({ db, client: () => shelf.client });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { return { remoteTaskId: 'mit_shelf_replay_2' }; },
          async pollTask() {
            return {
              remoteTaskId: 'mit_shelf_replay_2',
              status: 'succeeded',
              outputs: [
                { inlineBytes: pngBytes, mimeType: 'image/png' },
                { inlineBytes: pngBytes, mimeType: 'image/png' },
              ],
            };
          },
          async downloadOutput(_ctx, output) {
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(output.inlineBytes!));
                controller.close();
              },
            });
          },
        };
        const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }> = [];
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library,
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async (p: { saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }) => {
            scheduled.push(p);
          },
        };

        await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
        assert.equal(shelf.headFiles.size, 0);
        for (let idx = 0; idx < 2; idx += 1) {
          await processMediaGenerateJob(deps, 'retry_save_generation', {
            jobId,
            workspaceId: WID_A,
            saveRetryCount: scheduled[idx].saveRetryCount,
            saveRetryCycle: scheduled[idx].saveRetryCycle,
            saveRetryToken: scheduled[idx].saveRetryToken,
          });
          assert.equal(shelf.headFiles.size, 0, `zero orphan files in Shelf HEAD after retry #${idx + 1}`);
        }
        await assert.rejects(
          () =>
            processMediaGenerateJob(deps, 'retry_save_generation', {
              jobId,
              workspaceId: WID_A,
              saveRetryCount: scheduled[2].saveRetryCount,
              saveRetryCycle: scheduled[2].saveRetryCycle,
              saveRetryToken: scheduled[2].saveRetryToken,
            }),
          /Library files are temporarily unavailable|Transient Shelf 503/,
        );
        assert.equal(jobRow.state, 'failed');
        assert.equal(jobRow.savePending, true);
        assert.equal(shelf.headFiles.size, 0, 'zero orphan files in Shelf HEAD after retry exhaustion');

        // Manual retry_save recovers once output 1 succeeds, and reading output 0 succeeds after pruning all old revisions.
        blockSecondOutput = false;
        jobRow.state = 'queued';
        jobRow.stage = 'saving';
        jobRow.claimToken = null;
        jobRow.terminalAt = null;
        const manualPayload: Record<string, unknown> = {
          ...(jobRow.inputPayload as Record<string, unknown>),
          attemptNo: 2,
          __savePendingRetryCount: 0,
        };
        delete manualPayload.__savePendingRetryToken;
        jobRow.inputPayload = manualPayload;

        const manualResult = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
        });
        assert.equal(manualResult.state, 'completed');
        assert.equal(shelf.headFiles.size, 2);

        for (const rev of shelf.snapshots.keys()) {
          shelf.prunedRevisions.add(rev);
        }
        const committedV0 = insertedVersions.find((row) => row.id === v0)!;
        const loc0 = versionLocation(committedV0 as unknown as Parameters<typeof versionLocation>[0])!;
        const bytes0 = await readLibraryBuffer(library, loc0);
        assert.ok(bytes0.equals(pngBytes), 'manual retry_save output 0 must be readable after all historical revisions are pruned');
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('moves exact pending retry attempt to failed for manual retry_save when crash-recovery enqueue fails once', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'worker-media-8245-recovery-enqueue-fail-'));
    try {
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 1 } },
      }).png().toBuffer();

      const authCtx = {
        userId: UID_A,
        workspaceId: WID_A,
        role: 'owner' as const,
        authMethod: 'session_cookie' as const,
        authMode: 'dev' as const,
        scopes: [...PAT_SCOPES],
      };

      // Case 1: Attempt 1 committed attempt 2 to PG and exited before enqueue; recovery enqueue fails once.
      // Exact pending attempt 2 moves to state='failed', savePending=true so manual retry_save accepts (200, not 409) and succeeds.
      {
        const jobId = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'saving',
          remoteId: 'mit_recovery_enqueue_fail_1',
          savePending: true,
          claimToken: null,
          workerId: null,
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'flux',
            prompt: 'recovery enqueue fails once',
            attemptNo: 1,
            __savePendingRetryCount: 2,
            __savePendingRetryToken: 'claim-attempt-1',
          },
          resultJson: null,
          createdAt: new Date(),
        });

        const library = new FakeLibraryFileStore();
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { return { remoteAssetId: 'ref-1' }; },
          async submitTask() { throw new Error('must not re-submit generation'); },
          async pollTask() {
            return {
              remoteTaskId: 'mit_recovery_enqueue_fail_1',
              status: 'succeeded',
              outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
            };
          },
          async downloadOutput(_ctx, output) {
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(output.inlineBytes!));
                controller.close();
              },
            });
          },
        };

        const published: Array<Record<string, unknown>> = [];
        let failRecoveryEnqueue = true;
        const deps = {
          db,
          storage: new InMemoryStorage(),
          library,
          eventBus: {
            publish: async (_ch: string, payload: unknown) => {
              published.push(payload as Record<string, unknown>);
              return 1;
            },
            subscribe: async () => async () => {},
          },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async () => {
            if (failRecoveryEnqueue) {
              failRecoveryEnqueue = false;
              throw new Error('Redis recovery enqueue unavailable');
            }
          },
        };

        // Old attempt 1 delivery is skipped, recovery enqueue fails once -> exact pending attempt moves to failed + savePending=true.
        const skippedRes = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: 1,
          saveRetryCycle: 1,
          saveRetryToken: 'claim-attempt-0',
        });
        assert.deepEqual(skippedRes, { skipped: true, jobId });
        assert.equal(jobRow.state, 'failed', 'wedged queued retry must move to failed when recovery enqueue fails');
        assert.equal(jobRow.failureStage, 'saving');
        assert.equal(jobRow.savePending, true);
        assert.equal(jobRow.errorCode, 'RETRY_ENQUEUE_FAILED');
        assert.equal(jobRow.claimToken, null);
        assert.ok(published.some((e) => e.state === 'failed' && e.errorCode === 'RETRY_ENQUEUE_FAILED'));

        // Manual retry_save immediately succeeds (200, NOT 409) and completes saving without re-submitting generation.
        const manualEnqueued: Array<{ name: string; payload: Record<string, unknown> }> = [];
        const retryRes = await retrySaveWorkspaceMediaJob(
          {
            db,
            queues: {
              enqueueMediaGenerate: (async (jobName: string, payload: unknown) => {
                manualEnqueued.push({ name: jobName, payload: payload as Record<string, unknown> });
                return { id: 'manual-job-1' };
              }) as unknown as Parameters<typeof retrySaveWorkspaceMediaJob>[0]['queues']['enqueueMediaGenerate'],
            },
            eventBus: { publish: async () => 1 },
            assertOAuthProjectAccess: async () => {},
          },
          authCtx,
          jobId,
          'manual-retry-req-1',
        );
        assert.ok(retryRes.job, 'manual retry_save must accept the failed savePending job');
        assert.equal(manualEnqueued.length, 1);
        assert.equal(jobRow.state, 'queued');

        const manualRun = await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
        });
        assert.equal(manualRun.state, 'completed');
        assert.equal(jobRow.state, 'completed');
        assert.equal(library.files.size, 1);
      }

      // Case 2: If another worker already claimed attempt 2 while recovery enqueue failed, scoped fallback must NOT clobber it.
      {
        const jobId = randomUUID();
        const { db, jobRow } = createStatefulJobDb({
          id: jobId,
          workspaceId: WID_A,
          projectId: null,
          kind: 'media_generate',
          state: 'queued',
          stage: 'saving',
          remoteId: 'mit_recovery_enqueue_fail_2',
          savePending: true,
          claimToken: null,
          workerId: null,
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'flux',
            prompt: 'concurrent claim during failed recovery enqueue',
            attemptNo: 1,
            __savePendingRetryCount: 2,
            __savePendingRetryToken: 'claim-attempt-1',
          },
          resultJson: null,
          createdAt: new Date(),
        });

        const deps = {
          db,
          storage: new InMemoryStorage(),
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway: {
            providerId: 'opendesign' as const,
            async listMediaModels() { return []; },
            async uploadReference() { return { remoteAssetId: 'ref-1' }; },
            async submitTask() { throw new Error('unused'); },
            async pollTask() { throw new Error('unused'); },
            async downloadOutput() { throw new Error('unused'); },
          },
          product: 'opendesign',
          surface: 'cloud',
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          generateThumbnailBuffer: async () => null,
          scheduleSavePendingRetry: async () => {
            // Simulate another worker claiming attempt 2 before the enqueue error triggers fallback UPDATE.
            jobRow.state = 'running';
            jobRow.claimToken = 'active-worker-2';
            throw new Error('Redis timeout after peer claim');
          },
        };

        await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: 1,
          saveRetryCycle: 1,
          saveRetryToken: 'claim-attempt-0',
        });
        assert.equal(jobRow.state, 'running', 'scoped fallback must not overwrite an already-claimed attempt 2');
        assert.equal(jobRow.claimToken, 'active-worker-2');
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('finishes partial Shelf cleanup before transitioning exhausted retries to failed so manual retry_save cannot race with late delete', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'worker-media-8245-cleanup-before-failed-'));
    try {
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 10, g: 180, b: 90, alpha: 1 } },
      }).png().toBuffer();

      const jobId = randomUUID();
      const v0 = deterministicUuid(`${jobId}:version:0`);
      const v1 = deterministicUuid(`${jobId}:version:1`);
      const { db, jobRow } = createStatefulJobDb({
        id: jobId,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'queued',
        stage: 'queued',
        remoteId: null,
        savePending: false,
        inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'flux', prompt: 'pause cleanup on exhaustion' },
        resultJson: null,
        createdAt: new Date(),
      });

      const authCtx = {
        userId: UID_A,
        workspaceId: WID_A,
        role: 'owner' as const,
        authMethod: 'session_cookie' as const,
        authMode: 'dev' as const,
        scopes: [...PAT_SCOPES],
      };
      const baseLibrary = new FakeLibraryFileStore();
      let blockSecondOutput = true;
      let pauseNextRemove = false;
      const removeStarted = Promise.withResolvers<void>();
      const allowRemoveFinish = Promise.withResolvers<void>();
      const statesObservedDuringRemove: string[] = [];
      let totalRemoveCalls = 0;

      const library: typeof baseLibrary = Object.assign(Object.create(Object.getPrototypeOf(baseLibrary)), baseLibrary, {
        put: async (input: Parameters<typeof baseLibrary.put>[0]) => {
          if (blockSecondOutput && input.versionId === v1) {
            throw new ShelfError('unavailable', 'Transient Shelf 503 on second output', { status: 503 });
          }
          return baseLibrary.put(input);
        },
        remove: async (
          workspaceIdArg: string,
          location: { projectId: string; path: string; revision: string },
        ) => {
          totalRemoveCalls += 1;
          statesObservedDuringRemove.push(String(jobRow.state));
          if (pauseNextRemove) {
            pauseNextRemove = false;
            removeStarted.resolve();
            await allowRemoveFinish.promise;
          }
          return baseLibrary.remove(workspaceIdArg, location);
        },
      });

      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { return { remoteAssetId: 'ref-1' }; },
        async submitTask() { return { remoteTaskId: 'mit_cleanup_race_1' }; },
        async pollTask() {
          return {
            remoteTaskId: 'mit_cleanup_race_1',
            status: 'succeeded',
            outputs: [
              { inlineBytes: pngBytes, mimeType: 'image/png' },
              { inlineBytes: pngBytes, mimeType: 'image/png' },
            ],
          };
        },
        async downloadOutput(_ctx, output) {
          return new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(output.inlineBytes!));
              controller.close();
            },
          });
        },
      };

      const scheduled: Array<{ saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }> = [];
      const deps = {
        db,
        storage: new InMemoryStorage(),
        library,
        eventBus: { publish: async () => 0, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'worker-media-1',
        gateway,
        product: 'opendesign',
        surface: 'cloud',
        pollIntervalMs: 1,
        tmpBaseDir: tmpRoot,
        generateThumbnailBuffer: async () => null,
        scheduleSavePendingRetry: async (p: { saveRetryCount: number; saveRetryCycle?: number; saveRetryToken?: string }) => {
          scheduled.push(p);
        },
      };

      // Initial + retries #1 and #2 fail on output 1 and requeue cleanly.
      await processMediaGenerateJob(deps, 'generate_media', { jobId, workspaceId: WID_A });
      for (let idx = 0; idx < 2; idx += 1) {
        await processMediaGenerateJob(deps, 'retry_save_generation', {
          jobId,
          workspaceId: WID_A,
          saveRetryCount: scheduled[idx].saveRetryCount,
          saveRetryCycle: scheduled[idx].saveRetryCycle,
          saveRetryToken: scheduled[idx].saveRetryToken,
        });
      }

      // On retry #3 (exhaustion), pause cleanup right after the asset_versions check.
      pauseNextRemove = true;
      const exhaustedPromise = processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
        saveRetryCount: scheduled[2].saveRetryCount,
        saveRetryCycle: scheduled[2].saveRetryCycle,
        saveRetryToken: scheduled[2].saveRetryToken,
      });
      await removeStarted.promise;

      // While cleanup is paused, job must STILL be 'running' and manual retry_save MUST be rejected with 409.
      assert.equal(jobRow.state, 'running', 'job must stay running until partial Shelf cleanup finishes');
      await assert.rejects(
        () =>
          retrySaveWorkspaceMediaJob(
            {
              db,
              queues: { enqueueMediaGenerate: (async () => ({ id: 'manual-job' })) as unknown as Parameters<typeof retrySaveWorkspaceMediaJob>[0]['queues']['enqueueMediaGenerate'] },
              eventBus: { publish: async () => 1 },
              assertOAuthProjectAccess: async () => {},
            },
            authCtx,
            jobId,
            'manual-too-early-1',
          ),
        (err: unknown) => err instanceof CloudError && err.status === 409,
      );

      // Resume cleanup -> exhaustion completes -> state becomes failed + savePending=true.
      allowRemoveFinish.resolve();
      await assert.rejects(() => exhaustedPromise, /Transient Shelf 503/);
      assert.equal(jobRow.state, 'failed');
      assert.equal(jobRow.savePending, true);
      assert.equal(baseLibrary.files.size, 0);
      assert.equal(totalRemoveCalls, 4, 'exactly one cleanup remove per failed attempt, none after failed state');
      assert.ok(
        statesObservedDuringRemove.every((s) => s === 'running'),
        `every cleanup remove must run while job is still running (saw: ${statesObservedDuringRemove.join(',')})`,
      );

      // Now manual retry_save succeeds, commits both versions, and both Shelf files remain intact (no late delete).
      blockSecondOutput = false;
      await retrySaveWorkspaceMediaJob(
        {
          db,
          queues: { enqueueMediaGenerate: (async () => ({ id: 'manual-job' })) as unknown as Parameters<typeof retrySaveWorkspaceMediaJob>[0]['queues']['enqueueMediaGenerate'] },
          eventBus: { publish: async () => 1 },
          assertOAuthProjectAccess: async () => {},
        },
        authCtx,
        jobId,
        'manual-after-cleanup-1',
      );
      const manualResult = await processMediaGenerateJob(deps, 'retry_save_generation', {
        jobId,
        workspaceId: WID_A,
      });
      assert.equal(manualResult.state, 'completed');
      assert.equal(baseLibrary.files.size, 2, 'both committed files must remain intact in Shelf after manual save');
      assert.equal(totalRemoveCalls, 4, 'no late cleanup remove may fire after manual save');
      assert.ok(v0 !== v1);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
