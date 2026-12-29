import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { WriteStream } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { readProjectZip } from '../../shared/project-zip.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { ArchiveBudget, withArchiveBudget } from '../../src/services/archive-budget.ts';
import { readExportMetadata, spoolUpload, withArchiveDirectory } from '../../src/services/archive-spool.ts';
import { buildProjectZip, readSpoolZip, uploadProjectZip } from '../../src/services/archive-zip.ts';

const previous = runtimeEnv.get('dataDir');
let root: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'archive-test-'));
  runtimeEnv.set('dataDir', root);
});
after(async () => {
  runtimeEnv.set('dataDir', previous);
  await rm(root, { recursive: true, force: true });
});

function body(data: Buffer, signal?: AbortSignal) {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(data.subarray(0, 3));
      controller.enqueue(data.subarray(3));
      controller.close();
    },
  });
  return new Request('http://localhost', { method: 'POST', body: stream, signal, duplex: 'half' } as RequestInit);
}

function unpack(request: Request, limit?: number) {
  return withArchiveBudget(() => withArchiveDirectory(async dir => {
    const { files } = await spoolUpload(request, dir, limit);
    return readSpoolZip(files[0].path);
  }), request.signal);
}

async function assertReleased() {
  assert.deepEqual(await readdir(root), []);
  await withArchiveBudget(async () => {}, AbortSignal.timeout(1000));
}

it('queues fairly, cancels disconnected waiters and returns a retryable timeout', async () => {
  const budget = new ArchiveBudget(10, 20);
  const blocker = Promise.withResolvers<void>();
  const owner = budget.run(10, undefined, () => blocker.promise);
  const controller = new AbortController();
  const waiting = budget.run(1, controller.signal, async () => assert.fail());
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  await assert.rejects(budget.run(10, undefined, async () => assert.fail()), {
    code: 'SERVICE_UNAVAILABLE', status: 503, retryable: true,
  });
  blocker.resolve();
  await owner;
  await budget.run(10, undefined, async () => {});
});

it('streams identical STORE bytes and hashes, including empty entries and UTF-8 names', async () => {
  const entries = new Map([['素材.png', Buffer.from([0, 1, 255])], ['index.html', Buffer.alloc(0)]]);
  const expected = buildProjectZip(entries);
  const result = await withArchiveBudget(() => uploadProjectZip(entries, async (stream, length) => {
    assert.equal(length, expected.length);
    assert.deepEqual(Buffer.concat(await stream.toArray()), expected);
  }));
  assert.equal(result.sha256, createHash('sha256').update(expected).digest('hex'));
  assert.deepEqual(await unpack(body(expected)), entries);
  await assertReleased();
});

it('decodes DEFLATE from multipart without including the envelope in the request digest', async () => {
  const raw = Buffer.from('source'.repeat(10000));
  const zip = buildProjectZip(new Map([['index.html', deflateRawSync(raw)]]));
  const central = zip.readUInt32LE(zip.length - 6);
  for (const offset of [0, central + 2]) {
    zip.writeUInt16LE(8, offset + 8);
    zip.writeUInt32LE(crc32(raw), offset + 14);
    zip.writeUInt32LE(raw.length, offset + 22);
  }
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(zip)]), '项目.zip');
  form.append('requestId', 'multipart');
  await withArchiveBudget(() => withArchiveDirectory(async dir => {
    const request = new Request('http://localhost', { method: 'POST', body: form });
    const { files, fields } = await spoolUpload(request, dir);
    assert.equal(files[0].name, '项目.zip');
    assert.equal(files[0].sha256, createHash('sha256').update(zip).digest('hex'));
    assert.equal(fields.get('requestId'), 'multipart');
    assert.deepEqual(await readSpoolZip(files[0].path), readProjectZip(zip));
  }));
  await assertReleased();
});

it('cleans up corrupt ZIPs and counts chunked bodies without Content-Length', async () => {
  const zip = buildProjectZip(new Map([['a', Buffer.from('data')]]));
  zip[31] ^= 1;
  await assert.rejects(unpack(body(zip)), /INVALID_PROJECT_ARCHIVE/);
  await assertReleased();
  await assert.rejects(unpack(body(zip), zip.length - 1), { status: 413 });
  await assertReleased();
});

