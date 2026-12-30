import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createZipArchive, readZipEntries } from '../../shared/browser-zip.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { chatUploadPrefix } from '../../src/infra/upload-lifecycle.ts';
import { createHtmlAgentUploadRoutes } from '../../src/routes/html-community/agent-upload.ts';
import { createHtmlAgentUploads } from '../../src/services/html-community/agent-upload.ts';
import { createCloudHtmlArtifactPublisher } from '../../src/services/html-community/cloud-publisher.ts';
import { createHtmlCommunityPolicy } from '../../src/services/html-community/policy.ts';
import type { HtmlCloudViewer } from '../../src/services/html-community/ports.ts';
import { HtmlCommunityService } from '../../src/services/html-community/service.ts';
import { createInMemoryHtmlCommunityStore } from './html-community-test-store.ts';

const MiB = 1024 * 1024;
const owner = { signedIn: true, userId: 'creator', displayName: 'Creator', handle: 'creator', plan: 'free' };
const other = { ...owner, userId: 'another' };
const html = Buffer.from('<!doctype html><title>Forest</title><h1>Morning in the forest</h1><canvas></canvas>');
const entry = { name: 'index.html', data: html };
const missing = { code: 'UPLOAD_NOT_FOUND', status: 404 };

function fixture(freeMaxBundleBytes?: number) {
  const origin = 'https://studio.invalid';
  const policy = createHtmlCommunityPolicy({ freeMaxBundleBytes });
  const objects = new Map<string, Buffer>();
  const tickets = new Map<string, { value: string; expires: number }>();
  const get = (key: string) => {
    const record = tickets.get(key);
    return record && record.expires > Date.now() ? record.value : null;
  };
  const failures = { write: false };
  const uploads = createHtmlAgentUploads({
    policy, origin,
    tickets: {
      async set(key, value, unit, expires) {
        assert.equal(unit, 'PXAT');
        tickets.set(key, { value, expires });
      },
      async get(key) { return get(key); },
      async getdel(key) {
        const result = get(key);
        tickets.delete(key);
        return result;
      },
    },
    storage: {
      async putObject(key, bytes, _type, length) {
        assert.ok(key.startsWith(chatUploadPrefix + 'html-agent/'));
        assert.ok(bytes instanceof Uint8Array);
        assert.equal(length, bytes.length);
        objects.set(key, Buffer.from(bytes));
        if (failures.write) throw new Error('Storage unavailable');
      },
      async getObjectBuffer(key, limit) {
        const bytes = objects.get(key)!;
        assert.equal(limit, bytes.length);
        return bytes;
      },
      async deleteObject(key) { objects.delete(key); },
    },
  });
  const auth: AuthContext = {
    userId: owner.userId, workspaceId: 'workspace', authMode: 'oidc', authMethod: 'oauth_bearer',
    role: 'editor', scopes: ['projects:write', 'mcp:tools'],
  };
  const state = { auth };
  const app = createHtmlAgentUploadRoutes({
    uploads,
    authenticate: async (c, next) => {
      if (!c.req.header('authorization')) return c.json({}, 401);
      c.set('auth', state.auth);
      await next();
    },
    resolveViewer: async account => ({ ...owner, userId: account.userId }),
  });
  const request = (kind: 'html' | 'zip', sizeBytes: number, viewer: HtmlCloudViewer = owner) =>
    uploads.createUpload(viewer, { kind, filename: 'forest.' + kind, sizeBytes });
  const put = (url: string, data: Uint8Array, headers: Record<string, string> = {}) => app.request(url, {
    method: 'PUT', body: new Uint8Array(data), headers: { authorization: 'Bearer fixture', ...headers },
  });
  const zip = async (data: Uint8Array) => {
    const ticket = await request('zip', data.length);
    return { ...ticket, response: await put(ticket.uploadUrl, data) };
  };
  return { uploads, request, put, zip, app, state, objects, failures, policy };
}

