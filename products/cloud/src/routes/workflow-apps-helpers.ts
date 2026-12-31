import { Readable } from 'node:stream';
import { createDeflateRaw } from 'node:zlib';
import type { Context } from 'hono';
import { detectRasterImageMime } from '../../shared/raster-image-mime.ts';
import { validDramaTarget } from '../../shared/drama-ad-target.ts';
import { parseDramaVisuals, parseImageReference } from '../services/workflow-app-drama-visual.ts';
import {
  workflowAssetContentPath,
  type CreateWorkflowAppInput,
  type WorkflowAppArtifactRecord,
  type WorkflowAppConfig,
  type WorkflowAppOrchestratorKind,
  type WorkflowAppRunInput,
  type WorkflowAppRunMode,
  type WorkflowAppRunRecord,
  type WorkflowAppUiMode,
  type WorkflowAppVisibility,
} from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { singleByteRange } from '../../shared/byte-range.ts';
import { validateSafeFilename } from '../services/asset-library-validation.ts';
import type { ResolveDramaProducts } from '../services/workflow-app-drama-ad.ts';
import type { WorkflowAppAssetByteReader } from '../services/workflow-app-runner.ts';
import {
  WORKFLOW_APP_LIMITS,
  WORKFLOW_APP_ORCHESTRATOR_KINDS,
  WORKFLOW_APP_RUN_MODES,
  WORKFLOW_APP_UI_MODES,
  WORKFLOW_APP_VISIBILITIES,
} from '../services/workflow-apps-store.ts';

/**
 * Strips path separators, dot-segments, leading/trailing dots, and control characters so a
 * user-supplied run title can never produce a ZIP directory traversal entry (`..`, `../evil`, `.`).
 */
export function sanitizeZipFolderName(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f/\\]+/g, '_')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, 80);
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..')) {
    return 'pkg';
  }
  return cleaned;
}

export function sanitizeDownloadFilename(raw: string, ext: string): string {
  const safe = raw
    .replace(/[\u0000-\u001f\u007f/\\]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80);
  return `${safe || 'artifact'}.${ext}`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc: number, buf: Uint8Array): number {
  let c = crc >>> 0;
  for (let i = 0; i < buf.byteLength; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return c >>> 0;
}

function crc32(buf: Uint8Array): number {
  return (crc32Update(0xffffffff, buf) ^ 0xffffffff) >>> 0;
}

const ZIP_MAX_UINT32 = 0xffffffff;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_FLAG_UTF8 = 0x0800;
const ZIP_FLAG_DATA_DESCRIPTOR = 0x0008;

class ExportConsistencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportConsistencyError';
  }
}

function makeLocalZipHeader(
  nameLen: number,
  flags: number,
  method: number,
  checksum: number,
  compressedSize: number,
  uncompressedSize: number,
): Buffer {
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(flags, 6);
  localHeader.writeUInt16LE(method, 8);
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0, 12);
  localHeader.writeUInt32LE(checksum, 14);
  localHeader.writeUInt32LE(compressedSize, 18);
  localHeader.writeUInt32LE(uncompressedSize, 22);
  localHeader.writeUInt16LE(nameLen, 26);
  localHeader.writeUInt16LE(0, 28);
  return localHeader;
}

function makeZipDataDescriptor(checksum: number, compressedSize: number, uncompressedSize: number): Buffer {
  const descriptor = Buffer.alloc(16);
  descriptor.writeUInt32LE(0x08074b50, 0);
  descriptor.writeUInt32LE(checksum, 4);
  descriptor.writeUInt32LE(compressedSize, 8);
  descriptor.writeUInt32LE(uncompressedSize, 12);
  return descriptor;
}

