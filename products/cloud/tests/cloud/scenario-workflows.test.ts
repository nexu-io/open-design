import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { apiUrl } from '../../shared/api-paths.ts';
import type { AuthEnv } from '../../src/auth/index.ts';
import { registerScenarioBundleRoutes, runCloudScenario } from '../../src/entrypoints/cloud-scenarios.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { WorkUsableMilestoneService } from '../../src/services/work-usable-milestones.ts';
import type {
  ScenarioBundleDownload,
  ScenarioBundleStore,
  ScenarioReceipt,
  ScenarioRecordStore,
  StoredScenarioBundle,
} from '../../src/contracts/scenario-store.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import { createPgScenarioStores } from '../../src/services/scenario-stores.ts';
import { readProjectZip } from '../../shared/project-zip.ts';
import type { ScenarioRun } from '../../shared/scenario-runs.ts';

function createInMemoryScenarioStore(): ScenarioRecordStore {
  const runs = new Map<string, Record<string, unknown>>();
  const receipts = new Map<string, ScenarioReceipt>();
  const bundles = new Map<string, { meta: StoredScenarioBundle; bytes: Buffer }>();
  let chain = Promise.resolve();

  const bundleStore: ScenarioBundleStore = {
    async saveBundle({ bundleId, runId, filename, bytes, receipt }) {
      const storageKey = `mem/bundles/${bundleId}.zip`;
      bundles.set(bundleId, {
        meta: { bundleId, runId, filename, sizeBytes: bytes.length, storageKey, receipt },
        bytes: Buffer.from(bytes),
      });
      return { storageKey };
    },
    async hasBundle(bundleId) {
      return bundles.has(bundleId);
    },
    async readBundleMetadata(bundleId) {
      return bundles.get(bundleId)?.meta ?? null;
    },
    async openBundleStream(bundleId): Promise<ScenarioBundleDownload | null> {
      const entry = bundles.get(bundleId);
      if (!entry) return null;
      return {
        filename: entry.meta.filename,
        sizeBytes: entry.bytes.length,
        stream: Readable.from([entry.bytes]),
      };
    },
  };

  return {
    async list() {
      return [...runs.values()];
    },
    async read(runId) {
      return runs.get(runId) ?? null;
    },
    async save(run) {
      runs.set(run.id, structuredClone(run) as unknown as Record<string, unknown>);
    },
    async readReceipt(scope, requestId) {
      return receipts.get(`${scope}:${requestId}`) ?? null;
    },
    async writeReceipt(scope, requestId, receipt) {
      const key = `${scope}:${requestId}`;
      if (!receipts.has(key)) receipts.set(key, receipt);
    },
    withLock<T>(work: () => Promise<T>): Promise<T> {
      const next = chain.then(work, work);
      chain = next.then(() => undefined, () => undefined);
      return next;
    },
    bundles: bundleStore,
  };
}

function createMemoryStoragePort(): StoragePort {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  return {
    async putObject(key, body, contentType) {
      const buf = Buffer.isBuffer(body)
        ? body
        : typeof body === 'string'
          ? Buffer.from(body)
          : body instanceof Uint8Array
            ? Buffer.from(body)
            : await (async () => {
                const chunks: Buffer[] = [];
                for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
                return Buffer.concat(chunks);
              })();
      objects.set(key, { body: buf, contentType });
    },
    async putBlobIfAbsent(key, body, contentType) {
      if (objects.has(key)) return { uploaded: false };
      objects.set(key, { body: Buffer.from(body), contentType });
      return { uploaded: true };
    },
    async getObjectBuffer(key) {
      const entry = objects.get(key);
      if (!entry) throw new Error(`Missing object: ${key}`);
      return Buffer.from(entry.body);
    },
    async getObjectStream(key) {
      const entry = objects.get(key);
      if (!entry) throw new Error(`Missing object: ${key}`);
      return {
        stream: Readable.from([entry.body]),
        contentLength: entry.body.length,
        contentType: entry.contentType,
      };
    },
    async getObjectStreamIfExists(key) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        stream: Readable.from([entry.body]),
        contentLength: entry.body.length,
        contentType: entry.contentType,
      };
    },
    async headObject(key) {
      const entry = objects.get(key);
      if (!entry) return null;
      return { contentLength: entry.body.length, contentType: entry.contentType };
    },
    async deleteObject(key) {
      objects.delete(key);
    },
    async deletePrefix(prefix) {
      let count = 0;
      for (const k of [...objects.keys()]) {
        if (k.startsWith(prefix)) {
          objects.delete(k);
          count += 1;
        }
      }
      return count;
    },
    async presignPut(key) {
      return `https://storage.example/${key}`;
    },
    async presignGet(key) {
      return `https://storage.example/${key}`;
    },
    async ensureBucketAndCors() {},
  };
}