test('HTML uploads require a signed-in owner and a writable agent session', async () => {
  const { uploads, request, put, app, state, objects } = fixture();
  await assert.rejects(request('html', html.length, { ...owner, signedIn: false }), { status: 401 });
  const { uploadUrl, uploadId, method } = await request('html', html.length);
  assert.equal(method, 'PUT');
  assert.equal((await app.request(uploadUrl, { method })).status, 401);
  const auth = state.auth;
  for (const change of [
    { authMethod: 'session_cookie' }, { scopes: ['mcp:tools'] }, { scopes: ['projects:write'] },
    { role: 'viewer' }, { effectiveWriteAccess: 'read_only' },
  ] satisfies Partial<AuthContext>[]) {
    state.auth = { ...auth, ...change };
    assert.equal((await put(uploadUrl, html)).status, 403);
  }
  state.auth = { ...auth, userId: other.userId };
  assert.equal((await put(uploadUrl, html)).status, 404);
  state.auth = auth;
  await assert.rejects(uploads.consumeUpload(owner, uploadId), missing);
  const results = await Promise.all([put(uploadUrl, html), put(uploadUrl, html)]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 404]);
  const response = results.find(r => r.ok)!;
  assert.match(response.headers.get('cache-control')!, /no-store/);
  const summary = await response.json();
  await assert.rejects(uploads.inspectUpload(other, uploadId), missing);
  await assert.rejects(uploads.consumeUpload(other, uploadId), missing);
  assert.deepEqual(await uploads.inspectUpload(owner, uploadId), summary);
  assert.deepEqual(await uploads.inspectUpload(owner, uploadId), summary);
  const attempts = await Promise.allSettled([uploads.consumeUpload(owner, uploadId), uploads.consumeUpload(owner, uploadId)]);
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(attempts.find(r => r.status === 'rejected')!.reason.code, missing.code);
  assert.deepEqual(attempts.find(r => r.status === 'fulfilled')!.value.files, [
    { path: 'index.html', contentBase64: html.toString('base64') },
  ]);
  assert.equal(objects.size, 0);
  await assert.rejects(uploads.inspectUpload(owner, uploadId), missing);
  assert.equal((await put(uploadUrl, html)).status, 404);
});

test('HTML upload tickets and unclaimed objects expire on the original deadline', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const { uploads, request, put, objects } = fixture();
  const pending = await request('html', html.length);
  const ready = await request('html', html.length);
  assert.equal(Date.parse(ready.expiresAt) - Date.now(), 600_000);
  t.mock.timers.tick(300_000);
  assert.equal((await put(ready.uploadUrl, html)).status, 201);
  assert.equal(objects.size, 1);
  t.mock.timers.tick(300_000);
  assert.equal(objects.size, 0);
  assert.equal((await put(pending.uploadUrl, html)).status, 404);
  await assert.rejects(uploads.inspectUpload(owner, ready.uploadId), missing);
  await assert.rejects(uploads.consumeUpload(owner, ready.uploadId), missing);
});

test('HTML uploads stop an unfinished request at expiry', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const { uploads, request, objects } = fixture();
  const { uploadUrl, uploadId } = await request('html', html.length);
  let canceled = false;
  const started = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array>({
    pull() { started.resolve(); },
    cancel() { canceled = true; },
  }, { highWaterMark: 0 });
  const reading = uploads.putUpload(owner, uploadId, new Request(uploadUrl, {
    method: 'PUT', body, duplex: 'half',
  } as RequestInit));
  await started.promise;
  t.mock.timers.tick(600_000);
  await assert.rejects(reading, missing);
  assert.ok(canceled);
  assert.equal(objects.size, 0);
});

test('Failed staging and changed content cannot leave a consumable HTML upload', async () => {
  const { uploads, request, put, objects, failures } = fixture();
  const failed = await request('html', html.length);
  failures.write = true;
  assert.equal((await put(failed.uploadUrl, html)).status, 500);
  assert.equal(objects.size, 0);
  await assert.rejects(uploads.inspectUpload(owner, failed.uploadId), missing);
  failures.write = false;
  const ready = await request('html', html.length);
  assert.equal((await put(ready.uploadUrl, html)).status, 201);
  const replacement = Buffer.from(html.toString().replace('Forest', 'Desert'));
  const archive = await createZipArchive([{ ...entry, data: replacement }], { deflate: false });
  objects.set([...objects.keys()][0]!, Buffer.from(archive));
  await assert.rejects(uploads.consumeUpload(owner, ready.uploadId), missing);
  assert.equal(objects.size, 0);
  await assert.rejects(uploads.consumeUpload(owner, ready.uploadId), missing);
});