function makeCentralZipHeader(
  nameLen: number,
  flags: number,
  method: number,
  checksum: number,
  compressedSize: number,
  uncompressedSize: number,
  localHeaderOffset: number,
): Buffer {
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(flags, 8);
  centralHeader.writeUInt16LE(method, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0, 14);
  centralHeader.writeUInt32LE(checksum, 16);
  centralHeader.writeUInt32LE(compressedSize, 20);
  centralHeader.writeUInt32LE(uncompressedSize, 24);
  centralHeader.writeUInt16LE(nameLen, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(localHeaderOffset, 42);
  return centralHeader;
}

function makeZipEocd(entryCount: number, centralDirSize: number, centralDirOffset: number): Buffer {
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return eocd;
}

export type StoredZipStreamSource =
  | { readonly kind: 'buffer'; readonly data: Buffer }
  | {
      readonly kind: 'stream';
      readonly body: AsyncIterable<Uint8Array>;
      readonly destroy?: () => void;
    };

export interface StoredZipStreamEntry {
  readonly name: string;
  readonly open: (signal?: AbortSignal) => Promise<StoredZipStreamSource | null>;
}

export type WorkflowAppAssetStreamReader = (input: {
  readonly auth?: AuthContext;
  readonly workspaceId: string;
  readonly assetId: string;
  readonly versionId: string;
  readonly signal?: AbortSignal;
}) => Promise<AsyncIterable<Uint8Array> | null>;

function destroyIterableSource(body: AsyncIterable<Uint8Array>): () => void {
  let destroyed = false;
  return () => {
    if (destroyed) return;
    destroyed = true;
    const maybeClosable = body as { destroy?: () => void; return?: () => Promise<unknown> };
    if (typeof maybeClosable.destroy === 'function') {
      maybeClosable.destroy();
      return;
    }
    if (typeof maybeClosable.return === 'function') {
      void maybeClosable.return().catch(() => {
        // fail-open: ignore async generator teardown error after disconnect.
      });
      return;
    }
    // Generic async iterable (e.g. wrapper object whose [Symbol.asyncIterator] holds an open iterator):
    // enter once and immediately return so its finally block releases the underlying connection.
    try {
      const iter = body[Symbol.asyncIterator]();
      if (typeof iter.return === 'function') {
        void iter
          .next()
          .catch(() => {
            // fail-open: ignore upstream read error during teardown.
          })
          .finally(() => {
            void iter.return?.().catch(() => {
              // fail-open: ignore iterator teardown error after disconnect.
            });
          });
      }
    } catch {
      // fail-open: ignore teardown errors on already-closed iterables.
    }
  };
}

/**
 * Streams a standards-compliant ZIP archive with UTF-8 filename flags.
 * In-memory buffers emit STORE entries with exact sizes in the local header; streamed entries
 * emit level-0 (uncompressed) DEFLATE with bit-3 Data Descriptors (`0x08074b50`) so bytes flow
 * with O(1) server memory, pull-driven backpressure, and full compatibility across macOS Archive
 * Utility, Windows Explorer, Python zipfile, unzip, and Java ZipInputStream.
 */
export async function createStoredZipStream(
  candidates: readonly StoredZipStreamEntry[],
  options?: { readonly signal?: AbortSignal },
): Promise<ReadableStream<Uint8Array> | null> {
  for (const candidate of candidates) {
    assertSafeZipEntryName(candidate.name);
  }

  const signal = options?.signal;
  const destroySource = (source: StoredZipStreamSource | null | undefined) => {
    if (source?.kind === 'stream') {
      source.destroy?.();
    }
  };

  let firstOpened: { readonly name: string; readonly source: StoredZipStreamSource } | null = null;
  let nextIndex = 0;
  while (nextIndex < candidates.length && !firstOpened) {
    if (signal?.aborted) return null;
    const candidate = candidates[nextIndex];
    nextIndex += 1;
    try {
      const source = await candidate.open(signal);
      if (signal?.aborted) {
        destroySource(source);
        return null;
      }
      if (source) {
        firstOpened = { name: candidate.name, source };
      }
    } catch (error) {
      if (error instanceof ExportConsistencyError) throw error;
      // fail-open: omit unavailable entry rather than failing the whole export.
    }
  }

  if (!firstOpened) return null;

  const remaining = candidates.slice(nextIndex);
  let cancelled = Boolean(signal?.aborted);
  let activeDestroy: (() => void) | undefined =
    firstOpened.source.kind === 'stream' ? firstOpened.source.destroy : undefined;

  const onAbort = () => {
    cancelled = true;
    activeDestroy?.();
    activeDestroy = undefined;
  };
  if (cancelled) {
    onAbort();
    return null;
  }
  signal?.addEventListener('abort', onAbort, { once: true });
  const cleanupAbortListener = () => {
    signal?.removeEventListener('abort', onAbort);
  };

  async function* generateChunks(): AsyncGenerator<Uint8Array, void, void> {
    const centralParts: Buffer[] = [];
    let offset = 0;
    let entryCount = 0;

    async function* emitEntry(name: string, source: StoredZipStreamSource): AsyncGenerator<Uint8Array, void, void> {
      if (cancelled) {
        destroySource(source);
        return;
      }
      const nameBuf = Buffer.from(name, 'utf8');
      if (offset > ZIP_MAX_UINT32) {
        destroySource(source);
        throw new Error('ZIP archive exceeds 4 GiB standard ZIP32 offset limit');
      }
      if (source.kind === 'buffer') {
        const size = source.data.byteLength;
        if (size > ZIP_MAX_UINT32) {
          throw new Error(`ZIP entry "${name}" exceeds 4 GiB standard ZIP32 size limit`);
        }
        const checksum = crc32(source.data);
        const localHeader = makeLocalZipHeader(nameBuf.byteLength, ZIP_FLAG_UTF8, ZIP_METHOD_STORE, checksum, size, size);
        yield localHeader;
        yield nameBuf;
        if (size > 0) yield source.data;

        centralParts.push(
          makeCentralZipHeader(nameBuf.byteLength, ZIP_FLAG_UTF8, ZIP_METHOD_STORE, checksum, size, size, offset),
          nameBuf,
        );
        offset += localHeader.byteLength + nameBuf.byteLength + size;
        entryCount += 1;
        return;
      }

      // Use DEFLATE level 0 (stored deflate blocks) with bit-3 Data Descriptor so streaming
      // entries require zero compression CPU while remaining compatible with Java ZipInputStream.
      const flags = ZIP_FLAG_UTF8 | ZIP_FLAG_DATA_DESCRIPTOR;
      const localHeader = makeLocalZipHeader(nameBuf.byteLength, flags, ZIP_METHOD_DEFLATE, 0, 0, 0);
      let runningCrc = 0xffffffff;
      let uncompressedSize = 0;
      let compressedSize = 0;
      let completed = false;
      let input: Readable | undefined;
      let deflater: ReturnType<typeof createDeflateRaw> | undefined;

      const destroyPipeline = () => {
        input?.destroy();
        deflater?.destroy();
        source.destroy?.();
      };
      activeDestroy = destroyPipeline;

      try {
        yield localHeader;
        yield nameBuf;
        if (cancelled) return;

        // Defer creating and piping the deflate stream until right before `for await` so
        // the consumer's error listener attaches in the same tick and early source errors
        // under backpressure can never escape as unhandled EventEmitter errors.
        deflater = createDeflateRaw({ level: 0 });
        input = Readable.from(
          (async function* () {
            for await (const rawChunk of source.body) {
              if (cancelled) return;
              const chunk = rawChunk instanceof Uint8Array ? rawChunk : Buffer.from(rawChunk);
              if (chunk.byteLength === 0) continue;
              runningCrc = crc32Update(runningCrc, chunk);
              uncompressedSize += chunk.byteLength;
              if (uncompressedSize > ZIP_MAX_UINT32) {
                throw new Error(`ZIP entry "${name}" exceeds 4 GiB standard ZIP32 size limit`);
              }
              yield chunk;
            }
          })(),
        );
        const activeDeflater = deflater;
        input.on('error', (err) => {
          activeDeflater.destroy(err);
        });
        input.pipe(activeDeflater);

        for await (const rawOut of activeDeflater) {
          if (cancelled) return;
          const outChunk = rawOut instanceof Uint8Array ? rawOut : Buffer.from(rawOut);
          if (outChunk.byteLength === 0) continue;
          compressedSize += outChunk.byteLength;
          if (compressedSize > ZIP_MAX_UINT32) {
            throw new Error(`ZIP entry "${name}" compressed payload exceeds 4 GiB standard ZIP32 limit`);
          }
          yield outChunk;
        }
        if (cancelled) return;

        const checksum = (runningCrc ^ 0xffffffff) >>> 0;
        const descriptor = makeZipDataDescriptor(checksum, compressedSize, uncompressedSize);
        yield descriptor;

        centralParts.push(
          makeCentralZipHeader(
            nameBuf.byteLength,
            flags,
            ZIP_METHOD_DEFLATE,
            checksum,
            compressedSize,
            uncompressedSize,
            offset,
          ),
          nameBuf,
        );
        offset += localHeader.byteLength + nameBuf.byteLength + compressedSize + descriptor.byteLength;
        entryCount += 1;
        completed = true;
      } finally {
        activeDestroy = undefined;
        if (!completed || cancelled) {
          destroyPipeline();
        }
      }
    }

    try {
      yield* emitEntry(firstOpened!.name, firstOpened!.source);

      for (const candidate of remaining) {
        if (cancelled) return;
        let source: StoredZipStreamSource | null = null;
        try {
          source = await candidate.open(signal);
        } catch (error) {
          if (error instanceof ExportConsistencyError) throw error;
          // fail-open: omit unavailable entry rather than failing the whole export.
          continue;
        }
        if (!source) continue;
        if (cancelled) {
          destroySource(source);
          return;
        }
        yield* emitEntry(candidate.name, source);
      }

      if (cancelled) return;
      if (offset > ZIP_MAX_UINT32) {
        throw new Error('ZIP central directory offset exceeds 4 GiB standard ZIP32 limit');
      }
      const centralDir = Buffer.concat(centralParts);
      yield centralDir;
      yield makeZipEocd(entryCount, centralDir.byteLength, offset);
    } finally {
      cleanupAbortListener();
    }
  }

  const iterator = generateChunks();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) {
        cleanupAbortListener();
        controller.close();
        return;
      }
      try {
        const next = await iterator.next();
        if (next.done || cancelled || !(next.value instanceof Uint8Array)) {
          cleanupAbortListener();
          controller.close();
          return;
        }
        controller.enqueue(next.value);
      } catch (error) {
        cancelled = true;
        cleanupAbortListener();
        activeDestroy?.();
        activeDestroy = undefined;
        controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      cleanupAbortListener();
      activeDestroy?.();
      activeDestroy = undefined;
      await iterator.return?.().catch(() => {
        // fail-open: ignore generator teardown error after client disconnect.
      });
    },
  });
}

