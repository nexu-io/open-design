/** Per-task project directory resolution and turn-level filesystem checkpoint diffing for Super Agent. */
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { clientDirectoriesAllowed, clientDirectory } from './client-directory.ts';
import { gameShelf, listShelfFiles, listShelfFilesAt, ShelfListingTruncatedError, type ShelfClient } from './cloud/shelf/client.ts';
import { accountDirectory } from './account-directory.ts';
import { isLocalDirectEnabled } from './agent-runtimes.ts';
import { chatOutputsRootKey, chatOutputsShelfProject, OUTPUTS_MOUNT } from './cloud/shelf/outputs.ts';
import { isBareVisibleFilename, resolveBareDiskAssetFilename, resolveBareShelfFilename } from './super-agent-workspace-fallback.ts';
import { SANDBOX_PROJECTS_DIR, SANDBOX_REFS_DIR } from '../shared/agent-projects.ts';
import { detectGameAssetPreview, MAX_PREVIEW_JSON_BYTES } from '../shared/game-asset-preview.ts';
import {
  buildUnifiedDiffPreview,
  isBinaryFilePath,
  type SuperAgentArtifact,
  type SuperAgentChat,
  type SuperAgentFileOperation,
  type SuperAgentMessage,
  type SuperAgentProjectKind,
  type SuperAgentResourceAttachment,
} from '../shared/super-agent.ts';

const execFileAsync = promisify(execFile);

const GAME_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/;
const UUID_RE = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_ROOT_FILES = 1500;
const MAX_DEPTH = 12;
const WORKSPACE_LIST_DEPTH = 6;
const WORKSPACE_SCAN_ENTRIES = 2000;
const WORKSPACE_SHELF_PAGES = 50;
const MAX_TEXT_READ_BYTES = 256 * 1024;
const MAX_DIFF_TEXT_CHARS = 128 * 1024;
const MAX_TURN_CHANGED_FILES = 200;
const MAX_TOTAL_DIFF_CHARS = 160 * 1024;
const IMAGE_PREVIEW_RE = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
const REGISTERED_ROOT_ID_RE = /^[a-f0-9]{32}$/;
const DEFAULT_FILE_ROOT_TTL_MS = 30 * 60 * 1000;
const MAX_REGISTERED_FILE_ROOTS = 64;
const MAX_FILE_ROOT_REGISTRIES = 128;
const PROTECTED_REGISTER_STORE_SUBDIRS = [
  'model-gateway',
  'account',
  'editor',
  'runtime',
  'agents',
  'triggers',
  'jobs',
  'super-agent',
] as const;
const PROTECTED_READ_STORE_SUBDIRS = [
  'model-gateway',
  'account',
  'editor',
  'runtime',
  'agents',
  'triggers',
  'jobs',
] as const;
const PROTECTED_READ_STORE_FILES = new Set(['preview.json', 'export.json', 'server.json', 'workspace.json']);
const WORKSPACE_MCP_CONFIG_RE = /^mcp-[a-z0-9-]+\.json$/i;

const COMMON_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  'coverage',
  '.cache',
  'out',
  '.turbo',
  '__MACOSX',
]);

export interface TaskProjectRoot {
  key: string;
  kind: SuperAgentProjectKind;
  dir: string;
  label: string;
  artifactId?: string;
  previewBaseUrl?: string;
  /** Set when the root's files are in this Shelf project (a cloud game) instead of under `dir`. */
  shelfProjectId?: string;
}

/** What callers do with an opened file; a disk `FileHandle` and a Shelf file both provide it. */
export interface WorkspaceFileHandle {
  read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }>;
  readFile(): Promise<Buffer>;
  stat(): Promise<{ size: number }>;
  createReadStream(options: { start: number; end: number }): Readable;
  close(): Promise<void>;
}

export interface OpenedWorkspaceFile {
  rootKey: string;
  path: string;
  sizeBytes: number;
  mimeType: string;
  handle: WorkspaceFileHandle;
}

/** Game files could not be read from Shelf right now; the request can be tried again. */
export const GAME_FILES_UNAVAILABLE = 'GAME_FILES_UNAVAILABLE';

type RootEntry = { name: string; isDir: boolean; size(): Promise<number | undefined> };
/** Lists one folder of a root by its path relative to the root; null when the folder cannot be read. */
type RootDirectoryReader = (relPrefix: string) => Promise<RootEntry[] | null>;

function shelfErrorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Runs one Shelf read for a game root and turns Shelf's errors into the ones file requests answer with. */
async function fromGameShelf<T>(run: (shelf: ShelfClient) => Promise<T>): Promise<T> {
  const shelf = gameShelf();
  if (!shelf) throw new Error(GAME_FILES_UNAVAILABLE);
  try {
    return await run(shelf);
  } catch (error) {
    if (error instanceof ShelfListingTruncatedError) throw error;
    const code = shelfErrorCode(error);
    if (code === 'not_found') throw new Error('FILE_NOT_FOUND');
    if (code === 'invalid_path') throw new Error('INVALID_FILE_PATH');
    throw new Error(GAME_FILES_UNAVAILABLE, { cause: error });
  }
}

function diskDirectoryReader(root: TaskProjectRoot): RootDirectoryReader {
  return async relPrefix => {
    const absDir = relPrefix ? path.join(root.dir, ...relPrefix.split('/')) : root.dir;
    const entries = await readdir(absDir, { withFileTypes: true }).catch(() => null);
    if (!entries) return null;
    return entries
      .filter(entry => !entry.isSymbolicLink() && (entry.isDirectory() || entry.isFile()))
      .map(entry => ({
        name: entry.name,
        isDir: entry.isDirectory(),
        size: async () => (await stat(path.join(absDir, entry.name)).catch(() => null))?.size,
      }));
  };
}

/** Shelf lists a project as flat file paths; this rebuilds the folders the listing walks. */
async function shelfDirectoryReader(shelfProjectId: string): Promise<RootDirectoryReader> {
  const files = await fromGameShelf(shelf => listShelfFiles(shelf, shelfProjectId));
  const folders = new Map<string, Map<string, RootEntry>>();
  for (const file of files) {
    const parts = file.path.split('/');
    let prefix = '';
    parts.forEach((name, index) => {
      const isFile = index === parts.length - 1;
      const folder = folders.get(prefix) ?? new Map<string, RootEntry>();
      folders.set(prefix, folder);
      if (!folder.has(name)) folder.set(name, { name, isDir: !isFile, size: async () => (isFile ? file.size : undefined) });
      prefix = prefix ? `${prefix}/${name}` : name;
    });
  }
  return async relPrefix => {
    const folder = folders.get(relPrefix);
    return folder ? [...folder.values()] : null;
  };
}

// Match LIBRARY_READ_CHUNK_BYTES (8 MiB) so large _outputs images stream in one Shelf read instead of serial 1 MiB hops.
const SHELF_STREAM_CHUNK_BYTES = 8 * 1024 * 1024;

function shelfFileHandle(shelfProjectId: string, relPath: string, sizeBytes: number): WorkspaceFileHandle {
  const range = (start: number, end: number) => fromGameShelf(async shelf => {
    const result = await shelf.read({ projectId: shelfProjectId, path: relPath, range: `bytes=${start}-${end}` });
    if (result.status !== 'ok') throw new Error(GAME_FILES_UNAVAILABLE);
    return Buffer.from(result.body.buffer, result.body.byteOffset, result.body.byteLength);
  });
  return {
    async read(buffer, offset, length, position) {
      if (length <= 0 || position >= sizeBytes) return { bytesRead: 0 };
      const data = await range(position, Math.min(sizeBytes, position + length) - 1);
      return { bytesRead: data.copy(buffer, offset, 0, Math.min(data.length, length)) };
    },
    readFile: () => (sizeBytes ? range(0, sizeBytes - 1) : Promise.resolve(Buffer.alloc(0))),
    stat: async () => ({ size: sizeBytes }),
    createReadStream({ start, end }) {
      return Readable.from((async function* () {
        for (let at = start; at <= end; at += SHELF_STREAM_CHUNK_BYTES) {
          yield await range(at, Math.min(end, at + SHELF_STREAM_CHUNK_BYTES - 1));
        }
      })());
    },
    close: async () => {},
  };
}

async function tryOpenShelfFile(root: TaskProjectRoot, relPath: string): Promise<OpenedWorkspaceFile | null> {
  const meta = await fromGameShelf(shelf => shelf.stat({ projectId: root.shelfProjectId!, path: relPath }));
  if (!meta) return null;
  return { rootKey: root.key, path: relPath, sizeBytes: meta.size, mimeType: inferAttachmentMimeType(relPath), handle: shelfFileHandle(root.shelfProjectId!, relPath, meta.size) };
}

async function openShelfFile(root: TaskProjectRoot, relPath: string): Promise<OpenedWorkspaceFile> {
  const opened = await tryOpenShelfFile(root, relPath);
  if (!opened) throw new Error('FILE_NOT_FOUND');
  return opened;
}

