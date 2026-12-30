import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { compileDramaAdPlanFallback, WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { createFakeMediaJobs, makeAuth } from './workflow-apps-fixtures.ts';

const photo = () => ({ assetId: randomUUID(), versionId: randomUUID() });
const image: Model = {
  id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', label: 'Seedream', provider: 'opendesign',
  modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 4,
};
const video: Model = {
  id: 'opendesign:magi-2', modelId: 'magi-2', label: 'Magi 2', provider: 'opendesign',
  modality: 'video', source: 'live', mode: 'text-to-video', maxInputImages: 3,
  nativeOptions: { durations: [4, 5, 6, 7, 8, 9, 10], ratios: ['9:16'] },
};

function fixture() {
  const owner = makeAuth();
  const store = createMemoryWorkflowAppsStore();
  const media = createFakeMediaJobs(0);
  const missing = new Set<string>();
  const lookedUp: string[] = [];
  const inspiration = photo();
  const item = {
    title: 'Bookshop', script: '(1) 4s\nReader: Which book?\n(2) 4s\nClerk: That one!',
    visualReferences: [inspiration], generateScene: true, imageModel: image.id, videoModel: video.id,
  };
  function restart() {
    const runner = new WorkflowAppRunner({
      store, mediaJobs: media.port,
      async listModels() { return [image, video]; },
      async resolveProducts(_actor, refs) {
        lookedUp.push(...refs.map(ref => ref.versionId));
        return refs.filter(ref => !missing.has(ref.versionId)).map(ref => ({
          ...ref, modality: 'image', mimeType: 'image/jpeg', sizeBytes: 512,
        }));
      },
      llm: {
        async planDramaAd(input) {
          return { ...compileDramaAdPlanFallback(input), scenePrompt: 'An empty bookshop with wooden shelves.', sceneReferenceIndices: [] };
        },
      },
      readAssetBytes: async () => Buffer.from('clip'),
      stitcher: {
        async stitchDramaAd() {
          return { cleanStorageKey: 'clean.mp4', cleanBytes: 4, finalStorageKey: 'final.mp4', finalBytes: 4, usedFfmpeg: true };
        },
      },
    });
    runner.nudge = () => {};
    const app = createWorkflowAppRoutes({ store, runner, getAuth: () => owner });
    const post = (path: string, body: unknown) => app.request('/drama-ad/runs' + path, {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    });
    return { runner, post };
  }
  async function start(changes: Record<string, unknown> = {}) {
    const { runner, post } = restart();
    const response = await post('', { items: [{ ...item, ...changes }], mode: 'confirm_turnaround' });
    assert.equal(response.status, 201);
    const { runs: [run] } = await response.json() as { runs: WorkflowAppRunRecord[] };
    await runner.tickOnce();
    await runner.tickOnce();
    const read = async () => (await store.getRun(owner, 'drama-ad', run.runId))!;
    const ready = await read();
    assert.equal(ready.status, 'awaiting_confirmation', ready.errorMessage ?? undefined);
    return { id: run.runId, path: '/' + run.runId, read, post };
  }
  const videos = () => [...media.jobsById.values()].filter(job => job.modality === 'video');
  return { item, inspiration, missing, lookedUp, restart, start, videos, store, owner };
}

test('approving and retrying after a restart use only the replacement images', async () => {
  const { start, restart, inspiration, missing, lookedUp, videos } = fixture();
  const { path, post, read } = await start();
  const turnaround = photo();
  const scene = photo();
  for (const [target, replacement] of Object.entries({ turnaround, scene })) {
    assert.equal((await post(path + '/review-image', { action: 'replace', target, replacement, version: 1 })).status, 200);
  }
  missing.add(inspiration.versionId);
  lookedUp.length = 0;
  const approve = () => restart().post(path + '/confirm', { reviewVersions: { turnaround: 2, scene: 2 } });
  missing.add(scene.versionId);
  assert.equal((await approve()).status, 404);
  missing.delete(scene.versionId);
  assert.equal((await approve()).status, 200);
  const render = async () => {
    const { runner } = restart();
    for (let i = 0; i < 3; i++) await runner.tickOnce();
    const run = await read();
    assert.equal(run.status, 'succeeded', run.errorMessage ?? undefined);
  };
  await render();
  assert.equal(videos().length, 2);
  const retry = () => restart().post(path + '/shots/1/reroll', { videoModel: video.id });
  missing.add(scene.versionId);
  assert.equal((await retry()).status, 404);
  missing.delete(scene.versionId);
  assert.equal((await retry()).status, 200);
  await render();
  assert.equal(videos().length, 3);
  assert.equal(lookedUp.includes(inspiration.versionId), false);
  for (const clip of videos()) {
    assert.deepEqual(clip.references, [turnaround, scene].map(ref => ({ ...ref, role: 'reference' })));
  }
});

test('a deleted portrait cast keeps approval reversible and a completed delivery intact', async () => {
  const { start, restart, missing, videos } = fixture();
  const { id, path, post, read } = await start({ generateScene: undefined, visualReferences: undefined });
  const original = (await read()).state.turnaround!;
  const replacement = photo();
  const edit = (body: object) => post(path + '/review-image', { target: 'turnaround', ...body });
  assert.equal((await edit({ action: 'replace', version: 1, replacement })).status, 200);
  missing.add(replacement.versionId);
  const reviewVersions = { turnaround: 2 };
  assert.equal((await post(path + '/confirm', { reviewVersions })).status, 404);
  assert.equal((await post('/approve-batch', { runIds: [id], reviewVersions: { [id]: reviewVersions } })).status, 404);
  assert.equal((await read()).status, 'awaiting_confirmation');
  assert.equal(videos().length, 0);

  assert.equal((await edit({ action: 'restore', version: 2, restoreVersion: 1 })).status, 200);
  assert.equal((await post(path + '/confirm', { reviewVersions: { turnaround: 3 } })).status, 200);
  const { runner } = restart();
  for (let i = 0; i < 3; i++) await runner.tickOnce();
  const delivered = await read();
  assert.equal(delivered.status, 'succeeded');
  assert.ok(delivered.state.outputs.final);
  missing.add(original.versionId!);
  assert.equal((await post(path + '/shots/1/reroll', {})).status, 404);
  assert.deepEqual(await read(), delivered);
  assert.equal(videos().length, 2);
});

test('before planning, require inspiration photos; at approval, check the product attached by the saved plan', async () => {
  const { start, restart, item, inspiration, missing, videos } = fixture();
  missing.add(inspiration.versionId);
  assert.equal((await restart().post('', { items: [item] })).status, 404);
  missing.clear();
  // A modern planner would infer a template from this script. This saved fallback
  // plan still sends the product separately, so its access must be rechecked.
  const productReference = photo();
  const { id, path, post, read } = await start({ script: '(1) 4s\n店员：你想找哪本书？\n(2) 4s\n顾客：我要那一本。', productReference });
  const run = await read();
  assert.equal(run.state.plan?.templateId, undefined);
  const reviewVersions = { turnaround: 1, scene: 1 };
  const batch = () => post('/approve-batch', { runIds: [id], reviewVersions: { [id]: reviewVersions } });
  missing.add(inspiration.versionId);
  missing.add(productReference.versionId);
  assert.equal((await batch()).status, 404);
  assert.equal((await post(path + '/confirm', { reviewVersions })).status, 404);
  missing.delete(productReference.versionId);
  assert.equal((await batch()).status, 200);
  missing.add(run.state.turnaround!.versionId!);
  await restart().runner.tickOnce();
  assert.equal((await read()).status, 'failed');
  assert.deepEqual(videos(), []);
});

test('a mixed approval batch checks the standalone product only for the plan that actually sends it', async () => {
  const { owner, store, start, restart, lookedUp, missing, inspiration } = fixture();
  const product = photo();
  const { read } = await start({ productReference: product });
  const run = await read();
  const templatePhoto = photo();
  const template: WorkflowAppRunRecord = {
    ...run, runId: randomUUID(),
    input: { ...run.input, productReference: templatePhoto },
    state: { ...run.state, plan: { ...run.state.plan!, templateId: 'commerce-dialogue/locked' } },
  };
  const app = (await store.getApp('drama-ad', owner.workspaceId))!;
  const { runner } = restart();
  missing.add(inspiration.versionId);
  missing.add(templatePhoto.versionId);
  lookedUp.length = 0;
  await runner.preflightVideos(owner, app, [template, run]);
  assert.deepEqual(lookedUp.sort(), [run.state.turnaround!.versionId, run.input.sceneReference!.versionId, product.versionId].sort());
  missing.add(product.versionId);
  await assert.rejects(runner.preflightVideos(owner, app, [run, template]), { code: 'ASSET_VERSION_UNAVAILABLE' });
  await assert.rejects(runner.preflightVideos(makeAuth({ scopes: ['media:generate'] }), app, [template]),
    { code: 'INSUFFICIENT_SCOPE' });
});
