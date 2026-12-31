import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { access, mkdir, open, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { createRenderRoot, isRenderScratchDir, removeScratch } from './render-scratch.ts';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, inArray } from 'drizzle-orm';
import sharp from 'sharp';
import { mediaFilename } from '../../shared/render-name.ts';
import {
  CANVAS_DIMENSIONS,
  checkOutputResolutionCompatibility,
  fpsToNumber,
  isAspectAgnosticResolutionAlias,
  normalizeResolutionFlag,
  parseFps,
  suggestMatchingPreset,
} from '@hyperframes/core';
import { extractStandaloneEntryFromIndex } from '@hyperframes/core/compiler';
import { validateExportExpectation } from '../../shared/export-spec.ts';
import {
  pluginRoot,
  resolveTemplateDefaultFps,
  ISOLATED_STDERR_MAX_CHARS,
  runHyperframesIsolated,
  snapshotExportExpectationIsolated,
  type CommandResult,
  type IsolatedExecuteOptions,
} from '../../hyperframes.ts';
import {
  verificationBinaries,
  verifyExport,
  type ExportExpectation,
  type VerificationReport,
} from '../../scripts/verify-export.ts';
import { projectPath } from '../../shared/project-validation.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { workspaces } from '../db/schema/auth.ts';
import { trackingWorks } from '../db/schema/tracking-v2.ts';
import { WorkUsableMilestoneService } from '../services/work-usable-milestones.ts';
import {
  normalizeClientApp,
  normalizeWorkspaceType,
  sanitizeV2EntityId,
} from '../../tracking/v2/contract.ts';
import type {
  V2Caller,
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2ExportFormat,
  V2FailureCategory,
} from '../../tracking/v2/enums.ts';
import { CloudError } from '../contracts/errors.ts';
import type { JobProgressEvent, ProjectEvent, RenderWorkerHealth } from '../contracts/events.ts';
import type { RenderExportJobName, RenderExportPayloadMap } from '../contracts/jobs.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import { projectFiles, projectVersionFiles } from '../db/schema/project-files.ts';
import { workRounds } from '../db/schema/projects.ts';
import type { Logger } from '../infra/logger.ts';
import { processGameTrailerRecordJob, type RecordGameTrailerFn } from './game-trailer-record.ts';
import { cancelChannel, jobChannel, projectChannel, type RedisEventBus } from '../infra/redis.ts';
import {
  compThumbnailKey,
  exportKey,
} from '../infra/storage.ts';
import { hydrateMissingProjectGsap } from '../services/project-gsap.ts';
import { resolveBlobStorageKey } from '../services/project-files-service.ts';
import type { BlobScope } from '../contracts/storage.ts';
import type { QueueService } from '../infra/queues.ts';
import { requestExportArchive } from '../services/export-archive.ts';
import { mimeTypeForExportFormat } from '../services/export-service.ts';
import {
  assertRenderSubprocessEnvClean,
  buildRenderSubprocessEnv,
  injectStudioRenderParityIntoHydratedDir,
} from './render-env.ts';
import {
  RenderEgressDnsCache,
  startRenderEgressProxy,
  type RenderEgressProxyHandle,
} from './render-egress-proxy.ts';
import {
  processBakeCatalogFilmstripsJob,
  type BakeCatalogFilmstripsDeps,
} from './catalog-filmstrip-bake.ts';
import {
  computeQueueWaitSeconds,
  isJobInputSynthetic,
  motionExportCancelOutcome,
  normalizeMotionExportCancelReason,
  normalizeStabilitySurface,
  recordMotionExportOutcome,
  recordMotionRenderQueueWait,
  resolvePersistedCancelReason,
  type MotionExportCancelReason,
  type MotionExportOutcome,
  type StabilitySurface,
} from '../observability/metrics.ts';

const HYDRATION_CONCURRENCY = 8;
const HYDRATION_LARGE_FILE_BYTES = 10 * 1024 * 1024;
const HYDRATION_LARGE_FILE_CONCURRENCY = 2;
const RENDER_TIMEOUT_MS = 25 * 60_000;
const THUMBNAIL_TIMEOUT_MS = 90_000;
const PROGRESS_PUBLISH_MIN_INTERVAL_MS = 500;
const PROGRESS_DB_PERSIST_MIN_INTERVAL_MS = 2_000;
const DEFAULT_HEALTH_INTERVAL_MS = 15_000;
const MAX_CAPTURE_WORKERS = 8;
const AUTO_CAPTURE_WORKERS_CAP = 6;
const CAPTURE_WORKER_BASE_OVERHEAD_MB = 1024;
const CAPTURE_WORKER_PER_BROWSER_MB = 1280;
const CGROUP_V2_CPU_MAX_PATH = '/sys/fs/cgroup/cpu.max';
const CGROUP_V1_CPU_QUOTA_PATH = '/sys/fs/cgroup/cpu/cpu.cfs_quota_us';
const CGROUP_V1_CPU_PERIOD_PATH = '/sys/fs/cgroup/cpu/cpu.cfs_period_us';
const CGROUP_V2_MEMORY_MAX_PATH = '/sys/fs/cgroup/memory.max';
const CGROUP_V1_MEMORY_LIMIT_PATH = '/sys/fs/cgroup/memory/memory.limit_in_bytes';
const UNLIMITED_CGROUP_MEMORY_BYTES = 1_000_000_000_000_000; // ~1 PB sentinel used by cgroup v1

export interface HydratedSnapshotFile {
  path: string;
  blobScope: BlobScope;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
}

export interface HydratedWorkspaceResult {
  projectDir: string;
  fileCount: number;
  skippedUnreferencedCount?: number;
  injectedManualEdits: boolean;
  injectedStudioMotion: boolean;
}

const ALWAYS_HYDRATE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.json',
  '.svg',
  '.xml',
  '.txt',
  '.md',
  '.vtt',
  '.srt',
  '.csv',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.glsl',
  '.vert',
  '.frag',
]);

const REFERENCE_SCAN_EXTENSIONS: ReadonlySet<string> = new Set([
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.svg',
  '.vtt',
  '.srt',
]);

