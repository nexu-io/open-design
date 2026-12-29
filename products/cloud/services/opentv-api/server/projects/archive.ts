import { compression, compressedStream } from './archive-output.ts';
import { isWorkflowSource } from '../../../../packages/opentv-shared/media-refs.ts';
import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import type { ZipFile } from 'yauzl';
import { archiveEntries, extractFile, isSafeArchiveRelativePath, readDocument, withArchive } from './archive-reader.ts';
import { addHiddenInteractivePosterFiles, collectInteractiveArchiveRecords, extractInteractiveArchiveStories, writeInteractiveArchiveStory } from './archive-interactive.ts';
export { MAX_ARCHIVE_BYTES } from './archive-reader.ts';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { constants, createReadStream, existsSync } from 'node:fs';
import { copyFile, link, mkdir, readdir, readFile, realpath, stat, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type JSZip from 'jszip';
import type {
  AgentSession,
  AssetItem,
  AssetRef,
  CanvasDocument,
  EditorTimelineClip,
  MissingArchiveAsset,
  ProjectArchiveMode,
  ProjectExportOptions,
  ProjectMetadata,
} from '../../../../packages/opentv-shared/types.ts';
import { isExternalAssetUrl, isSafeRelativeAssetPath, timelineThumbnailUrl } from '../../../../packages/opentv-shared/asset-urls.ts';
import { PORTABLE_SESSIONS, RUNTIME_SESSIONS, SESSION_DIRECTORIES } from './session-files.ts';
import { storedAsset, storedAssetIndex, storedCanvas } from './asset-paths.ts';
import { ProjectStore, isCanonicalProjectId, sanitizeFilename, writeJsonAtomic } from './store.ts';
import {
  assetIndexDocument,
  MalformedProjectFileError,
  parseProjectFile,
  PROJECT_SCHEMA_VERSION,
  readProjectFile,
} from './schema.ts';

function sessionDocument(data: Buffer, newProjectId?: string): AgentSession | undefined {
  let session: AgentSession;
  try {
    session = JSON.parse(data.toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // A corrupt session cannot be safely normalized or redacted.
    return undefined;
  }
  if (!session || typeof session !== 'object' || Array.isArray(session)) return undefined;
  delete session.billing;
  delete session.turnError;
  delete session.localDraft;
  delete session.textTarget;
  for (const message of Array.isArray(session.messages) ? session.messages : []) {
    if (Array.isArray(message?.attachments)) {
      message.attachments = message.attachments.map((asset) => storedAsset(asset, session.projectId));
    }
  }
  if (newProjectId) session.projectId = newProjectId;
  return session;
}

// Protect web links before scanning prose. Tool summaries can be truncated
// stringified JSON, so parsing nested strings alone would miss paths.
const webLink = /(https?:\/\/[^\s"'<>，。；（）]+|\/api\/[^\s"'<>，。；（）]+)/gi;
const pathField = /(?:path|dir|file|url|cwd|src|dest|source|target|input|output|root|home)$/i;
// In prose, limit Unix paths to system roots and require a host and share
// for UNC paths. Keep spaces within directory names such as "Alice SSD".
const unixRoot = /\/(?:Users|home|Volumes|private|var|tmp|opt|etc|mnt|media|root|srv|Applications|Library|System|usr)\//;
const windowsRoot = /(?:[a-z]:[\\/]+|\\{2,4}[\w.-]+\\+(?=[^\s\\]))/;
const pathWord = /[^\s\\/"'<>()[\]{},，。；：（）【】「」、]+/.source;
const pathTail = String.raw`(?:${pathWord}(?: +${pathWord})*[\\/]+)*(?:${pathWord})?`;
const localPath = new RegExp(
  String.raw`(?<![a-z0-9_/\\])(?:file:///?|${unixRoot.source}|${windowsRoot.source})${pathTail}`,
  'giu',
);

export async function createLocalPathRedactor(projectRoot: string) {
  const aliases = new Set<string>();
  for (const dir of [projectRoot, os.homedir()]) {
    for (const root of [dir, await realpath(dir).catch(() => dir)]) {
      if (root === path.parse(root).root) continue;
      aliases.add(root);
      aliases.add(root.replaceAll('\\', '/'));
      aliases.add(JSON.stringify(root).slice(1, -1));
    }
  }
  const roots = [...aliases].map((root) =>
    new RegExp(root.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'), process.platform === 'win32' ? 'gi' : 'g'),
  );

  return (field: string, isPathField = false) => {
    if (isPathField && !field.startsWith('/api/') &&
        (path.win32.isAbsolute(field) || /^file:\/\//i.test(field))) {
      return '[local]';
    }
    return field.split(webLink).map((part, index) => {
      if (index % 2) return part;
      part = part.replace(localPath, '[local]');
      for (const root of roots) part = part.replace(root, '[local]');
      return part;
    }).join('');
  };
}

async function archiveSerializer(projectRoot: string) {
  const redactPath = await createLocalPathRedactor(projectRoot);
  function redact(this: { kind?: string }, key: string, field: unknown) {
    if (key === 'rootDir' || key === 'videoOrders') return undefined;
    if (typeof field !== 'string') return field;
    return redactPath(field, pathField.test(key) || this.kind === 'file');
  }
  return (value: unknown) => JSON.stringify(value, redact, 2);
}

export class MissingArchiveAssetsError extends Error {
  readonly missingAssets: MissingArchiveAsset[];

  constructor(missingAssets: MissingArchiveAsset[]) {
    super('Project bundle is missing referenced files. Restore them and retry.');
    this.missingAssets = missingAssets;
  }
}

// Compare the exact canvas snapshot with ZIP entries, never the (possibly stale)
// asset index. Neither a dangling symlink nor a hidden file is packaged.
function checkCanvasAssets(
  canvas: CanvasDocument,
  hasFile: (relativePath: string) => boolean,
  missing: MissingArchiveAsset[],
  importing = false,
) {
  for (const { id, data } of canvas.nodes) {
    const paths = new Set<string>();
    const check = (path?: string) => {
      if (path && isSafeRelativeAssetPath(path) && path.startsWith('assets/') && !hasFile(path)) paths.add(path);
    };
    const checkRef = (ref: AssetRef) => {
      if (!ref.sourceProjectId && !isExternalAssetUrl(ref.url)) check(ref.relativePath);
    };
    data.inputAssets?.forEach(checkRef);
    data.outputAssets?.forEach(checkRef);
    const stage = data.stage3d;
    check(stage?.glbRelativePath);
    check(stage?.backdropImagePath);
    stage?.props?.forEach(prop => check(prop.glbRelativePath));
    stage?.cameras?.forEach(cam => {
      if (!isExternalAssetUrl(cam.lastCaptureUrl)) check(cam.lastCapturePath);
    });
    stage?.snapshots?.forEach(snap => check(snap.assetPath));
    check(data.editorTimeline?.lastRenderedAssetPath);
    data.editorTimeline?.clips?.forEach(clip => {
      if (!clip.sourceProjectId) check(clip.assetPath);
    });

    // Keep the reference and index so Locate original can restore the file.
    // A missing historical take alone does not invalidate the current result.
    if (importing && paths.size && data.status === 'completed') data.status = 'idle';
    data.takeHistory?.forEach(take => take.outputAssets?.forEach(checkRef));
    for (const relativePath of paths) {
      missing.push({
        canvasId: canvas.id, canvasName: canvas.name, nodeId: id, nodeLabel: data.label, relativePath,
      });
    }
  }
}

async function addDirectoryToZip(
  zipFolder: JSZip,
  projectRoot: string,
  relPrefix: string,
  serialize: (value: unknown) => string,
  opts: {
    signal?: AbortSignal;
    canvasFiles?: Set<string>;
    skipFiles?: Set<string>;
    includeAsset?: (rel: string) => boolean;
    missing?: MissingArchiveAsset[];
  } = {},
): Promise<void> {
  const absDir = path.join(projectRoot, relPrefix);
  if (!existsSync(absDir)) return;
  const entries = await readdir(absDir, { withFileTypes: true });
  for (const entry of entries) {
    opts.signal?.throwIfAborted();
    if (entry.name.startsWith('.') || entry.name === 'node_modules') {
      continue;
    }
    const full = path.join(absDir, entry.name);
    const rel = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await addDirectoryToZip(zipFolder, projectRoot, rel, serialize, opts);
    } else if (entry.isFile()) {
      if (opts.skipFiles?.has(rel)) {
        continue;
      }
      if (rel.startsWith('assets/')) {
        if (opts.includeAsset && !opts.includeAsset(rel)) {
          continue;
        }
        // Open each input only as JSZip consumes it, even with thousands of clips.
        zipFolder.file(rel, Readable.from((async function* () {
          yield* createReadStream(full, { signal: opts.signal });
        })(), { objectMode: false }));
      } else if (opts.canvasFiles && (rel.endsWith('.canvas.json') || opts.canvasFiles.has(rel))) {
        const canvas = storedCanvas(await readProjectFile('canvas', full));
        if (opts.missing) checkCanvasAssets(canvas, name => !!zipFolder.file(name), opts.missing);
        zipFolder.file(rel, serialize(canvas));
      } else if (rel.startsWith('sessions/') && rel.endsWith('.json')) {
        const session = sessionDocument(await readFile(full));
        if (session !== undefined) zipFolder.file(rel, serialize(session));
      }
    }
  }
}

async function listCanvasRelFiles(projectRoot: string, listedFiles: Set<string>): Promise<string[]> {
  const result = new Set<string>(listedFiles);
  const canvasesDir = path.join(projectRoot, 'canvases');
  if (existsSync(canvasesDir)) {
    const walk = async (dir: string, relPrefix: string) => {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        const rel = `${relPrefix}/${entry.name}`;
        if (entry.isDirectory()) {
          await walk(full, rel);
        } else if (entry.isFile() && (rel.endsWith('.canvas.json') || listedFiles.has(rel))) {
          result.add(rel);
        }
      }
    };
    await walk(canvasesDir, 'canvases');
  }
  return [...result];
}

function collectCanvasReferencedPaths(canvas: CanvasDocument, out: Set<string>): void {
  const addIfSafe = (rel?: string) => {
    if (rel && isSafeRelativeAssetPath(rel)) out.add(rel);
  };
  for (const node of canvas.nodes) {
    const data = node.data;
    for (const ref of [...(data.inputAssets ?? []), ...(data.outputAssets ?? [])]) {
      if (!ref.sourceProjectId) addIfSafe(ref.relativePath);
    }
    if (data.stage3d) {
      addIfSafe(data.stage3d.glbRelativePath);
      addIfSafe(data.stage3d.backdropImagePath);
      for (const prop of data.stage3d.props ?? []) addIfSafe(prop.glbRelativePath);
      for (const cam of data.stage3d.cameras ?? []) addIfSafe(cam.lastCapturePath);
      for (const snap of data.stage3d.snapshots ?? []) addIfSafe(snap.assetPath);
    }
    if (data.editorTimeline) {
      addIfSafe(data.editorTimeline.lastRenderedAssetPath);
      for (const clip of data.editorTimeline.clips ?? []) {
        if (!clip.sourceProjectId) addIfSafe(clip.assetPath);
      }
    }
  }
}

// These two editable workflow records share a parent directory with legacy chats.
// Never walk sessions/ for a shared bundle or follow a link into another project.
async function addWorkflowRecords(
  zip: JSZip, project: ProjectMetadata, serialize: (value: unknown) => string,
) {
  const root = await realpath(project.rootDir);
  const privateFields = new Set(['messages', 'accountOwner', 'queuedMessages', 'localDraft', 'billing', 'turnError', 'textTarget']);
  for (const rel of ['sessions/adapt/snapshot.json', 'sessions/remake/remake.json']) {
    const file = path.join(root, rel);
    if (await realpath(file).catch(() => null) !== file || !(await stat(file)).isFile()) continue;
    const raw = await readFile(file, 'utf8');
    let record;
    try {
      record = JSON.parse(raw, (key, value) => {
        if (privateFields.has(key)) {
          throw new SyntaxError('Not a portable workflow record');
        }
        return key === 'libraryItemId' ? undefined : value;
      });
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
    if (!record || !project.canvases?.some(canvas => canvas.id === record.canvasId)) continue;
    if (rel === 'sessions/adapt/snapshot.json') {
      const meta = project.adaptationMeta;
      if (!meta || record.runId !== meta.runId || record.sourceAnalysisId !== meta.sourceAnalysisId ||
          record.draft?.runId !== meta.runId || !Array.isArray(record.production?.shots)) continue;
    } else if (record.schemaVersion !== 2 || record.projectId !== project.id ||
        !Array.isArray(record.shots) || !Array.isArray(record.cast)) {
      continue;
    }
    zip.file(rel, serialize(record));
  }
}

function missingPathAllocator() {
  const missingPaths = new Map<string, string>();
  return (owner: string, relativePath: string) => {
    const key = JSON.stringify([owner, relativePath]);
    let missing = missingPaths.get(key);
    if (!missing) {
      missing = `assets/missing/${randomUUID()}/${path.basename(relativePath)}`;
      missingPaths.set(key, missing);
    }
    return missing;
  };
}

export type ArchiveMode = 'share' | 'backup-with-sessions';

async function projectArchive(
  store: ProjectStore,
  projectId: string,
  optsOrMode: ProjectExportOptions | ArchiveMode = {},
  canAccessProject?: (id: string) => boolean,
  signal?: AbortSignal,
) {
  const opts: ProjectExportOptions = typeof optsOrMode === 'string'
    ? { includeSessions: optsOrMode === 'backup-with-sessions' }
    : optsOrMode;
  const mode: ProjectArchiveMode = opts.mode === 'lightweight' ? 'lightweight' : 'full';
  const includeSessions = opts.includeSessions === true;
  const project = await store.getProject(projectId);
  const slug =
    Array.from(
      sanitizeFilename(project.name || project.id)
        .toWellFormed()
        .toLowerCase()
        .replace(/\s+/g, '-'),
    )
      .slice(0, 48)
      .join('') || project.id;

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const rootFolder = zip.folder(slug)!;

  const serialize = await archiveSerializer(project.rootDir);
  rootFolder.file('project.json', serialize(project));

  const inlinedAssets = new Map<string, { absPath: string; targetRelPath: string; ref: AssetRef }>();
  // An earlier import may already own the same shared path. Give this snapshot its own namespace.
  const snapshotId = randomUUID();
  const missingPath = missingPathAllocator();
  const inlineExternalRef = async (ref: AssetRef, location: Omit<MissingArchiveAsset, 'relativePath'>): Promise<AssetRef> => {
    if (!ref.sourceProjectId || ref.sourceProjectId === project.id || !ref.relativePath || !isSafeRelativeAssetPath(ref.relativePath)) {
      return ref;
    }
    if (!isCanonicalProjectId(ref.sourceProjectId) || (canAccessProject && !canAccessProject(ref.sourceProjectId))) {
      throw new MissingArchiveAssetsError([{ ...location, relativePath: ref.relativePath }]);
    }
    const sourceAbs = await store.resolveAssetAbsolutePath(ref.sourceProjectId, ref.relativePath).catch(() => null);
    if (!sourceAbs) return ref;
    const info = await stat(sourceAbs).catch(() => null);
    if (!info?.isFile()) return ref;

    const stripped = ref.relativePath.replace(/^assets\//, '');
    const targetRelPath = `assets/shared/${ref.sourceProjectId}/${snapshotId}/${stripped}`;
    if (!isSafeArchiveRelativePath(targetRelPath)) return ref;

    const key = `${ref.sourceProjectId}:${ref.relativePath}`;
    const copy: AssetRef = { ...ref, relativePath: targetRelPath };
    delete copy.sourceProjectId;
    if (!isExternalAssetUrl(copy.url)) delete copy.url;
    if (!inlinedAssets.has(key)) {
      inlinedAssets.set(key, { absPath: sourceAbs, targetRelPath, ref: copy });
    }
    return copy;
  };

  const listedCanvasFiles = new Set(project.canvases?.map((ref) => ref.file));
  const canvasRelFiles = await listCanvasRelFiles(project.rootDir, listedCanvasFiles);
  const processedCanvasFiles = new Set<string>();
  const processedCanvases: Array<{ rel: string; canvas: CanvasDocument }> = [];
  const referencedPaths = new Set<string>();
  if (project.coverAssetPath && isSafeRelativeAssetPath(project.coverAssetPath)) {
    referencedPaths.add(project.coverAssetPath);
  }
  for (const entity of project.entities ?? []) {
    if (entity.refAssetPath && isSafeRelativeAssetPath(entity.refAssetPath)) {
      referencedPaths.add(entity.refAssetPath);
    }
  }

  for (const rel of canvasRelFiles) {
    signal?.throwIfAborted();
    const abs = path.join(project.rootDir, rel);
    if (!existsSync(abs)) continue;
    const normalized = storedCanvas(await readProjectFile('canvas', abs));
    const updatedNodes = [];
    for (const node of normalized.nodes) {
      const data = { ...node.data };
      const inline = (ref: AssetRef) => inlineExternalRef(ref, {
        canvasId: normalized.id, canvasName: normalized.name, nodeId: node.id, nodeLabel: data.label,
      });
      if (data.inputAssets) {
        data.inputAssets = await Promise.all(data.inputAssets.map(inline));
      }
      if (data.outputAssets) {
        data.outputAssets = await Promise.all(data.outputAssets.map(inline));
      }
      if (data.editorTimeline?.clips) {
        const clips = await Promise.all(data.editorTimeline.clips.map(async (clip) => {
          if (!clip.sourceProjectId || !clip.assetPath) return clip;
          const ref = await inline({
            id: clip.id, kind: clip.kind, name: path.basename(clip.assetPath),
            sourceProjectId: clip.sourceProjectId, relativePath: clip.assetPath, createdAt: normalized.createdAt,
          });
          const local = { ...clip, assetPath: ref.relativePath };
          delete local.thumbnailUrl;
          if (ref.sourceProjectId) {
            // A full ZIP may also include an unreferenced file at the old shared path.
            // Keep the unresolved link out of the legacy packaged-file lookup on import.
            local.assetPath = missingPath(ref.sourceProjectId, ref.relativePath);
          } else {
            delete local.sourceProjectId;
          }
          return local;
        }));
        data.editorTimeline = { ...data.editorTimeline, clips };
      }
      if (mode === 'lightweight') {
        delete data.takeHistory;
      } else if (data.takeHistory) {
        data.takeHistory = await Promise.all(
          data.takeHistory.map(async (take) =>
            take.outputAssets
              ? { ...take, outputAssets: await Promise.all(take.outputAssets.map(inline)) }
              : take,
          ),
        );
      }
      updatedNodes.push({ ...node, data });
    }
    const processedCanvas: CanvasDocument = { ...normalized, nodes: updatedNodes };
    if (mode === 'lightweight') {
      collectCanvasReferencedPaths(processedCanvas, referencedPaths);
    }
    processedCanvases.push({ rel, canvas: processedCanvas });
    processedCanvasFiles.add(rel);
  }
  const interactiveRecords = await collectInteractiveArchiveRecords(project.rootDir, mode === 'lightweight' ? referencedPaths : undefined, signal);

  const assetsIndexPath = path.join(project.rootDir, 'assets-index.json');
  let mergedIndex: Record<string, AssetItem> | undefined;
  if (existsSync(assetsIndexPath)) {
    try {
      const index = storedAssetIndex(await store.readAssetIndex(project.rootDir));
      if (mode === 'lightweight') {
        mergedIndex = Object.fromEntries(
          Object.entries(index).filter(([key, item]) =>
            referencedPaths.has(key) || referencedPaths.has(item.relativePath),
          ),
        );
      } else {
        mergedIndex = { ...index };
      }
    } catch (error) {
      // A malformed optional index can be rebuilt. Version errors must still block export.
      if (!(error instanceof MalformedProjectFileError)) throw error;
    }
  }
  if (inlinedAssets.size > 0) {
    mergedIndex ??= {};
    for (const { targetRelPath, ref } of inlinedAssets.values()) {
      if (mergedIndex[targetRelPath]) continue;
      const item: AssetItem = {
        ...ref,
        relativePath: targetRelPath,
        projectId: project.id,
        projectName: project.name,
        source: 'local',
      };
      delete item.sourceProjectId;
      if (!isExternalAssetUrl(item.url)) delete item.url;
      mergedIndex[targetRelPath] = item;
    }
  }
  if (mergedIndex) {
    rootFolder.file('assets-index.json', serialize(assetIndexDocument(mergedIndex)));
  }

  // The directory walk skips child symlinks but still needs a trusted root.
  await store.resolveAssetAbsolutePath(projectId, 'assets');
  await addDirectoryToZip(rootFolder, project.rootDir, 'assets', serialize, {
    signal, includeAsset: mode === 'lightweight' ? (rel) => referencedPaths.has(rel) : undefined,
  });
  await addHiddenInteractivePosterFiles(rootFolder, store, projectId, interactiveRecords, signal);

  for (const { absPath, targetRelPath } of inlinedAssets.values()) {
    if (rootFolder.file(targetRelPath)) throw new Error('Conflicting shared asset path in archive');
    rootFolder.file(
      targetRelPath,
      Readable.from((async function* () {
        yield* createReadStream(absPath, { signal });
      })(), { objectMode: false }),
    );
  }

  const missingAssets: MissingArchiveAsset[] = [];
  for (const { rel, canvas } of processedCanvases) {
    checkCanvasAssets(canvas, name => !!rootFolder.file(name), missingAssets);
    rootFolder.file(rel, serialize(canvas));
  }
  await addDirectoryToZip(rootFolder, project.rootDir, 'canvases', serialize, {
    signal, canvasFiles: listedCanvasFiles,
    skipFiles: processedCanvasFiles,
    missing: missingAssets,
  });
  for (const { rel, story } of interactiveRecords) rootFolder.file(rel, serialize(story));
  if (missingAssets.length) throw new MissingArchiveAssetsError(missingAssets);
  // Only explicit local migrations carry history. Public downloads and MCP share the safe default.
  if (includeSessions) {
    await addDirectoryToZip(rootFolder, project.rootDir, PORTABLE_SESSIONS, serialize, { signal });
    // Overlay current sessions by filename in the existing portable layout.
    // Never include other agent state or copy session JSON without redaction.
    const runtimeDir = path.join(project.rootDir, RUNTIME_SESSIONS);
    if (existsSync(runtimeDir)) {
      for (const entry of await readdir(runtimeDir, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith('.') || !entry.name.endsWith('.json')) continue;
        const session = sessionDocument(await readFile(path.join(runtimeDir, entry.name), { signal }));
        if (session && `${session.id}.json` === entry.name && Array.isArray(session.messages)) {
          rootFolder.file(`${PORTABLE_SESSIONS}/${entry.name}`, serialize(session));
        }
      }
    }
  } else {
    await addWorkflowRecords(rootFolder, project, serialize);
  }

  return { zip, filename: `${slug}${BRAND.internal.primaryArchiveExt}` };
}

export async function exportProjectZip(
  store: ProjectStore,
  projectId: string,
  optsOrMode?: ProjectExportOptions | ArchiveMode,
  canAccessProject?: (id: string) => boolean,
) {
  const { zip, filename } = await projectArchive(store, projectId, optsOrMode, canAccessProject);
  return { filename, buffer: await zip.generateAsync({ type: 'nodebuffer', ...compression }) };
}

export async function streamProjectZip(
  store: ProjectStore,
  projectId: string,
  progress: (percent: number) => void,
  optsOrMode?: ProjectExportOptions | ArchiveMode,
  canAccessProject?: (id: string) => boolean,
  signal?: AbortSignal,
) {
  const { zip, filename } = await projectArchive(store, projectId, optsOrMode, canAccessProject, signal);
  signal?.throwIfAborted();
  return { filename, stream: compressedStream(zip, progress) };
}

async function parseArchiveZip(zip: ZipFile) {
  const fileMap = await archiveEntries(zip);
  const meta = fileMap.get('project.json');
  if (!meta) throw new Error(`Invalid ${BRAND.displayName} archive: missing project.json`);
  const parsedMeta = parseProjectFile('project', (await readDocument(zip, meta)).toString('utf8'));
  // Legacy bundles may carry tasks belonging to the exporting account.
  delete parsedMeta.videoOrders;
  const assetsIndexBuf = fileMap.get('assets-index.json');
  const parsedIndex = assetsIndexBuf
    ? storedAssetIndex(parseProjectFile('assets', (await readDocument(zip, assetsIndexBuf)).toString('utf8')))
    : undefined;
  const canvasFiles = new Set(parsedMeta.canvases?.map((ref) => ref.file));
  const canvases = new Map<string, CanvasDocument>();
  const localPaths = new Set<string>();
  for (const name of canvasFiles) {
    if (!isSafeArchiveRelativePath(name)) throw new Error('Invalid canvas path in archive');
  }
  const interactiveExtracted = await extractInteractiveArchiveStories(zip, fileMap, meta.uncompressedSize + (assetsIndexBuf?.uncompressedSize ?? 0));
  const interactiveStories = interactiveExtracted.stories;
  let metadataBytes = interactiveExtracted.metadataBytes;
  for (const [name, entry] of fileMap) {
    if ((name.startsWith('canvases/') && name.endsWith('.canvas.json')) || canvasFiles.has(name)) {
      metadataBytes += entry.uncompressedSize;
      if (metadataBytes > 64 * 1024 * 1024) throw new Error('Archive metadata exceeds maximum allowed size');
      const canvas = storedCanvas(parseProjectFile('canvas', (await readDocument(zip, entry)).toString('utf8')));
      collectCanvasReferencedPaths(canvas, localPaths);
      canvases.set(name, canvas);
    } else if (name !== 'project.json' && name !== 'assets-index.json' && !name.startsWith('assets/') &&
        !interactiveStories.has(name) && !SESSION_DIRECTORIES.some(dir => name.startsWith(dir + '/') && name.endsWith('.json'))) {
      // Hand-packed projects can include reports, previews and private state.
      fileMap.delete(name);
    }
  }
  for (const name of canvasFiles) {
    if (!canvases.has(name)) throw new Error('Missing canvas in archive');
  }
  // An unbundled clip owner belongs to the exporting machine. Never reconnect it to
  // a same-named project or local file on import. Keep a missing path for recovery.
  const missingPath = missingPathAllocator();
  const clearPackagedSourceIds = (doc: CanvasDocument): CanvasDocument => ({
    ...doc,
    nodes: doc.nodes.map((node) => {
      const clearRef = <T extends AssetRef | EditorTimelineClip>(ref: T): T => {
        const relativePath = 'assetPath' in ref ? ref.assetPath : ref.relativePath;
        if ('assetPath' in ref && relativePath && !isSafeRelativeAssetPath(relativePath)) {
          throw new Error('Unsafe timeline asset path in archive');
        }
        const owner = ref.sourceProjectId;
        if (!owner || !relativePath) return ref;
        if (!('assetPath' in ref) && !fileMap.has(relativePath)) return ref;
        const copy = { ...ref };
        delete copy.sourceProjectId;
        // Older bundles can retain the owner on an already inlined shared path.
        const packaged = relativePath.startsWith(`assets/shared/${owner}/`) &&
          fileMap.has(relativePath) && !localPaths.has(relativePath);
        if (!packaged) {
          if ('assetPath' in copy) copy.assetPath = missingPath(owner, relativePath);
          else if (!isExternalAssetUrl(copy.url)) copy.relativePath = missingPath(owner, relativePath);
        }
        return copy;
      };
      const data = { ...node.data };
      if (data.inputAssets) data.inputAssets = data.inputAssets.map(clearRef);
      if (data.outputAssets) data.outputAssets = data.outputAssets.map(clearRef);
      if (data.editorTimeline?.clips) {
        // Older archives can carry a stale thumbnail with or without an owner.
        const clips = data.editorTimeline.clips.map(clip => {
          const local = clearRef(clip);
          if (!local.thumbnailUrl || timelineThumbnailUrl(clip)) return local;
          const copy = { ...local };
          delete copy.thumbnailUrl;
          return copy;
        });
        data.editorTimeline = { ...data.editorTimeline, clips };
      }
      if (data.takeHistory) {
        data.takeHistory = data.takeHistory.map((take) =>
          take.outputAssets
            ? { ...take, outputAssets: take.outputAssets.map(clearRef) }
            : take,
        );
      }
      return { ...node, data };
    }),
  });
  for (const [name, doc] of canvases) canvases.set(name, clearPackagedSourceIds(doc));
  return { fileMap, parsedMeta, parsedIndex, canvases, interactiveStories };
}

function sanitizeImportedCanvasNodes(doc: CanvasDocument): CanvasDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) => {
      const data = { ...node.data };
      delete data.lastJobId;
      delete data.errorMessage;
      delete data.uploadState;
      if (data.status === 'running' || data.status === 'queued' || data.status === 'waiting' || data.status === 'error') {
        const hasOutput =
          (data.outputAssets?.length ?? 0) > 0 ||
          Boolean(typeof data.outputText === 'string' && data.outputText.trim()) ||
          (data.scriptShots?.length ?? 0) > 0;
        data.status = hasOutput ? 'completed' : 'idle';
      }
      return { ...node, data };
    }),
  };
}

type ProjectImportOptions = { name?: string; fromTemplate?: boolean; onProgress?: (percent: number) => void; signal?: AbortSignal };

export async function importProjectZip(
  store: ProjectStore, zipBuffer: Buffer | string, opts: ProjectImportOptions = {},
): Promise<{ project: ProjectMetadata; canvas: CanvasDocument; missingAssets?: MissingArchiveAsset[] }> {
  return withArchive(zipBuffer, zip => importProject(store, zip, opts));
}

async function importProject(store: ProjectStore, zip: ZipFile, opts: ProjectImportOptions) {
  const { fileMap, parsedMeta, parsedIndex, canvases, interactiveStories } = await parseArchiveZip(zip);
  const missingAssets: MissingArchiveAsset[] = [];
  for (const canvas of canvases.values()) {
    checkCanvasAssets(canvas, name => fileMap.has(name), missingAssets, true);
  }
  // A published template's archive ID is shared across installations.
  const preferredId = opts.fromTemplate ? `proj-${randomUUID()}` : parsedMeta.id;
  const { id: newProjectId, rootDir: destRoot } = await store.reserveImportRoot(preferredId);
  // Keep the exclusive mkdir reservation across platforms. Only project.json
  // publishes a project to readers, so atomically install that file last.
  try {
    await store.ensureProjectLayout(destRoot);

    const now = new Date().toISOString();

    let extracted = 0;
    let reported = 0;
    for (const [relName, data] of fileMap.entries()) {
      opts.signal?.throwIfAborted();
      const progress = 10 + Math.floor(15 * ++extracted / fileMap.size) * 5;
      if (progress > reported) {
        reported = progress;
        opts.onProgress?.(progress);
      }
      if (relName === 'project.json' || relName === 'assets-index.json') {
        continue;
      }
      const targetPath = path.join(destRoot, relName);
      await mkdir(path.dirname(targetPath), { recursive: true });

      const canvasDoc = canvases.get(relName);
      if (canvasDoc) {
        const sanitized = sanitizeImportedCanvasNodes({ ...canvasDoc, projectId: newProjectId });
        await writeJsonAtomic(targetPath, sanitized);
        continue;
      }

      if (await writeInteractiveArchiveStory(interactiveStories, relName, targetPath, newProjectId)) continue;

      if (SESSION_DIRECTORIES.some((dir) => relName.startsWith(`${dir}/`)) && relName.endsWith('.json')) {
        const session = sessionDocument(await readDocument(zip, data), newProjectId);
        if (session !== undefined) await writeJsonAtomic(targetPath, session);
        continue;
      }
      await extractFile(zip, data, targetPath, opts.signal);
    }

    if (parsedIndex) {
      const rewritten: Record<string, AssetItem> = {};
      for (const [key, item] of Object.entries(parsedIndex)) {
        rewritten[key] = {
          ...item,
          projectId: newProjectId,
          projectName: opts.name?.trim() || parsedMeta.name,
        };
      }
      await writeJsonAtomic(path.join(destRoot, 'assets-index.json'), assetIndexDocument(rewritten));
    }

    const importedMeta: ProjectMetadata = {
      ...parsedMeta,
      id: newProjectId,
      name: opts.name?.trim() || parsedMeta.name || '导入的项目',
      rootDir: destRoot,
      linkedExternal: false,
      updatedAt: now,
    };

    if (!importedMeta.canvases || importedMeta.canvases.length === 0) {
      const fallbackCanvas: CanvasDocument = {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: 'canvas-1',
        projectId: newProjectId,
        name: '画布 1',
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        createdAt: now,
        updatedAt: now,
      };
      await writeJsonAtomic(
        path.join(destRoot, 'canvases/canvas-1.canvas.json'),
        fallbackCanvas,
      );
      importedMeta.activeCanvasId = 'canvas-1';
      importedMeta.canvases = [
        {
          id: 'canvas-1',
          name: '画布 1',
          file: 'canvases/canvas-1.canvas.json',
          order: 0,
          nodeCount: 0,
          updatedAt: now,
        },
      ];
    }

    const canvas = await store.readCanvas(importedMeta, importedMeta.activeCanvasId);
    opts.signal?.throwIfAborted();
    await writeJsonAtomic(path.join(destRoot, 'project.json'), importedMeta);
    return { project: importedMeta, canvas, ...(missingAssets.length > 0 && { missingAssets }) };
  } catch (error) {
    await rm(destRoot, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}

export async function importCanvasFromZip(
  store: ProjectStore,
  projectId: string,
  zipBuffer: Buffer,
  opts: { name?: string; agentSource?: { canvasId: string; revision: string } } = {},
): Promise<CanvasDocument> {
  return withArchive(zipBuffer, zip => importCanvas(store, projectId, zip, opts));
}

async function publishCanvasAsset(temporary: string, target: string) {
  try {
    await link(temporary, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return;
    if (!code || !['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EPERM', 'EACCES', 'EMLINK'].includes(code)) throw error;
    // External volumes may lack hard links. An exclusive copy of the verified
    // file cannot overwrite another import that won the race to this name.
    try {
      await copyFile(temporary, target, constants.COPYFILE_EXCL);
    } catch (copyError) {
      if ((copyError as NodeJS.ErrnoException).code !== 'EEXIST') throw copyError;
    }
  }
}

async function importCanvas(
  store: ProjectStore, projectId: string, zip: ZipFile,
  opts: { name?: string; agentSource?: { canvasId: string; revision: string } },
) {
  const project = await store.getProject(projectId);
  const { fileMap, parsedMeta, parsedIndex, canvases } = await parseArchiveZip(zip);

  // Pick the active canvas from the bundle, falling back to the first available canvas.
  const activeRef = parsedMeta.canvases?.find((c) => c.id === parsedMeta.activeCanvasId);
  const sourceCanvas =
    (activeRef ? canvases.get(activeRef.file) : undefined) ??
    [...canvases.values()][0];
  if (!sourceCanvas) {
    throw new Error(`Invalid ${BRAND.displayName} template archive: no canvas found`);
  }

  // Copy bundle assets into the target project directory without clobbering existing files.
  for (const [relName, data] of fileMap.entries()) {
    if (!relName.startsWith('assets/')) continue;
    const targetPath = path.join(project.rootDir, relName);
    if (existsSync(targetPath)) continue;
    await mkdir(path.dirname(targetPath), { recursive: true });
    const temporary = targetPath + '.tmp-' + randomUUID();
    try {
      await extractFile(zip, data, temporary);
      await publishCanvasAsset(temporary, targetPath);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  if (parsedIndex && Object.keys(parsedIndex).length > 0) {
    await store.updateAssetIndex(project, (currentIndex) => {
      let changed = false;
      for (const [key, item] of Object.entries(parsedIndex)) {
        if (currentIndex[key]) continue;
        currentIndex[key] = {
          ...item,
          projectId: project.id,
          projectName: project.name,
        };
        changed = true;
      }
      return changed;
    });
  }

  const idMap = new Map<string, string>();
  const remappedNodes = sourceCanvas.nodes.map((node) => {
    const newId = `node-${randomUUID().slice(0, 8)}`;
    idMap.set(node.id, newId);
    const cloned = structuredClone(node);
    if (!isWorkflowSource(sourceCanvas, node)) cloned.data.status = 'idle';
    delete cloned.data.lastJobId;
    delete cloned.data.errorMessage;
    return { ...cloned, id: newId };
  });
  const remappedEdges = sourceCanvas.edges
    .filter((edge) => idMap.has(edge.source) && idMap.has(edge.target))
    .map((edge) => ({
      ...structuredClone(edge),
      id: `edge-${randomUUID().slice(0, 8)}`,
      source: idMap.get(edge.source)!,
      target: idMap.get(edge.target)!,
      animated: false,
    }));

  return store.createCanvas(projectId, {
    name: opts.name?.trim() || sourceCanvas.name || parsedMeta.name || '模板画布',
    nodes: remappedNodes,
    edges: remappedEdges,
    agentSource: opts.agentSource,
  });
}
