// Stateless, zero-disk Prism game catalog and unpacked S3 CAS bundle store for cloud API replicas.
import assert from 'node:assert/strict';
import path from 'node:path';
import { isListedGameTemplate, type GameCard, type GameCatalogIssue } from './game-contract.ts';
import { gameCardUrls, templateGalleryCard } from './game-gallery.ts';
import { maxGameBundleBytes } from './hosted-game-templates.ts';
import {
  allowedPublicFileOrigins,
  getPrismPublicationIndex,
  isGamePublicationId,
  materializePrismGameCover,
  parseFileDigest,
  parsePrismGamePublication,
  PRISM_GAME_RESOURCE_ID,
  publishedGalleryCard,
  publishedPrismGameSource,
  publishedTaxonomy,
  versionMainUrl,
  type PrismGamePublicationDoc,
  type PrismGameRawCard,
  type PrismGameRelease,
} from './prism-game-templates.ts';
import { matchesPrismPublication, optionalPrismInternalOrigin, prismCatalogUrl } from './prism-publication.ts';
import { readProjectZip } from './project-zip.ts';
import { detectRasterImageMime } from './raster-image-mime.ts';
import { boundedMediaBody, mediaDigest } from './repository-media.ts';
import { RuntimeEnv } from './runtime-env.ts';

export const PRISM_GAME_BUNDLE_SCHEMA_VERSION = 1;

const SHA256_RE = /^[a-f0-9]{64}$/;
const GAME_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CATALOG_TIMEOUT_MS = 15_000;
const ARCHIVE_TIMEOUT_MS = 60_000;
const PIN_RETRY_MS = 5_000;
const UNAVAILABLE_PIN_MS = 60_000;
const UNAVAILABLE_PIN_LIMIT = 1_000;
const MAX_PINNED_PUBLICATIONS = 16;
const MAX_MANIFEST_CACHE_ENTRIES = 512;
const MAX_SMALL_BLOB_BYTES = 512 * 1024;
const MAX_SMALL_BLOB_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_INTERNAL_COVER_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const DEFAULT_UPLOAD_CONCURRENCY = 8;
const MISSING_PUBLISHED_ARCHIVE = 'Missing published source archive';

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

export function prismGameMimeForPath(relativePath: string): string {
  const ext = path.posix.extname(relativePath).toLowerCase();
  return GAME_MIME_TYPES[ext] ?? 'application/octet-stream';
}

export function prismGameBlobKey(fileSha256: string): string {
  assert(SHA256_RE.test(fileSha256), 'Invalid file sha256');
  return `catalog/blobs/${fileSha256}`;
}

export function prismGameBundleManifestKey(sourceSha256: string, version = PRISM_GAME_BUNDLE_SCHEMA_VERSION): string {
  assert(SHA256_RE.test(sourceSha256), 'Invalid source archive sha256');
  assert(Number.isInteger(version) && version >= 1, 'Invalid bundle schema version');
  return `catalog/game-bundles/v${version}/${sourceSha256}/manifest.json`;
}

export interface PrismGameObjectStore {
  getObjectBuffer(key: string, maxBytes?: number): Promise<Buffer | null>;
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  putBlobIfAbsent(key: string, body: Buffer, contentType: string): Promise<{ uploaded: boolean }>;
  headObject(key: string): Promise<{ contentLength: number } | null>;
}

export interface PrismGameBundleFileEntry {
  readonly sha256: string;
  readonly size: number;
  readonly mime: string;
}

export interface PrismGameBundleManifest {
  readonly schemaVersion: 1;
  readonly sourceSha256: string;
  readonly gameId: string;
  readonly baseGameJson: Record<string, unknown>;
  readonly files: Record<string, PrismGameBundleFileEntry>;
}

export interface UnpackPrismGameBundleOptions {
  readonly store: PrismGameObjectStore;
  readonly gameId: string;
  readonly sourceSha256: string;
  readonly archiveUrl?: string;
  readonly archiveBytes?: Buffer;
  readonly concurrency?: number;
  readonly force?: boolean;
  readonly fetchImpl?: typeof fetch;
}

export interface UnpackPrismGameBundleResult {
  readonly manifest: PrismGameBundleManifest;
  readonly alreadyPresent: boolean;
  readonly filesUploaded: number;
  readonly filesReused: number;
}

export type CloudPrismCoverResolution =
  | { readonly redirectUrl: string; readonly digest: string }
  | { readonly data: Buffer; readonly mime: string; readonly digest: string };

export interface CloudPrismGameFile {
  readonly path: string;
  readonly data: Buffer;
  readonly mime: string;
  readonly etag: string;
  readonly sha256: string;
  readonly revision: string;
}

