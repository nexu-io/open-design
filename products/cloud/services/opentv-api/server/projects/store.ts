import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { FileCache } from '../file-cache.ts';
import { pipeline } from 'node:stream/promises';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import {
  type FileHandle,
  copyFile,
  link,
  open,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import type { ProjectAccess } from './source-access.ts';
import { renameWithRetry } from '../rename-with-retry.ts';
import { buildAssetUrl, isExternalAssetUrl, isSubtitlePath } from '../../../../packages/opentv-shared/asset-urls.ts';
import { canvasPortMode } from '../../../../packages/opentv-shared/canvas-ports.ts';
import { OFFICIAL_MATERIAL_PRESETS } from '../../../../packages/opentv-shared/material-presets.ts';
import { lipsyncConflictIssue, NodeValidationError } from '../../../../packages/opentv-shared/node-validation.ts';
import type {
  AspectRatio,
  AssetCategory,
  AssetItem,
  AssetKind,
  AssetRole,
  AssetRecoveryStatus,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasNodeData,
  CanvasRef,
  CanvasViewport,
  MaterialCategory,
  MaterialPreset,
  NodeType,
  VideoOrder,
  ProjectAdaptationMeta,
  ProjectMetadata,
} from '../../../../packages/opentv-shared/types.ts';
import { removeAssetThumbnails } from '../media/thumbnails.ts';
import { extractVideoPosterFrame } from '../media/ffmpeg.ts';
import {
  probeImageBufferDimensions,
  probeImageFileDimensions,
} from '../media/image-dimensions.ts';
import { takeKey, takeUsage } from './analytics.ts';
import { storedAssetIndex, storedCanvas } from './asset-paths.ts';
import {
  assetIndexDocument,
  PROJECT_SCHEMA_VERSION,
  ProjectSchemaError,
  readProjectFile,
} from './schema.ts';

export { buildAssetUrl };

function validateNewLipsyncConnections(next: CanvasDocument, previousEdges: CanvasEdge[] = []) {
  const nodes = new Map(next.nodes.map(node => [node.id, node]));
  const existing = new Map(previousEdges.map(edge => [edge.id, edge]));
  const inputs = new Map<string, { source: string; added: boolean }>();
  for (const edge of next.edges) {
    const target = nodes.get(edge.target);
    const source = nodes.get(edge.source);
    if (target?.type !== 'video' || !source) continue;
    const channel = source.type === 'editor' ? 'video' : source.type;
    if (channel !== 'video' && channel !== 'audio') continue;
    if (canvasPortMode(target) !== 'lipsync') continue;
    const original = existing.get(edge.id);
    const added = original?.source !== edge.source || original.target !== edge.target;
    const key = `${target.id}:${channel}`;
    const prior = inputs.get(key);
    if (prior && prior.source !== edge.source && (added || prior.added)) {
      const issue = lipsyncConflictIssue(target);
      throw new NodeValidationError(issue.message, issue.code);
    }
    inputs.set(key, { source: edge.source, added: added || Boolean(prior?.added) });
  }
}

function isPreviewMedia(kind: AssetKind) {
  return kind === 'image' || kind === 'audio' || kind === 'video';
}

async function hashFile(filename: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

const ASSET_SUBDIRS = [
  'characters',
  'images',
  'videos',
  'audio',
  'scripts',
  '3d',
  'files',
] as const;

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/x-m4v',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.fountain': 'text/plain; charset=utf-8',
  '.srt': 'application/x-subrip; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.lrc': 'text/plain; charset=utf-8',
  '.ass': 'text/plain; charset=utf-8',
  '.ssa': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'application/yaml; charset=utf-8',
  '.yml': 'application/yaml; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.ts': 'text/typescript; charset=utf-8',
  '.tsx': 'text/typescript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.jsx': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.py': 'text/x-python; charset=utf-8',
  '.sh': 'text/x-shellscript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.scss': 'text/css; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'text/plain; charset=utf-8',
  '.stl': 'model/stl',
  '.3mf': 'model/3mf',
  '.sculta': 'text/plain; charset=utf-8',
  '.forma': 'text/plain; charset=utf-8',
};

export function mimeTypeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

export function inferAssetKindFromFilename(filename: string): AssetKind {
  const ext = path.extname(filename).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg', '.bmp'].includes(ext)) {
    return 'image';
  }
  if (['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi'].includes(ext)) {
    return 'video';
  }
  if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac'].includes(ext)) {
    return 'audio';
  }
  if (isSubtitlePath(filename)) return 'script';
  if (
    [
      '.txt',
      '.md',
      '.markdown',
      '.csv',
      '.fountain',
      '.json',
      '.yaml',
      '.yml',
      '.xml',
      '.toml',
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.py',
      '.sh',
      '.html',
      '.css',
      '.scss',
      '.sql',
    ].includes(ext)
  ) {
    return 'script';
  }
  if (['.glb', '.gltf', '.obj', '.stl', '.3mf'].includes(ext)) {
    return 'model3d';
  }
  return 'other';
}

export function defaultSubdirForAsset(
  kind: AssetKind,
  category?: AssetCategory,
): (typeof ASSET_SUBDIRS)[number] {
  if (category === 'character') return 'characters';
  if (kind === 'model3d' || category === 'model3d') return '3d';
  if (kind === 'image') return 'images';
  if (kind === 'video') return 'videos';
  if (kind === 'audio') return 'audio';
  if (kind === 'script') return 'scripts';
  return 'files';
}

