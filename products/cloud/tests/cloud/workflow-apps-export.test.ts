import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { Hono } from 'hono';
import { readZipEntries } from '../../shared/browser-zip.ts';
import { workflowAssetContentPath, type WorkflowAppRunState } from '../../shared/workflow-apps.ts';
import { createAssetReadAliasRoutes } from '../../src/routes/assets.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import type { WorkflowAppArtifactStorage, WorkflowAppAssetStreamReader } from '../../src/routes/workflow-apps-helpers.ts';
import type { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { createMemoryStorage, makeAuth, mountTestApp } from './workflow-apps-fixtures.ts';

const script = '第一场，雨天\r\n店员：借你一把伞。\r\n顾客：好！';
const srt = '1\n00:00:00,270 --> 00:00:03,450\n借你一把伞。\n';
const photo = { assetId: randomUUID(), versionId: randomUUID() };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);

// Streamed entries carry sizes in a data descriptor. Read the central directory
// and verify the CRC and expanded payload of both STORE and DEFLATE entries.
async function unzip(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  const entries = await readZipEntries(new Uint8Array(await response.arrayBuffer()));
  const files = new Map<string, Buffer>();
  for (const [name, data] of entries) {
    assert.ok(name.startsWith('Delivery/'));
    files.set(name.slice('Delivery/'.length), Buffer.from(data));
  }
  return files;
}

async function setup(options: { legacy?: boolean; rough?: 'same' | 'copy'; unconfirmed?: boolean; stream?: boolean } = {}) {
  const owner = makeAuth();
  const { store, runner } = mountTestApp({ defaultAuth: owner });
  const { storage: memory, objects } = createMemoryStorage();
  for (const name of ['clean', 'rough', 'film', 'shot']) objects.set(name, Buffer.from(name));
  if (options.rough === 'copy') objects.set('rough', Buffer.from('clean'));
  const opened: string[] = [];
  const metadata = (bytes: Buffer) => ({ contentLength: bytes.length, etag: `"${bytes.toString('hex')}"` });
  const storage: WorkflowAppArtifactStorage = options.stream ? {
    async headObject(key) {
      const bytes = objects.get(key);
      return bytes ? metadata(bytes) : null;
    },
    async getObjectStream(key) {
      opened.push(key);
      const bytes = objects.get(key)!;
      return { ...metadata(bytes), stream: Readable.from([bytes.subarray(0, 2), bytes.subarray(2)]) };
    },
    async getObjectBuffer(key) {
      opened.push('buffer:' + key);
      throw new Error('Expected streaming storage');
    },
  } : memory;
  const video = (slot: string, storageKey: string) =>
    ({ slot, storageKey, label: slot, kind: 'video' as const, mimeType: 'video/mp4' });
  const state: WorkflowAppRunState = {
    steps: [], traces: [],
    plan: { title: 'Adapted', visualStyle: 'day', characters: [], beats: [], srt },
    shots: [{ index: 1, slot: 'shot_01', label: '1', version: 1, dialogue: '', visualPrompt: '', durationSec: 4, status: 'succeeded' }],
    scene: options.legacy ? undefined : {
      ...photo, version: 3, prompt: '', status: 'succeeded', confirmedAt: options.unconfirmed ? undefined : '2026-12-29',
    },
    outputs: {
      clean: video('clean', 'clean'), final: video('final', 'film'), shot_01: video('shot_01', 'shot'),
      rough_cut: video('rough_cut', options.rough === 'same' ? 'clean' : 'rough'),
      turnaround: { slot: 'turnaround', storageKey: 'cast', kind: 'image', mimeType: 'image/png', label: 'Cast' },
      ...(!options.legacy && { scene: {
        slot: 'scene', label: 'Scene', kind: 'image' as const, mimeType: 'image/png', url: 'https://invalid.example/ignore',
        ...photo,
      } }),
    },
  };
  objects.set('cast', Buffer.from('cast'));
  const [run] = await store.createRuns(owner, [{
    batchId: 'delivery', appSlug: 'drama-ad', title: 'Delivery', mode: 'confirm_turnaround',
    input: { title: 'Original', script, sceneReference: photo }, actorSnapshot: null, state,
  }]);
  await store.updateRunProgress(owner.workspaceId, run.runId, { status: options.unconfirmed ? 'awaiting_confirmation' : 'succeeded' });
  const calls: string[] = [];
  const assetStreams: Readable[] = [];
  function checkAsset({ auth, workspaceId, assetId, versionId }: Parameters<WorkflowAppAssetStreamReader>[0]) {
    calls.push(versionId);
    assert.equal(auth?.userId, owner.userId);
    assert.equal(workspaceId, owner.workspaceId);
    assert.deepEqual({ assetId, versionId }, photo);
  }
  const app = new Hono();
  const assetService: Pick<AssetLibraryService, 'openAssetVersionFile'> = {
    async openAssetVersionFile(auth, ref) {
      assert.equal(auth.userId, owner.userId);
      assert.deepEqual(ref, photo);
      return {
        status: 200, contentLength: jpeg.length, metadata: {
          ...photo, mimeType: 'image/jpeg', filename: 'room.jpg', etag: 'v3', sizeBytes: jpeg.length,
          sha256: 'sample', s3Key: 'scene', metadata: null,
        },
        body: (async function* () { yield jpeg; })(),
      };
    },
  };
  app.route('/motion-api/assets', createAssetReadAliasRoutes({
    getAuth: () => owner, assetService: assetService as AssetLibraryService,
  }));
  app.route('/apps', createWorkflowAppRoutes({
    runner, store, storage,
    getAuth: c => {
      if (c.req.header('actor') === 'other') return makeAuth({ workspaceId: randomUUID() });
      if (c.req.header('actor') === 'writer') return makeAuth({ scopes: ['assets:write'] });
      if (c.req.header('actor') === 'denied') return makeAuth({ userId: randomUUID() });
      return owner;
    },
    async resolveProducts(actor, refs) {
      return actor.userId === owner.userId
        ? refs.map(ref => ({ ...ref, modality: 'image', mimeType: 'image/jpeg', sizeBytes: jpeg.length })) : [];
    },
    openAssetStream: options.stream ? async input => {
      checkAsset(input);
      const stream = Readable.from([jpeg.subarray(0, 2), jpeg.subarray(2)]);
      assetStreams.push(stream);
      return stream;
    } : undefined,
    async readAssetBytes(input) {
      checkAsset(input);
      assert.ok(!options.stream);
      return jpeg;
    },
  }));
  return {
    app, calls, opened, assetStreams, get: (path: string, actor = 'owner', method = 'GET') =>
      app.request('/apps/drama-ad/runs/' + run.runId + '/' + path, { method, headers: { actor } }),
  };
}