export type PrismGamePublicationObserver = (event: {
  readonly environment: 'dev' | 'prod';
  readonly publicationId: string;
  readonly mainUrl: string;
}) => void | Promise<void>;

let activeObjectStore: PrismGameObjectStore | undefined;
let publicationObserver: PrismGamePublicationObserver | undefined;

export function setPrismGameObjectStore(store: PrismGameObjectStore | undefined): void {
  activeObjectStore = store;
  resetPrismGameCloudStateForTests();
}

export function setPrismGamePublicationObserver(observer: PrismGamePublicationObserver | undefined): void {
  publicationObserver = observer;
}

export function getPrismGameObjectStore(): PrismGameObjectStore | undefined {
  return activeObjectStore;
}

export function isPrismGameObjectStoreEnabled(): boolean {
  return activeObjectStore !== undefined;
}

function requireObjectStore(): PrismGameObjectStore {
  if (!activeObjectStore) {
    throw new Error('Prism game object store is not configured');
  }
  return activeObjectStore;
}

function isPublishPath(relative: string): boolean {
  return /^publish(?:\/|$)/i.test(relative);
}

async function downloadBounded(
  url: string,
  limit: number,
  timeoutMs = ARCHIVE_TIMEOUT_MS,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer> {
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  return boundedMediaBody(response, limit);
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (!items.length) return;
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const runners = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

function parseBundleManifest(raw: Buffer, expectedSourceSha256: string, expectedGameId?: string): PrismGameBundleManifest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const doc = parsed as Record<string, unknown>;
  if (doc.schemaVersion !== PRISM_GAME_BUNDLE_SCHEMA_VERSION) return null;
  if (doc.sourceSha256 !== expectedSourceSha256) return null;
  if (typeof doc.gameId !== 'string' || !GAME_ID_RE.test(doc.gameId)) return null;
  if (expectedGameId && doc.gameId !== expectedGameId) return null;
  if (!doc.baseGameJson || typeof doc.baseGameJson !== 'object' || Array.isArray(doc.baseGameJson)) return null;
  if (!doc.files || typeof doc.files !== 'object' || Array.isArray(doc.files)) return null;

  const files: Record<string, PrismGameBundleFileEntry> = Object.create(null);
  for (const [relPath, entry] of Object.entries(doc.files as Record<string, unknown>)) {
    if (!relPath || relPath === 'game.json' || isPublishPath(relPath)) return null;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const { sha256, size, mime } = entry as Record<string, unknown>;
    if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) return null;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) return null;
    if (typeof mime !== 'string' || !mime.trim()) return null;
    files[relPath] = { sha256, size, mime };
  }
  if (!files['index.html']) return null;
  return {
    schemaVersion: PRISM_GAME_BUNDLE_SCHEMA_VERSION,
    sourceSha256: expectedSourceSha256,
    gameId: doc.gameId,
    baseGameJson: doc.baseGameJson as Record<string, unknown>,
    files,
  };
}

/**
 * Unpack a single Prism game ZIP archive purely in memory and publish its content-addressed blobs
 * (`catalog/blobs/<sha256>`) and atomic manifest (`catalog/game-bundles/v1/<sourceSha256>/manifest.json`)
 * to object storage. Reusable by both the publish-time sync CLI and the self-healing runtime fallback.
 */
