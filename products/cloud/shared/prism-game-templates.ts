// Materialize the selected Prism release for the local Game Studio and its MCP tools.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameGenres, gameStyles, isListedGameTemplate, type GameCard, type GameCatalogIssue } from './game-contract.ts';
import { GAME_TAG_ID_PATTERN, gameGenreTag } from './game-tags.ts';
import { maxGameBundleBytes } from './hosted-game-templates.ts';
import { matchesPrismPublication, optionalPrismInternalOrigin, prismCatalogUrl, prismInternalOrigin, prismPublicOrigin } from './prism-publication.ts';
import { withProcessLock } from './process-lock.ts';
import { readProjectZip } from './project-zip.ts';
import { detectRasterImageMime } from './raster-image-mime.ts';
import { boundedMediaBody, mediaDigest } from './repository-media.ts';
import { catalogLocale } from './template-locale.ts';
import { RuntimeEnv, runtimeEnv } from './runtime-env.ts';

export function cloudPrismGameCacheDir(override?: string | null) {
  return path.resolve(override?.trim() || runtimeEnv.get('prismCacheDir') || path.join(tmpdir(), 'opengame-prism-games'));
}

const publicationIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const isGamePublicationId = (value: unknown): value is string => typeof value === 'string' && publicationIdPattern.test(value);
const retirementGraceMs = 60 * 60 * 1000;
const catalogTimeoutMs = 15_000;
const archiveTimeoutMs = 60_000;
const pinRetryMs = 5000;
const copyLock = (releases: string, publicationId: string) => path.join(releases, `.${publicationId}.copy.lock`);
export const PRISM_GAME_RESOURCE_ID = 'b298833a-6acd-4353-8244-1b9353648f67';
const resourceId = PRISM_GAME_RESOURCE_ID;
export type PrismGameRawCard = Partial<Pick<GameCard, 'createdAt' | 'updatedAt' | 'plays' | 'likes' | 'dislikes' | 'remix'>> & {
  id: string; name: string; summary: string; controls: string; isVisible?: boolean;
  source?: string; coverImageUrl?: string; creationPrompt?: string;
  url?: string; playerCount?: number; orientation?: GameCard['orientation']; style?: string;
  genreId?: string; tagIds?: string[]; badges?: string[];
};
type Card = PrismGameRawCard;
export type PrismGamePublicationDoc = {
  resourceId: string; environment: string; channel: string; publicationId: string;
  defaultLocale: string; content: Record<string, { pageId: string; games: Card[] }>;
};
type Publication = PrismGamePublicationDoc;
async function download(url: string, limit: number, timeoutMs = archiveTimeoutMs) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  return boundedMediaBody(response, limit);
}

/**
 * Maps a publication ID to its Prism version file. Prism serves every version file by
 * version address only, so a replica that never listed a pinned publication needs this
 * shared index to restore it.
 */
export type PrismPublicationIndex = {
  remember(environment: string, publicationId: string, mainUrl: string): Promise<void>;
  lookup(environment: string, publicationId: string): Promise<string | undefined>;
};
let publicationIndex: PrismPublicationIndex | undefined;
export function setPrismPublicationIndex(index: PrismPublicationIndex | undefined) {
  publicationIndex = index;
}
export function getPrismPublicationIndex(): PrismPublicationIndex | undefined {
  return publicationIndex;
}

export function versionMainUrl(channel: URL, mainUrl: string) {
  const versionUrl = new URL(mainUrl, channel);
  assert(versionUrl.origin === channel.origin && versionUrl.pathname.startsWith(channel.pathname + 'versions/')
    && /^versions\/[A-Za-z0-9._%+-]+\/main\.json$/.test(versionUrl.pathname.slice(channel.pathname.length))
    && !versionUrl.search && !versionUrl.hash && !versionUrl.username && !versionUrl.password, 'Invalid game publication URL');
  return versionUrl;
}

export function allowedPublicFileOrigins(environment: string): Set<string> {
  const origins = new Set<string>([prismPublicOrigin('prod')]);
  if (environment === 'dev') origins.add(prismPublicOrigin('dev'));
  return origins;
}

export function parseFileDigest(rawUrl: string, allowedOrigins: Set<string>): string | undefined {
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return undefined; }
  if (!allowedOrigins.has(parsed.origin) || parsed.username || parsed.password || parsed.search || parsed.hash) return undefined;
  const digest = /^\/files\/([a-f0-9]{64})$/.exec(parsed.pathname)?.[1];
  return digest && rawUrl === `${parsed.origin}/files/${digest}` ? digest : undefined;
}