/** The Shelf project of a game in this data directory, when the game keeps its files there. */
async function shelfProjectOfGame(storeDir: string, gameId: string): Promise<string | undefined> {
  if (!gameShelf()) return undefined;
  const { gameProjectsFor } = await import('../game-projects.ts');
  return (await gameProjectsFor(storeDir).shelfProject(gameId).catch(() => undefined))?.projectId;
}

/** The Shelf project of a design project in this data directory, when it keeps its files there. */
async function shelfProjectOfDesign(storeDir: string, designId: string): Promise<string | undefined> {
  if (!gameShelf()) return undefined;
  const { designProjectsFor } = await import('../design-projects.ts');
  return designProjectsFor(storeDir).shelfProject(designId).catch(() => undefined);
}

export interface SnapshotFileEntry {
  sha256: string;
  sizeBytes: number;
  binary: boolean;
  text?: string;
  /** Baseline HEAD content when scanning a Git working tree without a pre-turn snapshot entry. */
  baselineText?: string;
  /** True when Git tracks the file in HEAD and reports it deleted in working tree. */
  deletedInGit?: boolean;
}

export interface RootSnapshot {
  root: TaskProjectRoot;
  isGit: boolean;
  files: Map<string, SnapshotFileEntry>;
}

export type WorkspaceSnapshot = Map<string, RootSnapshot>;

function encodeUrlSegments(relPath: string): string {
  return relPath
    .split('/')
    .filter(Boolean)
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

function normalizeRelPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .trim();
}

function artifactProjectDir(
  storeDir: string,
  artifact: Pick<SuperAgentArtifact, 'kind' | 'projectId'>,
): { dir: string; kind: SuperAgentProjectKind } | null {
  const pid = typeof artifact.projectId === 'string' ? artifact.projectId.trim() : '';
  if (!pid) return null;
  if (artifact.kind === 'game-project' && GAME_ID_RE.test(pid)) {
    return { dir: path.join(storeDir, 'games', pid), kind: 'game' };
  }
  if (artifact.kind === 'design-project' && UUID_RE.test(pid)) {
    return { dir: path.join(storeDir, 'design', 'projects', pid), kind: 'design' };
  }
  if (artifact.kind === 'motion-project' && (pid === 'project' || UUID_RE.test(pid))) {
    return {
      dir: pid === 'project' ? path.join(storeDir, 'project') : path.join(storeDir, 'projects', pid),
      kind: 'motion',
    };
  }
  return null;
}

/** Resolve the single canonical project directory displayed and bound to a task. */
export function resolveTaskProjectDir(
  storeDir: string,
  chat: Pick<SuperAgentChat, 'id' | 'workingDir' | 'artifacts' | 'activeArtifactId'>,
): { projectDir: string; projectKind: SuperAgentProjectKind } {
  if (typeof chat.workingDir === 'string' && chat.workingDir.trim()) {
    return { projectDir: chat.workingDir.trim(), projectKind: 'custom' };
  }

  const artifacts = Array.isArray(chat.artifacts) ? chat.artifacts : [];
  if (chat.activeArtifactId) {
    const active = artifacts.find(a => a.id === chat.activeArtifactId);
    const activeResolved = active ? artifactProjectDir(storeDir, active) : null;
    if (activeResolved) {
      return { projectDir: activeResolved.dir, projectKind: activeResolved.kind };
    }
  }

  for (let i = artifacts.length - 1; i >= 0; i--) {
    const resolved = artifactProjectDir(storeDir, artifacts[i]);
    if (resolved) {
      return { projectDir: resolved.dir, projectKind: resolved.kind };
    }
  }

  return {
    projectDir: path.join(storeDir, 'super-agent', 'work', chat.id),
    projectKind: 'workspace',
  };
}

/** Collect every project root (scratch/working dir + linked Studio projects) associated with a task. */
export function collectTaskProjectRoots(
  storeDir: string,
  chat: Pick<SuperAgentChat, 'id' | 'workingDir' | 'artifacts'>,
  extra?: {
    gameIds?: Iterable<string>;
    designIds?: Iterable<string>;
    motionIds?: Iterable<string>;
    includeTaskCwd?: boolean;
    /** When false, a persisted custom `workingDir` is never resolved into a root (cloud deployments). */
    allowCustomRoots?: boolean;
  },
): TaskProjectRoot[] {
  const roots: TaskProjectRoot[] = [];
  const byDir = new Map<string, TaskProjectRoot>();
  const usedLabels = new Set<string>();

  const uniqueLabel = (preferred: string, idSuffix?: string): string => {
    const base = preferred.replace(/[\\/]+/g, '-').trim() || 'project';
    if (!usedLabels.has(base)) {
      usedLabels.add(base);
      return base;
    }
    const candidate = idSuffix ? `${base}-${idSuffix.slice(0, 8)}` : `${base}-${usedLabels.size + 1}`;
    let unique = candidate;
    let idx = 2;
    while (usedLabels.has(unique)) {
      unique = `${candidate}-${idx++}`;
    }
    usedLabels.add(unique);
    return unique;
  };

  const addRoot = (entry: Omit<TaskProjectRoot, 'label'> & { preferredLabel: string; idSuffix?: string }) => {
    const resolvedDir = path.resolve(entry.dir);
    const existing = byDir.get(resolvedDir);
    if (existing) {
      if (!existing.artifactId && entry.artifactId) existing.artifactId = entry.artifactId;
      if (!existing.previewBaseUrl && entry.previewBaseUrl) existing.previewBaseUrl = entry.previewBaseUrl;
      return;
    }
    const root: TaskProjectRoot = {
      key: entry.key,
      kind: entry.kind,
      dir: resolvedDir,
      label: uniqueLabel(entry.preferredLabel, entry.idSuffix),
      ...(entry.artifactId ? { artifactId: entry.artifactId } : {}),
      ...(entry.previewBaseUrl ? { previewBaseUrl: entry.previewBaseUrl } : {}),
    };
    byDir.set(resolvedDir, root);
    roots.push(root);
  };

  if (extra?.includeTaskCwd !== false) {
    const customDir = typeof chat.workingDir === 'string' ? chat.workingDir.trim() : '';
    // Cloud deployments must never adopt a host path persisted by a local bridge as a task root.
    if (customDir && extra?.allowCustomRoots === false) {
      /* Skip the custom working directory root entirely. */
    } else if (customDir) {
      addRoot({
        key: `custom:${customDir}`,
        kind: 'custom',
        dir: customDir,
        preferredLabel: path.basename(customDir) || 'workspace',
      });
    } else {
      addRoot({
        key: `workspace:${chat.id}`,
        kind: 'workspace',
        dir: path.join(storeDir, 'super-agent', 'work', chat.id),
        preferredLabel: 'workspace',
      });
    }
  }

  const artifacts = Array.isArray(chat.artifacts) ? chat.artifacts : [];
  for (const art of artifacts) {
    const pid = typeof art.projectId === 'string' ? art.projectId.trim() : '';
    if (!pid) continue;
    if (art.kind === 'game-project' && GAME_ID_RE.test(pid)) {
      addRoot({
        key: `game:${pid}`,
        kind: 'game',
        dir: path.join(storeDir, 'games', pid),
        preferredLabel: 'game',
        idSuffix: pid,
        artifactId: art.id,
        previewBaseUrl: `/motion-api/games/${encodeURIComponent(pid)}/play/`,
      });
    } else if (art.kind === 'design-project' && UUID_RE.test(pid)) {
      addRoot({
        key: `design:${pid}`,
        kind: 'design',
        dir: path.join(storeDir, 'design', 'projects', pid),
        preferredLabel: 'design',
        idSuffix: pid,
        artifactId: art.id,
        previewBaseUrl: `/motion-api/design/raw/${encodeURIComponent(pid)}/`,
      });
    } else if (art.kind === 'motion-project' && (pid === 'project' || UUID_RE.test(pid))) {
      addRoot({
        key: `motion:${pid}`,
        kind: 'motion',
        dir: pid === 'project' ? path.join(storeDir, 'project') : path.join(storeDir, 'projects', pid),
        preferredLabel: 'motion',
        idSuffix: pid,
        artifactId: art.id,
      });
    }
  }

  for (const pid of extra?.gameIds ?? []) {
    if (!GAME_ID_RE.test(pid)) continue;
    addRoot({
      key: `game:${pid}`,
      kind: 'game',
      dir: path.join(storeDir, 'games', pid),
      preferredLabel: 'game',
      idSuffix: pid,
      artifactId: `game:${pid}`,
      previewBaseUrl: `/motion-api/games/${encodeURIComponent(pid)}/play/`,
    });
  }
  for (const pid of extra?.designIds ?? []) {
    if (!UUID_RE.test(pid)) continue;
    addRoot({
      key: `design:${pid}`,
      kind: 'design',
      dir: path.join(storeDir, 'design', 'projects', pid),
      preferredLabel: 'design',
      idSuffix: pid,
      artifactId: `design:${pid}`,
      previewBaseUrl: `/motion-api/design/raw/${encodeURIComponent(pid)}/`,
    });
  }
  for (const pid of extra?.motionIds ?? []) {
    if (pid !== 'project' && !UUID_RE.test(pid)) continue;
    addRoot({
      key: `motion:${pid}`,
      kind: 'motion',
      dir: pid === 'project' ? path.join(storeDir, 'project') : path.join(storeDir, 'projects', pid),
      preferredLabel: 'motion',
      idSuffix: pid,
      artifactId: `motion:${pid}`,
    });
  }

  return roots;
}