export async function unpackPrismGameArchiveToObjectStore(
  options: UnpackPrismGameBundleOptions,
): Promise<UnpackPrismGameBundleResult> {
  const { store, gameId, sourceSha256 } = options;
  assert(SHA256_RE.test(sourceSha256), `Invalid source archive digest for ${gameId}`);
  const manifestKey = prismGameBundleManifestKey(sourceSha256);

  if (!options.force) {
    const existingRaw = await store.getObjectBuffer(manifestKey, MAX_MANIFEST_BYTES);
    if (existingRaw) {
      const existing = parseBundleManifest(existingRaw, sourceSha256, gameId);
      if (existing) {
        return { manifest: existing, alreadyPresent: true, filesUploaded: 0, filesReused: 0 };
      }
    }
  }

  let bytes = options.archiveBytes;
  if (!bytes) {
    assert(options.archiveUrl, `Archive URL is required to unpack ${gameId}`);
    bytes = await downloadBounded(options.archiveUrl, maxGameBundleBytes, ARCHIVE_TIMEOUT_MS, options.fetchImpl);
  }
  assert.equal(mediaDigest(bytes), sourceSha256, 'Internal archive integrity: ' + gameId);

  const zipFiles = readProjectZip(bytes);
  const rawGameJson = zipFiles.get('game.json');
  assert(rawGameJson, `Missing game.json in archive: ${gameId}`);
  const parsedGameJson: unknown = JSON.parse(rawGameJson.toString('utf8'));
  assert(
    parsedGameJson && typeof parsedGameJson === 'object' && !Array.isArray(parsedGameJson)
      && (parsedGameJson as { id?: unknown }).id === gameId
      && zipFiles.has('index.html'),
    'Invalid game archive',
  );

  const entries: Array<{ path: string; data: Buffer; sha256: string; mime: string }> = [];
  const manifestFiles: Record<string, PrismGameBundleFileEntry> = Object.create(null);
  for (const [relPath, data] of zipFiles) {
    if (relPath === 'game.json' || isPublishPath(relPath)) continue;
    const sha256 = mediaDigest(data);
    const mime = prismGameMimeForPath(relPath);
    entries.push({ path: relPath, data, sha256, mime });
    manifestFiles[relPath] = { sha256, size: data.byteLength, mime };
  }

  // Deduplicate uploads within the same archive before calling S3.
  const uniqueBySha = new Map<string, { data: Buffer; mime: string }>();
  for (const entry of entries) {
    if (!uniqueBySha.has(entry.sha256)) {
      uniqueBySha.set(entry.sha256, { data: entry.data, mime: entry.mime });
    }
  }

  let filesUploaded = 0;
  let filesReused = 0;
  const concurrency = options.concurrency ?? DEFAULT_UPLOAD_CONCURRENCY;
  await runWithConcurrency([...uniqueBySha.entries()], concurrency, async ([sha256, payload]) => {
    const res = await store.putBlobIfAbsent(prismGameBlobKey(sha256), payload.data, payload.mime);
    if (res.uploaded) filesUploaded += 1;
    else filesReused += 1;
  });

  const manifest: PrismGameBundleManifest = {
    schemaVersion: PRISM_GAME_BUNDLE_SCHEMA_VERSION,
    sourceSha256,
    gameId,
    baseGameJson: parsedGameJson as Record<string, unknown>,
    files: manifestFiles,
  };
  await store.putObject(
    manifestKey,
    Buffer.from(JSON.stringify(manifest), 'utf8'),
    'application/json; charset=utf-8',
  );

  return { manifest, alreadyPresent: false, filesUploaded, filesReused };
}

// ---------------------------------------------------------------------------
// Bounded In-Memory Caches (Zero Disk Writes)
// ---------------------------------------------------------------------------

class ByteBoundedLru<V extends { byteLength: number }> {
  private readonly entries = new Map<string, V>();
  private totalBytes = 0;
  private readonly maxBytes: number;

  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;
  }

  get(key: string): V | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: V): void {
    if (value.byteLength > this.maxBytes) return;
    const prev = this.entries.get(key);
    if (prev) {
      this.totalBytes -= prev.byteLength;
      this.entries.delete(key);
    }
    while (this.totalBytes + value.byteLength > this.maxBytes && this.entries.size > 0) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey)!;
      this.entries.delete(oldestKey);
      this.totalBytes -= oldest.byteLength;
    }
    this.entries.set(key, value);
    this.totalBytes += value.byteLength;
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }
}

interface ParsedCloudPublication {
  readonly environment: string;
  readonly publicationId: string;
  readonly locale: string;
  readonly cards: Map<string, GameCard>;
  readonly rowsById: Map<string, Map<string, PrismGameRawCard>>;
  readonly listedIds: Set<string>;
  readonly issues: GameCatalogIssue[];
}

interface EnvCatalogState {
  active?: ParsedCloudPublication;
  activeRelease?: PrismGameRelease;
  pending?: Promise<PrismGameRelease>;
  error?: unknown;
  checkAfter: number;
  pinCheckAfter: number;
  failures: number;
  readonly pinned: Map<string, ParsedCloudPublication>;
}

const envStates = new Map<string, EnvCatalogState>();
const unavailablePins = new Map<string, number>();
const inFlightRestores = new Map<string, Promise<ParsedCloudPublication | undefined>>();
const inFlightUnpacks = new Map<string, Promise<PrismGameBundleManifest>>();
const inFlightInternalCovers = new Map<string, Promise<Buffer>>();
const inFlightBlobs = new Map<string, Promise<Buffer | null>>();
const manifestCache = new Map<string, PrismGameBundleManifest>();
const smallBlobCache = new ByteBoundedLru<Buffer>(MAX_SMALL_BLOB_CACHE_BYTES);
const internalCoverCache = new ByteBoundedLru<{ data: Buffer; mime: string; byteLength: number }>(MAX_INTERNAL_COVER_CACHE_BYTES);

