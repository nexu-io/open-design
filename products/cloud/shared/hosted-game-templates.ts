import { prismInternalOrigin } from './prism-publication.ts';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { lfsPointer } from './repository-template-catalog.ts';
import { readProjectZip } from './project-zip.ts';
import { boundedMediaBody, downloadVerifiedBytes, isTransientDownloadError, mediaDigest, mediaOrigin } from './repository-media.ts';
import { runtimeEnv } from './runtime-env.ts';

export const gameBundlePrefix = 'open-game/games/objects/';
export const maxGameBundleBytes = 150 * 1024 * 1024;
export const defaultLfsBatchUrl = 'https://github.com/nexu-io/opengame.git/info/lfs/objects/batch';
export const hostedHtmlOrigin = 'https://r.open-design.ai';
export type GameBundleFormat = 'zip' | 'html';
export type GameBundle = { sha256: string; bytes: number; format?: GameBundleFormat; url?: string };
export type GameDownloadIndex = { schemaVersion: 1; games: Record<string, GameBundle> };
export type HostedTemplateLoadPhase =
  | 'idle'
  | 'cached'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'ready'
  | 'failed';
export interface HostedTemplateLoadStatus {
  id: string;
  phase: HostedTemplateLoadPhase;
  downloadedBytes: number;
  totalBytes: number;
  bytesPerSec: number;
  attempt: number;
  cached: boolean;
  error?: string;
}
type GitRunner = (file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string; stderr: string }>;
export type HostedGameTemplatesOptions = {
  usePrismBundleIndex?: boolean;
  runGit?: GitRunner;
  fetcher?: typeof fetch;
  stallTimeoutMs?: number;
  retryBackoffsMs?: readonly number[];
};
type TemplatePointer = { relative: string; sha256: string; bytes: number };
type TemplateRegular = { relative: string; size: number; mtimeMs: number };
type LfsBatchItem = {
  oid: string;
  size: number;
  actions?: { download?: { href: string; header?: Record<string, string> } };
  error?: { code?: number; message?: string };
};

const defaultRunGit: GitRunner = promisify(execFile);
const sourceDownloads = new Map<string, Promise<string>>();
const lfsBatchChunkSize = 100;
const lfsDownloadConcurrency = 8;

function isLoopbackHost(hostname: string) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1';
}

function normalizeHttpLfsEndpoint(raw: string): string | null {
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return null; }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))) return null;
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  const clean = parsed.href.replace(/\/+$/, '');
  return clean.endsWith('/objects/batch') ? clean : `${clean}/objects/batch`;
}

export function lfsBatchUrlFromRemote(remote: string): string | null {
  const trimmed = remote.trim();
  if (!trimmed) return null;
  const scpMatch = /^[^@\s:/]+@([^:\s/]+):(.+)$/.exec(trimmed);
  if (scpMatch) {
    const [, host, repoPath] = scpMatch;
    const cleanPath = repoPath.replace(/^\/+|\/+$/g, '');
    if (!cleanPath) return null;
    const gitPath = cleanPath.endsWith('.git') ? cleanPath : `${cleanPath}.git`;
    return `https://${host}/${gitPath}/info/lfs/objects/batch`;
  }
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { return null; }
  if (parsed.protocol === 'ssh:') {
    const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!parsed.hostname || !cleanPath) return null;
    const gitPath = cleanPath.endsWith('.git') ? cleanPath : `${cleanPath}.git`;
    return `https://${parsed.hostname}/${gitPath}/info/lfs/objects/batch`;
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))) return null;
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath) return null;
  parsed.pathname = cleanPath.endsWith('.git') ? `${cleanPath}/info/lfs/objects/batch` : `${cleanPath}.git/info/lfs/objects/batch`;
  return parsed.href;
}