test('ScenarioRuns diskless cloud mode: CRUD, generation sync, ZIP bundle export, and conflict handling without disk access', async () => {
  const { ScenarioRuns, scenarioOperation } = await import(
    new URL('../../gateway/scenario-runs.ts', import.meta.url).href
  );
  const store = createInMemoryScenarioStore();
  // Point dataDirectory to an unwritable/nonexistent path to prove zero disk writes occur in cloud mode.
  const runs = new ScenarioRuns('/nonexistent/cloud-diskless-scenarios', undefined, undefined, store);

  const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const sampleSha = createHash('sha256').update(samplePng).digest('hex');
  const assetId = randomUUID();
  const versionId = randomUUID();
  const jobId = randomUUID();

  const host = {
    origin: () => 'https://apps.open-design.example',
    assets: async (input: Record<string, unknown>) => {
      if (input.action === 'generate') {
        return { job: { id: jobId, state: 'queued', phase: 'queued' } };
      }
      if (input.action === 'status') {
        return {
          job: {
            id: jobId,
            state: 'completed',
            libraryAssets: [{ assetId, versionId }],
          },
        };
      }
      return {};
    },
    resolveAsset: async () => ({
      asset: { id: assetId, name: 'Hero shot', modality: 'image' },
      version: { id: versionId, name: 'v1', sha256: sampleSha },
      filename: 'hero.png',
    }),
    readAssetBytes: async () => ({ data: samplePng, filename: 'hero.png' }),
    readMotionCatalog: async () => ({ projects: [], sessions: [] }),
    createMotionProject: async () => ({ projectId: randomUUID(), sessionId: null, previewUrl: '' }),
    exportMotionArchive: async () => ({ archiveId: randomUUID() }),
  };

  // 1. Catalog
  const cat = await scenarioOperation(runs, { command: 'catalog' }, host);
  assert.ok(Array.isArray(cat.scenarios) && cat.scenarios.some((s: { id: string }) => s.id === 'black-friday'));

  // 2. Create + idempotent replay
  const created = await scenarioOperation(runs, {
    command: 'create',
    requestId: 'req-create-1',
    scenarioId: 'black-friday',
    title: 'Cloud Ads Launch',
    brief: { productName: 'AeroNote', idea: 'Flash sale kit' },
    locale: 'zh-CN',
  }, host);
  const run = created.run as ScenarioRun;
  assert.equal(run.scenarioId, 'black-friday');
  assert.equal(run.revision, 1);

  const replayed = await scenarioOperation(runs, {
    command: 'create',
    requestId: 'req-create-1',
    scenarioId: 'black-friday',
    title: 'Cloud Ads Launch',
    brief: { productName: 'AeroNote', idea: 'Flash sale kit' },
    locale: 'zh-CN',
  }, host);
  assert.equal((replayed.run as ScenarioRun).id, run.id);

  // 3. List & Get
  const listed = await scenarioOperation(runs, { command: 'list' }, host);
  assert.equal(listed.runs.length, 1);
  assert.equal(listed.runs[0].id, run.id);

  // 4. Update brief + conflict check on stale revision
  const updated = await scenarioOperation(runs, {
    command: 'update_brief',
    runId: run.id,
    expectedRevision: 1,
    requestId: 'req-brief-1',
    brief: { salePrice: '$49' },
  }, host);
  assert.equal((updated.run as ScenarioRun).revision, 2);

  await assert.rejects(
    scenarioOperation(runs, {
      command: 'update_brief',
      runId: run.id,
      expectedRevision: 1,
      requestId: 'req-brief-stale',
      brief: { salePrice: '$39' },
    }, host),
    /SCENARIO_CONFLICT/,
  );

  // 5. Generate + Sync attaches media asset into pool
  const gen = await scenarioOperation(runs, {
    command: 'generate',
    runId: run.id,
    expectedRevision: 2,
    requestId: 'req-gen-1',
    stepId: 'product-images',
    modality: 'image',
    model: 'opendesign:nano-banana-3',
    prompt: 'Studio hero product shot',
  }, host);
  assert.equal((gen.run as ScenarioRun).revision, 3);

  const synced = await scenarioOperation(runs, { command: 'sync', runId: run.id }, host);
  const syncedRun = synced.run as ScenarioRun;
  assert.equal(syncedRun.pool.length, 1);
  assert.equal(syncedRun.pool[0]?.ref.type, 'asset');

  // 6. Export ZIP bundle stored in ScenarioBundleStore (no local disk) and readable via stream
  const exported = await scenarioOperation(runs, {
    command: 'export',
    runId: run.id,
    requestId: 'req-export-1',
  }, host);
  const receipt = exported.bundle;
  assert.equal(receipt.archivePath, '');
  assert.equal(receipt.downloadUrl, `/motion-api/scenarios/bundles/${receipt.bundleId}/file`);
  assert.ok(receipt.signedDownloadUrl?.includes('expires=') && receipt.signedDownloadUrl?.includes('sig='));
  assert.ok(typeof receipt.downloadExpiresAt === 'number' && receipt.downloadExpiresAt > Date.now());
  assert.equal(await store.bundles.hasBundle(receipt.bundleId), true);

  const download = await store.bundles.openBundleStream(receipt.bundleId);
  assert.ok(download);
  const chunks: Buffer[] = [];
  for await (const chunk of download.stream) chunks.push(Buffer.from(chunk as Uint8Array));
  const zipBytes = Buffer.concat(chunks);
  const unpacked = readProjectZip(zipBytes);
  assert.ok([...unpacked.keys()].some(k => k.endsWith('/manifest.json')));
  assert.ok([...unpacked.keys()].some(k => k.endsWith('/brief/brief.md')));
  assert.ok([...unpacked.keys()].some(k => k.includes('/media/images/')));

  // 7. Clean UNSUPPORTED when Design Studio is not configured on host
  await assert.rejects(
    scenarioOperation(runs, {
      command: 'create_page',
      runId: run.id,
      expectedRevision: syncedRun.revision,
      requestId: 'req-page-1',
      stepId: 'detail-page',
      mode: 'starter',
    }, host),
    /UNSUPPORTED/,
  );

  // 8. Cloud `cancelling` media job state stays pending until `sync` observes terminal `cancelled`
  const cancelJobId = randomUUID();
  let cancelStatusState: 'cancelling' | 'cancelled' = 'cancelling';
  const cancelHost = {
    ...host,
    assets: async (input: Record<string, unknown>) => {
      if (input.action === 'generate') {
        return { job: { id: cancelJobId, state: 'running', phase: 'running' } };
      }
      if (input.action === 'cancel') {
        return { job: { id: cancelJobId, state: 'cancelling' } };
      }
      if (input.action === 'status') {
        return { job: { id: cancelJobId, state: cancelStatusState } };
      }
      return {};
    },
  };
  const genForCancel = await scenarioOperation(runs, {
    command: 'generate',
    runId: run.id,
    expectedRevision: syncedRun.revision,
    requestId: 'req-gen-cancel',
    stepId: 'product-images',
    modality: 'image',
    model: 'opendesign:nano-banana-3',
    prompt: 'Cancel me',
  }, cancelHost);
  const cancelIterId = genForCancel.iteration.id as string;
  const afterCancel = await scenarioOperation(runs, {
    command: 'cancel',
    runId: run.id,
    expectedRevision: (genForCancel.run as ScenarioRun).revision,
    requestId: 'req-cancel-1',
    stepId: 'product-images',
    iterationId: cancelIterId,
  }, cancelHost);
  const cancellingIter = (afterCancel.run as ScenarioRun).steps['product-images'].iterations.find(it => it.id === cancelIterId);
  assert.equal(cancellingIter?.job?.state, 'cancelling');

  // List summary counts `cancelling` as a pending job
  const listedWhileCancelling = await scenarioOperation(runs, { command: 'list' }, cancelHost);
  assert.equal(listedWhileCancelling.runs[0].pendingJobs, 1);

  // Sync polls `cancelling` and transitions it to terminal `cancelled`
  cancelStatusState = 'cancelled';
  const afterSyncCancel = await scenarioOperation(runs, { command: 'sync', runId: run.id }, cancelHost);
  const finalIter = (afterSyncCancel.run as ScenarioRun).steps['product-images'].iterations.find(it => it.id === cancelIterId);
  assert.equal(finalIter?.job?.state, 'cancelled');
  const listedAfterCancelled = await scenarioOperation(runs, { command: 'list' }, cancelHost);
  assert.equal(listedAfterCancelled.runs[0].pendingJobs, 0);

  // 9. DesignError failures from host.design (missing template / deleted project) map cleanly to CloudError (404/400/409/501)
  const { DesignError } = await import(new URL('../../design-projects.ts', import.meta.url).href);
  const { mapScenarioErrorToCloudError } = await import('../../src/entrypoints/api.ts');
  const { isCloudError } = await import('../../src/contracts/errors.ts');
  const missingDesignHost = {
    ...host,
    design: {
      create: async () => {
        throw new DesignError('NOT_FOUND', 'Design template missing-tpl not found');
      },
      get: async () => {
        throw new DesignError('NOT_FOUND', 'Design project deleted-proj not found');
      },
    },
  };
  await assert.rejects(
    scenarioOperation(runs, {
      command: 'create_page',
      runId: run.id,
      expectedRevision: (afterSyncCancel.run as ScenarioRun).revision,
      requestId: 'req-missing-tpl',
      stepId: 'detail-page',
      mode: 'template',
      templateId: 'missing-tpl',
    }, missingDesignHost),
    /INVALID_ARGUMENT:.*missing-tpl/,
  );
  assert.throws(
    () => mapScenarioErrorToCloudError(new DesignError('NOT_FOUND', 'Design project missing')),
    (err: unknown) => isCloudError(err) && err.code === 'NOT_FOUND' && err.status === 404 && err.applied === false,
  );
  assert.throws(
    () => mapScenarioErrorToCloudError(new DesignError('VERSION_CONFLICT', 'Revision mismatch')),
    (err: unknown) => isCloudError(err) && err.code === 'VERSION_CONFLICT' && err.status === 409,
  );
});

