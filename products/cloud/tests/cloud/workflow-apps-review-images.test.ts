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
  modality: 'video', source: 'live', mode: 'text-to-video', maxInputImages: 2,
  nativeOptions: { durations: [4, 5, 6, 7, 8, 9, 10], ratios: ['9:16'] },
};
const item = {
  title: 'Books', script: '(1) 4s\nReader: Which book?\n(2) 4s\nClerk: That one!',
  imageModel: image.id, videoModel: video.id, generateScene: true,
};

function setup(polls = 0) {
  const owner = makeAuth();
  const settings = { actor: owner, models: [image, video], denied: '' };
  const store = createMemoryWorkflowAppsStore();
  const media = createFakeMediaJobs(polls);
  const runner = new WorkflowAppRunner({
    store, mediaJobs: media.port,
    async listModels() { return settings.models; },
    async resolveProducts(_actor, refs) {
      return refs.filter(ref => ref.assetId !== settings.denied).map(ref => ({
        ...ref, modality: 'image', mimeType: 'image/jpeg', sizeBytes: 512,
      }));
    },
    llm: { async planDramaAd(input) { return compileDramaAdPlanFallback(input); } },
    readAssetBytes: async () => Buffer.from('clip'),
    stitcher: {
      async stitchDramaAd() {
        return { cleanStorageKey: 'clean.mp4', cleanBytes: 4, finalStorageKey: 'final.mp4', finalBytes: 4, usedFfmpeg: true };
      },
    },
  });
  runner.nudge = () => {};
  const app = createWorkflowAppRoutes({ store, runner, getAuth: () => settings.actor });
  const post = (path: string, body: unknown) => app.request('/drama-ad/' + path, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  async function start(changes: Record<string, unknown> = {}, mode = 'confirm_turnaround') {
    const response = await post('runs', { mode, items: [{ ...item, ...changes }] });
    assert.equal(response.status, 201);
    const { runs: [run] } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const read = async () => (await store.getRun(owner, 'drama-ad', run.runId))!;
    const action = (name: string, body: unknown) => post('runs/' + run.runId + '/' + name, body);
    await runner.tickOnce();
    await runner.tickOnce();
    return { id: run.runId, read, action, edit: (body: unknown) => action('review-image', body) };
  }
  return { settings, start, post, runner, media, jobs: () => [...media.jobsById.values()] };
}

test('generate, edit only the cast, replace and restore the set, then render the approved versions', async () => {
  const { settings, start, runner, jobs, post } = setup();
  const original = photo();
  const { read, action, edit, id } = await start({ visualReferences: [original] });
  const initial = await read();
  assert.equal(initial.status, 'awaiting_confirmation', initial.errorMessage ?? undefined);
  assert.equal(initial.state.spentUsd, 0.08);
  assert.equal(initial.input.generateScene, undefined);
  assert.equal(initial.input.sceneReference?.assetId, initial.state.scene?.assetId);
  assert.deepEqual(jobs().map(j => j.references), [[original], [original]]);
  assert.equal((await action('confirm', {})).status, 409);
  assert.equal((await action('reroll-cast', {})).status, 409);
  const request = { target: 'turnaround', version: 1, action: 'regenerate', feedback: 'Only the clerk wears glasses.' };
  assert.equal((await edit(request)).status, 400);
  settings.models = [{ ...image, maxInputImages: 1 }, video];
  assert.equal((await edit({ ...request, confirmed: true })).status, 400);
  settings.models = [image, video];
  assert.equal((await edit({ ...request, confirmed: true })).status, 200);
  assert.equal((await edit({ ...request, confirmed: true })).status, 409);
  assert.equal((await action('confirm', { reviewVersions: { turnaround: 1, scene: 1 } })).status, 409);
  await runner.tickOnce();
  const after = await read();
  assert.equal(after.state.turnaround?.version, 2);
  assert.deepEqual(after.state.scene, initial.state.scene);
  assert.deepEqual(jobs()[2].references, [
    original, { assetId: initial.state.turnaround?.assetId, versionId: initial.state.turnaround?.versionId },
  ]);
  assert.match(jobs()[2].prompt, /Only the clerk wears glasses/);
  const replacement = photo();
  const swap = { target: 'scene', version: 1, action: 'replace', replacement };
  settings.denied = replacement.assetId;
  assert.equal((await edit(swap)).status, 404);
  settings.denied = '';
  assert.equal((await edit(swap)).status, 200);
  assert.deepEqual((await read()).input.sceneReference, replacement);
  assert.equal((await edit(swap)).status, 409);
  assert.equal((await edit({ target: 'scene', version: 2, action: 'restore', restoreVersion: 1 })).status, 200);
  const ready = await read();
  assert.equal(ready.state.scene?.version, 3);
  assert.deepEqual(ready.input.sceneReference, initial.input.sceneReference);
  assert.equal(ready.state.spentUsd, 0.12);
  assert.equal(jobs().length, 3);
  const approve = (scene: number) => post('runs/approve-batch', { runIds: [id], reviewVersions: { [id]: { turnaround: 2, scene } } });
  assert.equal((await approve(1)).status, 409);
  assert.equal((await approve(3)).status, 200);
  assert.ok((await read()).state.scene?.confirmedAt);
  assert.equal((await edit({ ...swap, version: 3 })).status, 409);
  for (let tick = 0; tick < 3; tick++) await runner.tickOnce();
  const finished = await read();
  assert.equal(finished.status, 'succeeded', finished.errorMessage ?? undefined);
  assert.equal(finished.state.spentUsd, 0.34);
  assert.equal(jobs().length, 5);
  for (const clip of jobs().slice(3)) {
    assert.doesNotMatch(clip.prompt, /Only the clerk wears glasses/);
    assert.deepEqual(clip.references, [
      { assetId: jobs()[2].assetId, versionId: jobs()[2].versionId, role: 'reference' },
      { ...initial.input.sceneReference, role: 'reference' },
    ]);
  }
});

test('a pre-uploaded scene is free, can be refined independently, and its new image is pinned for videos', async () => {
  const { start, jobs, runner, post } = setup();
  const sceneReference = photo();
  assert.equal((await post('runs', { items: [{ ...item, sceneReference }] })).status, 400);
  assert.equal((await post('runs', { items: [{ ...item, generateScene: 'false' }] })).status, 400);
  const { read, edit, action } = await start({ generateScene: false, sceneReference });
  const first = await read();
  assert.equal(first.state.scene?.assetId, sceneReference.assetId);
  assert.equal(first.state.outputs.scene.mimeType, 'image/jpeg');
  assert.equal(first.state.spentUsd, 0.04);
  assert.equal(jobs().length, 1);
  const newRef = photo();
  const request = { target: 'scene', version: 1, action: 'regenerate', confirmed: true, references: [newRef] };
  assert.equal((await edit(request)).status, 200);
  await runner.tickOnce();
  const updated = await read();
  assert.deepEqual(updated.state.turnaround, first.state.turnaround);
  assert.deepEqual(jobs()[1].references, [newRef, sceneReference]);
  assert.equal(updated.input.sceneReference?.assetId, jobs()[1].assetId);
  assert.equal((await action('confirm', { reviewVersions: { turnaround: 1, scene: 1 } })).status, 409);
  assert.equal((await action('confirm', { reviewVersions: { turnaround: 1, scene: 2 } })).status, 200);
  await runner.tickOnce();
  assert.deepEqual(jobs()[2].references[1], { ...updated.input.sceneReference, role: 'reference' });
});

test('one failed order never discards, duplicates or bills the successful sibling again', async () => {
  const { start, runner, jobs, media } = setup();
  const submit = media.port.submitGeneration;
  media.port.submitGeneration = async (actor, input) => {
    if (String(input.requestId).endsWith('_scene_v1')) throw new Error('Service unavailable');
    return submit(actor, input);
  };
  const { read, edit } = await start({}, 'auto');
  const failed = await read();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.state.scene?.status, 'failed');
  assert.equal(failed.state.turnaround?.status, 'succeeded');
  assert.equal(await runner.tickOnce(), false);
  const retry = { action: 'regenerate', version: 1, confirmed: true };
  assert.equal((await edit({ ...retry, target: 'turnaround' })).status, 409);
  assert.equal((await edit({ ...retry, target: 'scene' })).status, 200);
  await runner.tickOnce();
  const result = await read();
  assert.equal(result.status, 'awaiting_confirmation');
  assert.equal(result.mode, 'confirm_turnaround');
  assert.equal(await runner.tickOnce(), false);
  assert.deepEqual(result.state.turnaround, failed.state.turnaround);
  assert.equal(result.state.scene?.version, 2);
  assert.equal(result.state.spentUsd, 0.08);
  assert.equal(jobs().length, 2);
});

