import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import type { NodeLensClient, NodeSpanHandle } from '@powerformer/lens/node';
import { Context } from 'hono';
import type { CloudTrackingHandle } from '../../src/cloud-tracking.ts';
import type { WorkUsableMilestoneService } from '../../src/services/work-usable-milestones.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import { PROJECT_ARCHIVE_LIMITS } from '../../shared/project-archive.ts';
import { readProjectZip } from '../../shared/project-zip.ts';
import { apiUrl } from '../../shared/api-paths.ts';
import { ARCHIVE_MANIFEST_NAME, buildProjectZip } from '../../src/services/project-archive-service.ts';
import { sha256Hex } from '../../src/studio/etag.ts';
import { createArchivesRouter } from '../../src/routes/archives.ts';
import { archiveImportTiming } from '../../src/routes/archive-import-timing.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { StorageService } from '../../src/infra/storage.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';
import type { createHarness as createFixture } from './version-optimistic-lock.test.ts';

export function registerArchiveImportCases(createHarness: typeof createFixture) {
  it('records separate archive phases and logs safe reasons for rejected uploads', async () => {
    const h = createHarness();
    const events: Array<Record<string, unknown>> = [];
    const app = createArchivesRouter({
      archives: h.archives,
      resolveAuth: () => ({ ...h.authA, scopes: ['projects:write'], effectiveWriteAccess: 'writable' }),
      logger: createLogger({ sink: (_, line) => events.push(JSON.parse(line)) }),
    });
    async function upload(bytes: Buffer, size = bytes.length) {
      const response = await app.request(apiUrl('project-archives/import?filename=private.zip'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', 'Content-Length': String(size) },
        body: new Uint8Array(bytes),
      });
      assert.equal(events.length, 1);
      const event = events.pop()!;
      assert.equal(event.bodyBytes, size);
      assert.doesNotMatch(JSON.stringify(event), /private|Alice|index-private/);
      return { response, event };
    }
    const files = new Map([['index.html', Buffer.from('<html></html>')]]);
    const { response, event } = await upload(buildProjectZip(files));
    assert.equal(response.status, 201);
    assert.equal(event.fileCount, 1);
    assert.equal(event.expandedBytes, files.get('index.html')!.length);
    for (const key of ['receiveMs', 'hashMs', 'lookupMs', 'unzipMs', 'validateMs', 'createMs', 'storageMs']) {
      assert.ok(Number(event[key]) > 0, key);
    }
    const badPath = await upload(buildProjectZip(files.set('.index-private', Buffer.from(''))));
    assert.equal(badPath.response.status, 400);
    assert.equal(badPath.event.code, 'INVALID_PATH');
    assert.equal(badPath.event.phase, 'validate');
    assert.equal(badPath.event.message, 'Invalid project path.');
    const noEntry = await upload(buildProjectZip(new Map([
      [ARCHIVE_MANIFEST_NAME, Buffer.from(JSON.stringify({ projects: [{ folder: 'a', title: 'private project' }] }))],
    ])));
    assert.equal(noEntry.event.message, 'Missing required index.html.');
    assert.match((await noEntry.response.json()).error, /private project/);
    const badZip = await upload(Buffer.from('invalid'));
    assert.equal(badZip.event.phase, 'unzip');
    assert.equal(badZip.event.message, 'Invalid or unsupported ZIP.');
    const tooLarge = await upload(Buffer.from('x'), 500_000_001);
    assert.equal(tooLarge.response.status, 413);
    assert.equal(tooLarge.event.phase, 'receive');
    assert.equal(tooLarge.event.code, 'INVALID_ARGUMENT');
  });

  for (const fault of [
    'info', 'warn', 'setAttributes', 'setStatus', 'start', 'in-flight', 'finish', 'clock',
    'tracking', 'milestone', 'async milestone',
  ]) {
    it(`preserves import responses and writes once when ${fault} fails`, async (t) => {
      const h = createHarness();
      let failures = 0;
      const inject = (site: string) => {
        if (site === fault) {
          failures++;
          throw new Error('telemetry unavailable');
        }
      };
      const app = createArchivesRouter({
        archives: h.archives,
        resolveAuth: () => ({ ...h.authA, scopes: ['projects:write'], effectiveWriteAccess: 'writable' }),
        logger: createLogger({ sink: level => inject(level) }),
        lens: {
          startSpan(_name: string, run: (span: Partial<NodeSpanHandle>) => Promise<void>) {
            inject('start');
            const result = run({
              setAttributes: () => inject('setAttributes'),
              setStatus: () => inject('setStatus'),
            });
            inject('in-flight');
            return result.then(() => inject('finish'));
          },
        } as unknown as NodeLensClient,
        cloudTracking: { trackWorkCreated: () => inject('tracking') } as unknown as CloudTrackingHandle,
        workUsableMilestones: {
          recordWorkCreated() {
            inject('milestone');
            return Promise.resolve().then(() => inject('async milestone'));
          },
        } as unknown as WorkUsableMilestoneService,
      });
      const calls = t.mock.method(h.archives, 'importProjects');
      const uploads = t.mock.method(h.storage, 'putBlobIfAbsent');
      const valid = buildProjectZip(new Map([['index.html', Buffer.from('<main>Hello</main>')]]));
      const corrupt = Buffer.from(valid);
      corrupt[40] ^= 1;
      const post = (zip: Buffer) => app.request(apiUrl('project-archives/import'), {
        method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: new Uint8Array(zip),
      });
      if (fault === 'clock') {
        const now = performance.now.bind(performance);
        t.mock.method(performance, 'now', () => {
          inject('clock');
          return now();
        });
      }
      const imported = await post(valid);
      assert.equal(imported.status, 201);
      assert.equal((await imported.json()).imported.length, 1);
      const rejected = await post(corrupt);
      assert.equal(rejected.status, 400);
      assert.equal((await rejected.json()).code, 'INVALID_ARGUMENT');
      assert.ok(failures > 0);
      assert.equal(calls.mock.callCount(), 2);
      assert.equal(uploads.mock.callCount(), 1);
      assert.equal(h.pgClient.rows('projects').length, 1);
    });
  }

  it('propagates the original downstream rejection even when span cleanup fails', async () => {
    const timing = archiveImportTiming({
      lens: {
        startSpan(_name: string, run: () => Promise<void>) {
          return run().finally(() => { throw new Error('span cleanup failed'); });
        },
      } as unknown as NodeLensClient,
    });
    const downstream = new Error('write failed');
    let calls = 0;
    await assert.rejects(async () => timing(new Context(new Request('http://localhost/')), async () => {
      calls++;
      throw downstream;
    }), error => error === downstream);
    assert.equal(calls, 1);
  });

  it('keeps phase callbacks out of the import and storage error paths', async () => {
    const h = createHarness();
    const phases: string[] = [];
    const result = await h.archives.importProjects(h.authA, {
      requestId: randomUUID(),
      zipBytes: buildProjectZip(new Map([['index.html', Buffer.from('ok')]])),
      onPhase(phase) {
        phases.push(phase);
        throw new Error('observer failed');
      },
    });
    assert.equal(result.imported.length, 1);
    assert.deepEqual(phases, ['lookup', 'unzip', 'validate', 'create', 'storage', 'create']);
  });

  it('cancels the storage request when the import deadline expires', async t => {
    const h = createHarness();
    const storage = new StorageService({
      bucket: 'test-bucket', region: 'us-east-1', endpoint: 'http://localhost:9000',
      accessKeyId: 'test', secretAccessKey: 'test',
    });
    t.after(() => storage.close());
    h.storage.putBlobIfAbsent = storage.putBlobIfAbsent.bind(storage);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const signals: AbortSignal[] = [];
    t.mock.method(storage.internalClient, 'send', async (command: object, options: { abortSignal: AbortSignal }) => {
      signals.push(options?.abortSignal);
      if (command.constructor.name === 'HeadObjectCommand') return { ContentLength: 0 };
      t.mock.timers.tick(10 * 60_000);
      return {};
    });
    await assert.rejects(h.archives.importProjects(h.authA, {
      requestId: randomUUID(),
      zipBytes: buildProjectZip(new Map([['index.html', Buffer.alloc(300 * 1024)]])),
    }), { code: 'SERVICE_UNAVAILABLE', status: 503, retryable: true });
    assert.deepEqual(signals.map(signal => signal?.aborted), [true, true]);
    assert.equal(h.pgClient.rows('projects').length, 0);
  });

  it('rolls back a project when its transaction crosses the import deadline', async t => {
    const h = createHarness();
    const input = {
      requestId: randomUUID(),
      zipBytes: buildProjectZip(new Map([['index.html', Buffer.from('html')]])),
    };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const query = h.pgClient.query.bind(h.pgClient);
    const queries = t.mock.method(h.pgClient, 'query', async (...args: Parameters<typeof query>) => {
      const result = await query(...args);
      if (h.pgClient.rows('projects').length) t.mock.timers.tick(10 * 60_000);
      return result;
    });
    await assert.rejects(h.archives.importProjects(h.authA, input), {
      code: 'SERVICE_UNAVAILABLE', status: 503, retryable: true,
    });
    queries.mock.restore();
    assert.ok(h.pgClient.trace.includes('SQL:ROLLBACK'));
    for (const table of ['projects', 'sessions', 'workspace_blobs', 'idempotency_receipts']) {
      assert.equal(h.pgClient.rows(table).length, 0, table);
    }
    assert.equal((await h.archives.importProjects(h.authA, input)).imported.length, 1);
  });

  for (const expireAfter of [1, 2]) {
    it(`stops at the deadline after project ${expireAfter} and reuses committed projects on retry`, async t => {
      const h = createHarness();
      const manifest = { projects: [{ folder: 'a', title: 'A' }, { folder: 'b', title: 'B' }] };
      const input = {
        requestId: randomUUID(),
        zipBytes: buildProjectZip(new Map([
          [ARCHIVE_MANIFEST_NAME, Buffer.from(JSON.stringify(manifest))],
          ['a/index.html', Buffer.from('a')], ['b/index.html', Buffer.from('b')],
        ])),
      };
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const create = h.workspace.createProject.bind(h.workspace);
      const calls = t.mock.method(h.workspace, 'createProject', async (...args: Parameters<typeof create>) => {
        const result = await create(...args);
        if (h.pgClient.rows('projects').length === expireAfter) t.mock.timers.tick(10 * 60_000);
        return result;
      });
      await assert.rejects(h.archives.importProjects(h.authA, input), {
        code: 'SERVICE_UNAVAILABLE', status: 503, retryable: true,
      });
      assert.equal(calls.mock.callCount(), expireAfter);
      calls.mock.restore();
      const [first] = h.pgClient.rows('projects');
      assert.equal(first.title, 'A');
      const retry = await h.archives.importProjects(h.authA, input);
      assert.equal(retry.replayed, expireAfter === 2);
      assert.equal(retry.imported[0].projectId, first.id);
      assert.deepEqual(retry.imported.map(p => p.title), ['A', 'B']);
      assert.equal(h.pgClient.rows('projects').length, 2);
      assert.equal((await h.archives.importProjects(h.authA, input)).replayed, true);
    });

    it(`stops after blob upload ${expireAfter} at the deadline without committing an incomplete project`, async t => {
      const h = createHarness();
      const input = {
        requestId: randomUUID(),
        zipBytes: buildProjectZip(new Map([['index.html', Buffer.from('html')], ['lib.js', Buffer.from('js')]])),
      };
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const put = h.storage.putBlobIfAbsent.bind(h.storage);
      const uploads = t.mock.method(h.storage, 'putBlobIfAbsent', async (...args: Parameters<typeof put>) => {
        const result = await put(...args);
        if (h.storage.objects.size === expireAfter) t.mock.timers.tick(10 * 60_000);
        return result;
      });
      await assert.rejects(h.archives.importProjects(h.authA, input), {
        code: 'SERVICE_UNAVAILABLE', status: 503, retryable: true,
      });
      assert.equal(uploads.mock.callCount(), expireAfter);
      assert.equal(h.pgClient.rows('projects').length, 0);
      assert.equal(h.pgClient.rows('sessions').length, 0);
      assert.equal(h.pgClient.rows('idempotency_receipts').length, 0);
      uploads.mock.restore();
      assert.equal((await h.archives.importProjects(h.authA, input)).imported.length, 1);
    });
  }

  it('imports HTML without traversing the DOM or parsing mounted documents', async () => {
    const h = createHarness();
    const upload = (html: string, sub = '') => h.archives.importProjects(h.authA, {
      requestId: randomUUID(),
      zipBytes: buildProjectZip(new Map([
        ['index.html', Buffer.from(html)],
        ['compositions/scene.html', Buffer.from(sub)],
      ])),
    });
    const host = '<div data-composition-src="compositions/scene.html"></div>';
    assert.equal((await upload(host, '<!doctype html>')).imported.length, 1);
    for (const depth of [4_000, 10_000]) {
      assert.equal((await upload('<div>'.repeat(depth))).imported.length, 1);
    }
    for (const html of [
      '', '\0binary', '<main><div><', '<style>{</style><script>let =</script>',
      '<div data-composition-id="root"></div>', '<img src="%EF%FF">', host,
    ]) {
      assert.equal((await upload(html)).imported.length, 1);
    }
    assert.equal((await upload('<html></html>', '<!doctype html>')).imported.length, 1);
  });

  it('limits imports to 5,000 files and 500 MB across all expanded entries before any write', async () => {
    const h = createHarness();
    assert.deepEqual(PROJECT_ARCHIVE_LIMITS, { files: 5_000, bytes: 500_000_000, projects: 100 });
    const files = new Map([['index.html', Buffer.from('x')]]);
    for (let i = 1; i < 5_000; i++) files.set(i + '.txt', Buffer.alloc(0));
    assert.equal(readProjectZip(buildProjectZip(files)).size, 5_000);
    const tooMany = buildProjectZip(files.set('extra.txt', Buffer.alloc(0)));

    // The first byte puts the combined declared size over budget. Fail before unpacking the second entry.
    const expanded = buildProjectZip(new Map([['index.html', Buffer.from('x')], ['z.txt', Buffer.from('y')]]));
    const first = expanded.readUInt32LE(expanded.length - 6);
    const second = first + 46 + expanded.readUInt16LE(first + 28);
    expanded.writeUInt32LE(500_000_000, expanded.readUInt32LE(second + 42) + 22);
    expanded.writeUInt32LE(500_000_000, second + 24);
    for (const [zipBytes, message] of [
      [tooMany, /INVALID_PROJECT_ARCHIVE/],
      [expanded, /PROJECT_ARCHIVE_TOO_LARGE: Expanded content exceeds/],
    ] as const) {
      await assert.rejects(h.archives.importProjects(h.authA, { requestId: randomUUID(), zipBytes }),
        (e: unknown) => isCloudError(e) && e.status === 400 && message.test(e.message));
    }
    assert.equal(h.storage.objects.size, 0);
    assert.equal(h.pgClient.rows('projects').length, 0);
    assert.equal(h.pgClient.rows('idempotency_receipts').length, 0);
  });

  it('checks every archive entry and project before claiming a receipt or uploading blobs', async () => {
    const h = createHarness();
    const html = Buffer.from('<html></html>');
    const manifest = Buffer.from(JSON.stringify({ projects: [{ folder: 'a', title: 'A' }, { folder: 'b', title: 'B' }] }));
    const multi = new Map([[ARCHIVE_MANIFEST_NAME, manifest], ['a/index.html', html]]);
    const index = new Map([['index.html', html]]);
    const corrupt = buildProjectZip(index);
    corrupt[40] ^= 1;
    const oversized = buildProjectZip(index);
    oversized.writeUInt32LE(500_000_001, 22);
    oversized.writeUInt32LE(500_000_001, oversized.readUInt32LE(oversized.length - 6) + 24);
    const invalid = /INVALID_PROJECT_ARCHIVE: Invalid or unsupported ZIP/;
    for (const [zipBytes, message] of [
      [Buffer.from('bad zip'), invalid], [corrupt, invalid],
      [buildProjectZip(new Map([['a.txt', html]])), /Archive does not contain any valid project with index.html/],
      [buildProjectZip(new Map(index).set('INDEX.html', html)), invalid],
      [buildProjectZip(new Map(index).set('../escape', html)), invalid],
      [oversized, /PROJECT_ARCHIVE_TOO_LARGE: Expanded content exceeds/],
      [buildProjectZip(multi), /Project "B" is missing required index.html/],
    ] as const) {
      await assert.rejects(h.archives.importProjects(h.authA, { requestId: randomUUID(), zipBytes }),
        (e: unknown) => isCloudError(e) && e.status === 400 && e.code === 'INVALID_ARGUMENT' && message.test(e.message));
    }
    assert.equal(h.storage.objects.size, 0);
    assert.equal(h.pgClient.rows('projects').length, 0);
    assert.equal(h.pgClient.rows('idempotency_receipts').length, 0);
    const result = await h.archives.importProjects(h.authA, {
      requestId: randomUUID(), zipBytes: buildProjectZip(multi.set('b/index.html', html)),
    });
    assert.deepEqual(result.imported.map(p => p.title), ['A', 'B']);
  });

  it('imports external scripts without building a virtual lint snapshot and replays the receipt', async (t) => {
    const h = createHarness();
    const listFiles = t.mock.method(InMemoryVirtualProject.prototype, 'listFiles');
    const script = Buffer.from('console.log(42)');
    const zipBytes = buildProjectZip(new Map([
      ['index.html', Buffer.from('<script src="lib.js"></script>')], ['lib.js', script],
    ]));
    const input = { requestId: randomUUID(), zipBytes };
    const result = await h.archives.importProjects(h.authA, input);
    assert.equal(listFiles.mock.callCount(), 0);
    assert.equal(result.totalFiles, 2);
    assert.ok([...h.storage.objects.keys()].some(key => key.endsWith(sha256Hex(script))));
    assert.equal((await h.archives.importProjects(h.authA, input)).replayed, true);
  });
}