it('releases storage and admission on client disconnect during a write', async () => {
  const controller = new AbortController();
  const input = new ReadableStream({
    pull(stream) {
      stream.enqueue(new Uint8Array(65536));
      setImmediate(() => controller.abort());
    },
  });
  const request = new Request('http://localhost', {
    method: 'POST', signal: controller.signal, body: input, duplex: 'half',
  } as RequestInit);
  await assert.rejects(unpack(request), { name: 'AbortError' });
  await assertReleased();
});

it('releases storage and admission on ENOSPC and failed object uploads', async t => {
  const write = t.mock.method(WriteStream.prototype, '_write', (_data: unknown, _encoding: unknown, cb: (e: Error) => void) => {
    cb(Object.assign(new Error('Disk full'), { code: 'ENOSPC' }));
  });
  await assert.rejects(unpack(new Request('http://localhost', { method: 'POST', body: 'data' })), { code: 'ENOSPC' });
  write.mock.restore();
  await assertReleased();
  await assert.rejects(withArchiveBudget(() => uploadProjectZip(new Map(), async () => {
    throw new Error('Storage unavailable');
  })), /Storage unavailable/);
  await assertReleased();
});

it('rejects interrupted multipart forms and cleans partially written files', async () => {
  const prefix = '--test\r\nContent-Disposition: form-data; name="file"; filename="project.zip"\r\n\r\n';
  const request = new Request('http://localhost', {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=test' },
    body: prefix + 'partial',
  });
  await assert.rejects(unpack(request));
  await assertReleased();
});

it('accepts valid padded manifests above one MiB', async () => {
  const { ProjectArchiveService } = await import('../../src/services/project-archive-service.ts');
  const service = Object.create(ProjectArchiveService.prototype) as InstanceType<typeof ProjectArchiveService>;
  const manifest = '{"projects":[{"folder":"x","title":"x"}]}' + ' '.repeat(1024 * 1024);
  const projects = service['extractProjectsFromZip'](new Map([
    ['openmotion-projects.json', Buffer.from(manifest)], ['x/index.html', Buffer.from('index')],
  ]));
  assert.equal(projects[0].title, 'x');
});

it('infers the original title from a large project marker', async () => {
  const { ProjectArchiveService } = await import('../../src/services/project-archive-service.ts');
  const service = Object.create(ProjectArchiveService.prototype) as InstanceType<typeof ProjectArchiveService>;
  const marker = JSON.stringify({ title: 'Original', pad: ' '.repeat(1024 * 1024) });
  assert.equal(service['inferStandaloneTitle'](new Map([['project.json', Buffer.from(marker)]]), 'test.zip'), 'Original');
});

it('rejects oversized declared export bodies before reading', async () => {
  const request = body(Buffer.from('{}'));
  request.headers.set('content-length', String(1024 * 1024 + 1));
  await assert.rejects(readExportMetadata(request), { status: 413 });
  assert.equal(request.bodyUsed, false);
});

it('accepts a full export selection and bounds chunked UTF-8 JSON by bytes', async () => {
  const projectIds = Array.from({ length: 100 }, () => crypto.randomUUID());
  const expectedRevisions = Object.fromEntries(projectIds.map(id => [id, 'f'.repeat(64)]));
  const input = { requestId: 'x'.repeat(100), projectIds, expectedRevisions, all: false };
  const json = JSON.stringify(input).padEnd(1024 * 1024);
  assert.deepEqual(await readExportMetadata(body(Buffer.from(json))), input);
  const over = JSON.stringify({ ignored: '文'.repeat(350000) });
  await assert.rejects(readExportMetadata(body(Buffer.from(over))), { status: 413 });
});

it('bounds multipart text by bytes, including ignored fields, and cleans up the upload', async () => {
  const zip = buildProjectZip(new Map([['index.html', Buffer.from('test')]]));
  for (const [key, value] of [
    ['requestId', ' '.repeat(1024 * 1024 + 1) + 'archive'],
    ['ignored', 'é'.repeat(32 * 1024) + 'x'],
  ]) {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(zip)]), 'project.zip');
    form.set(key, value);
    const request = new Request('http://localhost', { method: 'POST', body: form });
    await assert.rejects(unpack(request), { code: 'INVALID_ARGUMENT', status: 400 });
    await assertReleased();
  }
});