test('cancel both in-flight image jobs and charge only requested scenes in the estimate', async () => {
  const { start, media, post } = setup(2);
  const estimateResponse = await post('estimate', { count: 3, sceneCount: 2 });
  const { estimate } = await estimateResponse.json() as { estimate: { stageNowUsd: number } };
  assert.equal(estimate.stageNowUsd, 0.20);
  assert.equal((await post('estimate', { count: 2, sceneCount: 3 })).status, 400);
  const { action, read } = await start();
  assert.equal((await read()).status, 'running');
  assert.equal((await action('cancel', {})).status, 200);
  assert.deepEqual(media.cancelledJobIds, [...media.jobsById.keys()]);
});

test('a free upload to repair an automatic run does not authorize spending on videos', async () => {
  const { start, runner, media, jobs } = setup();
  const submit = media.port.submitGeneration;
  media.port.submitGeneration = async (actor, input) => {
    if (String(input.requestId).endsWith('_turnaround_v1')) return { job: { state: 'failed', id: 'failed-cast' } };
    return submit(actor, input);
  };
  const { action, read, edit } = await start({}, 'auto');
  assert.equal((await read()).status, 'failed');
  const replacement = photo();
  assert.equal((await edit({ target: 'turnaround', version: 1, action: 'replace', replacement })).status, 200);
  const ready = await read();
  assert.equal(ready.mode, 'confirm_turnaround');
  assert.equal(ready.status, 'awaiting_confirmation');
  assert.equal(ready.state.spentUsd, 0.04);
  assert.equal(await runner.tickOnce(), false);
  assert.equal(jobs().length, 1);
  assert.equal((await action('confirm', { reviewVersions: { turnaround: 2, scene: 1 } })).status, 200);
  assert.equal(await runner.tickOnce(), true);
  assert.deepEqual(jobs()[1].references[0], { ...replacement, role: 'reference' });
});

