import { readGameAdsManifest } from '../../shared/game-sdk/schema.ts';
import { injectGameAdsMockHtml } from '../../shared/game-sdk/preview-mock-script.ts';
import { EDGE_NO_STORE_HEADERS } from '../../shared/http-header.ts';
import { createHash } from 'node:crypto';
import { access, lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import {
  DEFAULT_GAME_PREVIEW_TOKEN_TTL_SEC,
  signGamePreviewToken,
  verifyGamePreviewToken,
  type GamePreviewTokenPayload,
} from '../auth/game-preview-token.ts';
import {
  injectCocosChunkGuardHtml,
  injectCocosStartupHtml,
} from '../../shared/cocos-preview.ts';
import { compareGameCatalogOrder, isListedGameTemplate, type GameCard, type GameCatalogIssue } from '../../shared/game-contract.ts';
import { gameCardUrls, templateGalleryCard } from '../../shared/game-gallery.ts';
import { buildGamePlayCsp, normalizeTemplateFrameAncestors } from '../infra/game-play-csp.ts';
import { HostedGameTemplates } from '../../shared/hosted-game-templates.ts';
import { activePrismGameIds, cloudPrismGameCacheDir, getPrismGameRelease, unpreparedPrismCard, withPinnedPrismGame } from '../../shared/prism-game-templates.ts';
import {
  activeCloudPrismGameIds,
  getCloudPrismGameCard,
  getCloudPrismGameRelease,
  isPrismGameObjectStoreEnabled,
  readCloudPrismGameFile,
} from '../../shared/prism-game-cloud-store.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { singleByteRange } from '../infra/byte-range.ts';
import {
  injectAudioGuardHtml,
  injectGameAudioBridgeHtml,
  injectPreviewBridgeHtml,
  injectViewportGuardHtml,
  isValidPreviewBridgeToken,
} from '../../shared/preview-bridge.ts';
import {
  canReadGameDraft,
  type GameDraftVisibilityPolicy,
  type GameLoadStatusSnapshot,
  type GamePlayContentSource,
  type GamePlayEntryResolution,
  type GamePlayKind,
  type GamePlayResolvedFile,
  type GameProjectReadPort,
  type GameShareSnapshotPort,
} from './game-ports.ts';

// Re-exported so existing consumers keep importing the chunk guard from this service.
export { injectCocosChunkGuardHtml };

const DEFAULT_TEMPLATES_ROOT = fileURLToPath(new URL('../../templates/games/', import.meta.url));
const DEFAULT_HOSTED_TEMPLATE_CACHE_DIR = path.join(tmpdir(), 'openmotion-game-template-cache');
const VALID_GAME_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/;
const PUBLIC_TEMPLATE_ASSET_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
const PUBLIC_TEMPLATE_ASSET_TTL_MS = 5 * 60_000;
const MAX_PUBLIC_TEMPLATE_ASSET_ENTRY_BYTES = 512 * 1024;
const MAX_PUBLIC_TEMPLATE_ASSET_CACHE_BYTES = 16 * 1024 * 1024;

export interface ResolvedGameTemplateRoot {
  readonly dir: string;
  readonly fromPrism: boolean;
  readonly cloudObjectStore?: boolean;
  readonly prismEnv?: string;
  readonly publicationId?: string;
  readonly gameIds?: ReadonlySet<string>;
  readonly cards?: ReadonlyMap<string, GameCard>;
  readonly inspectPin?: (id: string, pin: string) => Promise<GameCard | undefined>;
  readonly issues?: GameCatalogIssue[];
}

type ResolveGameTemplateRoot = (selection?: { gameId: string; publicationId: string }) => Promise<ResolvedGameTemplateRoot>;

/**
 * Resolve the active built-in/Prism template directory matching `game-projects.ts`:
 * - Uses `APP_PRISM_TEMPLATE_DIR` when explicitly pinned.
 * - Uses `getPrismGameRelease(APP_PRISM_ENV, APP_PRISM_CACHE_DIR)` when Prism delivery is enabled,
 *   rotating automatically whenever a new Prism publication lands.
 * - Uses `templates/games/` when Prism is disabled.
 */
export function createGameTemplateRootResolver(options?: {
  fallbackRoot?: string;
  prismTemplateDir?: string | null;
  prismEnv?: string | null;
  prismCacheDir?: string | null;
}): ResolveGameTemplateRoot {
  const fallbackRoot = options?.fallbackRoot ?? DEFAULT_TEMPLATES_ROOT;
  const overrideDir =
    options?.prismTemplateDir !== undefined
      ? options.prismTemplateDir
      : runtimeEnv.get('prismTemplateDir');
  const trimmedOverride = overrideDir?.trim() || '';
  const effectiveBase = trimmedOverride || fallbackRoot;
  const prismEnv =
    options?.prismEnv !== undefined
      ? options.prismEnv?.trim() || ''
      : trimmedOverride
        ? ''
        : (runtimeEnv.raw('prismEnv')?.trim() ?? '');
  const prismCacheDir = cloudPrismGameCacheDir(options?.prismCacheDir);

  return async selection => {
    if (prismEnv && isPrismGameObjectStoreEnabled()) {
      if (selection) {
        const card = await getCloudPrismGameCard(prismEnv, selection.gameId, selection.publicationId, false);
        if (!card) throw new CloudError('NOT_FOUND', 'Template publication is unavailable', { status: 404, applied: false });
        return { dir: '', fromPrism: true, cloudObjectStore: true, prismEnv, publicationId: selection.publicationId };
      }
      try {
        const release = await getCloudPrismGameRelease(prismEnv);
        const gameIds = await activeCloudPrismGameIds(prismEnv, release);
        const issues = release.issues.length ? [{ id: 'templates', message: 'Some published game templates are unavailable.' }] : undefined;
        return {
          dir: '',
          fromPrism: true,
          cloudObjectStore: true,
          prismEnv,
          publicationId: release.publicationId,
          gameIds,
          cards: release.cards,
          inspectPin: (id, pin) => getCloudPrismGameCard(prismEnv, id, pin, false),
          issues,
        };
      } catch {
        return { dir: '', fromPrism: true, cloudObjectStore: true, prismEnv, gameIds: new Set(), issues: [{ id: 'templates', message: 'The published game catalog is unavailable.' }] };
      }
    }
    if (selection) {
      const dir = prismEnv && await withPinnedPrismGame(
        prismEnv, prismCacheDir, selection.gameId, selection.publicationId, async gameDir => path.dirname(gameDir), false, true,
      );
      if (!dir) throw new CloudError('NOT_FOUND', 'Template publication is unavailable', { status: 404, applied: false });
      return { dir, fromPrism: true, publicationId: selection.publicationId };
    }
    if (!prismEnv) {
      return { dir: effectiveBase, fromPrism: false };
    }
    try {
      const release = await getPrismGameRelease(prismEnv, prismCacheDir, true);
      const gameIds = await activePrismGameIds(release, prismCacheDir);
      const issues = release.issues.length ? [{ id: 'templates', message: 'Some published game templates are unavailable.' }] : undefined;
      return { dir: release.templates, fromPrism: true, publicationId: release.publicationId, gameIds, cards: release.cards, inspectPin: (id, pin) => unpreparedPrismCard(prismEnv, prismCacheDir, id, pin), issues };
    } catch {
      return { dir: prismCacheDir, fromPrism: true, gameIds: new Set(), issues: [{ id: 'templates', message: 'The published game catalog is unavailable.' }] };
    }
  };
}
const GIT_LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1\n';

function isGitLfsPointer(data: Buffer): boolean {
  return data.byteLength < 512 && data.toString('utf8').startsWith(GIT_LFS_POINTER_PREFIX);
}
const GAME_MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.glsl': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
};

