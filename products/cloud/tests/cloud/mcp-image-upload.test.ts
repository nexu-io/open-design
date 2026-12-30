import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { imageUploadLimit, imageUploadTypes } from '../../shared/mcp-image-upload.ts';
import { imageUploadConsent } from '../../src/auth/image-upload-consent.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { uploadTickets } from '../../src/db/schema/blobs-assets.ts';
import { redactValue } from '../../src/infra/logger.ts';
import { createImageUpload, imageUploadPath } from '../../src/mcp/image-upload.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { verifyUploadedImage } from '../../src/workers/verify-uploaded-image.ts';
import { NON_ENGLISH_LOCALES } from '../../studio/src/i18n/manifest.ts';
import { createFakeDb, InMemoryStorage, UID_A, WID_A } from './worker-media-fixtures.ts';

const auth: AuthContext = {
  userId: UID_A, workspaceId: WID_A, role: 'editor', entry: 'mcp', authMode: 'oidc',
  authMethod: 'oauth_bearer', effectiveWriteAccess: 'writable', scopes: ['mcp:tools', 'assets:write'],
};
const origin = 'https://studio.example.test';
const sample = () => sharp({ create: { width: 6, height: 5, channels: 3, background: 'blue' } });
const png = await sample().png().toBuffer();
const prepare = {
  action: 'prepare_upload', requestId: 'cover', filename: 'cover.png', mimeType: 'image/png',
  sizeBytes: png.length, sha256: createHash('sha256').update(png).digest('hex'),
};

function fixture() {
  const storage = new InMemoryStorage();
  const row = {} as typeof uploadTickets.$inferSelect;
  const queued: unknown[] = [];
  const db = createFakeDb({
    selectQueue: [[], ...Array.from({ length: 25 }, () => [row])],
    onInsert(table, values) {
      if (table === uploadTickets) Object.assign(row, values);
      return [values];
    },
    onUpdate(table, values) {
      if (table === uploadTickets) Object.assign(row, values);
      return [row];
    },
  });
  const assets = new AssetLibraryService({
    db, storage, queues: {
      async enqueueMediaIngest(name, payload) {
        assert.equal(name, 'upload_commit');
        queued.push(payload);
        return {} as never;
      },
    },
  });
  const upload = createImageUpload({ db, storage, assets, origin });
  const confirm = () => upload.call(auth, { action: 'confirm_upload', requestId: 'cover', uploadId: row.id });
  const put = (grant: Record<string, unknown>, body = png, extra = {}) => upload.put(new Request(String(grant.uploadUrl), {
    method: 'PUT', headers: { ...(grant.headers as Record<string, string>), ...extra }, body: new Uint8Array(body),
  }));
  return { ...upload, assets, row, queued, storage, confirm, put };
}

test('hosted upload consent names the new permission in all supported languages', () => {
  const titles = ['en', ...NON_ENGLISH_LOCALES].map(locale => {
    const permission = imageUploadConsent(locale + ',en;q=0.5');
    assert.match(permission.detail, /assets:write.*PNG, JPEG, WebP, GIF.*16 MiB/);
    return permission.title;
  });
  assert.equal(new Set(titles).size, titles.length);
});

test('only a writable editor with explicit asset and MCP scopes can stage an image', async () => {
  const { call, row, assets } = fixture();
  for (const change of [
    { scopes: ['mcp:tools', 'assets:read'] }, { scopes: ['assets:write'] }, { role: 'viewer' },
    { effectiveWriteAccess: 'read_only' }, { effectiveWriteAccess: 'unknown' }, { effectiveWriteAccess: undefined },
  ] as Partial<AuthContext>[]) {
    await assert.rejects(call({ ...auth, ...change }, prepare), { status: 403 });
  }
  for (const change of [
    { mimeType: 'image/svg+xml' }, { mimeType: 'video/mp4' }, { mimeType: 'audio/wav' },
    { sizeBytes: imageUploadLimit + 1 }, { sizeBytes: 0 }, { filename: '../cover.png' }, { sha256: '' },
  ]) await assert.rejects(call(auth, { ...prepare, ...change }), { status: 400 });
  assets.libraryQuota.gateUpload = async (_, __, input) => {
    assert.equal(input.purpose, 'library_asset');
    assert.equal(input.sizeBytes, imageUploadLimit);
    throw new CloudError('LIBRARY_QUOTA_EXCEEDED', 'Full', { status: 413 });
  };
  await assert.rejects(call(auth, { ...prepare, sizeBytes: imageUploadLimit }), { code: 'LIBRARY_QUOTA_EXCEEDED' });
  assert.equal(row.id, undefined);
});