test('HTML upload metadata respects plan limits and validates the declared type', async () => {
  const { uploads, request, put, objects } = fixture();
  const paid = { ...owner, plan: 'plus', subscriptionStatus: 'active' };
  assert.equal((await request('zip', 20 * MiB)).maxBytes, 20 * MiB);
  assert.equal((await request('html', 50 * MiB, paid)).maxBytes, 50 * MiB);
  await assert.rejects(request('zip', 20 * MiB + 1), { status: 413 });
  await assert.rejects(request('html', 50 * MiB + 1, paid), { status: 413 });
  await assert.rejects(request('html', 0), { status: 400 });
  await assert.rejects(uploads.createUpload(owner, { kind: 'zip', filename: 'a.html', sizeBytes: 10 }), { status: 400 });
  const archive = await createZipArchive([entry]);
  const { uploadUrl } = await request('html', archive.length);
  assert.equal((await put(uploadUrl, archive)).status, 400);
  assert.equal(objects.size, 0);
});

test('HTML uploads enforce exact lengths while reading and stop at the first excess chunk', async () => {
  const { uploads, app, request, put, objects } = fixture();
  const short = await request('html', html.length + 1);
  assert.equal((await put(short.uploadUrl, html)).status, 400);
  const mismatch = await request('html', html.length);
  assert.equal((await put(mismatch.uploadUrl, html, { 'content-length': '1' })).status, 400);
  const { uploadUrl, uploadId } = await request('html', html.length);
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(html);
      controller.enqueue(Uint8Array.of(0));
    },
    cancel() { canceled = true; },
  });
  const res = await app.request(uploadUrl, {
    method: 'PUT', body, duplex: 'half',
    headers: { authorization: 'Bearer fixture', 'content-length': String(html.length) },
  } as RequestInit);
  assert.equal(res.status, 413);
  assert.ok(canceled);
  assert.equal((await put(uploadUrl, html)).status, 404);
  await assert.rejects(uploads.consumeUpload(owner, uploadId), missing);
  assert.equal(objects.size, 0);
});

test('HTML ZIP validation rejects unsafe entries, ambiguous names and malformed archives', async () => {
  const { zip, objects } = fixture();
  const linked = Buffer.from(await createZipArchive([entry, { name: 'link.txt', data: Buffer.from('target') }]));
  const directory = linked.readUInt32LE(linked.length - 6);
  const second = directory + 46 + linked.readUInt16LE(directory + 28);
  linked.writeUInt16LE(0xa1ff, second + 40);
  assert.equal((await readZipEntries(linked)).size, 1);
  for (const bytes of [
    linked, html, await createZipArchive([{ name: 'notes.txt', data: html }]),
    ...await Promise.all(['../extra.txt', '/extra.txt', 'INDEX.html', ' index.html', 'index.html/extra.txt']
      .map(name => createZipArchive([entry, { name, data: html }]))),
  ]) {
    assert.equal((await zip(bytes)).response.status, 400);
  }
  const many = await createZipArchive([entry, ...Array.from({ length: 1500 }, (_, i) => ({
    name: i + '.txt', data: Buffer.alloc(0),
  }))]);
  assert.equal((await zip(many)).response.status, 413);
  assert.equal(objects.size, 0);
});

test('HTML ZIP validation caps expansion and applies the plan limit to retained bytes', async () => {
  const { zip, uploads } = fixture(1024);
  const make = (size: number, keep: boolean) => createZipArchive([
    keep ? { name: 'index.html', data: Buffer.from('<img src="asset.png">') } : entry,
    { name: 'asset.png', data: Buffer.alloc(size) },
  ]);
  for (const bytes of [await make(2048, false), await make(1024, true)]) {
    assert.ok(bytes.length < 1024);
    assert.equal((await zip(bytes)).response.status, 413);
  }
  const forged = Buffer.from(await make(4096, true));
  const directory = forged.readUInt32LE(forged.length - 6);
  const second = directory + 46 + forged.readUInt16LE(directory + 28);
  forged.writeUInt32LE(100, second + 24);
  forged.writeUInt32LE(100, forged.readUInt32LE(second + 42) + 22);
  assert.equal((await zip(forged)).response.status, 413);
  const accepted = await zip(await make(1200, false));
  assert.equal(accepted.response.status, 201);
  const result = await uploads.consumeUpload(owner, accepted.uploadId);
  assert.equal(result.sizeBytes, html.length);
  assert.equal(result.files.length, 1);
});

