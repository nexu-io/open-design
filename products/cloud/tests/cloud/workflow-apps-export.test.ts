import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import { workflowAssetContentPath, type WorkflowAppRunState } from '../../shared/workflow-apps.ts';
import { createAssetReadAliasRoutes } from '../../src/routes/assets.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import type { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { createMemoryStorage, makeAuth, mountTestApp } from './workflow-apps-fixtures.ts';

const script = '第一场，雨天\r\n店员：借你一把伞。\r\n顾客：好！';
const srt = '1\n00:00:00,270 --> 00:00:03,450\n借你一把伞。\n';
const photo = { assetId: randomUUID(), versionId: randomUUID() };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);

// The handoff uses ZIP STORE. Verify actual entry payloads, not text in filenames.
async function unzip(response: Response) {
  assert.equal(response.status, 200);
  const buf = Buffer.from(await response.arrayBuffer());
  const files = new Map<string, Buffer>();
  let pos = 0;
  while (buf.readUInt32LE(pos) === 0x04034b50) {
    const length = buf.readUInt32LE(pos + 18);
    const nameLength = buf.readUInt16LE(pos + 26);
    const name = buf.toString('utf8', pos + 30, pos + 30 + nameLength);
    assert.ok(name.startsWith('Delivery/'));
    pos += 30 + nameLength + buf.readUInt16LE(pos + 28);
    files.set(name.slice('Delivery/'.length), buf.subarray(pos, pos + length));
    pos += length;
  }
  return files;
}

async function setup(options: { legacy?: boolean; rough?: 'same' | 'copy'; unconfirmed?: boolean } = {}) {
  const owner = makeAuth();
  const { store, runner } = mountTestApp({ defaultAuth: owner });
  const { storage, objects } = createMemoryStorage();
  for (const name of ['clean', 'rough', 'film', 'shot']) objects.set(name, Buffer.from(name));
  if (options.rough === 'copy') objects.set('rough', Buffer.from('clean'));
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
    async readAssetBytes({ auth, workspaceId, assetId, versionId }) {
      calls.push(versionId);
      assert.equal(auth?.userId, owner.userId);
      assert.equal(workspaceId, owner.workspaceId);
      assert.deepEqual({ assetId, versionId }, photo);
      return jpeg;
    },
  }));
  return {
    app, calls, get: (path: string, actor = 'owner', method = 'GET') =>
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
