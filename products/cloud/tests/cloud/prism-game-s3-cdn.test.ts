import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { zip } from '../../scripts/zip.mjs';
import { mediaDigest } from '../../shared/repository-media.ts';
import { prismCatalogUrl } from '../../shared/prism-publication.ts';
import {
  PRISM_GAME_RESOURCE_ID,
  setPrismPublicationIndex,
} from '../../shared/prism-game-templates.ts';
import {
  prismGameBlobKey,
  prismGameBundleManifestKey,
  readCloudPrismRemixSource,
  resetPrismGameCloudStateForTests,
  setPrismGameObjectStore,
  setPrismGamePublicationObserver,
  type PrismGameObjectStore,
} from '../../shared/prism-game-cloud-store.ts';
import {
  parseSyncPrismGameS3Args,
  syncPrismGameTemplatesToS3,
} from '../../scripts/sync-prism-game-templates-s3.ts';
import { InMemoryAuthStore } from '../../src/auth/store.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { buildPrismGameSyncJobId, validateMediaIngestPayload } from '../../src/infra/queues.ts';
import {
  catalogGameBundleManifestKey,
  isCatalogCasKey,
  isImmutableCasKey,
} from '../../src/infra/storage.ts';
import { processMediaIngestJob, type MediaIngestDeps } from '../../src/workers/media-ingest.ts';
import { createApiApp, type CreateApiAppDeps } from '../../src/entrypoints/api.ts';

class InMemoryPrismObjectStore implements PrismGameObjectStore {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  putBlobCalls = 0;
  putObjectCalls = 0;
  getCalls = 0;
  headCalls = 0;

  async getObjectBuffer(key: string, maxBytes?: number): Promise<Buffer | null> {
    this.getCalls += 1;
    const item = this.objects.get(key);
    if (!item) return null;
    if (maxBytes !== undefined && item.body.byteLength > maxBytes) {
      throw new Error(`Object ${key} exceeds maxBytes ${maxBytes}`);
    }
    return Buffer.from(item.body);
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    this.putObjectCalls += 1;
    this.objects.set(key, { body: Buffer.from(body), contentType });
  }

  async putBlobIfAbsent(key: string, body: Buffer, contentType: string): Promise<{ uploaded: boolean }> {
    this.putBlobCalls += 1;
    if (this.objects.has(key)) return { uploaded: false };
    this.objects.set(key, { body: Buffer.from(body), contentType });
    return { uploaded: true };
  }

  async headObject(key: string): Promise<{ contentLength: number } | null> {
    this.headCalls += 1;
    const item = this.objects.get(key);
    return item ? { contentLength: item.body.byteLength } : null;
  }
}

