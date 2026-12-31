import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Model } from '../../shared/gateway.ts';
import { failedClipKeys, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { normalizeParsedDramaPlan } from '../../src/services/workflow-app-llm.ts';
import { compileDramaAdPlanFallback, WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { buildRerollShotState } from '../../src/services/workflow-apps-store-shared.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { createMemoryStorage, makeAuth } from './workflow-apps-fixtures.ts';

const video = (modelId: string, durations: number[]): Model => ({
  id: 'opendesign:' + modelId, modelId, label: modelId, provider: 'opendesign',
  modality: 'video', source: 'live', mode: 'text-to-video', maxInputImages: 2,
  nativeOptions: { durations, ratios: ['9:16'] },
});
const long = video('long', [10]);
const short = video('short', [5]);
const flexible = video('flexible', [5, 10]);
const image: Model = {
  id: 'opendesign:image', modelId: 'image', label: 'Image', provider: 'opendesign',
  modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true,
};
const dialogue = '店主：新茶今天送到，您看看这细嫩的叶子。\n客人：我买两份。';
const timed = '(1) 10s\n' + dialogue;
const free = 'A tea shop opens at dawn.';

async function fixture(script: string, failFirst = false, fixed = true,
  freePlan?: { model: Model; durationSec: number; dialogue: string[] }) {
  const auth = makeAuth();
  const store = createMemoryWorkflowAppsStore();
  const { storage, objects } = createMemoryStorage();
  const orders: number[] = [];
  const orderedModels: string[] = [];
  const lines = freePlan?.dialogue ?? ['Fresh tea!'];
  const durationSec = freePlan?.durationSec ?? 10;
  const scripted = script !== free && !freePlan;
  const runner = new WorkflowAppRunner({
    store,
    async listModels() { return [image, long, short, flexible]; },
    llm: {
      async planDramaAd(input) {
        if (scripted) return compileDramaAdPlanFallback(input);
        return normalizeParsedDramaPlan({
          turnaroundPrompt: 'A shop owner in a green apron',
          beats: lines.map((text, i) => ({ index: i + 1, durationSec, camera: 'Wide shot', dialogue: text })),
        }, input);
      },
    },
    mediaJobs: {
      async submitGeneration(_actor, input) {
        if (input.modality === 'video') {
          orderedModels.push(String(input.model));
          orders.push((input.parameters as { duration: number }).duration);
          if (failFirst && orders.length <= lines.length) return { job: { id: randomUUID(), state: 'failed', error: 'outage' } };
        }
        return { job: { id: randomUUID(), state: 'completed', assetId: randomUUID(), versionId: randomUUID() } };
      },
      async getJob() { throw new Error('Unexpected pending job'); },
      async cancelJob() { return {}; },
    },
    readAssetBytes: async () => Buffer.from('clip'),
    stitcher: { async stitchDramaAd() {
      objects.set('final.mp4', Buffer.from('film'));
      return { cleanStorageKey: 'clean.mp4', cleanBytes: 4, finalStorageKey: 'final.mp4', finalBytes: 4, usedFfmpeg: true };
    } },
  });
  runner.nudge = () => {};
  const routes = createWorkflowAppRoutes({ store, runner, storage, getAuth: () => auth });
  const post = (path: string, body: unknown) => routes.request('/drama-ad/runs' + path, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  const created = await post('', { mode: 'auto', items: [{
    title: 'Tea', script, imageModel: image.id, videoModel: freePlan?.model.id ?? long.id,
    ...(fixed && { targetDurationSec: 10, adaptedDurationsSec: [10] }),
  }] });
  assert.equal(created.status, 201);
  const { runs: [run] } = await created.json() as { runs: WorkflowAppRunRecord[] };
  const read = async () => (await store.getRun(auth, 'drama-ad', run.runId))!;
  const render = async () => {
    for (let i = 0; i < 5; i++) await runner.tickOnce();
    return read();
  };
  const before = await render();
  assert.equal(before.status, failFirst ? 'failed' : 'succeeded', before.errorMessage ?? undefined);
  assert.equal(Boolean(before.state.plan?.sourceTimeline), scripted);
  assert.deepEqual(orders, lines.map(() => durationSec));
  const retry = (body: object) => post('/' + run.runId + '/shots/1/reroll', { videoModel: short.id, ...body });
  const batch = { retryAllFailed: true, expectedFailedClips: failedClipKeys(before) };
  const download = () => routes.request('/drama-ad/runs/' + run.runId + '/artifacts/final?download=1');
  return { before, read, render, retry, batch, download, orders, orderedModels };
}

test('a failed fixed dialogue clip can be retried as an approved pair without changing its original quote', async () => {
  const { before, read, render, retry, batch, orders } = await fixture(dialogue, true);
  const split = (firstSec: number) => retry({ ...batch, retrySplits: [{ index: 1, firstSec }] });
  assert.equal((await retry(batch)).status, 400);
  assert.equal((await split(4)).status, 409);
  assert.deepEqual(await read(), before);
  assert.equal((await split(5)).status, 200);
  const after = await render();
  assert.equal(after.status, 'succeeded', after.errorMessage ?? undefined);
  assert.deepEqual(after.state.shots?.map(s => s.durationSec), [5, 5]);
  assert.deepEqual(after.state.plan?.beats.map(b => b.durationSec), [5, 5]);
  assert.deepEqual(after.input.adaptedDurationsSec, [10]);
  assert.equal(after.input.targetDurationSec, 10);
  assert.deepEqual(orders, [10, 5, 5]);
  // A later retry targets the saved part, not the original ten-second source.
  assert.equal((await retry({})).status, 200);
  assert.equal((await render()).status, 'succeeded');
  assert.deepEqual(orders, [10, 5, 5, 5]);
});

test('the store refuses a changed target or borrowed time from an adjacent slot before saving retries', async () => {
  const { before } = await fixture(dialogue, true);
  const reset = (run: WorkflowAppRunRecord, split: boolean) => buildRerollShotState(
    run, 1, undefined, new Date().toISOString(), true, failedClipKeys(run),
    split ? [{ index: 1, firstSec: 5 }] : undefined,
  );
  const first = before.state.shots![0];
  const plan = before.state.plan!;
  const changedTarget = { ...before, input: { ...before.input, targetDurationSec: 11 } };
  const borrowed = {
    ...before,
    input: { ...before.input, targetDurationSec: 18, adaptedDurationsSec: [9, 9] },
    state: {
      ...before.state,
      shots: [first, { ...first, index: 2, slot: 'shot_02', durationSec: 8 }],
      plan: { ...plan, beats: [plan.beats[0], { ...plan.beats[0], index: 2, durationSec: 8 }] },
    },
  };
  for (const run of [changedTarget, borrowed]) {
    const original = structuredClone(run);
    for (const split of [false, true]) {
      assert.throws(() => reset(run, split), { code: 'VERSION_CONFLICT', status: 409 });
      assert.deepEqual(run, original);
    }
  }
});

test('an incompatible fixed free-form reroll preserves the finished download without charging', async () => {
  const { before, render, retry, download, orders } = await fixture(free);
  assert.equal((await download()).status, 200);
  assert.equal((await retry({})).status, 400);
  assert.deepEqual(await render(), before);
  const result = await download();
  assert.equal(result.status, 200);
  assert.equal(await result.text(), 'film');
  assert.deepEqual(orders, [10]);
});

test('an incompatible batch retry leaves fixed free-form shots available to the original model', async () => {
  const { before, render, retry, batch, orders } = await fixture(free, true);
  assert.equal((await retry(batch)).status, 400);
  assert.deepEqual(await render(), before);
  assert.deepEqual(orders, [10]);
  assert.equal((await retry({ ...batch, videoModel: long.id })).status, 200);
  assert.equal((await render()).status, 'succeeded');
  assert.deepEqual(orders, [10, 10]);
});

test('free-form rerolls without a fixed target still adapt to the selected model', async () => {
  const { retry, render, orders } = await fixture(free, false, false);
  assert.equal((await retry({})).status, 200);
  assert.equal((await render()).status, 'succeeded');
  assert.deepEqual(orders, [10, 5]);
});

for (const [language, dense, brief] of [
  ['English', 'We picked these tea leaves just before sunrise and brought them straight to the shop so you can taste the freshest cup today.', 'Try some.'],
  ['Chinese', '今天清晨我们亲手采下这批新茶，趁着露水还没有干就赶紧送到了店里，快来尝尝吧。', '尝一口。'],
]) {
  for (const allFailed of [false, true]) {
    const action = allFailed ? 'batch retry' : 'single reroll';
    test(language + ' free-form ' + action + ' submits the longer model tier only for dense speech', async () => {
      const dialogue = allFailed ? [dense, brief] : [dense];
      const { before, render, retry, batch, orders, orderedModels } = await fixture(dialogue.join(' '), allFailed, false, {
        model: short, durationSec: 5, dialogue,
      });
      assert.equal(before.input.targetDurationSec, undefined);
      assert.deepEqual(before.state.shots?.map(shot => shot.durationSec), dialogue.map(() => 5));
      assert.deepEqual(orderedModels, dialogue.map(() => short.modelId));
      const response = await retry({ ...(allFailed && batch), videoModel: flexible.id });
      assert.equal(response.status, 200);
      const after = await render();
      assert.equal(after.status, 'succeeded', after.errorMessage ?? undefined);
      const expected = allFailed ? [10, 5] : [10];
      assert.deepEqual(orders.slice(dialogue.length), expected);
      assert.deepEqual(orderedModels.slice(dialogue.length), dialogue.map(() => flexible.modelId));
      assert.deepEqual(after.state.shots?.map(shot => shot.durationSec), expected);
    });
  }
}

test('a portrait retry respects the saved timeline and approved split even without a target', async () => {
  const { before, read, render, retry, batch, download, orders } = await fixture(timed, true, false);
  assert.equal(before.input.targetDurationSec, undefined);
  assert.equal((await retry(batch)).status, 400);
  assert.deepEqual(await read(), before);
  assert.equal((await retry({ ...batch, retrySplits: [{ index: 1, firstSec: 5 }] })).status, 200);
  const completed = await render();
  assert.equal(completed.status, 'succeeded', completed.errorMessage ?? undefined);
  assert.deepEqual(completed.state.shots?.map(shot => shot.durationSec), [5, 5]);
  assert.equal((await retry({ videoModel: long.id })).status, 400);
  assert.deepEqual(await render(), completed);
  assert.equal(await (await download()).text(), 'film');
  assert.deepEqual(orders, [10, 5, 5]);
});

test('the first prompt edit locks duration before reset and later rerolls retain that lock', async () => {
  const { before, render, retry, download, orders } = await fixture(free, false, false);
  const shot = before.state.shots![0];
  const shotEdit = {
    slot: shot.slot, version: shot.version, turnaroundVersion: before.state.turnaround!.version,
    prompt: 'Pan from the window to the tea tray.',
  };
  assert.equal((await retry({ shotEdit })).status, 400);
  assert.deepEqual(await render(), before);
  assert.equal(await (await download()).text(), 'film');
  assert.equal((await retry({ shotEdit, videoModel: long.id })).status, 200);
  const edited = await render();
  assert.equal(edited.status, 'succeeded', edited.errorMessage ?? undefined);
  assert.equal(edited.state.shots![0].promptEdited, true);
  assert.equal((await retry({})).status, 400);
  assert.deepEqual(await render(), edited);
  assert.equal(await (await download()).text(), 'film');
  assert.deepEqual(orders, [10, 10]);
});

test('an unavailable model cannot replace a finished video even with flexible timing', async () => {
  const { before, render, retry, download, orders } = await fixture(free, false, false);
  assert.equal((await retry({ videoModel: 'opendesign:retired' })).status, 400);
  assert.deepEqual(await render(), before);
  assert.equal(await (await download()).text(), 'film');
  assert.deepEqual(orders, [10]);
});