const LAZY_MEDIA_MIN_BYTES = 256 * 1024;
const MAX_SCAN_FILE_BYTES = 2 * 1024 * 1024;
const DYNAMIC_MEDIA_INTERPOLATION_REGEX =
  /\$\{[^}]+\}[^`'"\n]{0,32}\.(mp4|mov|webm|m4v|qt|mp3|wav|m4a|aac|flac|ogg|png|jpe?g|webp|gif|avif)\b/i;

function isAlwaysHydratedSnapshotFile(file: HydratedSnapshotFile): boolean {
  const safePath = projectPath(file.path, true);
  if (safePath.startsWith('.hyperframes/')) return true;
  if (file.sizeBytes <= LAZY_MEDIA_MIN_BYTES) return true;
  const ext = path.posix.extname(safePath).toLowerCase();
  return ALWAYS_HYDRATE_EXTENSIONS.has(ext);
}

function decodePercentSequencesSafe(input: string): string {
  return input.replace(/(?:%[0-9A-Fa-f]{2})+/g, (segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
}

/**
 * Determine which large binary media candidates are referenced by any hydrated text/code/manifest
 * files in the composition workspace. Uses conservative substring matching (full path, URL-encoded
 * path, and bare basename) plus a dynamic `${...}.ext` interpolation fallback so referenced assets
 * are never accidentally skipped while unreferenced library uploads (>256 KiB) stay out of `/tmp`.
 */
export function selectReferencedMediaCandidates(
  candidates: readonly HydratedSnapshotFile[],
  textSources: readonly string[],
): HydratedSnapshotFile[] {
  if (candidates.length === 0) return [];
  const rawCorpus = textSources.join('\n');
  if (!rawCorpus) return [];
  const decodedCorpus = decodePercentSequencesSafe(rawCorpus);

  if (DYNAMIC_MEDIA_INTERPOLATION_REGEX.test(rawCorpus)) {
    return [...candidates];
  }

  return candidates.filter((file) => {
    const safePath = projectPath(file.path, true);
    const base = path.posix.basename(safePath);
    const encodedPath = safePath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const encodedBase = encodeURIComponent(base);
    return (
      rawCorpus.includes(safePath) ||
      decodedCorpus.includes(safePath) ||
      rawCorpus.includes(encodedPath) ||
      rawCorpus.includes(base) ||
      decodedCorpus.includes(base) ||
      rawCorpus.includes(encodedBase)
    );
  });
}

export interface RenderExportDeps {
  readonly db: Database;
  readonly storage: StoragePort;
  /** Queues the asset library save of each completed export (OPEND-6767); without it, exports are not saved. */
  readonly queues?: Pick<QueueService, 'enqueueMediaIngest'>;
  readonly eventBus: Pick<RedisEventBus, 'publish' | 'subscribe' | 'publishRenderWorkerHealth'>;
  readonly logger: Logger;
  readonly workerId: string;
  readonly surface?: StabilitySurface;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly runtimeRoot?: string;
  readonly tmpBaseDir?: string;
  readonly concurrency?: number;
  readonly captureWorkers?: 'auto' | number;
  readonly sourceEnv?: NodeJS.ProcessEnv;
  readonly bakeState?: BakeCatalogFilmstripsDeps['bakeState'];
  readonly shouldYieldCatalogBake?: BakeCatalogFilmstripsDeps['shouldYield'];
  readonly fetchImpl?: typeof fetch;
  readonly renderCatalogCompositionsFn?: BakeCatalogFilmstripsDeps['renderCompositionsFn'];
  readonly recordGameTrailerFn?: RecordGameTrailerFn;
  readonly egressDnsCache?: RenderEgressDnsCache;
  readonly startEgressProxyFn?: typeof startRenderEgressProxy;
  readonly runRenderCommand?: (
    runtimeRoot: string,
    projectDir: string,
    args: string[],
    options: IsolatedExecuteOptions,
  ) => Promise<CommandResult>;
  readonly verifyExportFn?: (
    outputPath: string,
    expectation: ExportExpectation,
    signal?: AbortSignal,
  ) => Promise<VerificationReport>;
  readonly extractExpectationFn?: (
    runtimeRoot: string,
    projectDir: string,
    compositionPath: string,
  ) => Promise<ExportExpectation>;
  readonly renderThumbnailFn?: (params: {
    projectDir: string;
    compositionPath: string;
    outputPngPath: string;
    timeSec: number;
    width: number;
    height: number;
    env: Record<string, string>;
    signal?: AbortSignal;
  }) => Promise<void>;
}

export interface RenderHealthHeartbeatHandle {
  pulse: () => Promise<void>;
  stop: () => void;
  setActiveJobs: (count: number) => void;
  setDraining: (draining: boolean) => void;
}

async function checkBinaryExecutable(binaryPath: string | undefined): Promise<boolean> {
  if (!binaryPath) return false;
  if (path.isAbsolute(binaryPath)) {
    try {
      await access(binaryPath);
      return true;
    } catch {
      return false;
    }
  }
  return true;
}

/** The machine-readable failure line hyperframes writes to stdout when a render fails. */
export interface RenderFailureDiagnostic {
  code?: string;
  /** `audioFailures[].owner` as reported; a missing or non-string owner is kept as `unknown`. */
  audioOwners: string[];
}

const HF_DIAGNOSTIC_PREFIX = '@hf-diagnostic ';

/**
 * Reads the last `@hf-diagnostic` line from hyperframes stdout. hyperframes emits it on failure
 * when stdout is not a TTY and the render is not `--quiet`, which is how the export worker runs it.
 */
export function parseRenderDiagnostic(stdout: string): RenderFailureDiagnostic | undefined {
  const lines = stdout.split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]!.trim();
    if (!line.startsWith(HF_DIAGNOSTIC_PREFIX)) continue;
    let record: unknown;
    try {
      record = JSON.parse(line.slice(HF_DIAGNOSTIC_PREFIX.length));
    } catch {
      return undefined;
    }
    if (!record || typeof record !== 'object') return undefined;
    const { code, audioFailures } = record as { code?: unknown; audioFailures?: unknown };
    const audioOwners = Array.isArray(audioFailures)
      ? audioFailures.map((failure) => {
          const owner = (failure as { owner?: unknown } | null)?.owner;
          return typeof owner === 'string' && owner ? owner : 'unknown';
        })
      : [];
    return { ...(typeof code === 'string' && code ? { code } : {}), audioOwners };
  }
  return undefined;
}

/**
 * Maps a failed export to the v2 `export_finished` failure dimensions.
 *
 * Every non-zero hyperframes exit is stored as the generic `EXPORT_RENDER_FAILED` code, so the
 * worker code alone cannot tell a broken worker from a composition the renderer refused. For that
 * code the hyperframes failure diagnostic decides: content the renderer reports as the author's
 * problem is `product`, a host file the composition tried to copy in is `policy`, and everything
 * else, including any cause hyperframes attributes to the system, stays `infra`.
 */
export function classifyExportFailure(
  rawStage?: string,
  rawCode?: string,
  render?: { diagnostic?: RenderFailureDiagnostic; message?: string; rootDirs?: string[] },
): {
  failureStage: V2ExportFailureStage;
  failureCode: V2ExportFailureCode;
  failureCategory: V2FailureCategory;
} {
  const stage = (rawStage ?? '').toLowerCase();
  const code = (rawCode ?? '').toUpperCase();
  const mappedStage: V2ExportFailureStage =
    stage === 'uploading' || stage === 'upload'
      ? 'upload'
      : stage === 'package'
        ? 'package'
        : stage === 'hydrating' || stage === 'enqueue' || stage === 'validation'
          ? 'validation'
          : 'render';

  if (code.includes('TIMEOUT')) {
    return { failureStage: mappedStage, failureCode: 'timeout', failureCategory: 'infra' };
  }
  if (code.includes('BALANCE') || code.includes('CREDIT')) {
    return { failureStage: mappedStage, failureCode: 'insufficient_balance', failureCategory: 'user' };
  }
  if (code.includes('ENTITLEMENT')) {
    return { failureStage: mappedStage, failureCode: 'entitlement_required', failureCategory: 'user' };
  }
  if (code.includes('UPLOAD')) {
    return { failureStage: 'upload', failureCode: 'upload_failed', failureCategory: 'infra' };
  }
  if (code.includes('FFMPEG')) {
    return { failureStage: 'render', failureCode: 'ffmpeg_failed', failureCategory: 'infra' };
  }
  if (code.includes('BROWSER') || code.includes('CRASH')) {
    return { failureStage: 'render', failureCode: 'browser_crashed', failureCategory: 'infra' };
  }
  if (code.includes('MISSING') || code.includes('HYDRAT')) {
    return { failureStage: 'validation', failureCode: 'missing_assets', failureCategory: 'product' };
  }
  if (code.includes('INVALID') || code.includes('VERIF')) {
    return { failureStage: 'render', failureCode: 'render_failed', failureCategory: 'product' };
  }
  if (code === 'EXPORT_RENDER_FAILED' && render) {
    const classified = classifyRenderFailure(render.diagnostic, render.message ?? '', render.rootDirs);
    if (classified) return { failureStage: 'render', ...classified };
  }
  return {
    failureStage: mappedStage,
    failureCode: mappedStage === 'upload' ? 'upload_failed' : 'render_failed',
    failureCategory: 'infra',
  };
}

// hyperframes diagnostic codes for compositions it refused to capture (uppercased warning codes
// and capture kinds).
const AUTHORING_DIAGNOSTIC_CODES = new Set([
  'SUB_TIMELINE_SCRIPT_FAILURE',
  'SCRIPT_FAILURE',
  'SCRIPT_ERROR_ISOLATED',
  'PAGE_ERROR',
  'CAPTURE_AUTHORING',
  'COMPOSITION_ZERO_DURATION',
]);
// hyperframes diagnostic codes for media the composition supplied but that cannot be used.
const UNUSABLE_MEDIA_DIAGNOSTIC_CODES = new Set([
  'VIDEO_MISSING',
  'NOT_MEDIA_PAYLOAD',
  'ASSET_MEDIA_TYPE_MISMATCH',
  'INVALID_VIDEO_METADATA',
]);
// Video source failure kinds caused by the source itself; other kinds (`internal`,
// `ffmpeg_unavailable`, `ffmpeg_timeout`, `download_transient`, ...) are worker or network faults.
const AUTHOR_VIDEO_SOURCE_KINDS = new Set(['source_rejected', 'invalid_media', 'source_missing', 'download_not_found']);
// The error line patterns below match only the first line of the error box body. Its fixed prefix
// comes from hyperframes, and the copy pattern is anchored with quote-free paths, so a file name can
// only make a match fail (staying infra), never select another category.
const VIDEO_SOURCE_SUMMARY_REGEX = /^Video extraction failed for \d+ source\(s\) \[VIDEO_SOURCE_UNRENDERABLE;\s*([^\]]*)\]/;
const FILE_ERROR_CODES = new Set(['EACCES', 'EPERM', 'ENOENT', 'EISDIR', 'ENOTDIR']);
const COPY_FILE_ERROR_REGEX = /^([A-Z]+): [^,']*, copyfile '([^']*)' -> '([^']*)'$/;
const COMPOSITION_UNRENDERABLE_REGEX = /^\d+ composition files? referenced by data-composition-src cannot be rendered:/;
// ffprobe rejecting a media file the composition referenced. hyperframes redacts the source path
// out of this line, and the whole line must be one of these ffmpeg messages.
const FFPROBE_FAILURE_REGEX =
  /^\[FFmpeg\] ffprobe exit with code \d+: (?:\[[^\]]*\]:? )?(?:(moov atom not found|Invalid data found when processing input)|(Permission denied)|(Protocol '[a-z0-9_]+' not on whitelist '[a-z0-9_,]+'!))$/;
// SGR color codes hyperframes wraps around the error box text.
const ANSI_SGR_REGEX = /\x1b\[[\d;]*m/g;
const RENDER_ROOT_MARKER = '/om-render-';
// The title line of the hyperframes error box, optionally wrapped in ANSI color codes.
const RENDER_FAILED_TITLE_REGEX = /^(?:\x1b\[[\d;]*m)*\u2717(?:\x1b\[[\d;]*m)*\s+(?:\x1b\[[\d;]*m)*Render failed/gm;

/**
 * Whether a path reported by hyperframes lies inside the job's render root. With the root known
 * (as created and as its resolved real path), the normalized path must be one of them or below it;
 * without it, only the render-root name marker can be checked.
 */
function insideRenderRoot(filePath: string, rootDirs: readonly string[] | undefined): boolean {
  if (!rootDirs?.length) return filePath.includes(RENDER_ROOT_MARKER);
  return rootDirs.some((rootDir) => {
    const root = path.resolve(rootDir);
    const resolved = path.resolve(root, filePath);
    return resolved === root || resolved.startsWith(root + path.sep);
  });
}

function classifyRenderFailure(
  diagnostic: RenderFailureDiagnostic | undefined,
  message: string,
  rootDirs?: readonly string[],
): { failureCode: V2ExportFailureCode; failureCategory: V2FailureCategory } | null {
  // Only the final error block is the failure; earlier stderr is progress and warning logs. The
  // block's title line starts the line, while its body, file names and browser logs never do.
  let fatalStart = -1;
  for (const match of message.matchAll(RENDER_FAILED_TITLE_REGEX)) fatalStart = match.index;
  // The first non-empty line after the title starts the error message.
  const errorLine =
    fatalStart < 0
      ? ''
      : (message
          .slice(fatalStart)
          .split('\n')
          .slice(1)
          .map((line) => line.replace(ANSI_SGR_REGEX, '').trim())
          .find(Boolean) ?? '');
  const code = diagnostic?.code?.toUpperCase();

  if (code && AUTHORING_DIAGNOSTIC_CODES.has(code)) {
    return { failureCode: 'invalid_project', failureCategory: 'product' };
  }
  if (code && UNUSABLE_MEDIA_DIAGNOSTIC_CODES.has(code)) {
    return { failureCode: 'missing_assets', failureCategory: 'product' };
  }
  if (code === 'VIDEO_SOURCE_UNRENDERABLE' || code === 'VIDEO_EXTRACTION_FAILED') {
    const kinds = (VIDEO_SOURCE_SUMMARY_REGEX.exec(errorLine)?.[1] ?? '')
      .split(',')
      .map((entry) => entry.split('=')[0]!.trim())
      .filter(Boolean);
    return kinds.length > 0 && kinds.every((kind) => AUTHOR_VIDEO_SOURCE_KINDS.has(kind))
      ? { failureCode: 'missing_assets', failureCategory: 'product' }
      : null;
  }
  if (code === 'AUDIO_PROCESSING_FAILED') {
    const owners = diagnostic?.audioOwners ?? [];
    return owners.length > 0 && owners.every((owner) => owner === 'user')
      ? { failureCode: 'missing_assets', failureCategory: 'product' }
      : null;
  }
  if (code && FILE_ERROR_CODES.has(code)) {
    // A copy from outside the render root into it is hyperframes pulling in a file the
    // composition referenced; a failure on the worker's own paths stays infrastructure.
    const copy = COPY_FILE_ERROR_REGEX.exec(errorLine);
    if (!copy || copy[1] !== code || insideRenderRoot(copy[2]!, rootDirs) || !insideRenderRoot(copy[3]!, rootDirs)) {
      return null;
    }
    return code === 'EACCES' || code === 'EPERM'
      ? { failureCode: 'invalid_project', failureCategory: 'policy' }
      : { failureCode: 'invalid_project', failureCategory: 'product' };
  }
  if (code === undefined || code === 'RENDER_FAILED') {
    if (COMPOSITION_UNRENDERABLE_REGEX.test(errorLine)) {
      return { failureCode: 'invalid_project', failureCategory: 'product' };
    }
    const probe = FFPROBE_FAILURE_REGEX.exec(errorLine);
    // A file ffprobe cannot demux is almost always corrupt or mislabeled author media (rarely a
    // container our ffmpeg build lacks); a denied read or a protocol outside ffmpeg's whitelist is a
    // file or URL the sandbox refused to open.
    if (probe?.[1]) return { failureCode: 'missing_assets', failureCategory: 'product' };
    if (probe?.[2] || probe?.[3]) return { failureCode: 'invalid_project', failureCategory: 'policy' };
  }
  return null;
}

/**
 * Periodically publish `RenderWorkerHealth` to Redis (`om:workers:render:health`)
 * so Studio's `GET /api/environment/ffmpeg` accurately reflects live render worker capacity.
 */
export function startRenderHealthHeartbeat(options: {
  eventBus: Pick<RedisEventBus, 'publishRenderWorkerHealth'>;
  logger: Logger;
  workerId: string;
  concurrency: number;
  intervalMs?: number;
  sourceEnv?: NodeJS.ProcessEnv;
}): RenderHealthHeartbeatHandle {
  const intervalMs = options.intervalMs ?? DEFAULT_HEALTH_INTERVAL_MS;
  const sourceEnv = options.sourceEnv ?? process.env;
  let activeJobs = 0;
  let draining = false;
  let stopped = false;

  const pulse = async () => {
    if (stopped) return;
    const bins = verificationBinaries();
    const [ffmpeg, ffprobe, chromium] = await Promise.all([
      checkBinaryExecutable(sourceEnv.HYPERFRAMES_FFMPEG_PATH ?? bins.ffmpeg),
      checkBinaryExecutable(sourceEnv.HYPERFRAMES_FFPROBE_PATH ?? bins.ffprobe),
      checkBinaryExecutable(sourceEnv.HYPERFRAMES_BROWSER_PATH ?? sourceEnv.PRODUCER_HEADLESS_SHELL_PATH),
    ]);
    if (stopped) return;
    const health: RenderWorkerHealth = {
      workerId: options.workerId,
      ffmpeg,
      ffprobe,
      chromium,
      concurrency: options.concurrency,
      activeJobs,
      ...(draining ? { draining: true } : {}),
      updatedAt: Date.now(),
    };
    await options.eventBus.publishRenderWorkerHealth(health, Math.ceil((intervalMs * 3) / 1000));
  };

  void pulse().catch((error) => {
    options.logger.warn('Initial render worker health heartbeat failed', {
      workerId: options.workerId,
      error,
    });
  });

  const timer = setInterval(() => {
    void pulse().catch((error) => {
      options.logger.warn('Periodic render worker health heartbeat failed', {
        workerId: options.workerId,
        error,
      });
    });
  }, intervalMs);
  timer.unref();

  return {
    pulse,
    setActiveJobs(count: number) {
      activeJobs = Math.max(0, count);
    },
    setDraining(next: boolean) {
      draining = next;
    },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

const TRAILER_TEMP_PREFIXES = ['opengame-revision-', 'openmotion-game-chrome-'];
const SHARED_TEMP_MAX_AGE_MS = 60 * 60_000;

/** Sweep before starting the consumer. Shared local directories may still belong to other processes. */
export async function sweepStaleRenderTempDirs(tmpBaseDir = os.tmpdir(), logger?: Logger, exclusive = false): Promise<number> {
  let removed = 0;
  try {
    const entries = await readdir(tmpBaseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const shared = isRenderScratchDir(entry.name) || TRAILER_TEMP_PREFIXES.some(prefix => entry.name.startsWith(prefix)) ||
        /^(?:openmotion-trailer-frames|trailer-cover)-[a-zA-Z0-9]{6}$/.test(entry.name);
      if (!shared && !/^om-(?:render|thumb|filmstrip)-/.test(entry.name)) continue;
      if (!exclusive && shared) {
        const modified = await stat(path.join(tmpBaseDir, entry.name)).then((info) => info.mtimeMs).catch(() => Date.now());
        if (Date.now() - modified < SHARED_TEMP_MAX_AGE_MS) continue;
      }
      if (await removeScratch(path.join(tmpBaseDir, entry.name), logger)) removed += 1;
    }
  } catch (error) {
    logger?.warn('Failed to sweep stale render temp dirs', { tmpBaseDir, error });
  }
  return removed;
}

/**
 * Read an immutable manifest into the renderer's temporary directory. Verify physical
 * blobs by SHA-256 and logical revisions through their baseline and stored splices.
 * Inject runtime-only manual edits and motion scripts into the temporary entry HTML.
 */
export async function hydrateSnapshotFilesToDir(params: {
  storage: StoragePort;
  workspaceId: string;
  projectDir: string;
  compositionPath: string;
  files: readonly HydratedSnapshotFile[];
  onlyReferencedMedia?: boolean;
}): Promise<HydratedWorkspaceResult> {
  const resolvedRoot = path.resolve(params.projectDir);
  await mkdir(resolvedRoot, { recursive: true, mode: 0o700 });

  let largeActive = 0;
  const largeWaiters: Array<() => void> = [];
  const acquireLargeSlot = async () => {
    if (largeActive >= HYDRATION_LARGE_FILE_CONCURRENCY) {
      await new Promise<void>((resolve) => largeWaiters.push(resolve));
    }
    largeActive += 1;
  };
  const releaseLargeSlot = () => {
    largeActive = Math.max(0, largeActive - 1);
    const next = largeWaiters.shift();
    if (next) next();
  };

  const hydrateBatch = async (batch: readonly HydratedSnapshotFile[]): Promise<void> => {
    if (batch.length === 0) return;
    let cursor = 0;
    const workerCount = Math.min(HYDRATION_CONCURRENCY, Math.max(1, batch.length));

    const runWorker = async () => {
      for (;;) {
        const idx = cursor;
        cursor += 1;
        if (idx >= batch.length) return;
        const file = batch[idx];

        // Strict path normalization & directory containment check (zero path traversal).
        const safeRelPath = projectPath(file.path, true);
        const destPath = path.resolve(resolvedRoot, safeRelPath);
        if (destPath !== resolvedRoot && !destPath.startsWith(`${resolvedRoot}${path.sep}`)) {
          throw new CloudError('INVALID_PATH', `Snapshot path escapes hydration directory: ${file.path}`, {
            status: 400,
          });
        }

        const s3Key = resolveBlobStorageKey(params.workspaceId, file.blobScope, file.sha256);

        await mkdir(path.dirname(destPath), { recursive: true, mode: 0o700 });

        const isLarge = file.sizeBytes >= HYDRATION_LARGE_FILE_BYTES;
        if (isLarge) {
          await acquireLargeSlot();
        }
        try {
          const { stream } = await params.storage.getObjectStream(s3Key);
          // Patch IDs are logical revisions. The storage reader validates their base digest
          // and each splice. Physical CAS objects also verify their content hash here.
          const hash = file.blobScope === 'patch' ? null : createHash('sha256');
          let transferred = 0;
          const hasher = new Transform({
            transform(chunk: Buffer, _encoding, callback) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              transferred += buf.length;
              hash?.update(buf);
              callback(null, buf);
            },
          });
          await pipeline(stream, hasher, createWriteStream(destPath, { mode: 0o600 }));
          const actualSha = hash?.digest('hex');
          if (transferred !== file.sizeBytes || (actualSha && actualSha !== file.sha256)) {
            const detail = transferred !== file.sizeBytes
              ? `size mismatch: expected ${file.sizeBytes} bytes, got ${transferred}`
              : `digest mismatch: expected ${file.sha256}, got ${actualSha}`;
            throw new CloudError(
              'STORAGE_ERROR',
              `Hydrated CAS blob ${detail} (${safeRelPath})`,
              { status: 500 },
            );
          }
        } catch (error) {
          await rm(destPath, { force: true }).catch(() => {});
          throw error;
        } finally {
          if (isLarge) {
            releaseLargeSlot();
          }
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  };

  let hydratedCount = 0;
  let skippedUnreferencedCount = 0;

  if (params.onlyReferencedMedia) {
    const alwaysFiles: HydratedSnapshotFile[] = [];
    const lazyCandidates: HydratedSnapshotFile[] = [];
    for (const file of params.files) {
      if (isAlwaysHydratedSnapshotFile(file)) {
        alwaysFiles.push(file);
      } else {
        lazyCandidates.push(file);
      }
    }

    await hydrateBatch(alwaysFiles);
    hydratedCount += alwaysFiles.length;

    if (lazyCandidates.length > 0) {
      const textSources: string[] = [];
      for (const file of alwaysFiles) {
        const safeRelPath = projectPath(file.path, true);
        const ext = path.posix.extname(safeRelPath).toLowerCase();
        if (!REFERENCE_SCAN_EXTENSIONS.has(ext) || file.sizeBytes > MAX_SCAN_FILE_BYTES) continue;
        const text = await readFile(path.resolve(resolvedRoot, safeRelPath), 'utf8').catch(() => '');
        if (text) textSources.push(text);
      }
      const referencedMedia = selectReferencedMediaCandidates(lazyCandidates, textSources);
      skippedUnreferencedCount = lazyCandidates.length - referencedMedia.length;
      await hydrateBatch(referencedMedia);
      hydratedCount += referencedMedia.length;
    }
  } else {
    await hydrateBatch(params.files);
    hydratedCount = params.files.length;
  }

  await hydrateMissingProjectGsap(resolvedRoot, params.files);
  const parity = await injectStudioRenderParityIntoHydratedDir(resolvedRoot, params.compositionPath);

  return {
    projectDir: resolvedRoot,
    fileCount: hydratedCount,
    skippedUnreferencedCount,
    ...parity,
  };
}

const ANSI_CSI_REGEX = /\x1b\[[0-9;]*[A-Za-z]/g;
const HF_PROGRESS_PREFIX = '@hf-progress ';
const PROGRESS_BAR_LINE_REGEX = /^[█░]+\s+(\d{1,3})%\s+(.+)$/;

function clampRenderPercent(value: number): number {
  return Math.max(0, Math.min(99, Math.round(value)));
}

function parseProgressValue(record: Record<string, unknown>): number | undefined {
  if (typeof record.pct === 'number' && Number.isFinite(record.pct)) {
    return clampRenderPercent(record.pct);
  }
  if (typeof record.percent === 'number' && Number.isFinite(record.percent)) {
    return clampRenderPercent(record.percent);
  }
  if (typeof record.progress === 'number' && Number.isFinite(record.progress)) {
    const raw = record.progress;
    return clampRenderPercent(raw > 0 && raw <= 1 ? raw * 100 : raw);
  }
  return undefined;
}

function formatStageProgressCode(record: Record<string, unknown>): string | undefined {
  const code = typeof record.code === 'string' ? record.code.trim() : '';
  const done = typeof record.done === 'number' && Number.isFinite(record.done) ? Math.max(0, Math.round(record.done)) : undefined;
  const total = typeof record.total === 'number' && Number.isFinite(record.total) ? Math.round(record.total) : undefined;
  const hasCounts = done !== undefined && total !== undefined && total > 0;

  switch (code) {
    case 'start_browsers':
      return hasCounts ? `Starting browsers (${Math.min(done, total)}/${total} ready)` : 'Starting browsers';
    case 'extract_video':
      return 'Extracting video frames';
    case 'capture':
      return hasCounts ? `Capturing frame ${Math.min(done, total)}/${total}` : 'Capturing frame';
    case 'encode':
      return hasCounts ? `Encoding frame ${Math.min(done, total)}/${total}` : 'Encoding video';
    case 'assemble':
      return 'Assembling final video';
    default:
      return typeof record.stage === 'string' && record.stage.trim() ? record.stage.trim() : undefined;
  }
}

/**
 * Parse incremental stdout progress emitted by `hyperframes@0.9.7 render`:
 * - Machine progress lines (`@hf-progress {"code":"capture","done":12,"total":300,"pct":4}`)
 * - Legacy bare JSON progress objects (`{"progress":0.5,"stage":"capturing"}`)
 * - Human progress bar lines (`███░░...  42%  Compiling composition`), with ANSI codes stripped
 */
export function parseRenderProgressLine(line: string): { progress?: number; stage?: string } | null {
  const cleaned = line.replace(ANSI_CSI_REGEX, '').trim();
  if (!cleaned) return null;

  if (cleaned.startsWith(HF_PROGRESS_PREFIX)) {
    const jsonText = cleaned.slice(HF_PROGRESS_PREFIX.length).trim();
    if (!jsonText.startsWith('{') || !jsonText.endsWith('}')) return null;
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      const progress = parseProgressValue(parsed);
      const stage = formatStageProgressCode(parsed);
      if (progress === undefined && stage === undefined) return null;
      return { progress, stage };
    } catch {
      return null;
    }
  }

  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      const progress = parseProgressValue(parsed);
      const stage = formatStageProgressCode(parsed);
      if (progress === undefined && stage === undefined) return null;
      return { progress, stage };
    } catch {
      return null;
    }
  }

  const barMatch = PROGRESS_BAR_LINE_REGEX.exec(cleaned);
  if (barMatch) {
    const percent = Number.parseInt(barMatch[1], 10);
    const stage = barMatch[2].trim();
    if (!Number.isFinite(percent)) return null;
    return {
      progress: clampRenderPercent(percent),
      ...(stage ? { stage } : {}),
    };
  }

  return null;
}

function renderStagePhaseKey(stage: string): string {
  const trimmed = stage.trim();
  if (/^Capturing frame\b/i.test(trimmed)) return 'capture';
  if (/^Encoding frame\b/i.test(trimmed)) return 'encode';
  if (/^Starting browsers\b/i.test(trimmed)) return 'start_browsers';
  if (/^Extracting video frames\b/i.test(trimmed)) return 'extract_video';
  if (/^Assembling final video\b/i.test(trimmed)) return 'assemble';
  return trimmed.toLowerCase();
}

export interface RenderCaptureTuning {
  workers: number;
  disableLowMemoryMode: boolean;
  disableBrowserGpu: boolean;
  cpuLimit: number;
  memoryLimitMb: number;
  source: 'env' | 'auto';
}

function readOptionalProcFile(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

export function parseCgroupCpuLimit(
  v2CpuMax: string | null,
  v1Quota: string | null,
  v1Period: string | null,
): number | null {
  if (v2CpuMax) {
    const parts = v2CpuMax.trim().split(/\s+/);
    if (parts.length >= 2 && parts[0] !== 'max') {
      const quota = Number.parseFloat(parts[0]);
      const period = Number.parseFloat(parts[1]);
      if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
        return quota / period;
      }
    }
  }
  if (v1Quota && v1Period) {
    const quota = Number.parseFloat(v1Quota.trim());
    const period = Number.parseFloat(v1Period.trim());
    if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
      return quota / period;
    }
  }
  return null;
}

export function parseCgroupMemoryLimitMb(v2MemoryMax: string | null, v1MemoryLimit: string | null): number | null {
  const parseRawBytes = (raw: string | null): number | null => {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'max') return null;
    const bytes = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(bytes) || bytes <= 0 || bytes >= UNLIMITED_CGROUP_MEMORY_BYTES) return null;
    return Math.floor(bytes / (1024 * 1024));
  };
  return parseRawBytes(v2MemoryMax) ?? parseRawBytes(v1MemoryLimit);
}

function detectContainerCpuLimit(): number {
  const hostCpus = Math.max(1, os.cpus().length || 1);
  if (process.platform !== 'linux') return hostCpus;
  const v2 = readOptionalProcFile(CGROUP_V2_CPU_MAX_PATH);
  const cgroupCpus =
    v2 !== null
      ? parseCgroupCpuLimit(v2, null, null)
      : parseCgroupCpuLimit(
          null,
          readOptionalProcFile(CGROUP_V1_CPU_QUOTA_PATH),
          readOptionalProcFile(CGROUP_V1_CPU_PERIOD_PATH),
        );
  return cgroupCpus !== null ? Math.max(0.1, Math.min(hostCpus, cgroupCpus)) : hostCpus;
}

function detectContainerMemoryLimitMb(): number {
  const hostMemMb = Math.max(512, Math.floor(os.totalmem() / (1024 * 1024)));
  if (process.platform !== 'linux') return hostMemMb;
  const v2 = readOptionalProcFile(CGROUP_V2_MEMORY_MAX_PATH);
  const cgroupMemMb = parseCgroupMemoryLimitMb(
    v2,
    v2 === null ? readOptionalProcFile(CGROUP_V1_MEMORY_LIMIT_PATH) : null,
  );
  return cgroupMemMb !== null ? Math.max(256, Math.min(hostMemMb, cgroupMemMb)) : hostMemMb;
}

function parseExplicitCaptureWorkers(value: 'auto' | number | string | undefined): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_CAPTURE_WORKERS) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed || trimmed === 'auto') return null;
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (parsed >= 1 && parsed <= MAX_CAPTURE_WORKERS) return parsed;
    }
  }
  return null;
}

/**
 * Determine safe parallel capture worker count and headless container flags for `hyperframes render`.
 * Hyperframes pins containers with `<= 8 GiB` cgroup RAM to a single worker unless `--workers` is
 * explicitly passed, leaving multi-core pods mostly idle. Sizing from both cgroup CPU and memory
 * budgets keeps `<= 2 GiB` containers at 1 worker while unlocking 2–3 workers on 4–8 GiB pods.
 */
export function resolveRenderCaptureTuning(options: {
  captureWorkers?: 'auto' | number | string;
  concurrency?: number;
  sourceEnv?: NodeJS.ProcessEnv;
  cpuLimit?: number;
  memoryLimitMb?: number;
} = {}): RenderCaptureTuning {
  const sourceEnv = options.sourceEnv ?? process.env;
  const cpuLimit = Math.max(0.1, options.cpuLimit ?? detectContainerCpuLimit());
  const memoryLimitMb = Math.max(256, options.memoryLimitMb ?? detectContainerMemoryLimitMb());
  const jobConcurrency = Math.max(1, Math.floor(options.concurrency ?? 1));

  const explicit = parseExplicitCaptureWorkers(options.captureWorkers ?? sourceEnv.RENDER_CAPTURE_WORKERS);
  let workers: number;
  let source: 'env' | 'auto';
  if (explicit !== null) {
    workers = explicit;
    source = 'env';
  } else {
    const effectiveCpu = cpuLimit / jobConcurrency;
    const effectiveMemMb = memoryLimitMb / jobConcurrency;
    const memWorkers = Math.max(
      1,
      Math.floor((effectiveMemMb - CAPTURE_WORKER_BASE_OVERHEAD_MB) / CAPTURE_WORKER_PER_BROWSER_MB),
    );
    const cpuWorkers = Math.max(
      1,
      Math.min(
        AUTO_CAPTURE_WORKERS_CAP,
        effectiveCpu >= 4 ? Math.floor(effectiveCpu) - 1 : Math.floor(effectiveCpu),
      ),
    );
    workers = Math.max(1, Math.min(MAX_CAPTURE_WORKERS, Math.min(cpuWorkers, memWorkers)));
    source = 'auto';
  }

  // Only operator-controlled container env may opt into hardware Chrome GPU probing.
  const hardwareBrowserGpu = sourceEnv.PRODUCER_BROWSER_GPU_MODE?.trim().toLowerCase() === 'hardware';

  return {
    workers,
    disableLowMemoryMode: workers > 1,
    disableBrowserGpu: !hardwareBrowserGpu,
    cpuLimit,
    memoryLimitMb,
    source,
  };
}

async function computeFileSha256(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

const ALLOWED_RENDER_QUALITIES: ReadonlySet<string> = new Set(['draft', 'looks', 'delivery', 'standard', 'high']);
const SAFE_FPS_STRING = /^\d{1,6}(?:\/\d{1,6})?$/;
const SAFE_RESOLUTION_PRESET = /^[a-z0-9-]{2,32}$/i;
const SAFE_BITRATE_STRING = /^\d+(?:\.\d+)?[kKmM]?$/;

function extractValidFpsSetting(settings?: Record<string, unknown>): string | undefined {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return undefined;
  if (typeof settings.fps === 'number' && Number.isFinite(settings.fps) && settings.fps >= 1 && settings.fps <= 240) {
    return String(settings.fps);
  }
  if (typeof settings.fps === 'string' && SAFE_FPS_STRING.test(settings.fps.trim())) {
    return settings.fps.trim();
  }
  return undefined;
}

/**
 * Build validated CLI arguments for `hyperframes@0.9.7 render`, forwarding only safe
 * allowlisted `payload.settings` (`fps`, `quality`, `resolution`, `crf`, `videoBitrate`,
 * `gifLoop`, `variables`) plus optional worker/runtime capture tuning flags.
 *
 * Intentionally omits `--json`: in `hyperframes@0.9.7`, `--json` implies `quiet` and
 * suppresses all incremental `@hf-progress` and progress-bar stdout updates.
 */
export function buildRenderExportArgs(params: {
  compositionPath: string;
  outputFilePath: string;
  format: 'mp4' | 'mov' | 'webm' | 'gif';
  settings?: Record<string, unknown>;
  workers?: number;
  disableLowMemoryMode?: boolean;
  disableBrowserGpu?: boolean;
}): string[] {
  const args: string[] = [
    'render',
    '.',
    ...(params.compositionPath !== 'index.html' ? ['--composition', params.compositionPath] : []),
    '--output',
    params.outputFilePath,
    '--format',
    params.format,
  ];

  const settings = params.settings;
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    const explicitFps = extractValidFpsSetting(settings);
    if (explicitFps) {
      args.push('--fps', explicitFps);
    }

    if (typeof settings.quality === 'string' && ALLOWED_RENDER_QUALITIES.has(settings.quality.trim())) {
      args.push('--quality', settings.quality.trim());
    }

    if (
      typeof settings.resolution === 'string' &&
      settings.resolution.trim().toLowerCase() !== 'auto' &&
      SAFE_RESOLUTION_PRESET.test(settings.resolution.trim())
    ) {
      args.push('--resolution', settings.resolution.trim());
    }

    const hasCrf =
      params.format !== 'mov' &&
      typeof settings.crf === 'number' &&
      Number.isInteger(settings.crf) &&
      settings.crf >= 0 &&
      settings.crf <= 51;
    const hasBitrate =
      params.format !== 'mov' &&
      typeof settings.videoBitrate === 'string' &&
      SAFE_BITRATE_STRING.test(settings.videoBitrate.trim());

    // --crf and --video-bitrate are mutually exclusive in hyperframes@0.9.7.
    if (hasCrf && !hasBitrate) {
      args.push('--crf', String(settings.crf));
    } else if (hasBitrate && !hasCrf) {
      args.push('--video-bitrate', (settings.videoBitrate as string).trim());
    }

    if (
      params.format === 'gif' &&
      typeof settings.gifLoop === 'number' &&
      Number.isInteger(settings.gifLoop) &&
      settings.gifLoop >= 0 &&
      settings.gifLoop <= 65_535
    ) {
      args.push('--gif-loop', String(settings.gifLoop));
    }

    if (settings.variables && typeof settings.variables === 'object' && !Array.isArray(settings.variables)) {
      args.push('--variables', JSON.stringify(settings.variables));
    }
  }

  if (
    typeof params.workers === 'number' &&
    Number.isInteger(params.workers) &&
    params.workers >= 1 &&
    params.workers <= MAX_CAPTURE_WORKERS
  ) {
    args.push('--workers', String(params.workers));
  }
  if (params.disableLowMemoryMode === true) {
    args.push('--no-low-memory-mode');
  }
  if (params.disableBrowserGpu === true) {
    args.push('--no-browser-gpu');
  }

  return args;
}

/**
 * Apply explicit CLI render overrides (`--fps`, `--resolution`) from `payload.settings` onto the
 * HTML-derived `ExportExpectation` so post-render verification matches the actual rendered output.
 */
export function applyRenderSettingsToExpectation(
  base: ExportExpectation,
  settings?: Record<string, unknown>,
): ExportExpectation {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return base;
  }

  let { width, height, fps } = base;

  const rawFps = extractValidFpsSetting(settings);
  if (rawFps) {
    const parsedFps = parseFps(rawFps);
    if (parsedFps.ok) {
      fps = fpsToNumber(parsedFps.value);
    }
  }

  const rawResolution =
    typeof settings.resolution === 'string' &&
    settings.resolution.trim().toLowerCase() !== 'auto' &&
    SAFE_RESOLUTION_PRESET.test(settings.resolution.trim())
      ? settings.resolution.trim()
      : undefined;
  if (rawResolution) {
    let preset = normalizeResolutionFlag(rawResolution);
    if (preset && isAspectAgnosticResolutionAlias(rawResolution)) {
      const adapted = suggestMatchingPreset(width, height, preset);
      if (adapted) preset = adapted;
    }
    if (preset) {
      const compat = checkOutputResolutionCompatibility({
        compositionWidth: width,
        compositionHeight: height,
        outputResolution: preset,
      });
      if (compat.ok) {
        const target = CANVAS_DIMENSIONS[preset];
        const scale = Math.max(target.width / width, target.height / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
    }
  }

  return validateExportExpectation({
    ...base,
    width,
    height,
    fps,
  });
}

/**
 * Build valid `hyperframes@0.9.7 snapshot` CLI arguments for capturing a single composition
 * thumbnail PNG at `timeSec` (never passing unsupported `--format png` or `--start/--end`).
 */
export function buildThumbnailSnapshotArgs(params: {
  framesDir: string;
  timeSec: number;
  compositionId?: string | null;
}): string[] {
  const safeTime = Number.isFinite(params.timeSec) && params.timeSec >= 0 ? params.timeSec : 0;
  const sample = params.compositionId
    ? ['--composition', params.compositionId, '--frames', '1']
    : ['--at', String(safeTime)];
  return ['snapshot', '.', '--output', params.framesDir, ...sample, '--no-end', '--json'];
}

/** Render a subscene on its own clock inside the disposable snapshot directory. */
async function prepareThumbnailEntry(projectDir: string, compositionPath: string): Promise<string | null> {
  const normalized = projectPath(compositionPath);
  if (normalized === 'index.html') return null;
  const indexPath = path.join(projectDir, 'index.html');
  const [index, scene] = await Promise.all([
    readFile(indexPath, 'utf8'), readFile(path.join(projectDir, normalized), 'utf8'),
  ]);
  const shell = extractStandaloneEntryFromIndex(index, normalized, scene);
  if (shell) {
    await writeFile(indexPath, shell);
    return null;
  }
  // Nested scenes may only have a mount inside another composition.
  const id = /\bdata-composition-id\s*=\s*["']([^"']+)["']/i.exec(scene)?.[1]?.trim();
  if (!id) throw new Error(`No composition found for thumbnail: ${normalized}`);
  return id;
}

async function verifyContainerHeader(filePath: string, format: string): Promise<void> {
  const info = await stat(filePath);
  if (!info.isFile() || info.size <= 16) {
    throw new CloudError('STORAGE_ERROR', 'Render output file is missing or empty', { status: 500 });
  }
  if (format === 'mp4' || format === 'mov') {
    const fh = await open(filePath, 'r');
    try {
      const header = Buffer.alloc(12);
      await fh.read(header, 0, 12, 0);
      if (header.subarray(4, 8).toString('ascii') !== 'ftyp') {
        throw new CloudError('STORAGE_ERROR', 'Render subprocess did not produce a valid MP4/MOV container', {
          status: 500,
        });
      }
    } finally {
      await fh.close();
    }
  }
}

/**
 * Execute an `export_render` job on `worker-render` (`attempts: 1`):
 * 1. Acquire fencing `claim_token` on `jobs` (`state = 'queued' -> 'running'`).
 * 2. Subscribe to `om:cancel:{jobId}` for immediate subprocess tree termination.
 * 3. Hydrate frozen `project_version_files` into `om-render-<random>` + inject Studio parity scripts.
 * 4. Spawn `hyperframes render` with strictly stripped allowlist env (`buildRenderSubprocessEnv`).
 * 5. Run `verify-export` technical validation on MP4 outputs.
 * 6. Upload MP4 + `render.log` to `exportKey(wid, jobId, name)`, update PG `jobs` checking `claim_token`
 *    (or delete uploaded MP4 and finalize `cancelled` if cancelled mid-flight), publish `om:job:{jobId}`.
 * 7. UNCONDITIONALLY wipe `om-render-<random>` in `finally`!
 */
export async function processExportRenderJob(
  deps: RenderExportDeps,
  payload: RenderExportPayloadMap['export_render'],
): Promise<Record<string, unknown>> {
  const { jobId, workspaceId, projectId, versionId, format } = payload;
  const compositionPath = payload.compositionPath ?? 'index.html';
  const runtimeRoot = deps.runtimeRoot ?? pluginRoot;
  let cleanupDir: string | undefined;
  // Keep the existing scratch filename and object key independent of the download name.
  const safeOutputName =
    path
      .basename(payload.outputName)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '.')
      .replace(/^\.+|\.+$/g, '') || `export.${format}`;

  const claimToken = randomUUID();
  const abortController = new AbortController();
  const startedMs = Date.now();
  const surface = normalizeStabilitySurface(deps.surface);
  let unsubscribeCancel: (() => Promise<void>) | null = null;
  let egressProxy: RenderEgressProxyHandle | null = null;
  let claimed = false;
  let isSynthetic = payload.isSynthetic === true;
  let cancelReason: MotionExportCancelReason = 'user_cancelled';
  let outcomeRecorded = false;
  let failureStage = 'hydrating';
  let failureCode = 'EXPORT_HYDRATION_FAILED';
  let uploadedOutputKey: string | null = null;
  let actorUserId: string | undefined = payload.userId;
  let exportRoute: 'mcp' | 'studio' = payload.exportRoute ?? 'studio';
  let telemetryEmitted = false;
  const recordTerminalOutcomeOnce = (outcome: MotionExportOutcome) => {
    if (outcomeRecorded) return;
    outcomeRecorded = true;
    recordMotionExportOutcome({ outcome, surface, synthetic: isSynthetic });
  };
  // The hyperframes failure diagnostic and bounded raw output of a failed render, kept untruncated
  // for telemetry classification; the persisted error message keeps only its tail.
  let renderFailure: { diagnostic?: RenderFailureDiagnostic; message: string; rootDirs: string[] } | undefined;
  const milestoneService =
    deps.workUsableMilestones ??
    new WorkUsableMilestoneService(typeof deps.db?.transaction === 'function' ? deps.db : null);

  const emitExportTerminalTelemetry = async (params: {
    jobState: 'completed' | 'failed' | 'cancelled';
    terminalAt: Date;
    durationMs: number;
    technicalCheck: 'passed' | 'failed' | 'unknown';
    failureStage?: string;
    errorCode?: string;
    renderFailure?: { diagnostic?: RenderFailureDiagnostic; message: string; rootDirs: string[] };
  }): Promise<void> => {
    if (telemetryEmitted || !deps.cloudTracking?.isEnabled()) return;
    telemetryEmitted = true;

    let externalWorkspaceId = payload.externalWorkspaceId ?? null;
    let workspaceType = normalizeWorkspaceType(payload.workspaceType ?? 'personal');
    if (!externalWorkspaceId) {
      try {
        const query = deps.db
          .select({
            externalWorkspaceId: workspaces.externalWorkspaceId,
            workspaceType: workspaces.workspaceType,
          })
          .from(workspaces)
          .where(eq(workspaces.id, workspaceId));
        const rows = typeof query?.limit === 'function' ? await query.limit(1) : await query;
        const ws = Array.isArray(rows) ? rows[0] : undefined;
        if (ws) {
          externalWorkspaceId = ws.externalWorkspaceId ?? null;
          workspaceType = normalizeWorkspaceType(ws.workspaceType);
        }
      } catch {
        // Best-effort workspace lookup for telemetry enrichment
      }
    }

    let hasManualEdit = payload.hasManualEdit;
    let workCreatedAt: Date | null = null;
    if (hasManualEdit === undefined || params.jobState === 'completed') {
      try {
        const query = deps.db
          .select({
            hasManualEdit: trackingWorks.hasManualEdit,
            createdAt: trackingWorks.createdAt,
          })
          .from(trackingWorks)
          .where(eq(trackingWorks.workId, projectId));
        const rows = typeof query?.limit === 'function' ? await query.limit(1) : await query;
        const workMeta = Array.isArray(rows) ? rows[0] : undefined;
        if (workMeta) {
          if (hasManualEdit === undefined) hasManualEdit = workMeta.hasManualEdit;
          workCreatedAt = workMeta.createdAt;
        }
      } catch {
        // Best-effort work metadata lookup
      }
    }
    const resolvedHasManualEdit = Boolean(hasManualEdit);
    const caller: V2Caller = payload.caller ?? (exportRoute === 'mcp' ? 'external_client' : 'user');
    const clientApp = caller === 'external_client' ? normalizeClientApp(payload.clientApp).clientApp : undefined;
    const v2Format: V2ExportFormat = format === 'webm' || format === 'gif' ? format : 'mp4';
    const chatId = sanitizeV2EntityId(payload.chatId);
    const traceId = sanitizeV2EntityId(payload.traceId) ?? jobId;
    const outcome =
      params.jobState === 'completed'
        ? 'success'
        : params.jobState === 'cancelled'
          ? 'cancelled'
          : 'failure';
    const failInfo =
      outcome === 'failure'
        ? classifyExportFailure(params.failureStage, params.errorCode, params.renderFailure)
        : undefined;

    const actor = {
      accountId: actorUserId,
      workspaceId: externalWorkspaceId,
      workspaceType,
      studio: 'motion' as const,
      workType: 'motion' as const,
      surface: caller === 'external_client' ? ('external_mcp' as const) : ('cloud_web' as const),
      traceId,
      ...(isSynthetic ? { isSynthetic: true } : {}),
    };

    deps.cloudTracking.trackExportFinished(
      actor,
      {
        export_id: jobId,
        attempt_no: payload.attemptNo ?? 1,
        work_id: projectId,
        format: v2Format,
        has_manual_edit: resolvedHasManualEdit,
        ...(chatId ? { chat_id: chatId } : {}),
        caller,
        ...(clientApp ? { client_app: clientApp } : {}),
        outcome,
        ...(failInfo
          ? {
              failure_stage: failInfo.failureStage,
              failure_code: failInfo.failureCode,
              failure_category: failInfo.failureCategory,
            }
          : {}),
        duration_ms: Math.max(0, Math.round(params.durationMs)),
      },
      { occurredAt: params.terminalAt },
    );

    if (params.jobState === 'completed') {
      try {
        const milestone = await milestoneService.recordUsableReached({
          workId: projectId,
          workType: 'motion',
          dedupKey: `export:${jobId}`,
          verification: 'export_completed',
          hasManualEdit: resolvedHasManualEdit,
          chatId: chatId ?? null,
          workCreatedAt,
          now: params.terminalAt,
        });
        if (milestone.inserted) {
          deps.cloudTracking.trackWorkUsableReached(
            actor,
            {
              work_id: projectId,
              usable_seq: milestone.usableSeq,
              verification: 'export_completed',
              has_manual_edit: resolvedHasManualEdit,
              ...(chatId ? { chat_id: chatId } : {}),
              since_created_ms: milestone.sinceCreatedMs,
            },
            { occurredAt: params.terminalAt },
          );
        }
      } catch {
        // Best-effort milestone recording; never fail a completed export.
      }
    }
  };

  const publishProgress = async (
    state: JobProgressEvent['state'],
    stage: string,
    progress: number,
    extra: Partial<JobProgressEvent> = {},
  ) => {
    const nowTs = Date.now();
    const jobEvent: JobProgressEvent = {
      jobId,
      workspaceId,
      projectId,
      kind: 'export_render',
      state,
      stage,
      progress,
      ts: nowTs,
      ...extra,
    };
    const projEvent: ProjectEvent = {
      type: 'render-updated',
      workspaceId,
      projectId,
      jobId,
      state,
      progress,
      stage,
      ts: nowTs,
    };
    await Promise.allSettled([
      deps.eventBus.publish(jobChannel(jobId), jobEvent),
      deps.eventBus.publish(projectChannel(workspaceId, projectId), projEvent),
    ]);
  };

  const checkpointStage = async (stage: string, progress: number) => {
    const updated = await deps.db
      .update(jobs)
      .set(asUpdate(jobs, { stage, progress, updatedAt: new Date() }))
      .where(
        and(
          eq(jobs.id, jobId),
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.claimToken, claimToken),
          eq(jobs.state, 'running'),
        ),
      )
      .returning({ id: jobs.id });
    if (updated.length === 0) {
      throw new Error('COMMAND_CANCELLED');
    }
    await publishProgress('running', stage, progress);
  };

  try {
    // 1. Acquire fencing claim_token atomically.
    const now = new Date();
    const claimedRows = await deps.db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'running',
          stage: 'hydrating',
          progress: 5,
          workerId: deps.workerId,
          claimToken,
          startedAt: now,
          updatedAt: now,
        }),
      )
      .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.state, 'queued')))
      .returning();

    if (claimedRows.length === 0) {
      deps.logger.info('Skipping export_render job (not queued)', { jobId, workspaceId });
      return { skipped: true, jobId };
    }
    claimed = true;
    const claimedRow = claimedRows[0];
    const claimedInput = (claimedRow.inputPayload ?? {}) as Record<string, unknown>;
    isSynthetic = isSynthetic || isJobInputSynthetic(claimedInput);
    const queueWaitSeconds = computeQueueWaitSeconds(claimedRow.createdAt, claimedRow.startedAt ?? now);
    if (queueWaitSeconds !== null) {
      recordMotionRenderQueueWait({
        waitSeconds: queueWaitSeconds,
        surface,
        synthetic: isSynthetic,
      });
    }
    if (!actorUserId) {
      if (typeof claimedInput.accountId === 'string') {
        actorUserId = claimedInput.accountId;
      } else if (typeof claimedInput.userId === 'string') {
        actorUserId = claimedInput.userId;
      }
    }
    if (!payload.exportRoute && claimedInput.exportRoute === 'mcp') {
      exportRoute = 'mcp';
    }

    // 2. Listen for Redis cancellation signals immediately after claiming.
    unsubscribeCancel = await deps.eventBus.subscribe(cancelChannel(jobId), (event) => {
      if (event && typeof event === 'object' && 'cancelReason' in event) {
        cancelReason = normalizeMotionExportCancelReason((event as { cancelReason?: unknown }).cancelReason);
      }
      abortController.abort(new Error('COMMAND_CANCELLED'));
    });

    await publishProgress('running', 'hydrating', 5);

    // 3. Allocate only after claiming so failures use the normal terminal path.
    const renderRootDir = await createRenderRoot(deps.tmpBaseDir ?? os.tmpdir(), 'render');
    cleanupDir = renderRootDir;
    const projectDir = path.join(renderRootDir, 'project');
    const ephemeralHomeDir = path.join(renderRootDir, 'home');
    const ephemeralTmpDir = path.join(renderRootDir, 'tmp');
    const outputDir = path.join(renderRootDir, 'out');
    const outputFilePath = path.join(outputDir, safeOutputName);
    await Promise.all([
      mkdir(projectDir, { recursive: true, mode: 0o700 }),
      mkdir(ephemeralHomeDir, { recursive: true, mode: 0o700 }),
      mkdir(ephemeralTmpDir, { recursive: true, mode: 0o700 }),
      mkdir(outputDir, { recursive: true, mode: 0o700 }),
    ]);

    const snapshotRows = await deps.db
      .select({
        path: projectVersionFiles.path,
        blobScope: projectVersionFiles.blobScope,
        sha256: projectVersionFiles.sha256,
        sizeBytes: projectVersionFiles.sizeBytes,
        mimeType: projectVersionFiles.mimeType,
      })
      .from(projectVersionFiles)
      .where(
        and(
          eq(projectVersionFiles.versionId, versionId),
          eq(projectVersionFiles.workspaceId, workspaceId),
          eq(projectVersionFiles.projectId, projectId),
        ),
      );

    if (snapshotRows.length === 0) {
      throw new CloudError('NOT_FOUND', `Frozen version snapshot ${versionId} has no files`, { status: 404 });
    }

    await hydrateSnapshotFilesToDir({
      storage: deps.storage,
      workspaceId,
      projectDir,
      compositionPath,
      files: snapshotRows.map((row) => ({
        path: row.path,
        blobScope: row.blobScope,
        sha256: row.sha256,
        sizeBytes: Number(row.sizeBytes),
        mimeType: row.mimeType,
      })),
      onlyReferencedMedia: true,
    });

    abortController.signal.throwIfAborted();

    // 4. Start per-job pinned-IP egress guard proxy, build strict stripped env (NO secrets!), and spawn hyperframes render.
    failureStage = 'render';
    failureCode = 'EXPORT_RENDER_FAILED';
    await checkpointStage('rendering', 15);

    const startProxy = deps.startEgressProxyFn ?? startRenderEgressProxy;
    egressProxy = await startProxy({
      dnsCache: deps.egressDnsCache,
      logger: deps.logger,
      jobId,
    });

    const renderEnv = buildRenderSubprocessEnv({
      ephemeralHomeDir,
      ephemeralTmpDir,
      fontCacheDir: path.join(ephemeralHomeDir, 'fonts'),
      egressProxyUrl: egressProxy.url,
      sourceEnv: deps.sourceEnv,
    });
    assertRenderSubprocessEnvClean(renderEnv);

    const captureTuning = resolveRenderCaptureTuning({
      captureWorkers: deps.captureWorkers,
      concurrency: deps.concurrency,
      sourceEnv: deps.sourceEnv,
    });
    deps.logger.info('Resolved export render capture tuning', {
      jobId,
      workers: captureTuning.workers,
      disableLowMemoryMode: captureTuning.disableLowMemoryMode,
      disableBrowserGpu: captureTuning.disableBrowserGpu,
      cpuLimit: captureTuning.cpuLimit,
      memoryLimitMb: captureTuning.memoryLimitMb,
      source: captureTuning.source,
    });

    // hyperframes@0.9.7 CLI's readCompositionFps does not descend into <template> content, so
    // without an explicit --fps it silently defaults to 30 fps even when the template scene or
    // its index.html host shell declares another data-fps. Forward the authored default so CLI
    // rendering and post-render expectation verification always agree.
    let renderSettings = payload.settings;
    if (compositionPath !== 'index.html' && !extractValidFpsSetting(payload.settings)) {
      const templateDefaultFps = await resolveTemplateDefaultFps(runtimeRoot, projectDir, compositionPath).catch(
        () => undefined,
      );
      if (templateDefaultFps) {
        renderSettings = { ...(payload.settings ?? {}), fps: templateDefaultFps };
      }
    }

    const renderArgs = buildRenderExportArgs({
      compositionPath,
      outputFilePath,
      format,
      settings: renderSettings,
      workers: captureTuning.workers,
      disableLowMemoryMode: captureTuning.disableLowMemoryMode,
      disableBrowserGpu: captureTuning.disableBrowserGpu,
    });

    let lastPublishAt = 0;
    let lastDbPersistAt = 0;
    let lastScaledProgress = 15;
    let lastStage = 'rendering';
    let lastStagePhase = renderStagePhaseKey(lastStage);
    let lastPersistedProgress = 15;
    let lastPersistedStage = 'rendering';
    let renderActive = true;
    let pendingDbPersist: Promise<void> | null = null;
    let redisPublishChain: Promise<void> = Promise.resolve();

    const enqueueRedisProgressPublish = (stage: string, progress: number) => {
      redisPublishChain = redisPublishChain
        .then(() => {
          if (abortController.signal.aborted) return;
          return publishProgress('running', stage, progress);
        })
        .catch(() => undefined);
    };

    const persistRenderProgress = (stage: string, progress: number) => {
      if (!renderActive || pendingDbPersist) return;
      lastDbPersistAt = Date.now();
      lastPersistedProgress = progress;
      lastPersistedStage = stage;
      pendingDbPersist = Promise.resolve()
        .then(() =>
          deps.db
            .update(jobs)
            .set(asUpdate(jobs, { stage, progress, updatedAt: new Date() }))
            .where(
              and(
                eq(jobs.id, jobId),
                eq(jobs.workspaceId, workspaceId),
                eq(jobs.claimToken, claimToken),
                eq(jobs.state, 'running'),
              ),
            ),
        )
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          pendingDbPersist = null;
        });
    };

    const runRender = deps.runRenderCommand ?? runHyperframesIsolated;
    let renderResult: CommandResult;
    try {
      renderResult = await runRender(runtimeRoot, projectDir, renderArgs, {
        env: renderEnv,
        timeoutMs: RENDER_TIMEOUT_MS,
        signal: abortController.signal,
        onStdoutLine: (line) => {
          if (!renderActive) return;
          const parsed = parseRenderProgressLine(line);
          if (!parsed) return;
          const candidateProgress =
            parsed.progress !== undefined
              ? Math.max(15, Math.min(85, Math.round(15 + parsed.progress * 0.7)))
              : lastScaledProgress;
          const scaledProgress = Math.max(lastScaledProgress, candidateProgress);
          const nextStage = parsed.stage ?? lastStage;
          if (scaledProgress === lastScaledProgress && nextStage === lastStage) return;

          const nextPhase = renderStagePhaseKey(nextStage);
          const phaseChanged = nextPhase !== lastStagePhase;
          const nowMs = Date.now();
          if (!phaseChanged && lastPublishAt !== 0 && nowMs - lastPublishAt < PROGRESS_PUBLISH_MIN_INTERVAL_MS) {
            return;
          }
          lastPublishAt = nowMs;
          lastScaledProgress = scaledProgress;
          lastStage = nextStage;
          lastStagePhase = nextPhase;
          enqueueRedisProgressPublish(nextStage, scaledProgress);

          if (
            (phaseChanged || lastDbPersistAt === 0 || nowMs - lastDbPersistAt >= PROGRESS_DB_PERSIST_MIN_INTERVAL_MS) &&
            (scaledProgress > lastPersistedProgress || nextStage !== lastPersistedStage)
          ) {
            persistRenderProgress(nextStage, scaledProgress);
          }
        },
      });
    } finally {
      renderActive = false;
      await Promise.allSettled([redisPublishChain, pendingDbPersist]);
    }

    const renderLogContent = `${renderResult.stdout}\n${renderResult.stderr}`.trim() + '\n';
    const logKey = exportKey(workspaceId, jobId, 'render.log');
    const logBytes = Buffer.from(renderLogContent, 'utf8');
    await deps.storage.putObject(logKey, logBytes, 'text/plain; charset=utf-8', logBytes.byteLength).catch(() => {});

    if (renderResult.code !== 0) {
      renderFailure = {
        diagnostic: parseRenderDiagnostic(renderResult.stdout),
        message: (renderResult.stderr || renderResult.stdout).slice(-ISOLATED_STDERR_MAX_CHARS),
        // hyperframes may print paths under the resolved root (e.g. a symlinked tmp directory).
        rootDirs: [renderRootDir, await realpath(renderRootDir).catch(() => renderRootDir)],
      };
      throw new Error(
        `Hyperframes render exited with code ${renderResult.code}: ${(renderResult.stderr || renderResult.stdout).slice(-1800)}`,
      );
    }

    // 5. Output sanity + technical verification via scripts/verify-export.ts.
    failureStage = 'output';
    failureCode = 'EXPORT_OUTPUT_INVALID';
    await verifyContainerHeader(outputFilePath, format);

    let verificationReport: VerificationReport | undefined;
    if (format === 'mp4') {
      failureStage = 'verification';
      failureCode = 'EXPORT_VERIFICATION_FAILED';
      await checkpointStage('verifying', 88);

      const expectation = payload.expected
        ? payload.expected
        : applyRenderSettingsToExpectation(
            deps.extractExpectationFn
              ? await deps.extractExpectationFn(runtimeRoot, projectDir, compositionPath)
              : await snapshotExportExpectationIsolated(runtimeRoot, projectDir, compositionPath, {
                  env: renderEnv,
                  timeoutMs: 60_000,
                  signal: abortController.signal,
                }),
            payload.settings,
          );

      const verifyFn =
        deps.verifyExportFn ??
        ((file: string, exp: ExportExpectation, signal?: AbortSignal) =>
          verifyExport(file, exp, verificationBinaries(), signal));

      verificationReport = await verifyFn(outputFilePath, expectation, abortController.signal);
      if (verificationReport.status !== 'passed') {
        if (verificationReport.status === 'blocked') {
          failureCode = 'EXPORT_VERIFICATION_BLOCKED';
        }
        throw new Error(`EXPORT_VERIFICATION_FAILED: ${JSON.stringify(verificationReport.checks)}`);
      }
    }

    // 6. Upload verified MP4 to tenant S3 export keyspace and finalize with fencing check.
    failureStage = 'uploading';
    failureCode = 'EXPORT_UPLOAD_FAILED';
    await checkpointStage('uploading', 94);

    const outputStat = await stat(outputFilePath);
    const outputSha256 = verificationReport?.sha256 ?? (await computeFileSha256(outputFilePath));
    const outputKey = exportKey(workspaceId, jobId, safeOutputName);
    const mimeType = mimeTypeForExportFormat(format);

    await deps.storage.putObject(outputKey, createReadStream(outputFilePath), mimeType, outputStat.size);
    uploadedOutputKey = outputKey;

    const durationMs = Date.now() - startedMs;
    const resultJson: Record<string, unknown> = {
      s3Key: outputKey,
      logS3Key: logKey,
      outputName: mediaFilename(path.basename(payload.outputName), `.${format}`),
      format,
      mimeType,
      bytes: outputStat.size,
      sha256: outputSha256,
      durationMs,
      ...(verificationReport ? { verification: verificationReport } : {}),
    };

    const finishNow = new Date();
    const finalized = await deps.db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'completed',
          stage: 'completed',
          progress: 100,
          resultJson,
          terminalAt: finishNow,
          updatedAt: finishNow,
        }),
      )
      .where(
        and(
          eq(jobs.id, jobId),
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.claimToken, claimToken),
          eq(jobs.state, 'running'),
        ),
      )
      .returning({ id: jobs.id });

    if (finalized.length === 0) {
      // Job was cancelled while uploading; delete uploaded artifact and transition cleanly to cancelled.
      await deps.storage.deleteObject(outputKey).catch(() => {});
      uploadedOutputKey = null;
      const cancelledRows = await deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'cancelled',
            stage: 'cancelled',
            terminalAt: finishNow,
            updatedAt: finishNow,
          }),
        )
        .where(
          and(
            eq(jobs.id, jobId),
            eq(jobs.workspaceId, workspaceId),
            eq(jobs.claimToken, claimToken),
            eq(jobs.state, 'cancelling'),
          ),
        )
        .returning({ id: jobs.id, resultJson: jobs.resultJson });
      if (!Array.isArray(cancelledRows) || cancelledRows.length > 0) {
        const effectiveReason = resolvePersistedCancelReason(cancelledRows[0]?.resultJson, cancelReason);
        recordTerminalOutcomeOnce(motionExportCancelOutcome(effectiveReason));
      }
      await publishProgress('cancelled', 'cancelled', 0);
      await emitExportTerminalTelemetry({
        jobState: 'cancelled',
        terminalAt: finishNow,
        durationMs: Math.max(0, Date.now() - startedMs),
        technicalCheck: 'unknown',
      });
      return { jobId, state: 'cancelled' };
    }

    recordTerminalOutcomeOnce('completed');

    // The video is also saved to the asset library by the media worker unless the caller explicitly skips it
    // (for example, internal game trailer renders). A failed enqueue leaves the export complete with archive=null so
    // the Studio UI can still offer a manual save button without rendering again.
    let initialArchive: unknown = null;
    if (deps.queues && !payload.skipArchive) {
      initialArchive = await requestExportArchive({ db: deps.db, queues: deps.queues }, { workspaceId, exportJobId: jobId })
        .catch((error: unknown) => {
          deps.logger.warn('Failed to request saving the export to the asset library', { jobId, workspaceId, error });
          return null;
        });
    }

    const completedPayload = { ...resultJson, archive: initialArchive };
    await publishProgress('completed', 'completed', 100, { resultJson: completedPayload });
    await emitExportTerminalTelemetry({
      jobState: 'completed',
      terminalAt: finishNow,
      durationMs,
      technicalCheck: format === 'mp4' && verificationReport?.status === 'passed' ? 'passed' : 'unknown',
    });
    return { jobId, state: 'completed', ...resultJson };
  } catch (error) {
    if (claimed) {
      const isCancelled =
        abortController.signal.aborted || (error instanceof Error && error.message === 'COMMAND_CANCELLED');
      const errCode = (error as NodeJS.ErrnoException | undefined)?.code;
      if (failureStage === 'render' && errCode === 'COMMAND_TIMEOUT') {
        failureCode = 'EXPORT_RENDER_TIMEOUT';
      } else if (failureStage === 'output' && errCode === 'ENOENT') {
        failureCode = 'EXPORT_OUTPUT_MISSING';
      }

      if (uploadedOutputKey) {
        await deps.storage.deleteObject(uploadedOutputKey).catch(() => {});
      }

      const failNow = new Date();
      if (isCancelled) {
        let finalizedCancel = false;
        let persistedCancelResult: unknown;
        try {
          const cancelledRows = await deps.db
            .update(jobs)
            .set(
              asUpdate(jobs, {
                state: 'cancelled',
                stage: 'cancelled',
                terminalAt: failNow,
                updatedAt: failNow,
              }),
            )
            .where(
              and(
                eq(jobs.id, jobId),
                eq(jobs.workspaceId, workspaceId),
                eq(jobs.claimToken, claimToken),
                inArray(jobs.state, ['running', 'cancelling']),
              ),
            )
            .returning({ id: jobs.id, resultJson: jobs.resultJson });
          finalizedCancel = !Array.isArray(cancelledRows) || cancelledRows.length > 0;
          persistedCancelResult = Array.isArray(cancelledRows) ? cancelledRows[0]?.resultJson : undefined;
        } catch {
          // Best-effort terminal persistence during error handling.
        }
        if (finalizedCancel) {
          const effectiveReason = resolvePersistedCancelReason(persistedCancelResult, cancelReason);
          recordTerminalOutcomeOnce(motionExportCancelOutcome(effectiveReason));
        }
        await publishProgress('cancelled', 'cancelled', 0);
        await emitExportTerminalTelemetry({
          jobState: 'cancelled',
          terminalAt: failNow,
          durationMs: Math.max(0, Date.now() - startedMs),
          technicalCheck: 'unknown',
        });
      } else {
        const errorMessage = error instanceof Error ? error.message : 'Export render failed';
        let finalizedFail = false;
        let finalizedCancelOnFailure = false;
        let persistedCancelResultOnFailure: unknown;
        try {
          const failedRows = await deps.db
            .update(jobs)
            .set(
              asUpdate(jobs, {
                state: 'failed',
                stage: 'failed',
                failureStage,
                errorCode: failureCode,
                errorMessage,
                terminalAt: failNow,
                updatedAt: failNow,
              }),
            )
            .where(
              and(
                eq(jobs.id, jobId),
                eq(jobs.workspaceId, workspaceId),
                eq(jobs.claimToken, claimToken),
                eq(jobs.state, 'running'),
              ),
            )
            .returning({ id: jobs.id });
          finalizedFail = !Array.isArray(failedRows) || failedRows.length > 0;
          if (!finalizedFail) {
            // If the API already persisted `cancelling` while the Redis cancel event was dropped or
            // delayed, finalize as `cancelled` instead of overwriting the user's cancellation.
            const cancelledRows = await deps.db
              .update(jobs)
              .set(
                asUpdate(jobs, {
                  state: 'cancelled',
                  stage: 'cancelled',
                  terminalAt: failNow,
                  updatedAt: failNow,
                }),
              )
              .where(
                and(
                  eq(jobs.id, jobId),
                  eq(jobs.workspaceId, workspaceId),
                  eq(jobs.claimToken, claimToken),
                  eq(jobs.state, 'cancelling'),
                ),
              )
              .returning({ id: jobs.id, resultJson: jobs.resultJson });
            finalizedCancelOnFailure = Array.isArray(cancelledRows) && cancelledRows.length > 0;
            persistedCancelResultOnFailure = finalizedCancelOnFailure ? cancelledRows[0]?.resultJson : undefined;
          }
        } catch {
          // Best-effort terminal persistence during error handling.
        }
        if (finalizedCancelOnFailure) {
          const effectiveReason = resolvePersistedCancelReason(persistedCancelResultOnFailure, cancelReason);
          recordTerminalOutcomeOnce(motionExportCancelOutcome(effectiveReason));
          await publishProgress('cancelled', 'cancelled', 0);
          await emitExportTerminalTelemetry({
            jobState: 'cancelled',
            terminalAt: failNow,
            durationMs: Math.max(0, Date.now() - startedMs),
            technicalCheck: 'unknown',
          });
        } else {
          if (finalizedFail) {
            const terminalOutcome: MotionExportOutcome =
              errCode === 'COMMAND_TIMEOUT' || failureCode.toUpperCase().includes('TIMEOUT') ? 'timeout' : 'failed';
            recordTerminalOutcomeOnce(terminalOutcome);
          }
          await publishProgress('failed', 'failed', 0, {
            errorCode: failureCode,
            errorMessage,
          });
          await emitExportTerminalTelemetry({
            jobState: 'failed',
            terminalAt: failNow,
            durationMs: Math.max(0, Date.now() - startedMs),
            technicalCheck: failureStage === 'verification' ? 'failed' : 'unknown',
            failureStage,
            errorCode: failureCode,
            renderFailure,
          });
        }
      }
    }
    throw error;
  } finally {
    if (egressProxy) {
      const proxyStats = egressProxy.getStats();
      if (proxyStats.blockedRequests > 0 || proxyStats.dnsRateLimited > 0) {
        deps.logger.warn('Render egress guard proxy summary', {
          jobId,
          ...proxyStats,
        });
      }
      await egressProxy.close().catch(() => {});
    }
    if (unsubscribeCancel) {
      await unsubscribeCancel().catch(() => {});
    }
    if (cleanupDir) await rm(cleanupDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function defaultRenderCompositionThumbnail(params: {
  runtimeRoot: string;
  projectDir: string;
  compositionPath: string;
  outputPngPath: string;
  timeSec: number;
  width: number;
  height: number;
  env: Record<string, string>;
  signal?: AbortSignal;
}): Promise<void> {
  // Use hyperframes@0.9.7 built-in `snapshot` subcommand in stripped env so Chromium executes
  // strictly inside the allowlisted env without leaking worker secrets.
  const framesDir = path.join(path.dirname(params.outputPngPath), 'frames');
  await mkdir(framesDir, { recursive: true, mode: 0o700 });
  const compositionId = await prepareThumbnailEntry(params.projectDir, params.compositionPath);
  const args = buildThumbnailSnapshotArgs({
    framesDir,
    timeSec: params.timeSec,
    compositionId,
  });

  const result = await runHyperframesIsolated(params.runtimeRoot, params.projectDir, args, {
    env: params.env,
    timeoutMs: THUMBNAIL_TIMEOUT_MS,
    signal: params.signal,
  });
  if (result.code !== 0) {
    throw new Error(`Composition thumbnail snapshot failed: ${(result.stderr || result.stdout).slice(-1000)}`);
  }

  const allPngs = (await readdir(framesDir))
    .filter((name) => name.toLowerCase().endsWith('.png') && !name.includes('contact'))
    .sort();
  const targetPng = allPngs.find((name) => name.startsWith('at-')) ?? allPngs[0];
  if (!targetPng) {
    throw new Error('Composition thumbnail snapshot produced no PNG frames');
  }

  const rawFrame = await readFile(path.join(framesDir, targetPng));
  const resized = await sharp(rawFrame)
    .resize({
      width: params.width,
      height: params.height,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  await writeFile(params.outputPngPath, resized, { mode: 0o600 });
}

/**
 * Execute a `render_thumbnail` job on `worker-render`:
 * Hydrates snapshot into ephemeral `om-thumb-<random>`, injects Studio parity scripts,
 * renders PNG via strictly stripped env, uploads to `compThumbnailKey(wid, projectId, cacheKey)`,
 * and ALWAYS wipes `/tmp` in `finally`.
 */
export async function processRenderThumbnailJob(
  deps: RenderExportDeps,
  payload: RenderExportPayloadMap['render_thumbnail'],
): Promise<{ key: string; bytes: number }> {
  const thumbRootDir = await createRenderRoot(deps.tmpBaseDir ?? os.tmpdir(), 'thumb');
  const projectDir = path.join(thumbRootDir, 'project');
  const ephemeralHomeDir = path.join(thumbRootDir, 'home');
  const ephemeralTmpDir = path.join(thumbRootDir, 'tmp');
  const outputPngPath = path.join(thumbRootDir, 'thumb.png');
  const runtimeRoot = deps.runtimeRoot ?? pluginRoot;
  let egressProxy: RenderEgressProxyHandle | null = null;

  try {
    await Promise.all([
      mkdir(projectDir, { recursive: true, mode: 0o700 }),
      mkdir(ephemeralHomeDir, { recursive: true, mode: 0o700 }),
      mkdir(ephemeralTmpDir, { recursive: true, mode: 0o700 }),
    ]);

    const snapshotFiles: HydratedSnapshotFile[] = payload.versionId
      ? (
          await deps.db
            .select({
              path: projectVersionFiles.path,
              blobScope: projectVersionFiles.blobScope,
              sha256: projectVersionFiles.sha256,
              sizeBytes: projectVersionFiles.sizeBytes,
              mimeType: projectVersionFiles.mimeType,
            })
            .from(projectVersionFiles)
            .where(
              and(
                eq(projectVersionFiles.versionId, payload.versionId),
                eq(projectVersionFiles.workspaceId, payload.workspaceId),
                eq(projectVersionFiles.projectId, payload.projectId),
              ),
            )
        ).map((row) => ({ ...row, sizeBytes: Number(row.sizeBytes) }))
      : (
          await deps.db
            .select({
              path: projectFiles.path,
              blobScope: projectFiles.blobScope,
              sha256: projectFiles.sha256,
              sizeBytes: projectFiles.sizeBytes,
              mimeType: projectFiles.mimeType,
            })
            .from(projectFiles)
            .where(
              and(
                eq(projectFiles.workspaceId, payload.workspaceId),
                eq(projectFiles.projectId, payload.projectId),
              ),
            )
        ).map((row) => ({ ...row, sizeBytes: Number(row.sizeBytes) }));

    if (snapshotFiles.length === 0) {
      throw new CloudError('NOT_FOUND', 'No project files found to render composition thumbnail', { status: 404 });
    }

    await hydrateSnapshotFilesToDir({
      storage: deps.storage,
      workspaceId: payload.workspaceId,
      projectDir,
      compositionPath: payload.compositionPath,
      files: snapshotFiles,
      onlyReferencedMedia: true,
    });

    const startProxy = deps.startEgressProxyFn ?? startRenderEgressProxy;
    egressProxy = await startProxy({
      dnsCache: deps.egressDnsCache,
      logger: deps.logger,
      jobId: `thumb:${payload.projectId}:${payload.cacheKey}`,
    });

    const renderEnv = buildRenderSubprocessEnv({
      ephemeralHomeDir,
      ephemeralTmpDir,
      fontCacheDir: path.join(ephemeralHomeDir, 'fonts'),
      egressProxyUrl: egressProxy.url,
      sourceEnv: deps.sourceEnv,
    });
    assertRenderSubprocessEnvClean(renderEnv);

    if (deps.renderThumbnailFn) {
      await deps.renderThumbnailFn({
        projectDir,
        compositionPath: payload.compositionPath,
        outputPngPath,
        timeSec: payload.timeSec,
        width: payload.width,
        height: payload.height,
        env: renderEnv,
      });
    } else {
      await defaultRenderCompositionThumbnail({
        runtimeRoot,
        projectDir,
        compositionPath: payload.compositionPath,
        outputPngPath,
        timeSec: payload.timeSec,
        width: payload.width,
        height: payload.height,
        env: renderEnv,
      });
    }

    const pngBytes = await readFile(outputPngPath);
    const destKey = compThumbnailKey(payload.workspaceId, payload.projectId, payload.cacheKey);
    await deps.storage.putObject(destKey, pngBytes, 'image/png', pngBytes.byteLength);
    return { key: destKey, bytes: pngBytes.byteLength };
  } finally {
    if (egressProxy) {
      const proxyStats = egressProxy.getStats();
      if (proxyStats.blockedRequests > 0 || proxyStats.dnsRateLimited > 0) {
        deps.logger.warn('Thumbnail render egress guard proxy summary', {
          projectId: payload.projectId,
          cacheKey: payload.cacheKey,
          ...proxyStats,
        });
      }
      await egressProxy.close().catch(() => {});
    }
    await rm(thumbRootDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function processRenderExportQueueJob<K extends RenderExportJobName>(
  deps: RenderExportDeps,
  name: K,
  payload: RenderExportPayloadMap[K],
): Promise<unknown> {
  if (name === 'export_render') {
    return processExportRenderJob(deps, payload as RenderExportPayloadMap['export_render']);
  }
  if (name === 'render_thumbnail') {
    return processRenderThumbnailJob(deps, payload as RenderExportPayloadMap['render_thumbnail']);
  }
  if (name === 'bake_catalog_filmstrips') {
    return processBakeCatalogFilmstripsJob(
      {
        storage: deps.storage,
        logger: deps.logger,
        bakeState: deps.bakeState,
        runtimeRoot: deps.runtimeRoot,
        sourceEnv: deps.sourceEnv,
        tmpBaseDir: deps.tmpBaseDir,
        fetchImpl: deps.fetchImpl,
        shouldYield: deps.shouldYieldCatalogBake,
        renderCompositionsFn: deps.renderCatalogCompositionsFn,
      },
      payload as RenderExportPayloadMap['bake_catalog_filmstrips'],
    );
  }
  if (name === 'game_trailer_record') {
    return processGameTrailerRecordJob(deps, payload as RenderExportPayloadMap['game_trailer_record']);
  }
  throw new Error(`Unknown render-export job: ${String(name)}`);
}

/**
 * Reconciles an `export_render` job that BullMQ permanently failed after worker loss / stall
 * (`maxStalledCount` exceeded). Uses atomic CAS updates (`running -> failed`, `cancelling -> cancelled`)
 * so normal worker finalization or Studio orphan reconciliation never double-counts outcomes.
 */
export async function reconcileStalledExportRenderFailure(params: {
  readonly db: Database;
  readonly eventBus?: Pick<RedisEventBus, 'publish'>;
  readonly jobId: string;
  readonly workspaceId: string;
  readonly projectId?: string | null;
  readonly surface?: StabilitySurface;
  readonly isSynthetic?: boolean;
}): Promise<'failed' | 'cancelled' | 'noop'> {
  const surface = normalizeStabilitySurface(params.surface);
  const now = new Date();

  const failedRows = await params.db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'failed',
        stage: 'failed',
        failureStage: 'render',
        errorCode: 'EXPORT_WORKER_LOST',
        errorMessage: 'Render worker disconnected before finishing the export.',
        terminalAt: now,
        updatedAt: now,
      }),
    )
    .where(
      and(
        eq(jobs.id, params.jobId),
        eq(jobs.workspaceId, params.workspaceId),
        eq(jobs.kind, 'export_render'),
        eq(jobs.state, 'running'),
      ),
    )
    .returning({ id: jobs.id, projectId: jobs.projectId, inputPayload: jobs.inputPayload });

  if (failedRows.length > 0) {
    const synthetic = params.isSynthetic === true || isJobInputSynthetic(failedRows[0]?.inputPayload);
    recordMotionExportOutcome({ outcome: 'failed', surface, synthetic });
    if (params.eventBus) {
      await params.eventBus
        .publish(jobChannel(params.jobId), {
          jobId: params.jobId,
          workspaceId: params.workspaceId,
          projectId: failedRows[0]?.projectId ?? params.projectId ?? undefined,
          kind: 'export_render',
          state: 'failed',
          stage: 'failed',
          progress: 0,
          errorCode: 'EXPORT_WORKER_LOST',
          errorMessage: 'Render worker disconnected before finishing the export.',
          ts: now.getTime(),
        } satisfies JobProgressEvent)
        .catch(() => {
          // fail-open: progress event publication after terminal DB write is best-effort
        });
    }
    return 'failed';
  }

  const cancelledRows = await params.db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'cancelled',
        stage: 'cancelled',
        terminalAt: now,
        updatedAt: now,
      }),
    )
    .where(
      and(
        eq(jobs.id, params.jobId),
        eq(jobs.workspaceId, params.workspaceId),
        eq(jobs.kind, 'export_render'),
        eq(jobs.state, 'cancelling'),
      ),
    )
    .returning({ id: jobs.id, projectId: jobs.projectId, inputPayload: jobs.inputPayload, resultJson: jobs.resultJson });

  if (cancelledRows.length > 0) {
    const synthetic = params.isSynthetic === true || isJobInputSynthetic(cancelledRows[0]?.inputPayload);
    const reason = resolvePersistedCancelReason(cancelledRows[0]?.resultJson, 'user_cancelled');
    recordMotionExportOutcome({ outcome: motionExportCancelOutcome(reason), surface, synthetic });
    if (params.eventBus) {
      await params.eventBus
        .publish(jobChannel(params.jobId), {
          jobId: params.jobId,
          workspaceId: params.workspaceId,
          projectId: cancelledRows[0]?.projectId ?? params.projectId ?? undefined,
          kind: 'export_render',
          state: 'cancelled',
          stage: 'cancelled',
          progress: 0,
          ts: now.getTime(),
        } satisfies JobProgressEvent)
        .catch(() => {
          // fail-open: progress event publication after terminal DB write is best-effort
        });
    }
    return 'cancelled';
  }

  return 'noop';
}