async function scanTemplateTree(root: string, prefix = '', pointers: TemplatePointer[] = [], regulars: TemplateRegular[] = []) {
  const directory = prefix ? path.join(root, prefix) : root;
  const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const file = path.join(root, relative);
    if (entry.isDirectory()) {
      await scanTemplateTree(root, relative, pointers, regulars);
    } else if (entry.isFile()) {
      const info = await lstat(file);
      const pointer = info.size >= 125 && info.size <= 1024 ? lfsPointer(await readFile(file)) : null;
      if (pointer) pointers.push({ relative, sha256: pointer.sha256, bytes: pointer.bytes });
      else regulars.push({ relative, size: info.size, mtimeMs: Math.trunc(info.mtimeMs) });
    }
  }
  return { pointers, regulars };
}

async function hasTemplatePointer(directory: string): Promise<boolean> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory() && await hasTemplatePointer(file)) return true;
    if (entry.isFile()) {
      const { size } = await lstat(file);
      if (size >= 125 && size <= 1024 && lfsPointer(await readFile(file))) return true;
    }
  }
  return false;
}

function sourceTreeDigest(id: string, pointers: TemplatePointer[], regulars: TemplateRegular[]) {
  const hash = createHash('sha256').update(id).update('\0');
  for (const pointer of pointers) hash.update('p\0').update(pointer.relative).update('\0').update(pointer.sha256).update('\0').update(String(pointer.bytes)).update('\n');
  for (const regular of regulars) hash.update('r\0').update(regular.relative).update('\0').update(String(regular.size)).update('\0').update(String(regular.mtimeMs)).update('\n');
  return hash.digest('hex');
}

async function resolveLfsBatchUrl(root: string, runGit: GitRunner): Promise<string | null> {
  const hasGitDir = await access(path.join(root, '.git')).then(() => true, () => false);
  if (!hasGitDir) return defaultLfsBatchUrl;
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  try {
    const { stdout } = await runGit('git', ['config', '--get', 'lfs.url'], { cwd: root, env });
    const configured = stdout.trim();
    if (configured) return normalizeHttpLfsEndpoint(configured);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultLfsBatchUrl;
  }
  try {
    const { stdout } = await runGit('git', ['remote', 'get-url', 'origin'], { cwd: root, env });
    return lfsBatchUrlFromRemote(stdout);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultLfsBatchUrl;
    return null;
  }
}

async function isCachedLfsObject(file: string, expectedBytes: number): Promise<boolean> {
  const info = await lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
  return Boolean(info?.isFile() && info.size === expectedBytes);
}

async function linkOrCopy(source: string, destination: string) {
  try {
    await link(source, destination);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (!['EXDEV', 'EPERM', 'ENOSYS', 'EMLINK', 'EACCES'].includes(code)) throw error;
    await copyFile(source, destination);
  }
}

async function downloadLfsObject(
  object: { oid: string; size: number },
  href: string,
  headers: Record<string, string> | undefined,
  allowLoopbackHttp: boolean,
  fetcher: typeof fetch,
): Promise<Buffer> {
  const parsed = new URL(href);
  assert(
    parsed.protocol === 'https:' || (allowLoopbackHttp && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)),
    `Rejected insecure Git LFS download URL: ${parsed.protocol}//${parsed.host}`,
  );
  const requestHeaders: Record<string, string> = {};
  if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') requestHeaders[key] = value;
    }
  }
  return downloadVerifiedBytes(href, {
    bytes: object.size,
    sha256: object.oid,
    headers: Object.keys(requestHeaders).length ? requestHeaders : undefined,
    fetcher,
    redirect: 'follow',
    credentials: 'omit',
  });
}

const retryableLfsBatchStatuses = new Set([429, 500, 502, 503, 504]);