test('single-sheet reviews check the supplied version while old clients may omit it', async () => {
  const { start } = setup();
  const { action, edit } = await start({ generateScene: false });
  assert.equal((await edit({ action: 'replace', target: 'turnaround', version: 1, replacement: photo() })).status, 200);
  assert.equal((await action('confirm', { reviewVersions: { turnaround: 1 } })).status, 409);
  assert.equal((await action('confirm', { reviewVersions: { turnaround: 2, scene: 1 } })).status, 409);
  assert.equal((await action('confirm', { reviewVersions: { turnaround: 2 } })).status, 200);
  const legacy = await setup().start({ generateScene: false });
  assert.equal((await legacy.action('confirm', {})).status, 200);
});

test('batch approval refuses a stale or no longer pending pair before advancing any other selected run', async () => {
  const { start, post } = setup();
  const one = await start({ generateScene: false });
  const two = await start();
  const approve = () => post('runs/approve-batch', {
    runIds: [one.id, two.id], reviewVersions: { [one.id]: { turnaround: 1 }, [two.id]: { turnaround: 1, scene: 1 } },
  });
  assert.equal((await two.edit({ action: 'replace', target: 'scene', version: 1, replacement: photo() })).status, 200);
  assert.equal((await approve()).status, 409);
  assert.equal((await one.read()).status, 'awaiting_confirmation');
  assert.equal((await two.action('confirm', { reviewVersions: { turnaround: 1 } })).status, 409);
  assert.equal((await two.action('confirm', { reviewVersions: { turnaround: 1, scene: 2 } })).status, 200);
  assert.equal((await approve()).status, 409);
  assert.equal((await one.read()).status, 'awaiting_confirmation');
});

test('a lost reference between edit and pickup can be restored without charging or releasing the videos', async () => {
  const { start, settings, jobs, runner } = setup();
  const { read, edit } = await start();
  const first = await read();
  const extra = photo();
  const revise = { target: 'turnaround', action: 'regenerate', version: 1, confirmed: true, references: [extra] };
  settings.actor = makeAuth({ scopes: ['assets:write', 'assets:read'] });
  assert.equal((await edit(revise)).status, 403);
  settings.actor = makeAuth({ scopes: ['assets:write', 'media:generate'] });
  assert.equal((await edit(revise)).status, 403);
  settings.actor = makeAuth();
  assert.equal((await edit(revise)).status, 200);
  settings.denied = extra.assetId;
  await runner.tickOnce();
  assert.equal((await read()).state.turnaround?.status, 'failed');
  assert.equal((await edit({ action: 'restore', target: 'turnaround', version: 2, restoreVersion: 1 })).status, 200);
  const restored = await read();
  assert.equal(restored.state.turnaround?.assetId, first.state.turnaround?.assetId);
  assert.equal(restored.status, 'awaiting_confirmation');
  assert.equal(await runner.tickOnce(), false);
  assert.equal(jobs().length, 2);
});

test('a transient poll failure reuses the scene receipt and never submits the cast twice', async t => {
  const { start, runner, media } = setup(1);
  const { read } = await start();
  const sceneJob = (await read()).state.scene!.mediaJobId;
  const poll = media.port.getJob;
  let failed = false;
  media.port.getJob = async (actor, id) => {
    if (id === sceneJob && !failed) {
      failed = true;
      throw new Error('Temporary read failure');
    }
    return poll(actor, id);
  };
  let now = Date.now() + 5000;
  t.mock.method(Date, 'now', () => now);
  assert.equal(await runner.tickOnce(), true);
  const partial = await read();
  assert.equal(partial.state.turnaround?.status, 'succeeded');
  assert.equal(partial.state.scene?.stage, 'checking_original');
  assert.equal(partial.state.spentUsd, 0.04);
  now += 5000;
  assert.equal(await runner.tickOnce(), true);
  const result = await read();
  assert.equal(result.status, 'awaiting_confirmation');
  assert.equal(result.state.scene?.mediaJobId, sceneJob);
  assert.equal(result.state.spentUsd, 0.08);
  assert.equal(media.submittedRequestIds.length, 2);
});
