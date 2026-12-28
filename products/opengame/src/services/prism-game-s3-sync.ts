import assert from 'node:assert/strict';
import { isListedGameTemplate } from '../../shared/game-contract.ts';
import {
  prismGameBundleManifestKey,
  unpackPrismGameArchiveToObjectStore,
  type PrismGameObjectStore,
} from '../../shared/prism-game-cloud-store.ts';
import {
  allowedPublicFileOrigins,
  isGamePublicationId,
  parseFileDigest,
  parsePrismGamePublication,
  PRISM_GAME_RESOURCE_ID,
  publishedPrismGameSource,
  versionMainUrl,
  type PrismGameRawCard,
  type PrismPublicationIndex,
} from '../../shared/prism-game-templates.ts';
import { matchesPrismPublication, optionalPrismInternalOrigin, prismCatalogUrl } from '../../shared/prism-publication.ts';
import { boundedMediaBody } from '../../shared/repository-media.ts';
import type { Logger } from '../infra/logger.ts';

const DEFAULT_CONCURRENCY = 4;
const CATALOG_TIMEOUT_MS = 15_000;
const GAME_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface SyncPrismGameS3Options {
  environment: 'dev' | 'prod';
  publicationId?: string;
  mainUrl?: string;
  gameIds?: readonly string[];
  concurrency?: number;
  dryRun?: boolean;
  force?: boolean;
  fetchImpl?: typeof fetch;
}

export interface SyncPrismGameS3Deps {
  store: PrismGameObjectStore;
  publicationIndex?: Pick<PrismPublicationIndex, 'lookup'>;
  logger?: Logger;
}

export interface SyncPrismGameS3Failure {
  readonly gameId: string;
  readonly message: string;
}

export interface SyncPrismGameS3Summary {
  readonly environment: 'dev' | 'prod';
  readonly publicationId: string;
  readonly dryRun: boolean;
  readonly totalGames: number;
  readonly alreadyInS3: number;
  readonly unpacked: number;
  readonly wouldUnpack: number;
  readonly skippedLegacy: number;
  readonly filesUploaded: number;
  readonly filesReused: number;
  readonly failures: readonly SyncPrismGameS3Failure[];
}

function isLegacyPlayOnlyRecord(card: PrismGameRawCard, sourceSha256: string, environment: string): boolean {
  const internal = optionalPrismInternalOrigin();
  return Boolean(
    card.source &&
    !(internal && parseFileDigest(card.source, new Set([internal]))) &&
    card.url &&
    parseFileDigest(card.url, allowedPublicFileOrigins(environment)) === sourceSha256,
  );
}

/**
 * Publish-time / background pre-unpacker: reads a Prism game publication and unpacks every visible
 * game archive purely in memory into content-addressed S3 CAS (`catalog/blobs/<sha256>`) plus an
 * atomic bundle manifest (`catalog/game-bundles/v1/<sourceSha256>/manifest.json`).
 * Already-unpacked archives are skipped via `headObject`, making repeated runs idempotent and fast.
 */