export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${randomUUID()}`;
  try {
    await writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    await renameWithRetry(tmpPath, filePath);
  } finally {
    await rm(tmpPath, { force: true }).catch(() => undefined);
  }
}

export async function readJsonFile<T>(filePath: string): Promise<T> {
  const raw = await readFile(filePath, 'utf8');
  return JSON.parse(raw) as T;
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
  if (!cleaned || cleaned.includes('..')) {
    throw new Error(`Invalid identifier: ${raw}`);
  }
  return cleaned;
}

// Check untrusted IDs before authorization. resolveProjectRoot normalizes aliases with sanitizeId.
export function isCanonicalProjectId(id: unknown): id is string {
  return typeof id === 'string' && !!id.trim() && sanitizeId(id) === id;
}

export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw.trim()).replace(/[\x00-\x1f/\\:]/g, '-').replace(/(?<![. ])[. ]+$/, '');
  return base || `asset-${Date.now()}`;
}

function defaultNodeLabel(nodeType: NodeType): string {
  switch (nodeType) {
    case 'text':
      return '文本节点';
    case 'script':
      return '剧本节点';
    case 'image':
      return '图片节点';
    case 'video':
      return '视频节点';
    case 'director':
      return '导演台';
    case 'editor':
      return '剪辑器';
    case 'audio':
      return '音频节点';
    case 'stage3d':
      return '3D 虚拟片场';
  }
}

interface LinkedProjectRecord {
  id: string;
  rootDir: string;
}

export interface CreateProjectInput {
  id?: string;
  name: string;
  description?: string;
  kind?: ProjectMetadata['kind'];
  aspectRatio?: AspectRatio;
  tags?: string[];
  adaptationMeta?: ProjectAdaptationMeta;
  initialCanvasName?: string;
  initialNodes?: CanvasNode[];
  initialEdges?: CanvasEdge[];
}

function hasDimensions({ width, height }: { width?: number; height?: number }) {
  return typeof width === 'number' && Number.isFinite(width) && width > 0 &&
    typeof height === 'number' && Number.isFinite(height) && height > 0;
}

export interface SaveAssetBufferOptions {
  imageOrigin?: AssetItem['imageOrigin'];
  signal?: AbortSignal;
  buffer: Buffer;
  filename: string;
  kind?: AssetKind;
  category?: AssetCategory;
  role?: AssetRole;
  mimeType?: string;
  canvasId?: string;
  nodeId?: string;
  model?: string;
  prompt?: string;
  source?: 'generated' | 'uploaded' | 'local';
  width?: number;
  height?: number;
  durationSec?: number;
}

export const CANVAS_REVISION_PATTERN = /^[a-f0-9]{64}$/;

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalizeValue(v);
      }
    }
    return out;
  }
  return value;
}

export function computeCanvasRevision(
  canvas: Pick<CanvasDocument, 'id' | 'projectId' | 'name' | 'nodes' | 'edges' | 'consistencyLock'>,
): string {
  const payload = canonicalizeValue({
    id: canvas.id,
    projectId: canvas.projectId,
    name: canvas.name,
    nodes: canvas.nodes,
    edges: canvas.edges,
    consistencyLock: canvas.consistencyLock ?? null,
  });
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export class CanvasRevisionConflictError extends Error {
  readonly code = 'CANVAS_REVISION_CONFLICT';
  readonly expectedRevision: string;
  readonly currentRevision: string;

  constructor(expectedRevision: string, currentRevision: string) {
    super(
      `Canvas revision conflict: expected ${expectedRevision}, but current canvas revision is ${currentRevision}. Re-read the canvas before writing.`,
    );
    this.name = 'CanvasRevisionConflictError';
    this.expectedRevision = expectedRevision;
    this.currentRevision = currentRevision;
  }
}

export interface CanvasWriteOptions {
  expectedRevision?: string;
  preserveLipsyncConflicts?: boolean;
}

// Hash the same relative references on read, save and optimistic revision checks.
function attachCanvasRevision(doc: CanvasDocument): CanvasDocument {
  const stored = storedCanvas(doc);
  return {
    ...stored,
    revision: computeCanvasRevision(stored),
  };
}

export interface AddNodeInput {
  id?: string;
  type: NodeType;
  position?: { x: number; y: number };
  width?: number;
  height?: number;
  data?: Partial<CanvasNodeData>;
}

async function checkNewCanvasPath(file: string) {
  if (existsSync(file)) {
    await readProjectFile('canvas', file);
    throw new Error('Cannot overwrite an existing canvas');
  }
}

async function writeNewCanvas(file: string, canvas: CanvasDocument) {
  await checkNewCanvasPath(file);
  await writeJsonAtomic(file, canvas);
}

// Recovery identity and guarded execution state stay on the server.
export function clientProject(project: ProjectMetadata) {
  if (!project.videoOrders) return project;
  return {
    ...project,
    videoOrders: project.videoOrders.map(({ id, jobId, taskId, workspaceId, canvasId, nodeId, status, waitTimedOut, actualCostUsd, inputKey, supersededBy, take }) =>
      ({ id, jobId, taskId, workspaceId, canvasId, nodeId, status, waitTimedOut, actualCostUsd, inputKey, supersededBy, take: { modelId: take?.modelId } })),
  };
}

export interface UserDataScope {
  accountId: string;
  workspaceId: string;
}

export class ProjectStore {
  readonly projectsRoot: string;
  onWrite?: (projectId: string) => void;
  private readonly projectLocks = new Map<string, Promise<unknown>>();

  // Lists and nested services (remake, adaptation, MCP) share one store.
  // Keep the caller's predicate local to this request, including async work.
  private readonly readAccess = new AsyncLocalStorage<ProjectAccess>();

  withProjectAccess<T>(allowed: ProjectAccess, run: () => T): T {
    const parent = this.readAccess.getStore();
    return this.readAccess.run(parent ? id => parent(id) && allowed(id) : allowed, run);
  }

  readonly hosted: boolean;
  private readonly userData = new AsyncLocalStorage<string | null>();

  // Only the host may supply this identity. A project permission alone cannot
  // establish ownership of personal drafts, portraits or material presets.
  withUserDataScope<T>(scope: UserDataScope | undefined, run: () => T): T {
    const key = scope?.accountId?.trim() && scope.workspaceId?.trim()
      ? createHash('sha256').update(JSON.stringify([scope.accountId, scope.workspaceId])).digest('hex')
      : null;
    return this.userData.run(key ? path.join(this.projectsRoot, '.users', key) : null, run);
  }

  get userDataRoot(): string | undefined {
    const root = this.userData.getStore();
    if (root === undefined && !this.hosted) return this.projectsRoot;
    return root ?? undefined;
  }

  // Hosts register new projects after success. Allow only directories we
  // exclusively reserved in this initializer, and revoke even in detached work.
  private readonly creating = new AsyncLocalStorage<Map<string, string>>();

  async withProjectCreation<T>(initialize: () => Promise<T>): Promise<T> {
    const allowed = this.readAccess.getStore();
    if (!allowed || this.creating.getStore()) return initialize();
    const roots = new Map<string, string>();
    try {
      return await this.creating.run(roots, () =>
        this.readAccess.run(id => roots.has(id) || allowed(id), initialize));
    } catch (error) {
      for (const rootDir of roots.values()) await rm(rootDir, { recursive: true, force: true });
      throw error;
    } finally {
      roots.clear();
    }
  }

  constructor(projectsRoot?: string, options: { hosted?: boolean } = {}) {
    this.hosted = options.hosted ?? false;
    this.projectsRoot = path.resolve(
      projectsRoot ??
        process.env.OPENTV_PROJECTS_DIR ??
        path.join(os.homedir(), 'OpenTVProjects'),
    );
  }

  // The server and standalone MCP share files but have independent queues.
  private async withFileLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
    let lost: Error | undefined;
    const release = await lockfile.lock(file, {
      realpath: false, // Both metadata files can be created or atomically replaced.
      stale: 15_000,
      retries: { retries: 90, minTimeout: 20, maxTimeout: 250, randomize: true },
      onCompromised: error => { lost = error; },
    });
    try {
      const result = await fn();
      if (lost) throw lost;
      return result;
    } finally {
      if (!lost) await release();
    }
  }

  // A canvas mutator may register assets and set a cover while already holding
  // project.json. Serialize those nested writes without reacquiring the file lock.
  private readonly canvasWrites = new AsyncLocalStorage<{
    id: string; active: boolean; tail: Promise<void>;
  }>();

  private async withMetadataWrite<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const scope = this.canvasWrites.getStore();
    if (!scope?.active || scope.id !== projectId) return this.withProjectLock(projectId, fn);
    const next = scope.tail.then(fn);
    scope.tail = next.then(() => undefined, () => undefined);
    return next;
  }

  private async withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const key = sanitizeId(projectId);
    const prev = this.projectLocks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(async () =>
      this.withFileLock(path.join(await this.resolveProjectRoot(key), 'project.json'), fn),
    );
    const tracked = next.then(
      () => undefined,
      () => undefined,
    );
    this.projectLocks.set(key, tracked);
    try {
      return await next;
    } finally {
      if (this.projectLocks.get(key) === tracked) {
        this.projectLocks.delete(key);
      }
    }
  }

  private notifyWrite(projectId: string): void {
    this.onWrite?.(projectId);
  }

  private get linkedRegistryPath(): string {
    return path.join(this.projectsRoot, '.linked-projects.json');
  }

  private get userMaterialsPath() {
    const root = this.userDataRoot;
    return root && path.join(root, '.user-materials.json');
  }

  async ensureRoot(): Promise<void> {
    await mkdir(this.projectsRoot, { recursive: true });
  }

  async ensureProjectLayout(projectRoot: string): Promise<void> {
    await mkdir(projectRoot, { recursive: true });
    await mkdir(path.join(projectRoot, 'canvases'), { recursive: true });
    await mkdir(path.join(projectRoot, 'sessions'), { recursive: true });
    for (const subdir of ASSET_SUBDIRS) {
      await mkdir(path.join(projectRoot, 'assets', subdir), { recursive: true });
    }
  }

  private async readLinkedRecords(): Promise<LinkedProjectRecord[]> {
    try {
      const records = await readJsonFile<LinkedProjectRecord[]>(this.linkedRegistryPath);
      return Array.isArray(records) ? records : [];
    } catch {
      return [];
    }
  }

  // Always acquire the registry after the project, including when unlinking.
  private async updateLinkedRecords(id: string, rootDir?: string): Promise<void> {
    await this.ensureRoot();
    await this.withFileLock(this.linkedRegistryPath, async () => {
      const linked = await this.readLinkedRecords();
      const records = linked.filter(item => item.id !== id && (!rootDir || item.rootDir !== rootDir));
      if (rootDir) records.push({ id, rootDir });
      else if (records.length === linked.length) return;
      await writeJsonAtomic(this.linkedRegistryPath, records);
    });
  }

  async reserveImportRoot(archiveId: string): Promise<{ id: string; rootDir: string }> {
    await this.ensureRoot();
    // A disconnected external folder still owns its registered ID.
    const linkedIds = new Set((await this.readLinkedRecords()).map(record => record.id));
    const roots = this.creating.getStore();
    let id = !roots && archiveId && sanitizeId(archiveId) === archiveId ? archiveId : '';
    for (;;) {
      if (id && !linkedIds.has(id)) {
        const rootDir = path.join(this.projectsRoot, id);
        try {
          // Claim the directory exclusively, including for concurrent imports of the same ZIP.
          await mkdir(rootDir);
          roots?.set(id, rootDir);
          return { id, rootDir };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      id = `proj-${roots ? randomUUID() : randomUUID().slice(0, 8)}`;
    }
  }

  async resolveProjectRoot(projectId: string): Promise<string> {
    const allowed = this.readAccess.getStore();
    if (allowed && !allowed(projectId)) throw new Error(`Project not found: ${projectId}`);
    const id = sanitizeId(projectId);
    const managedPath = path.join(this.projectsRoot, id);
    if (existsSync(path.join(managedPath, 'project.json'))) {
      return managedPath;
    }
    const linked = await this.readLinkedRecords();
    const record = linked.find((item) => item.id === id);
    if (record && existsSync(path.join(record.rootDir, 'project.json'))) {
      return record.rootDir;
    }
    throw new Error(`Project not found: ${projectId}`);
  }

  private metadata = new FileCache<ProjectMetadata>(512);
  private indexes = new FileCache<Record<string, AssetItem>>(64);

  async listProjects(onSchemaError?: (message: string) => void): Promise<ProjectMetadata[]> {
    await this.ensureRoot();
    const entries = await readdir(this.projectsRoot, { withFileTypes: true });
    const projects: ProjectMetadata[] = [];
    const seenIds = new Set<string>();
    const allowed = this.readAccess.getStore();

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        continue;
      }
      if (allowed && !allowed(entry.name)) continue;
      const metaPath = path.join(this.projectsRoot, entry.name, 'project.json');
      try {
        const meta = await this.metadata.read(metaPath, () => readProjectFile('project', metaPath));
        if (allowed && !allowed(meta.id)) continue;
        meta.rootDir = path.join(this.projectsRoot, entry.name);
        projects.push(meta);
        seenIds.add(meta.id);
      } catch (error) {
        if (error instanceof ProjectSchemaError) onSchemaError?.(error.message);
      }
    }

    const linked = await this.readLinkedRecords();
    for (const record of linked) {
      if (seenIds.has(record.id) || (allowed && !allowed(record.id))) continue;
      const metaPath = path.join(record.rootDir, 'project.json');
      try {
        const meta = await this.metadata.read(metaPath, () => readProjectFile('project', metaPath));
        if (allowed && !allowed(meta.id)) continue;
        meta.rootDir = record.rootDir;
        meta.linkedExternal = true;
        projects.push(meta);
        seenIds.add(meta.id);
      } catch (error) {
        if (error instanceof ProjectSchemaError) onSchemaError?.(error.message);
      }
    }

    projects.sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
    return projects;
  }

  async getProject(projectId: string): Promise<ProjectMetadata> {
    const rootDir = await this.resolveProjectRoot(projectId);
    const meta = await readProjectFile('project', path.join(rootDir, 'project.json'));
    meta.rootDir = rootDir;
    return meta;
  }

  async createProject(
    input: CreateProjectInput,
  ): Promise<{ project: ProjectMetadata; canvas: CanvasDocument }> {
    await this.ensureRoot();
    const reserved = this.creating.getStore() ? await this.reserveImportRoot('') : undefined;
    const id = reserved?.id ?? (input.id ? sanitizeId(input.id) : `proj-${randomUUID().slice(0, 8)}`);
    const rootDir = reserved?.rootDir ?? path.join(this.projectsRoot, id);
    if (!reserved && existsSync(path.join(rootDir, 'project.json'))) {
      throw new Error(`Project already exists: ${id}`);
    }

    await this.ensureProjectLayout(rootDir);

    const now = new Date().toISOString();
    const canvasId = 'canvas-1';
    const canvasName = input.initialCanvasName?.trim() || '画布 1';
    const canvasFile = `canvases/${canvasId}.canvas.json`;

    const canvas: CanvasDocument = attachCanvasRevision({
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: canvasId,
      projectId: id,
      name: canvasName,
      nodes: input.initialNodes ?? [],
      edges: input.initialEdges ?? [],
      viewport: { x: 0, y: 0, zoom: 1 },
      createdAt: now,
      updatedAt: now,
    });

    const project: ProjectMetadata = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id,
      name: input.name.trim() || '未命名创作项目',
      description: input.description,
      kind: input.kind ?? 'short-drama',
      rootDir,
      linkedExternal: false,
      aspectRatio: input.aspectRatio ?? '16:9',
      activeCanvasId: canvasId,
      canvases: [
        {
          id: canvasId,
          name: canvasName,
          file: canvasFile,
          order: 0,
          nodeCount: canvas.nodes.length,
          updatedAt: now,
        },
      ],
      totalCostUsd: 0,
      tags: input.tags ?? [],
      ...(input.adaptationMeta ? { adaptationMeta: { ...input.adaptationMeta, canvasId: canvas.id } } : {}),
      createdAt: now,
      updatedAt: now,
    };

    this.notifyWrite(id);
    await writeNewCanvas(path.join(rootDir, canvasFile), canvas);
    await writeJsonAtomic(path.join(rootDir, 'project.json'), project);
    return { project, canvas };
  }

  async updateProject(
    projectId: string,
    patch: Partial<
      Pick<
        ProjectMetadata,
        | 'name'
        | 'description'
        | 'kind'
        | 'aspectRatio'
        | 'activeCanvasId'
        | 'coverAssetPath'
        | 'entities'
        | 'tags'
        | 'sourceTemplateId'
      >
    >,
  ): Promise<ProjectMetadata> {
    return this.withMetadataWrite(projectId, async () => {
      const project = await this.getProject(projectId);
      const updated: ProjectMetadata = {
        ...project,
        ...patch,
        archivedTakeUsage: project.archivedTakeUsage,
        totalCostUsd: project.totalCostUsd,
        videoOrders: project.videoOrders,
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: project.id,
        rootDir: project.rootDir,
        updatedAt: new Date().toISOString(),
      };
      this.notifyWrite(project.id);
      await writeJsonAtomic(path.join(project.rootDir, 'project.json'), updated);
      return updated;
    });
  }

  // Keep the receipt and its first settlement in one atomic project write.
  async addProjectCost(projectId: string, deltaUsd: number, order?: VideoOrder): Promise<ProjectMetadata> {
    if (!order && (!Number.isFinite(deltaUsd) || deltaUsd <= 0)) return this.getProject(projectId);
    return this.withProjectLock(projectId, async () => {
      const project = await this.getProject(projectId);
      if (order) {
        const orders = (project.videoOrders ??= []);
        const index = orders.findIndex(o => o.taskId === order.taskId && o.accountHash === order.accountHash
          && o.workspaceId === order.workspaceId);
        const previous = orders[index];
        if (previous && previous.id !== order.id) throw new Error('Video order already recorded / 视频订单已记录');
        if (previous?.status === 'saved' || previous?.status === 'failed' || (previous?.status === 'succeeded' && order.status === 'pending')) return project;
        if (previous?.status === 'succeeded' || order.status !== 'succeeded') deltaUsd = 0;
        if (previous) orders[index] = { ...order, supersededBy: order.supersededBy ?? previous.supersededBy };
        else orders.push(order);
      }
      project.totalCostUsd = Number(((project.totalCostUsd ?? 0) + deltaUsd).toFixed(6));
      project.updatedAt = new Date().toISOString();
      this.notifyWrite(project.id);
      await writeJsonAtomic(path.join(project.rootDir, 'project.json'), project);
      return project;
    });
  }

  async deleteProject(
    projectId: string,
    opts: { deleteFiles?: boolean } = {},
  ): Promise<void> {
    await this.withProjectLock(projectId, async () => {
      const project = await this.getProject(projectId);
      await this.updateLinkedRecords(project.id);
      if (!project.linkedExternal || opts.deleteFiles) {
        // Make the project unresolvable before recursive removal reaches the
        // lock directory. proper-lockfile tolerates an already removed lock.
        await rm(path.join(project.rootDir, 'project.json'), { force: true });
        await rm(project.rootDir, { recursive: true, force: true });
      }
    });
  }

  async linkFolder(
    absPath: string,
    opts: {
      name?: string;
      kind?: ProjectMetadata['kind'];
      aspectRatio?: AspectRatio;
    } = {},
  ): Promise<{ project: ProjectMetadata; canvas: CanvasDocument }> {
    // A local folder has no trusted project ID to authorize before opening it.
    if (this.readAccess.getStore()) throw new Error('Project not found');
    const resolvedDir = path.resolve(absPath);
    if (!path.isAbsolute(absPath)) {
      throw new Error('linkFolder requires an absolute directory path');
    }
    await mkdir(resolvedDir, { recursive: true });
    const dirStat = await stat(resolvedDir);
    if (!dirStat.isDirectory()) {
      throw new Error(`Path is not a directory: ${resolvedDir}`);
    }

    return this.withFileLock(path.join(resolvedDir, 'project.json'), () => this.linkFolderUnlocked(resolvedDir, opts));
  }

  private async linkFolderUnlocked(
    resolvedDir: string,
    opts: { name?: string; kind?: ProjectMetadata['kind']; aspectRatio?: AspectRatio },
  ) {
    await this.readAssetIndex(resolvedDir);
    const metaPath = path.join(resolvedDir, 'project.json');
    const now = new Date().toISOString();

    let project: ProjectMetadata;
    let canvas: CanvasDocument;
    let newCanvasPath: string | undefined;

    if (existsSync(metaPath)) {
      project = await readProjectFile('project', metaPath);
      project.rootDir = resolvedDir;
      project.linkedExternal = true;
      project.updatedAt = now;
      if (!project.canvases || project.canvases.length === 0) {
        const canvasId = 'canvas-1';
        const canvasFile = `canvases/${canvasId}.canvas.json`;
        canvas = {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          id: canvasId,
          projectId: project.id,
          name: '画布 1',
          nodes: [],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
          createdAt: now,
          updatedAt: now,
        };
        project.activeCanvasId = canvasId;
        project.canvases = [
          {
            id: canvasId,
            name: canvas.name,
            file: canvasFile,
            order: 0,
            nodeCount: 0,
            updatedAt: now,
          },
        ];
        newCanvasPath = path.join(resolvedDir, canvasFile);
      } else {
        const targetId = project.activeCanvasId || project.canvases[0].id;
        const ref =
          project.canvases.find((c) => c.id === targetId) ?? project.canvases[0];
        // Check inactive canvases too before rewriting the linked metadata.
        for (const other of project.canvases) {
          const file = path.join(resolvedDir, other.file);
          if (other !== ref && existsSync(file)) await readProjectFile('canvas', file);
        }
        const canvasPath = path.join(resolvedDir, ref.file);
        if (existsSync(canvasPath)) {
          canvas = await readProjectFile('canvas', canvasPath);
        } else {
          canvas = {
            schemaVersion: PROJECT_SCHEMA_VERSION,
            id: ref.id,
            projectId: project.id,
            name: ref.name,
            nodes: [],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
            createdAt: now,
            updatedAt: now,
          };
          newCanvasPath = canvasPath;
        }
      }
    } else {
      const id = `linked-${randomUUID().slice(0, 8)}`;
      const canvasId = 'canvas-1';
      const canvasFile = `canvases/${canvasId}.canvas.json`;
      const folderName = opts.name?.trim() || path.basename(resolvedDir) || id;

      canvas = {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: canvasId,
        projectId: id,
        name: '画布 1',
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        createdAt: now,
        updatedAt: now,
      };

      project = {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id,
        name: folderName,
        kind: opts.kind ?? 'short-drama',
        rootDir: resolvedDir,
        linkedExternal: true,
        aspectRatio: opts.aspectRatio ?? '16:9',
        activeCanvasId: canvasId,
        canvases: [
          {
            id: canvasId,
            name: '画布 1',
            file: canvasFile,
            order: 0,
            nodeCount: 0,
            updatedAt: now,
          },
        ],
        totalCostUsd: 0,
        createdAt: now,
        updatedAt: now,
      };

      newCanvasPath = path.join(resolvedDir, canvasFile);
    }

    if (newCanvasPath) await checkNewCanvasPath(newCanvasPath);
    await this.ensureProjectLayout(resolvedDir);
    if (newCanvasPath) await writeNewCanvas(newCanvasPath, canvas);
    await writeJsonAtomic(metaPath, project);
    await this.updateLinkedRecords(project.id, resolvedDir);

    return { project, canvas: attachCanvasRevision(canvas) };
  }

  // ==================== MULTI-CANVAS CRUD ====================

  async listCanvases(projectId: string): Promise<CanvasRef[]> {
    const project = await this.getProject(projectId);
    return [...project.canvases].sort((a, b) => a.order - b.order);
  }

  async getCanvas(projectId: string, canvasId?: string): Promise<CanvasDocument> {
    const project = await this.getProject(projectId);
    return this.readCanvas(project, canvasId);
  }

  async readCanvases(project: ProjectMetadata, includeAll: boolean): Promise<CanvasDocument[]> {
    const refs = [...project.canvases].sort((a, b) => a.order - b.order);
    const active = refs.findIndex(ref => ref.id === project.activeCanvasId);
    if (!includeAll && active > 0) refs.unshift(...refs.splice(active, 1));
    const canvases: CanvasDocument[] = [];
    for (const ref of refs) {
      try {
        canvases.push(await this.readCanvas(project, ref.id));
        if (!includeAll) break;
      } catch (error) {
        if (error instanceof ProjectSchemaError) throw error;
        // Preserve fallback to the first readable canvas for incomplete projects.
      }
    }
    return canvases;
  }

  async readCanvas(project: ProjectMetadata, canvasId?: string): Promise<CanvasDocument> {
    const targetId = canvasId ?? project.activeCanvasId ?? project.canvases[0]?.id;
    const ref = project.canvases.find((c) => c.id === targetId);
    if (!ref) {
      throw new Error(`Canvas not found: ${targetId ?? 'none'}`);
    }
    const absPath = path.join(project.rootDir, ref.file);
    const doc = await readProjectFile('canvas', absPath);
    doc.projectId = project.id;
    return attachCanvasRevision(doc);
  }

  async createCanvas(
    projectId: string,
    input: {
      id?: string;
      name?: string;
      nodes?: CanvasNode[];
      edges?: CanvasEdge[];
      viewport?: CanvasViewport;
      activate?: boolean;
      agentSource?: { canvasId: string; revision: string };
      preserveLipsyncConflicts?: boolean;
    } = {},
  ): Promise<CanvasDocument> {
    return this.withProjectLock(projectId, async () => {
      const project = await this.getProject(projectId);
      if (input.agentSource) {
        const source = await this.getCanvas(projectId, input.agentSource.canvasId);
        if (source.revision !== input.agentSource.revision) {
          throw new CanvasRevisionConflictError(input.agentSource.revision, source.revision ?? '');
        }
      }
      const nextOrder =
        project.canvases.reduce((max, c) => Math.max(max, c.order), -1) + 1;
      const id = input.id
        ? sanitizeId(input.id)
        : `canvas-${nextOrder + 1}-${randomUUID().slice(0, 4)}`;
      const existingNames = new Set(project.canvases.map((c) => c.name));
      let nextNum = nextOrder + 1;
      while (existingNames.has(`画布 ${nextNum}`)) {
        nextNum += 1;
      }
      const name = input.name?.trim() || `画布 ${nextNum}`;
      const file = `canvases/${id}.canvas.json`;
      const now = new Date().toISOString();

      const doc: CanvasDocument = attachCanvasRevision({
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id,
        projectId: project.id,
        name,
        nodes: input.nodes ?? [],
        edges: input.edges ?? [],
        viewport: input.viewport ?? { x: 0, y: 0, zoom: 1 },
        createdAt: now,
        updatedAt: now,
      });

      if (!input.preserveLipsyncConflicts) validateNewLipsyncConnections(doc);
      const nextCanvases: CanvasRef[] = [
        ...project.canvases,
        {
          id,
          name,
          file,
          order: nextOrder,
          nodeCount: doc.nodes.length,
          ...(input.agentSource ? { agentSourceCanvasId: input.agentSource.canvasId } : {}),
          updatedAt: now,
        },
      ];

      this.notifyWrite(project.id);
      await writeNewCanvas(path.join(project.rootDir, file), doc);
      await writeJsonAtomic(path.join(project.rootDir, 'project.json'), {
        ...project,
        activeCanvasId: input.agentSource || input.activate === false ? project.activeCanvasId : id,
        canvases: nextCanvases,
        updatedAt: now,
      });
      return doc;
    });
  }

  async updateCanvas(
    projectId: string,
    canvasId: string,
    patch: Partial<
      Pick<CanvasDocument, 'name' | 'nodes' | 'edges' | 'viewport' | 'consistencyLock'>
    >,
    options?: CanvasWriteOptions,
  ): Promise<CanvasDocument> {
    return this.withProjectLock(projectId, () =>
      this.updateCanvasUnlocked(projectId, canvasId, patch, options),
    );
  }

  // Runs under the project lock. Save only accounting fields before discarding
  // history, so a failed canvas write or an undo can safely replay the same takes.
  private async archiveRemovedTakes(project: ProjectMetadata, before: CanvasNode[], after: CanvasNode[]) {
    const retained = new Set<string>();
    for (const node of after) {
      for (const take of node.data.takeHistory ?? []) retained.add(takeKey(take));
    }
    for (const take of project.archivedTakeUsage ?? []) retained.add(takeKey(take));
    const removed = [];
    for (const node of before) {
      if (node.type === 'editor') continue;
      for (const take of node.data.takeHistory ?? []) {
        const key = takeKey(take);
        if (retained.has(key)) continue;
        retained.add(key);
        removed.push(takeUsage(node, take));
      }
    }
    if (!removed.length) return;
    (project.archivedTakeUsage ??= []).push(...removed);
    await writeJsonAtomic(path.join(project.rootDir, 'project.json'), project);
  }

  private async updateCanvasUnlocked(
    projectId: string,
    canvasId: string,
    patch: Partial<
      Pick<CanvasDocument, 'name' | 'nodes' | 'edges' | 'viewport' | 'consistencyLock'>
    >,
    options?: CanvasWriteOptions,
  ): Promise<CanvasDocument> {
    const project = await this.getProject(projectId);
    const ref = project.canvases.find((c) => c.id === canvasId);
    if (!ref) {
      throw new Error(`Canvas not found: ${canvasId}`);
    }
    const absPath = path.join(project.rootDir, ref.file);
    const existing = await readProjectFile('canvas', absPath);
    existing.projectId = project.id;

    if (options?.expectedRevision !== undefined) {
      const currentRevision = computeCanvasRevision(storedCanvas(existing));
      if (currentRevision !== options.expectedRevision) {
        throw new CanvasRevisionConflictError(options.expectedRevision, currentRevision);
      }
    }

    const now = new Date().toISOString();

    const updated: CanvasDocument = attachCanvasRevision({
      ...existing,
      ...patch,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: existing.id,
      projectId: project.id,
      updatedAt: now,
    });
    if (patch.edges && !options?.preserveLipsyncConflicts) validateNewLipsyncConnections(updated, existing.edges);

    const nextCanvases = project.canvases.map((item) =>
      item.id === canvasId
        ? {
            ...item,
            name: updated.name,
            nodeCount: updated.nodes.length,
            updatedAt: now,
          }
        : item,
    );

    this.notifyWrite(project.id);
    if (patch.nodes) await this.archiveRemovedTakes(project, existing.nodes, updated.nodes);
    await writeJsonAtomic(absPath, updated);
    await writeJsonAtomic(path.join(project.rootDir, 'project.json'), {
      ...project,
      canvases: nextCanvases,
      updatedAt: now,
    });

    return updated;
  }

  async mutateCanvas<T>(
    projectId: string,
    canvasId: string | undefined,
    mutator: (canvas: CanvasDocument) => Promise<{
      patch: Partial<Pick<CanvasDocument, 'name' | 'nodes' | 'edges' | 'viewport' | 'consistencyLock'>>;
      meta: T;
    }> | {
      patch: Partial<Pick<CanvasDocument, 'name' | 'nodes' | 'edges' | 'viewport' | 'consistencyLock'>>;
      meta: T;
    },
    options?: CanvasWriteOptions,
  ): Promise<{ canvas: CanvasDocument; meta: T }> {
    return this.withProjectLock(projectId, async () => {
      const canvas = await this.getCanvas(projectId, canvasId);
      if (options?.expectedRevision !== undefined) {
        const currentRevision = canvas.revision ?? computeCanvasRevision(canvas);
        if (currentRevision !== options.expectedRevision) {
          throw new CanvasRevisionConflictError(options.expectedRevision, currentRevision);
        }
      }
      const scope = { id: projectId, active: true, tail: Promise.resolve() };
      const { patch, meta } = await this.canvasWrites.run(scope, async () => {
        try {
          return await mutator(canvas);
        } finally {
          // Detached callbacks must acquire their own lock after this scope closes.
          scope.active = false;
          await scope.tail;
        }
      });
      const updated = await this.updateCanvasUnlocked(projectId, canvas.id, patch, options);
      return { canvas: updated, meta };
    });
  }

  async deleteCanvas(
    projectId: string,
    canvasId: string,
  ): Promise<{ activeCanvasId: string }> {
    return this.withProjectLock(projectId, async () => {
      const project = await this.getProject(projectId);
      const ref = project.canvases.find((c) => c.id === canvasId);
      if (!ref) {
        throw new Error(`Canvas not found: ${canvasId}`);
      }
      if (project.canvases.length <= 1) {
        throw new Error('Cannot delete the only remaining canvas in a project');
      }

      const remaining = project.canvases
        .filter((c) => c.id !== canvasId)
        .map((c, idx) => ({ ...c, order: idx }));

      const nextActiveId =
        project.activeCanvasId === canvasId ? remaining[0].id : project.activeCanvasId;

      this.notifyWrite(project.id);
      const canvasPath = path.join(project.rootDir, ref.file);
      if (existsSync(canvasPath)) {
        const canvas = await readProjectFile('canvas', canvasPath);
        await this.archiveRemovedTakes(project, canvas.nodes, []);
      }
      await rm(canvasPath, { force: true });
      await writeJsonAtomic(path.join(project.rootDir, 'project.json'), {
        ...project,
        activeCanvasId: nextActiveId,
        canvases: remaining,
        updatedAt: new Date().toISOString(),
      });

      return { activeCanvasId: nextActiveId };
    });
  }

  async duplicateCanvas(
    projectId: string,
    canvasId: string,
    newName?: string,
  ): Promise<CanvasDocument> {
    const source = await this.getCanvas(projectId, canvasId);
    return this.createCanvas(projectId, {
      name: newName?.trim() || `${source.name} 副本`,
      nodes: structuredClone(source.nodes),
      edges: structuredClone(source.edges),
      viewport: source.viewport ? { ...source.viewport } : undefined,
      activate: true,
      preserveLipsyncConflicts: true,
    });
  }

  // ==================== CANVAS NODE & EDGE HELPERS ====================

  async addNode(
    projectId: string,
    canvasId: string | undefined,
    input: AddNodeInput,
    options?: CanvasWriteOptions,
  ): Promise<{ canvas: CanvasDocument; node: CanvasNode }> {
    return this.withProjectLock(projectId, async () => {
      const canvas = await this.getCanvas(projectId, canvasId);
      if (options?.expectedRevision !== undefined && canvas.revision !== options.expectedRevision) {
        throw new CanvasRevisionConflictError(
          options.expectedRevision,
          canvas.revision ?? computeCanvasRevision(canvas),
        );
      }
      const id = input.id ? sanitizeId(input.id) : `node-${randomUUID().slice(0, 8)}`;
      const position = input.position ?? {
        x: 120 + (canvas.nodes.length % 4) * 320,
        y: 100 + Math.floor(canvas.nodes.length / 4) * 260,
      };

      const node: CanvasNode = {
        id,
        type: input.type,
        position,
        ...(input.width ? { width: input.width } : {}),
        ...(input.height ? { height: input.height } : {}),
        data: {
          label: input.data?.label ?? defaultNodeLabel(input.type),
          nodeType: input.type,
          status: 'idle',
          ...input.data,
        },
      };

      const updated = await this.updateCanvasUnlocked(
        projectId,
        canvas.id,
        { nodes: [...canvas.nodes, node] },
        options,
      );
      return { canvas: updated, node };
    });
  }

  async updateNode(
    projectId: string,
    canvasId: string | undefined,
    nodeId: string,
    patch: {
      position?: { x: number; y: number };
      width?: number;
      height?: number;
      data?: Partial<CanvasNodeData>;
    },
    options?: CanvasWriteOptions,
  ): Promise<{ canvas: CanvasDocument; node: CanvasNode }> {
    return this.withProjectLock(projectId, async () => {
      const canvas = await this.getCanvas(projectId, canvasId);
      if (options?.expectedRevision !== undefined && canvas.revision !== options.expectedRevision) {
        throw new CanvasRevisionConflictError(
          options.expectedRevision,
          canvas.revision ?? computeCanvasRevision(canvas),
        );
      }
      const existing = canvas.nodes.find((n) => n.id === nodeId);
      if (!existing) {
        throw new Error(`Node not found: ${nodeId}`);
      }

      const updatedNode: CanvasNode = {
        ...existing,
        ...(patch.position ? { position: patch.position } : {}),
        ...(patch.width !== undefined ? { width: patch.width } : {}),
        ...(patch.height !== undefined ? { height: patch.height } : {}),
        data: {
          ...existing.data,
          ...(patch.data ?? {}),
        },
      };

      const updated = await this.updateCanvasUnlocked(
        projectId,
        canvas.id,
        { nodes: canvas.nodes.map((n) => (n.id === nodeId ? updatedNode : n)) },
        options,
      );
      return { canvas: updated, node: updatedNode };
    });
  }

  async deleteNode(
    projectId: string,
    canvasId: string | undefined,
    nodeId: string,
    options?: CanvasWriteOptions,
  ): Promise<CanvasDocument> {
    return this.withProjectLock(projectId, async () => {
      const canvas = await this.getCanvas(projectId, canvasId);
      if (!canvas.nodes.some(node => node.id === nodeId)) throw new Error(`Node not found: ${nodeId}`);
      return this.updateCanvasUnlocked(
        projectId,
        canvas.id,
        {
          nodes: canvas.nodes.filter((n) => n.id !== nodeId),
          edges: canvas.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
        },
        options,
      );
    });
  }

  async connectNodes(
    projectId: string,
    canvasId: string | undefined,
    input: {
      id?: string;
      source: string;
      target: string;
      sourceHandle?: string | null;
      targetHandle?: string | null;
      label?: string;
    },
    options?: CanvasWriteOptions,
  ): Promise<{ canvas: CanvasDocument; edge: CanvasEdge }> {
    return this.withProjectLock(projectId, async () => {
      const canvas = await this.getCanvas(projectId, canvasId);
      if (options?.expectedRevision !== undefined && canvas.revision !== options.expectedRevision) {
        throw new CanvasRevisionConflictError(
          options.expectedRevision,
          canvas.revision ?? computeCanvasRevision(canvas),
        );
      }
      if (!canvas.nodes.some((n) => n.id === input.source)) {
        throw new Error(`Source node not found: ${input.source}`);
      }
      if (!canvas.nodes.some((n) => n.id === input.target)) {
        throw new Error(`Target node not found: ${input.target}`);
      }
      if (input.source === input.target) {
        throw new Error('Cannot connect a node to itself');
      }

      const existing = canvas.edges.find(
        (e) =>
          e.source === input.source &&
          e.target === input.target &&
          (e.sourceHandle ?? null) === (input.sourceHandle ?? null) &&
          (e.targetHandle ?? null) === (input.targetHandle ?? null),
      );
      if (existing) {
        return { canvas, edge: existing };
      }

      const edge: CanvasEdge = {
        id: input.id ?? `edge-${input.source}-${input.target}-${randomUUID().slice(0, 4)}`,
        source: input.source,
        target: input.target,
        ...(input.sourceHandle !== undefined ? { sourceHandle: input.sourceHandle } : {}),
        ...(input.targetHandle !== undefined ? { targetHandle: input.targetHandle } : {}),
        ...(input.label ? { label: input.label } : {}),
      };

      const updated = await this.updateCanvasUnlocked(
        projectId,
        canvas.id,
        { edges: [...canvas.edges, edge] },
        options,
      );
      return { canvas: updated, edge };
    });
  }

  async disconnectNodes(
    projectId: string,
    canvasId: string | undefined,
    opts: { edgeId?: string; source?: string; target?: string },
    options?: CanvasWriteOptions,
  ): Promise<CanvasDocument> {
    return this.withProjectLock(projectId, async () => {
      const canvas = await this.getCanvas(projectId, canvasId);
      // A supplied ID and endpoints must describe the same edge. Never remove their union.
      const nextEdges = canvas.edges.filter(e => {
        if (opts.edgeId) return e.id !== opts.edgeId || (opts.source !== undefined && opts.source !== e.source) ||
          (opts.target !== undefined && opts.target !== e.target);
        return !opts.source || !opts.target || e.source !== opts.source || e.target !== opts.target;
      });
      if (nextEdges.length === canvas.edges.length) throw new Error('Edge not found on canvas ' + canvas.id);
      return this.updateCanvasUnlocked(projectId, canvas.id, { edges: nextEdges }, options);
    });
  }

  // ==================== ASSET MANAGEMENT ====================

  async readAssetIndex(projectRoot: string): Promise<Record<string, AssetItem>> {
    const indexPath = path.join(projectRoot, 'assets-index.json');
    try {
      return await this.indexes.read(indexPath, () => readProjectFile('assets', indexPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
  }

  /** Serialize index edits for one project. Return false to skip an unchanged write. */
  async updateAssetIndex(
    project: ProjectMetadata,
    mutate: (index: Record<string, AssetItem>) => boolean | void | Promise<boolean | void>,
  ): Promise<void> {
    // Atomic replacement alone cannot prevent two writers from reading the same snapshot.
    await this.withMetadataWrite(project.id, async () => {
      const index = await this.readAssetIndex(project.rootDir);
      if (await mutate(index) === false) return;
      await writeJsonAtomic(
        path.join(project.rootDir, 'assets-index.json'),
        assetIndexDocument(storedAssetIndex(index)),
      );
    });
  }

  private async walkAssetFiles(
    dir: string,
    projectRoot: string,
    out: Array<{ relativePath: string; sizeBytes: number; mtimeIso: string }>,
  ): Promise<void> {
    if (!existsSync(dir)) return;
    const entries = await readdir(dir, { withFileTypes: true });
    const assetsRoot = path.join(projectRoot, 'assets');
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory() && dir === assetsRoot && entry.name === 'thumbnails') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await this.walkAssetFiles(full, projectRoot, out);
      } else if (entry.isFile()) {
        if (/^readme(\.(md|markdown|txt))?$/i.test(entry.name)) continue;
        const info = await stat(full);
        const relativePath = path.relative(projectRoot, full).split(path.sep).join('/');
        out.push({
          relativePath,
          sizeBytes: info.size,
          mtimeIso: info.mtime.toISOString(),
        });
      }
    }
  }

  async listProjectAssets(
    projectId: string,
    filter: { kind?: AssetKind; category?: AssetCategory } = {},
  ): Promise<AssetItem[]> {
    return this.readProjectAssets(await this.getProject(projectId), filter);
  }

  private async readProjectAssets(
    project: ProjectMetadata,
    filter: { kind?: AssetKind; category?: AssetCategory },
  ): Promise<AssetItem[]> {
    const assetsDir = path.join(project.rootDir, 'assets');
    const diskFiles: Array<{ relativePath: string; sizeBytes: number; mtimeIso: string }> = [];
    await this.walkAssetFiles(assetsDir, project.rootDir, diskFiles);
    const index = await this.readAssetIndex(project.rootDir);

    const items: AssetItem[] = [];
    for (const file of diskFiles) {
      const indexed = index[file.relativePath];
      const subtitle = isSubtitlePath(file.relativePath);
      const kind = subtitle ? 'script' : indexed?.kind ?? inferAssetKindFromFilename(file.relativePath);
      const subdir = file.relativePath.split('/')[1];
      const inferredCategory: AssetCategory =
        (subtitle ? 'script' : indexed?.category) ??
        (subdir === 'characters'
          ? 'character'
          : kind === 'video' && subdir === 'videos' && path.basename(file.relativePath).startsWith('final-')
            ? 'final'
            : kind === 'image'
              ? 'image'
              : kind === 'video'
                ? 'video'
                : kind === 'audio'
                  ? 'audio'
                  : kind === 'script'
                    ? 'script'
                    : 'other');

      if (filter.kind && kind !== filter.kind) continue;
      if (filter.category && inferredCategory !== filter.category) continue;

      items.push({
        id: indexed?.id ?? `asset-${createHash('sha256').update(file.relativePath).digest('hex').slice(0, 24)}`,
        projectId: project.id,
        projectName: project.name,
        relativePath: file.relativePath,
        url: isExternalAssetUrl(indexed?.url) ? indexed.url : buildAssetUrl(project.id, file.relativePath),
        kind,
        category: inferredCategory,
        role: subtitle && indexed?.role === 'final' ? undefined : indexed?.role,
        mimeType: (subtitle ? undefined : indexed?.mimeType) ?? mimeTypeFromFilename(file.relativePath),
        name: indexed?.name ?? path.basename(file.relativePath),
        width: indexed?.width,
        height: indexed?.height,
        durationSec: indexed?.durationSec,
        sizeBytes: file.sizeBytes,
        canvasId: indexed?.canvasId,
        nodeId: indexed?.nodeId,
        ...(indexed?.imageOrigin && { imageOrigin: indexed.imageOrigin }),
        model: indexed?.model,
        prompt: indexed?.prompt,
        source: indexed?.source ?? 'local',
        createdAt: indexed?.createdAt ?? file.mtimeIso,
      });
    }

    items.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    return items;
  }

  async listProjectFiles(projectId: string): Promise<
    Array<{
      relativePath: string;
      name: string;
      kind: AssetKind;
      mimeType: string;
      sizeBytes?: number;
      url?: string;
    }>
  > {
    const project = await this.getProject(projectId);
    const results: Array<{
      relativePath: string;
      name: string;
      kind: AssetKind;
      mimeType: string;
      sizeBytes?: number;
      url?: string;
    }> = [];
    const seen = new Set<string>();

    const projectJsonPath = path.join(project.rootDir, 'project.json');
    if (existsSync(projectJsonPath)) {
      const info = await stat(projectJsonPath).catch(() => null);
      seen.add('project.json');
      results.push({
        relativePath: 'project.json',
        name: 'project.json',
        kind: 'script',
        mimeType: 'application/json; charset=utf-8',
        sizeBytes: info?.size,
      });
    }

    for (const c of project.canvases ?? []) {
      const rel = c.file;
      if (!rel || seen.has(rel)) continue;
      const abs = path.join(project.rootDir, rel);
      const info = await stat(abs).catch(() => null);
      if (!info?.isFile()) continue;
      seen.add(rel);
      results.push({
        relativePath: rel,
        name: c.name ? `${c.name} (${path.basename(rel)})` : path.basename(rel),
        kind: 'script',
        mimeType: 'application/json; charset=utf-8',
        sizeBytes: info.size,
      });
    }

    const assets = await this.listProjectAssets(projectId);
    for (const asset of assets) {
      if (seen.has(asset.relativePath)) continue;
      seen.add(asset.relativePath);
      results.push({
        relativePath: asset.relativePath,
        name: asset.name,
        kind: asset.kind,
        mimeType: asset.mimeType ?? mimeTypeFromFilename(asset.relativePath),
        sizeBytes: asset.sizeBytes,
        url: asset.url,
      });
    }

    return results;
  }

  async listAssets(
    projectId?: string,
    filter: { kind?: AssetKind; category?: AssetCategory } = {},
  ): Promise<AssetItem[]> {
    if (projectId) {
      return this.listProjectAssets(projectId, filter);
    }
    const projects = await this.listProjects();
    const all: AssetItem[] = [];
    for (let i = 0; i < projects.length; i += 4) {
      const batch = await Promise.all(projects.slice(i, i + 4).map(async project => {
        try {
          return await this.readProjectAssets(project, filter);
        } catch (error) {
          if (!(error instanceof ProjectSchemaError)) throw error;
          return [];
        }
      }));
      for (const assets of batch) all.push(...assets);
    }
    all.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    return all;
  }

  async saveAssetBuffer(
    projectId: string,
    opts: SaveAssetBufferOptions,
  ): Promise<AssetItem> {
    const project = await this.getProject(projectId);
    const cleanName = sanitizeFilename(opts.filename);
    const kind = opts.kind ?? inferAssetKindFromFilename(cleanName);
    const subdir = defaultSubdirForAsset(kind, opts.category);
    const ext = path.extname(cleanName);
    const stem = path.basename(cleanName, ext);
    const uniqueName = `${stem}-${randomUUID().slice(0, 6)}${ext}`;
    const relativePath = `assets/${subdir}/${uniqueName}`;
    const absPath = path.join(project.rootDir, relativePath);

    await this.readAssetIndex(project.rootDir);
    await mkdir(path.dirname(absPath), { recursive: true });
    this.notifyWrite(project.id);
    await writeFile(absPath, opts.buffer);

    const hasExplicitDims = hasDimensions(opts);
    const probedDims =
      kind === 'image' && !hasExplicitDims
        ? probeImageBufferDimensions(opts.buffer)
        : undefined;

    const item: AssetItem = {
      id: `asset-${randomUUID().slice(0, 8)}`,
      projectId: project.id,
      projectName: project.name,
      relativePath,
      url: buildAssetUrl(project.id, relativePath),
      kind,
      category:
        opts.category ??
        (subdir === 'characters'
          ? 'character'
          : kind === 'image'
            ? 'image'
            : kind === 'video'
              ? 'video'
              : kind === 'audio'
                ? 'audio'
                : kind === 'script'
                  ? 'script'
                  : kind === 'model3d'
                    ? 'model3d'
                    : 'other'),
      role: opts.role,
      mimeType: opts.mimeType ?? mimeTypeFromFilename(cleanName),
      name: cleanName,
      width: hasExplicitDims ? opts.width : probedDims?.width,
      height: hasExplicitDims ? opts.height : probedDims?.height,
      durationSec: opts.durationSec,
      sizeBytes: opts.buffer.length,
      ...(opts.imageOrigin && { imageOrigin: opts.imageOrigin }),
      sha256: isPreviewMedia(kind) ? createHash('sha256').update(opts.buffer).digest('hex') : undefined,
      canvasId: opts.canvasId,
      nodeId: opts.nodeId,
      model: opts.model,
      prompt: opts.prompt,
      source: opts.source ?? 'uploaded',
      createdAt: new Date().toISOString(),
    };

    await this.updateAssetIndex(project, (index) => {
      index[item.relativePath] = item;
    });

    await this.ensureProjectCover(project, kind, relativePath, absPath, opts.signal);

    return item;
  }

  private async ensureProjectCover(
    project: ProjectMetadata,
    kind: AssetKind,
    relativePath: string,
    absPath: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (project.coverAssetPath) return;
    if (kind !== 'image' && kind !== 'video') return;
    try {
      const latest = await this.getProject(project.id);
      if (latest.coverAssetPath) return;
      if (kind === 'image') {
        await this.updateProject(project.id, { coverAssetPath: relativePath });
        return;
      }
      const rawStem = path.parse(relativePath).name.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'video';
      const posterRel = `assets/thumbnails/cover-${rawStem}.jpg`;
      const posterAbs = path.join(latest.rootDir, posterRel);
      this.notifyWrite(latest.id);
      const ok = await extractVideoPosterFrame(absPath, posterAbs, signal);
      if (ok) {
        await this.updateProject(latest.id, { coverAssetPath: posterRel });
      }
    } catch {
      // Best-effort cover generation must never fail asset saving.
    }
  }

  async importAssetFile(
    projectId: string,
    sourceAbsPath: string,
    opts: Omit<SaveAssetBufferOptions, 'buffer'>,
    opened?: { handle: FileHandle; signal: AbortSignal },
  ): Promise<AssetItem> {
    const project = await this.getProject(projectId);
    const info = opened ? await opened.handle.stat() : await stat(sourceAbsPath);
    if (!info.isFile()) {
      throw new Error(`Source path is not a regular file: ${sourceAbsPath}`);
    }
    const cleanName = sanitizeFilename(opts.filename);
    const kind = opts.kind ?? inferAssetKindFromFilename(cleanName);
    const subdir = defaultSubdirForAsset(kind, opts.category);
    const ext = path.extname(cleanName);
    const stem = path.basename(cleanName, ext);
    const uniqueName = `${stem}-${randomUUID().slice(0, 6)}${ext}`;
    const relativePath = `assets/${subdir}/${uniqueName}`;
    const absPath = path.join(project.rootDir, relativePath);

    await this.readAssetIndex(project.rootDir);
    await mkdir(path.dirname(absPath), { recursive: true });
    this.notifyWrite(project.id);
    if (opened) {
      const destination = path.dirname(absPath);
      const root = await realpath(project.rootDir);
      if (path.relative(root, await realpath(destination)) !== path.join('assets', subdir)) {
        throw new Error('Invalid asset destination');
      }
      const output = createWriteStream(absPath, { flags: 'wx' });
      try {
        await pipeline(opened.handle.createReadStream({ autoClose: false }), output, { signal: opened.signal });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(absPath, { force: true });
        throw error;
      }
    } else {
      await copyFile(sourceAbsPath, absPath);
    }

    const hasExplicitDims = hasDimensions(opts);
    const probedDims =
      kind === 'image' && !hasExplicitDims
        ? await probeImageFileDimensions(absPath)
        : undefined;

    const item: AssetItem = {
      id: `asset-${randomUUID().slice(0, 8)}`,
      projectId: project.id,
      projectName: project.name,
      relativePath,
      url: buildAssetUrl(project.id, relativePath),
      kind,
      category:
        opts.category ??
        (subdir === 'characters'
          ? 'character'
          : kind === 'image'
            ? 'image'
            : kind === 'video'
              ? 'video'
              : kind === 'audio'
                ? 'audio'
                : kind === 'script'
                  ? 'script'
                  : kind === 'model3d'
                    ? 'model3d'
                    : 'other'),
      role: opts.role,
      mimeType: opts.mimeType ?? mimeTypeFromFilename(cleanName),
      name: cleanName,
      width: hasExplicitDims ? opts.width : probedDims?.width,
      height: hasExplicitDims ? opts.height : probedDims?.height,
      durationSec: opts.durationSec,
      sizeBytes: info.size,
      sha256: isPreviewMedia(kind) ? await hashFile(absPath) : undefined,
      canvasId: opts.canvasId,
      nodeId: opts.nodeId,
      model: opts.model,
      prompt: opts.prompt,
      source: opts.source ?? 'uploaded',
      createdAt: new Date().toISOString(),
    };

    await this.updateAssetIndex(project, (index) => {
      index[item.relativePath] = item;
    });

    await this.ensureProjectCover(project, kind, relativePath, absPath, opened?.signal ?? opts.signal);

    return item;
  }

  async registerExistingAsset(
    projectId: string,
    relativePath: string,
    meta: Partial<AssetItem> = {},
  ): Promise<AssetItem> {
    const project = await this.getProject(projectId);
    const absPath = await this.resolveAssetAbsolutePath(projectId, relativePath);
    const info = await stat(absPath);
    if (!info.isFile()) {
      throw new Error(`Asset path must point to a regular file: ${relativePath}`);
    }
    const normalizedRel = path.relative(project.rootDir, absPath).split(path.sep).join('/');
    const kind = meta.kind ?? inferAssetKindFromFilename(normalizedRel);

    const hasExplicitDims = hasDimensions(meta);
    const probedDims =
      kind === 'image' && !hasExplicitDims
        ? await probeImageFileDimensions(absPath)
        : undefined;

    const sha256 = isPreviewMedia(kind) ? await hashFile(absPath) : undefined;
    const item: AssetItem = {
      ...(kind === 'image' && sha256 && sha256 === meta.sha256 && meta.imageOrigin && { imageOrigin: meta.imageOrigin }),
      id: meta.id ?? `asset-${randomUUID().slice(0, 8)}`,
      projectId: project.id,
      projectName: project.name,
      relativePath: normalizedRel,
      url: buildAssetUrl(project.id, normalizedRel),
      kind,
      category: meta.category ?? (kind === 'video' ? 'video' : kind === 'image' ? 'image' : kind),
      role: meta.role,
      mimeType: meta.mimeType ?? mimeTypeFromFilename(normalizedRel),
      name: meta.name ?? path.basename(normalizedRel),
      width: hasExplicitDims ? meta.width : probedDims?.width,
      height: hasExplicitDims ? meta.height : probedDims?.height,
      durationSec: meta.durationSec,
      sizeBytes: info.size,
      sha256,
      canvasId: meta.canvasId,
      nodeId: meta.nodeId,
      model: meta.model,
      prompt: meta.prompt,
      source: meta.source ?? 'generated',
      createdAt: meta.createdAt ?? new Date().toISOString(),
    };

    await this.updateAssetIndex(project, (index) => {
      index[item.relativePath] = item;
    });
    await this.ensureProjectCover(project, kind, normalizedRel, absPath);
    return item;
  }

  /** Only the index for this project and version can identify a lost original.
   * A file chosen elsewhere is restored to the vacant managed path, so no take,
   * timeline, or other canvas has to be rewritten. Never replace an existing file.
   */
  async recoverAsset(
    projectId: string,
    relativePath: string,
    assetId: string,
    candidate?: ReadableStream<Uint8Array>,
  ): Promise<AssetRecoveryStatus> {
    const project = await this.getProject(projectId);
    const destination = await this.resolveAssetAbsolutePath(projectId, relativePath);
    const entry = (await this.readAssetIndex(project.rootDir))[relativePath];
    const matchesVersion = (item?: AssetItem) =>
      item?.id === assetId && item.projectId === project.id && item.relativePath === relativePath &&
      isPreviewMedia(item.kind) && /^[0-9a-f]{64}$/.test(item.sha256 ?? '');
    if (entry && entry.id !== assetId) return 'changed';
    if (existsSync(destination)) {
      if (candidate || !(await stat(destination)).isFile()) return 'changed';
      if (!matchesVersion(entry)) return 'unverified';
      return await hashFile(destination) === entry.sha256 ? 'ready' : 'mismatch';
    }
    if (!matchesVersion(entry)) return 'unverified-missing';
    if (!candidate) return 'missing';

    // Stream to a private sibling first. Keep large transfers outside the project lock.
    const parent = path.dirname(destination);
    // Compare native relative paths. Asset index keys use "/" on every platform.
    const expectedParent = path.relative(project.rootDir, parent);
    const root = await realpath(project.rootDir);
    if (!existsSync(parent)) {
      // Recursive mkdir could follow a symlink and create folders outside the indexed path.
      let directory = root;
      for (const segment of relativePath.split('/').slice(0, -1)) {
        directory = path.join(directory, segment);
        try {
          await mkdir(directory);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          if (!(await lstat(directory)).isDirectory()) return 'changed';
        }
      }
    }
    if (path.relative(root, await realpath(parent)) !== expectedParent) return 'changed';
    const staging = path.join(parent, '.recover-' + randomUUID());
    const file = await open(staging, 'wx', 0o600);
    try {
      const hash = createHash('sha256');
      const reader = candidate.getReader();
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (entry.sizeBytes != null && received > entry.sizeBytes) {
            await reader.cancel().catch(() => {});
            return 'mismatch';
          }
          hash.update(value);
          await file.writeFile(value);
        }
      } finally {
        reader.releaseLock();
        await file.close();
      }
      if (hash.digest('hex') !== entry.sha256) return 'mismatch';
      return await this.withProjectLock(project.id, async (): Promise<AssetRecoveryStatus> => {
        const current = (await this.readAssetIndex(project.rootDir))[relativePath];
        if (!matchesVersion(current) || current.sha256 !== entry.sha256 ||
            path.relative(root, await realpath(parent)) !== expectedParent) return 'changed';
        try {
          // Exclusive publication also protects a file restored manually during the upload.
          await link(staging, destination);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'EEXIST') return 'changed';
          // A direct copy can expose partial bytes and rename can replace a concurrent restore.
          if (code && ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EPERM', 'EACCES', 'EMLINK'].includes(code)) {
            return 'manual-restore';
          }
          throw error;
        }
        this.notifyWrite(project.id);
        return 'ready';
      });
    } finally {
      await rm(staging, { force: true });
    }
  }

  async deleteAsset(projectId: string, relativePath: string): Promise<void> {
    const project = await this.getProject(projectId);
    const absPath = await this.resolveAssetAbsolutePath(projectId, relativePath);
    const normalizedRel = path.relative(project.rootDir, absPath).split(path.sep).join('/');
    await this.updateAssetIndex(project, async (index) => {
      this.notifyWrite(project.id);
      await rm(absPath, { force: true });
      await removeAssetThumbnails(project.rootDir, normalizedRel);
      delete index[normalizedRel];
    });
  }

  async resolveAssetAbsolutePath(
    projectId: string,
    relativePath: string,
  ): Promise<string> {
    const project = await this.getProject(projectId);
    if (
      !relativePath ||
      typeof relativePath !== 'string' ||
      relativePath.includes('\0') ||
      relativePath.includes('\\') ||
      path.isAbsolute(relativePath)
    ) {
      throw new Error('Unsafe asset path');
    }
    const cleanRel = relativePath.replace(/^\/+/, '');
    const segments = cleanRel.split('/');
    if (segments.some((seg) => !seg || seg === '..' || seg === '.')) {
      throw new Error('Unsafe asset path traversal');
    }

    const assetsRoot = path.resolve(project.rootDir, 'assets');
    const resolved = path.resolve(project.rootDir, cleanRel);
    if (resolved !== assetsRoot && !resolved.startsWith(assetsRoot + path.sep)) {
      throw new Error('Asset path must reside within project assets directory');
    }

    if (existsSync(assetsRoot)) {
      const realAssetsRoot = await realpath(assetsRoot);
      const realProjectRoot = await realpath(project.rootDir);
      if (!realAssetsRoot.startsWith(realProjectRoot + path.sep)) {
        throw new Error('Unsafe assets directory outside project root');
      }
      if (existsSync(resolved)) {
        const lInfo = await lstat(resolved);
        if (lInfo.isSymbolicLink()) {
          throw new Error('Symbolic links are not permitted in project assets');
        }
        const realTarget = await realpath(resolved);
        if (realTarget !== realAssetsRoot && !realTarget.startsWith(realAssetsRoot + path.sep)) {
          throw new Error('Asset path escapes project assets directory via symlink');
        }
      } else {
        let ancestor = path.dirname(resolved);
        while (ancestor.startsWith(assetsRoot) && !existsSync(ancestor)) {
          const parent = path.dirname(ancestor);
          if (parent === ancestor) break;
          ancestor = parent;
        }
        if (existsSync(ancestor)) {
          const realAncestor = await realpath(ancestor);
          if (
            realAncestor !== realAssetsRoot &&
            !realAncestor.startsWith(realAssetsRoot + path.sep)
          ) {
            throw new Error('Asset parent escapes project assets directory via symlink');
          }
        }
      }
    }
    return resolved;
  }

  // ==================== MATERIALS (USER + OFFICIAL) ====================

  async listMaterials(category?: MaterialCategory): Promise<MaterialPreset[]> {
    let userPresets: MaterialPreset[] = [];
    if (this.userMaterialsPath && existsSync(this.userMaterialsPath)) {
      try {
        const parsed = await readJsonFile<MaterialPreset[]>(this.userMaterialsPath);
        if (Array.isArray(parsed)) userPresets = parsed;
      } catch {
        userPresets = [];
      }
    }
    const combined = [...userPresets, ...OFFICIAL_MATERIAL_PRESETS];
    return category ? combined.filter((m) => m.category === category) : combined;
  }

  async createUserMaterial(
    input: Omit<MaterialPreset, 'id' | 'source'>,
  ): Promise<MaterialPreset> {
    if (!this.userMaterialsPath) throw new Error('Material library not found');
    let existing: MaterialPreset[] = [];
    if (existsSync(this.userMaterialsPath)) {
      try {
        existing = await readJsonFile<MaterialPreset[]>(this.userMaterialsPath);
      } catch {
        existing = [];
      }
    }
    const preset: MaterialPreset = {
      ...input,
      id: `user-${randomUUID().slice(0, 8)}`,
      source: 'user',
    };
    await writeJsonAtomic(this.userMaterialsPath, [preset, ...existing]);
    return preset;
  }

  async deleteUserMaterial(id: string): Promise<void> {
    if (!this.userMaterialsPath || !existsSync(this.userMaterialsPath)) return;
    const existing = await readJsonFile<MaterialPreset[]>(this.userMaterialsPath);
    await writeJsonAtomic(
      this.userMaterialsPath,
      existing.filter((m) => m.id !== id),
    );
  }
}