export function gameMimeForPath(filePath: string): string {
  const ext = path.posix.extname(filePath).toLowerCase();
  return GAME_MIME_TYPES[ext] ?? 'application/octet-stream';
}

export function normalizeGameId(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new CloudError('INVALID_ARGUMENT', 'gameId must be a string', { status: 400, applied: false });
  }
  const trimmed = raw.trim();
  if (!trimmed || !VALID_GAME_ID_RE.test(trimmed)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid game id', { status: 400, applied: false });
  }
  return trimmed;
}

/**
 * Strictly validate and normalize a relative asset path inside a game bundle.
 * Rejects traversal (`..`), absolute paths, backslashes, hidden/dot segments, drive prefixes, and control chars.
 */
export function normalizeGamePlayAssetPath(raw: string): string {
  if (!raw || raw === '/') return 'index.html';
  const stripped = raw.replace(/^\/+/, '');
  if (!stripped) return 'index.html';
  if (
    stripped.length > 240 ||
    /[\\\x00-\x1f]/.test(stripped) ||
    stripped.includes(':')
  ) {
    throw new CloudError('INVALID_PATH', 'Unsafe game asset path', { status: 400, applied: false });
  }
  const segments = stripped.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.startsWith('.')) {
      throw new CloudError('INVALID_PATH', 'Game asset path contains traversal or forbidden segment', {
        status: 400,
        applied: false,
      });
    }
  }
  const normalized = segments.join('/');
  const lower = normalized.toLowerCase();
  if (lower === 'game.json' || lower === 'trailer/job.json') {
    throw new CloudError('NOT_FOUND', 'Private game metadata cannot be served', {
      status: 404,
      applied: false,
    });
  }
  if (/^publish(?:\/|$)/i.test(normalized)) {
    throw new CloudError('INVALID_PATH', 'Publish metadata files cannot be served', {
      status: 403,
      applied: false,
    });
  }
  return normalized;
}

function sanitizeRevisionToken(raw: string | undefined | null): string {
  if (!raw) return 'v1';
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_.:-]/g, '-')
    .replace(/^[^a-zA-Z0-9]+/, '')
    .slice(0, 96);
  return cleaned || 'v1';
}

export async function resolveSafeDiskFile(rootDir: string, relativePath: string): Promise<string | null> {
  try {
    const rootInfo = await lstat(rootDir);
    if (rootInfo.isSymbolicLink()) {
      throw new CloudError('INVALID_PATH', 'Symlinks are not permitted inside game bundles', {
        status: 400,
        applied: false,
      });
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }

  const parts = relativePath.split('/');
  let current = rootDir;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw new CloudError('INVALID_PATH', 'Symlinks are not permitted inside game bundles', {
          status: 400,
          applied: false,
        });
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw error;
    }
  }
  let realRoot: string;
  let realTarget: string;
  try {
    realRoot = await realpath(rootDir);
    realTarget = await realpath(current);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    throw new CloudError('INVALID_PATH', 'Game asset path escapes bundle root', {
      status: 400,
      applied: false,
    });
  }
  const finalStat = await lstat(realTarget);
  if (!finalStat.isFile()) return null;
  return realTarget;
}

function normalizeEtagForWeakCompare(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('W/') || trimmed.startsWith('w/') ? trimmed.slice(2).trim() : trimmed;
}

function matchesIfNoneMatch(header: string | null | undefined, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;
  const expected = normalizeEtagForWeakCompare(etag);
  return trimmed
    .split(',')
    .some((candidate) => normalizeEtagForWeakCompare(candidate) === expected);
}

/**
 * Self-contained template play source reading built-in/Prism-published templates and
 * materializing hosted R2 bundles / Git LFS assets on demand via `HostedGameTemplates`.
 */
export class BuiltinTemplateGameSource implements GamePlayContentSource {
  readonly kind = 'template' as const;
  private readonly templatesRoot: string;
  private readonly resolveTemplatesRoot: ResolveGameTemplateRoot;
  private readonly hosted: HostedGameTemplates | null;
  private publicationCards?: { id: string; cards: Map<string, Promise<GameCard | null>> };

  constructor(options?: {
    templatesRoot?: string;
    resolveTemplatesRoot?: ResolveGameTemplateRoot;
    cacheDir?: string | null;
    manifestPath?: string;
    usePrismBundleIndex?: boolean;
  }) {
    this.templatesRoot = options?.templatesRoot ?? DEFAULT_TEMPLATES_ROOT;
    this.resolveTemplatesRoot =
      options?.resolveTemplatesRoot ?? (async () => ({ dir: this.templatesRoot, fromPrism: false }));
    const manifestPath =
      options?.manifestPath ?? path.join(this.templatesRoot, '..', 'game-downloads.json');
    const cacheDir =
      options?.cacheDir === undefined ? DEFAULT_HOSTED_TEMPLATE_CACHE_DIR : options.cacheDir;
    const prismTemplateDirOverride = runtimeEnv.get('prismTemplateDir')?.trim() || '';
    const prismEnvActive = Boolean(!prismTemplateDirOverride && runtimeEnv.raw('prismEnv')?.trim());
    const usePrismBundleIndex = options?.usePrismBundleIndex ?? !prismEnvActive;
    this.hosted = cacheDir
      ? new HostedGameTemplates(manifestPath, cacheDir, { usePrismBundleIndex })
      : null;
  }