function assertSafeZipEntryName(name: string): void {
  if (!name || name.startsWith('/') || name.includes('\\') || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new CloudError('INVALID_ARGUMENT', `Unsafe ZIP entry name: "${name}"`, { status: 400 });
  }
  for (const segment of name.split('/')) {
    if (!segment || segment === '.' || segment === '..' || segment.startsWith('.')) {
      throw new CloudError('INVALID_ARGUMENT', `Unsafe ZIP path segment in "${name}"`, { status: 400 });
    }
  }
}

/**
 * Builds a standards-compliant STORE (uncompressed) ZIP archive with UTF-8 filename flags,
 * suitable for bundling already-compressed MP4/PNG/SRT/JSON editor handoff deliverables.
 */
export function buildStoredZip(entries: readonly { readonly name: string; readonly data: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    assertSafeZipEntryName(entry.name);
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const checksum = crc32(data);

    const localHeader = makeLocalZipHeader(nameBuf.length, ZIP_FLAG_UTF8, ZIP_METHOD_STORE, checksum, data.length, data.length);
    localParts.push(localHeader, nameBuf, data);

    const centralHeader = makeCentralZipHeader(nameBuf.length, ZIP_FLAG_UTF8, ZIP_METHOD_STORE, checksum, data.length, data.length, offset);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = makeZipEocd(entries.length, centralDir.length, offset);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function parseCreateAppInput(raw: unknown): CreateWorkflowAppInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CloudError('INVALID_ARGUMENT', 'Request body must be a JSON object', { status: 400 });
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name || name.length > WORKFLOW_APP_LIMITS.maxTitleChars) {
    throw new CloudError(
      'INVALID_ARGUMENT',
      `name must be 1-${WORKFLOW_APP_LIMITS.maxTitleChars} characters`,
      { status: 400 },
    );
  }
  const uiMode: WorkflowAppUiMode | undefined =
    typeof obj.uiMode === 'string' && (WORKFLOW_APP_UI_MODES as readonly string[]).includes(obj.uiMode)
      ? (obj.uiMode as WorkflowAppUiMode)
      : undefined;
  const orchestratorKind: WorkflowAppOrchestratorKind | undefined =
    typeof obj.orchestratorKind === 'string' &&
    (WORKFLOW_APP_ORCHESTRATOR_KINDS as readonly string[]).includes(obj.orchestratorKind)
      ? (obj.orchestratorKind as WorkflowAppOrchestratorKind)
      : undefined;
  const visibility: WorkflowAppVisibility | undefined =
    typeof obj.visibility === 'string' && (WORKFLOW_APP_VISIBILITIES as readonly string[]).includes(obj.visibility)
      ? (obj.visibility as WorkflowAppVisibility)
      : undefined;

  const config =
    obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)
      ? (obj.config as WorkflowAppConfig)
      : undefined;

  if (config?.steps !== undefined) {
    if (!Array.isArray(config.steps)) {
      throw new CloudError('INVALID_ARGUMENT', 'config.steps must be an array', { status: 400 });
    }
    if (config.steps.length > WORKFLOW_APP_LIMITS.maxCustomSteps) {
      throw new CloudError(
        'INVALID_ARGUMENT',
        `A workflow app may define at most ${WORKFLOW_APP_LIMITS.maxCustomSteps} steps`,
        { status: 400 },
      );
    }
    for (let i = 0; i < config.steps.length; i += 1) {
      const step = config.steps[i] as { kind?: unknown } | null | undefined;
      if (!step || typeof step !== 'object' || Array.isArray(step)) {
        throw new CloudError('INVALID_ARGUMENT', `config.steps[${i}] must be an object`, { status: 400 });
      }
      if (step.kind !== 'image' && step.kind !== 'video') {
        throw new CloudError(
          'INVALID_ARGUMENT',
          `Unsupported step kind "${String(step.kind)}" in config.steps[${i}]: only "image" and "video" steps are supported`,
          { status: 400 },
        );
      }
    }
  }
  if (config?.fields && config.fields.length > WORKFLOW_APP_LIMITS.maxCustomFields) {
    throw new CloudError(
      'INVALID_ARGUMENT',
      `A workflow app may define at most ${WORKFLOW_APP_LIMITS.maxCustomFields} fields`,
      { status: 400 },
    );
  }

  return {
    slug: typeof obj.slug === 'string' ? obj.slug : undefined,
    name,
    headline: typeof obj.headline === 'string' ? obj.headline : undefined,
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle : undefined,
    category: typeof obj.category === 'string' ? obj.category : undefined,
    uiMode,
    orchestratorKind,
    designShareSlug: typeof obj.designShareSlug === 'string' ? obj.designShareSlug.trim() || null : null,
    visibility,
    config,
  };
}