test('all materials carry the pinned scene, submitted text, aligned SRT and distinct rough cut', async () => {
  const { get, calls } = await setup();
  const files = await unzip(await get('export.zip'));
  assert.deepEqual([...files.keys()].sort(), [
    'cast.png', 'clean.mp4', 'film.mp4', 'plan.json', 'raw_clips/01.mp4', 'rough_cut.mp4', 'scene.jpg', 'script.txt', 'subs.srt',
  ]);
  assert.equal(files.get('script.txt')?.toString(), script);
  assert.equal(files.get('subs.srt')?.toString(), srt);
  assert.equal(files.get('clean.mp4')?.toString(), 'clean');
  assert.equal(files.get('rough_cut.mp4')?.toString(), 'rough');
  assert.equal(files.get('film.mp4')?.toString(), 'film');
  assert.equal(files.get('raw_clips/01.mp4')?.toString(), 'shot');
  assert.equal(files.get('cast.png')?.toString(), 'cast');
  assert.equal(JSON.parse(files.get('plan.json')!.toString()).srt, srt);
  assert.deepEqual(files.get('scene.jpg'), jpeg);
  assert.deepEqual([...await unzip(await get('export.zip?include=script,subs'))].map(([key]) => key), ['script.txt', 'subs.srt']);
  assert.deepEqual(calls, [photo.versionId]);
});

test('deduplicate a shared clean/rough object or identical bytes but allow an explicit rough-only export', async () => {
  for (const rough of ['same', 'copy'] as const) {
    const { get } = await setup({ rough });
    const both = await unzip(await get('export.zip?include=clean,rough_cut'));
    assert.deepEqual([...both.keys()], ['clean.mp4']);
    const only = await unzip(await get('export.zip?include=rough_cut'));
    assert.equal(only.get('rough_cut.mp4')?.toString(), 'clean');
  }
});