  private async readTemplateMeta(gameId: string, publicationId?: string, selectedRoot?: ResolvedGameTemplateRoot) {
    if (!VALID_GAME_ID_RE.test(gameId) || !isListedGameTemplate(gameId.toLowerCase())) return null;
    let root = selectedRoot ?? await this.resolveTemplatesRoot(publicationId === undefined ? undefined : { gameId, publicationId });
    if (publicationId !== undefined && root.publicationId !== publicationId) return null;
    if (root.gameIds && !root.gameIds.has(gameId)) return null;
    if (root.cards && root.publicationId) root = await this.resolveTemplatesRoot({ gameId, publicationId: root.publicationId });
    const dir = path.join(root.dir, gameId);
    try {
      const metaFile = await resolveSafeDiskFile(dir, 'game.json');
      if (!metaFile) return null;
      const meta: GameCard = JSON.parse(await readFile(metaFile, 'utf8'));
      // Legacy template bundles omit status. The selected template directory establishes their source.
      if (meta.id !== gameId || (meta.status !== undefined && meta.status !== 'published')) return null;
      return { ...meta, status: 'published' as const, dir, fromPrism: root.fromPrism, publicationId: root.publicationId };
    } catch {
      return null;
    }
  }

  async getCard(gameId: string, publicationId?: string, root?: ResolvedGameTemplateRoot, playDetails = false): Promise<GameCard | null> {
    if (!root && !playDetails) {
      root = await this.resolveTemplatesRoot();
      if (publicationId && root.inspectPin) {
        const card = await root.inspectPin(gameId, publicationId);
        if (card) return card;
        root = undefined;
      }
    }
    if (playDetails) {
      const effectiveRoot = root ?? await this.resolveTemplatesRoot(publicationId ? { gameId, publicationId } : undefined);
      if (effectiveRoot.cloudObjectStore && effectiveRoot.prismEnv) {
        return (await getCloudPrismGameCard(
          effectiveRoot.prismEnv,
          gameId,
          publicationId ?? effectiveRoot.publicationId,
          true,
        )) ?? null;
      }
      root = effectiveRoot;
    }
    if (root?.cards && (!publicationId || publicationId === root.publicationId)) {
      return root.gameIds?.has(gameId) ? root.cards.get(gameId) ?? null : null;
    }
    if (root?.cloudObjectStore && root.prismEnv) {
      return (await getCloudPrismGameCard(root.prismEnv, gameId, publicationId ?? root.publicationId, playDetails)) ?? null;
    }
    const record = await this.readTemplateMeta(gameId, publicationId, publicationId && publicationId !== root?.publicationId ? undefined : root);
    if (!record) return null;
    const urls = gameCardUrls(gameId, '/motion-api', record.cover, normalizeGamePlayAssetPath, record.publicationId);
    return templateGalleryCard(record, gameId, urls, record.publicationId);
  }

  async catalog() {
    const root = await this.resolveTemplatesRoot();
    const ids = root.gameIds ?? (await readdir(root.dir, { withFileTypes: true }))
      .filter(entry => entry.isDirectory()).map(entry => entry.name);
    if (root.publicationId && this.publicationCards?.id !== root.publicationId) {
      this.publicationCards = { id: root.publicationId, cards: new Map() };
    }
    // Cache immutable cards, but select IDs from the active visibility index on every request.
    const cache = root.publicationId ? this.publicationCards?.cards : undefined;
    const cards = await Promise.all(Array.from(ids, id => {
      const cached = cache?.get(id);
      if (cached) return cached;
      const card = this.getCard(id, root.publicationId, root);
      cache?.set(id, card);
      void card.then(value => { if (!value) cache?.delete(id); }, () => cache?.delete(id));
      return card;
    }));
    const games = cards.filter((card): card is GameCard => card !== null).sort(compareGameCatalogOrder);
    return { games, publicationId: root.publicationId, templateSource: root.fromPrism ? 'prism' as const : undefined, issues: root.issues };
  }

  async resolveEntry(gameId: string, options?: { templatePublicationId?: string }): Promise<GamePlayEntryResolution | null> {
    const meta = await this.getCard(gameId, options?.templatePublicationId);
    if (!meta) return null;
    return {
      id: gameId,
      kind: 'template',
      revision: meta.templatePublicationId ?? sanitizeRevisionToken(meta.updatedAt ?? 'builtin-v1'),
      templatePublicationId: meta.templatePublicationId,
      title: meta.title,
      multiplayer: Boolean(meta.multiplayer),
      playableAd: Boolean(meta.playableAd),
      ads: readGameAdsManifest(meta) ?? undefined,
    };
  }

  private async readFromDir(
    dir: string,
    relativePath: string,
    revision: string,
  ): Promise<GamePlayResolvedFile | null> {
    const safePath = await resolveSafeDiskFile(dir, relativePath);
    if (!safePath) return null;
    const data = await readFile(safePath);
    const etag = `"${createHash('sha256').update(data).digest('hex').slice(0, 16)}"`;
    return {
      path: relativePath,
      data,
      mime: gameMimeForPath(relativePath),
      etag,
      revision,
    };
  }