test('retries rotate the PUT credential, bind every parameter and enqueue only one library commit', async () => {
  const { call, row, assets, confirm, put, queued } = fixture();
  const first = await call(auth, prepare);
  assert.equal(first.uploadUrl, origin + imageUploadPath);
  const redacted = JSON.stringify(redactValue(first));
  assert.ok(!redacted.includes(imageUploadPath));
  assert.ok(!redacted.includes((first.headers as Record<string, string>).Authorization));
  assert.ok(row.expiresAt.getTime() <= Date.now() + 300_000);
  assert.ok(!JSON.stringify(row).includes((first.headers as Record<string, string>).Authorization.split('.')[1]));
  const grant = await call(auth, prepare);
  assert.equal(grant.uploadId, first.uploadId);
  for (const change of [{ filename: 'other.png' }, { mimeType: 'image/gif' }, { sizeBytes: 9 }, { sha256: 'a'.repeat(64) }]) {
    await assert.rejects(call(auth, { ...prepare, ...change }), { code: 'REQUEST_ID_CONFLICT' });
  }
  await assert.rejects(put(first), { status: 403 });
  await assert.rejects(put(grant, png, { Origin: 'https://other.example' }), { status: 403 });
  await assert.rejects(put(grant, png, { 'Content-Type': 'image/gif' }), { status: 415 });
  await assert.rejects(put(grant, png, { 'Content-Length': '1' }), { status: 413 });
  await assert.rejects(confirm(), /incomplete/);
  assert.equal((await put(grant)).status, 200);
  await assert.rejects(put(grant), { status: 403 });
  assert.equal((await call(auth, prepare)).state, 'ready');
  for (const change of [{ workspaceId: randomUUID() }, { userId: randomUUID() }]) {
    for (const action of ['confirm_upload', 'abort_upload']) {
      await assert.rejects(call({ ...auth, ...change, role: 'owner' }, { action, requestId: 'cover', uploadId: row.id }), { status: 403 });
    }
  }
  await assert.rejects(assets.confirmUploadTicket(auth, row.id), { status: 403 });
  await assert.rejects(assets.abortUploadTicket(auth, row.id), { status: 403 });
  assert.equal((await confirm()).state, 'queued');
  assert.equal((await confirm()).replayed, true);
  assert.equal(queued.length, 1);
  assert.equal(row.purpose, 'library_asset');
  row.state = 'committed';
  row.resultPayload = { assetId: randomUUID(), versionId: randomUUID(), privateField: 'hidden' };
  const expected = { state: 'committed', uploadId: row.id, assetId: row.resultPayload.assetId, versionId: row.resultPayload.versionId, replayed: true };
  assert.deepEqual(await confirm(), expected);
  assert.deepEqual(await call(auth, prepare), expected);
});

test('truncation, overflow, digest mismatch, expiry and cancellation leave no visible asset', async () => {
  for (const body of [png.subarray(1), Buffer.concat([png, png]), Buffer.alloc(png.length)]) {
    const { call, put, confirm, queued, storage } = fixture();
    const grant = await call(auth, prepare);
    await assert.rejects(put(grant, body), /shorter|exceeds|SHA-256/);
    await assert.rejects(put(grant), { status: 403 });
    await assert.rejects(confirm(), /failed/);
    assert.equal(storage.objects.size + queued.length, 0);
  }
  const { call, row, confirm, put, storage, queued } = fixture();
  const grant = await call(auth, prepare);
  row.expiresAt = new Date(0);
  await assert.rejects(put(grant), { status: 410 });
  await assert.rejects(confirm(), { status: 410 });
  const other = fixture();
  await other.put(await other.call(auth, prepare));
  const aborted = await other.call(auth, { action: 'abort_upload', requestId: 'cover', uploadId: other.row.id });
  assert.equal(aborted.state, 'aborted');
  await assert.rejects(other.confirm(), { status: 410 });
  assert.equal(storage.objects.size + queued.length + other.storage.objects.size + other.queued.length, 0);
});

test('worker decodes the actual submitted image and rejects spoofed, malformed or changed bytes', async () => {
  for (const mime of imageUploadTypes) {
    const image = await sample().toFormat(mime.slice(6) as 'png' | 'jpeg' | 'webp' | 'gif').toBuffer();
    const ticket = { maxBytes: image.length, expectedMimeType: mime };
    await verifyUploadedImage(image, image.length, ticket);
    await assert.rejects(verifyUploadedImage(image, image.length - 1, ticket), /size mismatch/);
    await assert.rejects(verifyUploadedImage(image, image.length, { ...ticket, expectedMimeType: mime === 'image/png' ? 'image/gif' : 'image/png' }), /format mismatch/);
  }
  for (const file of [Buffer.from('<svg/>'), png.subarray(0, 33)]) {
    await assert.rejects(verifyUploadedImage(file, file.length, { maxBytes: file.length, expectedMimeType: 'image/png' }), /Invalid/);
  }
});