function shouldIgnoreEntry(kind: SuperAgentProjectKind, relPath: string, name: string, isDir: boolean): boolean {
  if (!name || name.startsWith('.')) return true;
  if (isDir && COMMON_IGNORED_DIRS.has(name)) return true;

  const lowerRel = relPath.toLowerCase();
  const top = !relPath.includes('/');
  if (kind === 'workspace' && top) {
    if (isDir && name === 'annotations') return true;
    if (!isDir && /^mcp-[a-z0-9-]+\.json$/i.test(name)) return true;
  }
  if (kind === 'game') {
    if (top && !isDir && name.toLowerCase() === 'game.json') return true;
    if (top && isDir && name.toLowerCase() === 'trailer') return true;
    // WeChat publish progress (appid, preview code) is OpenDesign's record, not a change the Agent made.
    if (top && isDir && name.toLowerCase() === 'publish') return true;
    if (isDir && lowerRel === 'assets/playtests') return true;
    if (lowerRel.startsWith('assets/playtests/')) return true;
  }
  if (kind === 'motion') {
    if (top && isDir && (name === 'versions' || name === '.snapshots')) return true;
  }
  return false;
}

async function readSnapshotEntry(absPath: string, relPath: string): Promise<SnapshotFileEntry | null> {
  const st = await lstat(absPath).catch(() => null);
  if (!st || st.isSymbolicLink() || !st.isFile()) return null;
  const sizeBytes = st.size;

  if (sizeBytes > MAX_TEXT_READ_BYTES || isBinaryFilePath(relPath)) {
    const hash = createHash('sha256');
    if (sizeBytes <= 8 * 1024 * 1024) {
      const buf = await readFile(absPath).catch(() => null);
      if (!buf) return null;
      hash.update(buf);
    } else {
      hash.update(`${sizeBytes}:${st.mtimeMs}`);
    }
    return {
      sha256: hash.digest('hex'),
      sizeBytes,
      binary: true,
    };
  }

  const buf = await readFile(absPath).catch(() => null);
  if (!buf) return null;
  const sample = buf.subarray(0, 4096);
  const looksBinary = sample.includes(0);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  if (looksBinary) {
    return { sha256, sizeBytes, binary: true };
  }
  const text = buf.toString('utf8');
  return {
    sha256,
    sizeBytes,
    binary: false,
    text: text.length > MAX_DIFF_TEXT_CHARS ? text.slice(0, MAX_DIFF_TEXT_CHARS) : text,
  };
}

async function isGitWorkTree(dir: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: dir,
      timeout: 2000,
    });
    return stdout.trim() === 'true';
  } catch {
    return false;
  }
}

async function readGitHeadText(dir: string, relPath: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['show', `HEAD:${relPath}`], {
      cwd: dir,
      timeout: 2000,
      maxBuffer: MAX_TEXT_READ_BYTES,
      encoding: 'utf8',
    });
    return stdout.length > MAX_DIFF_TEXT_CHARS ? stdout.slice(0, MAX_DIFF_TEXT_CHARS) : stdout;
  } catch {
    return undefined;
  }
}

async function captureGitRootSnapshot(root: TaskProjectRoot): Promise<RootSnapshot> {
  const files = new Map<string, SnapshotFileEntry>();
  try {
    const { stdout } = await execFileAsync('git', ['status', '--porcelain=v1', '-z', '-uall'], {
      cwd: root.dir,
      timeout: 2500,
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
    });
    const tokens = stdout.split('\0');
    for (let i = 0; i < tokens.length && files.size < 300; i++) {
      const token = tokens[i];
      if (!token || token.length < 4) continue;
      const xy = token.slice(0, 2);
      const rawPath = token.slice(3);
      if (xy.startsWith('R') || xy.startsWith('C')) {
        i += 1;
      }
      const relPath = normalizeRelPath(rawPath);
      if (!relPath) continue;
      const name = path.posix.basename(relPath);
      if (shouldIgnoreEntry(root.kind, relPath, name, false)) continue;

      const isDeleted = xy[0] === 'D' || xy[1] === 'D';
      const isUntracked = xy === '??' || xy[0] === 'A';
      if (isDeleted) {
        const headText = !isBinaryFilePath(relPath) ? await readGitHeadText(root.dir, relPath) : undefined;
        files.set(relPath, {
          sha256: 'deleted',
          sizeBytes: 0,
          binary: isBinaryFilePath(relPath),
          deletedInGit: true,
          ...(headText !== undefined ? { baselineText: headText } : {}),
        });
        continue;
      }

      const absPath = path.join(root.dir, ...relPath.split('/'));
      const entry = await readSnapshotEntry(absPath, relPath);
      if (!entry) continue;
      if (!isUntracked && !entry.binary) {
        const headText = await readGitHeadText(root.dir, relPath);
        if (headText !== undefined) entry.baselineText = headText;
      }
      files.set(relPath, entry);
    }
  } catch {
    /* Return partial or empty snapshot on git timeout/error */
  }
  return { root, isGit: true, files };
}

async function captureDirectoryRootSnapshot(root: TaskProjectRoot): Promise<RootSnapshot> {
  const files = new Map<string, SnapshotFileEntry>();
  const walk = async (relPrefix: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || files.size >= MAX_ROOT_FILES) return;
    const absDir = relPrefix ? path.join(root.dir, ...relPrefix.split('/')) : root.dir;
    const entries = await readdir(absDir, { withFileTypes: true }).catch(() => null);
    if (!entries) return;
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.size >= MAX_ROOT_FILES) break;
      if (entry.isSymbolicLink()) continue;
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const isDir = entry.isDirectory();
      if (shouldIgnoreEntry(root.kind, relPath, entry.name, isDir)) continue;
      if (isDir) {
        await walk(relPath, depth + 1);
      } else if (entry.isFile()) {
        const absFile = path.join(root.dir, ...relPath.split('/'));
        const item = await readSnapshotEntry(absFile, relPath);
        if (item) files.set(relPath, item);
      }
    }
  };
  await walk('', 0);
  return { root, isGit: false, files };
}

/** Capture a bounded filesystem or Git working-tree snapshot across all task project roots. */
export async function captureWorkspaceSnapshot(
  roots: TaskProjectRoot[],
  options: { allowCustomRoots?: boolean } = {},
): Promise<WorkspaceSnapshot> {
  const snapshot: WorkspaceSnapshot = new Map();
  const allowCustomRoots = options.allowCustomRoots ?? isLocalDirectEnabled();
  for (const root of roots) {
    // Without local direct access a host path is never stat-ed, walked, read or queried through git.
    if (!allowCustomRoots && root.kind === 'custom') continue;
    const st = await lstat(root.dir).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) continue;
    const useGit = root.kind === 'custom' && await isGitWorkTree(root.dir);
    const rootSnap = useGit
      ? await captureGitRootSnapshot(root)
      : await captureDirectoryRootSnapshot(root);
    snapshot.set(root.key, rootSnap);
  }
  return snapshot;
}

function buildFileOpForRootChange(
  root: TaskProjectRoot,
  relPath: string,
  action: SuperAgentFileOperation['action'],
  beforeEntry: SnapshotFileEntry | undefined,
  afterEntry: SnapshotFileEntry | undefined,
  prefixLabel: boolean,
  remainingDiffBudget: { chars: number },
): SuperAgentFileOperation {
  const displayPath = prefixLabel ? `${root.label}/${relPath}` : relPath;
  const binary = Boolean(afterEntry?.binary ?? beforeEntry?.binary);
  const sizeBytes = afterEntry?.sizeBytes ?? beforeEntry?.sizeBytes;
  const previewUrl =
    action !== 'delete' && root.previewBaseUrl && IMAGE_PREVIEW_RE.test(relPath)
      ? `${root.previewBaseUrl}${encodeUrlSegments(relPath)}`
      : undefined;

  let addedLines: number | undefined;
  let removedLines: number | undefined;
  let diffPreview: string | undefined;

  if (!binary) {
    const oldText = action === 'create' ? '' : (beforeEntry?.text ?? afterEntry?.baselineText ?? '');
    const newText = action === 'delete' ? '' : (afterEntry?.text ?? '');
    const stats = buildUnifiedDiffPreview(oldText, newText);
    if (stats.addedLines > 0) addedLines = stats.addedLines;
    if (stats.removedLines > 0) removedLines = stats.removedLines;
    if (stats.diffPreview && remainingDiffBudget.chars > 0) {
      diffPreview = stats.diffPreview.slice(0, Math.min(stats.diffPreview.length, remainingDiffBudget.chars));
      remainingDiffBudget.chars -= diffPreview.length;
    }
  }

  return {
    action,
    path: displayPath,
    ...(addedLines !== undefined ? { addedLines } : {}),
    ...(removedLines !== undefined ? { removedLines } : {}),
    ...(diffPreview ? { diffPreview } : {}),
    ...(root.artifactId ? { artifactId: root.artifactId } : {}),
    ...(binary ? { binary: true } : {}),
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
    ...(previewUrl ? { previewUrl } : {}),
  };
}

