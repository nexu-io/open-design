import { Readable } from 'node:stream';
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
import { singleByteRange } from '../infra/byte-range.ts';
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

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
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

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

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
    readonly storage?: Pick<StoragePort, 'getObjectBuffer'>;
    readonly readAssetBytes?: WorkflowAppAssetByteReader;
    readonly resolveProducts?: ResolveDramaProducts;
  },
): Promise<Response> {
  const includeParam = c.req.query('include');
  const includeSet = includeParam
    ? new Set(includeParam.split(',').map((s) => s.trim()).filter(Boolean))
    : new Set(['clean', 'film', 'raw_clips', 'subs', 'cast', 'plan', 'scene', 'script', 'rough_cut']);

  const folder = sanitizeZipFolderName(run.title);
  const entries: { name: string; data: Buffer }[] = [];

  const loadArtifactBytes = async (slot: string): Promise<Buffer | null> => {
    const artifact = exportArtifact(run, slot);
    if (!artifact) return null;
    if (artifact.storageKey && deps.storage) {
      try {
        return await deps.storage.getObjectBuffer(artifact.storageKey);
      } catch {
        // fail-open: omit missing object from ZIP archive rather than failing the whole export.
        return null;
      }
    }
    if (artifact.assetId && artifact.versionId && deps.readAssetBytes) {
      try {
        const ref = { assetId: artifact.assetId, versionId: artifact.versionId };
        if (artifact.kind === 'image' && deps.resolveProducts) {
          const [image] = await deps.resolveProducts(auth, [ref]);
          if (image?.modality !== 'image' || image.assetId !== ref.assetId || image.versionId !== ref.versionId) return null;
        }
        return await deps.readAssetBytes({ auth, workspaceId: run.workspaceId, ...ref });
      } catch {
        // fail-open: omit unavailable asset blob from ZIP archive.
        return null;
      }
    }
    return null;
  };

  const clean = includeSet.has('clean') && await loadArtifactBytes('clean');
  if (clean) entries.push({ name: `${folder}/clean.mp4`, data: clean });
  const cleanKey = run.state.outputs.clean?.storageKey;
  if (includeSet.has('rough_cut') && (!clean || !cleanKey || cleanKey !== run.state.outputs.rough_cut?.storageKey)) {
    const rough = await loadArtifactBytes('rough_cut');
    if (rough && (!clean || !rough.equals(clean))) entries.push({ name: `${folder}/rough_cut.mp4`, data: rough });
  }
  if (includeSet.has('film')) {
    const bytes = await loadArtifactBytes('final');
    if (bytes) entries.push({ name: `${folder}/film.mp4`, data: bytes });
  }
  for (const [key, slot] of [['cast', 'turnaround'], ['scene', 'scene']]) {
    if (!includeSet.has(key)) continue;
    if (slot === 'scene' && run.mode === 'confirm_turnaround' && run.state.scene && !run.state.scene.confirmedAt) continue;
    const bytes = await loadArtifactBytes(slot);
    if (!bytes) continue;
    const mime = detectRasterImageMime(bytes) ?? run.state.outputs[slot]?.mimeType;
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
    entries.push({ name: `${folder}/${key}.${ext}`, data: bytes });
  }
  if (includeSet.has('script') && run.input.script) {
    entries.push({ name: `${folder}/script.txt`, data: Buffer.from(run.input.script, 'utf8') });
  }
  if (includeSet.has('subs') && run.state.plan?.srt) {
    entries.push({ name: `${folder}/subs.srt`, data: Buffer.from(run.state.plan.srt, 'utf8') });
  }
  if (includeSet.has('plan') && run.state.plan) {
    entries.push({
      name: `${folder}/plan.json`,
      data: Buffer.from(JSON.stringify(run.state.plan, null, 2), 'utf8'),
    });
  }
  if (includeSet.has('raw_clips')) {
    for (const shot of run.state.shots ?? []) {
      const bytes = await loadArtifactBytes(shot.slot);
      if (bytes) {
        entries.push({
          name: `${folder}/raw_clips/${String(shot.index).padStart(2, '0')}.mp4`,
          data: bytes,
        });
      }
    }
  }

  if (entries.length === 0) {
    throw new CloudError('NOT_FOUND', 'No exportable artifacts are ready for this run yet', { status: 404 });
  }

  const zipBytes = buildStoredZip(entries);
  const filename = sanitizeDownloadFilename(`${run.title}_editor_handoff`, 'zip');
  return new Response(new Uint8Array(zipBytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(zipBytes.byteLength),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'private, no-store',
    },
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
      const parsedRange = !download ? parseSingleRangeRequest(c.req.header('Range')) : { kind: 'none' as const };
      if (parsedRange.kind === 'invalid') {
        const totalSize = artifact.bytes ?? (storage.headObject ? (await storage.headObject(artifact.storageKey))?.contentLength : undefined);
        return rangeNotSatisfiableResponse(totalSize);
      }
      const rangeValue = parsedRange.kind === 'valid' ? parsedRange.value : undefined;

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
          const totalSize = artifact.bytes ?? (storage.headObject ? (await storage.headObject(artifact.storageKey))?.contentLength : undefined);
          return rangeNotSatisfiableResponse(totalSize);
        }
        if (status === 404) {
          throw new CloudError('NOT_FOUND', `Artifact "${slot}" object not found`, { status: 404 });
        }
        throw error;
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
    const rangeHeader = !download ? c.req.header('Range') : undefined;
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
            download: false,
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
