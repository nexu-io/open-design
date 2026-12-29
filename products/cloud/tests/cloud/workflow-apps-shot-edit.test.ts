import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dramaShotEditor, MAX_DRAMA_SHOT_EDIT, type DramaShotEdit } from '../../shared/drama-ad-shot-edit.ts';
import { commerceSchedule } from '../../shared/drama-ad-template.ts';
import { workflowAppsApiPath, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { compileDramaAdVideoPrompt, verifyDramaSourceTimeline } from '../../src/services/workflow-app-drama-director.ts';
import { commercePlanner } from '../../src/services/workflow-app-drama-template.ts';
import { DEFAULT_DRAMA_AD_CONFIG as config } from '../../src/services/workflow-app-runner-helpers.ts';
import { buildRerollShotState } from '../../src/services/workflow-apps-store-shared.ts';
import { makeAuth, mountTestApp } from './workflow-apps-fixtures.ts';

describe('Prompt edits on one paid clip retry', () => {
  it('edits the current prompt once, persists it after assembly and rejects stale or malformed retries before billing', async () => {
    const { app, runner, media } = mountTestApp({
      defaultAuth: makeAuth(), pollsBeforeComplete: 0,
      authByHeader: { guest: makeAuth({ workspaceId: 'other' }), reader: makeAuth({ scopes: ['assets:read'] }) },
    });
    const post = (path: string, body: unknown, actor = '') => app.request(workflowAppsApiPath('/drama-ad/runs' + path), {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-actor': actor }, body: JSON.stringify(body),
    });
    const response = await post('', {
      mode: 'auto', modelPresetId: 'seedance25',
      items: [{ title: 'The pier', script: '(1) 5s\nLou: The tide is coming.\n(2) 5s\nMay: Let us go.' }],
    });
    assert.equal(response.status, 201);
    const runId = ((await response.json()) as { runs: WorkflowAppRunRecord[] }).runs[0].runId;
    const read = async () => {
      const r = await app.request(workflowAppsApiPath('/drama-ad/runs/' + runId));
      return ((await r.json()) as { run: WorkflowAppRunRecord }).run;
    };
    for (let i = 0; i < 8 && await runner.tickOnce(); i++) { /* Drain the offline queue. */ }
    const completed = await read();
    assert.equal(completed.status, 'succeeded');
    const [untouched, original] = completed.state.shots!;
    const path = '/' + runId + '/shots/2/reroll';
    const prompt = 'Pan toward the lighthouse. Keep the raft in frame. 镜头向右移动。';
    const edit: DramaShotEdit = { slot: original.slot, version: original.version, turnaroundVersion: completed.state.turnaround!.version, prompt };
    const body = { shotEdit: edit };
    const before = media.submittedRequestIds.length;
    assert.equal((await post(path, body, 'guest')).status, 404);
    assert.equal((await post(path, body, 'reader')).status, 403);
    for (const bad of [null, { ...edit, prompt: '  ' }, { ...edit, prompt: 'x'.repeat(MAX_DRAMA_SHOT_EDIT + 1) },
      { ...edit, version: 0 }, { ...edit, prompt: 1 }, { ...edit, slot: undefined }]) {
      assert.equal((await post(path, { shotEdit: bad })).status, 400);
    }
    assert.equal((await post(path, { ...body, retryAllFailed: true })).status, 400);
    assert.equal((await post(path, { ...body, adjustPrompt: 'append' })).status, 400);
    assert.equal((await post(path, { shotEdit: { ...edit, slot: untouched.slot } })).status, 409);
    assert.equal((await post(path, { shotEdit: { ...edit, turnaroundVersion: 9 } })).status, 409);
    assert.equal(media.submittedRequestIds.length, before);
    assert.deepEqual((await read()).state.outputs.final, completed.state.outputs.final);

    assert.equal((await post(path, body)).status, 200);
    assert.equal((await post(path, body)).status, 409);
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);
    const final = await read();
    assert.equal(final.status, 'succeeded');
    assert.equal((await post(path, body)).status, 409);
    assert.equal(media.submittedRequestIds.length, before + 1);
    const job = [...media.jobsById.values()].at(-1)!;
    assert.equal(job.modality, 'video');
    assert.equal(job.prompt.split(prompt).length, 2);
    assert.ok(job.prompt.includes('Let us go.'));
    assert.match(job.prompt, /English/);
    assert.deepEqual(final.state.shots![0], untouched);
    const updated = final.state.shots![1];
    assert.equal(updated.visualPrompt, prompt);
    assert.equal(final.state.plan!.beats[1].visualPrompt, prompt);
    assert.equal(updated.versions?.[0].assetId, original.assetId);
    assert.equal(updated.durationSec, original.durationSec);
    assert.deepEqual(updated.lines, original.lines);
    assert.equal(dramaShotEditor(updated, final.state.plan!)?.text, prompt);
  });

  it('replaces only the camera block of a compiled commerce prompt across multiple edits', async () => {
    const script = '(1) 5s\n来客：站在门外。\n(2) 5s\n主人：请进。';
    const planner = (await commercePlanner({ title: 'Winter', requestId: 'test', config, script, commerce: commerceSchedule(script) }))!;
    const plan = await planner.complete({
      title: '过年', characters: ['来客', '主人'], cast: '两位青年', continuity: '站在门外。木门朝南，屋内暖光。',
      shots: [{ name: '到家', camera: '站在门外。' }, { name: '开门', camera: '主人拉开门。' }],
    }, 'offline');
    const shots = plan.beats.map((beat, i) => ({
      ...beat, version: 1, slot: 'shot_' + i, label: 'Clip', status: 'succeeded' as const,
    }));
    const now = new Date().toISOString();
    const run: WorkflowAppRunRecord = {
      runId: 'abc', workspaceId: 'ws', userId: 'u', batchId: 'batch', appSlug: 'drama-ad', mode: 'auto',
      status: 'succeeded', currentStep: 'completed', creditsCharged: 0, errorMessage: null, title: plan.title,
      createdAt: now, updatedAt: now, createdAtMs: 0, updatedAtMs: 0, input: { title: plan.title, script },
      state: {
        steps: [], traces: [], outputs: {}, plan, shots,
        turnaround: { version: 1, status: 'succeeded', prompt: 'People' },
      },
    };
    const original = compileDramaAdVideoPrompt({ plan, shot: shots[0] });
    const edit = { version: 1, turnaroundVersion: 1, slot: shots[0].slot, prompt: '对联贴在门外。\n手持 $& 镜头摇向木门。' };
    const state = buildRerollShotState(run, 1, undefined, now, false, undefined, undefined, edit);
    const updated = state.shots![0];
    const compiled = compileDramaAdVideoPrompt({ plan: state.plan!, shot: updated });
    assert.equal(compiled, original.replace('\n站在门外。\n', () => '\n' + edit.prompt + '\n'));
    assert.deepEqual(state.shots![1], shots[1]);
    assert.equal(state.plan!.srt, plan.srt);
    verifyDramaSourceTimeline(script, 6, state.shots!, plan.timingMode, plan.templateId, undefined, plan.voiceReadings);
    const editor = dramaShotEditor(updated, state.plan!)!;
    assert.equal(editor.text, edit.prompt);
    const next = editor.apply('从室内越肩拍摄来客。');
    assert.ok(!next.visualPrompt.includes(edit.prompt));
    assert.ok(next.visualPrompt.includes('从室内越肩拍摄来客。'));
    assert.equal(dramaShotEditor({ ...updated, camera: 'not in the locked prompt' }, plan), undefined);
  });
});