  async readFile(gameId: string, relativePath: string, options?: { templatePublicationId?: string }): Promise<GamePlayResolvedFile | null> {
    if (!VALID_GAME_ID_RE.test(gameId) || !isListedGameTemplate(gameId.toLowerCase())) return null;
    const activeRoot = await this.resolveTemplatesRoot(
      options?.templatePublicationId ? { gameId, publicationId: options.templatePublicationId } : undefined,
    );
    if (activeRoot.cloudObjectStore && activeRoot.prismEnv) {
      const file = await readCloudPrismGameFile(
        activeRoot.prismEnv,
        gameId,
        options?.templatePublicationId ?? activeRoot.publicationId,
        relativePath,
      );
      if (!file || isGitLfsPointer(file.data)) return null;
      return {
        path: file.path,
        data: file.data,
        mime: file.mime,
        etag: file.etag,
        revision: file.revision,
      };
    }

    const meta = await this.readTemplateMeta(gameId, options?.templatePublicationId, activeRoot);
    if (!meta) return null;

    const revision = meta.publicationId ?? sanitizeRevisionToken(meta.updatedAt ?? 'builtin-v1');

    // Prism-materialized releases unpack complete game directories on disk; serve directly without R2 manifest lookup.
    if (meta.fromPrism) {
      const prismFile = await this.readFromDir(meta.dir, relativePath, revision);
      if (prismFile && !isGitLfsPointer(prismFile.data)) {
        return prismFile;
      }
      return null;
    }

    let alreadyCheckedValidCache = false;
    if (this.hosted) {
      // Entry requests materialize hosted R2 bundles and hydrate Git LFS templates on demand.
      if (relativePath === 'index.html') {
        const hostedDir = await this.hosted.directory(gameId, meta.dir);
        const entryFile = await this.readFromDir(hostedDir, relativePath, revision);
        if (entryFile) {
          if (isGitLfsPointer(entryFile.data)) {
            throw new CloudError('SERVICE_UNAVAILABLE', `Missing Git LFS asset for ${gameId}/${relativePath}`, {
              status: 503,
              applied: false,
            });
          }
          return entryFile;
        }
        alreadyCheckedValidCache = true;
      } else {
        // Fast path for subresources once the bundle has already been materialized.
        const cachedDir = this.hosted.cachedDirectory(meta.dir);
        if (cachedDir) {
          const fromCached = await this.readFromDir(cachedDir, relativePath, revision);
          if (fromCached) {
            if (isGitLfsPointer(fromCached.data)) {
              throw new CloudError('SERVICE_UNAVAILABLE', `Missing Git LFS asset for ${gameId}/${relativePath}`, {
                status: 503,
                applied: false,
              });
            }
            return fromCached;
          }
          const cacheExists = await access(cachedDir).then(() => true, () => false);
          if (cacheExists) {
            alreadyCheckedValidCache = true;
          } else {
            this.hosted.invalidateCachedDirectory(meta.dir);
          }
        }
      }
    }

    // Direct template directory lookup (serves lightweight local assets such as `cover.webp`
    // without triggering a hosted zip download, and serves non-LFS local template files).
    const localFile = await this.readFromDir(meta.dir, relativePath, revision);
    if (localFile && !isGitLfsPointer(localFile.data)) {
      return localFile;
    }

    // Fallback: materialize hosted bundle or hydrate Git LFS pointer assets on demand,
    // skipping redundant directory lookups if a valid cache directory was already checked.
    if (this.hosted && !alreadyCheckedValidCache) {
      const hostedDir = await this.hosted.directory(gameId, meta.dir);
      const hostedFile = await this.readFromDir(hostedDir, relativePath, revision);
      if (hostedFile) {
        if (isGitLfsPointer(hostedFile.data)) {
          throw new CloudError('SERVICE_UNAVAILABLE', `Missing Git LFS asset for ${gameId}/${relativePath}`, {
            status: 503,
            applied: false,
          });
        }
        return hostedFile;
      }
    }

    return null;
  }

  async loadStatus(gameId: string): Promise<GameLoadStatusSnapshot | null> {
    if (!VALID_GAME_ID_RE.test(gameId) || !isListedGameTemplate(gameId.toLowerCase())) return null;
    const activeRoot = await this.resolveTemplatesRoot();
    if (activeRoot.cloudObjectStore && activeRoot.prismEnv) {
      const card = await getCloudPrismGameCard(activeRoot.prismEnv, gameId, undefined, false);
      if (!card) return null;
      return {
        id: gameId,
        phase: 'cached',
        downloadedBytes: 0,
        totalBytes: 0,
        bytesPerSec: 0,
        attempt: 0,
        cached: true,
      };
    }
    const meta = await this.readTemplateMeta(gameId, undefined, activeRoot);
    if (!meta) return null;
    if (this.hosted && !meta.fromPrism) {
      return this.hosted.getStatus(gameId);
    }
    const indexExists = Boolean(await resolveSafeDiskFile(meta.dir, 'index.html'));
    return {
      id: gameId,
      phase: indexExists ? 'cached' : 'idle',
      downloadedBytes: 0,
      totalBytes: 0,
      bytesPerSec: 0,
      attempt: 0,
      cached: indexExists,
    };
  }

  async resetLoad(gameId: string): Promise<boolean> {
    if (!VALID_GAME_ID_RE.test(gameId) || !isListedGameTemplate(gameId.toLowerCase())) return false;
    const activeRoot = await this.resolveTemplatesRoot();
    if (activeRoot.cloudObjectStore) return false;
    const meta = await this.readTemplateMeta(gameId, undefined, activeRoot);
    if (!meta) return false;
    if (this.hosted && !meta.fromPrism) {
      return this.hosted.resetDownload(gameId);
    }
    return false;
  }

  prewarm(gameId: string): void {
    if (!isListedGameTemplate(gameId.toLowerCase())) return;
    void this.resolveTemplatesRoot()
      .then((root) => {
        if (root.fromPrism || !this.hosted) return;
        const dir = path.join(root.dir, gameId);
        return this.hosted.directory(gameId, dir);
      })
      .catch(() => {});
  }
}

export interface GamePreviewUrlResult {
  readonly url: string;
  readonly isolated: boolean;
  readonly kind: GamePlayKind;
  readonly revision: string;
  readonly expiresAt: string;
  readonly token: string;
}

export interface ServeGamePlayFileInput {
  readonly gameId: string;
  readonly templatePublicationId?: string;
  readonly pathRevisionPinned?: boolean;
  readonly previewTokenInUrl?: boolean;
  readonly relativePath: string;
  readonly isolatedPreview: boolean;
  readonly auth: AuthContext | null;
  readonly previewToken?: GamePreviewTokenPayload | null;
  readonly ifNoneMatch?: string | null;
  readonly rangeHeader?: string | null;
  readonly query: {
    readonly rev?: string;
    readonly gameStartup?: boolean;
    readonly omBridge?: string | null;
    readonly audioBridge?: boolean;
    readonly omViewportGuard?: boolean;
    readonly isIframeDest?: boolean;
  };
}

export interface ServedGamePlayResponse {
  readonly status: number;
  readonly body: Buffer;
  readonly headers: Record<string, string>;
}

export interface GamePlayServiceOptions {
  readonly sources: readonly GamePlayContentSource[];
  readonly tokenSecret: string;
  readonly appOrigin: string;
  readonly publicTemplateExtraFrameAncestors?: readonly string[];
  readonly previewOrigin?: string | null;
  readonly projects?: GameProjectReadPort;
  readonly shares?: GameShareSnapshotPort;
  readonly draftPolicy?: GameDraftVisibilityPolicy;
  readonly tokenTtlSec?: number;
  readonly nowMs?: () => number;
}