/** Compute per-file create/edit/delete operations and unified diffs between two workspace snapshots. */
export function diffWorkspaceSnapshots(
  before: WorkspaceSnapshot | undefined,
  after: WorkspaceSnapshot,
): SuperAgentFileOperation[] {
  const allKeys = new Set<string>([
    ...(before ? before.keys() : []),
    ...after.keys(),
  ]);

  type RawChange = {
    root: TaskProjectRoot;
    relPath: string;
    action: SuperAgentFileOperation['action'];
    beforeEntry?: SnapshotFileEntry;
    afterEntry?: SnapshotFileEntry;
  };

  const rawChanges: RawChange[] = [];
  const changedRootKeys = new Set<string>();

  for (const key of allKeys) {
    const beforeRoot = before?.get(key);
    const afterRoot = after.get(key);
    const root = afterRoot?.root ?? beforeRoot?.root;
    if (!root) continue;

    const paths = new Set<string>([
      ...(beforeRoot ? beforeRoot.files.keys() : []),
      ...(afterRoot ? afterRoot.files.keys() : []),
    ]);

    for (const relPath of paths) {
      const prev = beforeRoot?.files.get(relPath);
      const next = afterRoot?.files.get(relPath);

      if (afterRoot?.isGit) {
        if (!next) continue;
        if (next.deletedInGit) {
          if (prev?.deletedInGit) continue;
          rawChanges.push({ root, relPath, action: 'delete', beforeEntry: prev, afterEntry: next });
          changedRootKeys.add(key);
          continue;
        }
        if (prev && prev.sha256 === next.sha256) continue;
        const isNewFile = !prev && next.baselineText === undefined;
        rawChanges.push({
          root,
          relPath,
          action: isNewFile ? 'create' : 'edit',
          beforeEntry: prev,
          afterEntry: next,
        });
        changedRootKeys.add(key);
        continue;
      }

      if (!prev && next) {
        rawChanges.push({ root, relPath, action: 'create', afterEntry: next });
        changedRootKeys.add(key);
      } else if (prev && !next) {
        rawChanges.push({ root, relPath, action: 'delete', beforeEntry: prev });
        changedRootKeys.add(key);
      } else if (prev && next && prev.sha256 !== next.sha256) {
        rawChanges.push({ root, relPath, action: 'edit', beforeEntry: prev, afterEntry: next });
        changedRootKeys.add(key);
      }
    }
  }

  const prefixLabel = changedRootKeys.size > 1;
  const remainingDiffBudget = { chars: MAX_TOTAL_DIFF_CHARS };
  rawChanges.sort((a, b) => a.relPath.localeCompare(b.relPath));

  return rawChanges.slice(0, MAX_TURN_CHANGED_FILES).map(item =>
    buildFileOpForRootChange(
      item.root,
      item.relPath,
      item.action,
      item.beforeEntry,
      item.afterEntry,
      prefixLabel,
      remainingDiffBudget,
    ),
  );
}

/** Collect non-read file operations reported by tool events inside a single turn's messages. */
export function collectToolChangedFiles(messages: SuperAgentMessage[]): SuperAgentFileOperation[] {
  const byPath = new Map<string, SuperAgentFileOperation>();
  for (const msg of messages) {
    if (msg.role !== 'tool' || !msg.toolEvent) continue;
    const ev = msg.toolEvent;
    // Failed or blocked file operations (e.g. out-of-workspace /tmp writes rejected by the harness)
    // never modified project files and must not inflate the UI changed-files count.
    if (ev.status === 'failed' || ev.status === 'blocked') continue;
    const candidates = ev.files?.length ? ev.files : ev.fileOp ? [ev.fileOp] : [];
    for (const op of candidates) {
      if (!op.path || op.action === 'read') continue;
      const cleanPath = normalizeRelPath(op.path);
      if (!cleanPath) continue;
      const existing = byPath.get(cleanPath);
      if (!existing) {
        byPath.set(cleanPath, {
          ...op,
          path: cleanPath,
          ...(ev.artifactId && !op.artifactId ? { artifactId: ev.artifactId } : {}),
        });
      } else {
        byPath.set(cleanPath, {
          ...existing,
          action: existing.action === 'create' && op.action === 'edit' ? 'create' : op.action,
          addedLines: (existing.addedLines ?? 0) + (op.addedLines ?? 0) || existing.addedLines || op.addedLines,
          removedLines: (existing.removedLines ?? 0) + (op.removedLines ?? 0) || existing.removedLines || op.removedLines,
          diffPreview: op.diffPreview || existing.diffPreview,
          artifactId: op.artifactId || existing.artifactId || ev.artifactId,
          binary: op.binary ?? existing.binary,
          sizeBytes: op.sizeBytes ?? existing.sizeBytes,
          previewUrl: op.previewUrl || existing.previewUrl,
        });
      }
    }
  }
  return [...byPath.values()];
}

/** Merge disk snapshot truth with tool-reported file ops so remote/bridge tasks keep tool diffs too. */
export function mergeTurnChangedFiles(
  snapshotFiles: SuperAgentFileOperation[],
  toolFiles: SuperAgentFileOperation[],
): SuperAgentFileOperation[] {
  if (!snapshotFiles.length) return toolFiles.slice(0, MAX_TURN_CHANGED_FILES);
  if (!toolFiles.length) return snapshotFiles.slice(0, MAX_TURN_CHANGED_FILES);

  const toolByPath = new Map<string, SuperAgentFileOperation>();
  for (const op of toolFiles) {
    toolByPath.set(normalizeRelPath(op.path), op);
  }

  const merged: SuperAgentFileOperation[] = [];
  const seen = new Set<string>();

  for (const snap of snapshotFiles) {
    const key = normalizeRelPath(snap.path);
    seen.add(key);
    const toolOp = toolByPath.get(key) ?? [...toolByPath.entries()].find(([p]) => key.endsWith(`/${p}`))?.[1];
    merged.push({
      ...snap,
      ...(toolOp?.artifactId && !snap.artifactId ? { artifactId: toolOp.artifactId } : {}),
    });
  }

  for (const op of toolFiles) {
    const key = normalizeRelPath(op.path);
    if (seen.has(key)) continue;
    const alreadyCoveredAsPrefixed = [...seen].some(s => s.endsWith(`/${key}`));
    if (!alreadyCoveredAsPrefixed) {
      merged.push(op);
      seen.add(key);
    }
  }

  return merged.slice(0, MAX_TURN_CHANGED_FILES);
}

/** Hydrate accurate file changes on single-chat read for legacy chats saved before turnChangedFiles existed. */
export async function hydrateLegacyTurnChangedFiles(
  storeDir: string,
  chat: SuperAgentChat,
): Promise<Record<string, SuperAgentFileOperation[]> | undefined> {
  if (chat.turnChangedFiles !== undefined) {
    return chat.turnChangedFiles;
  }
  if (!chat.messages.length) return undefined;

  const roots = collectTaskProjectRoots(storeDir, chat, { includeTaskCwd: true }).filter(
    r => r.kind !== 'custom',
  );
  if (!roots.length) return undefined;

  const hasStudioProject = roots.some(r => r.kind === 'game' || r.kind === 'design' || r.kind === 'motion');
  const workspaceRoot = roots.find(r => r.kind === 'workspace');
  if (!hasStudioProject && !workspaceRoot) return undefined;

  const currentSnapshot = await captureWorkspaceSnapshot(roots);
  const hasAnyFiles = [...currentSnapshot.values()].some(r => r.files.size > 0);
  if (!hasAnyFiles) return undefined;

  const snapshotFiles = diffWorkspaceSnapshots(undefined, currentSnapshot);
  if (!snapshotFiles.length) return undefined;

  // Bind hydrated deliverable files to the last turn that produced assistant/tool activity (or last user turn).
  let lastUserIdx = -1;
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    if (chat.messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  const targetTurnId = lastUserIdx >= 0 ? chat.messages[lastUserIdx].id : 'turn-0';
  const lastTurnToolFiles = collectToolChangedFiles(
    lastUserIdx >= 0 ? chat.messages.slice(lastUserIdx + 1) : chat.messages,
  );
  const merged = mergeTurnChangedFiles(snapshotFiles, lastTurnToolFiles);
  if (!merged.length) return undefined;
  return { [targetTurnId]: merged };
}

const MIME_BY_EXT: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.csv': 'text/csv',
  '.ts': 'text/typescript',
  '.tsx': 'text/tsx',
  '.js': 'text/javascript',
  '.jsx': 'text/jsx',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.scss': 'text/x-scss',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.obj': 'model/obj',
  '.mtl': 'model/mtl',
  '.fbx': 'application/octet-stream',
  '.stl': 'model/stl',
  '.ply': 'application/octet-stream',
  '.bvh': 'text/plain',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.xml': 'application/xml',
  '.py': 'text/x-python',
  '.sh': 'text/x-shellscript',
  '.zip': 'application/zip',
};