export function resetPrismGameCloudStateForTests(): void {
  envStates.clear();
  unavailablePins.clear();
  inFlightRestores.clear();
  inFlightUnpacks.clear();
  inFlightInternalCovers.clear();
  inFlightBlobs.clear();
  manifestCache.clear();
  smallBlobCache.clear();
  internalCoverCache.clear();
}

function getEnvState(environment: string): EnvCatalogState {
  assert(environment === 'dev' || environment === 'prod', `Invalid ${RuntimeEnv.nameOf('prismEnv')}`);
  let state = envStates.get(environment);
  if (!state) {
    state = { checkAfter: 0, pinCheckAfter: 0, failures: 0, pinned: new Map() };
    envStates.set(environment, state);
  }
  return state;
}

function rememberPinnedPublication(state: EnvCatalogState, pub: ParsedCloudPublication): void {
  state.pinned.delete(pub.publicationId);
  state.pinned.set(pub.publicationId, pub);
  while (state.pinned.size > MAX_PINNED_PUBLICATIONS) {
    const oldest = state.pinned.keys().next().value;
    if (oldest === undefined) break;
    state.pinned.delete(oldest);
  }
}

function getPinnedPublication(state: EnvCatalogState, publicationId: string): ParsedCloudPublication | undefined {
  if (state.active?.publicationId === publicationId) return state.active;
  const cached = state.pinned.get(publicationId);
  if (!cached) return undefined;
  state.pinned.delete(publicationId);
  state.pinned.set(publicationId, cached);
  return cached;
}

function markPinUnavailable(key: string): void {
  const now = Date.now();
  if (unavailablePins.size >= UNAVAILABLE_PIN_LIMIT) {
    for (const [k, until] of unavailablePins) {
      if (until <= now) unavailablePins.delete(k);
    }
    if (unavailablePins.size >= UNAVAILABLE_PIN_LIMIT) unavailablePins.clear();
  }
  unavailablePins.set(key, now + UNAVAILABLE_PIN_MS);
}

function getCachedManifest(sourceSha256: string): PrismGameBundleManifest | undefined {
  const value = manifestCache.get(sourceSha256);
  if (!value) return undefined;
  manifestCache.delete(sourceSha256);
  manifestCache.set(sourceSha256, value);
  return value;
}

function setCachedManifest(sourceSha256: string, manifest: PrismGameBundleManifest): void {
  manifestCache.delete(sourceSha256);
  manifestCache.set(sourceSha256, manifest);
  while (manifestCache.size > MAX_MANIFEST_CACHE_ENTRIES) {
    const oldest = manifestCache.keys().next().value;
    if (oldest === undefined) break;
    manifestCache.delete(oldest);
  }
}

function needsCatalogRetry(release: PrismGameRelease): boolean {
  return release.issues.some(issue => !release.cards || issue.id === 'templates' || issue.message !== MISSING_PUBLISHED_ARCHIVE);
}

function nextCatalogCheck(failures: number): number {
  return Date.now() + (failures ? Math.min(300_000, 15_000 * 2 ** Math.min(failures - 1, 5)) : 300_000);
}

async function buildCloudPublication(
  parsed: { pub: PrismGamePublicationDoc; locale: string },
): Promise<ParsedCloudPublication> {
  const { pub, locale } = parsed;
  const environment = pub.environment;
  const issues: GameCatalogIssue[] = [];
  const translations = new Map<string, Map<string, PrismGameRawCard>>();
  const duplicates = new Set<string>();

  for (const [language, page] of Object.entries(pub.content)) {
    for (const card of page.games) {
      if (typeof card?.id !== 'string' || !GAME_ID_RE.test(card.id)) {
        issues.push({ id: 'templates', message: 'Invalid game ID in ' + language });
        continue;
      }
      const rows = translations.get(card.id) ?? new Map<string, PrismGameRawCard>();
      if (rows.has(language)) duplicates.add(card.id);
      rows.set(language, card);
      translations.set(card.id, rows);
    }
  }

  const cards = new Map<string, GameCard>();
  const rowsById = new Map<string, Map<string, PrismGameRawCard>>();
  const listedIds = new Set<string>();

  for (const [id, rows] of translations) {
    const card = rows.get(locale);
    if (!card || card.isVisible === false || !isListedGameTemplate(id)) continue;
    try {
      assert(!duplicates.has(id), 'Duplicate game card');
      const galleryCard = await publishedGalleryCard(id, card, rows, environment, pub.publicationId, {
        directPublicCoverUrl: true,
      });
      cards.set(id, galleryCard);
      rowsById.set(id, rows);
      listedIds.add(id);
    } catch (error) {
      issues.push({ id, message: (error as Error).message });
    }
  }

  return {
    environment,
    publicationId: pub.publicationId,
    locale,
    cards,
    rowsById,
    listedIds,
    issues,
  };
}

