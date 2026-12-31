import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { Hono } from 'hono';
import { workflowAppsApiPath, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { MediaJobPort } from '../../src/routes/models.ts';
import { createWorkflowAppRoutes, sanitizeZipFolderName } from '../../src/routes/workflow-apps.ts';
import {
  WorkflowAppRunner,
  buildActorSnapshotFromAuth,
  buildInitialWorkflowRunState,
  createFfmpegWorkflowAppStitcher,
  hasLocalFfmpegBinary,
} from '../../src/services/workflow-app-runner.ts';
import {
  buildFfmpegConcatCopyArgs,
  buildFfmpegNormalizeConcatArgs,
  buildFfmpegSingleClipArgs,
  buildFfmpegSubtitleBurnArgs,
  buildFfprobeClipArgs,
  buildStitchSubprocessEnv,
  selectPreferredCjkFontFamily,
} from '../../src/services/workflow-app-stitcher.ts';
import { dramaDispatchCapacity } from '../../src/services/workflow-app-drama-media.ts';
import { parseMediaJobPayload } from '../../src/services/workflow-app-runner-helpers.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { createFakeMediaJobs, createMemoryStorage, makeAuth, mountTestApp } from './workflow-apps-fixtures.ts';

const execFileAsync = promisify(execFile);

describe('Workflow Apps server-persisted batch orchestration (V1 Workbench + Chapter 6 APIs)', () => {
  it('runs drama-ad bootstrap, estimate, reroll-cast V1->V2, batch approve, 6-shot render, single-shot reroll, clone-variants, and ZIP export', async () => {
    const authA = makeAuth();
    const authTeammate = makeAuth({ userId: '55555555-5555-4555-8555-555555555555', workspaceId: authA.workspaceId });
    const authOtherWs = makeAuth({
      userId: '33333333-3333-4333-8333-333333333333',
      workspaceId: '44444444-4444-4444-8444-444444444444',
    });
    const { app, runner, media } = mountTestApp({
      defaultAuth: authA,
      authByHeader: { teammate: authTeammate, other: authOtherWs },
      pollsBeforeComplete: 0,
      listModels: async () => [{
        id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', label: 'Seedream',
        provider: 'opendesign', source: 'live', modality: 'image', mode: 'text-to-image',
        maxInputImages: 1, supportsImageReference: true,
      }, {
        id: 'opendesign:doubao-seedance-2-6-261215', modelId: 'doubao-seedance-2-6-261215', label: 'Seedance',
        provider: 'opendesign', source: 'live', modality: 'video', mode: 'text-to-video',
        maxInputImages: 2, nativeOptions: { durations: [4], ratios: ['9:16'] },
      }],
      resolveProducts: async (_actor, refs) => refs.map(r => ({
        ...r, modality: 'image', mimeType: 'image/png', sizeBytes: 123,
      })),
    });

    // Bootstrap & Estimate endpoints
    const bootRes = await app.request(workflowAppsApiPath('/drama-ad/bootstrap'));
    assert.equal(bootRes.status, 200);
    const bootJson = (await bootRes.json()) as { bootstrap: { concurrencyLimit: number; modelPresets: unknown[] } };
    assert.equal(bootJson.bootstrap.concurrencyLimit, 3);
    assert.equal(bootJson.bootstrap.modelPresets.length, 3);

    const estRes = await app.request(workflowAppsApiPath('/drama-ad/estimate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelPresetId: 'seedance25', mode: 'confirm_turnaround', count: 2 }),
    });
    assert.equal(estRes.status, 200);
    const estJson = (await estRes.json()) as { estimate: { stageNowUsd: number; remainingAfterApprovalUsd: number } };
    assert.equal(estJson.estimate.stageNowUsd, 0.08);
    assert.equal(estJson.estimate.remainingAfterApprovalUsd, 0.76);

    // 1. Submit batch of 1 script with confirm_turnaround mode.
    const submitRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'confirm_turnaround',
        modelPresetId: 'seedance25',
        adaptationNote: 'Highlight crispy food macro',
        items: [
          {
            title: 'Alien and Yam Chips',
            script: '(1) 4s\nGirl: Hey what are you doing!\n(2) 4s\nAlien: Upgrading your Earth rations.\n(3) 4s\nGirl: How much?\n(4) 4s\nAlien: Four bags for $9.90.\n(5) 4s\nGirl: So crispy!\n(6) 4s\nAlien: Try one.',
          },
        ],
      }),
    });
    assert.equal(submitRes.status, 201);
    const submitJson = (await submitRes.json()) as { batchId: string; runs: Array<{ runId: string; status: string }> };
    const runId = submitJson.runs[0].runId;

    // Team vs Mine visibility inside shared workspace
    const teamList = (await (await app.request(workflowAppsApiPath('/drama-ad/runs?scope=team'), {
      headers: { 'x-test-actor': 'teammate' },
    })).json()) as { runs: Array<{ runId: string }> };
    assert.equal(teamList.runs.length, 1);
    const mineList = (await (await app.request(workflowAppsApiPath('/drama-ad/runs?scope=mine'), {
      headers: { 'x-test-actor': 'teammate' },
    })).json()) as { runs: Array<{ runId: string }> };
    assert.equal(mineList.runs.length, 0);

    // Stage 1A (LLM plan) + Stage 1B (turnaround V1) -> pauses at checkpoint
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), false);

    // Cross-workspace isolation
    const crossWorkspaceRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}`), {
      headers: { 'x-test-actor': 'other' },
    });
    assert.equal(crossWorkspaceRes.status, 404);

    // Reroll cast V1 -> V2 and verify both versions are retained
    const rerollCastRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/reroll-cast`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adjustPrompt: 'Larger green snack bag', version: 1, confirmed: true }),
    });
    assert.equal(rerollCastRes.status, 200);
    assert.equal(await runner.tickOnce(), true); // generates V2 turnaround -> awaiting_confirmation again

    const v2Run = (await (await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}`))).json()) as {
      run: { status: string; state: { turnaround: { version: number; versions: Array<{ version: number }>; assetId: string; versionId: string } } };
    };
    assert.equal(v2Run.run.status, 'awaiting_confirmation');
    assert.equal(v2Run.run.state.turnaround.version, 2);
    assert.equal(v2Run.run.state.turnaround.versions.length, 2);
    const [base, adjusted] = [...media.jobsById.values()];
    assert.deepEqual(adjusted.references, [{ assetId: base.assetId, versionId: base.versionId }]);
    assert.match(adjusted.prompt, /Larger green snack bag/);

    // Batch approve all awaiting_confirmation runs
    const approveBatchRes = await app.request(workflowAppsApiPath('/drama-ad/runs/approve-batch'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(approveBatchRes.status, 200);
    const approveBatchJson = (await approveBatchRes.json()) as { approvedCount: number };
    assert.equal(approveBatchJson.approvedCount, 1);

    // Stage 2A (6 video shots referencing V2 turnaround) + Stage 2B (FFmpeg stitch)
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), false);

    const videoJobsBeforeReroll = [...media.jobsById.values()].filter((j) => j.modality === 'video').length;
    assert.equal(videoJobsBeforeReroll, 6);

    // Single-shot reroll (clip #3 only!) -> must submit ONLY 1 new video job and auto re-stitch
    const rerollShotRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/shots/3/reroll`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adjustPrompt: 'Closer crunch expression' }),
    });
    assert.equal(rerollShotRes.status, 200);
    assert.equal(await runner.tickOnce(), true); // rerolls shot 3 only
    assert.equal(await runner.tickOnce(), true); // auto re-stitches
    assert.equal(await runner.tickOnce(), false);

    const videoJobsAfterReroll = [...media.jobsById.values()].filter((j) => j.modality === 'video').length;
    assert.equal(videoJobsAfterReroll, 7);

    // Export real ZIP editor handoff archive
    const zipRes = await app.request(
      workflowAppsApiPath(`/drama-ad/runs/${runId}/export.zip?include=clean,film,raw_clips,subs,cast,plan`),
    );
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf.readUInt32LE(0), 0x04034b50);
    assert.ok(zipBuf.includes(Buffer.from('clean.mp4')));
    assert.ok(zipBuf.includes(Buffer.from('raw_clips/03.mp4')));
    assert.ok(zipBuf.includes(Buffer.from('subs.srt')));

    // Clone winning ad into 3 variants
    const cloneRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/clone-variants`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        count: 3,
        scenes: ['Convenience store', 'Office pantry'],
        personas: ['Savvy shopper'],
      }),
    });
    assert.equal(cloneRes.status, 201);
    const cloneJson = (await cloneRes.json()) as { runs: WorkflowAppRunRecord[] };
    assert.equal(cloneJson.runs.length, 3);
    for (const [i, clone] of cloneJson.runs.entries()) {
      const scene = i === 1 ? 'Office pantry' : 'Convenience store';
      assert.equal(clone.input.clonedFromRunId, runId);
      assert.equal(clone.input.adaptationNote, [
        'Highlight crispy food macro',
        `Replace setting with "${scene}".`,
        'Replace persona with "Savvy shopper".',
      ].join('\n'));
    }

    const replay = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/clone-variants`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 1, scenes: ['   '], personas: [] }),
    });
    assert.equal(replay.status, 201);
    const copy = (await replay.json()) as { runs: WorkflowAppRunRecord[] };
    assert.equal(copy.runs[0].input.adaptationNote, 'Highlight crispy food macro');
  });

  it('validates exact timing before creating any runs and preserves the mode per script through rendering', async () => {
    const auth = makeAuth();
    const { app, store, runner, media } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
    const create = (items: object[]) => app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'auto', items }),
    });
    const script = '(1) 4s\n店主：我们刚到了一批新鲜的水果，来尝一尝今天的特价品吧。';
    const fixed = { title: 'Short', timingMode: 'original', script };
    for (const invalid of [{ ...fixed, timingMode: 'legacy' }, { ...fixed, script: '店主：你好。' }, { ...fixed, script: '' }]) {
      assert.equal((await create([fixed, invalid])).status, 400);
    }
    assert.equal(await runner.tickOnce(), false);
    assert.equal(media.submittedRequestIds.length, 0);
    const response = await create([
      { title: 'Timed', script }, { title: 'Smart', script, timingMode: 'smart' },
      { title: 'Untimed', script: '店主：' + '甲'.repeat(50) },
    ]);
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: { runId: string }[] };
    for (let n = 0; n < 12; n++) await runner.tickOnce();
    const [original, smart, untimed] = await Promise.all(runs.map(run => store.getRun(auth, 'drama-ad', run.runId)));
    assert.equal(original?.input.timingMode, 'original');
    assert.equal(original?.state.plan?.timingMode, 'original');
    assert.equal(original?.state.shots?.[0].durationSec, 4);
    assert.equal(original?.status, 'succeeded');
    assert.equal(smart?.state.plan?.timingMode, 'smart');
    assert.ok((smart?.state.shots?.[0].durationSec ?? 0) > 4);
    assert.equal(smart?.status, 'succeeded');
    assert.equal(untimed?.input.timingMode, 'smart');
    assert.equal(untimed?.state.plan?.timingVersion, 2);
    assert.equal(untimed?.state.shots?.[0].durationSec, 10);
    assert.equal(untimed?.state.shots?.length, 1);
    assert.equal(untimed?.status, 'succeeded');
  });

  for (const submitted of [0, 1]) {
    it(`resumes an approved plan after ${submitted} clip submissions without resubmitting paid work`, async () => {
      const auth = makeAuth();
      const { app, runner, store, media } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
      const post = (path: string, payload: object) => app.request(workflowAppsApiPath('/drama-ad/runs' + path), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const created = await post('', {
        mode: 'confirm_turnaround', modelPresetId: 'magi2', videoModel: 'magi-2',
        items: [{ title: 'Two shots', script: '(1) 5s\nA: Good morning!\n(2) 5s\nB: Hello!' }],
      });
      const { runs } = await created.json() as { runs: { runId: string }[] };
      const id = runs[0].runId;
      const read = () => store.getRun(auth, 'drama-ad', id);
      const retry = () => post(`/${id}/shots/1/reroll`, {
        retryAllFailed: true, videoModel: 'doubao-seedance-2-5-flash-261115',
      });
      await runner.tickOnce();
      await runner.tickOnce();
      assert.equal((await retry()).status, 409);
      const approved = await store.confirmRunCheckpoint(auth, 'drama-ad', id);
      assert.equal(approved?.state.shots?.length, 2);

      const submit = media.port.submitGeneration;
      let count = 0;
      media.port.submitGeneration = async (...args) => {
        if (count++ === submitted) throw new Error('Submit interrupted');
        const raw = await submit(...args);
        if (count !== 1) return raw;
        return { job: { id: (raw as { job: { id: string } }).job.id, state: 'running' } };
      };
      await runner.tickOnce();
      const failed = await read();
      assert.equal(failed?.status, 'failed');
      assert.equal(failed?.state.shots?.filter(s => s.mediaJobId).length, submitted);
      if (submitted) {
        // Inspect a running sibling without submitting the interrupted clip.
        assert.equal((await post(`/${id}/recover-clips`, {})).status, 200);
        await runner.tickOnce();
        assert.deepEqual((await read())?.state.shots?.map(s => s.status), ['succeeded', 'pending']);
        assert.equal(media.submittedRequestIds.length, 2);
      }
      const responses = await Promise.all([retry(), retry()]);
      assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
      const resumed = await read();
      assert.equal(resumed?.input.modelPresetId, 'seedance25_flash');
      assert.deepEqual(resumed?.state.turnaround, approved?.state.turnaround);
      assert.deepEqual(resumed?.state.plan, approved?.state.plan);
      assert.deepEqual(resumed?.state.shots?.map(s => s.version), [1, 1]);
      await runner.tickOnce();
      await runner.tickOnce();
      const done = await read();
      assert.equal(done?.status, 'succeeded');
      assert.equal(done?.state.spentUsd, submitted ? 0.20 : 0.14);
      assert.equal(media.submittedRequestIds.length, 3);
      assert.equal(new Set(media.submittedRequestIds).size, 3);
      assert.equal((await retry()).status, 409);
    });
  }

  for (const mixed of [false, true]) {
    it(`recovers paid clips in place with no new submission (terminal and unsubmitted clips: ${mixed})`, async () => {
      const auth = makeAuth();
      const { app, runner, store, media } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
      const script = ['One', 'Two', 'Three', 'Four'].slice(0, mixed ? 4 : 2)
        .map((word, i) => `(${i + 1}) 4s\nA: ${word}!`).join('\n');
      const created = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'confirm_turnaround', items: [{ title: 'Recover', script }] }),
      });
      const { runs } = await created.json() as { runs: { runId: string }[] };
      const id = runs[0].runId;
      const recover = () => app.request(workflowAppsApiPath(`/drama-ad/runs/${id}/recover-clips`), { method: 'POST' });
      await runner.tickOnce();
      await runner.tickOnce();
      await store.confirmRunCheckpoint(auth, 'drama-ad', id);
      const submit = media.port.submitGeneration;
      const jobs: string[] = [];
      media.port.submitGeneration = async (...args) => {
        if (jobs.length === 3) throw new Error('Submission interrupted');
        const { job } = await submit(...args) as { job: { id: string } };
        jobs.push(job.id);
        return { job: { id: job.id, state: 'failed', error: 'Outcome unknown' } };
      };
      await runner.tickOnce();
      assert.equal((await store.getRun(auth, 'drama-ad', id))?.status, 'failed');
      const get = media.port.getJob;
      media.port.getJob = async (actor, jobId) => jobId === jobs[0] ? get(actor, jobId) : { job: {
        id: jobId, state: 'failed', modality: 'video', model: { provider: 'opendesign' },
        remoteId: 'remote_' + jobId, remoteTerminal: jobId === jobs[2], error: 'Check upstream',
      } };
      const resumed: string[] = [];
      Object.assign(media.port, {
        async resumeJob(actor: AuthContext, jobId: string) {
          resumed.push(jobId);
          return get(actor, jobId);
        },
      });
      assert.equal((await recover()).status, 200);
      assert.equal((await recover()).status, 409);
      await runner.tickOnce();
      if (!mixed) await runner.tickOnce();
      const result = await store.getRun(auth, 'drama-ad', id);
      assert.equal(result?.status, mixed ? 'failed' : 'succeeded');
      assert.deepEqual(result?.state.shots?.map(s => s.status), mixed
        ? ['succeeded', 'succeeded', 'failed', 'pending'] : ['succeeded', 'succeeded']);
      assert.deepEqual(result?.state.shots?.map(s => s.mediaJobId).filter(Boolean), jobs);
      assert.ok(result?.state.shots?.every(s => s.version === 1));
      assert.deepEqual(resumed, [jobs[1]]);
      assert.equal(media.submittedRequestIds.length, mixed ? 4 : 3);
    });
  }

  it('distinguishes unknown execution outcomes from confirmed failures and active polling', () => {
    const stage = (state: string, errorCode: string) =>
      parseMediaJobPayload({ job: { id: 'current', state, errorCode, stage: 'polling' } }).stage;
    for (const code of ['request_state_unknown', 'media_execution_unknown']) {
      assert.equal(stage('failed', code), 'request_state_unknown');
      assert.equal(stage('running', code), 'polling');
      assert.equal(stage('cancelled', code), 'cancelled');
      assert.equal(stage('completed', code), 'completed');
    }
    assert.equal(stage('failed', 'invalid_request'), 'failed');
    const receipt = { id: 'current', state: 'failed', errorCode: 'invalid_request', remoteId: 'original', remoteTerminal: false };
    assert.equal(parseMediaJobPayload({ job: receipt }).stage, 'request_state_unknown');
    assert.equal(parseMediaJobPayload({ job: { ...receipt, remoteTerminal: true } }).stage, 'failed');
    assert.equal(parseMediaJobPayload({ job: { ...receipt, savePending: true } }).stage, 'failed');
  });

  it('keeps unsubmitted siblings paused on a single retry while collecting already submitted clips', async () => {
    const auth = makeAuth();
    const { app, runner, media, store } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
    runner.nudge = () => {};
    const post = (path: string, payload: object) => app.request(workflowAppsApiPath('/drama-ad/runs' + path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const created = await post('', {
      mode: 'auto', items: [{ title: 'Interrupted', script: '(1) 4s\nA: One!\n(2) 4s\nB: Two!\n(3) 4s\nA: Three!' }],
    });
    const { runs: [run] } = await created.json() as { runs: { runId: string }[] };
    const read = () => store.getRun(auth, 'drama-ad', run.runId);
    await runner.tickOnce();
    await runner.tickOnce();
    const submit = media.port.submitGeneration;
    const requests: string[] = [];
    media.port.submitGeneration = async (...args) => {
      requests.push(String(args[1].requestId));
      if (requests.length === 3) throw new Error('Submission interrupted');
      const raw = await submit(...args);
      const { job } = raw as { job: { id: string } };
      if (requests.length === 1) return { job: { id: job.id, state: 'failed' } };
      if (requests.length === 2) return { job: { id: job.id, state: 'running' } };
      return raw;
    };
    await runner.tickOnce();
    const initial = (await read())!.state.shots!;
    assert.deepEqual(initial.map(s => s.status), ['failed', 'running', 'pending']);
    assert.equal((await post('/' + run.runId + '/shots/1/reroll', {})).status, 200);
    await runner.tickOnce();
    const after = (await read())!.state.shots!;
    assert.deepEqual(requests.slice(3), [requests[0].replace(/_v1$/, '_v2')]);
    assert.deepEqual(after.map(s => s.status), ['succeeded', 'succeeded', 'pending']);
    assert.equal(after[1].mediaJobId, initial[1].mediaJobId);
    assert.equal(after[2].stage, 'recovery_only');
    assert.equal(after[2].mediaJobId, undefined);
    assert.equal(await runner.tickOnce(), false);
    assert.equal((await post('/' + run.runId + '/shots/3/reroll', { retryAllFailed: true })).status, 200);
    await runner.tickOnce();
    await runner.tickOnce();
    assert.deepEqual(requests.slice(4), [requests[2]]);
    assert.equal((await read())?.status, 'succeeded');
  });

  for (const missing of ['persisted', 'submitted']) {
    it(`isolates a ${missing} running clip without a job ID and keeps polling other clips`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const auth = makeAuth();
      const { app, runner, media, store } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
      runner.nudge = () => {};
      const created = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'auto', items: [{ title: 'Missing ID', script: '(1) 4s\nA: One!\n(2) 4s\nB: Two!' }] }),
      });
      const { runs: [run] } = await created.json() as { runs: { runId: string }[] };
      const read = () => store.getRun(auth, 'drama-ad', run.runId);
      await runner.tickOnce();
      await runner.tickOnce();
      const { state } = (await read())!;
      if (missing === 'persisted') {
        await store.updateRunProgress(auth.workspaceId, run.runId, {
          state: { ...state, shots: state.shots!.map(s => s.index === 1 ? { ...s, status: 'running' } : s) },
        });
      }
      const submit = media.port.submitGeneration;
      media.port.submitGeneration = async (...args) => {
        const { job } = await submit(...args) as { job: { id: string } };
        return { job: { state: 'running', id: String(args[1].requestId).endsWith('_' + state.shots![0].slot + '_v1') ? undefined : job.id } };
      };
      await runner.tickOnce();
      const active = (await read())!;
      assert.equal(active.status, 'running');
      assert.deepEqual(active.state.shots!.map(s => s.status), ['failed', 'running']);
      assert.match(active.state.shots![0].error!, /cannot be checked without the original job ID/);
      t.mock.timers.tick(3000);
      await runner.tickOnce();
      const stopped = (await read())!;
      assert.equal(stopped.status, 'failed');
      assert.deepEqual(stopped.state.shots!.map(s => s.status), ['failed', 'succeeded']);
      assert.equal(media.submittedRequestIds.length, missing === 'persisted' ? 2 : 3);
      assert.equal(await runner.tickOnce(), false);
    });
  }

  it('reserves later receipts before an early reroll, including a recovered run above the cap', () => {
    const shots = Array.from({ length: 29 }, (_, i) => ({
      slot: `shot_${i}`, index: i + 1, label: 'Clip', durationSec: 4, version: 1,
      dialogue: '', visualPrompt: '', status: 'pending' as const,
    }));
    const active = { ...shots[27], mediaJobId: 'a', status: 'running' as const, stage: 'reconnecting' };
    const checking = { ...shots[28], mediaJobId: 'b', stage: 'checking_original' };
    const pending = shots.slice(0, 27);
    assert.equal(dramaDispatchCapacity([...pending, active, checking]), 0);
    assert.equal(dramaDispatchCapacity([...pending, active]), 1);
    const unresolved = { ...checking, status: 'failed' as const, stage: 'request_state_unknown' };
    assert.equal(dramaDispatchCapacity([...pending, unresolved]), 1);
    assert.equal(dramaDispatchCapacity([...pending, unresolved, active]), 0);
    const previousBatch = shots.slice(1).map(s => ({ ...s, mediaJobId: s.slot, status: 'running' as const }));
    assert.equal(dramaDispatchCapacity([shots[0], ...previousBatch]), 0);
  });

  it('bounds queued and running clips across polls and refills in order after failure, cancellation and success', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const auth = makeAuth();
    let catalogCalls = 0;
    const { app, runner, media, store } = mountTestApp({
      defaultAuth: auth, pollsBeforeComplete: 0,
      listModels: async () => { catalogCalls++; return []; },
    });
    const script = ['One', 'Two', 'Three', 'Four', 'Five'].map((word, i) => `(${i + 1}) 4s\nA: ${word}!`).join('\n');
    const created = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', items: [{ title: 'Stagger', script }] }),
    });
    const { runs } = await created.json() as { runs: { runId: string }[] };
    const read = () => store.getRun(auth, 'drama-ad', runs[0].runId);
    await runner.tickOnce();
    await runner.tickOnce();
    const submit = media.port.submitGeneration;
    media.port.submitGeneration = async (...args) => {
      const { job } = await submit(...args) as { job: { id: string } };
      const record = media.jobsById.get(job.id)!;
      record.state = 'running';
      record.pollsRemaining = 100;
      return { job: { id: job.id, state: 'queued' } };
    };
    const videos = () => [...media.jobsById.values()].filter(job => job.modality === 'video');
    const tick = async (delay = 3000) => {
      t.mock.timers.tick(delay);
      assert.equal(await runner.tickOnce(), true);
      const shots = (await read())!.state.shots!;
      assert.ok(shots.filter(s => s.status === 'running').length <= 2);
      assert.deepEqual(media.submittedRequestIds.slice(1),
        shots.slice(0, videos().length).map(s => `${runs[0].runId}_vid_${s.slot}_v1`));
    };
    await tick();
    videos()[0].state = 'queued';
    await tick();
    await tick();
    assert.equal(videos().length, 2);
    assert.equal(catalogCalls, 2); // The sheet and first dispatch only.
    for (const [i, outcome] of (['failed', 'cancelled', 'completed'] as const).entries()) {
      videos()[i].state = outcome;
      await tick();
      assert.equal(videos().length, i + 2);
      await tick(0); // A freed slot is ready for preflight without another poll delay.
      assert.equal(videos().length, i + 3);
    }
    for (const job of videos().slice(3)) job.state = 'completed';
    await tick();
    const ended = (await read())!;
    assert.deepEqual(ended.state.shots?.map(s => s.status), ['failed', 'failed', 'succeeded', 'succeeded', 'succeeded']);
    assert.equal(ended.status, 'failed');
    assert.equal(await runner.tickOnce(), false);
  });

  it('reserves unresolved remote receipts even when the worker already exhausted its reads at submission', async () => {
    const auth = makeAuth();
    const { app, runner, media, store } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
    runner.nudge = () => {};
    const created = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', items: [{ title: 'Accepted', script: '(1) 4s\nA: One!\n(2) 4s\nA: Two!\n(3) 4s\nA: Three!' }] }),
    });
    const { runs: [{ runId }] } = await created.json() as { runs: { runId: string }[] };
    await runner.tickOnce();
    await runner.tickOnce();
    let submissions = 0;
    media.port.submitGeneration = async () => {
      const id = 'clip_' + ++submissions;
      return { job: { id, state: 'failed', remoteId: 'remote_' + id, remoteTerminal: false, errorCode: 'invalid_request' } };
    };
    await runner.tickOnce();
    assert.equal(submissions, 2);
    const run = await store.getRun(auth, 'drama-ad', runId);
    assert.equal(run?.status, 'failed');
    assert.deepEqual(run?.state.shots?.map(s => s.status), ['failed', 'failed', 'pending']);
  });

  it('holds both clip slots after repeated status read failures until the original jobs are checked', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const auth = makeAuth();
    const { app, runner, media, store } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
    runner.nudge = () => {};
    const script = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((word, i) => `(${i + 1}) 4s\nA: ${word}!`).join('\n');
    const created = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', items: [{ title: 'Outage', script }] }),
    });
    const { runs: [{ runId }] } = await created.json() as { runs: { runId: string }[] };
    const read = () => store.getRun(auth, 'drama-ad', runId);
    await runner.tickOnce();
    await runner.tickOnce();
    const submit = media.port.submitGeneration;
    media.port.submitGeneration = async (...args) => {
      const { job } = await submit(...args) as { job: { id: string } };
      const record = media.jobsById.get(job.id)!;
      record.state = 'running';
      record.pollsRemaining = 1;
      return { job: { id: job.id, state: 'running' } };
    };
    await runner.tickOnce();
    const originals = (await read())!.state.shots!.slice(0, 2).map(s => s.mediaJobId);
    const get = media.port.getJob;
    media.port.getJob = async () => { throw new Error('Status unavailable'); };
    for (let poll = 0; poll < 4; poll++) {
      t.mock.timers.tick(3000);
      await runner.tickOnce();
      assert.deepEqual([...media.jobsById.values()].filter(j => j.state === 'running').map(j => j.id), originals);
    }
    const paused = (await read())!;
    assert.equal(paused.status, 'failed');
    assert.equal(dramaDispatchCapacity(paused.state.shots!), 0);
    assert.equal(paused.state.shots!.filter(s => !s.mediaJobId).length, 4);
    assert.equal(await runner.tickOnce(), false);
    media.port.getJob = get;
    const recovery = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/recover-clips`), { method: 'POST' });
    assert.equal(recovery.status, 200);
    await runner.tickOnce();
    const checked = (await read())!.state.shots!;
    assert.deepEqual(checked.filter(s => s.status === 'succeeded').map(s => s.mediaJobId), originals);
    assert.equal(media.submittedRequestIds.length, 3); // One cast image and the two original clips.
  });

  it('recovers or retries only the displayed failed version while a sibling is rendering', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const auth = makeAuth();
    const { app, runner, media, store } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });
    const post = (path: string, payload: object = {}) => app.request(workflowAppsApiPath('/drama-ad/runs' + path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const created = await post('', {
      mode: 'auto', items: [{ title: 'Early', script: '(1) 4s\nA: One!\n(2) 4s\nB: Two!\n(3) 4s\nA: Three!' }],
    });
    const { runs } = await created.json() as { runs: { runId: string }[] };
    const id = runs[0].runId;
    const read = () => store.getRun(auth, 'drama-ad', id);
    const recover = () => post('/' + id + '/recover-clips');
    const retry = (expectedFailedClips?: string[]) => post('/' + id + '/shots/1/reroll', { retryAllFailed: true, expectedFailedClips });
    await runner.tickOnce();
    await runner.tickOnce();
    const submit = media.port.submitGeneration;
    const jobs: string[] = [];
    media.port.submitGeneration = async (...args) => {
      const raw = await submit(...args);
      const { job } = raw as { job: { id: string } };
      jobs.push(job.id);
      if (jobs.length === 1) return { job: { id: job.id, state: 'failed', error: 'Unknown', errorCode: 'media_execution_unknown' } };
      if (jobs.length === 3) return { job: { id: job.id, state: 'running', progress: 80 } };
      return raw;
    };
    await runner.tickOnce();
    const before = (await read())!.state.shots!;
    assert.deepEqual(before.map(s => s.status), ['failed', 'succeeded', 'running']);
    assert.equal(before[0].stage, 'request_state_unknown');
    const expected = ['1:1:' + jobs[0]];
    assert.equal((await retry()).status, 409);
    assert.equal((await retry(['1:2:' + jobs[0]])).status, 409);
    assert.equal((await retry([...expected, '3:1:' + jobs[2]])).status, 409);
    assert.equal((await post('/' + id + '/shots/1/reroll')).status, 409);
    t.mock.timers.tick(3000);
    assert.ok(await store.claimNextRunnableRun('active-worker'));
    assert.equal((await recover()).status, 409);
    assert.equal((await retry(expected)).status, 409);
    await store.updateRunProgress(auth.workspaceId, id, { expectedLeaseOwner: 'active-worker', releaseLease: true });
    const get = media.port.getJob;
    let rendering = true;
    let disconnected = true;
    media.port.getJob = async (actor, jobId) => {
      if (jobId === jobs[0]) throw new Error('Missing original');
      if (disconnected && jobId === jobs[2]) {
        disconnected = false;
        throw new Error('Temporary connection loss');
      }
      if (jobId === jobs[2] && rendering) return { job: { id: jobId, state: 'running', progress: 85 } };
      return get(actor, jobId);
    };
    assert.equal((await recover()).status, 200);
    assert.deepEqual((await read())?.state.shots?.slice(1), before.slice(1));
    assert.equal((await retry(expected)).status, 409);
    await runner.tickOnce();
    assert.equal((await read())?.state.shots?.[0].stage, 'request_state_unknown');
    assert.equal((await read())?.state.shots?.[2].stage, 'reconnecting');
    assert.equal((await read())?.status, 'running');
    t.mock.timers.tick(3000);
    await runner.tickOnce();
    assert.equal((await read())?.state.shots?.[2].progress, 85);
    assert.equal((await read())?.state.shots?.[2].statusReadFailures, undefined);
    assert.equal(jobs.length, 3);
    const attempts = await Promise.all([retry(expected), retry(expected)]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    await runner.tickOnce();
    const after = (await read())!.state.shots!;
    assert.deepEqual(after.map(s => s.mediaJobId), [jobs[3], jobs[1], jobs[2]]);
    assert.deepEqual(after.map(s => s.version), [2, 1, 1]);
    assert.deepEqual(after.map(s => s.status), ['succeeded', 'succeeded', 'running']);
    assert.equal(jobs.length, 4);
    rendering = false;
    t.mock.timers.tick(3000);
    await runner.tickOnce();
    await runner.tickOnce();
    assert.equal((await read())?.status, 'succeeded');
    assert.equal(jobs.length, 4);
  });

  it('publishes custom atomic_chain apps and chains previous step asset references', async () => {
    const auth = makeAuth();
    const { app, runner, media } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });

    const pubRes = await app.request(workflowAppsApiPath(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'pet-holiday-kit',
        name: 'Pet Holiday Portrait Kit',
        headline: 'Generate festive pet posters',
        uiMode: 'schema_form',
        orchestratorKind: 'atomic_chain',
        config: {
          fields: [{ key: 'pet', label: 'Pet brief', type: 'text', required: true }],
          steps: [
            { id: 'poster', label: 'Hero Poster', kind: 'image', promptTemplate: 'Holiday portrait of {{pet}}' },
            {
              id: 'clip',
              label: 'Motion Clip',
              kind: 'video',
              usePreviousAssetRef: true,
              promptTemplate: 'Slow pan of {{pet}}',
            },
          ],
        },
      }),
    });
    assert.equal(pubRes.status, 201);
    const pubJson = (await pubRes.json()) as { app: { slug: string }; sharePath: string };
    assert.equal(pubJson.sharePath, '/apps/pet-holiday-kit');

    const dupRes = await app.request(workflowAppsApiPath(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'drama-ad', name: 'Duplicate' }),
    });
    assert.equal(dupRes.status, 409);

    const runRes = await app.request(workflowAppsApiPath('/pet-holiday-kit/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ title: 'Holiday Corgi', values: { pet: 'wearing a red scarf corgi' } }],
      }),
    });
    assert.equal(runRes.status, 201);
    const runJson = (await runRes.json()) as { runs: Array<{ runId: string }> };
    const runId = runJson.runs[0].runId;

    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), false);

    const finalRun = (await (await app.request(workflowAppsApiPath(`/pet-holiday-kit/runs/${runId}`))).json()) as {
      run: { status: string; state: { outputs: Record<string, { assetId: string }> } };
    };
    assert.equal(finalRun.run.status, 'succeeded');
    assert.ok(finalRun.run.state.outputs.poster.assetId);
    assert.ok(finalRun.run.state.outputs.clip.assetId);

    const videoJob = [...media.jobsById.values()].find((j) => j.modality === 'video');
    assert.ok(videoJob);
    assert.equal(videoJob.references.length, 1);
  });

  it('cancels an in-flight run and propagates cancellation to pending mediaJobs', async () => {
    const auth = makeAuth();
    const { app, runner, media } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 5 });

    const submitRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        items: [{ title: 'Cancel Test', script: 'A: Testing cancel.\nB: Confirmed.' }],
      }),
    });
    const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string }> };
    const runId = runs[0].runId;

    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);

    const midRun = (await (await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}`))).json()) as {
      run: { state: { turnaround?: { progress?: number; stage?: string } } };
    };
    assert.equal(midRun.run.state.turnaround?.progress, 55);
    assert.equal(midRun.run.state.turnaround?.stage, 'generating');

    const cancelRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/cancel`), {
      method: 'POST',
    });
    assert.equal(cancelRes.status, 200);
    const cancelJson = (await cancelRes.json()) as { run: { status: string } };
    assert.equal(cancelJson.run.status, 'cancelled');
    assert.equal(media.cancelledJobIds.length, 1);
  });

  it('hands off stitch step from api runner (excludeSteps) to worker-media runner (onlySteps)', async () => {
    const auth = makeAuth();
    const store = createMemoryWorkflowAppsStore();
    const media = createFakeMediaJobs(0);
    const memStorage = createMemoryStorage();
    const apiRunner = new WorkflowAppRunner({
      store,
      mediaJobs: media.port,
      storage: memStorage.storage,
      excludeSteps: ['stitch'],
    });
    const workerStitchRunner = new WorkflowAppRunner({
      store,
      mediaJobs: {
        async submitGeneration() {
          throw new Error('should not submit');
        },
        async getJob() {
          throw new Error('should not poll');
        },
        async cancelJob() {
          return {};
        },
      },
      storage: memStorage.storage,
      readAssetBytes: async ({ assetId }) => Buffer.from(`clip-${assetId}`),
      stitcher: {
        async stitchDramaAd({ workspaceId, runId, clips, finish }) {
          assert.deepEqual(finish?.shots.map(s => s.index), clips.map(c => c.index));
          assert.equal(finish?.aspectRatio, '9:16');
          const cleanStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/clean.mp4`;
          const finalStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/final.mp4`;
          const cleanBuf = Buffer.concat(clips.map((c) => c.buffer));
          await memStorage.storage.putObject(cleanStorageKey, cleanBuf, 'video/mp4', cleanBuf.byteLength);
          await memStorage.storage.putObject(finalStorageKey, cleanBuf, 'video/mp4', cleanBuf.byteLength);
          return {
            cleanStorageKey,
            cleanBytes: cleanBuf.byteLength,
            finalStorageKey,
            finalBytes: cleanBuf.byteLength,
            usedFfmpeg: true,
            alignedSrt: '1\n00:00:00,100 --> 00:00:01,000\nHello.',
            roughCut: { storageKey: 'rough.mp4', bytes: 719 },
          };
        },
      },
      onlySteps: ['stitch'],
    });

    const app = new Hono();
    app.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({
        store,
        runner: apiRunner,
        storage: memStorage.storage,
        getAuth: () => auth,
      }),
    );

    const submitRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        items: [{ title: 'Split Stitch Test', script: 'A: Hello.\nB: World.' }],
      }),
    });
    assert.equal(submitRes.status, 201);
    const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string }> };
    const runId = runs[0].runId;

    // apiRunner runs plan -> turnaround -> shots, then stops at stitch!
    assert.equal(await apiRunner.tickOnce(), true);
    assert.equal(await apiRunner.tickOnce(), true);
    assert.equal(await apiRunner.tickOnce(), true);
    assert.equal(await apiRunner.tickOnce(), false);

    const beforeStitch = (await (await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}`))).json()) as {
      run: { status: string; currentStep: string };
    };
    assert.equal(beforeStitch.run.status, 'running');
    assert.equal(beforeStitch.run.currentStep, 'stitch');

    // workerStitchRunner claims stitch and completes the run!
    assert.equal(await workerStitchRunner.tickOnce(), true);
    assert.equal(await workerStitchRunner.tickOnce(), false);

    const afterStitch = (await (await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}`))).json()) as {
      run: { status: string; currentStep: string; state: {
        plan: { srt: string }; outputs: Record<string, { url?: string; bytes: number }>;
      } };
    };
    assert.match(afterStitch.run.state.plan.srt, /00:00:00,100/);
    assert.equal(afterStitch.run.state.outputs.rough_cut.bytes, 719);
    assert.equal(afterStitch.run.status, 'succeeded');
    assert.equal(afterStitch.run.currentStep, 'completed');
    assert.ok(afterStitch.run.state.outputs.final?.url);
  });

  it('stitches real multi-clip MP4 files into full combined duration with FFmpeg', async (t) => {
    if (!hasLocalFfmpegBinary()) {
      t.skip('ffmpeg binary unavailable in test environment');
      return;
    }
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'od-wf-real-stitch-'));
    try {
      const clip1Path = path.join(tmp, 'clip1.mp4');
      const clip2Path = path.join(tmp, 'clip2.mp4');
      // Clip 1 has audio; Clip 2 is video-only -> tests mixed audio normalization + concat duration!
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=360x640:d=2:r=24',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        clip1Path,
      ]);
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=360x640:d=2:r=24',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        clip2Path,
      ]);
      const memStorage = createMemoryStorage();
      const stitcher = createFfmpegWorkflowAppStitcher(memStorage.storage);
      const res = await stitcher.stitchDramaAd({
        workspaceId: 'ws-test',
        runId: 'run_real_ffmpeg',
        clips: [
          { index: 1, buffer: await readFile(clip1Path) },
          { index: 2, buffer: await readFile(clip2Path) },
        ],
        srt: '1\n00:00:00,000 --> 00:00:02,000\nClip 1\n\n2\n00:00:02,000 --> 00:00:04,000\nClip 2\n',
      });
      assert.equal(res.usedFfmpeg, true);
      assert.equal(res.durationSec, 4);
      assert.ok(memStorage.objects.get(res.cleanStorageKey)!.byteLength > 1000);
      assert.ok(memStorage.objects.get(res.finalStorageKey)!.byteLength > 1000);

      // Also exercise the lossless stream-copy fast-path on two homogeneous MP4 clips (with identical codecs/audio).
      const fastRes = await stitcher.stitchDramaAd({
        workspaceId: 'ws-test',
        runId: 'run_real_ffmpeg_fast',
        clips: [
          { index: 1, buffer: await readFile(clip1Path) },
          { index: 2, buffer: await readFile(clip1Path) },
        ],
        srt: '',
      });
      assert.equal(fastRes.usedFfmpeg, true);
      assert.equal(fastRes.durationSec, 4);
      assert.ok(memStorage.objects.get(fastRes.cleanStorageKey)!.byteLength > 1000);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('requires media:generate scope on billable/generation routes while allowing read and non-billing app creation', async () => {
    const fullAuth = makeAuth();
    const noMediaGenAuth = makeAuth({ scopes: ['assets:read', 'assets:write'] });
    const { app, runner } = mountTestApp({
      defaultAuth: fullAuth,
      authByHeader: { 'no-media': noMediaGenAuth },
      pollsBeforeComplete: 0,
    });

    // Read-only and non-billing app definition publish still succeed without media:generate.
    assert.equal(
      (await app.request(workflowAppsApiPath('/drama-ad/runs'), { headers: { 'x-test-actor': 'no-media' } })).status,
      200,
    );
    const createAppRes = await app.request(workflowAppsApiPath(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-actor': 'no-media' },
      body: JSON.stringify({
        slug: 'scope-test-app',
        name: 'Scope Test App',
        config: { steps: [{ id: 's1', label: 'Poster', kind: 'image', promptTemplate: 'Test' }] },
      }),
    });
    assert.equal(createAppRes.status, 201);

    // Create a run with full scopes so we can test confirm / reroll / retry-stitch / clone / cancel scope checks.
    const submitFull = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'confirm_turnaround',
        items: [{ title: 'Scope Run', script: 'A: Hi\nB: Yo' }],
      }),
    });
    assert.equal(submitFull.status, 201);
    const { runs } = (await submitFull.json()) as { runs: Array<{ runId: string }> };
    const runId = runs[0].runId;
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);

    const billableRequests: Array<[string, Record<string, unknown>]> = [
      ['/drama-ad/runs', { mode: 'auto', items: [{ title: 'Blocked', script: 'A: Hi' }] }],
      ['/drama-ad/runs/approve-batch', {}],
      [`/drama-ad/runs/${runId}/confirm`, {}],
      [`/drama-ad/runs/${runId}/reroll-cast`, { adjustPrompt: 'Brighter' }],
      [`/drama-ad/runs/${runId}/shots/1/reroll`, { adjustPrompt: 'Closer' }],
      [`/drama-ad/runs/${runId}/retry-stitch`, {}],
      [`/drama-ad/runs/${runId}/recover-clips`, {}],
      [`/drama-ad/runs/${runId}/clone-variants`, { count: 1 }],
      [`/drama-ad/runs/${runId}/cancel`, {}],
    ];
    for (const [suffix, body] of billableRequests) {
      const res = await app.request(workflowAppsApiPath(suffix), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-actor': 'no-media' },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 403, `Expected 403 without media:generate on POST ${suffix}`);
      const payload = (await res.json()) as { code?: string };
      assert.equal(payload.code, 'INSUFFICIENT_SCOPE');
    }
  });

  it('fails stitch explicitly when clip bytes are missing or non-video instead of stitching placeholders', async () => {
    const auth = makeAuth();
    const { app, runner } = mountTestApp({
      defaultAuth: auth,
      pollsBeforeComplete: 0,
      readAssetBytes: async () => null,
    });

    const submitRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        items: [{ title: 'Missing Bytes Run', script: 'A: Hello\nB: World' }],
      }),
    });
    assert.equal(submitRes.status, 201);
    const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string }> };
    const runId = runs[0].runId;

    assert.equal(await runner.tickOnce(), true); // plan
    assert.equal(await runner.tickOnce(), true); // turnaround
    assert.equal(await runner.tickOnce(), true); // shots
    assert.equal(await runner.tickOnce(), true); // stitch -> fails on null bytes!

    const res = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}`));
    const { run } = (await res.json()) as { run: { status: string; errorMessage: string | null } };
    assert.equal(run.status, 'failed');
    assert.match(run.errorMessage ?? '', /Missing or unreadable video clip bytes/);

    // Direct FFmpeg stitcher must also reject synthetic non-video bytes explicitly.
    const realStitcher = createFfmpegWorkflowAppStitcher();
    await assert.rejects(
      realStitcher.stitchDramaAd({
        workspaceId: auth.workspaceId,
        runId: 'run_bad_bytes',
        clips: [{ index: 1, buffer: Buffer.from('synthetic-clip-shot_01') }],
        srt: '',
      }),
      /not a recognized video container/,
    );
  });

  it('enforces multi-replica lease fencing, lease renewal, and reroll fence protection', async () => {
    const auth = makeAuth();
    const store = createMemoryWorkflowAppsStore();
    const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
    const [created] = await store.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_fence',
          appSlug: 'drama-ad',
          title: 'Fence Run',
          mode: 'auto',
          input: { title: 'Fence Run', script: 'A: Test' },
          state: buildInitialWorkflowRunState(appDef, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );

    const claim1 = await store.claimNextRunnableRun('worker-1', 60_000);
    assert.ok(claim1);
    assert.equal(claim1.run.runId, created.runId);
    assert.equal(await store.renewRunLease(auth.workspaceId, created.runId, 'worker-1', 90_000), true);
    assert.equal(await store.renewRunLease(auth.workspaceId, created.runId, 'worker-2', 90_000), false);

    // Wrong lease owner cannot overwrite progress.
    const rejected = await store.updateRunProgress(auth.workspaceId, created.runId, {
      currentStep: 'clobbered',
      expectedLeaseOwner: 'worker-2',
      releaseLease: true,
    });
    assert.equal(rejected, null);

    // Reroll clears lease_owner so an in-flight worker-1 is fenced out and cannot clobber the reroll!
    const rerolled = await store.rerollTurnaround(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      'drama-ad',
      created.runId,
      'Change outfit',
    );
    assert.ok(rerolled);
    assert.equal(rerolled.currentStep, 'turnaround');
    assert.equal(await store.renewRunLease(auth.workspaceId, created.runId, 'worker-1', 90_000), false);
    const staleWrite = await store.updateRunProgress(auth.workspaceId, created.runId, {
      status: 'failed',
      errorMessage: 'stale worker write',
      expectedLeaseOwner: 'worker-1',
      releaseLease: true,
    });
    assert.equal(staleWrite, null);

    const fresh = await store.getRun({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad', created.runId);
    assert.equal(fresh?.status, 'running');
    assert.equal(fresh?.currentStep, 'turnaround');
    assert.equal(fresh?.errorMessage, null);
  });

  it('builds FFmpeg and FFprobe args with -protocol_whitelist file and strips secrets from subprocess env', () => {
    const ffprobeArgs = buildFfprobeClipArgs('/tmp/clip.mp4');
    const singleArgs = buildFfmpegSingleClipArgs('/tmp/clip.mp4', '/tmp/clean.mp4');
    const concatCopyArgs = buildFfmpegConcatCopyArgs('/tmp/concat.txt', '/tmp/clean.mp4');
    const normalizeArgs = buildFfmpegNormalizeConcatArgs(
      ['/tmp/a.mp4', '/tmp/b.mp4'],
      [
        { width: 720, height: 1280, durationSec: 5, hasAudio: true },
        { width: 720, height: 1280, durationSec: 5, hasAudio: false },
      ],
      '/tmp/clean.mp4',
    );
    const subArgs = buildFfmpegSubtitleBurnArgs('/tmp/clean.mp4', '/tmp/subs.srt', '/tmp/final.mp4');

    for (const args of [ffprobeArgs, singleArgs, concatCopyArgs, normalizeArgs, subArgs]) {
      const idx = args.indexOf('-protocol_whitelist');
      assert.ok(idx >= 0, `Expected -protocol_whitelist in ${JSON.stringify(args)}`);
      assert.equal(args[idx + 1], 'file');
    }

    const strippedEnv = buildStitchSubprocessEnv('/tmp/wf-stitch-test', {
      PATH: '/usr/bin:/bin',
      DATABASE_URL: 'postgres://secret',
      AWS_SECRET_ACCESS_KEY: 'super-secret',
      S3_SECRET_ACCESS_KEY: 's3-secret',
      SESSION_SECRET: 'cookie-secret',
      OPENAI_API_KEY: 'sk-secret',
      OPENDESIGN_API_KEY: 'od-secret',
    });
    assert.equal(strippedEnv.DATABASE_URL, undefined);
    assert.equal(strippedEnv.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(strippedEnv.S3_SECRET_ACCESS_KEY, undefined);
    assert.equal(strippedEnv.SESSION_SECRET, undefined);
    assert.equal(strippedEnv.OPENAI_API_KEY, undefined);
    assert.equal(strippedEnv.OPENDESIGN_API_KEY, undefined);
    assert.equal(strippedEnv.PATH, '/usr/bin:/bin');
  });

  it('aborts remaining shot submissions and cancels orphaned media job on concurrent cancel race', async () => {
    const auth = makeAuth();
    const store = createMemoryWorkflowAppsStore();
    const baseMedia = createFakeMediaJobs(0);
    let videoSubmissions = 0;
    let targetRunId = '';

    const racingMediaJobs: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'> = {
      async submitGeneration(actor, input) {
        const res = await baseMedia.port.submitGeneration(actor, input);
        if (input.modality === 'video') {
          videoSubmissions += 1;
          if (videoSubmissions === 2) {
            // Simulate user cancelling the run while shot #2's submitGeneration is in flight!
            await store.cancelRun({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad', targetRunId);
          }
        }
        return res;
      },
      getJob: baseMedia.port.getJob,
      cancelJob: baseMedia.port.cancelJob,
    };

    const runner = new WorkflowAppRunner({
      store,
      mediaJobs: racingMediaJobs,
      readAssetBytes: async () => Buffer.from('bytes'),
    });

    const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
    const [created] = await store.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_race',
          appSlug: 'drama-ad',
          title: 'Cancel Race',
          mode: 'auto',
          input: { title: 'Cancel Race', script: '(1) 4s\nA: One\n(2) 4s\nB: Two\n(3) 4s\nA: Three' },
          state: buildInitialWorkflowRunState(appDef, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );
    targetRunId = created.runId;

    assert.equal(await runner.tickOnce(), true); // plan
    assert.equal(await runner.tickOnce(), true); // turnaround
    assert.equal(await runner.tickOnce(), true); // shots -> cancelled during shot #2 submit!

    // Must stop after shot #2 (never submit shot #3) AND immediately cancel shot #2's orphaned job!
    assert.equal(videoSubmissions, 2);
    assert.equal(baseMedia.cancelledJobIds.length, 1);
    const finalRun = await store.getRun({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad', targetRunId);
    assert.equal(finalRun?.status, 'cancelled');
  });

  it('enforces per-workspace concurrencyLimit and leaves excess batch runs queued until a slot frees up', async () => {
    const auth = makeAuth();
    const { app, store, runner } = mountTestApp({
      defaultAuth: auth,
      pollsBeforeComplete: 1,
      concurrencyLimit: 2,
    });

    const submitRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'confirm_turnaround',
        items: [
          { title: 'Batch 1', script: 'A: One' },
          { title: 'Batch 2', script: 'A: Two' },
          { title: 'Batch 3', script: 'A: Three' },
          { title: 'Batch 4', script: 'A: Four' },
        ],
      }),
    });
    assert.equal(submitRes.status, 201);

    // First 2 ticks claim Batch 1 & Batch 2 (plan stage -> both become running).
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);

    const afterTwo = await store.listRuns({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad');
    assert.equal(afterTwo.filter((r) => r.status === 'running').length, 2);
    assert.equal(afterTwo.filter((r) => r.status === 'queued').length, 2);

    // Bootstrap reports exact active running count (2) vs concurrencyLimit (2), NOT queued runs!
    const bootJson = (await (await app.request(workflowAppsApiPath('/drama-ad/bootstrap'))).json()) as {
      bootstrap: { activeRuns: number; concurrencyLimit: number };
    };
    assert.equal(bootJson.bootstrap.activeRuns, 2);
    assert.equal(bootJson.bootstrap.concurrencyLimit, 2);

    // Next 2 ticks advance Batch 1 & Batch 2 to turnaround submit (pollDelay=2500ms); Batch 3 & 4 MUST remain queued!
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), true);
    assert.equal(await runner.tickOnce(), false);

    const stillCapped = await store.listRuns({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad');
    assert.equal(stillCapped.filter((r) => r.status === 'running').length, 2);
    assert.equal(stillCapped.filter((r) => r.status === 'queued').length, 2);

    // Cancel one active run -> frees a slot -> next tick claims Batch 3!
    const runningRun = stillCapped.find((r) => r.status === 'running')!;
    await store.cancelRun({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad', runningRun.runId);
    assert.equal(await runner.tickOnce(), true);

    const afterFreeSlot = await store.listRuns({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad');
    assert.equal(afterFreeSlot.filter((r) => r.status === 'running').length, 2);
    assert.equal(afterFreeSlot.filter((r) => r.status === 'queued').length, 1);
  });

  it('prevents ZIP directory traversal when run title contains dot-segments or path separators', async () => {
    assert.equal(sanitizeZipFolderName('..'), 'pkg');
    assert.equal(sanitizeZipFolderName('.'), 'pkg');
    assert.equal(sanitizeZipFolderName('../evil'), 'evil');
    assert.equal(sanitizeZipFolderName('..\\..\\etc\\passwd'), 'etc_passwd');

    const auth = makeAuth();
    const { app, runner } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });

    for (const maliciousTitle of ['..', '../evil']) {
      const submitRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'auto',
          items: [{ title: maliciousTitle, script: 'A: Hi\nB: Safe zip' }],
        }),
      });
      assert.equal(submitRes.status, 201);
      const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string }> };
      const runId = runs[0].runId;
      while (await runner.tickOnce()) {
        // advance to completion
      }

      const zipRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/export.zip?include=subs,plan`));
      assert.equal(zipRes.status, 200);
      const zipBuf = Buffer.from(await zipRes.arrayBuffer());
      // Parse actual local file header entry names from the STORE ZIP.
      const entryNames: string[] = [];
      let offset = 0;
      while (offset + 30 <= zipBuf.length && zipBuf.readUInt32LE(offset) === 0x04034b50) {
        const compSize = zipBuf.readUInt32LE(offset + 18);
        const nameLen = zipBuf.readUInt16LE(offset + 26);
        const extraLen = zipBuf.readUInt16LE(offset + 28);
        const nameStart = offset + 30;
        entryNames.push(zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8'));
        offset = nameStart + nameLen + extraLen + compSize;
      }
      assert.ok(entryNames.length >= 2, `Expected ZIP entries for title "${maliciousTitle}"`);
      const expectedPrefix = maliciousTitle === '..' ? 'pkg/' : 'evil/';
      for (const entryName of entryNames) {
        assert.equal(entryName.includes('..'), false, `ZIP entry "${entryName}" must not contain ".."`);
        assert.equal(entryName.startsWith('/'), false, `ZIP entry "${entryName}" must not be absolute`);
        assert.equal(entryName.startsWith(expectedPrefix), true, `Expected "${entryName}" to start with "${expectedPrefix}"`);
      }
    }
  });

  it('rejects unsupported llm and stitch steps at validation time and fails them explicitly at runtime', async () => {
    const auth = makeAuth();
    const { app, store, runner } = mountTestApp({ defaultAuth: auth, pollsBeforeComplete: 0 });

    for (const badKind of ['llm', 'stitch'] as const) {
      const res = await app.request(workflowAppsApiPath(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: `bad-${badKind}-app`,
          name: `Bad ${badKind} App`,
          orchestratorKind: 'atomic_chain',
          config: {
            steps: [{ id: 'step1', label: 'Unsupported', kind: badKind, promptTemplate: 'Test' }],
          },
        }),
      });
      assert.equal(res.status, 400, `Expected HTTP 400 for unsupported step kind "${badKind}"`);
    }

    // Even if a persisted app definition somehow contains an unsupported llm/stitch step, runtime MUST fail explicitly!
    const createdApp = await store.createApp(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      {
        slug: 'legacy-llm-step-app',
        name: 'Legacy LLM Step App',
        orchestratorKind: 'atomic_chain',
        config: {
          steps: [{ id: 'legacy_llm', label: 'Legacy LLM', kind: 'llm', promptTemplate: 'Hello' }],
        },
      },
    );
    const [run] = await store.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_bad_step',
          appSlug: createdApp.slug,
          title: 'Legacy Step Run',
          mode: 'auto',
          input: { title: 'Legacy Step Run' },
          state: buildInitialWorkflowRunState(createdApp, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );

    assert.equal(await runner.tickOnce(), true);
    const after = await store.getRun(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      createdApp.slug,
      run.runId,
    );
    assert.equal(after?.status, 'failed');
    assert.match(after?.errorMessage ?? '', /Unsupported atomic_chain step kind "llm"/);
  });

  it('selects preferred CJK subtitle font, wires fontsdir/FontName, and ships fontconfig + /app/fonts in worker-media', async () => {
    assert.equal(selectPreferredCjkFontFamily(''), null);
    assert.equal(
      selectPreferredCjkFontFamily('DejaVu Sans\nNoto Serif CJK SC,Noto Sans CJK SC\nAR PL UMing CN\n'),
      'Noto Sans CJK SC',
    );
    assert.equal(
      selectPreferredCjkFontFamily('Songti SC\nPingFang SC\n'),
      'PingFang SC',
    );
    assert.equal(
      selectPreferredCjkFontFamily("Custom'Font:Bad,Name\n"),
      'CustomFontBad',
    );

    const subArgs = buildFfmpegSubtitleBurnArgs('/tmp/clean.mp4', '/tmp/subs.srt', '/tmp/final.mp4', {
      fontName: 'Noto Sans CJK SC',
      fontsDir: '/app/fonts/noto',
    });
    const vfIdx = subArgs.indexOf('-vf');
    assert.ok(vfIdx >= 0);
    const vf = subArgs[vfIdx + 1] ?? '';
    assert.match(vf, /:fontsdir='\/app\/fonts\/noto':/);
    assert.match(vf, /FontName=Noto Sans CJK SC,/);
    assert.equal(subArgs[subArgs.indexOf('-protocol_whitelist') + 1], 'file');

    const dockerfile = await readFile(path.resolve('deploy/Dockerfile.services'), 'utf8');
    const mediaStageStart = dockerfile.indexOf('FROM media-gateway AS worker-media');
    const renderStageStart = dockerfile.indexOf('FROM prod-base AS worker-render');
    assert.ok(mediaStageStart >= 0 && renderStageStart > mediaStageStart);
    const mediaStage = dockerfile.slice(mediaStageStart, renderStageStart);
    assert.match(mediaStage, /\bfontconfig\b/);
    assert.match(mediaStage, /COPY --from=fonts-catalog --chown=node:node \/app\/fonts \/app\/fonts/);
    assert.match(mediaStage, /fc-cache -f/);
  });

  it('rejects billable mutations with 409 when tagged session user or workspace mismatches current auth (OPEND-9002)', async () => {
    const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const ws1 = '11111111-1111-4111-8111-111111111111';
    const ws2 = '22222222-2222-4222-8222-222222222222';
    const authA1 = makeAuth({ userId: userA, workspaceId: ws1, email: 'alice@example.com' });
    const authB1 = makeAuth({ userId: userB, workspaceId: ws1, email: 'bob@example.com' });
    const authA2 = makeAuth({ userId: userA, workspaceId: ws2, email: 'alice@example.com' });
    const authViewerB1 = makeAuth({ userId: userB, workspaceId: ws1, role: 'viewer', email: 'viewer@example.com' });

    const { app, store } = mountTestApp({
      defaultAuth: authA1,
      authByHeader: { b1: authB1, a2: authA2, viewer: authViewerB1 },
      pollsBeforeComplete: 0,
    });

    const postBatch = (headers: Record<string, string>) =>
      app.request(workflowAppsApiPath('/drama-ad/runs'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          mode: 'confirm_turnaround',
          items: [{ title: 'Session Guard Ad', script: 'Host: Check ownership' }],
        }),
      });

    // 1. Matching session owner tags succeed (201).
    const okRes = await postBatch({
      'x-studio-draft-state': 'owned',
      'x-studio-draft-user-id': userA,
      'x-studio-draft-workspace-id': ws1,
    });
    assert.equal(okRes.status, 201);
    const created = (await okRes.json()) as { runs: Array<{ runId: string }> };
    const createdRunId = created.runs[0]!.runId;

    // 2. Another tab switched accounts (userA -> userB in ws1) while stale tab still sends userA/ws1 -> 409 DRAFT_OWNER_MISMATCH.
    const ownerConflictRes = await postBatch({
      'x-test-actor': 'b1',
      'x-studio-draft-state': 'owned',
      'x-studio-draft-user-id': userA,
      'x-studio-draft-workspace-id': ws1,
    });
    assert.equal(ownerConflictRes.status, 409);
    assert.equal(ownerConflictRes.headers.get('cache-control'), 'private, no-store');
    const ownerBody = (await ownerConflictRes.json()) as {
      code: string;
      current: { user: string; workspace: string; label: string };
    };
    assert.equal(ownerBody.code, 'DRAFT_OWNER_MISMATCH');
    assert.deepEqual(ownerBody.current, { user: userB, workspace: ws1, label: 'bob@example.com' });

    // Confirm no run was created under userB.
    const runsForB = await store.listRuns({ workspaceId: ws1, userId: userB }, 'drama-ad', { limit: 20, scope: 'mine' });
    assert.equal(runsForB.length, 0);

    for (const action of ['confirm', 'shots/1/reroll', 'recover-clips', 'retry-stitch']) {
      for (const [actor, code] of [['b1', 'DRAFT_OWNER_MISMATCH'], ['a2', 'DRAFT_WORKSPACE_MISMATCH']] as const) {
        const response = await app.request(workflowAppsApiPath(`/drama-ad/runs/${createdRunId}/${action}`), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-actor': actor,
            'x-studio-draft-state': 'owned',
            'x-studio-draft-user-id': userA,
            'x-studio-draft-workspace-id': ws1,
          },
          body: JSON.stringify({}),
        });
        assert.equal(response.status, 409, action);
        const rejection = (await response.json()) as { code: string };
        assert.equal(rejection.code, code, action);
      }
    }

    // 3. Another tab switched workspace (ws1 -> ws2 for userA) while stale tab sends userA/ws1 -> 409 DRAFT_WORKSPACE_MISMATCH.
    const wsConflictRes = await postBatch({
      'x-test-actor': 'a2',
      'x-studio-draft-state': 'owned',
      'x-studio-draft-user-id': userA,
      'x-studio-draft-workspace-id': ws1,
    });
    assert.equal(wsConflictRes.status, 409);
    const wsBody = (await wsConflictRes.json()) as {
      code: string;
      current: { user: string; workspace: string; label: string };
    };
    assert.equal(wsBody.code, 'DRAFT_WORKSPACE_MISMATCH');
    assert.deepEqual(wsBody.current, { user: userA, workspace: ws2, label: 'alice@example.com' });

    const runsInWs2 = await store.listRuns({ workspaceId: ws2, userId: userA }, 'drama-ad', { limit: 20, scope: 'team' });
    assert.equal(runsInWs2.length, 0);

    // 4. Incomplete tagged headers fail closed with 409.
    const malformedRes = await postBatch({
      'x-test-actor': 'a2',
      'x-studio-draft-state': 'owned',
      'x-studio-draft-user-id': userA,
    });
    assert.equal(malformedRes.status, 409);

    // 5. Untagged API/PAT callers keep existing behavior.
    const untaggedRes = await postBatch({ 'x-test-actor': 'a2' });
    assert.equal(untaggedRes.status, 201);

    // 6. Role/scope authorization still takes precedence over 409 session-owner checks so read-only callers get 403.
    const viewerConflictRes = await postBatch({
      'x-test-actor': 'viewer',
      'x-studio-draft-state': 'owned',
      'x-studio-draft-user-id': userA,
      'x-studio-draft-workspace-id': ws1,
    });
    assert.equal(viewerConflictRes.status, 403);
    const viewerBody = (await viewerConflictRes.json()) as { code: string; current?: unknown };
    assert.equal(viewerBody.code, 'FORBIDDEN');
    assert.equal(viewerBody.current, undefined);
  });
});
