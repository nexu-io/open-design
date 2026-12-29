import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { commerceSchedule, fitCommerceSchedule } from '../../shared/drama-ad-template.ts';
import { resolveGenerationParameters, validateGenerationOptions } from '../../shared/generation-options.ts';
import { retryDramaSplits, supportsDramaFrame } from '../../shared/drama-ad-video.ts';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { buildAmrVideoSubmitPayload } from '../../src/services/amr-video-adaptation.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { parseCreateBatchInput } from '../../src/routes/workflow-apps-helpers.ts';
import { commercePlanner } from '../../src/services/workflow-app-drama-template.ts';
import {
  compileDramaAdPlanFallback, createFfmpegWorkflowAppStitcher, WorkflowAppRunner,
} from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { prepareDramaFinish } from '../../src/services/workflow-app-drama-finish.ts';
import { DramaClipAspectError, validateDramaClips } from '../../src/services/workflow-app-stitcher.ts';

const image: Model = {
  id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', label: 'Image', provider: 'opendesign',
  modality: 'image', source: 'live', mode: 'text-to-image',
};
const wide: Model = {
  id: 'opendesign:wide', modelId: 'wide', label: 'Landscape', provider: 'opendesign',
  modality: 'video', source: 'live', mode: 'text-to-video', maxInputImages: 2,
  nativeOptions: { durations: [4, 5], ratios: ['16:9'], image_roles: ['reference'] },
};
const narrow: Model = { ...wide, nativeOptions: { ...wide.nativeOptions, ratios: ['9:16'] } };
const scripts = ['(1) 5s\n店员：准备好了吗？', '(1) 5s\nHost: Ready for the show?'];

function harness() {
  const actor: AuthContext = {
    userId: randomUUID(), workspaceId: randomUUID(), workspaceType: 'personal', role: 'owner',
    scopes: ['assets:read', 'assets:write', 'media:generate'], authMode: 'dev', authMethod: 'session_cookie', entry: 'web',
  };
  const store = createMemoryWorkflowAppsStore();
  const catalog = [image, wide];
  const calls: string[] = [];
  const runner = new WorkflowAppRunner({
    store, async listModels() { return catalog; },
    llm: {
      commerceDirector: true,
      async planDramaAd(input) {
        calls.push('plan');
        assert.equal(input.config.aspectRatio, '16:9');
        if (!input.commerce) return compileDramaAdPlanFallback(input);
        const planner = (await commercePlanner(input))!;
        assert.equal(JSON.parse(planner.text).aspectRatio, '16:9');
        return planner.complete({
          title: '排练', cast: '店员的定妆照', characters: ['店员'], continuity: '窗边靠右站。',
          shots: [{ camera: '转向舞台。', name: '开幕' }],
        }, 'offline');
      },
    },
    mediaJobs: {
      async submitGeneration(_actor, input, options) {
        calls.push(String(input.modality));
        if (input.modality === 'video') {
          assert.equal((input.parameters as Record<string, unknown>).ratio, '16:9');
          assert.match(String(input.prompt), /16:9/);
          assert.doesNotMatch(String(input.prompt), /9:16|\{\{framing\}\}/);
          assert.equal(options?.preserveVideoParameters, true);
        } else {
          assert.doesNotMatch(String(input.prompt), /16:9/);
        }
        return { job: { id: randomUUID(), state: 'completed', assetId: randomUUID(), versionId: randomUUID() } };
      },
      async getJob() { throw new Error('No pending jobs'); },
      async cancelJob() { return {}; },
    },
    readAssetBytes: async () => Buffer.from('clip'),
    stitcher: {
      async stitchDramaAd(input) {
        calls.push('finish');
        assert.equal(input.finish?.aspectRatio, '16:9');
        return { cleanStorageKey: 'clean.mp4', cleanBytes: 4, finalStorageKey: 'final.mp4', finalBytes: 4, usedFfmpeg: true };
      },
    },
  });
  runner.nudge = () => {};
  const routes = createWorkflowAppRoutes({ store, runner, getAuth: () => actor });
  const post = (path: string, data: unknown) => routes.request('/drama-ad/runs' + path, {
    method: 'POST', body: JSON.stringify(data), headers: { 'content-type': 'application/json' },
  });
  const queue = (script: string) => post('', {
    mode: 'confirm_turnaround', items: [{ title: 'Rehearsal', script, aspectRatio: '16:9', videoModel: wide.id }],
  });
  return { queue, post, runner, catalog, calls, read: (id: string) => store.getRun(actor, 'drama-ad', id) };
}

