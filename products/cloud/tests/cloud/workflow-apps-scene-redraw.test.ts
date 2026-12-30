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

async function queueImages(scene: 'generated' | 'uploaded' | 'none') {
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
    imageModel: models[0].id, videoModel: models[1].id,
    ...(scene === 'uploaded' && { sceneReference: asset() }),
    ...(scene === 'generated' && { generateScene: true }),
  };
  const response = await post('', { items: [item], mode: 'confirm_turnaround' });
  assert.equal(response.status, 201);
  const { runs: [{ runId }] } = await response.json() as { runs: WorkflowAppRunRecord[] };
  const read = async () => (await store.getRun(actor, 'drama-ad', runId))!;
  await runner.tickOnce();
  return {
    runId, read, worker, missing, seen, models, store, actor, post,
    jobs: () => [...media.jobsById.values()],
    submitted: media.submittedRequestIds,
    edit: (body: unknown) => post('/' + runId + '/review-image', body),
    approve: (scene?: number, turnaround = 1) => post('/' + runId + '/confirm', { reviewVersions: { turnaround, scene } }),
  };
}

async function setup(uploaded = false) {
  const fixture = await queueImages(uploaded ? 'uploaded' : 'generated');
  await fixture.worker().tickOnce();
  const original = await fixture.read();
  assert.equal(original.status, 'awaiting_confirmation', original.errorMessage ?? undefined);
  fixture.seen.length = 0;
  return { ...fixture, original };
}

for (const order of ['initial', 'review-image', 'reroll-cast']) {
  test(order + ' never substitutes a different paid model for a single free-form cast sheet', async () => {
    const { read, worker, submitted, models, runId, edit, post } = await queueImages('none');
    const planned = await read();
    assert.ok(planned.state.plan);
    assert.equal(planned.state.plan.templateId, undefined);
    assert.equal(planned.input.imageModel, models[0].modelId);
    if (order !== 'initial') {
      await worker().tickOnce();
      assert.equal((await read()).status, 'awaiting_confirmation');
      const response = order === 'review-image'
        ? await edit({ ...redraw, target: 'turnaround' })
        : await post('/' + runId + '/reroll-cast', { confirmed: true });
      assert.equal(response.status, 200);
    }
    const cost = (await read()).state.spentUsd;
    const before = submitted.length;
    models[0] = { ...models[0], id: 'opendesign:nano-banana-3', modelId: 'nano-banana-3' };
    await worker().tickOnce();
    const failed = await read();
    assert.equal(failed.status, 'failed');
    assert.match(failed.errorMessage ?? '', /model is unavailable/);
    assert.equal(submitted.length, before);
    assert.equal(failed.state.spentUsd, cost);
    if (order !== 'initial') {
      assert.equal(failed.state.turnaround?.status, 'failed');
      assert.equal((await edit({ action: 'restore', target: 'turnaround', version: 2, restoreVersion: 1 })).status, 200);
      assert.equal((await read()).status, 'awaiting_confirmation');
      assert.equal(submitted.length, before);
    }
  });
}

test('a standalone adjustment without an explicit mode reaches the approved video prompts', async () => {
  const { edit, worker, read, approve, jobs } = await queueImages('none');
  await worker().tickOnce();
  const feedback = 'Use a dark green jacket.';
  assert.equal((await edit({
    version: 1, action: 'regenerate', target: 'turnaround', confirmed: true, feedback,
  })).status, 200);
  await worker().tickOnce();
  assert.equal((await read()).state.turnaround?.editMode, 'adjust');
  assert.ok(jobs()[1].prompt.includes(feedback));
  assert.equal((await approve(undefined, 2)).status, 200);
  await worker().tickOnce();
  const clips = jobs().filter(job => job.modality === 'video');
  assert.equal(clips.length, 2);
  for (const clip of clips) assert.ok(clip.prompt.includes(feedback));
});

test('a legacy cast redraw checks the pinned upload only when approving the video', async () => {
  const { original, worker, edit, read, approve, missing, seen, submitted, actor, store } = await setup(true);
  const pinned = original.input.sceneReference!;
  const outputs = { ...original.state.outputs };
  delete outputs.scene;
  await store.updateRunProgress(actor.workspaceId, original.runId, { state: { ...original.state, scene: undefined, outputs } });
  missing.add(pinned.versionId);
  assert.equal((await edit({ ...redraw, target: 'turnaround' })).status, 200);
  await worker().tickOnce();
  const ready = await read();
  assert.equal(ready.status, 'awaiting_confirmation', ready.errorMessage ?? undefined);
  assert.equal(ready.state.turnaround?.version, 2);
  assert.equal(ready.state.scene, undefined);
  assert.deepEqual(ready.input.sceneReference, pinned);
  assert.ok(!seen.includes(pinned.versionId));
  assert.equal((await approve(undefined, 2)).status, 404);
  assert.ok(seen.includes(pinned.versionId));
  assert.equal(submitted.length, 2);
});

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

for (const mode of ['regenerate', 'adjust']) {
  test('cast ' + mode + ' skips a deleted scene until video approval', async () => {
    const { edit, original, missing, seen, worker, read, jobs, approve } = await setup();
    const pinned = original.input.sceneReference!;
    missing.add(pinned.versionId);
    const cast = original.state.turnaround!;
    const feedback = mode === 'adjust' ? 'Add a red scarf.' : undefined;
    assert.equal((await edit({ ...redraw, mode, target: 'turnaround', feedback })).status, 200);
    await worker().tickOnce();
    const ready = await read();
    assert.equal(ready.status, 'awaiting_confirmation', ready.errorMessage ?? undefined);
    assert.equal(ready.state.turnaround?.version, 2);
    assert.deepEqual(ready.state.scene, original.state.scene);
    assert.deepEqual(jobs()[2].references, mode === 'adjust' ? [{ assetId: cast.assetId, versionId: cast.versionId }] : []);
    assert.ok(!seen.includes(pinned.versionId));
    assert.equal((await approve(1, 2)).status, 404);
    assert.ok(seen.includes(pinned.versionId));
    assert.equal(jobs().length, 3);
  });
}

test('a fixed scene replaces only explicitly tagged set sources and keeps other image numbers', async () => {
  const { post, original, missing, seen, worker, jobs, models } = await setup(true);
  const before = jobs().length;
  models[1] = { ...models[1], maxInputImages: 3 };
  const [source, cast, product] = [asset(), asset(), asset()];
  const pinned = original.input.sceneReference!;
  const item = {
    ...original.input, visualReferences: [source, cast], visualReferenceTargets: ['scene', 'turnaround'], productReference: product,
  };
  const submit = (changes = {}) => post('', { items: [{ ...item, ...changes }], mode: 'confirm_turnaround' });
  missing.add(source.versionId);
  assert.equal((await submit({ visualReferenceTargets: undefined })).status, 404);
  assert.equal((await submit({ sceneReference: undefined, generateScene: true })).status, 404);
  for (const required of [cast, pinned, product]) {
    missing.add(required.versionId);
    assert.equal((await submit()).status, 404);
    missing.delete(required.versionId);
  }
  seen.length = 0;
  assert.equal((await submit()).status, 201);
  await worker().tickOnce();
  await worker().tickOnce();
  assert.ok(!seen.includes(source.versionId));
  assert.equal(jobs().length, before + 1);
  assert.deepEqual(jobs()[before].references, [cast, product]);
  assert.match(jobs()[before].prompt, /图1 = 画面要求中的参考图2|Image 1 = .*2/);
});
