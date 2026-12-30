import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { commerceSchedule } from '../../shared/drama-ad-template.ts';
import type { Model } from '../../shared/gateway.ts';
import { DRAMA_VISUAL_LIMITS, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { compileDramaAdVideoPrompt } from '../../src/services/workflow-app-drama-director.ts';
import { commercePlanner } from '../../src/services/workflow-app-drama-template.ts';
import {
  dramaImagePrompt, dramaImageReferences, validateDramaImageReferences,
} from '../../src/services/workflow-app-drama-references.ts';
import { DEFAULT_DRAMA_AD_CONFIG as config, type WorkflowAppLlmPlanInput } from '../../src/services/workflow-app-runner-helpers.ts';
import { compileDramaAdPlanFallback, WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { createFakeMediaJobs, makeAuth } from './workflow-apps-fixtures.ts';

const image: Model = {
  id: 'opendesign:still', modelId: 'still', label: 'Still', provider: 'opendesign', modality: 'image', source: 'live',
  mode: 'text-to-image', supportsImageReference: true, maxInputImages: 3,
};
const video: Model = {
  id: 'opendesign:movie', modelId: 'movie', label: 'Movie', provider: 'opendesign', modality: 'video', source: 'live',
  mode: 'text-to-video', maxInputImages: 2, nativeOptions: { durations: [5], ratios: ['9:16'] },
};
const ref = () => ({ assetId: randomUUID(), versionId: randomUUID() });
const [actorPhoto, setting, product, revision, prior] = [ref(), ref(), ref(), ref(), ref()];
const metadata = { modality: 'image', sizeBytes: 128, mimeType: 'image/png' };
const script = { title: 'Workshop', script: '(1) 5s\nHost: Thanks for coming!', imageModel: image.id, videoModel: video.id };
const visualRequirements = '人物参考图 1，场景参考图 2。木门要在窗户左边。';
const visual = { visualRequirements, visualReferences: [actorPhoto, setting] };
const item = { ...script, ...visual };

function setup() {
  const media = createFakeMediaJobs(0);
  const store = createMemoryWorkflowAppsStore();
  const plans: WorkflowAppLlmPlanInput[] = [];
  const settings = { auth: makeAuth(), models: [image, video], missing: '', lastImage: metadata };
  const runner = new WorkflowAppRunner({
    store,
    mediaJobs: media.port,
    llm: { async planDramaAd(input) {
      plans.push(input);
      return { ...compileDramaAdPlanFallback(input),
        scenePrompt: '修理铺的空景，木门在窗户左边，侧光照亮青砖。', sceneReferenceIndices: [2] };
    } },
    async listModels() { return settings.models; },
    async resolveProducts(actor, refs) {
      assert.equal(actor.userId, settings.auth.userId);
      assert.equal(actor.workspaceId, settings.auth.workspaceId);
      return refs.filter(r => r.versionId !== settings.missing).map(r => ({
        ...r, ...(r.versionId === setting.versionId ? settings.lastImage : metadata),
      })).reverse();
    },
  });
  runner.nudge = () => {};
  const routes = createWorkflowAppRoutes({ store, runner, getAuth: () => settings.auth });
  const submit = (body: unknown, path = '/drama-ad/runs') => routes.request(path, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  return { media, submit, settings, plans, runner, store };
}

describe('Visual requirements and ordered input photos', () => {
  it('rejects cross-script leakage, non-drama workflows, raw URLs and invalid image versions before creating runs', async () => {
    const { media, submit, runner, plans } = setup();
    for (const bad of [
      { visualReferences: [setting], visualReferenceTargets: ['scene'] },
      { visualReferences: [setting], visualReferenceTargets: ['cast'] },
      { visualReferences: [setting], visualReferenceTargets: [] },
      { visualReferences: [setting], visualReferenceTargets: 'scene' },
      { visualReferenceTargets: ['turnaround'] },
      { visualRequirements: {} }, { visualRequirements: 'x'.repeat(DRAMA_VISUAL_LIMITS.maxRequirementChars + 1) },
      { visualReferences: null }, { visualReferences: 'file:///test.png' }, { visualReferences: [actorPhoto, null] },
      { visualReferences: [actorPhoto, { ...actorPhoto, assetId: actorPhoto.assetId.toUpperCase() }] },
      { visualReferences: [{ ...actorPhoto, url: 'https://example.invalid/image.png' }] },
      { visualReferences: Array.from({ length: DRAMA_VISUAL_LIMITS.maxReferences + 1 }, ref) },
    ]) {
      assert.equal((await submit({ items: [script, { ...script, ...bad }] })).status, 400);
    }
    assert.equal((await submit({ ...visual, items: [script] })).status, 400);
    assert.equal((await submit({ visualReferenceTargets: ['scene'], items: [script] })).status, 400);
    assert.equal((await submit({ ...visual, title: 'No source' })).status, 400);
    assert.equal((await submit({ ...script, visualRequirements }, '/christmas-avatar/runs')).status, 400);
    assert.equal((await submit({ ...script, visualReferences: [actorPhoto] }, '/christmas-avatar/runs')).status, 400);
    assert.equal(await runner.tickOnce(), false);
    assert.deepEqual(plans, []);
    assert.deepEqual(media.submittedRequestIds, []);
  });

  it('honors explicit assignments without written notes, even if the planner picks the wrong image', async () => {
    const { media, submit, runner, settings, store, plans } = setup();
    settings.models = [{ ...image, maxInputImages: 1 }, video];
    const body = { ...script, generateScene: true, mode: 'confirm_turnaround', visualReferences: [setting, actorPhoto] };
    for (const target of ['scene', 'turnaround']) {
      assert.equal((await submit({ ...body, visualReferenceTargets: [target, target] })).status, 400);
    }
    assert.equal(plans.length, 0);
    const visualReferenceTargets = ['scene', 'turnaround'];
    const res = await submit({ ...body, visualReferenceTargets });
    assert.equal(res.status, 201);
    const { runs } = await res.json() as { runs: WorkflowAppRunRecord[] };
    await runner.tickOnce();
    await runner.tickOnce();
    const run = await store.getRun(settings.auth, 'drama-ad', runs[0].runId);
    assert.deepEqual(plans[0].visualReferenceTargets, visualReferenceTargets);
    assert.deepEqual(run?.state.plan?.sceneReferenceIndices, [1]);
    const jobs = [...media.jobsById.values()];
    assert.equal(jobs.length, 2);
    const scene = jobs.find(job => job.requestId.includes('_scene_'))!;
    const cast = jobs.find(job => job !== scene)!;
    assert.deepEqual(scene.references, [setting]);
    assert.deepEqual(cast.references, [actorPhoto]);
    assert.match(scene.prompt, /图1 = 画面要求中的参考图1/);
    assert.match(cast.prompt, /图1 = 画面要求中的参考图2|Image 1 = .*2/);
  });

  it('checks every pinned photo, the additional product slot and future scene slot before a paid plan', async () => {
    const { media, submit, settings, runner, plans } = setup();
    settings.auth = makeAuth({ scopes: ['assets:write', 'media:generate'] });
    assert.equal((await submit(item)).status, 403);
    settings.auth = makeAuth();
    settings.missing = setting.versionId;
    assert.equal((await submit({ items: [script, item] })).status, 404);
    settings.missing = '';
    settings.lastImage = { ...metadata, mimeType: 'image/svg+xml' };
    assert.equal((await submit(item)).status, 400);
    settings.lastImage = { ...metadata, sizeBytes: 550 };
    settings.models = [{ ...image, limits: { by_modality: { image: { max_file_bytes: 500 } } } }, video];
    assert.equal((await submit(item)).status, 400);
    settings.models = [{ ...image, maxInputImages: 2 }, video];
    assert.equal((await submit({ ...item, productReference: product })).status, 400);
    settings.models = [image, { ...video, maxInputImages: 1 }];
    assert.equal((await submit({ ...item, generateScene: true })).status, 400);
    assert.equal(await runner.tickOnce(), false);
    assert.deepEqual(plans, []);
    assert.deepEqual(media.submittedRequestIds, []);
  });

  it('pins upload order, preserves the product slot and keeps visual notes out of the dialogue and captions', async () => {
    const { media, submit, runner, plans, store, settings } = setup();
    const response = await submit({ ...item, productReference: product, mode: 'confirm_turnaround' });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    assert.deepEqual(runs[0].input.visualReferences, [actorPhoto, setting]);
    assert.equal(runs[0].input.visualRequirements, visualRequirements);
    await runner.tickOnce();
    await runner.tickOnce();
    assert.equal(plans[0].script, script.script);
    assert.equal(plans[0].visualRequirements, visualRequirements);
    assert.equal(plans[0].visualReferenceCount, 2);
    const run = await store.getRun(settings.auth, 'drama-ad', runs[0].runId);
    const captions = run!.state.plan!.srt.split('\n').filter(line => line && !/^\d/.test(line));
    assert.equal(captions.join(' '), 'Thanks for coming!');
    assert.doesNotMatch(run!.state.plan!.srt, /木门|参考图/);
    const plan = run!.state.plan!;
    const shot = { ...plan.beats[0], visualPrompt: '白天，在左侧门前，平视中景。' };
    const directed = compileDramaAdVideoPrompt({ script: script.script, plan: { ...plan, continuityNote: visualRequirements }, shot });
    assert.match(directed, /Spoken dialogue is clear, natural English/);
    assert.match(directed, /Thanks for coming!/);
    const jobs = [...media.jobsById.values()];
    assert.equal(jobs.length, 1);
    assert.deepEqual(jobs[0].references, [actorPhoto, setting, product]);
    assert.ok(jobs[0].prompt.includes(visualRequirements));
    assert.match(jobs[0].prompt, /图3为商品/);
  });

  it('rechecks access between planning and generation and never falls back to an unreferenced order', async () => {
    const { media, submit, runner, settings, plans } = setup();
    assert.equal((await submit(item)).status, 201);
    await runner.tickOnce();
    assert.equal(plans.length, 1);
    settings.missing = setting.versionId;
    await runner.tickOnce();
    assert.deepEqual(media.submittedRequestIds, []);
  });

  it('keeps products out of the generated location and validates the additional edit and source slots before payment', async () => {
    const { media, submit, runner, settings, store } = setup();
    const movie = { ...video, maxInputImages: 3 };
    settings.models = [image, movie];
    const response = await submit({ ...item, generateScene: true, productReference: product, mode: 'confirm_turnaround' });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const id = runs[0].runId;
    await runner.tickOnce();
    await runner.tickOnce();
    const jobs = [...media.jobsById.values()];
    assert.equal(jobs.length, 2);
    const scene = jobs.find(job => job.requestId.includes('_scene_'))!;
    assert.deepEqual(scene.references, [setting]);
    assert.match(scene.prompt, /修理铺的空景，木门在窗户左边/);
    assert.match(scene.prompt, /图1 = 画面要求中的参考图2/);
    assert.doesNotMatch(scene.prompt, /人物参考图|图3为商品|Host|Thanks for coming|Cast:|Scene context|Continuity:/);
    assert.deepEqual(jobs.find(job => job !== scene)!.references, [actorPhoto, setting, product]);

    const adjust = () => submit({
      action: 'regenerate', mode: 'adjust', confirmed: true, target: 'scene', version: 1,
      feedback: '把门换成附图1中的造型', references: [revision],
    }, '/drama-ad/runs/' + id + '/review-image');
    settings.models = [{ ...image, maxInputImages: 1 }, movie];
    assert.equal((await adjust()).status, 400);
    assert.equal((await store.getRun(settings.auth, 'drama-ad', id))!.status, 'awaiting_confirmation');
    assert.equal(media.submittedRequestIds.length, 2);
    settings.models = [{ ...image, maxInputImages: 2 }, movie];
    settings.missing = revision.versionId;
    assert.equal((await adjust()).status, 404);
    settings.missing = '';
    assert.equal((await adjust()).status, 200);
    await runner.tickOnce();
    assert.equal(media.submittedRequestIds.length, 3);
    const last = [...media.jobsById.values()].at(-1)!;
    assert.deepEqual(last.references, [revision, { assetId: scene.assetId, versionId: scene.versionId }]);
    assert.match(last.prompt, /图1 = 本次微调中的参考图1/);
    assert.match(last.prompt, /图2是待微调的原图/);
    assert.doesNotMatch(last.prompt, /木门要在窗户左边|Scene context/);
    assert.match(last.prompt, /把门换成附图1中的造型/);
  });

  it('applies visual instructions and actual references on standalone scene jobs without adding a product or video', async () => {
    const { media, submit, settings, plans } = setup();
    const order = { ...item, confirmed: true, requestId: randomUUID(), description: '一间修理铺', aspectRatio: '9:16' };
    const scene = () => submit(order, '/drama-ad/scene');
    assert.equal((await submit({ ...order, visualReferenceTargets: ['turnaround', 'scene'] }, '/drama-ad/scene')).status, 400);
    assert.equal(media.submittedRequestIds.length, 0);
    settings.missing = setting.versionId;
    assert.equal((await scene()).status, 404);
    settings.missing = '';
    settings.models = [{ ...image, maxInputImages: 1 }, video];
    assert.equal((await scene()).status, 400);
    settings.models = [image, video];
    assert.equal((await scene()).status, 202);
    const jobs = [...media.jobsById.values()];
    assert.equal(jobs.length, 1);
    assert.deepEqual(jobs[0].references, [actorPhoto, setting]);
    assert.match(jobs[0].prompt, /一间修理铺/);
    assert.match(jobs[0].prompt, /图2 = 画面要求/);
    assert.ok(jobs[0].prompt.includes(visualRequirements));
    assert.doesNotMatch(jobs[0].prompt, /Thanks for coming/);
    assert.deepEqual(plans, []);
  });

  it('separates image edits from original direction and checks the whole edited order including its source', async () => {
    const input = { ...item, productReference: product, visualReferences: [revision] };
    const refs = dramaImageReferences(input, 'turnaround', prior);
    assert.deepEqual(refs, [revision, product, prior]);
    assert.deepEqual(dramaImageReferences(input, 'scene', prior), [revision, prior]);
    const prompt = dramaImagePrompt('保持服装', input, 'turnaround', '按新图换帽子', prior, 'adjust');
    assert.match(prompt, /图1 = 本次微调中的参考图1/);
    assert.match(prompt, /图2为商品/);
    assert.match(prompt, /图3是待微调的原图/);
    assert.doesNotMatch(prompt, /保持服装|木门要在窗户左边/);
    assert.match(prompt, /换帽子.*\n.*保留原图/);
    const deps = { resolveProducts: async () => refs.map(r => ({ ...r, ...metadata })) };
    await assert.rejects(validateDramaImageReferences(deps, makeAuth(), { ...image, maxInputImages: 2 }, refs),
      /supports all the selected references/);
    await validateDramaImageReferences(deps, makeAuth(), { ...image, maxInputImages: 3 }, refs);
  });

  it('passes art direction to the template without modifying the original source, timings or dialogue', async () => {
    const source = '(1) 5s\n店员：欢迎来店里。';
    const args = { title: 'Welcome', script: source, config, requestId: 'test', commerce: commerceSchedule(source) };
    const plain = JSON.parse((await commercePlanner(args))!.text);
    const directed = JSON.parse((await commercePlanner({ ...args, visualRequirements, visualReferenceCount: 2 }))!.text);
    assert.equal(directed.artDirection.requirements, visualRequirements);
    assert.equal(directed.artDirection.referenceCount, 2);
    const visualReferenceTargets = ['scene', 'turnaround'] as const;
    const tagged = (await commercePlanner({ ...args, visualReferenceCount: 2, visualReferenceTargets }))!;
    assert.deepEqual(JSON.parse(tagged.text).artDirection.referenceTargets, visualReferenceTargets);
    assert.match(tagged.instructions, /artDirection\.referenceTargets/);
    assert.deepEqual(directed.scenes, plain.scenes);
    assert.equal(directed.source, source);
    assert.equal(directed.direction, plain.direction);
  });
});