it('cancels active transfers at the deadline and returns the reservation after cleanup', async () => {
  const budget = new ArchiveBudget(10, 1000, 25);
  const stalled = budget.run(10, undefined, signal => unpack(new Request('http://localhost', {
    method: 'POST', body: new ReadableStream(), duplex: 'half', signal,
  } as RequestInit)));
  await assert.rejects(stalled, { status: 503, retryable: true });
  await budget.run(10, undefined, async () => {});
  await assertReleased();
});

it('keeps enough capacity for a waiting archive when later requests arrive', async () => {
  const budget = new ArchiveBudget(516, 1000);
  const hold = Promise.withResolvers<void>();
  const order: string[] = [];
  const owner = budget.run(17, undefined, () => hold.promise);
  const large = budget.run(500, undefined, async () => { order.push('large'); });
  const later = budget.run(17, undefined, async () => { order.push('later'); });
  hold.resolve();
  await Promise.all([owner, large, later]);
  assert.deepEqual(order, ['large', 'later']);
});

it('queues chunked imports before reading bodies or creating temporary files', async () => {
  const { createArchivesRouter } = await import('../../src/routes/archives.ts');
  const app = createArchivesRouter({
    resolveAuth: () => ({ role: 'editor', scopes: ['projects:write'], effectiveWriteAccess: 'writable' }),
    archives: { importProjects: async () => ({ imported: [], replayed: false }) },
  } as unknown as Parameters<typeof createArchivesRouter>[0]);
  const zip = buildProjectZip(new Map([['index.html', Buffer.from('test')]]));
  const hold = Promise.withResolvers<void>();
  const owner = withArchiveBudget(() => hold.promise);
  let pulls = 0;
  const pending = Array.from({ length: 12 }, (_, i) => {
    const stream = new ReadableStream({
      pull(controller) {
        pulls++;
        controller.enqueue(zip);
        controller.close();
      },
    }, { highWaterMark: 0 });
    return app.request('http://localhost/motion-api/project-archives/import?requestId=queued-' + i, {
      method: 'POST', body: stream, duplex: 'half',
    } as RequestInit);
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pulls, 0);
    assert.deepEqual(await readdir(root), []);
  } finally {
    hold.resolve();
    await owner;
  }
  for (const result of await Promise.all(pending)) assert.equal(result.status, 201);
  assert.equal(pulls, 12);
  await assertReleased();
});

it('returns the retryable deadline error when a streamed export request stalls', async t => {
  const { createArchivesRouter } = await import('../../src/routes/archives.ts');
  const app = createArchivesRouter({
    resolveAuth: () => ({ role: 'editor', scopes: ['projects:write'], effectiveWriteAccess: 'writable' }),
    archives: { exportProjects: async () => assert.fail('The body is incomplete') },
  } as unknown as Parameters<typeof createArchivesRouter>[0]);
  const reading = Promise.withResolvers<void>();
  const stream = new ReadableStream({ pull() { reading.resolve(); } }, { highWaterMark: 0 });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = app.request('/motion-api/project-archives/export', {
    method: 'POST', body: stream, duplex: 'half',
  } as RequestInit);
  await reading.promise;
  t.mock.timers.tick(10 * 60_000);
  const response = await pending;
  assert.equal(response.status, 503);
  const error = await response.json() as { code: string; retryable: boolean };
  assert.equal(error.code, 'SERVICE_UNAVAILABLE');
  assert.equal(error.retryable, true);
  await assertReleased();
});

it('preserves the import diagnostic when rejecting an oversized manifest before inspecting members', async () => {
  const { ArchiveValidationError, ProjectArchiveService } = await import('../../src/services/project-archive-service.ts');
  const service = Object.create(ProjectArchiveService.prototype) as InstanceType<typeof ProjectArchiveService>;
  const manifest = JSON.stringify({ projects: Array(101).fill(null) });
  assert.throws(() => service['extractProjectsFromZip'](new Map([
    ['openmotion-projects.json', Buffer.from(manifest)],
  ])), error => error instanceof ArchiveValidationError && error.reason === 'projects' && error.status === 400);
});
