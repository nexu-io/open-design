import assert from 'node:assert/strict';
import { it } from 'node:test';
import { workflowAppsApiPath, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import type { MediaJobPort } from '../../src/routes/models.ts';
import { makeAuth, mountTestApp } from './workflow-apps-fixtures.ts';

it('routes a workspace drama orchestrator through Design independently of the app slug', async () => {
  const auth = makeAuth({ externalWorkspaceId: 'team', amrWorkspaceMemberId: 'member', amrWorkspaceRole: 'owner' });
  const { app, runner, store, media } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
  runner.nudge = () => {};
  const custom = await store.createApp({ userId: auth.userId, workspaceId: auth.workspaceId }, {
    name: 'Custom drama', slug: 'custom-drama', orchestratorKind: 'drama_ad',
  });
  const response = await app.request(workflowAppsApiPath('/' + custom.slug + '/runs'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'confirm_turnaround', items: [{ title: 'Ad', script: '(1) 4s\nA: Hello!' }] }),
  });
  assert.equal(response.status, 201);
  const submit = media.port.submitGeneration;
  const calls: unknown[] = [];
  media.port.submitGeneration = async (actor, input, context) => {
    calls.push([context?.workflowApp, input.modality, actor.externalWorkspaceId]);
    return submit(actor, input, context);
  };
  await runner.tickOnce();
  await runner.tickOnce();
  assert.deepEqual(calls, [['drama-ad', 'image', 'team']]);
});

it('waits for drama image approval and resumes only clip five on concurrent recovery requests', async () => {
  const auth = makeAuth({ externalWorkspaceId: 'team', amrWorkspaceMemberId: 'member', amrWorkspaceRole: 'owner' });
  const { app, runner, media, memStorage } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
  runner.nudge = () => {};
  const post = (path: string, body = {}) => app.request(workflowAppsApiPath('/drama-ad/runs' + path), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const script = ['One', 'Two', 'Three', 'Four', 'Five'].map((word, i) => `(${i + 1}) 4s\nA: ${word}!`).join('\n');
  const response = await post('', { mode: 'confirm_turnaround', items: [{ title: 'Five clips', script }] });
  assert.equal(response.status, 201);
  const { runs: [{ runId }] } = await response.json() as { runs: WorkflowAppRunRecord[] };
  const read = async () => {
    const res = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}`));
    assert.equal(res.status, 200);
    const { run } = await res.json() as { run: WorkflowAppRunRecord };
    return run;
  };

  const submit = media.port.submitGeneration;
  const calls: unknown[][] = [];
  media.port.submitGeneration = async (actor, input, context) => {
    calls.push([context?.workflowApp, input.modality, actor.externalWorkspaceId, actor.amrWorkspaceMemberId]);
    const result = await submit(actor, input, context);
    if (calls.length !== 6) return result;
    const { id } = result.job as { id: string };
    return { job: { id, state: 'failed', errorCode: 'request_state_unknown' } };
  };

  await runner.tickOnce();
  await runner.tickOnce();
  const review = await read();
  assert.equal(review.status, 'awaiting_confirmation');
  const image = review.state.turnaround;
  assert.ok(image?.assetId && image.versionId);
  assert.equal(await runner.tickOnce(), false);
  assert.equal((await read()).status, 'awaiting_confirmation');
  assert.deepEqual(calls, [['drama-ad', 'image', 'team', 'member']]);

  assert.equal((await post(`/${runId}/confirm`)).status, 200);
  await runner.tickOnce();
  const before = await read();
  assert.equal(before.status, 'failed');
  assert.deepEqual(calls, ['image', 'video', 'video', 'video', 'video', 'video']
    .map(kind => ['drama-ad', kind, 'team', 'member']));
  const clips = [...media.jobsById.values()].filter(job => job.modality === 'video');
  assert.equal(clips.length, 5);
  const requests = [...media.submittedRequestIds];
  assert.equal(new Set(requests).size, 6);
  const shots = before.state.shots;
  assert.ok(shots);
  assert.deepEqual(shots.map(s => s.status), ['succeeded', 'succeeded', 'succeeded', 'succeeded', 'failed']);
  assert.equal(shots[4].stage, 'request_state_unknown');
  for (const [i, clip] of clips.entries()) {
    assert.deepEqual(clip.references, [{ assetId: image.assetId, versionId: image.versionId, role: 'reference' }]);
    assert.equal(shots[i].mediaJobId, clip.id);
    assert.equal(clip.requestId, `${runId}_vid_${shots[i].slot}_v1`);
  }
  assert.equal(memStorage.objects.size, 0);

  const getJob = media.port.getJob;
  const checks: string[] = [];
  let remoteId: string | undefined;
  media.port.getJob = async (_actor, id) => {
    checks.push(id);
    return { job: {
      id, state: 'failed', modality: 'video', model: { provider: 'opendesign' },
      errorCode: 'request_state_unknown', ...(remoteId ? { remoteId } : {}),
    } };
  };
  const resumed: string[] = [];
  const resumeJob: MediaJobPort['resumeJob'] = async (actor, id) => {
    resumed.push(id);
    return getJob(actor, id);
  };
  Object.assign(media.port, { resumeJob });
  const recover = () => post(`/${runId}/recover-clips`);
  const doubleClick = async () => {
    const responses = await Promise.all([recover(), recover()]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    await runner.tickOnce();
  };

  await doubleClick();
  const unresolved = await read();
  assert.equal(unresolved.status, 'failed');
  assert.deepEqual(checks, [clips[4].id]);
  assert.deepEqual(resumed, []);
  assert.deepEqual(media.submittedRequestIds, requests);
  assert.deepEqual(unresolved.state.shots?.slice(0, 4), shots.slice(0, 4));
  const fifth = unresolved.state.shots?.[4];
  assert.equal(fifth?.stage, 'request_state_unknown');
  assert.equal(fifth.mediaJobId, clips[4].id);
  assert.equal(fifth.version, shots[4].version);
  assert.equal(await runner.tickOnce(), false);
  assert.equal(memStorage.objects.size, 0);

  remoteId = 'remote5';
  await doubleClick();
  const ready = await read();
  assert.equal(ready.currentStep, 'stitch');
  assert.deepEqual(checks, [clips[4].id, clips[4].id]);
  assert.deepEqual(resumed, [clips[4].id]);
  assert.equal(memStorage.objects.size, 0);

  await runner.tickOnce();
  const after = await read();
  assert.equal(after.status, 'succeeded');
  assert.deepEqual(media.submittedRequestIds, requests);
  assert.ok(before.state.turnaround?.confirmedAt);
  assert.deepEqual(after.state.turnaround, before.state.turnaround);
  assert.deepEqual(after.state.shots?.slice(0, 4), shots.slice(0, 4));
  assert.deepEqual(after.state.shots?.map(s => [s.status, s.mediaJobId, s.assetId, s.versionId, s.version]),
    clips.map(c => ['succeeded', c.id, c.assetId, c.versionId, 1]));
  for (const shot of shots.slice(0, 4)) {
    assert.deepEqual(after.state.outputs[shot.slot], before.state.outputs[shot.slot]);
  }
  const expected = clips.map(c => 'mp4-bytes-' + c.assetId).join('');
  assert.equal(memStorage.objects.get(after.state.outputs.clean.storageKey!)?.toString(), expected);
  assert.equal(memStorage.objects.get(after.state.outputs.final.storageKey!)?.toString(), 'SUBTITLED:' + expected);
});
