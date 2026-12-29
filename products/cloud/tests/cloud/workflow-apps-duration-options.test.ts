import assert from 'node:assert/strict';
import { it } from 'node:test';
import { incompatibleDramaClip } from '../../shared/drama-ad-video.ts';
import { maxDramaClipSeconds, snapVideoDurationToModel } from '../../shared/drama-ad-video-options.ts';
import type { Model } from '../../shared/gateway.ts';
import { buildActorSnapshotFromAuth, buildInitialWorkflowRunState, WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { createFakeMediaJobs, makeAuth } from './workflow-apps-fixtures.ts';

const model: Model = {
  id: 'opendesign:other', provider: 'opendesign', modelId: 'other', label: 'Other', source: 'live',
  mode: 'text-to-video', modality: 'video', maxInputImages: 2,
  generationOptions: { delivery: 'provider', fields: [
    { key: 'duration', label: 'Duration', kind: 'number', min: 4, max: 10, step: 4 },
  ] },
};

it('honors a published step even when the upper bound is not a valid duration', () => {
  assert.equal(maxDramaClipSeconds(model), 8);
  assert.equal(incompatibleDramaClip(model, [{ durationSec: 8 }]), undefined);
  assert.equal(incompatibleDramaClip(model, [{ durationSec: 10 }]), 10);
  assert.deepEqual(snapVideoDurationToModel(10, model, true), { paramDuration: 8, effectiveSec: 8 });
});

it('uses native duration capabilities ahead of serialized defaults, without a fixed global clip ceiling', () => {
  const live = { ...model, nativeOptions: { durations: { values: [5, 4, 9, 20, -1] } } };
  assert.equal(incompatibleDramaClip(live, [{ durationSec: 9 }, { durationSec: 20 }]), undefined);
  assert.equal(incompatibleDramaClip(live, [{ durationSec: 8 }]), 8);
  assert.deepEqual(snapVideoDurationToModel(20, live, true), { paramDuration: 20, effectiveSec: 20 });
});

it('never treats automatic duration as a way to render an arbitrary locked clip', () => {
  const automatic: Model = { ...model, generationOptions: { delivery: 'provider', fields: [
    { key: 'duration', label: 'Duration', kind: 'choice', choices: [{ label: 'Auto', value: -1 }] },
  ] } };
  assert.equal(incompatibleDramaClip(automatic, [{ durationSec: 9 }]), 9);
  const nativeAuto = { ...model, nativeOptions: { durations: { values: [-1] } } };
  for (const current of [automatic, nativeAuto]) {
    assert.equal(maxDramaClipSeconds(current), undefined);
    assert.equal(incompatibleDramaClip(current, [{ durationSec: 5 }]), 5);
    assert.equal(snapVideoDurationToModel(9, current, true), undefined);
  }
});

it('takes the current account duration limits for the same model without carrying a previous cap forward', () => {
  const common = { ...model, id: 'opendesign:magi-2', modelId: 'magi-2' };
  for (const durations of [[4, 5], [5, 4, 6, 7, 8, 9, 10, 12, 15], [4, 6, 8]]) {
    const current = { ...common, nativeOptions: { durations } };
    assert.equal(maxDramaClipSeconds(current), Math.max(...durations));
    assert.equal(incompatibleDramaClip(current, [{ durationSec: 9 }]), durations.includes(9) ? undefined : 9);
  }
  const unspecified = { ...common, generationOptions: undefined };
  assert.equal(maxDramaClipSeconds(unspecified), undefined);
  assert.equal(incompatibleDramaClip(unspecified, [{ durationSec: 9 }]), undefined);
});

it('stops before buying a sheet if an explicitly selected model disappears from the live catalog', async () => {
  const store = createMemoryWorkflowAppsStore();
  const actor = makeAuth();
  const app = (await store.getApp('drama-ad', actor.workspaceId))!;
  const media = createFakeMediaJobs(0);
  const [run] = await store.createRuns(actor, [{
    batchId: 'batch_missing', appSlug: app.slug, title: 'Demo', mode: 'auto',
    input: { title: 'Demo', script: '(1) 4s\nHost: Hello!\n(2) 4s\nGuest: Hi!', videoModel: 'opendesign:missing' },
    state: buildInitialWorkflowRunState(app, 'auto'), actorSnapshot: buildActorSnapshotFromAuth(actor),
  }]);
  const runner = new WorkflowAppRunner({ store, mediaJobs: media.port, listModels: async () => [model] });
  await runner.tickOnce();
  await runner.tickOnce();
  const failed = await store.getRun(actor, app.slug, run.runId);
  assert.match(failed?.errorMessage ?? '', /No substitute/);
  assert.equal(media.submittedRequestIds.length, 0);
});