function normalizeRequestedModelId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const bare = trimmed.includes(':') ? trimmed.slice(trimmed.indexOf(':') + 1).trim() : trimmed;
  return bare ? bare.slice(0, 120) : undefined;
}

const MAX_PRODUCT_PHOTO_BYTES = 10 * 1024 * 1024;

export async function readDramaProductPhoto(request: Request) {
  const mimeType = request.headers.get('content-type')?.trim().toLowerCase();
  if (!mimeType || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    throw new CloudError('INVALID_ARGUMENT', 'Use a JPEG, PNG or WebP product photo.', { status: 415 });
  }
  let filename: string;
  try {
    filename = decodeURIComponent(request.headers.get('x-file-name') ?? '');
  } catch (cause) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid product photo filename.', { status: 400, cause });
  }
  filename = validateSafeFilename(filename);

  const tooLarge = () => new CloudError('ASSET_TOO_LARGE', 'Product photo exceeds 10 MB.', { status: 413 });
  if (Number(request.headers.get('content-length')) > MAX_PRODUCT_PHOTO_BYTES) throw tooLarge();
  if (!request.body) throw new CloudError('INVALID_ARGUMENT', 'A product photo is required.', { status: 400 });
  // Bound actual bytes even for a missing or understated Content-Length.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PRODUCT_PHOTO_BYTES) {
        await reader.cancel().catch(() => {
          // fail-open: The oversized stream may already have been closed.
        });
        throw tooLarge();
      }
      if (value.byteLength) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const buffer = Buffer.concat(chunks, size);
  if (detectRasterImageMime(buffer) !== mimeType) {
    throw new CloudError('INVALID_ARGUMENT', 'Product photo does not match its content type.', { status: 400 });
  }
  return { filename, mimeType, buffer };
}

export function parseCreateBatchInput(raw: unknown): {
  mode: WorkflowAppRunMode;
  modelPresetId?: string;
  imageModel?: string;
  videoModel?: string;
  adaptationNote: string;
  items: WorkflowAppRunInput[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CloudError('INVALID_ARGUMENT', 'Request body must be a JSON object', { status: 400 });
  }
  const obj = raw as Record<string, unknown>;
  const mode: WorkflowAppRunMode =
    typeof obj.mode === 'string' && (WORKFLOW_APP_RUN_MODES as readonly string[]).includes(obj.mode)
      ? (obj.mode as WorkflowAppRunMode)
      : 'auto';
  const modelPresetId =
    typeof obj.modelPresetId === 'string' && obj.modelPresetId.trim() ? obj.modelPresetId.trim() : undefined;
  const imageModel = normalizeRequestedModelId(obj.imageModel);
  const videoModel = normalizeRequestedModelId(obj.videoModel);
  const adaptationNote =
    typeof obj.adaptationNote === 'string'
      ? obj.adaptationNote.trim().slice(0, WORKFLOW_APP_LIMITS.maxNoteChars)
      : '';

  const frame = (value: unknown, field: string): WorkflowAppRunInput['aspectRatio'] => {
    if (value === undefined) return undefined;
    if (value === '9:16' || value === '16:9') return value;
    throw new CloudError('INVALID_ARGUMENT', field + ' must be 9:16 or 16:9', { status: 400 });
  };
  const defaultRatio = frame(obj.aspectRatio, 'aspectRatio');
  const rawItems = Array.isArray(obj.items)
    ? obj.items
    : obj.input && typeof obj.input === 'object'
      ? [obj.input]
      : typeof obj.title === 'string' || typeof obj.script === 'string' || (obj.values && typeof obj.values === 'object')
        ? [obj]
        : [];

  if (obj.targetDurationSec !== undefined && rawItems[0] !== obj) {
    throw new CloudError('INVALID_ARGUMENT', 'Attach targetDurationSec to an individual script.', { status: 400 });
  }
  if (obj.sceneReference !== undefined && rawItems[0] !== obj) {
    throw new CloudError('INVALID_ARGUMENT', 'Attach sceneReference to an individual script.', { status: 400 });
  }
  if (obj.generateScene !== undefined && rawItems[0] !== obj) {
    throw new CloudError('INVALID_ARGUMENT', 'Attach generateScene to an individual script.', { status: 400 });
  }
  if (obj.productReference !== undefined && rawItems[0] !== obj) {
    throw new CloudError('INVALID_ARGUMENT', 'Attach productReference to an individual script.', { status: 400 });
  }
  if ((obj.visualReferences !== undefined || obj.visualRequirements !== undefined || obj.visualReferenceTargets !== undefined) && rawItems[0] !== obj) {
    throw new CloudError('INVALID_ARGUMENT', 'Attach visual direction to an individual script.', { status: 400 });
  }

  if (rawItems.length === 0 || rawItems.length > WORKFLOW_APP_LIMITS.maxBatchItems) {
    throw new CloudError(
      'INVALID_ARGUMENT',
      `items must contain 1-${WORKFLOW_APP_LIMITS.maxBatchItems} batch entries`,
      { status: 400 },
    );
  }

  const items: WorkflowAppRunInput[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const entry = rawItems[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new CloudError('INVALID_ARGUMENT', `items[${i}] must be an object`, { status: 400 });
    }
    const item = entry as Record<string, unknown>;
    const productReference = parseImageReference(item.productReference, i, 'productReference');
    const sceneReference = parseImageReference(item.sceneReference, i, 'sceneReference');
    if (item.generateScene !== undefined && (typeof item.generateScene !== 'boolean' || (item.generateScene && sceneReference))) {
      throw new CloudError('INVALID_ARGUMENT', 'Choose an uploaded scene or generate a scene, never both.', { status: 400 });
    }
    const visuals = parseDramaVisuals(item, i);
    if (visuals.visualReferenceTargets?.includes('scene') && !item.generateScene && !sceneReference) {
      throw new CloudError('INVALID_ARGUMENT', 'Scene references require a new scene image.', { status: 400 });
    }
    const aspectRatio = frame(item.aspectRatio, `items[${i}].aspectRatio`) ?? defaultRatio;
    const timingMode = item.timingMode;
    if (timingMode !== undefined && timingMode !== 'smart' && timingMode !== 'original') {
      throw new CloudError('INVALID_ARGUMENT', `items[${i}].timingMode must be smart or original`, { status: 400 });
    }
    const rawScript = typeof item.script === 'string' ? item.script.trim() : undefined;
    if (rawScript && rawScript.length > WORKFLOW_APP_LIMITS.maxScriptChars) {
      throw new CloudError(
        'INVALID_ARGUMENT',
        `items[${i}].script exceeds ${WORKFLOW_APP_LIMITS.maxScriptChars} characters`,
        { status: 400 },
      );
    }
    const values: Record<string, string> | undefined =
      item.values && typeof item.values === 'object' && !Array.isArray(item.values)
        ? Object.fromEntries(
            Object.entries(item.values as Record<string, unknown>)
              .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
              .map(([k, v]) => [k, String(v).slice(0, WORKFLOW_APP_LIMITS.maxNoteChars)]),
          )
        : undefined;
    const itemNote =
      typeof item.adaptationNote === 'string' && item.adaptationNote.trim()
        ? item.adaptationNote.trim().slice(0, WORKFLOW_APP_LIMITS.maxNoteChars)
        : adaptationNote;
    const itemModelPreset =
      typeof item.modelPresetId === 'string' && item.modelPresetId.trim()
        ? item.modelPresetId.trim()
        : modelPresetId;
    const itemImageModel = normalizeRequestedModelId(item.imageModel) ?? imageModel;
    const itemVideoModel = normalizeRequestedModelId(item.videoModel) ?? videoModel;
    const adapted = item.adaptedDurationsSec;
    if (adapted !== undefined && (!itemVideoModel || !rawScript ||
        !Array.isArray(adapted) || adapted.length < 1 || adapted.length > 12 ||
        adapted.some(sec => !Number.isInteger(sec) || sec < 4 || sec > 10))) {
      throw new CloudError('INVALID_ARGUMENT', `items[${i}] requires an explicit model and a valid smart clip estimate`, { status: 400 });
    }
    const target = item.targetDurationSec;
    if (target !== undefined && (!validDramaTarget(target) || !Array.isArray(adapted) ||
        adapted.reduce((sum: number, sec: number) => sum + sec, 0) !== target)) {
      throw new CloudError('INVALID_ARGUMENT', `items[${i}] requires an exact clip estimate matching the target duration`, { status: 400 });
    }
    const title = (
      typeof item.title === 'string' && item.title.trim()
        ? item.title.trim()
        : rawScript?.split(/\r?\n/)[0]?.trim() || `Batch Item ${i + 1}`
    ).slice(0, WORKFLOW_APP_LIMITS.maxTitleChars);

    items.push({
      title,
      ...visuals,
      ...(aspectRatio && { aspectRatio }),
      ...(Array.isArray(adapted) ? { adaptedDurationsSec: adapted } : {}),
      ...(typeof target === 'number' ? { targetDurationSec: target, timingMode: 'smart' as const }
        : timingMode === 'original' || timingMode === 'smart' ? { timingMode } : {}),
      ...(rawScript ? { script: rawScript } : {}),
      ...(productReference ? { productReference } : {}),
      ...(sceneReference ? { sceneReference } : {}),
      ...(item.generateScene === true ? { generateScene: true } : {}),
      ...(itemNote ? { adaptationNote: itemNote } : {}),
      ...(itemModelPreset ? { modelPresetId: itemModelPreset } : {}),
      ...(itemImageModel ? { imageModel: itemImageModel } : {}),
      ...(itemVideoModel ? { videoModel: itemVideoModel } : {}),
      ...(values ? { values } : {}),
    });
  }

  return { mode, modelPresetId, imageModel, videoModel, adaptationNote, items };
}