test('consent explains default team visibility and storage use in every locale', () => {
  const details = ['en', ...NON_ENGLISH_LOCALES].map(locale => imageUploadConsent(locale).detail);
  assert.match(details[0], /storage.*visible to the team by default/);
  assert.match(imageUploadConsent('zh-CN').detail, /存储空间.*默认对团队可见/);
  assert.equal(new Set(details).size, details.length);
});

function animation(format: 'gif' | 'webp', frames: number) {
  const pixels = Buffer.concat(Array.from({ length: frames }, (_, i) => Buffer.alloc(300, i % 2 ? 240 : 10)));
  return sharp(pixels, { raw: { width: 10, height: 10 * frames, pageHeight: 10, channels: 3 } })
    [format]({ delay: Array(frames).fill(100) }).toBuffer();
}

for (const [format, frames, error] of [
  ['webp', 2, /animated WebP/i], ['gif', 2, null], ['gif', 120, null], ['gif', 121, /120 frames/],
] as const) {
  test(`checks ${frames}-frame ${format} before enqueue and on the worker`, async () => {
    const image = await animation(format, frames);
    assert.equal((await sharp(image).metadata()).pages, frames);
    const { call, put, confirm, queued, storage, row } = fixture();
    const grant = await call(auth, {
      ...prepare, filename: 'clip.' + format, mimeType: 'image/' + format,
      sizeBytes: image.length, sha256: createHash('sha256').update(image).digest('hex'),
    });
    if (error) {
      await assert.rejects(put(grant, image), error);
      await assert.rejects(confirm(), error);
      await assert.rejects(verifyUploadedImage(image, image.length, row), error);
      assert.equal(queued.length + storage.objects.size, 0);
    } else {
      await put(grant, image);
      assert.equal((await confirm()).state, 'queued');
      await verifyUploadedImage(image, image.length, row);
    }
  });
}

test('only verified-image workers can consume MCP commits', async () => {
  const { call, put, confirm, queued } = fixture();
  await put(await call(auth, prepare));
  await confirm();
  const { QueueService } = await import('../../src/infra/queues.ts');
  const routes: string[] = [];
  const sink = (name: string) => ({ add: () => routes.push(name) });
  const queues = Object.assign(Object.create(QueueService.prototype), {
    mediaIngest: sink('legacy'), mcpImageIngest: sink('verified'),
  });
  await queues.enqueueMediaIngest('upload_commit', queued[0]);
  await queues.enqueueMediaIngest('upload_commit', { ...queued[0] as object, mcpImage: undefined });
  assert.deepEqual(routes, ['verified', 'legacy']);
});

test('a stalled body is cancelled after one minute', async t => {
  const { call, assets, storage, row } = fixture();
  const grant = await call(auth, prepare);
  const upload = createImageUpload({ db: createFakeDb({ selectQueue: [[row]] }), assets, storage, origin });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let cancelled = false;
  const stream = new ReadableStream({ cancel() { cancelled = true; } });
  const result = upload.put(new Request(String(grant.uploadUrl), {
    method: 'PUT', headers: grant.headers as HeadersInit, body: stream, duplex: 'half',
  } as RequestInit));
  const rejected = assert.rejects(result, { status: 408 });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(60_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled, true);
  await rejected;
});

test('four in-flight bodies exhaust the process budget until storage finishes', async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const pending: Promise<Response>[] = [];
  try {
    for (let i = 0; i < 4; i++) {
      const { call, put, storage } = fixture();
      const started = Promise.withResolvers<void>();
      storage.putObject = async () => { started.resolve(); await promise; };
      pending.push(put(await call(auth, prepare)));
      await started.promise;
    }
    const next = fixture();
    const grant = await next.call(auth, prepare);
    await assert.rejects(next.put(grant), { status: 429 });
    assert.equal(next.row.resultPayload?.phase, 'issued');
    resolve();
    await Promise.all(pending);
    assert.equal((await next.put(grant)).status, 200);
  } finally {
    resolve();
    await Promise.allSettled(pending);
  }
});

test('consent and hosted tool guidance state both GIF limits and exclude animated WebP', async () => {
  const { imageUploadGuide } = await import('../../shared/mcp-image-upload.ts');
  const { readFile } = await import('node:fs/promises');
  const translations = JSON.parse(await readFile(new URL('../../studio/src/i18n/mcp-image-upload.json', import.meta.url), 'utf8'));
  for (const locale of ['en', ...NON_ENGLISH_LOCALES]) {
    const detail = imageUploadConsent(locale).detail;
    assert.match(detail, /WebP.*GIF.*120.*64/);
    if (locale !== 'en') assert.match(Object.values(translations[locale]).join(' '), /WebP.*GIF.*120.*64/);
  }
  assert.match(imageUploadGuide, /Animated WebP is unsupported/);
  assert.match(imageUploadGuide, /120 frames.*64 million total pixels/);
});