/**
 * Cloud game play engine supporting pluggable content sources (`template`, `project`, `share`),
 * short-lived HS256 isolated preview tokens, strict path validation, HTML bridge/guard injection,
 * and CSP enforcement.
 */
export class GamePlayService {
  private readonly sources = new Map<GamePlayKind, GamePlayContentSource>();
  private readonly tokenSecret: string;
  private readonly appOrigin: string;
  private readonly publicTemplateFrameAncestors: string;
  readonly previewOrigin: string | null;
  private readonly projects?: GameProjectReadPort;
  private readonly shares?: GameShareSnapshotPort;
  private readonly draftPolicy: GameDraftVisibilityPolicy;
  private readonly tokenTtlSec: number;
  private readonly nowMs: () => number;
  private readonly publicTemplateAssetCache = new Map<string, { file: GamePlayResolvedFile; expiresAt: number }>();
  private publicTemplateAssetCacheBytes = 0;
  private readonly publicTemplateAssetInflight = new Map<string, Promise<GamePlayResolvedFile | null>>();

  constructor(options: GamePlayServiceOptions) {
    for (const source of options.sources) {
      this.sources.set(source.kind, source);
    }
    this.tokenSecret = options.tokenSecret;
    this.appOrigin = new URL(options.appOrigin).origin;
    const extra = normalizeTemplateFrameAncestors(options.publicTemplateExtraFrameAncestors ?? []);
    this.publicTemplateFrameAncestors = [...new Set([this.appOrigin, ...extra])].join(' ');
    this.previewOrigin = options.previewOrigin ? new URL(options.previewOrigin).origin : null;
    this.projects = options.projects;
    this.shares = options.shares;
    this.draftPolicy = options.draftPolicy ?? 'workspace-member';
    this.tokenTtlSec = options.tokenTtlSec ?? DEFAULT_GAME_PREVIEW_TOKEN_TTL_SEC;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  get hasIsolatedPreviewOrigin(): boolean {
    return Boolean(this.previewOrigin && this.previewOrigin !== this.appOrigin);
  }

  getAppOrigin(): string {
    return this.appOrigin;
  }

  verifyPreviewToken(token: string | null | undefined, expectedGameId?: string): GamePreviewTokenPayload | null {
    return verifyGamePreviewToken(token, this.tokenSecret, {
      expectedGameId,
      nowMs: this.nowMs(),
    });
  }

  private async resolveAuthorizedEntry(
    gameId: string,
    options: {
      auth: AuthContext | null;
      preferredKind?: GamePlayKind;
      pinLatest?: boolean;
      revision?: string;
      previewToken?: GamePreviewTokenPayload | null;
    },
  ): Promise<{ entry: GamePlayEntryResolution; source: GamePlayContentSource }> {
    const order: GamePlayKind[] = options.preferredKind
      ? [options.preferredKind]
      : ['template', 'project', 'share'];

    let sawUnauthorizedDraft = false;
    let sawForbiddenDraft = false;
    let sawInsufficientScopeDraft = false;
    let sawRevokedShare = false;

    for (const kind of order) {
      const source = this.sources.get(kind);
      if (!source) continue;

      if (kind === 'project') {
        const token = options.previewToken;
        const entry = await source.resolveEntry(gameId, {
          revision: options.revision ?? options.previewToken?.rev,
          auth: options.auth,
          pinLatest: options.pinLatest,
          ...(token?.kind === 'project' && token.wid && token.uid ? { previewOwner: { workspaceId: token.wid, userId: token.uid } } : {}),
        });
        if (!entry) continue;

        if (token && token.kind === 'project' && token.gid === gameId) {
          // Fail closed: require entry workspace ownership and verify signed token tenant binding.
          const workspaceMatch = Boolean(entry.workspaceId && token.wid === entry.workspaceId);
          const ownerMatch =
            this.draftPolicy !== 'owner-only' ||
            Boolean(entry.ownerUserId && token.uid === entry.ownerUserId);
          if (!workspaceMatch || !ownerMatch) {
            sawForbiddenDraft = true;
            continue;
          }
          return { entry, source };
        }

        if (!options.auth) {
          sawUnauthorizedDraft = true;
          continue;
        }
        if (!hasScope(options.auth, 'projects:read')) {
          sawInsufficientScopeDraft = true;
          continue;
        }

        let visibleWorkspaceId = entry.workspaceId;
        let visibleOwnerUserId = entry.ownerUserId;
        let visibleVisibility: 'private' | 'team' | undefined;
        if (this.projects) {
          const visible = await this.projects.getProject(options.auth, gameId);
          if (!visible) {
            sawForbiddenDraft = true;
            continue;
          }
          if (entry.workspaceId && visible.workspaceId !== entry.workspaceId) {
            sawForbiddenDraft = true;
            continue;
          }
          visibleWorkspaceId = visible.workspaceId;
          visibleOwnerUserId = visible.ownerUserId;
          visibleVisibility = visible.visibility;
        }

        // Fail closed when ownership metadata is missing or fails draft visibility policy.
        if (
          !visibleWorkspaceId ||
          !canReadGameDraft(
            options.auth,
            {
              workspaceId: visibleWorkspaceId,
              ownerUserId: visibleOwnerUserId ?? '',
              visibility: visibleVisibility,
            },
            this.draftPolicy,
          )
        ) {
          sawForbiddenDraft = true;
          continue;
        }

        return {
          entry: {
            ...entry,
            workspaceId: visibleWorkspaceId,
            ownerUserId: visibleOwnerUserId,
          },
          source,
        };
      }

      if (kind === 'share') {
        // A wired share snapshot port is authoritative: it pins the playable revision and fails
        // closed on missing or revoked snapshots instead of falling through to the content source.
        const share = this.shares ? await this.shares.getShareSnapshot(gameId) : null;
        if (this.shares) {
          if (!share) continue;
          if (share.status !== 'active') {
            sawRevokedShare = true;
            continue;
          }
        }
        const pinnedRevision = share ? share.revision : (options.revision ?? options.previewToken?.rev);
        const entry = await source.resolveEntry(gameId, { revision: pinnedRevision });
        if (!entry) continue;
        if (entry.shareStatus && entry.shareStatus !== 'active') {
          sawRevokedShare = true;
          continue;
        }
        return { entry: share ? { ...entry, revision: share.revision } : entry, source };
      }

      const entry = await source.resolveEntry(gameId, {
        revision: options.revision ?? options.previewToken?.rev,
      });
      if (entry) {
        return { entry, source };
      }
    }

    if (sawRevokedShare) {
      throw new CloudError('NOT_FOUND', 'Shared game link is no longer active', {
        status: 410,
        applied: false,
      });
    }
    if (sawForbiddenDraft) {
      throw new CloudError('FORBIDDEN', 'You do not have access to preview this game draft', {
        status: 403,
        applied: false,
      });
    }
    if (sawInsufficientScopeDraft) {
      throw new CloudError('INSUFFICIENT_SCOPE', "Missing required scope 'projects:read'", {
        status: 403,
        applied: false,
        details: { requiredScope: 'projects:read' },
      });
    }
    if (sawUnauthorizedDraft) {
      throw new CloudError('UNAUTHORIZED', 'Sign in to preview this private game draft', {
        status: 401,
        applied: false,
      });
    }
    throw new CloudError('NOT_FOUND', `Game '${gameId}' was not found`, {
      status: 404,
      applied: false,
    });
  }

  async resolvePublishedTemplate(gameId: string, templatePublicationId: string) {
    const source = this.sources.get('template');
    const entry = await source?.resolveEntry(gameId, { templatePublicationId });
    if (!source || entry?.revision !== templatePublicationId) {
      throw new CloudError('NOT_FOUND', 'Template publication is unavailable', { status: 404, applied: false });
    }
    return { source, entry };
  }

  async resolveAuthorizedPlayKind(input: {
    gameId: string;
    auth: AuthContext | null;
    revision?: string;
    previewToken?: GamePreviewTokenPayload | null;
  }): Promise<GamePlayKind> {
    const gameId = normalizeGameId(input.gameId);
    const { entry } = await this.resolveAuthorizedEntry(gameId, {
      auth: input.auth,
      preferredKind: input.previewToken?.kind,
      revision: input.previewToken?.rev ?? input.revision,
      previewToken: input.previewToken,
    });
    return entry.kind;
  }

  async resolvePreviewUrl(input: {
    auth: AuthContext | null;
    gameId: string;
    revision?: string;
    templatePublicationId?: string;
    kind?: GamePlayKind;
    warm?: boolean;
  }): Promise<GamePreviewUrlResult> {
    const gameId = normalizeGameId(input.gameId);
    const { entry, source } = input.templatePublicationId
      ? await this.resolvePublishedTemplate(gameId, input.templatePublicationId)
      : await this.resolveAuthorizedEntry(gameId, { pinLatest: true, auth: input.auth, preferredKind: input.kind, revision: input.revision });

    if (input.warm && !entry.templatePublicationId && source.prewarm) {
      source.prewarm(gameId);
    }

    // Share playback is pinned to the snapshot revision, so client-supplied revisions never sign a token.
    const requestedRevision =
      entry.templatePublicationId ?? (entry.kind === 'share' ? entry.revision : (input.revision ?? entry.revision));
    const revision = sanitizeRevisionToken(requestedRevision);
    const signed = signGamePreviewToken(
      {
        gameId,
        kind: entry.kind,
        revision,
        workspaceId: entry.workspaceId ?? input.auth?.workspaceId,
        userId: entry.ownerUserId ?? input.auth?.userId,
        ttlSec: this.tokenTtlSec,
        nowMs: this.nowMs(),
      },
      this.tokenSecret,
    );

    const isolated = this.hasIsolatedPreviewOrigin;
    const encodedId = encodeURIComponent(gameId);
    const encodedToken = encodeURIComponent(signed.token);
    const encodedRev = encodeURIComponent(revision);

    // Path-embedded token ensures relative subresources (`./game.js`, `./assets/hero.png`, etc.)
    // automatically inherit the signed token without cookies on both isolated and opaque sandboxes.
    const origin = isolated ? this.previewOrigin : '';
    const pinQuery = entry.templatePublicationId ? `&templatePublicationId=${entry.templatePublicationId}` : '';
    const url = `${origin}/motion-api/games/${encodedId}/play/~t/${encodedToken}/index.html?rev=${encodedRev}${pinQuery}`;

    return {
      url,
      isolated,
      kind: entry.kind,
      revision,
      expiresAt: signed.expiresAt,
      token: signed.token,
    };
  }

  async servePlayFile(input: ServeGamePlayFileInput): Promise<ServedGamePlayResponse> {
    const gameId = normalizeGameId(input.gameId);
    const normalizedPath = normalizeGamePlayAssetPath(input.relativePath);
    // Trailer media belongs to the authenticated Cloud Bridge, never to a playable bundle or preview token.
    if (/^trailer\//i.test(normalizedPath)) {
      throw new CloudError('NOT_FOUND', 'Game file not found', { status: 404, applied: false });
    }
    const isEntry = normalizedPath === 'index.html';
    const studioEntry = isEntry && Boolean(input.query.gameStartup);

    const isPinnedPublicTemplateRequest = Boolean(input.templatePublicationId);
    if (input.isolatedPreview && !input.previewToken && !isPinnedPublicTemplateRequest) {
      throw new CloudError(
        'UNAUTHORIZED',
        'Valid game preview token is required on the isolated preview origin',
        { status: 401, applied: false },
      );
    }
    if (input.previewToken && input.previewToken.gid !== gameId) {
      throw new CloudError('FORBIDDEN', 'Preview token does not match requested game', {
        status: 403,
        applied: false,
      });
    }

    let resolved: { entry: GamePlayEntryResolution; source: GamePlayContentSource };
    try {
      resolved = input.templatePublicationId
        ? await this.resolvePublishedTemplate(gameId, input.templatePublicationId)
        : await this.resolveAuthorizedEntry(gameId, {
          auth: input.isolatedPreview ? null : input.auth,
          preferredKind: input.previewToken?.kind,
          revision: input.previewToken?.rev ?? input.query.rev,
          previewToken: input.previewToken,
        });
    } catch (error) {
      if (studioEntry && error instanceof CloudError && error.status >= 500) {
        return buildStartupFailureResponse(this.appOrigin);
      }
      throw error;
    }

    if (resolved.entry.kind === 'share' && resolved.entry.externalUrl) {
      // Keep published HTML, relative assets and sandbox policy together on the configured share origin.
      const location = new URL(normalizedPath.split('/').map(encodeURIComponent).join('/'), resolved.entry.externalUrl);
      return { status: 302, body: Buffer.alloc(0), headers: {
        Location: location.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      } };
    }
    const isPublicTemplateAsset =
      resolved.entry.kind === 'template'
      && !isEntry
      && !input.previewToken
      && !input.isolatedPreview;
    const isPinnedPublicTemplateAsset =
      resolved.entry.kind === 'template'
      && !isEntry
      && Boolean(input.templatePublicationId)
      && !input.previewToken;
    const isHotCacheableTemplateAsset = isPublicTemplateAsset || isPinnedPublicTemplateAsset;
    const readRevision = input.templatePublicationId || resolved.entry.kind === 'share' || isPublicTemplateAsset
      ? resolved.entry.revision
      : (input.previewToken?.rev ?? input.query.rev ?? (resolved.entry.kind === 'template' ? resolved.entry.revision : undefined));
    const publicAssetCacheKey = isHotCacheableTemplateAsset
      ? `${gameId}\0${input.templatePublicationId ?? resolved.entry.templatePublicationId ?? ''}\0${readRevision ?? ''}\0${normalizedPath}`
      : null;

    let file: GamePlayResolvedFile | null;
    try {
      const readUncached = () => resolved.source.readFile(gameId, normalizedPath, {
        // Pinned templates and shares always read their resolved snapshot revision.
        revision: readRevision,
        templatePublicationId: input.templatePublicationId ?? resolved.entry.templatePublicationId,
        ...(resolved.entry.kind === 'project' && resolved.entry.workspaceId && resolved.entry.ownerUserId
          ? { previewOwner: { workspaceId: resolved.entry.workspaceId, userId: resolved.entry.ownerUserId } } : {}),
        auth: input.isolatedPreview ? null : input.auth,
        tokenOwner: input.previewToken && resolved.entry.workspaceId && resolved.entry.ownerUserId
          ? { workspaceId: resolved.entry.workspaceId, userId: resolved.entry.ownerUserId } : undefined,
      });

      if (publicAssetCacheKey) {
        const now = this.nowMs();
        const cached = this.publicTemplateAssetCache.get(publicAssetCacheKey);
        if (cached && cached.expiresAt > now) {
          this.publicTemplateAssetCache.delete(publicAssetCacheKey);
          this.publicTemplateAssetCache.set(publicAssetCacheKey, cached);
          file = cached.file;
        } else {
          if (cached) {
            this.publicTemplateAssetCache.delete(publicAssetCacheKey);
            this.publicTemplateAssetCacheBytes = Math.max(0, this.publicTemplateAssetCacheBytes - cached.file.data.byteLength);
          }
          let pending = this.publicTemplateAssetInflight.get(publicAssetCacheKey);
          if (!pending) {
            pending = readUncached().then((loaded) => {
              if (loaded && loaded.data.byteLength <= MAX_PUBLIC_TEMPLATE_ASSET_ENTRY_BYTES) {
                const existing = this.publicTemplateAssetCache.get(publicAssetCacheKey);
                if (existing) {
                  this.publicTemplateAssetCache.delete(publicAssetCacheKey);
                  this.publicTemplateAssetCacheBytes = Math.max(0, this.publicTemplateAssetCacheBytes - existing.file.data.byteLength);
                }
                while (
                  this.publicTemplateAssetCacheBytes + loaded.data.byteLength > MAX_PUBLIC_TEMPLATE_ASSET_CACHE_BYTES
                  && this.publicTemplateAssetCache.size > 0
                ) {
                  const oldestKey = this.publicTemplateAssetCache.keys().next().value;
                  if (oldestKey === undefined) break;
                  const oldest = this.publicTemplateAssetCache.get(oldestKey);
                  this.publicTemplateAssetCache.delete(oldestKey);
                  if (oldest) {
                    this.publicTemplateAssetCacheBytes = Math.max(0, this.publicTemplateAssetCacheBytes - oldest.file.data.byteLength);
                  }
                }
                this.publicTemplateAssetCache.set(publicAssetCacheKey, {
                  file: loaded,
                  expiresAt: this.nowMs() + PUBLIC_TEMPLATE_ASSET_TTL_MS,
                });
                this.publicTemplateAssetCacheBytes += loaded.data.byteLength;
              }
              return loaded;
            }).finally(() => {
              if (this.publicTemplateAssetInflight.get(publicAssetCacheKey) === pending) {
                this.publicTemplateAssetInflight.delete(publicAssetCacheKey);
              }
            });
            this.publicTemplateAssetInflight.set(publicAssetCacheKey, pending);
          }
          file = await pending;
        }
      } else {
        file = await readUncached();
      }
    } catch (error) {
      if (studioEntry) {
        return buildStartupFailureResponse(this.appOrigin);
      }
      throw error;
    }

    if (!file) {
      if (studioEntry) {
        return buildStartupFailureResponse(this.appOrigin);
      }
      throw new CloudError('NOT_FOUND', `Game file '${normalizedPath}' not found`, {
        status: 404,
        applied: false,
      });
    }

    let payload = file.data;
    if (isEntry && file.mime.startsWith('text/html')) {
      const htmlText = payload.toString('utf8');
      if (studioEntry && htmlText.includes('id="GameCanvas"') && htmlText.includes('cocos-js')) {
        payload = injectCocosStartupHtml(payload);
      }
      payload = injectCocosChunkGuardHtml(payload);
      const bridgeToken = input.query.omBridge ?? null;
      const hasBridge = isValidPreviewBridgeToken(bridgeToken);
      const wantsAudioBridge = Boolean(input.query.audioBridge);
      const wantsViewportGuard =
        hasBridge || Boolean(input.query.omViewportGuard) || Boolean(input.query.isIframeDest);

      if (resolved.entry.kind !== 'share' && (studioEntry || hasBridge || wantsAudioBridge || wantsViewportGuard)) {
        payload = injectGameAdsMockHtml(payload, { gameId, placements: resolved.entry.ads?.placements });
      }
      const bridgeParentOrigin = input.isolatedPreview ? this.appOrigin : undefined;
      if (hasBridge && bridgeToken) {
        payload = injectPreviewBridgeHtml(payload, bridgeToken, false, bridgeParentOrigin);
      }
      if (wantsAudioBridge) {
        payload = injectGameAudioBridgeHtml(payload, bridgeParentOrigin);
      }
      if (wantsViewportGuard) {
        payload = injectViewportGuardHtml(payload);
        if (!wantsAudioBridge) {
          payload = injectAudioGuardHtml(payload, bridgeParentOrigin);
        }
      }
    }

    const executable = /^(?:text\/html|image\/svg\+xml)/.test(file.mime);
    // The signed preview redirects to a tokenless, publication-pinned document.
    const isPublicTemplatePreview = input.isolatedPreview && !input.previewToken && isEntry
      && file.mime.startsWith('text/html') && resolved.entry.kind === 'template'
      && isPinnedPublicTemplateRequest && resolved.entry.templatePublicationId === input.templatePublicationId;
    const csp = buildGamePlayCsp({
      gameId, isEntry, isolatedPreview: input.isolatedPreview,
      playOrigin: input.isolatedPreview && this.previewOrigin ? this.previewOrigin : this.appOrigin,
      frameAncestors: isPublicTemplatePreview ? this.publicTemplateFrameAncestors : this.appOrigin,
    });

    // Public, tokenless, publication-pinned non-HTML template subresources are content-immutable
    // and safe to cache at the CDN edge. Unpinned non-isolated public template assets keep PR #1001's
    // short-TTL edge caching; HTML entries, SVG documents, private projects, revocable shares, and
    // tokenized URLs remain strictly non-edge-cacheable.
    const isCdnCacheablePinnedTemplateAsset =
      isPinnedPublicTemplateAsset &&
      !executable;
    const isEdgeCacheableTemplateAsset = isCdnCacheablePinnedTemplateAsset || (isPublicTemplateAsset && !executable);
    // Revision-pinned non-HTML, non-executable private project subresources are content-immutable
    // only when the URL itself pins that revision and agrees with any preview token:
    // 1. URL-embedded preview token (`/~t/<token>/...` or `?gpt=<token>`), binding revision and auth
    //    into the URL cache key; or
    // 2. Session-authenticated `/.revision/<rev>/...` without a preview token, which emits
    //    `Vary: Cookie, Authorization` to prevent cross-session cache reuse.
    // Header-only preview tokens on unversioned URLs stay strictly `no-store`.
    const hasMatchingUrlPreviewToken =
      Boolean(input.previewToken?.rev && input.previewTokenInUrl) &&
      (!input.pathRevisionPinned || input.query.rev === input.previewToken?.rev);
    const isSessionPinnedProjectAsset = Boolean(input.pathRevisionPinned) && !input.previewToken;
    const isRevisionPinnedProjectAsset =
      !isEntry &&
      !executable &&
      resolved.entry.kind === 'project' &&
      (hasMatchingUrlPreviewToken || isSessionPinnedProjectAsset);
    const cacheControl = isCdnCacheablePinnedTemplateAsset
      ? 'public, max-age=86400, s-maxage=604800, immutable'
      : isPublicTemplateAsset && !executable
        ? PUBLIC_TEMPLATE_ASSET_CACHE_CONTROL
        : isRevisionPinnedProjectAsset
          ? 'private, max-age=3600, immutable'
          : isEntry || resolved.entry.kind === 'project'
            ? 'no-store'
            : 'private, max-age=300';
    const baseHeaders: Record<string, string> = {
      'Content-Type': file.mime,
      // Keep edge-injected analytics scripts out of sandboxed game documents.
      'Cache-Control': file.mime.startsWith('text/html') ? `${cacheControl}, no-transform` : cacheControl,
      // Private drafts, revocable shares, HTML entries, executable SVGs, and tokenized URLs must never
      // be cached at shared CDN edges. Public catalog template assets are safe to edge-cache.
      ...(isEdgeCacheableTemplateAsset ? {} : EDGE_NO_STORE_HEADERS),
      ...(isRevisionPinnedProjectAsset && isSessionPinnedProjectAsset ? { Vary: 'Cookie, Authorization' } : {}),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Origin-Agent-Cluster': '?1',
      // Non-isolated sandboxes omit `allow-same-origin` (opaque `Origin: null`), so subresources need ACAO: *.
      ...(!input.isolatedPreview ? { 'Access-Control-Allow-Origin': '*' } : {}),
      ...(!isEntry && file.etag ? { ETag: file.etag } : {}),
      ...(executable ? { 'Content-Security-Policy': csp } : {}),
    };

    if (!isEntry && file.etag && matchesIfNoneMatch(input.ifNoneMatch, file.etag)) {
      return { status: 304, body: Buffer.alloc(0), headers: baseHeaders };
    }

    if (!isEntry && input.rangeHeader) {
      const range = singleByteRange(input.rangeHeader, payload.byteLength);
      if (range === null) {
        return {
          status: 416,
          body: Buffer.alloc(0),
          headers: {
            ...baseHeaders,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes */${payload.byteLength}`,
            'Content-Length': '0',
          },
        };
      }
      if (range) {
        const slice = payload.subarray(range.start, range.end);
        return {
          status: 206,
          body: slice,
          headers: {
            ...baseHeaders,
            'Accept-Ranges': 'bytes',
            'Content-Range': range.contentRange,
            'Content-Length': String(slice.byteLength),
          },
        };
      }
    }

    return {
      status: 200,
      body: payload,
      headers: {
        ...baseHeaders,
        ...(!isEntry ? { 'Accept-Ranges': 'bytes' } : {}),
        'Content-Length': String(payload.byteLength),
      },
    };
  }

  async loadStatus(gameId: string, auth: AuthContext | null): Promise<GameLoadStatusSnapshot> {
    const id = normalizeGameId(gameId);
    const { source } = await this.resolveAuthorizedEntry(id, { auth });
    if (source.loadStatus) {
      const snapshot = await source.loadStatus(id);
      if (snapshot) return snapshot;
    }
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

  async resetLoad(gameId: string, auth: AuthContext | null): Promise<{ reset: boolean }> {
    const id = normalizeGameId(gameId);
    const { source } = await this.resolveAuthorizedEntry(id, { auth });
    if (source.resetLoad) {
      return { reset: await source.resetLoad(id) };
    }
    return { reset: false };
  }
}

export function buildStartupFailureResponse(appOrigin: string, status = 503): ServedGamePlayResponse {
  const safeAppOrigin = JSON.stringify(appOrigin).replace(/</g, '\\u003c');
  const body = Buffer.from(
    `<script>parent.postMessage({type:'opengame:startup',state:'failed'}, ${safeAppOrigin})</script>`,
    'utf8',
  );
  return {
    status,
    body,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(body.byteLength),
      'Cache-Control': 'no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Origin-Agent-Cluster': '?1',
      'Content-Security-Policy': `default-src 'none'; script-src 'unsafe-inline'; sandbox allow-scripts; frame-ancestors ${appOrigin}`,
    },
  };
}