function exportArtifact(run: WorkflowAppRunRecord, slot: string): WorkflowAppArtifactRecord | undefined {
  const output = run.state.outputs[slot];
  if (slot !== 'scene' || run.appSlug !== 'drama-ad') return output;
  // Both current and legacy runs pin the scene used by the video on the input.
  // Never follow a preview URL, an obsolete output, or an in-progress edit.
  const ref = run.input.sceneReference;
  const scene = run.state.scene;
  if (!ref || (scene && (scene.status !== 'succeeded' ||
      scene.assetId !== ref.assetId || scene.versionId !== ref.versionId))) return;
  return { assetId: ref.assetId, versionId: ref.versionId, slot, label: 'Scene', kind: 'image', mimeType: output?.mimeType ?? 'image/png' };
}

export async function buildRunExportZipResponse(
  c: Context,
  auth: AuthContext,
  run: WorkflowAppRunRecord,
  deps: {
    readonly storage?: WorkflowAppArtifactStorage;
    readonly readAssetBytes?: WorkflowAppAssetByteReader;
    readonly resolveProducts?: ResolveDramaProducts;
    readonly openAssetStream?: WorkflowAppAssetStreamReader;
  },
): Promise<Response> {
  const includeParam = c.req.query('include');
  const includeSet = includeParam
    ? new Set(includeParam.split(',').map((s) => s.trim()).filter(Boolean))
    : new Set(['clean', 'film', 'raw_clips', 'subs', 'cast', 'plan', 'scene', 'script', 'rough_cut']);

  const folder = sanitizeZipFolderName(run.title);
  const filename = sanitizeDownloadFilename(`${run.title}_editor_handoff`, 'zip');
  const exportHeaders: Record<string, string> = {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  // Collect all requested slots so we can snapshot S3 ETags before streaming begins, preventing
  // a concurrent re-stitch from silently mixing footage from two different stitch versions.
  const requestedSlots: string[] = [];
  if (includeSet.has('clean') && run.state.outputs.clean) requestedSlots.push('clean');
  if (includeSet.has('rough_cut') && run.state.outputs.rough_cut) requestedSlots.push('rough_cut');
  if (includeSet.has('film') && run.state.outputs.final) requestedSlots.push('final');
  if (includeSet.has('cast') && run.state.outputs.turnaround) requestedSlots.push('turnaround');
  if (includeSet.has('raw_clips')) {
    for (const shot of run.state.shots ?? []) {
      if (run.state.outputs[shot.slot]) requestedSlots.push(shot.slot);
    }
  }

  const pinnedEtags = new Map<string, string>();
  const lengths = new Map<string, number>();
  let headConfirmedCount = 0;
  const storage = deps.storage;
  if (storage?.headObject) {
    await Promise.all(
      requestedSlots.map(async (slot) => {
        const key = exportArtifact(run, slot)?.storageKey;
        if (!key) return;
        try {
          // Call as a method on `storage` (never detached) so class-based StorageService keeps `this`.
          const head = await storage.headObject!(key);
          if (head) {
            headConfirmedCount += 1;
            if (head.etag) pinnedEtags.set(slot, head.etag.trim());
            if (head.contentLength !== undefined) lengths.set(slot, head.contentLength);
          }
        } catch {
          // fail-open: missing object will be handled when opening candidates.
        }
      }),
    );
  }

  const openArtifactSource =
    (slot: string): ((signal?: AbortSignal) => Promise<StoredZipStreamSource | null>) =>
    async (signal) => {
      if (signal?.aborted) return null;
      const artifact = exportArtifact(run, slot);
      if (!artifact) return null;
      if (artifact.storageKey && deps.storage) {
        const expectedEtag = pinnedEtags.get(slot);
        if (deps.storage.getObjectStream) {
          let opened;
          try {
            opened = await deps.storage.getObjectStream(artifact.storageKey);
          } catch {
            if (expectedEtag) {
              throw new ExportConsistencyError(`Artifact "${slot}" became unavailable during export`);
            }
            // fail-open: omit missing object from ZIP archive rather than failing the whole export.
            return null;
          }
          if (signal?.aborted) {
            opened.stream.destroy();
            return null;
          }
          if (expectedEtag && opened.etag && opened.etag.trim() !== expectedEtag) {
            opened.stream.destroy();
            throw new ExportConsistencyError(`Artifact "${slot}" changed during export (concurrent re-stitch)`);
          }
          return {
            kind: 'stream',
            body: opened.stream,
            destroy: () => opened.stream.destroy(),
          };
        }
        try {
          const data = await deps.storage.getObjectBuffer(artifact.storageKey);
          return { kind: 'buffer', data };
        } catch {
          if (expectedEtag) {
            throw new ExportConsistencyError(`Artifact "${slot}" became unavailable during export`);
          }
          // fail-open: omit missing object from ZIP archive rather than failing the whole export.
          return null;
        }
      }
      if (artifact.assetId && artifact.versionId) {
        if (deps.openAssetStream) {
          try {
            const body = await deps.openAssetStream({
              auth,
              workspaceId: run.workspaceId,
              assetId: artifact.assetId,
              versionId: artifact.versionId,
              signal,
            });
            if (!body) return null;
            const destroy = destroyIterableSource(body);
            if (signal?.aborted) {
              destroy();
              return null;
            }
            return {
              kind: 'stream',
              body,
              destroy,
            };
          } catch {
            // fail-open: omit unavailable asset blob from ZIP archive.
            return null;
          }
        }
        if (deps.readAssetBytes) {
          try {
            const data = await deps.readAssetBytes({
              auth,
              workspaceId: run.workspaceId,
              assetId: artifact.assetId,
              versionId: artifact.versionId,
            });
            return data ? { kind: 'buffer', data } : null;
          } catch {
            // fail-open: omit unavailable asset blob from ZIP archive.
            return null;
          }
        }
      }
      return null;
    };

  const candidates: StoredZipStreamEntry[] = [];
  const { clean, rough_cut: rough } = run.state.outputs;
  let cleanOpened = false;
  let cleanBytes: Buffer | undefined;
  if (includeSet.has('clean') && clean) {
    candidates.push({ name: `${folder}/clean.mp4`, async open(signal) {
      const source = await openArtifactSource('clean')(signal);
      cleanOpened = Boolean(source);
      if (rough && includeSet.has('rough_cut') && source?.kind === 'buffer') cleanBytes = source.data;
      return source;
    } });
  }
  if (includeSet.has('rough_cut') && rough) {
    candidates.push({ name: `${folder}/rough_cut.mp4`, async open(signal) {
      // Do not buffer streamed videos to compare them. Omit only proven duplicates,
      // and only if the clean cut actually opened in this export.
      const tag = pinnedEtags.get('clean');
      if (cleanOpened && clean && (
        (clean.storageKey && clean.storageKey === rough.storageKey) ||
        (clean.assetId && clean.versionId && clean.assetId === rough.assetId && clean.versionId === rough.versionId) ||
        (tag && !/^W\//i.test(tag) && tag === pinnedEtags.get('rough_cut') &&
          lengths.has('clean') && lengths.get('clean') === lengths.get('rough_cut'))
      )) return null;
      const source = await openArtifactSource('rough_cut')(signal);
      return source?.kind === 'buffer' && cleanBytes?.equals(source.data) ? null : source;
    } });
  }
  if (includeSet.has('film') && run.state.outputs.final) {
    candidates.push({ name: `${folder}/film.mp4`, open: openArtifactSource('final') });
  }
  for (const [key, slot] of [['cast', 'turnaround'], ['scene', 'scene']]) {
    if (!includeSet.has(key)) continue;
    if (slot === 'scene' && run.mode === 'confirm_turnaround' && run.state.scene && !run.state.scene.confirmedAt) continue;
    const artifact = exportArtifact(run, slot);
    if (!artifact) continue;
    let mime = artifact.mimeType;
    if (!artifact.storageKey && artifact.assetId && artifact.versionId && deps.resolveProducts) {
      // Validate the caller and pinned revision before either reader opens a blob.
      const ref = { assetId: artifact.assetId, versionId: artifact.versionId };
      try {
        const [image] = await deps.resolveProducts(auth, [ref]);
        if (image?.modality !== 'image' || image.assetId !== ref.assetId || image.versionId !== ref.versionId) continue;
        mime = image.mimeType || mime;
      } catch {
        // An unavailable optional image must not block the rest of the handoff.
        continue;
      }
    }
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
    candidates.push({ name: `${folder}/${key}.${ext}`, open: openArtifactSource(slot) });
  }
  if (includeSet.has('script') && run.input.script) {
    const script = Buffer.from(run.input.script, 'utf8');
    candidates.push({ name: `${folder}/script.txt`, open: async () => ({ kind: 'buffer', data: script }) });
  }
  if (includeSet.has('subs') && run.state.plan?.srt) {
    const srtBuf = Buffer.from(run.state.plan.srt, 'utf8');
    candidates.push({ name: `${folder}/subs.srt`, open: async () => ({ kind: 'buffer', data: srtBuf }) });
  }
  if (includeSet.has('plan') && run.state.plan) {
    const planBuf = Buffer.from(JSON.stringify(run.state.plan, null, 2), 'utf8');
    candidates.push({ name: `${folder}/plan.json`, open: async () => ({ kind: 'buffer', data: planBuf }) });
  }
  if (includeSet.has('raw_clips')) {
    for (const shot of run.state.shots ?? []) {
      if (!run.state.outputs[shot.slot]) continue;
      candidates.push({
        name: `${folder}/raw_clips/${String(shot.index).padStart(2, '0')}.mp4`,
        open: openArtifactSource(shot.slot),
      });
    }
  }

  // Handle HEAD explicitly so Hono does not discard an unread ZIP stream and leak upstream connections.
  if (c.req.method === 'HEAD') {
    for (const candidate of candidates) {
      assertSafeZipEntryName(candidate.name);
    }
    const hasInlineMeta =
      (includeSet.has('script') && Boolean(run.input.script)) ||
      (includeSet.has('subs') && Boolean(run.state.plan?.srt)) ||
      (includeSet.has('plan') && Boolean(run.state.plan));
    if (hasInlineMeta || headConfirmedCount > 0) {
      return new Response(null, { status: 200, headers: exportHeaders });
    }
    for (const candidate of candidates) {
      let source: StoredZipStreamSource | null = null;
      try {
        source = await candidate.open(c.req.raw.signal);
      } catch {
        // fail-open: probe next candidate
        continue;
      }
      if (source) {
        if (source.kind === 'stream') source.destroy?.();
        return new Response(null, { status: 200, headers: exportHeaders });
      }
    }
    throw new CloudError('NOT_FOUND', 'No exportable artifacts are ready for this run yet', { status: 404 });
  }

  const zipStream = await createStoredZipStream(candidates, { signal: c.req.raw.signal });
  if (!zipStream) {
    if (c.req.raw.signal.aborted) {
      return new Response(null, { status: 499 });
    }
    throw new CloudError('NOT_FOUND', 'No exportable artifacts are ready for this run yet', { status: 404 });
  }

  return new Response(zipStream, {
    status: 200,
    headers: exportHeaders,
  });
}

export type WorkflowAppArtifactStorage = Pick<StoragePort, 'getObjectBuffer'> &
  Partial<Pick<StoragePort, 'getObjectStream' | 'headObject'>>;

function etagMatches(headerValue: string | undefined, etag: string | undefined): boolean {
  if (!headerValue || !etag) return false;
  const trimmed = headerValue.trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;
  const stripWeak = (v: string) => v.trim().replace(/^W\//i, '');
  const target = stripWeak(etag);
  return trimmed.split(',').some((part) => stripWeak(part) === target);
}

function s3HttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  if (isCloudError(error)) return error.status;
  const err = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  if (typeof err.$metadata?.httpStatusCode === 'number') return err.$metadata.httpStatusCode;
  if (err.name === 'InvalidRange' || err.Code === 'InvalidRange') return 416;
  if (err.name === 'NoSuchKey' || err.name === 'NotFound' || err.Code === 'NoSuchKey') return 404;
  return undefined;
}

function parseSingleRangeRequest(header: string | undefined): { kind: 'none' } | { kind: 'valid'; value: string } | { kind: 'invalid' } {
  if (!header) return { kind: 'none' };
  const trimmed = header.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match || (!match[1] && !match[2])) return { kind: 'none' };
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'invalid' };
    return { kind: 'valid', value: trimmed };
  }
  const start = Number(match[1]);
  if (!Number.isSafeInteger(start) || start < 0) return { kind: 'invalid' };
  if (match[2]) {
    const end = Number(match[2]);
    if (!Number.isSafeInteger(end) || end < start) return { kind: 'invalid' };
  }
  return { kind: 'valid', value: trimmed };
}