test('PostgreSQL scenario stores: multi-replica runs, per-user isolation, receipts, advisory locks, and S3 bundles',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const storage = createMemoryStoragePort();
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const other = { workspaceId: owner.workspaceId, userId: randomUUID() };
    const { pool } = handle;

    try {
      for (const user of [owner.userId, other.userId]) {
        await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [user, user]);
      }
      await pool.query(
        'INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)',
        [owner.workspaceId, owner.workspaceId, owner.userId],
      );

      const stores = createPgScenarioStores(handle.db, storage);
      const a = stores.forOwner(owner);
      const b = stores.forOwner(owner);
      const theirs = stores.forOwner(other);

      const runId = randomUUID();
      const record = {
        schemaVersion: 1,
        id: runId,
        scenarioId: 'black-friday',
        title: 'Promo Kit',
        revision: 1,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 1000,
        locale: 'en',
        brief: {},
        activeStepId: 'brief',
        steps: {},
        pool: [],
      };
      await a.save(record);
      assert.deepEqual(await b.read(runId), record);
      assert.equal((await b.list()).length, 1);
      assert.deepEqual(await theirs.list(), [], 'scenario runs are isolated per user');

      await b.save({ ...record, revision: 2, updatedAt: 2000, title: 'Updated' });
      assert.equal((await a.read(runId))?.title, 'Updated');

      // Receipts: first writer wins and scoped per user
      assert.equal(await a.readReceipt('create', 'req-1'), null);
      await a.writeReceipt('create', 'req-1', { inputHash: 'a'.repeat(64), result: { ok: 1 } });
      await b.writeReceipt('create', 'req-1', { inputHash: 'b'.repeat(64), result: { ok: 2 } });
      assert.deepEqual(await b.readReceipt('create', 'req-1'), { inputHash: 'a'.repeat(64), result: { ok: 1 } });
      assert.equal(await theirs.readReceipt('create', 'req-1'), null);

      // Bundles: persisted to PG + StoragePort, isolated per user
      const bundleId = randomUUID();
      const payload = Buffer.from('PK\x03\x04test-zip');
      await a.bundles.saveBundle({
        bundleId,
        runId,
        filename: 'promo.zip',
        bytes: payload,
        receipt: { bundleId, filename: 'promo.zip', bytes: payload.length },
      });
      assert.equal(await b.bundles.hasBundle(bundleId), true);
      assert.equal(await theirs.bundles.hasBundle(bundleId), false);
      const streamRes = await b.bundles.openBundleStream(bundleId);
      assert.ok(streamRes);
      const chunks: Buffer[] = [];
      for await (const chunk of streamRes.stream) chunks.push(Buffer.from(chunk as Uint8Array));
      assert.deepEqual(Buffer.concat(chunks), payload);
      assert.equal(await theirs.bundles.openBundleStream(bundleId), null);

      // Advisory lock serializes same-user writes across replicas without blocking other users
      const order: string[] = [];
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const first = a.withLock(async () => { order.push('a-start'); await held; order.push('a-end'); });
      await new Promise(resolve => setTimeout(resolve, 50));
      const second = b.withLock(async () => { order.push('b'); });
      await theirs.withLock(async () => { order.push('theirs'); });
      release();
      await Promise.all([first, second]);
      assert.deepEqual(order, ['a-start', 'theirs', 'a-end', 'b']);
    } finally {
      await pool.query('DELETE FROM workspaces WHERE id = $1', [owner.workspaceId]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[owner.userId, other.userId]]).catch(() => {});
      await handle.close();
    }
  });