function toPrismGameRelease(pub: ParsedCloudPublication, issues = pub.issues): PrismGameRelease {
  return {
    environment: pub.environment,
    publicationId: pub.publicationId,
    templates: '',
    gameIds: new Set(pub.listedIds),
    cards: pub.cards,
    cacheHits: 0,
    internalDownloads: 0,
    issues: [...issues],
  };
}

async function fetchActiveCloudPublication(environment: string, state: EnvCatalogState): Promise<PrismGameRelease> {
  const channel = new URL('.', prismCatalogUrl(environment, PRISM_GAME_RESOURCE_ID));
  try {
    const manifestBody = await downloadBounded(new URL('manifest.json', channel).href, 128 * 1024, CATALOG_TIMEOUT_MS);
    const manifest = JSON.parse(manifestBody.toString('utf8'));
    assert(
      matchesPrismPublication(manifest, environment, PRISM_GAME_RESOURCE_ID)
        && isGamePublicationId(manifest.publicationId),
      'Invalid game manifest',
    );
    const versionUrl = versionMainUrl(channel, manifest.mainUrl);
    void getPrismPublicationIndex()?.remember(environment, manifest.publicationId, versionUrl.href)
      .catch(error => console.warn('Prism publication index:', (error as Error).message));

    if (
      state.active &&
      state.active.publicationId === manifest.publicationId &&
      state.activeRelease &&
      !needsCatalogRetry(state.activeRelease)
    ) {
      return state.activeRelease;
    }

    const body = await downloadBounded(versionUrl.href, 16 * 1024 * 1024, CATALOG_TIMEOUT_MS);
    const parsed = parsePrismGamePublication(body, environment);
    assert.equal(parsed.pub.publicationId, manifest.publicationId);

    const listedInNext = new Set(
      parsed.pub.content[parsed.locale].games
        .filter(card => card && card.isVisible !== false && typeof card.id === 'string' && isListedGameTemplate(card.id))
        .map(card => card.id),
    );
    const hasWithdrawal = Boolean(
      state.active &&
      state.active.publicationId !== parsed.pub.publicationId &&
      [...state.active.listedIds].some(id => !listedInNext.has(id)),
    );

    const built = await buildCloudPublication(parsed);
    if (!hasWithdrawal && !built.listedIds.size && built.issues.length && state.active?.listedIds.size) {
      const preserved = toPrismGameRelease(state.active, [...state.active.issues, ...built.issues]);
      state.activeRelease = preserved;
      return preserved;
    }

    const previousPublicationId = state.active?.publicationId;
    if (state.active && state.active.publicationId !== built.publicationId) {
      rememberPinnedPublication(state, state.active);
    }
    state.active = built;
    const release = toPrismGameRelease(built);
    state.activeRelease = release;
    if (publicationObserver && previousPublicationId !== built.publicationId && (environment === 'dev' || environment === 'prod')) {
      void Promise.resolve(publicationObserver({ environment, publicationId: built.publicationId, mainUrl: versionUrl.href })).catch(() => {});
    }
    return release;
  } catch (error) {
    if (state.active) {
      const issues: GameCatalogIssue[] = [{ id: 'templates', message: String(error) }, ...state.active.issues];
      const fallback = toPrismGameRelease(state.active, issues);
      state.activeRelease = fallback;
      return fallback;
    }
    throw error;
  }
}

export function getCloudPrismGameRelease(environment: string, missingPin?: string): Promise<PrismGameRelease> {
  const state = getEnvState(environment);
  const now = Date.now();
  const probe = Boolean(missingPin && state.active && now >= state.pinCheckAfter);

  if (!state.pending && (now >= state.checkAfter || probe)) {
    state.pending = fetchActiveCloudPublication(environment, state)
      .then(release => {
        state.error = undefined;
        state.failures = needsCatalogRetry(release) ? state.failures + 1 : 0;
        state.checkAfter = nextCatalogCheck(state.failures);
        return release;
      })
      .catch(error => {
        state.error = error;
        state.checkAfter = nextCatalogCheck(++state.failures);
        throw error;
      })
      .finally(() => {
        if (missingPin) state.pinCheckAfter = Date.now() + PIN_RETRY_MS;
        state.pending = undefined;
      });
    if (state.activeRelease) void state.pending.catch(() => {});
  }

  if (missingPin && state.pending) return state.pending;
  return state.activeRelease
    ? Promise.resolve(state.activeRelease)
    : (state.pending ?? Promise.reject(state.error));
}