describe('Landscape drama delivery', () => {
  it('keeps each script canvas distinct, validates the batch default and rejects unsupported formats', () => {
    const items = [{ script: scripts[0] }, { script: scripts[1], aspectRatio: '9:16' }];
    assert.deepEqual(parseCreateBatchInput({ aspectRatio: '16:9', items }).items.map(i => i.aspectRatio), ['16:9', '9:16']);
    assert.equal(parseCreateBatchInput({ items }).items[0].aspectRatio, undefined);
    for (const aspectRatio of ['1:1', 'auto', null, 16, ['16:9']]) {
      assert.throws(() => parseCreateBatchInput({ items, aspectRatio }), /aspectRatio/);
      assert.throws(() => parseCreateBatchInput({ items: [{ script: scripts[0], aspectRatio }] }), /aspectRatio/);
    }
    const schedule = commerceSchedule(scripts[0])!;
    assert.equal(fitCommerceSchedule(schedule, wide, '16:9'), schedule);
    assert.equal(fitCommerceSchedule(schedule, wide, '9:16'), undefined);
    assert.equal(supportsDramaFrame({ ...wide, nativeOptions: {} }, '16:9'), false);
    assert.equal(supportsDramaFrame({ ...wide, nativeOptions: { ratios: ['16:9'], image_roles: ['first_frame'] } }, '16:9'), false);
  });

  it('overrides a portrait default on the AMR wire and keeps the cast and scene separate', async () => {
    const model: Model = { ...wide, nativeOptions: { ...wide.nativeOptions, ratios: { default: '9:16', values: ['9:16', '16:9'] } } };
    const inputs = ['cast', 'scene'].map(remoteAssetId => ({ remoteAssetId, role: 'reference' as const }));
    const parameters = { duration: 5, ratio: '16:9' };
    const resolved = resolveGenerationParameters(model, parameters, inputs);
    validateGenerationOptions(model, resolved, true);
    const payload = await buildAmrVideoSubmitPayload({
      input: { jobId: 'clip', modality: 'video', mode: 'text-to-video', modelId: model.modelId, prompt: 'Film', parameters, inputs },
      resolved, modelForValidation: model, hydrateVideoModel: async () => undefined,
    });
    assert.equal(payload.ratio, '16:9');
    assert.deepEqual(payload.images, inputs.map(input => ({ role: 'reference', asset_id: input.remoteAssetId })));
  });

  it('stops before Pilot if landscape eligibility disappears after enqueueing', async () => {
    const { queue, runner, catalog, calls, read } = harness();
    const response = await queue(scripts[0]);
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    catalog[1] = narrow;
    assert.equal((await queue(scripts[1])).status, 400);
    await runner.tickOnce();
    assert.equal((await read(runs[0].runId))?.status, 'failed');
    assert.deepEqual(calls, []);
  });

  for (const [i, script] of scripts.entries()) {
    it('preserves the canvas through approval, single-clip retry and cloning on planner ' + (i + 1), async () => {
      const { queue, post, runner, catalog, calls, read } = harness();
      const response = await queue(script);
      assert.equal(response.status, 201);
      const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
      const id = runs[0].runId;
      assert.equal(runs[0].input.aspectRatio, '16:9');
      await runner.tickOnce();
      await runner.tickOnce();
      const review = await read(id);
      assert.equal(review?.status, 'awaiting_confirmation', review?.errorMessage ?? undefined);
      assert.equal(Boolean(review?.state.plan?.templateId), i === 0);
      catalog[1] = narrow;
      assert.equal((await post('/' + id + '/confirm', {})).status, 400);
      assert.deepEqual(calls, ['plan', 'image']);
      catalog[1] = wide;
      assert.equal((await post('/' + id + '/confirm', {})).status, 200);
      await runner.tickOnce();
      await runner.tickOnce();
      const done = await read(id);
      assert.equal(done?.status, 'succeeded', done?.errorMessage ?? undefined);
      if (done?.state.plan && !done.state.plan.templateId) {
        const clipped: WorkflowAppRunRecord = {
          ...done, status: 'failed', currentStep: 'shots',
          state: { ...done.state, shots: [{ ...done.state.shots![0], status: 'failed', durationSec: 9 }] },
        };
        assert.equal(retryDramaSplits(clipped, narrow), undefined);
        assert.deepEqual(retryDramaSplits(clipped, wide), [{ index: 1, firstSec: 4 }]);
      }
      const retry = () => post('/' + id + '/shots/1/reroll', { videoModel: wide.id });
      catalog[1] = narrow;
      assert.equal((await retry()).status, 400);
      catalog[1] = wide;
      assert.equal((await retry()).status, 200);
      await runner.tickOnce();
      await runner.tickOnce();
      assert.deepEqual(calls, ['plan', 'image', 'video', 'finish', 'video', 'finish']);
      const clone = await post('/' + id + '/clone-variants', { count: 1 });
      assert.equal(clone.status, 201);
      const variants = await clone.json() as { runs: WorkflowAppRunRecord[] };
      assert.equal(variants.runs[0].input.aspectRatio, '16:9');
    });
  }

  it('renders landscape captions in both finishers and rejects an opposite-frame insert', async t => {
    const shots = [{ index: 1, durationSec: 2, dialogue: 'Hello!' }];
    const timeline = prepareDramaFinish({ shots, templateId: 'commerce-dialogue', aspectRatio: '16:9' }, [1]);
    assert.throws(() => validateDramaClips([{ width: 360, height: 640, durationSec: 2, hasAudio: true }], timeline), DramaClipAspectError);
    const filters = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' });
    if (!filters.stdout?.includes(' ass ') || spawnSync('ffprobe', ['-version']).status !== 0 ||
        spawnSync('python3', ['-I', '-B', '-c', 'import numpy']).status !== 0) {
      t.skip('requires FFmpeg, libass, ffprobe and NumPy');
      return;
    }
    const buffer = execFileSync('ffmpeg', [
      '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=640x360:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac',
      '-t', '2', '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
    ], { timeout: 15_000 });
    for (const templateId of ['commerce-dialogue/locked', undefined] as const) {
      const objects = new Map<string, Buffer>();
      const stitcher = createFfmpegWorkflowAppStitcher({
        async putObject(key, body) { assert.ok(Buffer.isBuffer(body)); objects.set(key, body); },
      });
      const result = await stitcher.stitchDramaAd({
        workspaceId: 'w', runId: 'landscape', srt: '', clips: [{ index: 1, buffer }],
        finish: { aspectRatio: '16:9', templateId, shots },
      });
      assert.match(result.alignedSrt!, /Hello/);
      const frame = execFileSync('ffmpeg', [
        '-loglevel', 'error', '-i', 'pipe:0', '-ss', '1', '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1',
      ], { input: objects.get(result.finalStorageKey)!, timeout: 15_000 });
      assert.equal(frame.length, 640 * 360);
      assert.ok(frame.subarray(640 * 300, 640 * 339).some(byte => byte > 180));
      assert.ok(frame.subarray(0, 640 * 260).every(byte => byte < 12));
    }
  });
});