function buildArtifactHeaders(opts: {
  mimeType: string;
  filename: string;
  download: boolean;
  contentLength?: number;
  contentRange?: string;
  etag?: string;
}): Record<string, string> {
  return {
    'Content-Type': opts.mimeType,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `${opts.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(opts.filename)}`,
    // Inline media can live in the browser's private cache and revalidate via If-None-Match so
    // every revisit still passes workspace auth before returning 304 (OPEND-6234).
    'Cache-Control': opts.download ? 'private, no-store' : 'private, no-cache',
    ...(opts.download ? {} : { Vary: 'Cookie, Authorization' }),
    'X-Content-Type-Options': 'nosniff',
    ...(opts.contentLength !== undefined ? { 'Content-Length': String(opts.contentLength) } : {}),
    ...(opts.contentRange ? { 'Content-Range': opts.contentRange } : {}),
    ...(opts.etag ? { ETag: opts.etag } : {}),
  };
}

function notModifiedResponse(etag: string): Response {
  return new Response(null, {
    status: 304,
    headers: {
      ETag: etag,
      'Cache-Control': 'private, no-cache',
      Vary: 'Cookie, Authorization',
    },
  });
}

function rangeNotSatisfiableResponse(totalSize?: number): Response {
  return new Response(null, {
    status: 416,
    headers: {
      'Accept-Ranges': 'bytes',
      ...(totalSize !== undefined ? { 'Content-Range': `bytes */${totalSize}` } : {}),
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function serveRunArtifactResponse(
  c: Context,
  run: WorkflowAppRunRecord,
  slot: string,
  download: boolean,
  storage?: WorkflowAppArtifactStorage,
): Promise<Response> {
  if (slot === 'subtitles' || slot === 'storyboard' || (slot === 'script' && run.appSlug === 'drama-ad')) {
    const payload = slot === 'script' ? run.input.script
      : slot === 'subtitles' ? run.state.plan?.srt : run.state.plan && JSON.stringify(run.state.plan, null, 2);
    if (!payload) throw new CloudError('NOT_FOUND', `Artifact "${slot}" not ready`, { status: 404 });
    const ext = slot === 'script' ? 'txt' : slot === 'subtitles' ? 'srt' : 'json';
    const filename = sanitizeDownloadFilename(`${run.title}_${slot}`, ext);
    return new Response(c.req.method === 'HEAD' ? null : payload, {
      status: 200,
      headers: {
        'Content-Type': slot === 'storyboard' ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Cache-Control': 'private, no-store',
      },
    });
  }

  const artifact = exportArtifact(run, slot);
  if (!artifact) throw new CloudError('NOT_FOUND', `Artifact slot "${slot}" not found`, { status: 404 });

  if (artifact.storageKey && storage) {
    const ext = artifact.kind === 'video' ? 'mp4' : artifact.kind === 'image' ? 'png' : 'bin';
    const filename = sanitizeDownloadFilename(`${run.title}_${slot}`, ext);
    const isHead = c.req.method === 'HEAD';
    const ifNoneMatch = !download ? c.req.header('If-None-Match') : undefined;
    const ifRange = c.req.header('If-Range')?.trim();

    if (isHead && storage.headObject) {
      const head = await storage.headObject(artifact.storageKey);
      if (!head) throw new CloudError('NOT_FOUND', `Artifact "${slot}" object not found`, { status: 404 });
      if (head.etag && etagMatches(ifNoneMatch, head.etag)) return notModifiedResponse(head.etag);
      return new Response(null, {
        status: 200,
        headers: buildArtifactHeaders({
          mimeType: artifact.mimeType,
          filename,
          download,
          contentLength: head.contentLength,
          etag: head.etag,
        }),
      });
    }

    if (storage.getObjectStream) {
      const parsedRange = parseSingleRangeRequest(c.req.header('Range'));
      let rangeValue: string | undefined;
      if (parsedRange.kind === 'valid' && ifRange) {
        // RFC 9110 §13.1.5: If-Range requires strong ETag comparison; ignore Range (return full 200)
        // unless the current object's strong ETag matches, preventing spliced partial downloads after reroll/re-stitch.
        const head = storage.headObject ? await storage.headObject(artifact.storageKey) : null;
        if (storage.headObject && !head) {
          throw new CloudError('NOT_FOUND', `Artifact "${slot}" object not found`, { status: 404 });
        }
        const currentEtag = head?.etag?.trim();
        const strongMatch =
          Boolean(currentEtag) &&
          !ifRange.startsWith('W/') &&
          !currentEtag!.startsWith('W/') &&
          ifRange === currentEtag;
        rangeValue = strongMatch ? parsedRange.value : undefined;
      } else if (parsedRange.kind === 'invalid') {
        const totalSize = artifact.bytes ?? (storage.headObject ? (await storage.headObject(artifact.storageKey))?.contentLength : undefined);
        return rangeNotSatisfiableResponse(totalSize);
      } else if (parsedRange.kind === 'valid') {
        rangeValue = parsedRange.value;
      }

      if (!rangeValue && ifNoneMatch && storage.headObject) {
        const head = await storage.headObject(artifact.storageKey);
        if (!head) throw new CloudError('NOT_FOUND', `Artifact "${slot}" object not found`, { status: 404 });
        if (head.etag && etagMatches(ifNoneMatch, head.etag)) return notModifiedResponse(head.etag);
      }

      let opened;
      try {
        opened = await storage.getObjectStream(artifact.storageKey, rangeValue);
      } catch (error) {
        const status = s3HttpStatus(error);
        if (status === 416) {
          const latestHead = storage.headObject ? await storage.headObject(artifact.storageKey) : null;
          if (rangeValue && ifRange && latestHead?.etag && latestHead.etag.trim() !== ifRange) {
            // A shorter replacement object invalidated the byte offset between HEAD and GET:
            // return the complete replacement (200) per RFC 9110 §13.1.5 instead of 416.
            opened = await storage.getObjectStream(artifact.storageKey, undefined);
          } else {
            return rangeNotSatisfiableResponse(latestHead?.contentLength ?? artifact.bytes);
          }
        } else if (status === 404) {
          throw new CloudError('NOT_FOUND', `Artifact "${slot}" object not found`, { status: 404 });
        } else {
          throw error;
        }
      }

      if (rangeValue && ifRange && opened.etag && opened.etag.trim() !== ifRange) {
        // Object changed between headObject validation and getObjectStream (TOCTOU overwrite):
        // drop the mismatched partial stream and return the complete replacement object (200).
        opened.stream.destroy();
        opened = await storage.getObjectStream(artifact.storageKey, undefined);
      }
      if (!rangeValue && opened.etag && etagMatches(ifNoneMatch, opened.etag)) {
        opened.stream.destroy();
        return notModifiedResponse(opened.etag);
      }
      if (isHead) {
        opened.stream.destroy();
        return new Response(null, {
          status: 200,
          headers: buildArtifactHeaders({
            mimeType: artifact.mimeType,
            filename,
            download,
            contentLength: opened.contentLength,
            etag: opened.etag,
          }),
        });
      }

      return new Response(Readable.toWeb(opened.stream) as ReadableStream<Uint8Array>, {
        status: opened.contentRange ? 206 : 200,
        headers: buildArtifactHeaders({
          mimeType: artifact.mimeType,
          filename,
          download,
          contentLength: opened.contentLength,
          contentRange: opened.contentRange,
          etag: opened.etag,
        }),
      });
    }

    const bytes = await storage.getObjectBuffer(artifact.storageKey);
    const total = bytes.byteLength;
    if (isHead) {
      return new Response(null, {
        status: 200,
        headers: buildArtifactHeaders({ mimeType: artifact.mimeType, filename, download, contentLength: total }),
      });
    }
    const rangeHeader = ifRange ? undefined : c.req.header('Range');
    if (rangeHeader) {
      const slice = singleByteRange(rangeHeader, total);
      if (slice === null) return rangeNotSatisfiableResponse(total);
      if (slice) {
        const chunk = bytes.subarray(slice.start, slice.end);
        return new Response(new Uint8Array(chunk), {
          status: 206,
          headers: buildArtifactHeaders({
            mimeType: artifact.mimeType,
            filename,
            download,
            contentLength: chunk.byteLength,
            contentRange: slice.contentRange,
          }),
        });
      }
    }
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: buildArtifactHeaders({ mimeType: artifact.mimeType, filename, download, contentLength: total }),
    });
  }

  if (artifact.assetId && artifact.versionId) {
    const target = workflowAssetContentPath(artifact.assetId, artifact.versionId, download);
    return c.redirect(target, 302);
  }

  throw new CloudError('NOT_FOUND', `Artifact "${slot}" has no backing storage`, { status: 404 });
}