test('cloud scenario bundle download-link caps JSON body at 64 KB and rejects malformed JSON', async () => {
  const store = createInMemoryScenarioStore();
  const storage = createMemoryStoragePort();
  const runId = randomUUID();
  const bundleId = randomUUID();
  const payload = Buffer.from('PK\x03\x04tiny');
  await store.bundles.saveBundle({
    bundleId,
    runId,
    filename: 'promo.zip',
    bytes: payload,
    receipt: { bundleId, filename: 'promo.zip', bytes: payload.length },
  });

  const app = new Hono<AuthEnv>();
  const owner = { workspaceId: randomUUID(), userId: randomUUID() };
  registerScenarioBundleRoutes(
    app,
    async (c, next) => {
      c.set('auth', {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        role: 'owner',
        scopes: ['assets:read', 'projects:read'],
        authMode: 'oidc',
        authMethod: 'session_cookie',
        entry: 'web',
      });
      await next();
    },
    { forOwner: () => store },
    storage,
    'test-signing-secret',
  );

  const downloadLinkPath = apiUrl(`scenarios/bundles/${bundleId}/download-link`);
  const oversized = JSON.stringify({ runId, pad: 'x'.repeat(70 * 1024) });
  const tooLargeRes = await app.request(downloadLinkPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: oversized,
  });
  assert.equal(tooLargeRes.status, 413);
  assert.equal((await tooLargeRes.json()).error, 'BODY_TOO_LARGE');

  const malformedRes = await app.request(downloadLinkPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not-valid-json',
  });
  assert.equal(malformedRes.status, 400);
  assert.equal((await malformedRes.json()).error, 'INVALID_BODY');

  const okRes = await app.request(downloadLinkPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId }),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.runId, runId);
  assert.ok(okBody.signedDownloadUrl);
});