// Catalogs can introduce IDs before this client has translated their labels.
function publishedIds(ids: unknown[]): string[] {
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && GAME_TAG_ID_PATTERN.test(id)))];
}

export function publishedTaxonomy(card: Card) {
  return {
    ...(typeof card.genreId === 'string' && gameGenreTag(card.genreId) ? { genreId: card.genreId } : {}),
    ...(Array.isArray(card.tagIds) ? { tagIds: publishedIds(card.tagIds) } : {}),
    ...(Array.isArray(card.badges) ? { badges: publishedIds(card.badges) } : {}),
  };
}

function legacyFileMatches(text: string, environment: string): Array<{ url: string; digest: string }> {
  const allowed = allowedPublicFileOrigins(environment);
  const matches: Array<{ url: string; digest: string }> = [];
  for (const match of text.matchAll(/https:\/\/[^\s"'<>)]+\/files\/([a-f0-9]{64})\b/g)) {
    const digest = parseFileDigest(match[0], allowed);
    if (digest) matches.push({ url: match[0], digest });
  }
  return matches;
}

export function parsePrismGamePublication(body: Buffer, environment: string) {
  const pub: Publication = JSON.parse(body.toString());
  assert(matchesPrismPublication(pub, environment, resourceId) && publicationIdPattern.test(pub.publicationId), 'Invalid game publication');
  const locale = catalogLocale(Object.keys(pub.content), 'en', pub.defaultLocale);
  assert(pub.content[locale], 'Missing game catalog locale');
  for (const page of Object.values(pub.content)) {
    assert(page.pageId === 'templates.game' && Array.isArray(page.games), 'Invalid game catalog page');
  }
  return { pub, locale };
}
const parsePublication = parsePrismGamePublication;

export async function materializePrismGameCover(files: Map<string, Buffer>, reference: unknown, publishedUrl: string | undefined, environment: string, internalOrigin?: string) {
  if (!reference && !publishedUrl) return reference;
  assert(typeof reference === 'string', 'Invalid game cover');
  const embedded = files.get(reference);
  if (!publishedUrl) {
    assert(embedded, 'Missing published game cover');
    return reference;
  }

  const origins = allowedPublicFileOrigins(environment);
  // Only legacy archives with their own cover file can pin an internal replacement.
  if (embedded && internalOrigin) origins.add(internalOrigin);
  const digest = parseFileDigest(publishedUrl, origins);
  assert(digest, 'Invalid game cover');
  if (embedded && mediaDigest(embedded) === digest) return reference;
  if (!embedded) assert.equal(parseFileDigest(reference, origins), digest, 'Invalid game cover reference');

  const cover = await download(publishedUrl, 20 * 1024 * 1024);
  assert.equal(mediaDigest(cover), digest, 'Game cover integrity');
  let name = reference;
  if (!embedded) {
    const mime = detectRasterImageMime(cover);
    assert(mime, 'Invalid game cover format');
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[mime];
    name = `cover-${digest}.${extension}`;
    assert(![...files.keys()].some(key => key.toLowerCase() === name), 'Game cover filename conflict');
  }
  files.set(name, cover);
  return name;
}

export function publishedPrismGameSource(translations: Map<string, Card>, environment: string) {
  const hashes = new Set<string>();
  const legacyUrls = new Map<string, string>();
  const i18n: Record<string, { title: string; description: string; controls: string }> = Object.create(null);
  const origin = optionalPrismInternalOrigin();
  let hasSourceUrl = false;
  for (const [locale, row] of translations) {
    if (row.isVisible !== false) {
      for (const text of [row.name, row.summary, row.controls]) assert(typeof text === 'string' && text.trim(), 'Missing game card text');
      i18n[locale] = { title: row.name, description: row.summary, controls: row.controls };
    }
    if (row.source) hasSourceUrl = true;
    if (origin) {
      const prefix = origin + '/files/';
      if (row.source?.startsWith(prefix)) {
        const digest = row.source.slice(prefix.length);
        assert(/^[a-f0-9]{64}$/.test(digest), 'Invalid source archive digest');
        hashes.add(digest);
      }
    }
    // Older publications pin their source archive in the creation prompt.
    for (const { url, digest } of legacyFileMatches(row.creationPrompt ?? '', environment)) {
      legacyUrls.set(digest, url);
    }
  }
  if (!origin && !legacyUrls.size && hasSourceUrl) {
    prismInternalOrigin();
  }
  const pins = hashes.size ? hashes : legacyUrls;
  assert.equal(pins.size, 1, 'Expected one published source archive');
  const [hash] = pins.keys();
  return { hash, archiveUrl: origin ? origin + '/files/' + hash : legacyUrls.get(hash)!, i18n };
}

const publishedSource = publishedPrismGameSource;
const materializeCover = materializePrismGameCover;

async function materialize(card: Card, translations: Map<string, Card>, archiveCache: string, stage: string, environment: string) {
  const { hash, archiveUrl, i18n } = publishedSource(translations, environment);
  const origin = optionalPrismInternalOrigin();
  const file = path.join(archiveCache, hash + '.zip');
  let bytes: Buffer | undefined = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  const cacheHit = Boolean(bytes && mediaDigest(bytes) === hash);
  if (!bytes || !cacheHit) {
    bytes = await download(archiveUrl, maxGameBundleBytes, archiveTimeoutMs);
    assert.equal(mediaDigest(bytes), hash, 'Internal archive integrity: ' + card.id);
    const temp = path.join(stage, 'object.zip');
    await writeFile(temp, bytes);
    await rename(temp, file);
  }
  const files = readProjectZip(bytes);
  const game = { ...JSON.parse(files.get('game.json')?.toString() ?? 'null'), ...publishedTaxonomy(card) };
  assert(game?.id === card.id && files.has('index.html'), 'Invalid game archive');
  game.cover = await materializeCover(files, game.cover, card.coverImageUrl, environment, origin);
  files.set('game.json', Buffer.from(JSON.stringify({ ...game, title: card.name, description: card.summary, controls: card.controls, i18n })));
  for (const [name, data] of files) {
    const target = path.join(stage, 'card', name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  return cacheHit;
}

async function retireCachedGames(root: string, current: Publication) {
  const releases = path.join(root, current.environment);
  const now = new Date();
  await utimes(path.join(releases, current.publicationId), now, now);
  const cutoff = now.getTime() - retirementGraceMs;
  for (const entry of await readdir(releases, { withFileTypes: true })) {
    if (!entry.isDirectory() || !publicationIdPattern.test(entry.name) || entry.name === current.publicationId) continue;
    const dir = path.join(releases, entry.name);
    if ((await stat(dir)).mtimeMs < cutoff) {
      await withProcessLock(copyLock(releases, entry.name), () => rm(dir, { recursive: true, force: true }));
    }
  }

  // Objects are shared between environments. An unreadable snapshot must prevent object eviction.
  const other = current.environment === 'dev' ? 'prod' : 'dev';
  const otherSnapshot = await readFile(path.join(root, other, 'publication.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  const publications = [current];
  if (otherSnapshot) publications.push(parsePublication(otherSnapshot, other).pub);
  const retained = new Set<string>();
  for (const pub of publications) {
    for (const page of Object.values(pub.content)) {
      for (const row of page.games) {
        if (!row || row.isVisible === false || !isListedGameTemplate(row.id)) continue;
        const digest = /\/files\/([a-f0-9]{64})$/.exec(row.source ?? '')?.[1];
        if (digest) retained.add(digest);
        for (const match of legacyFileMatches(String(row.creationPrompt ?? ''), pub.environment)) retained.add(match.digest);
      }
    }
  }
  const objects = path.join(root, 'objects');
  for (const entry of await readdir(objects, { withFileTypes: true })) {
    const digest = /^([a-f0-9]{64})\.zip$/.exec(entry.name)?.[1];
    if (entry.isFile() && digest && !retained.has(digest)) await rm(path.join(objects, entry.name));
  }
}

type SyncResult = { cards?: Map<string, GameCard>; environment: string; publicationId: string; templates: string; gameIds: Set<string>; cacheHits: number; internalDownloads: number; issues: GameCatalogIssue[] };
export function syncPrismGameTemplates(environment: string, root: string, previous?: SyncResult, cardsOnly = false): Promise<SyncResult> {
  return withProcessLock(path.join(root, '.sync.lock'), () => syncPublication(environment, root, previous, cardsOnly), 10 * 60_000);
}

export type PrismGameRelease = Awaited<ReturnType<typeof syncPrismGameTemplates>>;
type ReleaseCache = { current?: PrismGameRelease; pending?: Promise<PrismGameRelease>; error?: unknown; checkAfter: number; pinCheckAfter: number; failures: number };
const releaseCaches = new Map<string, ReleaseCache>();

// Legacy play-only records have no editable source in this publication.
const missingPublishedArchive = 'Missing published source archive';
function needsCatalogRetry(release: SyncResult) {
  return release.issues.some(issue => !release.cards || issue.id === 'templates' || issue.message !== missingPublishedArchive);
}

function nextCatalogCheck(failures: number) {
  return Date.now() + (failures ? Math.min(300_000, 15_000 * 2 ** Math.min(failures - 1, 5)) : 300_000);
}

function readRelease(environment: string, root: string, missingPin?: string, cardsOnly = runtimeEnv.deploymentMode() === 'cloud'): Promise<PrismGameRelease> {
  const key = path.join(root, environment, cardsOnly ? 'cards' : 'files');
  const cache: ReleaseCache = releaseCaches.get(key) ?? { checkAfter: 0, pinCheckAfter: 0, failures: 0 };
  releaseCaches.set(key, cache);
  const now = Date.now();
  // A peer may already be showing the next release. Coalesce and rate-limit probes across all supplied UUIDs.
  const probe = missingPin && cache.current && now >= cache.pinCheckAfter;
  if (!cache.pending && (now >= cache.checkAfter || probe)) {
    const previous = cache.current?.publicationId === missingPin ? undefined : cache.current;
    cache.pending = syncPrismGameTemplates(environment, root, previous, cardsOnly).then(release => {
      cache.current = release;
      cache.error = undefined;
      cache.failures = needsCatalogRetry(release) ? cache.failures + 1 : 0;
      cache.checkAfter = nextCatalogCheck(cache.failures);
      return release;
    }).catch(error => {
      cache.error = error;
      cache.checkAfter = nextCatalogCheck(++cache.failures);
      throw error;
    }).finally(() => {
      if (missingPin) cache.pinCheckAfter = Date.now() + pinRetryMs;
      cache.pending = undefined;
    });
    if (cache.current) void cache.pending.catch(() => {});
  }
  if (missingPin && cache.pending) return cache.pending;
  return cache.current ? Promise.resolve(cache.current) : cache.pending ?? Promise.reject(cache.error);
}

export function getPrismGameRelease(environment: string, root: string, cardsOnly?: boolean): Promise<PrismGameRelease> {
  return readRelease(environment, root, undefined, cardsOnly);
}

/** A peer can withdraw a template before this worker refreshes its cached release. */
export async function activePrismGameIds(release: PrismGameRelease, root: string): Promise<Set<string>> {
  if (!release.gameIds.size) return new Set();
  const index = path.join(await realpath(root), release.environment, 'active-games.json');
  assert(await realpath(index) === index, 'Invalid active game index path');
  const active: unknown = JSON.parse(await readFile(index, 'utf8'));
  assert(Array.isArray(active), 'Invalid active game index');
  return new Set(active.filter((id): id is string => typeof id === 'string' && release.gameIds.has(id)));
}

const restoring = new Map<string, Promise<void>>();
// Pins that cannot be restored are rechecked after a short pause, not on every gallery request.
const unavailablePins = new Map<string, number>();
const unavailablePinMs = 60_000;
const unavailablePinLimit = 1000;

function markUnavailable(key: string) {
  const now = Date.now();
  if (unavailablePins.size >= unavailablePinLimit) {
    for (const [pin, until] of unavailablePins) if (until <= now) unavailablePins.delete(pin);
    if (unavailablePins.size >= unavailablePinLimit) unavailablePins.clear();
  }
  unavailablePins.set(key, now + unavailablePinMs);
}

/**
 * Restore a pinned publication that this replica never listed, such as a pin served by a
 * peer before the channel moved on. Only card rows are written; withPinnedPrismGame prepares
 * the requested game on demand, as it does for the current release. A pin unknown to the
 * index, removed from Prism or replaced at its version address stays unavailable; index and
 * Prism failures propagate as temporary errors.
 */
async function restorePublication(environment: string, root: string, publicationId: string) {
  const index = publicationIndex;
  if (!index) return;
  const listed = path.join(root, environment, publicationId, 'listed-games.json');
  const committed = () => lstat(listed).then(() => true, error => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  });
  if (await committed() || (unavailablePins.get(listed) ?? 0) > Date.now()) return;
  let pending = restoring.get(listed);
  if (!pending) {
    pending = (async () => {
      const mainUrl = await index.lookup(environment, publicationId);
      if (!mainUrl) return markUnavailable(listed);
      const channel = new URL('.', prismCatalogUrl(environment, resourceId));
      const response = await fetch(versionMainUrl(channel, mainUrl).href, { redirect: 'error', signal: AbortSignal.timeout(catalogTimeoutMs) });
      if (response.status !== 200) {
        await response.body?.cancel();
        if (response.status === 404 || response.status === 410) return markUnavailable(listed);
        throw new Error(`Prism version file returned HTTP ${response.status}`);
      }
      const publication = parsePublication(await boundedMediaBody(response, 16 * 1024 * 1024), environment);
      if (publication.pub.publicationId !== publicationId) return markUnavailable(listed);
      await withProcessLock(path.join(root, '.sync.lock'), async () => {
        if (!await committed()) await materializePublication(root, publication, { cardsOnly: true, pinned: true });
      }, 10 * 60_000);
      // A version file whose cards all fail to materialize commits no index; pause it like any other unavailable pin.
      if (!await committed()) markUnavailable(listed);
    })().finally(() => restoring.delete(listed));
    restoring.set(listed, pending);
  }
  await pending;
}

/** Keep publication pins and withdrawals identical for cover, play and copy operations. */
async function withListedGame<T>(environment: string, root: string, id: string, publicationId: string,
  read: (release: string, listed: () => Promise<boolean>) => Promise<T | undefined>, hold: boolean, cardsOnly?: boolean) {
  if (!isGamePublicationId(publicationId) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !isListedGameTemplate(id)) return;
  assert(environment === 'dev' || environment === 'prod', 'Invalid Prism environment');
  const committed = await lstat(path.join(root, environment, publicationId, 'listed-games.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (committed) void getPrismGameRelease(environment, root, cardsOnly).catch(() => {});
  else {
    await readRelease(environment, root, publicationId, cardsOnly);
    await restorePublication(environment, root, publicationId);
  }
  if ((await lstat(root)).isSymbolicLink()) return;
  const releases = path.join(await realpath(root), environment);
  const release = path.join(releases, publicationId);
  const listed = async () => {
    for (const file of [path.join(release, 'listed-games.json'), path.join(releases, 'active-games.json')]) {
      if (await realpath(file) !== file) return false;
      const ids: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (!Array.isArray(ids) || !ids.includes(id)) return false;
    }
    return true;
  };
  const run = async () => {
    try {
      if (await listed()) return await read(release, listed);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  };
  return hold ? withProcessLock(copyLock(releases, publicationId), run, 180_000) : run();
}

async function pinnedRows(release: string, id: string) {
  const file = path.join(release, 'rows', id + '.json');
  assert(await realpath(file) === file, 'Invalid game catalog path');
  const descriptor: { locale: string; rows: Record<string, Card> } = JSON.parse(await readFile(file, 'utf8'));
  const rows = new Map(Object.entries(descriptor.rows));
  const card = rows.get(descriptor.locale);
  assert(card?.id === id && card.isVisible !== false, 'Missing published game');
  return { card, rows };
}

/** A pinned card can be inspected before its package has ever been opened. */
export async function unpreparedPrismCard(environment: string, root: string, id: string, pin: string) {
  return withListedGame(environment, root, id, pin, async release => {
    try {
      await lstat(path.join(release, 'games', id));
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const { card, rows } = await pinnedRows(release, id);
    return publishedGalleryCard(id, card, rows, environment, pin);
  }, false, true);
}

export async function withPinnedPrismGame<T>(environment: string, root: string, id: string, publicationId: string,
  read: (dir: string) => Promise<T>, holdForCopy = false, cardsOnly?: boolean): Promise<T | undefined> {
  return withListedGame(environment, root, id, publicationId, async (release, listed) => {
    const games = path.join(release, 'games');
    if (await realpath(games) !== games) return;
    const dir = path.join(games, id);
    const exists = () => lstat(dir).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!await exists()) {
      await withProcessLock(path.join(release, '.' + id + '.prepare.lock'), async () => {
        if (await exists()) return;
        const { card, rows } = await pinnedRows(release, id);
        const stage = await mkdtemp(path.join(release, '.prepare-'));
        try {
          await materialize(card, rows, path.join(root, 'objects'), stage, environment);
          await rename(path.join(stage, 'card'), dir);
        } finally { await rm(stage, { recursive: true, force: true }); }
      }, 180_000);
      if (!await listed()) return;
    }
    if (await realpath(dir) === dir) return read(dir);
  }, holdForCopy, cardsOnly);
}

const inFlightCoverDownloads = new Map<string, Promise<Buffer>>();

export async function prismGameCover(environment: string, root: string, id: string, pin: string) {
  return withListedGame(environment, root, id, pin, async (release, listed) => {
    const { card } = await pinnedRows(release, id);
    const origins = allowedPublicFileOrigins(environment);
    const internal = optionalPrismInternalOrigin();
    if (internal) origins.add(internal);
    const digest = parseFileDigest(card.coverImageUrl ?? '', origins);
    if (!digest) return;
    const target = path.join(release, '.cover-' + digest);
    const data = await readFile(target).catch(async error => {
      if (error.code !== 'ENOENT') throw error;
      let pending = inFlightCoverDownloads.get(target);
      if (!pending) {
        pending = (async () => {
          const bytes = await download(card.coverImageUrl!, 20 * 1024 * 1024);
          assert.equal(mediaDigest(bytes), digest, 'Game cover integrity');
          assert(detectRasterImageMime(bytes), 'Invalid game cover');
          const temp = await mkdtemp(path.join(release, '.cover-'));
          try { await writeFile(path.join(temp, 'image'), bytes); await rename(path.join(temp, 'image'), target); }
          finally { await rm(temp, { recursive: true, force: true }); }
          return bytes;
        })().finally(() => {
          inFlightCoverDownloads.delete(target);
        });
        inFlightCoverDownloads.set(target, pending);
      }
      return pending;
    });
    const mime = detectRasterImageMime(data);
    if (mime && mediaDigest(data) === digest && await listed()) return { data, mime, digest };
  }, false, true);
}

async function syncPublication(environment: string, root: string, previous?: SyncResult, cardsOnly = false) {
  assert(environment === 'dev' || environment === 'prod', `Invalid ${RuntimeEnv.nameOf('prismEnv')}`);
  const releases = path.join(root, environment);
  const snapshot = path.join(releases, 'publication.json');
  let publication: ReturnType<typeof parsePublication>;
  let cached: ReturnType<typeof parsePublication> | undefined;
  try {
    const channel = new URL('.', prismCatalogUrl(environment, resourceId));
    const manifest = JSON.parse((await download(new URL('manifest.json', channel).href, 128 * 1024, catalogTimeoutMs)).toString());
    assert(matchesPrismPublication(manifest, environment, resourceId) && publicationIdPattern.test(manifest.publicationId), 'Invalid game manifest');
    const versionUrl = versionMainUrl(channel, manifest.mainUrl);
    // Peers may receive pins for this publication after the channel moves on.
    void publicationIndex?.remember(environment, manifest.publicationId, versionUrl.href)
      .catch(error => console.warn('Prism publication index:', (error as Error).message));
    if (previous && previous.publicationId === manifest.publicationId && Boolean(previous.cards) === cardsOnly && !needsCatalogRetry(previous)) return previous;
    const saved = await readFile(snapshot).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    cached = saved && parsePublication(saved, environment);
    if (cached && cached.pub.publicationId === manifest.publicationId) {
      publication = cached;
    } else {
      publication = parsePublication(await download(versionUrl.href, 16 * 1024 * 1024, catalogTimeoutMs), environment);
      assert.equal(publication.pub.publicationId, manifest.publicationId);
    }
  } catch (error) {
    const saved = await readFile(snapshot).catch(() => undefined);
    if (!saved) throw error;
    const release = await materializePublication(root, parsePublication(saved, environment), { cardsOnly });
    const fallback = release.cards && !release.gameIds.size && release.issues.length && previous?.publicationId === release.publicationId
      ? { ...previous, issues: release.issues } : release;
    fallback.issues.unshift({ id: 'templates', message: String(error) });
    return fallback;
  }
  // A broken replacement can retain the last good release only while every previously listed card is still published.
  const listedIds = (entry: typeof publication) => entry.pub.content[entry.locale].games
    .filter(card => card && card.isVisible !== false && typeof card.id === 'string' && isListedGameTemplate(card.id)).map(card => card.id);
  const selected = new Set(listedIds(publication));
  const hasWithdrawal = cached && cached.pub.publicationId !== publication.pub.publicationId
    && listedIds(cached).some(id => !selected.has(id));
  const release = await materializePublication(root, publication, { online: true, hasWithdrawal, cardsOnly });
  if (hasWithdrawal || release.gameIds.size || !release.issues.length || !cached) return release;
  if (cardsOnly && previous?.cards?.size && previous.publicationId === cached.pub.publicationId) {
    return { ...previous, issues: release.issues };
  }
  if (cached.pub.publicationId === release.publicationId) return release;

  // Read the committed index. Another worker may have activated a newer release than our in-memory one.
  const publicationId = cached.pub.publicationId;
  const dir = path.join(releases, publicationId);
  try {
    const ids: unknown = JSON.parse(await readFile(path.join(dir, 'listed-games.json'), 'utf8'));
    assert(Array.isArray(ids) && ids.every(id => typeof id === 'string'), 'Invalid cached game index');
    if (cardsOnly) {
      const active = await materializePublication(root, cached, { cardsOnly, committedIds: new Set<string>(ids) });
      active.issues.push(...release.issues);
      return active;
    }
    return { ...release, publicationId, templates: path.join(dir, 'games'), gameIds: new Set<string>(ids) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // Older caches predate the per-publication and active game indexes.
    const active = await materializePublication(root, cached, { cardsOnly });
    active.issues.push(...release.issues);
    return active;
  }
}

const styleAliases: Record<string, GameCard['style']> = { 'Pixel art': 'pixel', Minimalist: 'minimal', '极简': 'minimal', '动漫': 'anime' };
const packagedDefaults = new URL('../templates/card-defaults/', import.meta.url);
const defaultsDir = fileURLToPath(existsSync(packagedDefaults) ? packagedDefaults : new URL('../templates/games/', import.meta.url));
async function localCardDefaults(id: string): Promise<GameCard | undefined> {
  try {
    const data = JSON.parse(await readFile(path.join(defaultsDir, id, 'game.json'), 'utf8'));
    return data?.id === id ? data : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function publishedGalleryCard(
  id: string,
  card: Card,
  rows: Map<string, Card>,
  environment: string,
  publicationId: string,
  options?: { directPublicCoverUrl?: boolean },
): Promise<GameCard> {
  const { hash, i18n } = publishedSource(rows, environment);
  const internal = optionalPrismInternalOrigin();
  // Older external records link to the playable HTML rather than an editable archive.
  if (card.source && !(internal && parseFileDigest(card.source, new Set([internal])))
    && card.url && parseFileDigest(card.url, allowedPublicFileOrigins(environment)) === hash) {
    if (!internal && /\/files\/[a-f0-9]{64}$/.test(card.source)) prismInternalOrigin();
    throw new Error(missingPublishedArchive);
  }
  const cover = card.coverImageUrl;
  const publicOrigins = allowedPublicFileOrigins(environment);
  const origins = new Set(publicOrigins);
  if (internal) origins.add(internal);
  if (cover) assert(parseFileDigest(cover, origins), 'Invalid game cover');
  if (i18n['pt-br']) i18n['pt-BR'] ??= i18n['pt-br'];
  // Repository-authored card defaults fill legacy CMS fields only. Publication fields take precedence.
  const fallback = await localCardDefaults(id);
  const base = '/motion-api/games/' + id + '/play/.publication/' + publicationId + '/';
  const directPublicCover = Boolean(options?.directPublicCoverUrl && cover && parseFileDigest(cover, publicOrigins));
  return {
    id, title: card.name, description: card.summary, controls: card.controls, i18n,
    genre: gameGenres.find(genre => genre === card.genreId) ?? fallback?.genre ?? 'casual',
    style: gameStyles.find(style => style === card.style?.toLowerCase()) ?? styleAliases[card.style ?? ''] ?? fallback?.style ?? null,
    setting: fallback?.setting ?? null, tags: fallback?.tags, playableAd: fallback?.playableAd, remix: card.remix ?? fallback?.remix,
    maxPlayers: card.playerCount ?? 1, multiplayer: (card.playerCount ?? 1) > 1, orientation: card.orientation,
    cover: cover ? (directPublicCover ? cover : '/motion-api/games/' + id + '/catalog-cover/' + publicationId + '.webp') : null,
    playUrl: base + 'index.html', status: 'published', source: 'template', templatePublicationId: publicationId,
    createdAt: card.createdAt ?? fallback?.createdAt ?? '', updatedAt: card.updatedAt ?? fallback?.updatedAt ?? '',
    plays: card.plays ?? fallback?.plays ?? 0, likes: card.likes ?? fallback?.likes ?? 0, dislikes: card.dislikes ?? fallback?.dislikes ?? 0, favorite: false, reaction: 0, remixOf: null,
    ...publishedTaxonomy(card),
  };
}

async function materializePublication(root: string, publication: ReturnType<typeof parsePublication>,
  { online, hasWithdrawal, cardsOnly, committedIds, pinned }: { online?: boolean; hasWithdrawal?: boolean; cardsOnly: boolean; committedIds?: Set<string>; pinned?: boolean }): Promise<SyncResult> {
  const { pub, locale } = publication;
  const environment = pub.environment;
  const releases = path.join(root, environment);
  const issues: GameCatalogIssue[] = [];
  const translations = new Map<string, Map<string, Card>>();
  const duplicates = new Set<string>();
  for (const [language, page] of Object.entries(pub.content)) {
    for (const card of page.games) {
      if (typeof card?.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.id)) {
        issues.push({ id: 'templates', message: 'Invalid game ID in ' + language });
        continue;
      }
      const rows = translations.get(card.id) ?? new Map<string, Card>();
      if (rows.has(language)) duplicates.add(card.id);
      rows.set(language, card);
      translations.set(card.id, rows);
    }
  }
  const templates = path.join(releases, pub.publicationId, 'games');
  const archiveCache = path.join(root, 'objects');
  await mkdir(templates, { recursive: true });
  await mkdir(archiveCache, { recursive: true });
  const existing = new Set((await readdir(templates, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name));
  const stage = await mkdtemp(path.join(releases, '.sync-'));
  let cacheHits = 0, internalDownloads = 0;
  const gameIds = new Set<string>();
  const cards = new Map<string, GameCard>();
  const remaining = translations.entries();
  const errorsById = new Map<string, GameCatalogIssue>();
  const prepareCards = async (worker: string) => {
    const work = path.join(stage, worker);
    await mkdir(work);
    for (const [id, rows] of remaining) {
      const card = rows.get(locale);
      if (committedIds && !committedIds.has(id)) continue;
      if (!card || card.isVisible === false || !isListedGameTemplate(id)) continue;
      if (cardsOnly) {
        try {
          assert(!duplicates.has(id), 'Duplicate game card');
          cards.set(id, await publishedGalleryCard(id, card, rows, environment, pub.publicationId));
          gameIds.add(id);
        } catch (error) { errorsById.set(id, { id, message: (error as Error).message }); }
        continue;
      }
      const staged = path.join(work, 'card');
      try {
        assert(!duplicates.has(id), 'Duplicate game card');
        if (existing.has(id)) {
          // Warm releases may have been materialized before publication taxonomy was supported.
          const taxonomy = publishedTaxonomy(card);
          if (Object.keys(taxonomy).length) {
            const file = path.join(templates, id, 'game.json');
            const game = JSON.parse(await readFile(file, 'utf8'));
            if (Object.entries(taxonomy).some(([key, value]) => !isDeepStrictEqual(game[key], value))) {
              const temp = path.join(work, 'game.json');
              await writeFile(temp, JSON.stringify({ ...game, ...taxonomy }));
              await rename(temp, file);
            }
          }
          gameIds.add(id);
          continue;
        }
        const hit = await materialize(card, rows, archiveCache, work, environment);
        if (hit) cacheHits++;
        else internalDownloads++;
        await rename(staged, path.join(templates, id)).catch(error => {
          if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        });
        gameIds.add(id);
      } catch (error) {
        errorsById.set(id, { id, message: (error as Error).message });
      } finally {
        await rm(staged, { recursive: true, force: true });
      }
    }
  };
  try {
    // Bound simultaneous archives; each worker owns its temporary files.
    const workers = await Promise.allSettled([prepareCards('first'), prepareCards('second')]);
    for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
    const orderedIds = [...translations.keys()].filter(id => gameIds.has(id));
    for (const id of translations.keys()) {
      const issue = errorsById.get(id);
      if (issue) issues.push(issue);
    }
    const release = { environment, publicationId: pub.publicationId, templates, gameIds: new Set(orderedIds), ...(cardsOnly ? { cards } : {}), cacheHits, internalDownloads, issues };
    if (committedIds || (!gameIds.size && issues.length && !hasWithdrawal)) return release;
    if (cardsOnly) {
      // Store small per-game descriptors. Serving a cover should never reparse every language of the release.
      const descriptors = path.join(releases, pub.publicationId, 'rows');
      await mkdir(descriptors, { recursive: true });
      const temp = path.join(stage, 'row.json');
      for (const id of orderedIds) {
        await writeFile(temp, JSON.stringify({ locale, rows: Object.fromEntries(translations.get(id)!) }));
        await rename(temp, path.join(descriptors, id + '.json'));
      }
    }
    const index = path.join(stage, 'listed-games.json');
    // A restored pin keeps the current active index, so withdrawals still apply to it.
    const indexes = [path.join(releases, pub.publicationId, 'listed-games.json'), ...(pinned ? [] : [path.join(releases, 'active-games.json')])];
    for (const file of indexes) {
      await writeFile(index, JSON.stringify(orderedIds));
      await rename(index, file);
    }
    if (online) {
      const temp = path.join(stage, 'publication.json');
      await writeFile(temp, JSON.stringify(pub));
      await rename(temp, path.join(releases, 'publication.json'));
      try { await retireCachedGames(root, pub); }
      catch (error) { issues.push({ id: 'templates', message: 'Prism cache cleanup: ' + (error as Error).message }); }
    }
    return release;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