export function inferAttachmentMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? (isBinaryFilePath(filePath) ? 'application/octet-stream' : 'text/plain');
}

export async function resolveBrowsableRoots(
  storeDir: string,
  chat: (Pick<SuperAgentChat, 'id' | 'workingDir' | 'artifacts'> & Partial<Pick<SuperAgentChat, 'remote'>>) | null,
  workingDir?: string,
  fallbackRepoDir?: string,
  options: { allowCustomRoots?: boolean; workspaceOnly?: boolean } = {},
): Promise<TaskProjectRoot[]> {
  const allowCustomRoots = options.allowCustomRoots ?? isLocalDirectEnabled();
  const roots: TaskProjectRoot[] = [];
  const seenDirs = new Set<string>();
  // Where the server is shared, the client does not get to name folders: one given now is refused,
  // and neither a saved working directory nor the server's own directory is offered.
  workingDir = clientDirectory(workingDir) || undefined;
  if (!clientDirectoriesAllowed()) {
    fallbackRepoDir = undefined;
    if (chat?.workingDir) chat = { ...chat, workingDir: undefined };
  }

  const pushRoot = async (candidate: TaskProjectRoot) => {
    if (options.workspaceOnly && candidate.kind !== 'workspace') return;
    if (!allowCustomRoots && candidate.kind === 'custom') return;
    const resolved = path.resolve(candidate.dir);
    if (seenDirs.has(resolved)) return;
    let shelfProjectId = candidate.shelfProjectId;
    if (!shelfProjectId && candidate.kind === 'game' && candidate.key.startsWith('game:')) {
      shelfProjectId = await shelfProjectOfGame(storeDir, candidate.key.slice('game:'.length));
    } else if (!shelfProjectId && candidate.kind === 'design' && candidate.key.startsWith('design:')) {
      shelfProjectId = await shelfProjectOfDesign(storeDir, candidate.key.slice('design:'.length));
    } else if (!shelfProjectId && candidate.kind === 'workspace' && chat && candidate.key === chatOutputsRootKey(chat.id)) {
      // In the cloud the conversation's own files are what the Agent saved into its outputs project (OPEND-6755).
      shelfProjectId = chatOutputsShelfProject(chat);
    }
    if (shelfProjectId || options.workspaceOnly) {
      // Shelf roots are diskless. Workspace enumeration distinguishes a missing directory from an unreadable one.
      seenDirs.add(resolved);
      roots.push({ ...candidate, dir: resolved, shelfProjectId });
      return;
    }
    const st = await lstat(resolved).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return;
    seenDirs.add(resolved);
    roots.push({ ...candidate, dir: resolved });
  };

  if (allowCustomRoots && workingDir && workingDir.trim()) {
    const dir = workingDir.trim();
    await pushRoot({
      key: `custom:${dir}`,
      kind: 'custom',
      dir,
      label: path.basename(dir) || 'workspace',
    });
  }

  if (chat) {
    for (const r of collectTaskProjectRoots(storeDir, chat)) {
      await pushRoot(r);
    }
  }

  if (allowCustomRoots && fallbackRepoDir && fallbackRepoDir.trim()) {
    const resolvedFallback = path.resolve(fallbackRepoDir.trim());
    if (!seenDirs.has(resolvedFallback)) {
      const label = path.basename(resolvedFallback) || 'workspace';
      await pushRoot({
        key: `custom:${resolvedFallback}`,
        kind: 'custom',
        dir: resolvedFallback,
        label,
      });
    }
  }

  return roots;
}

export interface RegisteredWorkspaceRoot {
  rootId: string;
  rootKey: string;
  dir: string;
  label: string;
  expiresAt: number;
}

export interface ProtectedPathPolicy {
  storeReal: string;
  externalDirs: string[];
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
}

function isRelativeWithin(rel: string): boolean {
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function isWithinOrEqualPath(baseDir: string, candidate: string): boolean {
  const rel = path.relative(normalizePathForCompare(baseDir), normalizePathForCompare(candidate));
  return rel === '' || isRelativeWithin(rel);
}

function isEqualPath(a: string, b: string): boolean {
  return normalizePathForCompare(a) === normalizePathForCompare(b);
}

async function resolveNearestRealPath(target: string): Promise<string> {
  const resolved = path.resolve(target);
  try {
    return await realpath(resolved);
  } catch {
    const parent = path.dirname(resolved);
    if (parent === resolved) return resolved;
    return path.join(await resolveNearestRealPath(parent), path.basename(resolved));
  }
}

async function buildProtectedPathPolicy(storeDir: string): Promise<ProtectedPathPolicy> {
  const storeReal = await resolveNearestRealPath(storeDir);
  const externalCandidates = [
    accountDirectory(storeDir),
    path.join(os.homedir(), '.config', 'opendesign-wechat'),
  ];
  const externalDirs: string[] = [];
  for (const candidate of externalCandidates) {
    const realCandidate = await resolveNearestRealPath(candidate);
    if (!externalDirs.some(existing => isEqualPath(existing, realCandidate))) {
      externalDirs.push(realCandidate);
    }
  }
  return { storeReal, externalDirs };
}

export function isProtectedStoreRoot(storeReal: string, dirReal: string, externalDirs: string[] = []): boolean {
  if (isEqualPath(storeReal, dirReal)) return true;
  if (externalDirs.some(extDir => isWithinOrEqualPath(extDir, dirReal))) return true;
  return PROTECTED_REGISTER_STORE_SUBDIRS.some(sub => isWithinOrEqualPath(path.join(storeReal, sub), dirReal));
}

export function isProtectedStoreFile(
  storeReal: string,
  targetReal: string,
  options: { rootKind?: SuperAgentProjectKind; externalDirs?: string[] } = {},
): boolean {
  if (options.externalDirs?.some(extDir => isWithinOrEqualPath(extDir, targetReal))) {
    return true;
  }
  if (PROTECTED_READ_STORE_SUBDIRS.some(sub => isWithinOrEqualPath(path.join(storeReal, sub), targetReal))) {
    return true;
  }
  const superAgentDir = path.join(storeReal, 'super-agent');
  if (isWithinOrEqualPath(superAgentDir, targetReal)) {
    // Only a chat's own workspace root may read files under super-agent/work/<chatId>, never custom/registered roots.
    if (options.rootKind !== 'workspace') return true;
    const workDir = path.join(superAgentDir, 'work');
    if (!isWithinOrEqualPath(workDir, targetReal)) return true;
    const workRel = path.relative(normalizePathForCompare(workDir), normalizePathForCompare(targetReal));
    const segments = workRel ? workRel.split(path.sep) : [];
    // Block top-level runtime MCP config files (<store>/super-agent/work/<chatId>/mcp-*.json) that carry Bearer tokens.
    if (segments.length === 2 && WORKSPACE_MCP_CONFIG_RE.test(segments[1])) {
      return true;
    }
  }
  const rel = path.relative(normalizePathForCompare(storeReal), normalizePathForCompare(targetReal));
  if (!rel || !isRelativeWithin(rel)) return false;
  const top = rel.split(path.sep)[0].toLowerCase();
  return PROTECTED_READ_STORE_FILES.has(top);
}

/** Workspace-scoped, short-lived registry for pre-chat Coding mode working directories. */
export class SuperAgentFileRootRegistry {
  readonly storeDir: string;
  readonly ttlMs: number;
  private readonly entries = new Map<string, RegisteredWorkspaceRoot>();

  constructor(storeDir: string, ttlMs = DEFAULT_FILE_ROOT_TTL_MS) {
    this.storeDir = path.resolve(storeDir);
    this.ttlMs = ttlMs;
  }

  private prune(now: number) {
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(id);
    }
  }

  async register(rawDir: unknown, now = Date.now()): Promise<RegisteredWorkspaceRoot> {
    if (typeof rawDir !== 'string') throw new Error('INVALID_FILE_ROOT');
    const trimmed = rawDir.trim();
    if (!trimmed || trimmed.length > 1024 || trimmed.includes('\0') || !path.isAbsolute(trimmed)) {
      throw new Error('INVALID_FILE_ROOT');
    }
    const resolved = path.resolve(trimmed);
    const st = await lstat(resolved).catch(() => null);
    if (!st) throw new Error('FILE_ROOT_NOT_FOUND');
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('INVALID_FILE_ROOT');
    const realDir = await realpath(resolved).catch(() => null);
    if (!realDir) throw new Error('FILE_ROOT_NOT_FOUND');
    const policy = await buildProtectedPathPolicy(this.storeDir);
    if (isProtectedStoreRoot(policy.storeReal, realDir, policy.externalDirs)) {
      throw new Error('INVALID_FILE_ROOT');
    }

    this.prune(now);
    const expiresAt = now + this.ttlMs;
    for (const entry of this.entries.values()) {
      if (entry.dir === realDir) {
        entry.expiresAt = expiresAt;
        return { ...entry };
      }
    }
    if (this.entries.size >= MAX_REGISTERED_FILE_ROOTS) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const rootId = randomBytes(16).toString('hex');
    const entry: RegisteredWorkspaceRoot = {
      rootId,
      rootKey: `registered:${rootId}`,
      dir: realDir,
      label: path.basename(realDir) || 'workspace',
      expiresAt,
    };
    this.entries.set(rootId, entry);
    return { ...entry };
  }

  resolve(rootId: unknown, now = Date.now()): RegisteredWorkspaceRoot | null {
    if (typeof rootId !== 'string') return null;
    const trimmed = rootId.trim();
    if (!REGISTERED_ROOT_ID_RE.test(trimmed)) return null;
    this.prune(now);
    const entry = this.entries.get(trimmed);
    if (!entry || entry.expiresAt <= now) {
      this.entries.delete(trimmed);
      return null;
    }
    return { ...entry };
  }
}