describe('Stateless Prism Game S3 CAS + CDN Delivery', () => {
  it('recognizes catalog game-bundle manifest keys as immutable catalog CAS keys', () => {
    const sha = 'a'.repeat(64);
    const key = catalogGameBundleManifestKey(sha);
    assert.equal(key, `catalog/game-bundles/v1/${sha}/manifest.json`);
    assert.equal(prismGameBundleManifestKey(sha), key);
    assert.equal(isCatalogCasKey(key), true);
    assert.equal(isImmutableCasKey(key), true);
    assert.equal(isCatalogCasKey('catalog/game-bundles/v0/' + sha + '/manifest.json'), false);
    assert.equal(isCatalogCasKey('catalog/game-bundles/v1/not-a-sha/manifest.json'), false);
  });

  it('parses games:sync-s3 CLI arguments and rejects invalid options', () => {
    const parsed = parseSyncPrismGameS3Args([
      '--env=prod',
      '--publication',
      '00000000-0000-4000-8000-000000000001',
      '--game',
      'sort-stack,sky-runner',
      '--concurrency=6',
      '--dry-run',
      '--force',
    ]);
    assert.deepEqual(parsed, {
      environment: 'prod',
      publicationId: '00000000-0000-4000-8000-000000000001',
      gameIds: ['sort-stack', 'sky-runner'],
      concurrency: 6,
      dryRun: true,
      force: true,
    });
    assert.throws(() => parseSyncPrismGameS3Args(['--env', 'staging']), /Invalid --env/);
    assert.throws(() => parseSyncPrismGameS3Args(['--publication', 'bad']), /Invalid --publication/);
    assert.throws(() => parseSyncPrismGameS3Args(['--concurrency', '99']), /Invalid --concurrency/);
    assert.throws(() => parseSyncPrismGameS3Args(['--unknown']), /Unknown CLI argument/);
  });

  it('pre-unpacks Prism bundles into S3 CAS, deduplicates shared blobs, serves CDN-cacheable play & direct covers with zero disk writes', async (t) => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'opengame-s3-prism-test-'));
    const prismCacheDir = path.join(tempRoot, 'must-never-be-created');
    const internalOrigin = 'https://prism-internal.example.test';
    const appOrigin = 'https://apps.example.test';
    const previewOrigin = 'https://preview.example.test';
    const shellOrigin = 'https://shell.example.test';

    const store = new InMemoryPrismObjectStore();
    const pubIndex = new Map<string, string>();
    setPrismPublicationIndex({
      remember: async (env, pubId, url) => { pubIndex.set(`${env}:${pubId}`, url); },
      lookup: async (env, pubId) => pubIndex.get(`${env}:${pubId}`),
    });
    setPrismGameObjectStore(store);

    const originalEnv = process.env;
    t.after(async () => {
      process.env = originalEnv;
      setPrismGamePublicationObserver(undefined);
      setPrismGameObjectStore(undefined);
      setPrismPublicationIndex(undefined);
      resetPrismGameCloudStateForTests();
      await rm(tempRoot, { recursive: true, force: true });
    });

    process.env = {
      ...originalEnv,
      APP_DEPLOYMENT_MODE: 'cloud',
      APP_PRISM_ENV: 'dev',
      APP_PRISM_CACHE_DIR: prismCacheDir,
      APP_PRISM_INTERNAL_ORIGIN: internalOrigin,
      APP_PRISM_TEMPLATE_DIR: '',
    };

    const coverBytes = await readFile(new URL('../../templates/games/sort-stack/cover.webp', import.meta.url));
    const publicCoverUrl = `https://r.open-design.ai/files/${mediaDigest(coverBytes)}`;
    const internalCoverUrl = `${internalOrigin}/files/${mediaDigest(coverBytes)}`;
    const sharedEngineJs = Buffer.from('window.__SHARED_ENGINE__ = "v1";\n');
    const svgIcon = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>');

    const channel = new URL('.', prismCatalogUrl('dev', PRISM_GAME_RESOURCE_ID));
    const pubAId = '00000000-0000-4000-8000-0000000000a1';
    const pubBId = '00000000-0000-4000-8000-0000000000b2';
    const pubCId = '00000000-0000-4000-8000-0000000000c3';

    const makeArchive = (id: string, label: string, extraJs: string) => {
      const gameJson = Buffer.from(JSON.stringify({
        id,
        title: `${id} ${label}`,
        description: `Description ${label}`,
        controls: 'Tap',
        genre: 'puzzle',
        status: 'published',
        cover: publicCoverUrl,
        remix: {
          skins: [{ id: 'default', name: 'Default' }],
          params: [{ id: 'speed', label: 'Speed', min: 1, max: 5, default: 2, step: 1 }],
        },
      }));
      const bytes = zip([
        { name: 'game.json', data: gameJson },
        { name: 'index.html', data: Buffer.from(`<!doctype html><title>${id} ${label}</title><script src="./engine.js"></script><script src="./game.js"></script>`) },
        { name: 'engine.js', data: sharedEngineJs },
        { name: 'game.js', data: Buffer.from(extraJs) },
        { name: 'assets/icon.svg', data: svgIcon },
        { name: 'publish/secret-record.json', data: Buffer.from('{"secret":true}') },
      ]);
      const sha256 = mediaDigest(bytes);
      return { bytes, sha256, url: `${internalOrigin}/files/${sha256}` };
    };

    const sortStackA = makeArchive('sort-stack', 'PubA', 'console.log("sort-stack A");');
    const skyRunnerA = makeArchive('sky-runner', 'PubA', 'console.log("sky-runner A");');
    const sortStackB = makeArchive('sort-stack', 'PubB', 'console.log("sort-stack B");');

    const archivesByUrl = new Map([
      [sortStackA.url, sortStackA.bytes],
      [skyRunnerA.url, skyRunnerA.bytes],
      [sortStackB.url, sortStackB.bytes],
    ]);

    const versionPath = (id: string) => {
      const version = [pubAId, pubBId, pubCId].indexOf(id) + 1;
      return `versions/0.20261211.${version}/main.json`;
    };
    const mainDocs = new Map<string, object>([
      [new URL(versionPath(pubAId), channel).href, {
        resourceId: PRISM_GAME_RESOURCE_ID,
        environment: 'dev',
        channel: 'default',
        publicationId: pubAId,
        defaultLocale: 'en',
        content: {
          en: {
            pageId: 'templates.game',
            games: [
              {
                id: 'sort-stack', name: 'Sort Stack A', summary: 'Sort rings A', controls: 'Tap',
                genreId: 'puzzle', tagIds: ['format-2d'], badges: ['featured'],
                source: sortStackA.url, coverImageUrl: publicCoverUrl, isVisible: true,
              },
              {
                id: 'sky-runner', name: 'Sky Runner A', summary: 'Run fast A', controls: 'Space',
                genreId: 'arcade',
                source: skyRunnerA.url, coverImageUrl: internalCoverUrl, isVisible: true,
              },
            ],
          },
        },
      }],
      [new URL(versionPath(pubBId), channel).href, {
        resourceId: PRISM_GAME_RESOURCE_ID,
        environment: 'dev',
        channel: 'default',
        publicationId: pubBId,
        defaultLocale: 'en',
        content: {
          en: {
            pageId: 'templates.game',
            games: [
              {
                id: 'sort-stack', name: 'Sort Stack B', summary: 'Sort rings B', controls: 'Tap',
                genreId: 'puzzle', tagIds: ['format-2d'], badges: ['featured'],
                source: sortStackB.url, coverImageUrl: publicCoverUrl, isVisible: true,
              },
              {
                id: 'sky-runner', name: 'Sky Runner B', summary: 'Run fast B (same ZIP)', controls: 'Space',
                genreId: 'arcade',
                source: skyRunnerA.url, coverImageUrl: internalCoverUrl, isVisible: true,
              },
            ],
          },
        },
      }],
      [new URL(versionPath(pubCId), channel).href, {
        resourceId: PRISM_GAME_RESOURCE_ID,
        environment: 'dev',
        channel: 'default',
        publicationId: pubCId,
        defaultLocale: 'en',
        content: {
          en: {
            pageId: 'templates.game',
            games: [
              {
                id: 'sort-stack', name: 'Sort Stack C', summary: 'Withdrawn', controls: 'Tap',
                source: sortStackB.url, coverImageUrl: publicCoverUrl, isVisible: false,
              },
              {
                id: 'sky-runner', name: 'Sky Runner C', summary: 'Still active', controls: 'Space',
                source: skyRunnerA.url, coverImageUrl: internalCoverUrl, isVisible: true,
              },
            ],
          },
        },
      }],
    ]);

    let activePubId = pubAId;
    const archiveDownloads: string[] = [];
    const coverDownloads: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === new URL('manifest.json', channel).href) {
        return Response.json({
          resourceId: PRISM_GAME_RESOURCE_ID,
          environment: 'dev',
          channel: 'default',
          publicationId: activePubId,
          mainUrl: versionPath(activePubId),
        });
      }
      const mainDoc = mainDocs.get(url);
      if (mainDoc) return Response.json(mainDoc);
      const archive = archivesByUrl.get(url);
      if (archive) {
        archiveDownloads.push(url);
        return new Response(new Uint8Array(archive));
      }
      if (url === publicCoverUrl || url === internalCoverUrl) {
        coverDownloads.push(url);
        return new Response(new Uint8Array(coverBytes));
      }
      throw new Error(`Unexpected outbound fetch in test: ${url}`);
    };
    t.mock.method(globalThis, 'fetch', mockFetch);

    // 1. Publish-time dry-run inspects Prism & checks S3 without downloading archives or writing objects.
    const drySummary = await syncPrismGameTemplatesToS3(
      { store },
      { environment: 'dev', dryRun: true, fetchImpl: mockFetch },
    );
    assert.equal(drySummary.publicationId, pubAId);
    assert.equal(drySummary.totalGames, 2);
    assert.equal(drySummary.wouldUnpack, 2);
    assert.equal(drySummary.unpacked, 0);
    assert.deepEqual(archiveDownloads, []);
    assert.equal(store.objects.size, 0);

    // 2. Publish-time real sync unpacks Pub A into S3 CAS and deduplicates shared `engine.js`.
    const syncA = await syncPrismGameTemplatesToS3(
      { store },
      { environment: 'dev', concurrency: 1, fetchImpl: mockFetch },
    );
    assert.equal(syncA.publicationId, pubAId);
    assert.equal(syncA.unpacked, 2);
    assert.equal(syncA.alreadyInS3, 0);
    assert.equal(syncA.failures.length, 0);
    assert.ok(syncA.filesReused >= 2, 'shared engine.js and icon.svg are deduplicated across games');
    assert.equal(archiveDownloads.length, 2);
    assert.ok(store.objects.has(prismGameBundleManifestKey(sortStackA.sha256)));
    assert.ok(store.objects.has(prismGameBlobKey(mediaDigest(sharedEngineJs))));

    // Verify `publish/*` metadata was stripped during unpack.
    const manifestA = JSON.parse(store.objects.get(prismGameBundleManifestKey(sortStackA.sha256))!.body.toString('utf8'));
    assert.equal(manifestA.files['publish/secret-record.json'], undefined);
    assert.equal(manifestA.files['game.json'], undefined);
    assert.ok(manifestA.files['index.html']);

    // 3. Re-running sync is idempotent (0 new downloads).
    const syncARepeat = await syncPrismGameTemplatesToS3(
      { store },
      { environment: 'dev', fetchImpl: mockFetch },
    );
    assert.equal(syncARepeat.alreadyInS3, 2);
    assert.equal(syncARepeat.unpacked, 0);
    assert.equal(archiveDownloads.length, 2);

    // 4. Boot API app wired to S3 object store (zero disk cache).
    const config = parseConfig({
      NODE_ENV: 'test',
      APP_PUBLIC_ORIGIN: appOrigin,
      PREVIEW_PUBLIC_ORIGIN: previewOrigin,
      GAME_PUBLIC_TEMPLATE_EXTRA_FRAME_ANCESTORS: shellOrigin,
      AUTH_MODE: 'oidc',
      PAT_AUTH_ENABLED: 'true',
      OIDC_ISSUER: 'https://idp.example.test',
      OIDC_CLIENT_ID: 'test',
      OIDC_CLIENT_SECRET: 'test',
      SESSION_SECRET: randomUUID(),
      MODEL_GATEWAY_MODE: 'mock',
      LOG_LEVEL: 'error',
      DATABASE_URL: 'postgres://localhost/test',
      REDIS_URL: 'redis://localhost',
    });
    const enqueuedSyncJobs: Array<{ name: string; payload: unknown }> = [];
    const { app } = createApiApp({
      config,
      db: {} as CreateApiAppDeps['db'],
      storage: {} as CreateApiAppDeps['storage'],
      queues: {
        enqueueMediaIngest: async (name: string, payload: unknown) => {
          enqueuedSyncJobs.push({ name, payload });
          return { id: 'mock-job' };
        },
      } as unknown as CreateApiAppDeps['queues'],
      eventBus: {} as CreateApiAppDeps['eventBus'],
      authStore: new InMemoryAuthStore(),
      disableWelcomeBootstrap: true,
      prismGameObjectStore: store,
    });

    // 5. Catalog listing uses direct public CDN URL for public covers and proxy URL only for internal covers.
    const listRes = await app.request(`${appOrigin}/cloud-api/games`);
    assert.equal(listRes.status, 200);
    // Loading a new Prism publication automatically enqueues one deduplicated low-priority background S3 sync job.
    assert.deepEqual(enqueuedSyncJobs, [
      { name: 'sync_prism_game_bundles', payload: { environment: 'dev', publicationId: pubAId, mainUrl: new URL(versionPath(pubAId), channel).href } },
    ]);
    assert.equal(buildPrismGameSyncJobId('dev', pubAId), `prismsync__dev__${pubAId}`);
    assert.deepEqual(
      validateMediaIngestPayload('sync_prism_game_bundles', { environment: 'dev', publicationId: pubAId }),
      { environment: 'dev', publicationId: pubAId },
    );

    // Worker-side execution of sync_prism_game_bundles skips already-present bundles idempotently and unpacks any new ones.
    const workerStorage = {
      getObjectBuffer: async (key: string, maxBytes?: number) => {
        const buf = await store.getObjectBuffer(key, maxBytes);
        if (!buf) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
        return buf;
      },
      putObject: async (key: string, body: Buffer, contentType: string) => store.putObject(key, body, contentType),
      putBlobIfAbsent: async (key: string, body: Buffer, contentType: string) => store.putBlobIfAbsent(key, body, contentType),
      headObject: async (key: string) => store.headObject(key),
    } as unknown as MediaIngestDeps['storage'];
    // A queued pin still names A after the channel rotates to B.
    activePubId = pubBId;
    const queuedPayload = validateMediaIngestPayload('sync_prism_game_bundles', enqueuedSyncJobs[0]!.payload);
    const workerSummary = await processMediaIngestJob(
      {
        db: {} as MediaIngestDeps['db'],
        storage: workerStorage,
        eventBus: {} as MediaIngestDeps['eventBus'],
        logger: createLogger({ level: 'error' }),
        workerId: 'test-media-worker',
      },
      'sync_prism_game_bundles',
      queuedPayload,
    ) as { alreadyInS3: number; unpacked: number; failures: unknown[] };
    assert.equal(workerSummary.alreadyInS3, 2);
    assert.equal(workerSummary.unpacked, 0);
    assert.equal(workerSummary.failures.length, 0);
    const indexed = await syncPrismGameTemplatesToS3(
      { store, publicationIndex: { lookup: async () => new URL(versionPath(pubAId), channel).href } },
      { environment: 'dev', publicationId: pubAId, dryRun: true },
    );
    assert.equal(indexed.publicationId, pubAId);
    await assert.rejects(syncPrismGameTemplatesToS3({ store }, {
      environment: 'dev', publicationId: pubAId, mainUrl: new URL(versionPath(pubBId), channel).href,
    }), /Publication ID mismatch/);
    activePubId = pubAId;
    const listBody = await listRes.json() as { templateSource: string; games: Array<{ id: string; cover: string | null }> };
    assert.equal(listBody.templateSource, 'prism');
    const sortCard = listBody.games.find(g => g.id === 'sort-stack')!;
    const skyCard = listBody.games.find(g => g.id === 'sky-runner')!;
    assert.equal(sortCard.cover, publicCoverUrl, 'public Prism cover goes straight to Cloudflare CDN');
    assert.equal(skyCard.cover, `/motion-api/games/sky-runner/catalog-cover/${pubAId}.webp`);

    // Legacy /catalog-cover/:pin redirects 302 to CDN for public covers (0 API cover downloads!)
    const publicCoverRedirect = await app.request(`${appOrigin}/motion-api/games/sort-stack/catalog-cover/${pubAId}.webp`);
    assert.equal(publicCoverRedirect.status, 302);
    assert.equal(publicCoverRedirect.headers.get('location'), publicCoverUrl);
    assert.equal(coverDownloads.length, 0);

    // Internal-origin covers still serve 200 + 304 from bounded memory LRU (zero disk writes!)
    const internalCoverRes = await app.request(`${appOrigin}/motion-api/games/sky-runner/catalog-cover/${pubAId}.webp`);
    assert.equal(internalCoverRes.status, 200);
    assert.equal(internalCoverRes.headers.get('content-type'), 'image/webp');
    assert.equal(coverDownloads.length, 1);
    const etag = internalCoverRes.headers.get('etag')!;
    const internalCover304 = await app.request(`${appOrigin}/motion-api/games/sky-runner/catalog-cover/${pubAId}.webp`, {
      headers: { 'if-none-match': etag },
    });
    assert.equal(internalCover304.status, 304);
    assert.equal(coverDownloads.length, 1, 'second cover hit serves from memory LRU');

    // 6. Isolated preview play: redirects to tokenless canonical /.publication/<pin>/ URL with CDN caching on static assets!
    const previewUrlRes = await app.request(`${appOrigin}/motion-api/games/sort-stack/preview-url?kind=template&warm=1&templatePublicationId=${pubAId}`);
    assert.equal(previewUrlRes.status, 200);
    const previewMeta = await previewUrlRes.json() as { url: string; isolated: boolean; revision: string };
    assert.equal(previewMeta.isolated, true);
    assert.equal(previewMeta.revision, pubAId);
    assert.equal(new URL(previewMeta.url).origin, previewOrigin);

    const launchRedirect = await app.request(previewMeta.url);
    assert.equal(launchRedirect.status, 302);
    const canonicalPath = launchRedirect.headers.get('location')!;
    assert.equal(canonicalPath, `/motion-api/games/sort-stack/play/.publication/${pubAId}/index.html`);
    assert.ok(!canonicalPath.includes('/~t/'), 'canonical public template URL drops per-user preview token for shared CDN caching');

    const entryRes = await app.request(`${previewOrigin}${canonicalPath}`);
    assert.equal(entryRes.status, 200);
    assert.ok(entryRes.headers.get('content-security-policy')?.endsWith(`frame-ancestors ${appOrigin} ${shellOrigin}`));
    assert.match(await entryRes.text(), /sort-stack PubA/);
    assert.equal(entryRes.headers.get('cache-control'), 'no-store, no-transform');
    assert.equal(entryRes.headers.get('cdn-cache-control'), 'no-store');
    assert.equal(entryRes.headers.get('cloudflare-cdn-cache-control'), 'no-store');
    assert.equal(archiveDownloads.length, 2, 'pre-unpacked S3 bundle requires zero runtime archive downloads');

    // Non-HTML subresources are globally CDN-cacheable (public + immutable, NO edge no-store!)
    const jsRes = await app.request(`${previewOrigin}/motion-api/games/sort-stack/play/.publication/${pubAId}/game.js`);
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers.get('content-security-policy'), `frame-ancestors ${appOrigin};`);
    assert.equal(await jsRes.text(), 'console.log("sort-stack A");');
    assert.equal(jsRes.headers.get('cache-control'), 'public, max-age=86400, s-maxage=604800, immutable');
    assert.equal(jsRes.headers.get('cdn-cache-control'), null);
    assert.equal(jsRes.headers.get('cloudflare-cdn-cache-control'), null);

    // Executable SVG stays non-CDN-cacheable with CSP.
    const svgRes = await app.request(`${previewOrigin}/motion-api/games/sort-stack/play/.publication/${pubAId}/assets/icon.svg`);
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get('cache-control'), 'private, max-age=300');
    assert.equal(svgRes.headers.get('cdn-cache-control'), 'no-store');
    assert.ok(svgRes.headers.get('content-security-policy')?.endsWith(`frame-ancestors ${appOrigin}`));

    // Security fail-closed: unpinned preview origin path without token is STILL 401!
    const unpinnedIsolated = await app.request(`${previewOrigin}/motion-api/games/sort-stack/play/index.html`);
    assert.equal(unpinnedIsolated.status, 401);

    // Security fail-closed: unknown/private game ID under /.publication/<pin>/ is 404!
    const forgedPrivate = await app.request(`${previewOrigin}/motion-api/games/private-user-draft/play/.publication/${pubAId}/index.html`);
    assert.equal(forgedPrivate.status, 404);

    // 7. Play details card (`?details=play`) reads `remix` from S3 manifest without touching disk.
    for (const pin of [undefined, pubAId]) {
      const query = new URLSearchParams({ details: 'play' });
      if (pin) query.set('templatePublicationId', pin);
      const detailCardRes = await app.request(`${appOrigin}/cloud-api/games/sort-stack/card?${query}`);
      assert.equal(detailCardRes.status, 200);
      const detailCard = await detailCardRes.json() as { playDetails?: boolean; remix?: { params?: Array<{ id: string }> }; cover?: string };
      assert.equal(detailCard.remix?.params?.[0]?.id, 'speed');
      assert.equal(detailCard.cover, publicCoverUrl);
      if (!pin) assert.equal(detailCard.playDetails, true);
    }

    // 8. Self-healing on-demand unpack: rotate to Pub B BEFORE running games:sync-s3!
    activePubId = pubBId;
    const nowPlus6Min = Date.now() + 6 * 60_000;
    t.mock.method(Date, 'now', () => nowPlus6Min);

    const [entryB1, entryB2] = await Promise.all([
      app.request(`${previewOrigin}/motion-api/games/sort-stack/play/.publication/${pubBId}/index.html`),
      app.request(`${previewOrigin}/motion-api/games/sort-stack/play/.publication/${pubBId}/game.js`),
    ]);
    assert.equal(entryB1.status, 200);
    assert.match(await entryB1.text(), /sort-stack PubB/);
    assert.equal(entryB2.status, 200);
    assert.equal(await entryB2.text(), 'console.log("sort-stack B");');
    assert.equal(archiveDownloads.length, 3, 'concurrent cold requests coalesce into exactly one in-memory S3 unpack');
    assert.ok(store.objects.has(prismGameBundleManifestKey(sortStackB.sha256)));

    // 9. Historical pin A still works after rotation to B (and restores on a cold replica via PrismPublicationIndex!).
    resetPrismGameCloudStateForTests();
    const restoredPinA = await app.request(`${previewOrigin}/motion-api/games/sort-stack/play/.publication/${pubAId}/game.js`);
    assert.equal(restoredPinA.status, 200);
    assert.equal(await restoredPinA.text(), 'console.log("sort-stack A");');

    // 10. Stateless Remix & direct GameProjects template inspection (detail/files/read/export) all run off S3 with zero disk!
    const remixSource = await readCloudPrismRemixSource('dev', 'sort-stack', pubAId);
    assert.ok(remixSource);
    assert.equal(remixSource.game.title, 'Sort Stack A');
    assert.equal(remixSource.files.get('game.js')?.toString('utf8'), 'console.log("sort-stack A");');
    assert.equal(remixSource.files.has('publish/secret-record.json'), false);
    const remixGameJson = JSON.parse(remixSource.files.get('game.json')!.toString('utf8'));
    assert.equal(remixGameJson.title, 'Sort Stack A');
    assert.ok(remixSource.files.has(remixGameJson.cover), 'materialized cover bytes included for independent Shelf remix');

    const workspaceDir = path.join(tempRoot, 'agent-ws');
    // Computed specifier keeps `tsc -p tsconfig.cloud.json` from pulling root `game-projects.ts` into strict cloud checks.
    const gameProjectsModPath = '../../' + 'game-projects.ts';
    const { GameProjects } = await import(gameProjectsModPath) as {
      GameProjects: new (dir: string) => {
        get(id: string, pin?: string, playDetails?: boolean): Promise<{ templatePublicationId?: string; playDetails?: boolean; remix?: { params?: Array<{ id: string }> } }>;
        files(id: string): Promise<Array<{ path: string; bytes: number }>>;
        read(id: string, rel: string): Promise<{ path: string; content: string }>;
        detail(id: string, opts?: { foldFiles?: boolean; includeAssetManifest?: boolean }): Promise<{ id: string; files: Array<{ path: string }> }>;
        exportZip(id: string): Promise<{ filename: string; data: Buffer }>;
      };
    };
    const gameProjects = new GameProjects(workspaceDir);
    assert.equal((await gameProjects.get('sort-stack')).remix?.params?.[0]?.id, undefined);
    for (const pin of [undefined, pubAId]) {
      const detail = await gameProjects.get('sort-stack', pin, true);
      assert.equal(detail.templatePublicationId, pin ?? pubBId);
      assert.equal(detail.remix?.params?.[0]?.id, 'speed');
      if (!pin) assert.equal(detail.playDetails, true);
    }
    const listedFiles = await gameProjects.files('sort-stack');
    assert.ok(listedFiles.some(f => f.path === 'game.js'));
    assert.ok(listedFiles.some(f => f.path === 'index.html'));
    const readSource = await gameProjects.read('sort-stack', 'game.js');
    assert.equal(readSource.content, 'console.log("sort-stack B");');
    const templateDetail = await gameProjects.detail('sort-stack', { foldFiles: false, includeAssetManifest: true });
    assert.equal(templateDetail.id, 'sort-stack');
    assert.ok(templateDetail.files.some((f: { path: string }) => f.path === 'engine.js'));
    const exportedZip = await gameProjects.exportZip('sort-stack');
    assert.ok(exportedZip.data.byteLength > 0);

    // 11. Withdrawal enforcement: rotate to Pub C (hiding sort-stack) -> old pins A & B IMMEDIATELY return 404!
    activePubId = pubCId;
    const nowPlus12Min = nowPlus6Min + 6 * 60_000;
    t.mock.method(Date, 'now', () => nowPlus12Min);
    // First catalog request after TTL triggers background SWR refresh; wait for refresh to land.
    await app.request(`${appOrigin}/cloud-api/games`);
    await new Promise(resolve => setTimeout(resolve, 25));
    const listAfterWithdraw = await app.request(`${appOrigin}/cloud-api/games`);
    assert.equal(listAfterWithdraw.status, 200);
    assert.deepEqual((await listAfterWithdraw.json() as { games: Array<{ id: string }> }).games.map(g => g.id), ['sky-runner']);

    assert.equal((await app.request(`${previewOrigin}/motion-api/games/sort-stack/play/.publication/${pubAId}/index.html`)).status, 404);
    assert.equal((await app.request(`${previewOrigin}/motion-api/games/sort-stack/play/.publication/${pubBId}/game.js`)).status, 404);
    assert.equal((await app.request(`${appOrigin}/motion-api/games/sort-stack/catalog-cover/${pubAId}.webp`)).status, 404);
    assert.equal(await readCloudPrismRemixSource('dev', 'sort-stack', pubAId), undefined);

    // 12. ZERO DISK PROOF: APP_PRISM_CACHE_DIR was NEVER even created!
    assert.equal(existsSync(prismCacheDir), false, 'cloud S3 mode must never create or write to APP_PRISM_CACHE_DIR');
  });
});