export async function activeCloudPrismGameIds(environment: string, release: PrismGameRelease): Promise<Set<string>> {
  const state = getEnvState(environment);
  if (!release.gameIds.size) return new Set();
  const active = state.active?.listedIds;
  if (!active) return new Set(release.gameIds);
  const intersection = new Set<string>();
  for (const id of release.gameIds) {
    if (active.has(id)) intersection.add(id);
  }
  return intersection;
}

async function restoreCloudPinnedPublication(
  environment: string,
  state: EnvCatalogState,
  publicationId: string,
): Promise<ParsedCloudPublication | undefined> {
  const existing = getPinnedPublication(state, publicationId);
  if (existing) return existing;

  const index = getPrismPublicationIndex();
  if (!index) return undefined;

  const pinKey = `${environment}:${publicationId}`;
  if ((unavailablePins.get(pinKey) ?? 0) > Date.now()) return undefined;

  let pending = inFlightRestores.get(pinKey);
  if (!pending) {
    pending = (async () => {
      const mainUrl = await index.lookup(environment, publicationId);
      if (!mainUrl) {
        markPinUnavailable(pinKey);
        return undefined;
      }
      const channel = new URL('.', prismCatalogUrl(environment, PRISM_GAME_RESOURCE_ID));
      const response = await fetch(versionMainUrl(channel, mainUrl).href, {
        redirect: 'error',
        signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        if (response.status === 404 || response.status === 410) {
          markPinUnavailable(pinKey);
          return undefined;
        }
        throw new Error(`Prism version file returned HTTP ${response.status}`);
      }
      const parsed = parsePrismGamePublication(await boundedMediaBody(response, 16 * 1024 * 1024), environment);
      if (parsed.pub.publicationId !== publicationId) {
        markPinUnavailable(pinKey);
        return undefined;
      }
      const built = await buildCloudPublication(parsed);
      if (!built.listedIds.size) {
        markPinUnavailable(pinKey);
        return undefined;
      }
      rememberPinnedPublication(state, built);
      return built;
    })().finally(() => {
      inFlightRestores.delete(pinKey);
    });
    inFlightRestores.set(pinKey, pending);
  }
  return pending;
}

async function resolveListedCloudGame(
  environment: string,
  id: string,
  publicationId?: string,
): Promise<{ pub: ParsedCloudPublication; card: PrismGameRawCard; rows: Map<string, PrismGameRawCard> } | undefined> {
  if (!GAME_ID_RE.test(id) || !isListedGameTemplate(id)) return undefined;
  if (publicationId !== undefined && !isGamePublicationId(publicationId)) return undefined;
  const state = getEnvState(environment);

  if (publicationId === undefined) {
    await getCloudPrismGameRelease(environment);
    const active = state.active;
    if (!active || !active.listedIds.has(id)) return undefined;
    const rows = active.rowsById.get(id);
    const card = rows?.get(active.locale);
    if (!rows || !card) return undefined;
    return { pub: active, card, rows };
  }

  let target = getPinnedPublication(state, publicationId);
  if (target) {
    // Background refresh keeps withdrawal visibility current without blocking hot requests.
    void getCloudPrismGameRelease(environment).catch(() => {});
  } else {
    await getCloudPrismGameRelease(environment, publicationId);
    target = getPinnedPublication(state, publicationId);
    if (!target) {
      target = await restoreCloudPinnedPublication(environment, state, publicationId);
    }
  }

  if (!target || !target.listedIds.has(id)) return undefined;
  const active = state.active;
  // Withdrawals in the active publication immediately revoke access through older pins.
  if (!active || !active.listedIds.has(id)) return undefined;
  const rows = target.rowsById.get(id);
  const card = rows?.get(target.locale);
  if (!rows || !card) return undefined;
  return { pub: target, card, rows };
}

async function loadOrUnpackBundleManifest(
  environment: string,
  gameId: string,
  rows: Map<string, PrismGameRawCard>,
): Promise<PrismGameBundleManifest> {
  const store = requireObjectStore();
  const { hash: sourceSha256, archiveUrl } = publishedPrismGameSource(rows, environment);

  const cached = getCachedManifest(sourceSha256);
  if (cached && cached.gameId === gameId) return cached;

  const manifestKey = prismGameBundleManifestKey(sourceSha256);
  const raw = await store.getObjectBuffer(manifestKey, MAX_MANIFEST_BYTES);
  if (raw) {
    const parsed = parseBundleManifest(raw, sourceSha256, gameId);
    if (parsed) {
      setCachedManifest(sourceSha256, parsed);
      return parsed;
    }
  }

  // Self-healing fallback: unpack archive purely in memory and persist blobs + manifest into S3 CAS.
  const inflightKey = `${sourceSha256}:${gameId}`;
  let pending = inFlightUnpacks.get(inflightKey);
  if (!pending) {
    pending = unpackPrismGameArchiveToObjectStore({
      store,
      gameId,
      sourceSha256,
      archiveUrl,
    })
      .then(result => {
        setCachedManifest(sourceSha256, result.manifest);
        return result.manifest;
      })
      .finally(() => {
        inFlightUnpacks.delete(inflightKey);
      });
    inFlightUnpacks.set(inflightKey, pending);
  }
  return pending;
}

async function readBlobBytes(sha256: string): Promise<Buffer | null> {
  const cached = smallBlobCache.get(sha256);
  if (cached) return cached;
  let pending = inFlightBlobs.get(sha256);
  if (!pending) {
    const store = requireObjectStore();
    pending = store.getObjectBuffer(prismGameBlobKey(sha256))
      .then(bytes => {
        if (bytes && bytes.byteLength <= MAX_SMALL_BLOB_BYTES) {
          smallBlobCache.set(sha256, bytes);
        }
        return bytes;
      })
      .finally(() => {
        if (inFlightBlobs.get(sha256) === pending) {
          inFlightBlobs.delete(sha256);
        }
      });
    inFlightBlobs.set(sha256, pending);
  }
  return pending;
}

function buildSynthesizedGameJson(
  manifest: PrismGameBundleManifest,
  card: PrismGameRawCard,
  rows: Map<string, PrismGameRawCard>,
  environment: string,
  coverOverride?: unknown,
): Record<string, unknown> {
  const { i18n } = publishedPrismGameSource(rows, environment);
  return {
    ...manifest.baseGameJson,
    ...publishedTaxonomy(card),
    ...(coverOverride !== undefined ? { cover: coverOverride } : {}),
    title: card.name,
    description: card.summary,
    controls: card.controls,
    i18n,
  };
}

function resolveCardCoverUrl(
  id: string,
  publicationId: string,
  card: PrismGameRawCard,
  baseCover: unknown,
  environment: string,
): string | null {
  const published = card.coverImageUrl;
  if (published) {
    const publicOrigins = allowedPublicFileOrigins(environment);
    if (parseFileDigest(published, publicOrigins)) {
      return published;
    }
    return `/motion-api/games/${id}/catalog-cover/${publicationId}.webp`;
  }
  return typeof baseCover === 'string' && baseCover.trim() ? baseCover : null;
}

export async function getCloudPrismGameCard(
  environment: string,
  id: string,
  publicationId?: string,
  playDetails = false,
): Promise<GameCard | undefined> {
  const resolved = await resolveListedCloudGame(environment, id, publicationId);
  if (!resolved) return undefined;
  const { pub, card, rows } = resolved;

  if (!playDetails) {
    return pub.cards.get(id) ?? await publishedGalleryCard(id, card, rows, environment, pub.publicationId, {
      directPublicCoverUrl: true,
    });
  }

  const manifest = await loadOrUnpackBundleManifest(environment, id, rows);
  const cover = resolveCardCoverUrl(id, pub.publicationId, card, manifest.baseGameJson.cover, environment);
  const merged = buildSynthesizedGameJson(manifest, card, rows, environment, cover) as unknown as GameCard;
  if (merged.id !== id || (merged.status !== undefined && merged.status !== 'published')) return undefined;
  const urls = gameCardUrls(id, '/motion-api', typeof merged.cover === 'string' ? merged.cover : null, value => value, pub.publicationId);
  return templateGalleryCard({ ...merged, status: 'published' }, id, urls, pub.publicationId);
}

export async function readCloudPrismGameMetadata(
  environment: string,
  id: string,
  publicationId?: string,
): Promise<Record<string, unknown> | undefined> {
  const resolved = await resolveListedCloudGame(environment, id, publicationId);
  if (!resolved) return undefined;
  const { pub, card, rows } = resolved;
  const manifest = await loadOrUnpackBundleManifest(environment, id, rows);
  const cover = resolveCardCoverUrl(id, pub.publicationId, card, manifest.baseGameJson.cover, environment);
  return {
    ...buildSynthesizedGameJson(manifest, card, rows, environment, cover),
    status: 'published',
    source: 'template',
    templatePublicationId: pub.publicationId,
  };
}

export async function listCloudPrismGameFiles(
  environment: string,
  id: string,
  publicationId?: string,
): Promise<Array<{ path: string; bytes: number }> | undefined> {
  const resolved = await resolveListedCloudGame(environment, id, publicationId);
  if (!resolved) return undefined;
  const manifest = await loadOrUnpackBundleManifest(environment, id, resolved.rows);
  return Object.entries(manifest.files)
    .map(([filePath, entry]) => ({ path: filePath, bytes: entry.size }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function readCloudPrismGameFile(
  environment: string,
  id: string,
  publicationId: string | undefined,
  relativePath: string,
): Promise<CloudPrismGameFile | null> {
  const lower = relativePath.toLowerCase();
  if (lower === 'game.json' || lower === 'trailer/job.json' || isPublishPath(relativePath)) {
    return null;
  }
  const resolved = await resolveListedCloudGame(environment, id, publicationId);
  if (!resolved) return null;
  const { pub, rows } = resolved;
  const manifest = await loadOrUnpackBundleManifest(environment, id, rows);
  const entry = manifest.files[relativePath];
  if (!entry) return null;

  const data = await readBlobBytes(entry.sha256);
  if (!data) return null;

  return {
    path: relativePath,
    data,
    mime: entry.mime || prismGameMimeForPath(relativePath),
    etag: `"${entry.sha256.slice(0, 16)}"`,
    sha256: entry.sha256,
    revision: pub.publicationId,
  };
}

export async function resolveCloudPrismCover(
  environment: string,
  id: string,
  pin: string,
): Promise<CloudPrismCoverResolution | undefined> {
  const resolved = await resolveListedCloudGame(environment, id, pin);
  if (!resolved) return undefined;
  const { card } = resolved;
  const coverUrl = card.coverImageUrl;
  if (!coverUrl) return undefined;

  const publicOrigins = allowedPublicFileOrigins(environment);
  const publicDigest = parseFileDigest(coverUrl, publicOrigins);
  if (publicDigest) {
    return { redirectUrl: coverUrl, digest: publicDigest };
  }

  const internal = optionalPrismInternalOrigin();
  const internalDigest = internal ? parseFileDigest(coverUrl, new Set([internal])) : undefined;
  if (!internalDigest) return undefined;

  const cached = internalCoverCache.get(internalDigest);
  if (cached) {
    return { data: cached.data, mime: cached.mime, digest: internalDigest };
  }

  let pending = inFlightInternalCovers.get(internalDigest);
  if (!pending) {
    pending = (async () => {
      const bytes = await downloadBounded(coverUrl, 20 * 1024 * 1024);
      assert.equal(mediaDigest(bytes), internalDigest, 'Game cover integrity');
      const mime = detectRasterImageMime(bytes);
      assert(mime, 'Invalid game cover');
      internalCoverCache.set(internalDigest, { data: bytes, mime, byteLength: bytes.byteLength });
      return bytes;
    })().finally(() => {
      inFlightInternalCovers.delete(internalDigest);
    });
    inFlightInternalCovers.set(internalDigest, pending);
  }
  const data = await pending;
  const mime = detectRasterImageMime(data);
  if (!mime || mediaDigest(data) !== internalDigest) return undefined;
  return { data, mime, digest: internalDigest };
}

export async function readCloudPrismRemixSource(
  environment: string,
  id: string,
  publicationId: string,
): Promise<{ files: Map<string, Buffer>; game: GameCard } | undefined> {
  const resolved = await resolveListedCloudGame(environment, id, publicationId);
  if (!resolved) return undefined;
  const { pub, card, rows } = resolved;
  const manifest = await loadOrUnpackBundleManifest(environment, id, rows);

  const files = new Map<string, Buffer>();
  const fileEntries = Object.entries(manifest.files);
  await runWithConcurrency(fileEntries, DEFAULT_UPLOAD_CONCURRENCY, async ([relPath, entry]) => {
    const data = await readBlobBytes(entry.sha256);
    if (!data) {
      throw new Error(`Missing unpacked game template blob for ${id}/${relPath} (${entry.sha256})`);
    }
    files.set(relPath, data);
  });

  const internalOrigin = optionalPrismInternalOrigin();
  const materializedCover = await materializePrismGameCover(
    files,
    manifest.baseGameJson.cover,
    card.coverImageUrl,
    environment,
    internalOrigin,
  );
  const synthesizedGameJson = buildSynthesizedGameJson(manifest, card, rows, environment, materializedCover);
  files.set('game.json', Buffer.from(JSON.stringify(synthesizedGameJson), 'utf8'));

  const cardCover = resolveCardCoverUrl(id, pub.publicationId, card, materializedCover, environment);
  const urls = gameCardUrls(id, '/motion-api', cardCover, value => value, pub.publicationId);
  const game = templateGalleryCard(
    { ...(synthesizedGameJson as unknown as GameCard), status: 'published' },
    id,
    urls,
    pub.publicationId,
  );
  return { files, game };
}