const fileRootRegistries = new Map<string, SuperAgentFileRootRegistry>();

export function superAgentFileRootsFor(storeDir: string): SuperAgentFileRootRegistry {
  const key = path.resolve(storeDir);
  let registry = fileRootRegistries.get(key);
  if (!registry) {
    if (fileRootRegistries.size >= MAX_FILE_ROOT_REGISTRIES) {
      const oldest = fileRootRegistries.keys().next().value;
      if (oldest !== undefined) fileRootRegistries.delete(oldest);
    }
    registry = new SuperAgentFileRootRegistry(key);
    fileRootRegistries.set(key, registry);
  }
  return registry;
}

/** Rewrite ephemeral registered:<rootId> attachment keys to custom:<workingDir> when they match the persisted chat dir. */
export async function normalizeRegisteredAttachmentRootKeys(
  storeDir: string,
  attachments: SuperAgentResourceAttachment[] | undefined,
  workingDir: string | undefined,
): Promise<SuperAgentResourceAttachment[] | undefined> {
  if (!attachments?.length || !workingDir?.trim()) return attachments;
  const hasRegistered = attachments.some(att => typeof att.rootKey === 'string' && att.rootKey.startsWith('registered:'));
  if (!hasRegistered) return attachments;
  const targetReal = await realpath(workingDir.trim()).catch(() => path.resolve(workingDir.trim()));
  const registry = superAgentFileRootsFor(storeDir);
  return attachments.map(att => {
    const match = typeof att.rootKey === 'string' ? /^registered:([a-f0-9]{32})$/.exec(att.rootKey) : null;
    if (!match) return att;
    const entry = registry.resolve(match[1]);
    if (!entry || !isEqualPath(entry.dir, targetReal)) return att;
    return { ...att, rootKey: `custom:${workingDir.trim()}` };
  });
}

export async function resolveAuthorizedWorkspaceRoots(input: {
  storeDir: string;
  chatId?: string;
  chat?: (Pick<SuperAgentChat, 'id' | 'workingDir' | 'artifacts'> & Partial<Pick<SuperAgentChat, 'remote'>>) | null;
  rootId?: string;
  workingDir?: string;
  registry: SuperAgentFileRootRegistry;
  requireScope?: boolean;
  allowCustomRoots?: boolean;
  workspaceOnly?: boolean;
}): Promise<{ roots: TaskProjectRoot[]; scope: { chatId?: string; rootId?: string } }> {
  const allowCustomRoots = input.allowCustomRoots ?? isLocalDirectEnabled();
  const chatId = input.chatId?.trim() || undefined;
  const rootId = input.rootId?.trim() || undefined;

  if (clientDirectory(input.workingDir)) {
    throw new Error('UNAUTHORIZED_FILE_ROOT');
  }
  if (rootId && !allowCustomRoots) {
    throw new Error('UNAUTHORIZED_FILE_ROOT');
  }
  if (chatId && (!input.chat || (input.workspaceOnly && input.chat.id !== chatId))) {
    throw new Error('FILE_ROOT_NOT_FOUND');
  }

  const roots: TaskProjectRoot[] = [];
  let authorizedRootId: string | undefined;
  if (rootId) {
    const registered = input.registry.resolve(rootId);
    if (!registered) throw new Error('FILE_ROOT_NOT_FOUND');
    const dir = path.resolve(registered.dir);
    const st = await lstat(dir).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new Error('FILE_ROOT_NOT_FOUND');
    roots.push({ key: registered.rootKey, kind: 'custom', dir, label: registered.label });
    authorizedRootId = registered.rootId;
  }

  if (chatId && input.chat) {
    const chatRoots = await resolveBrowsableRoots(input.storeDir, input.chat, undefined, undefined, {
      allowCustomRoots, workspaceOnly: input.workspaceOnly,
    });
    const registeredDir = roots[0]?.dir;
    roots.push(...chatRoots.filter(root => root.dir !== registeredDir));
  }

  if (!chatId && !authorizedRootId) {
    if (input.requireScope) throw new Error('FILE_ROOT_NOT_FOUND');
    return { roots: [], scope: {} };
  }

  return {
    roots,
    scope: {
      ...(chatId ? { chatId } : {}),
      ...(authorizedRootId ? { rootId: authorizedRootId } : {}),
    },
  };
}

export async function listTaskWorkspaceEntries(
  roots: TaskProjectRoot[],
  options: { query?: string; limit?: number; storeDir?: string } = {},
): Promise<SuperAgentResourceAttachment[]> {
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  const terms = query ? query.split(/\s+/).filter(Boolean) : [];
  const limit = Number.isFinite(Number(options.limit))
    ? Math.max(1, Math.min(200, Math.floor(Number(options.limit))))
    : 80;
  const multipleRoots = roots.length > 1;
  const maxScanEntries = WORKSPACE_SCAN_ENTRIES;
  const protectedPolicy = options.storeDir
    ? await buildProtectedPathPolicy(options.storeDir)
    : null;

  type Candidate = {
    item: SuperAgentResourceAttachment;
    score: number;
  };
  const candidates: Candidate[] = [];

  for (const root of roots) {
    if (candidates.length >= maxScanEntries) break;
    const rootReal = await realpath(root.dir).catch(() => path.resolve(root.dir));
    const queue: { relPrefix: string; depth: number }[] = [{ relPrefix: '', depth: 0 }];
    let scannedInRoot = 0;
    const readDir = root.shelfProjectId ? await shelfDirectoryReader(root.shelfProjectId) : diskDirectoryReader(root);

    while (queue.length > 0 && scannedInRoot < maxScanEntries && candidates.length < maxScanEntries) {
      const next = queue.shift()!;
      const absDir = next.relPrefix ? path.join(rootReal, ...next.relPrefix.split('/')) : rootReal;
      const entries = await readDir(next.relPrefix);
      if (!entries) continue;

      entries.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (scannedInRoot >= maxScanEntries) break;
        const isDir = entry.isDir;
        const relPath = next.relPrefix ? `${next.relPrefix}/${entry.name}` : entry.name;
        if (shouldIgnoreEntry(root.kind, relPath, entry.name, isDir)) continue;
        if (
          protectedPolicy
          && isProtectedStoreFile(protectedPolicy.storeReal, path.join(absDir, entry.name), {
            rootKind: root.kind,
            externalDirs: protectedPolicy.externalDirs,
          })
        ) {
          continue;
        }
        scannedInRoot += 1;

        const parentDir = path.posix.dirname(relPath);
        const subtitleParts: string[] = [];
        if (multipleRoots) subtitleParts.push(root.label);
        if (parentDir && parentDir !== '.') subtitleParts.push(parentDir);

        const hay =
          multipleRoots || root.kind !== 'custom'
            ? `${entry.name} ${relPath} ${root.label}`.toLowerCase()
            : `${entry.name} ${relPath}`.toLowerCase();
        const matches = terms.length === 0 || terms.every(term => hay.includes(term));
        const lowerTitle = entry.name.toLowerCase();
        const rootBoost = multipleRoots && root.kind !== 'custom' ? -0.5 : 0;

        if (isDir) {
          if (next.depth < WORKSPACE_LIST_DEPTH) {
            queue.push({ relPrefix: relPath, depth: next.depth + 1 });
          }
          if (matches) {
            const score = terms.length === 0
              ? 40
              : lowerTitle === query
                ? 0.8 + next.depth * 0.25
                : lowerTitle.startsWith(query)
                  ? 2.2 + next.depth * 0.2
                  : lowerTitle.includes(terms[0])
                    ? 3 + next.depth * 0.2
                    : 5 + next.depth * 0.2;
            candidates.push({
              score: score + rootBoost,
              item: {
                id: `${root.key}:${relPath}`,
                kind: 'folder',
                title: entry.name,
                subtitle: subtitleParts.join('/') || relPath,
                filePath: relPath,
                rootKey: root.key,
                ...(root.artifactId ? { artifactId: root.artifactId } : {}),
              },
            });
          }
          continue;
        }

        if (!matches) continue;
        const sizeBytes = await entry.size();
        const dotIdx = lowerTitle.lastIndexOf('.');
        const stem = dotIdx > 0 ? lowerTitle.slice(0, dotIdx) : lowerTitle;
        const score = terms.length === 0
          ? (next.depth === 0 ? 10 : 20 + next.depth)
          : lowerTitle === query || stem === query
            ? 0 + next.depth * 0.15
            : lowerTitle.startsWith(query)
              ? 1 + next.depth * 0.15
              : lowerTitle.includes(terms[0])
                ? 2 + next.depth * 0.15
                : 4 + next.depth * 0.1;
        candidates.push({
          score: score + rootBoost,
          item: {
            id: `${root.key}:${relPath}`,
            kind: 'file',
            title: entry.name,
            subtitle: subtitleParts.join(' · ') || relPath,
            filePath: relPath,
            rootKey: root.key,
            ...(root.artifactId ? { artifactId: root.artifactId } : {}),
            ...(sizeBytes !== undefined ? { sizeBytes } : {}),
            mimeType: inferAttachmentMimeType(relPath),
          },
        });
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const depthA = (a.item.filePath ?? '').split('/').length;
    const depthB = (b.item.filePath ?? '').split('/').length;
    if (depthA !== depthB) return depthA - depthB;
    return a.item.title.localeCompare(b.item.title);
  });

  return candidates.slice(0, limit).map(c => c.item);
}