test('runCloudScenario emits authoritative OpenDesign 2.0 work_created (deduped on replay) and export_finished (success & failure)', async () => {
  const store = createInMemoryScenarioStore();
  const captured: Array<Record<string, unknown>> = [];
  const dropped: Array<{ reason: string; detail: unknown }> = [];
  const posthogFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { batch?: Array<Record<string, unknown>> };
    if (Array.isArray(body.batch)) {
      captured.push(...body.batch);
    }
    return new Response(JSON.stringify({ status: 1 }), { status: 200 });
  }) as typeof fetch;

  const cloudTracking = createCloudTracking(
    '2.0.0-test',
    {
      APP_TRACKING_ENABLED: '1',
      APP_TRACKING_ENV: 'test',
      APP_POSTHOG_TOKEN: ['phc', 'scenariotest1234'].join('_'),
    },
    {
      posthogFetch,
      onDroppedEvent: (reason, detail) => dropped.push({ reason, detail }),
    },
  );
  const milestones = new WorkUsableMilestoneService(null);
  const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const sampleSha = createHash('sha256').update(samplePng).digest('hex');
  const assetId = randomUUID();
  const versionId = randomUUID();

  const auth = {
    workspaceId: randomUUID(),
    externalWorkspaceId: 'ext_ws_123',
    workspaceType: 'personal' as const,
    userId: randomUUID(),
    appUserId: 'usr_marketing_1',
    email: 'creator@example.com',
    role: 'owner' as const,
    scopes: ['assets:read', 'assets:write', 'projects:read', 'projects:write'] as const,
    authMode: 'oidc' as const,
    authMethod: 'session_cookie' as const,
    entry: 'web' as const,
  };
  const deps = {
    scenarioStores: { forOwner: () => store },
    db: {} as never,
    storage: createMemoryStoragePort(),
    config: {
      APP_DATA_DIR: '/nonexistent/cloud-diskless-scenarios',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.example',
      SESSION_SECRET: 'test-signing-secret',
    } as never,
    assets: {
      getAsset: async () => ({
        asset: { id: assetId, name: 'Hero shot', modality: 'image' },
        version: { id: versionId, name: 'v1' },
      }),
      getAssetVersionMetadata: async () => ({
        sha256: sampleSha,
        filename: 'hero.png',
      }),
      openAssetVersionFile: async () => ({
        body: Readable.from([samplePng]),
        metadata: { filename: 'hero.png' },
      }),
    } as never,
    workspace: { getCatalog: async () => ({ projects: [], sessions: [] }) } as never,
    catalog: {} as never,
    cloudTracking,
    workUsableMilestones: milestones,
    archives: {} as never,
  };

  // 1. Create design-full-chain run + replay with identical requestId -> exactly one work_created(work_type=design)
  const createReqId = 'req-v2-create-1';
  const created = await runCloudScenario(
    deps,
    auth,
    {
      command: 'create',
      requestId: createReqId,
      scenarioId: 'design-full-chain',
      title: 'Landing Page Kit',
      brief: { productName: 'Solis', idea: 'Launch kit' },
      locale: 'en',
    },
    async () => ({}),
    () => ({ previewUrl: '' }),
  );
  const createdRun = created.run as ScenarioRun;
  await runCloudScenario(
    deps,
    auth,
    {
      command: 'create',
      requestId: createReqId,
      scenarioId: 'design-full-chain',
      title: 'Landing Page Kit',
      brief: { productName: 'Solis', idea: 'Launch kit' },
      locale: 'en',
    },
    async () => ({}),
    () => ({ previewUrl: '' }),
  );

  // 2. Attach an asset and export ZIP bundle -> export_finished(outcome=success, format=source_zip)
  await runCloudScenario(
    deps,
    auth,
    {
      command: 'add_pool',
      runId: createdRun.id,
      expectedRevision: createdRun.revision,
      requestId: 'req-v2-pool-1',
      items: [{ kind: 'image', label: 'Hero shot', ref: { type: 'asset', assetId, versionId } }],
    },
    async () => ({}),
    () => ({ previewUrl: '' }),
  );
  const exported = await runCloudScenario(
    deps,
    auth,
    {
      command: 'export',
      runId: createdRun.id,
      requestId: 'req-v2-export-ok',
      locale: 'en',
    },
    async () => ({}),
    () => ({ previewUrl: '' }),
  );
  const bundle = exported.bundle as { bundleId: string; runId: string };

  // 3. Export failure on nonexistent run -> export_finished(outcome=failure, failure_stage=validation, failure_code=invalid_project)
  await assert.rejects(
    runCloudScenario(
      deps,
      auth,
      {
        command: 'export',
        runId: randomUUID(),
        requestId: 'req-v2-export-fail',
        locale: 'en',
      },
      async () => ({}),
      () => ({ previewUrl: '' }),
    ),
  );

  // 4. Export failure on bundle LIMIT_EXCEEDED -> HTTP 400 INVALID_ARGUMENT + validation/invalid_project/user
  const { BundleBuildError } = await import(
    new URL('../../gateway/scenario-bundle.ts', import.meta.url).href
  );
  const { isCloudError } = await import('../../src/contracts/errors.ts');
  const limitStore: ScenarioRecordStore = {
    ...store,
    bundles: {
      ...store.bundles!,
      async saveBundle() {
        throw new BundleBuildError('LIMIT_EXCEEDED', 'Scenario bundle exceeds 500 MB limit');
      },
    },
  };
  await assert.rejects(
    runCloudScenario(
      { ...deps, scenarioStores: { forOwner: () => limitStore } },
      auth,
      {
        command: 'export',
        runId: createdRun.id,
        requestId: 'req-v2-export-limit',
        locale: 'en',
      },
      async () => ({}),
      () => ({ previewUrl: '' }),
    ),
    (err: unknown) => isCloudError(err) && err.code === 'INVALID_ARGUMENT' && err.status === 400,
  );

  await cloudTracking.flush();
  await cloudTracking.shutdown();

  assert.deepEqual(dropped, []);
  const workCreatedEvents = captured.filter(evt => evt.event === 'work_created');
  assert.equal(workCreatedEvents.length, 1);
  const workCreatedProps = workCreatedEvents[0]!.properties as Record<string, unknown>;
  assert.equal(workCreatedProps.work_id, createdRun.id);
  assert.equal(workCreatedProps.studio, 'motion');
  assert.equal(workCreatedProps.work_type, 'design');
  assert.equal(workCreatedProps.create_mode, 'brief');
  assert.equal(workCreatedProps.caller, 'user');
  assert.equal(workCreatedProps.trace_id, createReqId);

  const exportEvents = captured.filter(evt => evt.event === 'export_finished');
  assert.equal(exportEvents.length, 3);
  const successExport = exportEvents.find(evt => (evt.properties as Record<string, unknown>).outcome === 'success')!;
  assert.equal((successExport.properties as Record<string, unknown>).export_id, bundle.bundleId);
  assert.equal((successExport.properties as Record<string, unknown>).work_id, createdRun.id);
  assert.equal((successExport.properties as Record<string, unknown>).format, 'source_zip');
  assert.equal((successExport.properties as Record<string, unknown>).studio, 'motion');
  assert.equal((successExport.properties as Record<string, unknown>).work_type, 'design');
  assert.equal((successExport.properties as Record<string, unknown>).trace_id, 'req-v2-export-ok');

  const failExport = exportEvents.find(evt => (evt.properties as Record<string, unknown>).trace_id === 'req-v2-export-fail')!;
  assert.equal((failExport.properties as Record<string, unknown>).outcome, 'failure');
  assert.equal((failExport.properties as Record<string, unknown>).format, 'source_zip');
  assert.equal((failExport.properties as Record<string, unknown>).failure_stage, 'validation');
  assert.equal((failExport.properties as Record<string, unknown>).failure_code, 'invalid_project');
  assert.equal((failExport.properties as Record<string, unknown>).failure_category, 'user');

  const limitExport = exportEvents.find(evt => (evt.properties as Record<string, unknown>).trace_id === 'req-v2-export-limit')!;
  assert.equal((limitExport.properties as Record<string, unknown>).outcome, 'failure');
  assert.equal((limitExport.properties as Record<string, unknown>).work_id, createdRun.id);
  assert.equal((limitExport.properties as Record<string, unknown>).work_type, 'design');
  assert.equal((limitExport.properties as Record<string, unknown>).format, 'source_zip');
  assert.equal((limitExport.properties as Record<string, unknown>).failure_stage, 'validation');
  assert.equal((limitExport.properties as Record<string, unknown>).failure_code, 'invalid_project');
  assert.equal((limitExport.properties as Record<string, unknown>).failure_category, 'user');
});
