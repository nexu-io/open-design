import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workflowAppsApiPath, workflowAssetContentPath, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { parseTurnaroundJob } from '../../src/services/workflow-app-runner-helpers.ts';
import { makeAuth, mountTestApp } from './workflow-apps-fixtures.ts';

const runs = workflowAppsApiPath('/drama-ad/runs');

for (const recovered of [true, false]) {
  test(`incomplete turnaround receipt: ${recovered ? 'recover the same order' : 'stop before auto render'}`, async t => {
    const { app, runner, media } = mountTestApp({ defaultAuth: makeAuth(), pollsBeforeComplete: 0 });
    const submit = media.port.submitGeneration;
    const poll = media.port.getJob;
    const queries: string[] = [];
    media.port.submitGeneration = async (...args) => {
      await submit(...args);
      return { job: { id: [...media.jobsById.keys()][0], state: 'completed' } };
    };
    media.port.getJob = async (auth, id) => {
      queries.push(id);
      return recovered ? poll(auth, id) : { job: { id, state: 'completed' } };
    };
    const response = await app.request(runs, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: recovered ? 'confirm_turnaround' : 'auto',
        modelPresetId: 'seedance25',
        items: [{ title: 'Delivery', script: 'Shopper: Is this yours?\nDriver: Sure.' }],
      }),
    });
    assert.equal(response.status, 201);
    const { runs: [run] } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const read = async () => (await (await app.request(runs + '/' + run.runId)).json() as { run: WorkflowAppRunRecord }).run;
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);
    const waiting = await read();
    assert.equal(waiting.status, 'running');
    assert.equal(waiting.state.turnaround?.stage, 'awaiting_confirmation');
    assert.equal(waiting.state.outputs.turnaround, undefined);

    const later = Date.now() + 5_000;
    t.mock.method(Date, 'now', () => later);
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), false);
    const result = await read();
    const [job] = [...media.jobsById.values()];
    assert.equal(media.submittedRequestIds.length, 1);
    assert.deepEqual(queries, [job.id]);
    if (recovered) {
      const url = workflowAssetContentPath(job.assetId, job.versionId);
      assert.equal(result.status, 'awaiting_confirmation');
      assert.equal(result.state.turnaround?.versions?.[0]?.url, url);
      assert.equal(result.state.outputs.turnaround.url, url);
    } else {
      assert.equal(result.status, 'failed');
      assert.equal(result.state.turnaround?.url, undefined);
      assert.equal(result.state.outputs.turnaround, undefined);
      assert.match(result.errorMessage ?? '', /No video was submitted/);
    }
  });
}

test('a missing job id cannot trigger a second submission or a phantom image', () => {
  for (const state of ['queued', 'running', 'completed']) {
    assert.equal(parseTurnaroundJob({ job: { state } }).state, 'failed');
  }
  assert.equal(parseTurnaroundJob({ state: 'completed', libraryAssets: [{ assetId: 'a', versionId: 'v' }] }).state, 'completed');
});

test('only complete asset/version pairs can be used as a cast sheet', () => {
  const partial = { state: 'completed', assetId: 'a', libraryAssets: [null, { versionId: 'unrelated' }] };
  assert.equal(parseTurnaroundJob(partial).state, 'failed');
  const job = parseTurnaroundJob({ ...partial, libraryAssets: [...partial.libraryAssets, { assetId: 'b', versionId: 'v' }] });
  assert.equal(job.state, 'completed');
  assert.deepEqual([job.assetId, job.versionId], ['b', 'v']);
});

test('a missing asset after a completed image job stops automatic video fan-out', async () => {
  const owner = makeAuth();
  const { app, runner, media, store } = mountTestApp({ defaultAuth: owner, pollsBeforeComplete: 0 });
  const submitted = await app.request(runs, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'auto', items: [{ title: 'Delivery', script: 'Shopper: Is this yours?\nDriver: Sure.' }] }),
  });
  assert.equal(submitted.status, 201);
  const { runs: [run] } = await submitted.json() as { runs: WorkflowAppRunRecord[] };
  assert.equal(await runner.tickOnce(), true);
  assert.equal(await runner.tickOnce(), true);
  const worker = new WorkflowAppRunner({
    store, mediaJobs: media.port,
    async resolveProducts(actor, refs) {
      assert.equal(actor.userId, owner.userId);
      assert.equal(refs[0].assetId, [...media.jobsById.values()][0].assetId);
      return [];
    },
  });
  assert.equal(await worker.tickOnce(), true);
  const result = await (await app.request(runs + '/' + run.runId)).json() as { run: WorkflowAppRunRecord };
  assert.equal(result.run.status, 'failed');
  assert.match(result.run.errorMessage ?? '', /No video was submitted/);
  assert.equal(media.submittedRequestIds.length, 1);
});
