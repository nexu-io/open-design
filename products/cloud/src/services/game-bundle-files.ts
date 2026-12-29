import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { listShelfFiles, verifyShelfRevision, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { cloudDataDir, cloudDataKey } from '../../shared/cloud-data-dir.ts';
import { shelfGameMediaStores } from '../../gateway/cloud/shelf/game-media.ts';
import type { GamePublishBundleMode } from '../../gateway/game-publish-bundler.ts';
import { allocatePublishAssetPath, publishAssetExtension, REWRITABLE_TEXT_FILE, rewritePublishAssetRefs, runtimeUrlBase } from '../../gateway/publish-asset-refs.ts';
import { OPENPAAS_IGNORED_ENTRY_RE, OPENPAAS_PORT_PREFIX_RE } from '../../shared/game-sdk/openpaas-port.ts';
import { OPENPAAS_BRIDGE_SCRIPT_FILE } from '../../shared/game-sdk/openpaas-bridge.ts';
import { zip } from '../../scripts/zip.mjs';
import { CloudError } from '../contracts/errors.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import type { AssetLibraryService } from './asset-library-service.ts';
import { normalizeGamePlayAssetPath, resolveSafeDiskFile } from './game-play-service.ts';

export type GameFileLocation = { id: string; workspaceId: string; ownerUserId: string; shelfProjectId?: string | null };
type GameFile = { path: string; bytes: number };
type GameExportMedia = { assets: AssetLibraryService; appOrigin: string };
export type GameReleaseFiles = 'web' | 'playgama' | 'openpaas' | 'audit';
export const GAME_ZIP_LIMIT = 64 * 1024 * 1024;
const EXPORT_READ_CONCURRENCY = 8;
const EXPORT_CACHE_MAX_ENTRIES = 16;
const EXPORT_CACHE_MAX_ITEM_BYTES = 8 * 1024 * 1024;
const EXPORT_CACHE_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const EXPORT_CACHE_TTL_MS = 30_000;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }));
  return results;
}

export type GameExportResult = {
  data: Buffer;
  revision: string;
  etag: string;
};

type CachedGameExport = GameExportResult & {
  expiresAt: number;
};
const diskRevision = /^[a-f0-9]{64}$/;
const missing = () => new CloudError('NOT_FOUND', 'Game file or revision was not found.');
function checkSize(bytes: number, limit: number) {
  if (bytes > limit) throw new CloudError('QUOTA_EXCEEDED', `Game ZIP exports are limited to ${limit / (1024 * 1024)} MiB.`, { status: 413, applied: false });
}

export function isGameWebFile(name: string) {
  return !/^(?:trailer|design|exports|publish|wechat-minigame|openpaas-minigame|assets\/playtests|assets-raw)(?:\/|$)/i.test(name);
}

const zipEntryHeader = (name: string) => 76 + 2 * Buffer.byteLength(name);
function zipHeaders(files: GameFile[]) {
  if (files.length > 65535) throw new CloudError('QUOTA_EXCEEDED', 'Too many files for a ZIP export.', { status: 413 });
  return files.reduce((sum, file) => sum + zipEntryHeader(file.path), 22);
}

function requireGameEntry(files: GameFile[], scope: GameReleaseFiles) {
  // These channel exporters report missing or incompatible entry points in their own preflight.
  if (scope === 'openpaas' || scope === 'playgama') return;
  if (!files.some(file => file.path === 'index.html')) {
    throw new CloudError('INVALID_ARGUMENT', 'Add index.html to the game before sharing it.');
  }
}

function visible(name: string) {
  try { return normalizeGamePlayAssetPath(name) === name; }
  catch (error) { if (error instanceof CloudError) return false; throw error; }
}