async function postLfsBatch(
  batchUrl: string,
  chunk: { oid: string; size: number }[],
  fetcher: typeof fetch,
  retryBackoffsMs: readonly number[],
): Promise<{ objects?: LfsBatchItem[] }> {
  const maxAttempts = retryBackoffsMs.length + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetcher(batchUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.git-lfs+json',
          'Content-Type': 'application/vnd.git-lfs+json',
        },
        body: JSON.stringify({ operation: 'download', transfers: ['basic'], objects: chunk }),
        redirect: 'follow',
        credentials: 'omit',
        signal: AbortSignal.timeout(30_000),
      });
      if (retryableLfsBatchStatuses.has(response.status) && attempt < maxAttempts) {
        const backoffMs = retryBackoffsMs[attempt - 1] ?? 300;
        if (backoffMs > 0) await delay(backoffMs);
        continue;
      }
      assert.equal(response.status, 200, `Git LFS batch request returned HTTP ${response.status}`);
      return await response.json() as { objects?: LfsBatchItem[] };
    } catch (error) {
      if (attempt < maxAttempts && isTransientDownloadError(error)) {
        const backoffMs = retryBackoffsMs[attempt - 1] ?? 300;
        if (backoffMs > 0) await delay(backoffMs);
        continue;
      }
      throw error;
    }
  }
  throw new Error('Git LFS batch request failed');
}

async function fetchMissingLfsObjects(
  batchUrl: string,
  objectsDir: string,
  pointers: TemplatePointer[],
  fetcher: typeof fetch,
  retryBackoffsMs: readonly number[],
) {
  await mkdir(objectsDir, { recursive: true });
  const unique = new Map<string, number>();
  for (const pointer of pointers) {
    assert(/^[a-f0-9]{64}$/.test(pointer.sha256), 'Invalid Git LFS object hash');
    assert(Number.isSafeInteger(pointer.bytes) && pointer.bytes > 0 && pointer.bytes <= maxGameBundleBytes, 'Invalid Git LFS object length');
    const existing = unique.get(pointer.sha256);
    if (existing !== undefined) assert.equal(existing, pointer.bytes, 'Conflicting Git LFS object size');
    else unique.set(pointer.sha256, pointer.bytes);
  }
  const missing: { oid: string; size: number }[] = [];
  for (const [oid, size] of unique) {
    if (!await isCachedLfsObject(path.join(objectsDir, oid), size)) missing.push({ oid, size });
  }
  if (!missing.length) return;

  const batchOrigin = new URL(batchUrl);
  const allowLoopbackHttp = batchOrigin.protocol === 'http:' && isLoopbackHost(batchOrigin.hostname);
  const downloads: { oid: string; size: number; href: string; header?: Record<string, string> }[] = [];

  for (let offset = 0; offset < missing.length; offset += lfsBatchChunkSize) {
    const chunk = missing.slice(offset, offset + lfsBatchChunkSize);
    const payload = await postLfsBatch(batchUrl, chunk, fetcher, retryBackoffsMs);
    assert(Array.isArray(payload?.objects), 'Invalid Git LFS batch response');
    const byOid = new Map(payload.objects.map(item => [item.oid, item]));
    for (const wanted of chunk) {
      const item = byOid.get(wanted.oid);
      assert(item, `Git LFS batch response omitted ${wanted.oid}`);
      if (item.error) throw new Error(`Git LFS object ${wanted.oid} error ${item.error.code ?? ''}: ${item.error.message ?? 'unavailable'}`);
      const download = item.actions?.download;
      assert(download?.href, `Git LFS batch response missing download URL for ${wanted.oid}`);
      downloads.push({ oid: wanted.oid, size: wanted.size, href: download.href, header: download.header });
    }
  }

  let cursor = 0;
  const workerCount = Math.min(lfsDownloadConcurrency, downloads.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= downloads.length) return;
      const item = downloads[index];
      const target = path.join(objectsDir, item.oid);
      if (await isCachedLfsObject(target, item.size)) continue;
      const bytes = await downloadLfsObject(item, item.href, item.header, allowLoopbackHttp, fetcher);
      const temp = path.join(objectsDir, `.tmp-${item.oid}-${process.pid}-${randomBytes(4).toString('hex')}`);
      await writeFile(temp, bytes, { flag: 'wx' });
      try {
        await rename(temp, target);
      } catch (error) {
        if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '') || !await isCachedLfsObject(target, item.size)) {
          throw error;
        }
      } finally {
        await rm(temp, { force: true }).catch(() => undefined);
      }
    }
  }));
}