test('HTML uploads run the shared safety checks before staging files', async () => {
  const { request, put, zip, objects } = fixture();
  const form = Buffer.from('<input type="password">');
  const { uploadUrl } = await request('html', form.length);
  const direct = await put(uploadUrl, form);
  const bundle = await zip(await createZipArchive([
    { name: 'index.html', data: Buffer.from('<script src="config.js"></script>') },
    { name: 'config.js', data: Buffer.from('const config = {"role":"service_role"};') },
  ]));
  for (const response of [direct, bundle.response]) {
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'SAFETY_CHECK_FAILED');
  }
  assert.equal(objects.size, 0);
});

test('HTML content digests use sorted retained paths and file bytes regardless of packaging', async () => {
  const { zip, uploads } = fixture();
  const page = { name: 'index.html', data: Buffer.from('<img src="a.png">') };
  const asset = { name: 'a.png', data: Buffer.alloc(300) };
  const hash = createHash('sha256');
  for (const { name, data } of [asset, page]) {
    hash.update(name).update('\0').update(createHash('sha256').update(data).digest());
  }
  const expected = hash.digest('hex');
  for (const entries of [[page, asset], [asset, page, { name: 'extra.txt', data: html }]]) {
    const { uploadId, response } = await zip(await createZipArchive(entries, { deflate: entries.length === 2 }));
    assert.equal(response.status, 201);
    assert.equal((await uploads.consumeUpload(owner, uploadId)).contentHash, expected);
  }
  const changed = await zip(await createZipArchive([page, { ...asset, data: Buffer.alloc(300, 1) }]));
  assert.notEqual((await uploads.consumeUpload(owner, changed.uploadId)).contentHash, expected);
});

test('A near-limit ZIP remains private staging data until the separate deployment action', async () => {
  const { zip, uploads, policy, objects } = fixture();
  const store = createInMemoryHtmlCommunityStore();
  const snapshots = new Map<string, Buffer>();
  const publisher = createCloudHtmlArtifactPublisher({
    shareOrigin: 'https://share.invalid',
    storage: {
      async putBlobIfAbsent(key, bytes) { snapshots.set(key, bytes); return { uploaded: true }; },
      async getObjectBuffer(key) { return snapshots.get(key)!; },
      async headObject(key) { return snapshots.has(key) ? { contentLength: snapshots.get(key)!.length } : null; },
    },
  });
  const service = new HtmlCommunityService({ policy, store, publisher });
  const archive = await createZipArchive([
    { name: 'bundle/index.html', data: Buffer.from('<video src="scene.mp4"></video>') },
    { name: 'bundle/scene.mp4', data: Buffer.alloc(20 * MiB - 1024) },
  ], { deflate: false });
  assert.ok(archive.length > 20 * MiB - 1024 && archive.length < 20 * MiB);
  const { response, uploadId } = await zip(archive);
  assert.equal(response.status, 201);
  assert.ok((await uploads.inspectUpload(owner, uploadId)).sizeBytes > 20 * MiB - 1024);
  assert.equal(objects.size, 1);
  assert.equal(snapshots.size, 0);
  assert.deepEqual(await store.listAuthorSubmissions(owner.userId), []);
  assert.equal(await store.countAuthorDailyDeploys(owner.userId, 0), 0);
  assert.equal(await store.countAuthorPublicLinks(owner.userId), 0);
  const { files, sizeBytes } = await uploads.consumeUpload(owner, uploadId);
  assert.equal(objects.size, 0);
  assert.equal(snapshots.size, 0);
  const { submission } = await service.uploadAndDeploy(owner, { files });
  assert.equal(submission.webPublish?.totalBytes, sizeBytes);
  assert.ok(snapshots.size > 0);
  assert.equal(await store.countAuthorDailyDeploys(owner.userId, 0), 1);
  assert.equal(await store.countAuthorPublicLinks(owner.userId), 1);
});