type WorkspaceScan = {
  files: Map<string, { sizeBytes: number; diskMetadata?: string }>;
  scanTruncated: boolean;
  shelfRevision?: string;
};

function excludedWorkspaceEntry(policy: ProtectedPathPolicy, rootDir: string, relPath: string, isDir: boolean) {
  return shouldIgnoreEntry('workspace', relPath, path.posix.basename(relPath), isDir)
    || isProtectedStoreFile(policy.storeReal, path.join(rootDir, relPath), {
      rootKind: 'workspace', externalDirs: policy.externalDirs,
    });
}

async function scanDiskWorkspace(rootDir: string, policy: ProtectedPathPolicy, signal?: AbortSignal): Promise<WorkspaceScan> {
  signal?.throwIfAborted();
  const files: WorkspaceScan['files'] = new Map();
  try {
    if (!(await lstat(rootDir)).isDirectory()) return { files, scanTruncated: true };
  } catch (error) {
    // A new chat may have no outputs directory yet. Every other failure makes the count unknown.
    return { files, scanTruncated: (error as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
  const queue = [{ prefix: '', depth: 0 }];
  let scanned = 0;
  let scanTruncated = false;
  for (const { prefix, depth } of queue) {
    signal?.throwIfAborted();
    if (scanned >= WORKSPACE_SCAN_ENTRIES) return { files, scanTruncated: true };
    const dir = path.join(rootDir, prefix);
    // Do not follow links, including a queued directory replaced since its parent was listed.
    let entries;
    try {
      if (!isEqualPath(await realpath(dir), dir)) {
        scanTruncated = true;
        continue;
      }
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      scanTruncated = true;
      continue;
    }
    // A bounded scan must visit the same subset even if readdir returns a different order.
    signal?.throwIfAborted();
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      signal?.throwIfAborted();
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const isDir = entry.isDirectory();
      if (excludedWorkspaceEntry(policy, rootDir, relPath, isDir || entry.isSymbolicLink())) continue;
      if (scanned >= WORKSPACE_SCAN_ENTRIES) return { files, scanTruncated: true };
      scanned++;
      if (entry.isSymbolicLink() || normalizeRelPath(relPath) !== relPath) {
        scanTruncated = true;
      } else if (isDir) {
        if (depth < WORKSPACE_LIST_DEPTH) queue.push({ prefix: relPath, depth: depth + 1 });
        else scanTruncated = true;
      } else if (entry.isFile()) {
        try {
          const info = await lstat(path.join(dir, entry.name), { bigint: true });
          if (info.isFile()) {
            // Preserve exact identifiers and nanosecond timestamps even when a writer restores mtime.
            files.set(relPath, {
              sizeBytes: Number(info.size),
              diskMetadata: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':'),
            });
          } else scanTruncated = true;
        } catch {
          scanTruncated = true;
        }
      }
    }
  }
  return { files, scanTruncated };
}

async function scanShelfWorkspace(
  projectId: string, rootDir: string, policy: ProtectedPathPolicy, signal?: AbortSignal,
): Promise<WorkspaceScan> {
  const files: WorkspaceScan['files'] = new Map();
  // Start at the latest revision on each request. listShelfFilesAt pins its remaining cursor reads to that revision.
  let snapshot;
  try {
    snapshot = await fromGameShelf(shelf => listShelfFilesAt(shelf, projectId, signal, {
      maxPages: WORKSPACE_SHELF_PAGES, maxEntries: WORKSPACE_SCAN_ENTRIES,
    }));
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ShelfListingTruncatedError) return { files, scanTruncated: true };
    throw error;
  }
  for (const file of snapshot.files) {
    signal?.throwIfAborted();
    // A Shelf key must round-trip exactly through file-content. Never repair or merge ambiguous keys.
    const filePath = file.path;
    const parts = filePath.split('/');
    if (filePath !== filePath.trim() || filePath.includes('\\') || filePath.includes('\0')
      || parts.some(part => !part || part === '.' || part === '..') || files.has(filePath)) {
      return { files: new Map(), scanTruncated: true };
    }
    if (parts.slice(0, -1).some((name, i) => shouldIgnoreEntry('workspace', parts.slice(0, i + 1).join('/'), name, true))) continue;
    if (excludedWorkspaceEntry(policy, rootDir, filePath, false)) continue;
    files.set(filePath, { sizeBytes: file.size });
  }
  return { files, scanTruncated: false, shelfRevision: snapshot.revision };
}

async function scanWorkspace(root: TaskProjectRoot | undefined, storeDir: string, signal?: AbortSignal): Promise<WorkspaceScan> {
  signal?.throwIfAborted();
  if (!root) return { files: new Map(), scanTruncated: false };
  const policy = await buildProtectedPathPolicy(storeDir);
  const rootDir = path.join(policy.storeReal, path.relative(storeDir, root.dir));
  return root.shelfProjectId
    ? scanShelfWorkspace(root.shelfProjectId, rootDir, policy, signal)
    : scanDiskWorkspace(rootDir, policy, signal);
}

/** Enumerate only the authorized conversation outputs. Ranked search and uploads have independent limits. */
export async function listTaskWorkspaceFilesPage(
  roots: TaskProjectRoot[],
  options: { storeDir: string; chatId: string; offset: number; limit: number; signal?: AbortSignal },
) {
  const { chatId, offset, limit } = options;
  const rootKey = chatOutputsRootKey(chatId);
  const root = roots.find(item => item.kind === 'workspace' && item.key === rootKey);
  const { files, scanTruncated, shelfRevision } = await scanWorkspace(root, options.storeDir, options.signal);
  options.signal?.throwIfAborted();
  const paths = [...files.keys()].sort();
  const hash = createHash('sha256').update(JSON.stringify([rootKey, root?.shelfProjectId, shelfRevision, scanTruncated]));
  // Visibility policy may change independently of the Shelf revision.
  for (const filePath of paths) {
    const { sizeBytes, diskMetadata } = files.get(filePath)!;
    hash.update(JSON.stringify([filePath, sizeBytes, diskMetadata]));
  }
  const revision = `${root?.shelfProjectId ? 'shelf' : 'disk'}:${hash.digest('hex')}`;
  const items = paths.slice(offset, offset + limit).map((filePath): SuperAgentResourceAttachment => ({
    id: `${rootKey}:${filePath}`,
    kind: 'file',
    title: path.posix.basename(filePath),
    subtitle: filePath.includes('/') ? path.posix.dirname(filePath) : filePath,
    filePath,
    rootKey,
    sizeBytes: files.get(filePath)!.sizeBytes,
    mimeType: inferAttachmentMimeType(filePath),
  }));
  const end = offset + items.length;
  const hasMore = end < paths.length;
  return {
    items, scope: 'workspace', revision, offset, limit, total: scanTruncated ? null : paths.length,
    hasMore, nextOffset: hasMore ? end : null, scanTruncated,
  };
}