async function diskFiles(root: string, directory = '', webOnly = false): Promise<GameFile[]> {
  const files: GameFile[] = [];
  async function visit(prefix: string) {
    const dir = path.join(root, prefix);
    if (!(await lstat(dir)).isDirectory()) throw missing();
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = path.posix.join(prefix, entry.name);
      if (!visible(name) || (webOnly && !isGameWebFile(name))) continue;
      if (entry.isDirectory()) await visit(name);
      if (entry.isFile()) files.push({ path: name, bytes: (await lstat(path.join(root, name))).size });
    }
  }
  try { await visit(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { if (directory) return []; throw missing(); } throw error; }
  return files.sort((a, b) => a.path < b.path ? -1 : 1);
}

export class GameBundleFiles {
  readonly dataDir: string;
  readonly shelf: ShelfClient | null;
  private readonly media?: GameExportMedia;
  private readonly gameMedia?: ReturnType<typeof shelfGameMediaStores>;
  private readonly exportCache = new Map<string, CachedGameExport>();
  private exportCacheBytes = 0;
  private readonly inflightExports = new Map<string, Promise<GameExportResult>>();
  constructor(dataDir: string, shelf: ShelfClient | null, media?: GameExportMedia) {
    this.dataDir = dataDir;
    this.shelf = shelf;
    this.media = media;
    if (shelf) this.gameMedia = shelfGameMediaStores(shelf);
  }