async function materializeLfsSourceCache(
  id: string,
  installed: string,
  cache: string,
  dest: string,
  pointers: TemplatePointer[],
  regulars: TemplateRegular[],
  batchUrl: string,
  fetcher: typeof fetch,
  retryBackoffsMs: readonly number[],
) {
  await mkdir(cache, { recursive: true });
  assert((await lstat(cache)).isDirectory(), 'Invalid game template cache');
  const existing = await lstat(dest).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (existing) { assert(existing.isDirectory(), 'Invalid cached game template'); return dest; }

  const objectsDir = path.join(cache, 'lfs-objects');
  await fetchMissingLfsObjects(batchUrl, objectsDir, pointers, fetcher, retryBackoffsMs);

  const sourceCacheRoot = path.dirname(dest);
  await mkdir(sourceCacheRoot, { recursive: true });
  const temp = await mkdtemp(path.join(sourceCacheRoot, `.download-${id}-`));
  try {
    for (const regular of regulars) {
      const target = path.join(temp, regular.relative);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(installed, regular.relative), target);
    }
    for (const pointer of pointers) {
      const target = path.join(temp, pointer.relative);
      await mkdir(path.dirname(target), { recursive: true });
      await linkOrCopy(path.join(objectsDir, pointer.sha256), target);
    }
    try {
      await rename(temp, dest);
    } catch (error) {
      if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '') || !(await lstat(dest)).isDirectory()) throw error;
    }
    return dest;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function hydrateSourceTemplate(
  id: string,
  directory: string,
  cache: string,
  runGit: GitRunner,
  fetcher: typeof fetch,
  retryBackoffsMs: readonly number[],
): Promise<string> {
  const { pointers, regulars } = await scanTemplateTree(directory);
  if (!pointers.length) return directory;
  assert(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(id) && path.basename(directory) === id, 'Invalid game template ID');

  const digest = sourceTreeDigest(id, pointers, regulars);
  const cachedDir = path.join(cache, 'lfs-source', `${id}-${digest.slice(0, 16)}`);
  const existingCache = await lstat(cachedDir).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
  if (existingCache?.isDirectory()) return cachedDir;

  const include = `--include=templates/games/${id}/**`;
  const root = path.resolve(directory, '../../..');
  let gitLfsError: unknown;
  const hasGitDir = await access(path.join(root, '.git')).then(() => true, () => false);
  if (hasGitDir) {
    try {
      await runGit('git', ['lfs', 'pull', include, '--exclude='], { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
      assert(!await hasTemplatePointer(directory), 'Git LFS left unresolved files');
      return directory;
    } catch (error) {
      gitLfsError = error;
    }
  }

  const batchUrl = await resolveLfsBatchUrl(root, runGit);
  if (batchUrl) {
    try {
      return await materializeLfsSourceCache(id, directory, cache, cachedDir, pointers, regulars, batchUrl, fetcher, retryBackoffsMs);
    } catch (httpError) {
      throw new Error(
        `Could not fetch ${id} via Git LFS or HTTPS fallback. Check network access, install Git LFS, or run git lfs pull "${include}" --exclude="" in the OpenGame checkout.`,
        { cause: httpError },
      );
    }
  }

  throw new Error(`Could not fetch ${id}. Install Git LFS and retry, or run git lfs pull "${include}" --exclude="" in the OpenGame checkout.`, { cause: gitLfsError });
}

type ResolvedIndex = { games: GameDownloadIndex['games']; prismIds: Set<string>; invalidIds: Set<string> };
type GameBundleSource = 'release' | 'prism-internal';

export function gameBundleUrl(hash: string, source: GameBundleSource = 'release') {
  assert(/^[a-f0-9]{64}$/.test(hash), 'Invalid game bundle hash');
  if (source === 'prism-internal') return `${prismInternalOrigin()}/files/${hash}`;
  return `${mediaOrigin}/${gameBundlePrefix}${hash}.zip`;
}

/** Validate a content-addressed public single-file HTML template URL bound to its SHA-256 hash. */
export function isHostedHtmlBundleUrl(rawUrl: unknown, hash: string): rawUrl is string {
  if (typeof rawUrl !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return false;
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return false; }
  return parsed.origin === hostedHtmlOrigin && parsed.pathname === `/files/${hash}` && !parsed.search && !parsed.hash;
}

export function resolveGameBundleUrl(bundle: GameBundle, source: GameBundleSource = 'release'): string {
  if (bundle.format === 'html') {
    const url = bundle.url ?? `${hostedHtmlOrigin}/files/${bundle.sha256}`;
    assert(isHostedHtmlBundleUrl(url, bundle.sha256), 'Invalid hosted HTML game URL');
    return url;
  }
  return gameBundleUrl(bundle.sha256, source);
}

function bundleCacheKey(id: string, bundle: GameBundle): string {
  return bundle.format === 'html' ? `${id}:${bundle.sha256}` : bundle.sha256;
}

function bundleCacheDir(cacheRoot: string, id: string, bundle: GameBundle): string {
  return bundle.format === 'html'
    ? path.join(cacheRoot, 'html', `${id}-${bundle.sha256.slice(0, 16)}`)
    : path.join(cacheRoot, bundle.sha256);
}

/** Hosted games pinned in game-downloads.json download immutable verified bundles on demand; local source games use the checkout directly. */
export class HostedGameTemplates {
  private index?: Promise<ResolvedIndex>;
  private indexWarning?: string;
  private pending = new Map<string, Promise<string>>();
  private sourceResolved = new Map<string, string>();
  private progressByHash = new Map<string, HostedTemplateLoadStatus>();
  private controllers = new Map<string, AbortController>();
  private generationByHash = new Map<string, number>();
  private manualAborts = new WeakSet<AbortController>();
  private readonly prismIndexPath?: string;
  private readonly indexPath: string;
  private readonly cache: string;
  private readonly runGit: GitRunner;
  private readonly fetcher?: typeof fetch;
  private readonly stallTimeoutMs: number;
  private readonly retryBackoffsMs: readonly number[];
  private sourceCheckout?: Promise<boolean>;
  constructor(indexPath: string, cache: string, options?: HostedGameTemplatesOptions) {
    this.prismIndexPath = options?.usePrismBundleIndex === false ? undefined : runtimeEnv.raw('prismBundleIndex');
    this.indexPath = indexPath;
    this.cache = cache;
    this.runGit = options?.runGit ?? defaultRunGit;
    this.fetcher = options?.fetcher;
    this.stallTimeoutMs = options?.stallTimeoutMs ?? 20_000;
    this.retryBackoffsMs = options?.retryBackoffsMs ?? [300, 800];
  }

  cachedDirectory(installed: string): string | undefined {
    return this.sourceResolved.get(installed);
  }

  invalidateCachedDirectory(installed: string): void {
    this.sourceResolved.delete(installed);
  }

  private async loadIndex(): Promise<ResolvedIndex> {
    const parseIndex = (text: string): GameDownloadIndex => {
      const index = JSON.parse(text) as GameDownloadIndex;
      assert(index.schemaVersion === 1 && index.games && typeof index.games === 'object' && !Array.isArray(index.games), 'Invalid game template index');
      return index;
    };
    let local: GameDownloadIndex = { schemaVersion: 1, games: {} };
    try { local = parseIndex(await readFile(this.indexPath, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const result: ResolvedIndex = { games: { ...local.games }, prismIds: new Set(), invalidIds: new Set() };
    if (!this.prismIndexPath) return result;
    try {
      const prism = parseIndex(await readFile(this.prismIndexPath, 'utf8'));
      for (const [id, bundle] of Object.entries(prism.games)) {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !bundle || !/^[a-f0-9]{64}$/.test(bundle.sha256)
          || !Number.isSafeInteger(bundle.bytes) || bundle.bytes <= 0 || bundle.bytes > maxGameBundleBytes) {
          result.invalidIds.add(id);
          continue;
        }
        result.games[id] = bundle;
        result.prismIds.add(id);
      }
      if (result.invalidIds.size) throw new Error('Invalid Prism game bundles: ' + [...result.invalidIds].join(', '));
      this.indexWarning = undefined;
    } catch (error) {
      // The mount may arrive or be repaired while Studio is running.
      this.index = undefined;
      const warning = (error as Error).message;
      if (this.indexWarning !== warning) console.warn('Prism bundle index:', warning);
      this.indexWarning = warning;
    }
    return result;
  }

  private async indexFor(id: string) {
    const index = await (this.index ??= this.loadIndex().catch(error => {
      this.index = undefined;
      throw error;
    }));
    if (index.invalidIds.has(id)) throw new Error('Invalid Prism game bundle: ' + id);
    return index;
  }

  async getStatus(id: string): Promise<HostedTemplateLoadStatus> {
    const { games } = await this.indexFor(id);
    if (!Object.hasOwn(games, id)) {
      return {
        id,
        phase: 'cached',
        downloadedBytes: 0,
        totalBytes: 0,
        bytesPerSec: 0,
        attempt: 0,
        cached: true,
      };
    }
    const bundle = games[id];
    const cacheKey = bundleCacheKey(id, bundle);
    const tracked = this.progressByHash.get(cacheKey);
    if (tracked) return { ...tracked, id };
    const dest = bundleCacheDir(this.cache, id, bundle);
    const existing = await lstat(dest).catch(() => undefined);
    if (existing?.isDirectory()) {
      return {
        id,
        phase: 'cached',
        downloadedBytes: bundle.bytes,
        totalBytes: bundle.bytes,
        bytesPerSec: 0,
        attempt: 0,
        cached: true,
      };
    }
    return {
      id,
      phase: 'idle',
      downloadedBytes: 0,
      totalBytes: bundle.bytes,
      bytesPerSec: 0,
      attempt: 0,
      cached: false,
    };
  }

  async resetDownload(id: string): Promise<boolean> {
    const { games } = await this.indexFor(id);
    if (!Object.hasOwn(games, id)) return false;
    const bundle = games[id];
    const cacheKey = bundleCacheKey(id, bundle);
    this.generationByHash.set(cacheKey, (this.generationByHash.get(cacheKey) ?? 0) + 1);
    const controller = this.controllers.get(cacheKey);
    if (controller) {
      this.manualAborts.add(controller);
      this.controllers.delete(cacheKey);
      controller.abort(new DOMException('Reset requested', 'AbortError'));
    }
    this.pending.delete(cacheKey);
    this.progressByHash.delete(cacheKey);
    return true;
  }

  async directory(id: string, installed: string) {
    const { games, prismIds } = await this.indexFor(id);
    if (!Object.hasOwn(games, id)) {
      this.sourceCheckout ??= access(path.join(path.dirname(installed), '.gitattributes')).then(() => true, error => {
        if (error.code === 'ENOENT') return false;
        throw error;
      });
      if (await this.sourceCheckout) {
        const key = `${this.cache}\0${installed}`;
        let ready = sourceDownloads.get(key);
        if (!ready) {
          ready = hydrateSourceTemplate(id, installed, this.cache, this.runGit, this.fetcher ?? globalThis.fetch, this.retryBackoffsMs).finally(() => sourceDownloads.delete(key));
          sourceDownloads.set(key, ready);
        }
        const resolved = await ready;
        if (resolved !== installed) this.sourceResolved.set(installed, resolved);
        else this.sourceResolved.delete(installed);
        return resolved;
      }
      return installed;
    }
    const bundle = games[id];
    const url = resolveGameBundleUrl(bundle, prismIds.has(id) ? 'prism-internal' : 'release');
    assert(Number.isSafeInteger(bundle.bytes) && bundle.bytes > 0 && bundle.bytes <= maxGameBundleBytes, 'Invalid game bundle length');
    const cacheKey = bundleCacheKey(id, bundle);
    let ready = this.pending.get(cacheKey);
    if (!ready) {
      const task = this.materialize(id, bundle, url, installed).finally(() => {
        if (this.pending.get(cacheKey) === task) {
          this.pending.delete(cacheKey);
        }
      });
      ready = task;
      this.pending.set(cacheKey, ready);
    }
    const resolved = await ready;
    this.sourceResolved.set(installed, resolved);
    return resolved;
  }

  private updateProgress(hash: string, status: HostedTemplateLoadStatus) {
    this.progressByHash.set(hash, status);
  }

  private async materialize(id: string, bundle: GameBundle, url: string, installed: string) {
    const cacheKey = bundleCacheKey(id, bundle);
    const generation = this.generationByHash.get(cacheKey) ?? 0;
    const isStale = () => (this.generationByHash.get(cacheKey) ?? 0) !== generation;
    await mkdir(this.cache, { recursive: true });
    assert((await lstat(this.cache)).isDirectory(), 'Invalid game template cache');
    const dest = bundleCacheDir(this.cache, id, bundle);
    await mkdir(path.dirname(dest), { recursive: true });
    const existing = await lstat(dest).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (existing) {
      assert(existing.isDirectory(), 'Invalid cached game template');
      if (!isStale()) {
        this.updateProgress(cacheKey, {
          id,
          phase: 'cached',
          downloadedBytes: bundle.bytes,
          totalBytes: bundle.bytes,
          bytesPerSec: 0,
          attempt: 0,
          cached: true,
        });
      }
      return dest;
    }

    const maxAttempts = this.retryBackoffsMs.length + 1;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (isStale()) {
        throw new Error(`Download reset for ${id}.`);
      }
      const controller = new AbortController();
      this.controllers.set(cacheKey, controller);
      const totalTimer = globalThis.setTimeout(() => {
        const timeoutErr = new Error(`Download timed out for ${id}`);
        timeoutErr.name = 'TimeoutError';
        controller.abort(timeoutErr);
      }, 120_000);
      const temp = await mkdtemp(path.join(path.dirname(dest), '.download-'));
      let sampleTime = Date.now();
      let sampleBytes = 0;
      let bytesPerSec = 0;

      if (!isStale()) {
        this.updateProgress(cacheKey, {
          id,
          phase: 'downloading',
          downloadedBytes: 0,
          totalBytes: bundle.bytes,
          bytesPerSec: 0,
          attempt,
          cached: false,
        });
      }

      try {
        const fetcher = this.fetcher ?? globalThis.fetch;
        const response = await fetcher(url, {
          redirect: 'error',
          credentials: 'omit',
          signal: controller.signal,
        });
        const bytes = await boundedMediaBody(response, bundle.bytes, {
          signal: controller.signal,
          stallTimeoutMs: this.stallTimeoutMs,
          onProgress: (downloadedBytes, totalBytes) => {
            if (isStale() || this.manualAborts.has(controller)) return;
            const now = Date.now();
            const elapsedMs = now - sampleTime;
            if (elapsedMs >= 250) {
              const instant = ((downloadedBytes - sampleBytes) * 1000) / elapsedMs;
              bytesPerSec = bytesPerSec > 0 ? Math.round(bytesPerSec * 0.55 + instant * 0.45) : Math.round(instant);
              sampleTime = now;
              sampleBytes = downloadedBytes;
            }
            this.updateProgress(cacheKey, {
              id,
              phase: 'downloading',
              downloadedBytes,
              totalBytes,
              bytesPerSec,
              attempt,
              cached: false,
            });
          },
        });
        if (isStale()) {
          throw new Error(`Download reset for ${id}.`);
        }

        this.updateProgress(cacheKey, {
          id,
          phase: 'verifying',
          downloadedBytes: bundle.bytes,
          totalBytes: bundle.bytes,
          bytesPerSec,
          attempt,
          cached: false,
        });
        assert(bytes.length === bundle.bytes && mediaDigest(bytes) === bundle.sha256, 'Downloaded game template failed integrity verification');
        let files: Map<string, Buffer>;
        if (bundle.format === 'html') {
          const cardPath = path.join(installed, 'game.json');
          const cardBytes = await readFile(cardPath);
          const card = JSON.parse(cardBytes.toString('utf8'));
          assert(card?.id === id, 'Invalid hosted HTML template card');
          files = new Map<string, Buffer>([
            ['game.json', cardBytes],
            ['index.html', bytes],
          ]);
        } else {
          files = readProjectZip(bytes);
          assert(JSON.parse(files.get('game.json')?.toString() ?? 'null')?.id === id && files.has('index.html'), 'Invalid game template contents');
        }
        if (isStale()) {
          throw new Error(`Download reset for ${id}.`);
        }

        this.updateProgress(cacheKey, {
          id,
          phase: 'extracting',
          downloadedBytes: bundle.bytes,
          totalBytes: bundle.bytes,
          bytesPerSec,
          attempt,
          cached: false,
        });
        const totalEntries = Math.max(1, files.size);
        let written = 0;
        for (const [name, data] of files) {
          if (isStale()) {
            throw new Error(`Download reset for ${id}.`);
          }
          const target = path.join(temp, name);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, data, { flag: 'wx' });
          written += 1;
          if ((written % 12 === 0 || written === totalEntries) && !isStale()) {
            this.updateProgress(cacheKey, {
              id,
              phase: 'extracting',
              downloadedBytes: bundle.bytes,
              totalBytes: bundle.bytes,
              bytesPerSec,
              attempt,
              cached: false,
            });
          }
        }
        try { await rename(temp, dest); } catch (error) {
          if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '') || !(await lstat(dest)).isDirectory()) throw error;
        }
        if (!isStale()) {
          this.updateProgress(cacheKey, {
            id,
            phase: 'ready',
            downloadedBytes: bundle.bytes,
            totalBytes: bundle.bytes,
            bytesPerSec,
            attempt,
            cached: true,
          });
        }
        return dest;
      } catch (error) {
        lastError = error;
        if (isStale() || this.manualAborts.has(controller)) {
          throw new Error(`Download reset for ${id}.`, { cause: error });
        }
        if (attempt < maxAttempts && isTransientDownloadError(error)) {
          const backoffMs = this.retryBackoffsMs[attempt - 1] ?? 500;
          if (backoffMs > 0) await delay(backoffMs);
          if (isStale()) {
            throw new Error(`Download reset for ${id}.`, { cause: error });
          }
          continue;
        }
        const message = `Could not download game template ${id}. Check the connection and retry.`;
        if (!isStale() && this.controllers.get(cacheKey) === controller) {
          this.updateProgress(cacheKey, {
            id,
            phase: 'failed',
            downloadedBytes: 0,
            totalBytes: bundle.bytes,
            bytesPerSec: 0,
            attempt,
            cached: false,
            error: message,
          });
        }
        throw new Error(message, { cause: error });
      } finally {
        globalThis.clearTimeout(totalTimer);
        if (this.controllers.get(cacheKey) === controller) {
          this.controllers.delete(cacheKey);
        }
        await rm(temp, { recursive: true, force: true });
      }
    }
    throw new Error(`Could not download game template ${id}. Check the connection and retry.`, { cause: lastError });
  }
}
