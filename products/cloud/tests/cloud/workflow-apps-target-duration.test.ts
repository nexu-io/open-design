import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { commerceSchedule } from '../../shared/drama-ad-template.ts';
import { dramaDurationTarget } from '../../shared/drama-ad-target.ts';
import { planDramaScript } from '../../shared/drama-ad-timeline.ts';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { commercePlanner, confirmTemplateEstimate } from '../../src/services/workflow-app-drama-template.ts';
import { normalizeParsedDramaPlan } from '../../src/services/workflow-app-llm.ts';
import { WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { DEFAULT_DRAMA_AD_CONFIG } from '../../src/services/workflow-app-runner-helpers.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';

const video = (durations: number[]): Model => ({
  id: 'opendesign:video', modelId: 'video', label: 'Video', provider: 'opendesign',
  modality: 'video', source: 'live', mode: 'text-to-video', maxInputImages: 2,
  nativeOptions: { durations, ratios: ['9:16'] },
});
const image: Model = {
  id: 'opendesign:image', modelId: 'image', label: 'Image', provider: 'opendesign',
  modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true,
};
const short = video([5, 4]);
const long = video([4, 5, 6, 7, 8, 9, 10]);
const script = '(1) 9s\n店主（画外）：新茶今天送到，您看看这细嫩的叶子。\n(2) 9s\n客人：两份只要89块9吗？\n店主：是的，还是包邮的。';
const item = { title: 'Tea', script, targetDurationSec: 15, adaptedDurationsSec: [5, 5, 5],
  videoModel: short.id, imageModel: image.id };

it('quotes exact balanced durations from the current live catalog, with no implicit rounding or extra clips', () => {
  assert.deepEqual(dramaDurationTarget(45, short).durations, Array(9).fill(5));
  assert.deepEqual(dramaDurationTarget(45, long).durations, Array(5).fill(9));
  assert.deepEqual(dramaDurationTarget(27, long).durations, [9, 9, 9]);
  assert.deepEqual(dramaDurationTarget(120, long).durations, Array(12).fill(10));
  assert.deepEqual(dramaDurationTarget(61, short), { durations: [], issue: { suggestedSec: 60 } });
  assert.deepEqual(dramaDurationTarget(12, video([5, 10])), { durations: [], issue: { suggestedSec: 10 } });
  assert.equal(dramaDurationTarget(15, video([-1])).issue, 'unsupported');
  assert.equal(dramaDurationTarget(15, { ...short, nativeOptions: undefined }).issue, 'unsupported');
  for (const sec of [0, 3, 4.5, 121, NaN, Infinity]) assert.equal(dramaDurationTarget(sec, long).issue, 'range');
});

it('overrides authored timings without losing speech, prices or voice-over, and restores originals when cleared', () => {
  assert.deepEqual(planDramaScript(script).shots.map(s => s.durationSec), [9, 9]);
  const target = planDramaScript(script, 6, 'smart', undefined, [5, 5, 5]);
  assert.deepEqual(target.shots.map(s => s.durationSec), [5, 5, 5]);
  const lines = target.shots.flatMap(s => s.lines);
  assert.equal(lines.map(l => l.text).join(''), '新茶今天送到，您看看这细嫩的叶子。两份只要89块9吗？是的，还是包邮的。');
  assert.ok(lines.some(l => l.text.includes('89块9')));
  assert.equal(lines[0].offscreen, true);
  assert.ok(lines.every(l => l.startSec >= 0 && l.startSec < 5));
  assert.deepEqual(planDramaScript(script, 6, 'smart', undefined, [4]).warnings, ['dense']);
});

it('keeps all nine director beats in a free-form script and ignores wrong model timings and SRT', () => {
  const input = { title: 'Market', script: 'A busy market opens for business.',
    config: DEFAULT_DRAMA_AD_CONFIG, targetDurationsSec: Array(9).fill(5) };
  const beats = input.targetDurationsSec.map((_, i) => ({
    index: i + 1, durationSec: 9, camera: 'Wide shot', dialogue: 'Fresh tea!',
  }));
  const raw = { turnaroundPrompt: 'Market, no people', beats, srt: 'untrusted schedule' };
  const result = normalizeParsedDramaPlan(raw, input);
  assert.deepEqual(result.beats.map(b => b.durationSec), input.targetDurationsSec);
  assert.notEqual(result.srt, raw.srt);
  assert.throws(() => normalizeParsedDramaPlan({ ...raw, beats: beats.slice(1) }, input), /all 9 scheduled/);
  assert.throws(() => normalizeParsedDramaPlan({ ...raw, beats: [...beats].reverse() }, input), /out-of-order/);
  assert.throws(() => normalizeParsedDramaPlan({
    ...raw, beats: beats.map(b => ({ ...b, dialogue: 'Too many words for this scene. '.repeat(10) })),
  }, input), /cannot fit/);
});

it('reserves room for late free-form speech in a fixed slot and preserves feasible pauses', () => {
  const input = { title: 'Market', script: 'Market stalls open at dawn.',
    config: DEFAULT_DRAMA_AD_CONFIG, targetDurationsSec: [5] };
  const lines = [
    { speaker: 'Merchant', text: 'Good morning.', startSec: 0.1 },
    { speaker: 'Customer', text: 'Can I try your breakfast tea today?', offscreen: true, startSec: 4.95 },
  ];
  const plan = () => normalizeParsedDramaPlan({
    turnaroundPrompt: 'Market stalls', beats: [{ index: 1, camera: 'Wide', lines }],
  }, input);
  const result = plan();
  const beat = result.beats[0];
  assert.equal(beat.durationSec, 5);
  assert.deepEqual(beat.lines![0], lines[0]);
  const startSec = beat.lines![1].startSec;
  assert.ok(startSec > 1 && startSec < 3);
  assert.deepEqual(beat.lines![1], { ...lines[1], startSec });
  assert.match(result.srt, /breakfast[\s\S]*tea today/);
  assert.doesNotMatch(result.srt, /00:00:04,900/);
  lines[1].startSec = 2;
  assert.deepEqual(plan().beats[0].lines, lines);
});

function fixture() {
  const auth: AuthContext = {
    userId: randomUUID(), workspaceId: randomUUID(), workspaceType: 'personal', role: 'owner',
    scopes: ['assets:read', 'assets:write', 'media:generate'], authMode: 'dev', authMethod: 'session_cookie', entry: 'web',
  };
  const store = createMemoryWorkflowAppsStore();
  const settings = { model: short, plans: 0, jobs: [] as unknown[] };
  const runner = new WorkflowAppRunner({
    store,
    async listModels() { return [image, settings.model]; },
    llm: {
      commerceDirector: true,
      async planDramaAd(input) {
        settings.plans++;
        assert.equal(input.script, script);
        assert.deepEqual(input.targetDurationsSec, item.adaptedDurationsSec);
        const planner = (await commercePlanner(input))!;
        return planner.complete({
          title: '试茶', characters: ['店主', '客人'], cast: '店主和客人三视图', continuity: '店主和客人在茶桌前。', keywords: [],
          shots: input.commerce!.timeline.shots.map(() => ({ name: '泡茶', camera: '看着茶杯。' })),
        }, planner.model);
      },
    },
    mediaJobs: {
      async submitGeneration(_actor, input) {
        settings.jobs.push(input.modality === 'video' ? (input.parameters as { duration: number }).duration : 'image');
        return { job: { id: randomUUID(), state: 'completed', assetId: randomUUID(), versionId: randomUUID() } };
      },
      async getJob() { throw new Error('Unexpected pending job'); },
      async cancelJob() { return {}; },
    },
    readAssetBytes: async () => Buffer.from('clip'),
    stitcher: { async stitchDramaAd() {
      return { cleanStorageKey: 'clean.mp4', cleanBytes: 4, finalStorageKey: 'final.mp4', finalBytes: 4, usedFfmpeg: true };
    } },
  });
  runner.nudge = () => {};
  const routes = createWorkflowAppRoutes({ store, runner, getAuth: () => auth });
  const post = (items: unknown[]) => routes.request('/drama-ad/runs', {
    method: 'POST', body: JSON.stringify({ mode: 'auto', items }), headers: { 'content-type': 'application/json' },
  });
  const read = () => store.listRuns(auth, 'drama-ad');
  return { runner, post, settings, read };
}

it('rejects the whole batch before planning if a custom runtime, speed or quote is unsafe', async () => {
  const { post, settings, read } = fixture();
  for (const changes of [{ targetDurationSec: '15' }, { targetDurationSec: 12 }, { adaptedDurationsSec: undefined },
    { adaptedDurationsSec: [8, 7] }, { targetDurationSec: 4, adaptedDurationsSec: [4] }]) {
    assert.equal((await post([item, { ...item, ...changes }])).status, 400);
  }
  assert.deepEqual(await read(), []);
  assert.equal(settings.plans, 0);
  assert.deepEqual(settings.jobs, []);
});

it('requires an exact quote before expanding a feed ad beyond the former clip budget', async () => {
  const { post, settings, read } = fixture();
  settings.model = long;
  const order = { script: '旁白：' + '这里有一个随身携带的小物件。'.repeat(30), videoModel: long.id };
  const schedule = commerceSchedule(order.script)!;
  const quote = schedule.timeline.shots.map(s => s.durationSec);
  assert.ok(quote.length > DEFAULT_DRAMA_AD_CONFIG.shotCount);
  const config = { ...DEFAULT_DRAMA_AD_CONFIG, videoModel: long.modelId };
  const blocked = await post([{ title: 'One', script: '店主：请进来看看。' }, order]);
  assert.equal(blocked.status, 400);
  assert.match(await blocked.text(), /estimate changed/i);
  assert.deepEqual(await read(), []);
  // Jobs already queued by an old client also reach this guard before Pilot.
  assert.throws(() => confirmTemplateEstimate(schedule, [long], config), /estimate changed/i);
  assert.throws(() => confirmTemplateEstimate(schedule, [long], config, quote.slice(1)), /estimate changed/i);
  assert.equal(confirmTemplateEstimate(schedule, [long], config, quote), schedule);
  assert.equal((await post([{ ...order, adaptedDurationsSec: quote }])).status, 201);
  assert.deepEqual((await read())[0].input.adaptedDurationsSec, quote);
  assert.equal(settings.plans, 0);
  assert.deepEqual(settings.jobs, []);
});

it('rejects a changed catalog after enqueue before running the director or ordering media', async () => {
  const { post, runner, settings, read } = fixture();
  assert.equal((await post([item])).status, 201);
  settings.model = long;
  await runner.tickOnce();
  const [run] = await read();
  assert.equal(run.status, 'failed');
  assert.match(run.errorMessage ?? '', /estimate changed/i);
  assert.equal(settings.plans, 0);
  assert.deepEqual(settings.jobs, []);
});

it('uses the approved target through the packaged director, persistent worker stages, media parameters and stitching', async () => {
  const { post, runner, settings, read } = fixture();
  const response = await post([item]);
  assert.equal(response.status, 201);
  const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
  assert.equal(runs[0].input.targetDurationSec, 15);
  assert.equal(runs[0].input.timingMode, 'smart');
  for (let i = 0; i < 10; i++) await runner.tickOnce();
  const [run] = await read();
  assert.equal(run.status, 'succeeded', run.errorMessage ?? undefined);
  assert.deepEqual(run.state.shots?.map(s => s.durationSec), [5, 5, 5]);
  assert.equal(settings.plans, 1);
  assert.deepEqual(settings.jobs, ['image', 5, 5, 5]);
});