  private root(game: GameFileLocation, revision?: string) {
    const owner = { workspaceId: game.workspaceId, userId: game.ownerUserId };
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(game.id)) throw missing();
    if (!revision) return path.join(cloudDataDir(this.dataDir, owner), 'games', game.id);
    if (!diskRevision.test(revision)) throw missing();
    return path.join(cloudDataDir(path.join(this.dataDir, 'share-snapshots'), owner), game.id, revision);
  }

  async list(game: GameFileLocation, revision?: string, directory?: 'wechat-minigame', webOnly = false): Promise<GameFile[]> {
    if (game.shelfProjectId && this.shelf) {
      const files = await listShelfFiles(this.shelf, game.shelfProjectId, undefined, revision, directory);
      return files.filter(file => visible(file.path) && (!webOnly || isGameWebFile(file.path))).map(file => ({ path: file.path, bytes: file.size }));
    }
    return diskFiles(this.root(game, revision), directory, webOnly);
  }

  async listWithRevision(
    game: GameFileLocation,
    revision?: string,
    directory?: 'wechat-minigame',
    webOnly = false,
  ): Promise<{ files: GameFile[]; revision?: string }> {
    if (game.shelfProjectId && this.shelf) {
      const resolvedRevision = revision ?? (await this.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
      const files = await listShelfFiles(this.shelf, game.shelfProjectId, undefined, resolvedRevision, directory);
      return {
        files: files.filter(file => visible(file.path) && (!webOnly || isGameWebFile(file.path))).map(file => ({ path: file.path, bytes: file.size })),
        revision: resolvedRevision,
      };
    }
    return {
      files: await diskFiles(this.root(game, revision), directory, webOnly),
      ...(revision ? { revision } : {}),
    };
  }

  async read(game: GameFileLocation, name: string, revision?: string, maxBytes?: number, limit = GAME_ZIP_LIMIT) {
    const asset = normalizeGamePlayAssetPath(name);
    if (game.shelfProjectId && this.shelf) {
      const file = await this.shelf.read({ projectId: game.shelfProjectId, path: asset, revision });
      if (file.status !== 'ok') throw missing();
      verifyShelfRevision(revision, file.revision);
      if (maxBytes !== undefined) checkSize(limit - maxBytes + file.body.byteLength, limit);
      return Buffer.from(file.body);
    }
    const safe = await resolveSafeDiskFile(this.root(game, revision), asset);
    if (!safe) throw missing();
    if (maxBytes === undefined) return readFile(safe);
    // A draft can grow after inventory. Read at most one byte beyond the remaining ZIP budget.
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of createReadStream(safe, { end: maxBytes })) {
      size += chunk.length;
      checkSize(limit - maxBytes + size, limit);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }

  /** Read an allowlisted private game metadata file (never exposed to HTTP play routes). */
  async readPrivateMetadataFile(
    game: GameFileLocation,
    relativePath: 'game.json' | 'publish/ads-config.json',
    revision?: string,
    maxBytes = 256 * 1024,
  ): Promise<Buffer> {
    if (relativePath !== 'game.json' && relativePath !== 'publish/ads-config.json') {
      throw new CloudError('INVALID_PATH', 'Unsupported private metadata file.');
    }
    if (game.shelfProjectId && this.shelf) {
      const file = await this.shelf.read({ projectId: game.shelfProjectId, path: relativePath, revision });
      if (file.status !== 'ok') throw missing();
      verifyShelfRevision(revision, file.revision);
      if (file.body.byteLength > maxBytes) throw new CloudError('INVALID_ARGUMENT', 'Metadata file exceeds size limit.', { status: 413 });
      return Buffer.from(file.body);
    }
    const safe = await resolveSafeDiskFile(this.root(game, revision), relativePath);
    if (!safe) throw missing();
    const data = await readFile(safe);
    if (data.byteLength > maxBytes) throw new CloudError('INVALID_ARGUMENT', 'Metadata file exceeds size limit.', { status: 413 });
    return data;
  }

  /** Persist an allowlisted publish-side metadata file (publish/ads-config.json) on Shelf or disk. */
  async writePublishFile(game: GameFileLocation, relativePath: 'publish/ads-config.json', content: string, baseRevision?: string): Promise<void> {
    if (relativePath !== 'publish/ads-config.json') {
      throw new CloudError('INVALID_PATH', 'Unsupported publish metadata file.');
    }
    if (game.shelfProjectId && this.shelf) {
      const revision = baseRevision ?? (await this.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
      await this.shelf.commit({
        projectId: game.shelfProjectId,
        puts: [{ path: relativePath, body: content }],
        baseRevision: revision,
        requestId: `og-publish:${randomUUID()}`,
      });
      return;
    }
    const root = this.root(game);
    const target = path.join(root, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }

  /**
   * One playtest screenshot of a game, or null. With Shelf the cloud bridge copies every game's screenshots to the
   * game's media project as they are made (OPEND-6399); without it they are beside the working directory.
   */
  async playtestImage(game: GameFileLocation, filename: string): Promise<Buffer | null> {
    const owner = { workspaceId: game.workspaceId, userId: game.ownerUserId };
    if (this.gameMedia) return this.gameMedia(cloudDataKey(owner)).read(game.id, `playtests/${filename}`);
    const file = await resolveSafeDiskFile(path.join(cloudDataDir(this.dataDir, owner), '.diagnostics', 'playtests', game.id), filename);
    return file ? readFile(file) : null;
  }

  private async releaseFiles(game: GameFileLocation, revision: string | undefined, scope: GameReleaseFiles) {
    const files = await this.list(game, revision, undefined, scope === 'web' || scope === 'playgama');
    if (scope !== 'openpaas') return files;
    if (!files.some(file => file.path === 'openpaas-minigame/main.js')) return files.filter(file => isGameWebFile(file.path));
    return files.filter(file => {
      const relative = OPENPAAS_PORT_PREFIX_RE.exec(file.path)?.[1];
      if (!relative || /^publish(?:\/|$)/i.test(relative) || relative.toLowerCase() === OPENPAAS_BRIDGE_SCRIPT_FILE) return false;
      return relative.toLowerCase() === 'port-report.json' || !OPENPAAS_IGNORED_ENTRY_RE.test(relative);
    });
  }

  /** Hash the exact bytes copied into a staging directory, then atomically expose it by digest. */
  async inspect(game: GameFileLocation, freeze: boolean, scope: GameReleaseFiles = 'web', exportLimit?: number, pinnedRevision?: string) {
    let revision: string;
    let files: GameFile[];
    if (this.shelf && game.shelfProjectId) {
      revision = pinnedRevision || (await this.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
      files = await this.releaseFiles(game, revision, scope);
      if (freeze) requireGameEntry(files, scope);
    } else {
      files = await this.releaseFiles(game, undefined, scope);
      if (freeze) requireGameEntry(files, scope);
      let bytes = 0;
      if (exportLimit !== undefined) {
        bytes = zipHeaders(files);
        checkSize(bytes + files.reduce((sum, file) => sum + file.bytes, 0), exportLimit);
      }
      const parent = path.dirname(this.root(game, '0'.repeat(64)));
      if (freeze) await mkdir(parent, { recursive: true });
      const staging = freeze ? await mkdtemp(path.join(parent, '.snapshot-')) : null;
      const hash = createHash('sha256');
      try {
        for (const file of files) {
          const source = await resolveSafeDiskFile(this.root(game), file.path);
          if (!source) throw missing();
          const digest = createHash('sha256');
          file.bytes = 0;
          const hashBytes = (chunk: Buffer | string) => {
            digest.update(chunk);
            file.bytes += Buffer.byteLength(chunk);
          };
          if (staging) {
            const target = path.join(staging, file.path);
            await mkdir(path.dirname(target), { recursive: true });
            const reader = createReadStream(source);
            reader.on('data', chunk => {
              hashBytes(chunk);
              bytes += Buffer.byteLength(chunk);
              if (exportLimit !== undefined && bytes > exportLimit) {
                reader.destroy(new CloudError('QUOTA_EXCEEDED', 'Game files exceed the ZIP export budget.', { status: 413, applied: false }));
              }
            });
            await pipeline(reader, createWriteStream(target, { flags: 'wx' }));
          } else {
            for await (const chunk of createReadStream(source)) hashBytes(chunk);
          }
          hash.update(JSON.stringify([file.path, digest.digest('hex')]));
        }
        revision = hash.digest('hex');
        if (staging) {
          try { await rename(staging, this.root(game, revision)); }
          catch (error) {
            if (!['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          }
        }
      } finally {
        if (staging) await rm(staging, { recursive: true, force: true });
      }
    }
    return { revision, fileCount: files.length, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0) };
  }

  async entries(
    game: GameFileLocation,
    revision?: string,
    scope: GameReleaseFiles = 'web',
    limit = GAME_ZIP_LIMIT,
    prelistedFiles?: GameFile[],
  ) {
    if (!revision && this.shelf && game.shelfProjectId) {
      revision = (await this.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
    }
    const files = prelistedFiles ?? await this.releaseFiles(game, revision, scope);
    // Stored ZIP entries use two name fields and 76 bytes of headers, plus one archive footer.
    const headerBytes = zipHeaders(files);
    checkSize(headerBytes + files.reduce((sum, file) => sum + file.bytes, 0), limit);
    requireGameEntry(files, scope);
    // Read files with bounded concurrency (OPEND-6710) while preserving deterministic archive order,
    // strict size consistency (OPEND-6670), and early byte-budget enforcement.
    let runningBytes = headerBytes;
    const buffers = await mapWithConcurrency(files, EXPORT_READ_CONCURRENCY, async file => {
      const remainingBudget = Math.max(0, limit - runningBytes);
      const data = await this.read(game, file.path, revision, remainingBudget, limit);
      if (data.length !== file.bytes) throw new CloudError('STORAGE_ERROR', 'Game file size differs from the listed revision.');
      runningBytes += data.length;
      checkSize(runningBytes, limit);
      return data;
    });
    let bytes = headerBytes;
    const entries = files.map((file, index) => {
      const data = buffers[index];
      bytes += data.length;
      checkSize(bytes, limit);
      return { name: file.path, data };
    });
    return entries;
  }

  async exportEntries(
    auth: AuthContext,
    game: GameFileLocation,
    revision: string | undefined,
    scope: Exclude<GameReleaseFiles, 'audit'>,
    limit = GAME_ZIP_LIMIT,
    prelistedFiles?: GameFile[],
  ) {
    const entries = await this.entries(game, revision, scope, limit, prelistedFiles);
    const port = scope === 'openpaas' && entries.some(entry => entry.name === 'openpaas-minigame/main.js');
    if (port) for (const entry of entries) entry.name = entry.name.replace(OPENPAAS_PORT_PREFIX_RE, '$1');
    const paths = new Set(entries.map(entry => entry.name));
    const versions = new Map<string, string>();
    let total = entries.reduce((sum, entry) => sum + zipEntryHeader(entry.name) + entry.data.length, 22);

    const resolveAssetPath = async (assetId: string, versionId: string) => {
      const key = `${assetId}/${versionId}`;
      const bundled = versions.get(key);
      if (bundled) return bundled;
      if (!hasScope(auth, 'assets:read')) throw new CloudError('FORBIDDEN', 'Reading library media requires assets:read.');
      if (!this.media) throw new CloudError('SERVICE_UNAVAILABLE', 'Workspace library media is unavailable.');
      if (entries.length >= 65535) throw new CloudError('QUOTA_EXCEEDED', 'Too many files for a ZIP export.', { status: 413 });
      const { body, metadata } = await this.media.assets.openAssetVersionFile(auth, { assetId, versionId }, {
        allowTrash: false, moveToShelf: false, maxBytes: limit - total,
      });
      const name = allocatePublishAssetPath(assetId, versionId, publishAssetExtension(metadata.filename, metadata.mimeType), paths);
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of body) {
        size += chunk.length;
        checkSize(total + zipEntryHeader(name) + size, limit);
        chunks.push(chunk);
      }
      if (size !== metadata.sizeBytes) throw new CloudError('STORAGE_ERROR', 'Library media size differs from the pinned version.');
      total += zipEntryHeader(name) + size;
      checkSize(total, limit);
      entries.push({ name, data: Buffer.concat(chunks, size) });
      versions.set(key, name);
      return name;
    };

    for (const file of entries) {
      if (!REWRITABLE_TEXT_FILE.test(file.name) || (port && file.name === 'port-report.json')) continue;
      const before = file.data.toString('utf8');
      total -= file.data.length;
      const text = await rewritePublishAssetRefs(before, runtimeUrlBase(file.name, port ? 'main.js' : 'index.html'), {
        appOrigin: this.media?.appOrigin, resolveAssetPath, rejectOtherStudioRefs: true,
        modulePath: /\.(?:m?js|cjs)$/i.test(file.name) ? file.name : undefined,
        unresolved() { throw new CloudError('INVALID_ARGUMENT', `Unresolved Studio URL in ${file.name}. Use a pinned library version or a bundled game file.`); },
      });
      if (text !== before) file.data = Buffer.from(text);
      total += file.data.length;
      checkSize(total, limit);
    }
    return { entries, port, hasLibraryAssets: versions.size > 0 };
  }

  private getCachedExport(cacheKey: string): GameExportResult | undefined {
    const entry = this.exportCache.get(cacheKey);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.exportCache.delete(cacheKey);
      this.exportCacheBytes = Math.max(0, this.exportCacheBytes - entry.data.byteLength);
      return undefined;
    }
    // Refresh LRU recency.
    this.exportCache.delete(cacheKey);
    this.exportCache.set(cacheKey, entry);
    return { data: entry.data, revision: entry.revision, etag: entry.etag };
  }

  private setCachedExport(cacheKey: string, result: GameExportResult): void {
    const size = result.data.byteLength;
    if (size > EXPORT_CACHE_MAX_ITEM_BYTES) return;
    const prev = this.exportCache.get(cacheKey);
    if (prev) {
      this.exportCache.delete(cacheKey);
      this.exportCacheBytes = Math.max(0, this.exportCacheBytes - prev.data.byteLength);
    }
    this.exportCache.set(cacheKey, { ...result, expiresAt: Date.now() + EXPORT_CACHE_TTL_MS });
    this.exportCacheBytes += size;
    while (this.exportCache.size > EXPORT_CACHE_MAX_ENTRIES || this.exportCacheBytes > EXPORT_CACHE_MAX_TOTAL_BYTES) {
      const oldestKey = this.exportCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.exportCache.get(oldestKey);
      this.exportCache.delete(oldestKey);
      if (oldest) this.exportCacheBytes = Math.max(0, this.exportCacheBytes - oldest.data.byteLength);
    }
  }

  async exportWithMeta(
    auth: AuthContext,
    game: GameFileLocation,
    revision?: string,
    mode: GamePublishBundleMode = 'default',
    limit = GAME_ZIP_LIMIT,
  ): Promise<GameExportResult> {
    let resolvedRevision = revision;
    let effectiveReadRevision = revision;
    if (!resolvedRevision) {
      if (this.shelf && game.shelfProjectId) {
        resolvedRevision = (await this.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
        effectiveReadRevision = resolvedRevision;
      } else {
        // Freeze disk games before exporting so concurrent edits cannot skew reads (OPEND-6670).
        const inspected = await this.inspect(game, true, 'web', limit);
        resolvedRevision = inspected.revision;
        effectiveReadRevision = resolvedRevision;
      }
    }
    const assetsScopeKey = hasScope(auth, 'assets:read') ? 'assets' : 'no-assets';
    const requestKey = `${game.workspaceId}:${game.ownerUserId}:${game.id}:${resolvedRevision}:${mode}:${limit}:${assetsScopeKey}`;
    const inflight = this.inflightExports.get(requestKey);
    if (inflight) return inflight;

    const run = (async (): Promise<GameExportResult> => {
      // Validate file list & ZIP budget before serving from cache so budget/manifest changes fail fast without reading blobs.
      const listedFiles = await this.releaseFiles(game, effectiveReadRevision, 'web');
      checkSize(zipHeaders(listedFiles) + listedFiles.reduce((sum, file) => sum + file.bytes, 0), limit);
      requireGameEntry(listedFiles, 'web');
      const manifestHash = createHash('sha256')
        .update(JSON.stringify(listedFiles.map(file => [file.path, file.bytes])))
        .digest('hex')
        .slice(0, 16);
      const cacheKey = `${requestKey}:${manifestHash}`;
      const cached = this.getCachedExport(cacheKey);
      if (cached) return cached;

      const { entries, hasLibraryAssets } = await this.exportEntries(auth, game, effectiveReadRevision, 'web', limit, listedFiles);
      let data: Buffer;
      if (mode === 'default') {
        data = zip(entries);
      } else {
        const { optimizeGamePublishBundle } = await import('../../gateway/game-publish-bundler.ts');
        const optimized = await optimizeGamePublishBundle({
          entryPath: 'index.html', bundleMode: mode, maxBytes: limit,
          files: entries.map(({ name, data: fileData }) => ({ file: name, data: fileData })),
          originalFileCount: entries.length, originalBytes: entries.reduce((sum, entry) => sum + entry.data.length, 0),
        });
        if (optimized.advisories.some(message => message.startsWith('esbuild is unavailable'))) {
          throw new CloudError('SERVICE_UNAVAILABLE', 'The ES2017 compiler is unavailable.');
        }
        const files = optimized.files.map(({ file, data: fileData }) => ({ path: file, bytes: fileData.length }));
        checkSize(zipHeaders(files) + optimized.totalBytes, limit);
        data = zip(optimized.files.map(({ file, data: fileData }) => ({ name: file, data: fileData })));
      }
      const etag = `"${createHash('sha256').update(resolvedRevision).update(':').update(mode).update(':').update(data).digest('hex').slice(0, 24)}"`;
      const result: GameExportResult = { data, revision: resolvedRevision, etag };
      // Only cache self-contained bundles; games referencing workspace library assets must re-check library size/auth on each export.
      if (!hasLibraryAssets) this.setCachedExport(cacheKey, result);
      return result;
    })();

    this.inflightExports.set(requestKey, run);
    try {
      return await run;
    } finally {
      if (this.inflightExports.get(requestKey) === run) this.inflightExports.delete(requestKey);
    }
  }

  async export(auth: AuthContext, game: GameFileLocation, revision?: string, mode: GamePublishBundleMode = 'default', limit = GAME_ZIP_LIMIT) {
    return (await this.exportWithMeta(auth, game, revision, mode, limit)).data;
  }
}