async function openResolvedWorkspaceFile(
  root: TaskProjectRoot,
  relPath: string,
  rootReal: string,
  targetReal: string,
  protectedPolicy: ProtectedPathPolicy | null = null,
): Promise<OpenedWorkspaceFile> {
  if (
    protectedPolicy
    && isProtectedStoreFile(protectedPolicy.storeReal, targetReal, {
      rootKind: root.kind,
      externalDirs: protectedPolicy.externalDirs,
    })
  ) {
    throw new Error('INVALID_FILE_PATH');
  }
  const expected = await lstat(targetReal, { bigint: true }).catch(() => null);
  if (!expected?.isFile()) {
    throw new Error('FILE_NOT_FOUND');
  }
  const handle = await open(targetReal, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat({ bigint: true });
    const verifiedReal = await realpath(targetReal);
    if (!opened.isFile() || expected.dev !== opened.dev || expected.ino !== opened.ino ||
        !isWithinRootLexical(rootReal, verifiedReal) ||
        (protectedPolicy && isProtectedStoreFile(protectedPolicy.storeReal, verifiedReal, {
          rootKind: root.kind,
          externalDirs: protectedPolicy.externalDirs,
        }))) {
      throw new Error('INVALID_FILE_PATH');
    }
    return { rootKey: root.key, path: relPath, sizeBytes: Number(opened.size), mimeType: inferAttachmentMimeType(relPath), handle };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function workspaceFileMetadata(file: OpenedWorkspaceFile) {
  let previewKind = detectGameAssetPreview(file.path);
  if (isBinaryFilePath(file.path)) return { binary: true, previewKind };
  const inspectJson = !previewKind && /\.json$/i.test(file.path) && file.sizeBytes <= MAX_PREVIEW_JSON_BYTES;
  // One extra byte detects a file that grew after it was opened.
  const buf = Buffer.alloc(inspectJson ? file.sizeBytes + 1 : Math.min(MAX_TEXT_READ_BYTES, file.sizeBytes));
  let bytesRead = 0;
  while (bytesRead < buf.length) {
    const read = await file.handle.read(buf, bytesRead, buf.length - bytesRead, bytesRead);
    if (!read.bytesRead) break;
    bytesRead += read.bytesRead;
  }
  if (buf.subarray(0, Math.min(bytesRead, 4096)).includes(0)) {
    return { binary: true, previewKind };
  }
  const content = buf.toString('utf8', 0, Math.min(bytesRead, MAX_TEXT_READ_BYTES));
  if (inspectJson && bytesRead === file.sizeBytes) {
    previewKind = detectGameAssetPreview(file.path, bytesRead <= MAX_TEXT_READ_BYTES ? content : buf.toString('utf8', 0, bytesRead));
  }
  return { binary: false, content, previewKind };
}

/** Single inclusive range for playback and seeking. */
export function workspaceFileRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

function isWithinRootLexical(rootDir: string, candidateAbs: string): boolean {
  const relative = path.relative(path.resolve(rootDir), path.resolve(candidateAbs));
  return Boolean(relative) && isRelativeWithin(relative);
}

/**
 * The Shelf-backed root and path of a file the cloud Agent names by its sandbox path, `/workspace/projects/<mount>/<path>`
 * or `/workspace/refs/<mount>/<path>` (OPEND-6755): the `_outputs` mount is the conversation's own workspace, any other
 * mount the game or design project of that ID. Undefined when no such root is open to the caller.
 */
function sandboxProjectFile(raw: string, roots: readonly TaskProjectRoot[]): { root: TaskProjectRoot; path: string } | undefined {
  const normalized = raw.replace(/\\/g, '/');
  const prefix = [`${SANDBOX_PROJECTS_DIR}/`, `${SANDBOX_REFS_DIR}/`].find(item => normalized.startsWith(item));
  if (prefix) {
    const [mount, ...rest] = normalized.slice(prefix.length).split('/');
    const relPath = normalizeRelPath(rest.join('/'));
    if (!mount || !relPath || relPath.split('/').some(seg => !seg || seg === '.' || seg === '..')) return undefined;
    const root = roots.find(item => item.shelfProjectId && (mount === OUTPUTS_MOUNT
      ? item.kind === 'workspace'
      : item.key === `game:${mount}` || item.key === `design:${mount}`));
    return root ? { root, path: relPath } : undefined;
  }
  const stripped = normalized.replace(/^(?:\.\/)+/, '');
  if (stripped.startsWith(`${OUTPUTS_MOUNT}/`)) {
    const relPath = normalizeRelPath(stripped.slice(OUTPUTS_MOUNT.length + 1));
    if (!relPath || relPath.split('/').some(seg => !seg || seg === '.' || seg === '..')) return undefined;
    const root = roots.find(isOutputsRoot);
    return root ? { root, path: relPath } : undefined;
  }
  return undefined;
}

function isOutputsRoot(root: TaskProjectRoot): boolean {
  return root.kind === 'workspace' && Boolean(root.shelfProjectId);
}

async function openBareFallback(root: TaskProjectRoot, basename: string, policy: ProtectedPathPolicy | null) {
  const res = root.shelfProjectId
    ? await resolveBareShelfFilename(fromGameShelf, root.shelfProjectId, basename)
    : await resolveBareDiskAssetFilename(root.dir, basename, isRelativeWithin);
  if (res.kind !== 'found') return res;
  const file = root.shelfProjectId
    ? await tryOpenShelfFile(root, res.relPath)
    : await openResolvedWorkspaceFile(root, res.relPath, res.rootReal!, res.targetReal!, policy);
  return file ? { kind: 'found' as const, file } : { kind: 'missing' as const };
}

export async function openTaskWorkspaceFile(
  roots: TaskProjectRoot[],
  rootKey: string,
  rawRelPath: string,
  options: { storeDir?: string } = {},
): Promise<OpenedWorkspaceFile> {
  const trimmedRaw = typeof rawRelPath === 'string' ? rawRelPath.trim() : '';
  if (!trimmedRaw || trimmedRaw.includes('\0')) throw new Error('INVALID_FILE_PATH');
  const protectedPolicy = options.storeDir ? await buildProtectedPathPolicy(options.storeDir) : null;
  const explicitRootKey = typeof rootKey === 'string' ? rootKey.trim() : '';
  if (explicitRootKey) {
    const relPath = normalizeRelPath(trimmedRaw);
    if (!relPath || relPath.split('/').some(seg => seg === '..')) throw new Error('INVALID_FILE_PATH');
    const root = roots.find(item => item.key === explicitRootKey);
    if (!root) throw new Error('FILE_ROOT_NOT_FOUND');
    if (root.shelfProjectId) {
      const exact = await tryOpenShelfFile(root, relPath);
      if (exact) return exact;
      const fallback = await openBareFallback(root, relPath, protectedPolicy);
      if (fallback.kind === 'found') return fallback.file;
      throw new Error('FILE_NOT_FOUND');
    }
    const rootReal = await realpath(root.dir).catch(() => null);
    if (!rootReal) throw new Error('FILE_ROOT_NOT_FOUND');
    const targetReal = await realpath(path.join(rootReal, ...relPath.split('/'))).catch(() => null);
    if (!targetReal) {
      const fallback = await openBareFallback(root, relPath, protectedPolicy);
      if (fallback.kind === 'found') return fallback.file;
      throw new Error('FILE_NOT_FOUND');
    }
    const relative = path.relative(rootReal, targetReal);
    if (!relative || !isRelativeWithin(relative)) throw new Error('INVALID_FILE_PATH');
    return openResolvedWorkspaceFile(root, relPath, rootReal, targetReal, protectedPolicy);
  }
  if (roots.length === 0) throw new Error('FILE_ROOT_NOT_FOUND');
  const sandboxFile = sandboxProjectFile(trimmedRaw, roots);
  if (sandboxFile) return openShelfFile(sandboxFile.root, sandboxFile.path);
  if (path.isAbsolute(trimmedRaw)) {
    if (roots.every(isOutputsRoot)) throw new Error('FILE_ROOT_NOT_FOUND');
    if (trimmedRaw.replace(/\\/g, '/').split('/').some(seg => seg === '..')) throw new Error('INVALID_FILE_PATH');
    const targetReal = await realpath(trimmedRaw).catch(() => null);
    if (!targetReal) {
      throw new Error(roots.some(root => isWithinRootLexical(root.dir, trimmedRaw)) ? 'FILE_NOT_FOUND' : 'INVALID_FILE_PATH');
    }
    for (const root of roots) {
      if (root.shelfProjectId) continue;
      const rootReal = await realpath(root.dir).catch(() => null);
      if (!rootReal) continue;
      const relative = path.relative(rootReal, targetReal);
      if (!relative || !isRelativeWithin(relative)) continue;
      return openResolvedWorkspaceFile(root, normalizeRelPath(relative), rootReal, targetReal, protectedPolicy);
    }
    throw new Error('INVALID_FILE_PATH');
  }
  const relPath = normalizeRelPath(trimmedRaw);
  if (!relPath || relPath.split('/').some(seg => seg === '..')) throw new Error('INVALID_FILE_PATH');
  const outputsLast = [...roots.filter(root => !isOutputsRoot(root)), ...roots.filter(isOutputsRoot)];
  for (const root of outputsLast) {
    if (root.shelfProjectId) {
      const found = await openShelfFile(root, relPath).catch(error => {
        if ((error as Error).message === 'FILE_NOT_FOUND') return null;
        throw error;
      });
      if (found) return found;
      continue;
    }
    const rootReal = await realpath(root.dir).catch(() => null);
    if (!rootReal) continue;
    const targetReal = await realpath(path.join(rootReal, ...relPath.split('/'))).catch(() => null);
    if (!targetReal) continue;
    const relative = path.relative(rootReal, targetReal);
    if (!relative || !isRelativeWithin(relative)) continue;
    if ((await lstat(targetReal).catch(() => null))?.isFile()) {
      return openResolvedWorkspaceFile(root, relPath, rootReal, targetReal, protectedPolicy);
    }
  }
  if (isBareVisibleFilename(relPath)) {
    for (const root of outputsLast) {
      const fallback = await openBareFallback(root, relPath, protectedPolicy);
      if (fallback.kind === 'found') return fallback.file;
      if (fallback.kind === 'ambiguous') break;
    }
  }
  throw new Error('FILE_NOT_FOUND');
}