export async function syncPrismGameTemplatesToS3(
  deps: SyncPrismGameS3Deps,
  options: SyncPrismGameS3Options,
): Promise<SyncPrismGameS3Summary> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const logger = deps.logger;
  const channel = new URL('.', prismCatalogUrl(options.environment, PRISM_GAME_RESOURCE_ID));

  let versionUrl: URL;
  let expectedPublicationId: string;
  if (options.mainUrl) {
    assert(isGamePublicationId(options.publicationId), 'A version URL requires a publication ID');
    expectedPublicationId = options.publicationId;
    versionUrl = versionMainUrl(channel, options.mainUrl);
  } else {
    const manifestRes = await fetchImpl(new URL('manifest.json', channel).href, {
      redirect: 'error',
      signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
    });
    const manifest = JSON.parse((await boundedMediaBody(manifestRes, 128 * 1024)).toString('utf8'));
    assert(
      matchesPrismPublication(manifest, options.environment, PRISM_GAME_RESOURCE_ID)
        && isGamePublicationId(manifest.publicationId),
      'Invalid game manifest',
    );
    expectedPublicationId = options.publicationId ?? manifest.publicationId;
    const mainUrl = expectedPublicationId === manifest.publicationId
      ? manifest.mainUrl
      : await deps.publicationIndex?.lookup(options.environment, expectedPublicationId);
    assert(mainUrl, `No recorded version URL for Prism publication ${expectedPublicationId}`);
    versionUrl = versionMainUrl(channel, mainUrl);
  }

  const mainRes = await fetchImpl(versionUrl.href, {
    redirect: 'error',
    signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
  });
  const parsed = parsePrismGamePublication(await boundedMediaBody(mainRes, 16 * 1024 * 1024), options.environment);
  assert.equal(parsed.pub.publicationId, expectedPublicationId, 'Publication ID mismatch');

  const translations = new Map<string, Map<string, PrismGameRawCard>>();
  for (const [language, page] of Object.entries(parsed.pub.content)) {
    for (const card of page.games) {
      if (typeof card?.id !== 'string' || !GAME_ID_RE.test(card.id)) continue;
      const rows = translations.get(card.id) ?? new Map<string, PrismGameRawCard>();
      rows.set(language, card);
      translations.set(card.id, rows);
    }
  }

  const filter = options.gameIds ? new Set(options.gameIds) : null;
  const targets: Array<{ id: string; card: PrismGameRawCard; rows: Map<string, PrismGameRawCard> }> = [];
  for (const [id, rows] of translations) {
    if (filter && !filter.has(id)) continue;
    const card = rows.get(parsed.locale);
    if (!card || card.isVisible === false || !isListedGameTemplate(id)) continue;
    targets.push({ id, card, rows });
  }

  let alreadyInS3 = 0;
  let unpacked = 0;
  let wouldUnpack = 0;
  let skippedLegacy = 0;
  let filesUploaded = 0;
  let filesReused = 0;
  const failures: SyncPrismGameS3Failure[] = [];

  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, targets.length || 1));

  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (cursor < targets.length) {
        const target = targets[cursor++];
        try {
          const { hash: sourceSha256, archiveUrl } = publishedPrismGameSource(target.rows, options.environment);
          if (isLegacyPlayOnlyRecord(target.card, sourceSha256, options.environment)) {
            skippedLegacy += 1;
            continue;
          }

          const manifestKey = prismGameBundleManifestKey(sourceSha256);
          if (!options.force) {
            const existing = await deps.store.headObject(manifestKey);
            if (existing && existing.contentLength > 0) {
              alreadyInS3 += 1;
              continue;
            }
          }

          if (options.dryRun) {
            wouldUnpack += 1;
            logger?.info('Would unpack Prism game bundle to S3', {
              gameId: target.id,
              sourceSha256,
              manifestKey,
            });
            continue;
          }

          const result = await unpackPrismGameArchiveToObjectStore({
            store: deps.store,
            gameId: target.id,
            sourceSha256,
            archiveUrl,
            force: options.force,
            fetchImpl,
          });
          if (result.alreadyPresent) {
            alreadyInS3 += 1;
          } else {
            unpacked += 1;
            filesUploaded += result.filesUploaded;
            filesReused += result.filesReused;
            logger?.info('Unpacked Prism game bundle to S3', {
              gameId: target.id,
              sourceSha256,
              filesUploaded: result.filesUploaded,
              filesReused: result.filesReused,
            });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          failures.push({ gameId: target.id, message });
          logger?.warn('Failed to sync Prism game bundle to S3', { gameId: target.id, error: message });
        }
      }
    }),
  );

  return {
    environment: options.environment,
    publicationId: parsed.pub.publicationId,
    dryRun: Boolean(options.dryRun),
    totalGames: targets.length,
    alreadyInS3,
    unpacked,
    wouldUnpack,
    skippedLegacy,
    filesUploaded,
    filesReused,
    failures,
  };
}
