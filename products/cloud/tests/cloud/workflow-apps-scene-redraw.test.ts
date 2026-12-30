import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { compileDramaAdPlanFallback, WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { createFakeMediaJobs, makeAuth } from './workflow-apps-fixtures.ts';

const asset = () => ({ assetId: randomUUID(), versionId: randomUUID() });
const redraw = { version: 1, target: 'scene', action: 'regenerate', confirmed: true, mode: 'regenerate' };

async function setup(uploaded = false) {
  const store = createMemoryWorkflowAppsStore();
  const media = createFakeMediaJobs(0);
  const actor = makeAuth();
  const missing = new Set<string>();
  const seen: string[] = [];
  const models: Model[] = [
    { provider: 'opendesign', source: 'live', modality: 'image', id: 'opendesign:seedream-5.0-flash',
      modelId: 'seedream-5.0-flash', label: 'Seedream', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 3 },
    { provider: 'opendesign', source: 'live', modality: 'video', id: 'opendesign:magi-2',
      modelId: 'magi-2', label: 'Magi', mode: 'text-to-video', maxInputImages: 2,
      nativeOptions: { durations: [4, 5], ratios: ['9:16'] } },
  ];
  const worker = () => new WorkflowAppRunner({
    store, mediaJobs: media.port, listModels: async () => models,
    async resolveProducts(_actor, refs) {
      seen.push(...refs.map(ref => ref.versionId));
      return refs.filter(ref => !missing.has(ref.versionId))
        .map(ref => ({ ...ref, modality: 'image', mimeType: 'image/jpeg', sizeBytes: 700 }));
    },
    llm: { planDramaAd: async input => ({ ...compileDramaAdPlanFallback(input), scenePrompt: 'A quiet pier.' }) },
  });
  const runner = worker();
  runner.nudge = () => {};
  const api = createWorkflowAppRoutes({ store, runner, getAuth: () => actor });
  const post = (path: string, body: unknown) => api.request('/drama-ad/runs' + path, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  const item = {
    title: 'Pier', script: '(1) 4s\nA: Ready?\n(2) 4s\nB: Yes!',
    imageModel: models[0].id, videoModel: models[1].id, ...(uploaded ? { sceneReference: asset() } : { generateScene: true }),
  };
  const response = await post('', { items: [item], mode: 'confirm_turnaround' });
  assert.equal(response.status, 201);
  const { runs: [{ runId }] } = await response.json() as { runs: WorkflowAppRunRecord[] };
  const read = async () => (await store.getRun(actor, 'drama-ad', runId))!;
  await runner.tickOnce();
  await runner.tickOnce();
  const original = await read();
  assert.equal(original.status, 'awaiting_confirmation', original.errorMessage ?? undefined);
  seen.length = 0;
  return {
    original, read, worker, missing, seen, models, store, actor,
    jobs: () => [...media.jobsById.values()],
    edit: (body: unknown) => post('/' + runId + '/review-image', body),
    approve: (scene: number) => post('/' + runId + '/confirm', { reviewVersions: { turnaround: 1, scene } }),
  };
}

for (const mode of ['regenerate', 'reference']) {
  test('scene ' + mode + ' retires the deleted set and pins only the new version for rendering', async () => {
    const { original, edit, read, worker, missing, seen, approve, jobs } = await setup(mode === 'reference');
    const old = original.input.sceneReference!;
    missing.add(old.versionId);
    const references = mode === 'reference' ? [asset()] : [];
    const count = jobs().length;
    assert.equal((await edit({ ...redraw, mode, references })).status, 200);
    const queued = await read();
    assert.equal(queued.input.sceneReference, undefined);
    assert.equal(queued.input.generateScene, true);
    assert.equal(queued.state.scene?.versions?.[0].versionId, old.versionId);
    assert.equal(queued.state.outputs.scene, undefined);
    await worker().tickOnce();
    const ready = await read();
    assert.equal(ready.status, 'awaiting_confirmation', ready.errorMessage ?? undefined);
    assert.equal(jobs().length, count + 1);
    const order = jobs()[count];
    assert.deepEqual(order.references, references);
    assert.deepEqual(ready.input.sceneReference, { assetId: order.assetId, versionId: order.versionId });
    assert.equal(ready.input.generateScene, undefined);
    assert.deepEqual(ready.state.turnaround, original.state.turnaround);
    assert.equal((await approve(1)).status, 409);
    assert.equal((await approve(2)).status, 200);
    await worker().tickOnce();
    const clips = jobs().filter(job => job.modality === 'video');
    assert.equal(clips.length, 2);
    for (const clip of clips) assert.deepEqual(clip.references[1], { ...ready.input.sceneReference, role: 'reference' });
    assert.ok(!seen.includes(old.versionId));
  });
}

test('a previously queued scene redraw resumes without resolving the stale input pin', async () => {
  const { original, store, actor, edit, worker, missing, read, seen } = await setup();
  assert.equal((await edit(redraw)).status, 200);
  await store.updateRunProgress(actor.workspaceId, original.runId, { input: original.input });
  missing.add(original.input.sceneReference!.versionId);
  await worker().tickOnce();
  const ready = await read();
  assert.equal(ready.status, 'awaiting_confirmation', ready.errorMessage ?? undefined);
  assert.equal(ready.input.sceneReference?.versionId, ready.state.scene?.versionId);
  assert.ok(!seen.includes(original.input.sceneReference!.versionId));
});

test('a redraw checks actual dependencies and reserves video capacity for the replacement', async () => {
  const { edit, original, missing, models, worker, read, jobs } = await setup();
  const previous = original.input.sceneReference!;
  const replacement = asset();
  const reference = { ...redraw, mode: 'reference', references: [replacement] };
  missing.add(previous.versionId);
  assert.equal((await edit({ ...redraw, mode: 'adjust', feedback: 'Make it sunny.' })).status, 404);
  assert.equal((await edit({ ...redraw, target: 'turnaround' })).status, 404);
  missing.add(replacement.versionId);
  assert.equal((await edit(reference)).status, 404);
  missing.delete(replacement.versionId);
  models[1] = { ...models[1], maxInputImages: 1 };
  assert.equal((await edit(redraw)).status, 400);
  models[1] = { ...models[1], maxInputImages: 2 };
  assert.equal((await edit(reference)).status, 200);
  missing.add(replacement.versionId);
  await worker().tickOnce();
  const failed = await read();
  assert.equal(failed.state.scene?.status, 'failed');
  assert.equal(failed.input.sceneReference, undefined);
  assert.equal(jobs().length, 2);
  assert.equal((await edit({ ...redraw, version: 2 })).status, 200);
  await worker().tickOnce();
  assert.equal((await read()).state.scene?.version, 3);
  assert.equal((await read()).status, 'awaiting_confirmation');
  assert.equal(jobs().length, 3);
});