test('text downloads preserve UTF-8 and scene downloads use the authorized version route, including old uploads', async () => {
  for (const legacy of [false, true]) {
    const { app, get } = await setup({ legacy });
    const path = 'artifacts/script?download=1';
    const text = await get(path);
    assert.equal(text.status, 200);
    assert.match(text.headers.get('Content-Disposition')!, /attachment;.*Delivery_script.txt/);
    assert.equal(await text.text(), script);
    const head = await get(path, 'owner', 'HEAD');
    assert.equal(head.headers.get('Content-Length'), String(Buffer.byteLength(script)));
    assert.equal(await head.text(), '');
    assert.equal(await (await get('artifacts/subtitles?download=1')).text(), srt);
    const redirect = await get('artifacts/scene?download=1');
    assert.equal(redirect.status, 302);
    const location = redirect.headers.get('location')!;
    assert.equal(location, workflowAssetContentPath(photo.assetId, photo.versionId, true));
    const image = await app.request(location);
    assert.match(image.headers.get('Content-Disposition')!, /attachment/);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), jpeg);
    assert.deepEqual((await unzip(await get('export.zip?include=scene'))).get('scene.jpg'), jpeg);
  }
});

test('unapproved scenes and inaccessible versions never enter ZIP, and cross-workspace reads are rejected', async () => {
  const { get, calls } = await setup();
  for (const path of ['artifacts/script?download=1', 'artifacts/scene?download=1', 'export.zip']) {
    assert.equal((await get(path, 'other')).status, 404);
    assert.equal((await get(path, 'writer')).status, 403);
  }
  assert.equal((await get('export.zip?include=scene', 'denied')).status, 404);
  assert.deepEqual(calls, []);
  const review = await setup({ unconfirmed: true });
  assert.equal((await review.get('export.zip?include=scene')).status, 404);
  assert.deepEqual(review.calls, []);
});

test('streamed handoff preserves the approved JPEG, original script and a distinct rough cut', async () => {
  const { get, calls, opened, assetStreams } = await setup({ stream: true });
  const files = await unzip(await get('export.zip?include=clean,rough_cut,scene,script,subs'));
  assert.deepEqual([...files.keys()].sort(), ['clean.mp4', 'rough_cut.mp4', 'scene.jpg', 'script.txt', 'subs.srt']);
  assert.deepEqual(files.get('scene.jpg'), jpeg);
  assert.equal(files.get('script.txt')?.toString(), script);
  assert.equal(files.get('subs.srt')?.toString(), srt);
  assert.equal(files.get('clean.mp4')?.toString(), 'clean');
  assert.equal(files.get('rough_cut.mp4')?.toString(), 'rough');
  assert.deepEqual(opened.sort(), ['clean', 'rough']);
  assert.deepEqual(calls, [photo.versionId]);
  assert.equal(assetStreams.length, 1);
});

test('streaming skips duplicate rough footage by key or ETag without dropping a rough-only request', async () => {
  for (const rough of ['same', 'copy'] as const) {
    const { get, opened } = await setup({ stream: true, rough });
    const both = await unzip(await get('export.zip?include=clean,rough_cut'));
    assert.deepEqual([...both], [['clean.mp4', Buffer.from('clean')]]);
    assert.deepEqual(opened, ['clean']);
    const only = await unzip(await get('export.zip?include=rough_cut'));
    assert.deepEqual([...only], [['rough_cut.mp4', Buffer.from('clean')]]);
    assert.deepEqual(opened, ['clean', rough === 'same' ? 'clean' : 'rough']);
  }
});

test('ZIP HEAD probes no media for text or known objects, and releases any scene probe', async () => {
  const { get, opened, calls, assetStreams } = await setup({ stream: true, legacy: true });
  for (const include of ['script', 'rough_cut', 'scene']) {
    const head = await get('export.zip?include=' + include, 'owner', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'application/zip');
    assert.equal(head.body, null);
    if (include !== 'scene') assert.deepEqual(calls, []);
  }
  assert.deepEqual(opened, []);
  assert.ok(assetStreams.every(stream => stream.destroyed));
  assert.deepEqual((await unzip(await get('export.zip?include=scene'))).get('scene.jpg'), jpeg);
});

test('ZIP probes and streaming GET never open unapproved or inaccessible scene bytes', async () => {
  const denied = await setup({ stream: true });
  const review = await setup({ stream: true, unconfirmed: true });
  for (const method of ['HEAD', 'GET']) {
    assert.equal((await denied.get('export.zip?include=scene', 'denied', method)).status, 404);
    assert.equal((await review.get('export.zip?include=scene', 'owner', method)).status, 404);
  }
  const files = await unzip(await denied.get('export.zip?include=scene,script', 'denied'));
  assert.deepEqual([...files], [['script.txt', Buffer.from(script)]]);
  assert.deepEqual(denied.calls, []);
  assert.deepEqual(review.calls, []);
});
