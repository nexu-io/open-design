import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import type { Model } from '../../shared/gateway.ts';
import { DramaClipAspectError } from '../../src/services/workflow-app-stitcher.ts';
import { commercePlanner } from '../../src/services/workflow-app-drama-template.ts';
import type { WorkflowAppLlmPort } from '../../src/services/workflow-app-runner-helpers.ts';
import { retryDramaSplits } from '../../shared/drama-ad-video.ts';
import { failedClipKeys, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { compileDramaAdPlanFallback, WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';

const auth: AuthContext = {
  userId: randomUUID(), workspaceId: randomUUID(), workspaceType: 'personal', role: 'owner',
  scopes: ['assets:read', 'assets:write', 'media:generate'], authMode: 'dev', authMethod: 'session_cookie', entry: 'web',
};
const productReference = { assetId: randomUUID(), versionId: randomUUID() };
const image: Model = {
  id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', label: 'Seedream', provider: 'opendesign',
  modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true,
};
const video: Model = {
  id: 'opendesign:magi-2', modelId: 'magi-2', label: 'Magi 2', provider: 'opendesign',
  modality: 'video', source: 'live', mode: 'text-to-video', maxInputImages: 2,
  nativeOptions: { durations: [4, 5, 6, 7, 8, 9, 10], ratios: ['9:16'] },
};
const script = { title: 'Bag', script: '(1) 4s\nHost: Try this!\n(2) 4s\nGuest: So crispy!', imageModel: image.id, videoModel: video.id };
const item = { ...script, productReference };

function setup(failFirstBatch = false, llm?: WorkflowAppLlmPort) {
  const store = createMemoryWorkflowAppsStore();
  const settings = {
    invalidFootage: false, actor: auth, models: [image, video], available: true,
    metadata: { modality: 'image', mimeType: 'image/jpeg', sizeBytes: 1024 },
  };
  const paidPlans: boolean[] = [];
  const jobs: Array<{ modality: unknown; prompt: string; references: unknown; output: typeof productReference }> = [];
  const runner = new WorkflowAppRunner({
    store,
    async listModels() { return settings.models; },
    async resolveProducts(actor, refs) {
      if (actor.userId !== auth.userId || actor.workspaceId !== auth.workspaceId) {
        throw new CloudError('FORBIDDEN', 'Private product photo', { status: 403 });
      }
      if (!settings.available) return [];
      return refs.map(ref => ({ ...ref, ...settings.metadata }));
    },
    llm: llm ?? {
      async planDramaAd(input) {
        paidPlans.push(Boolean(input.hasProductReference));
        return compileDramaAdPlanFallback(input);
      },
    },
    mediaJobs: {
      async submitGeneration(_actor, input) {
        const output = { assetId: randomUUID(), versionId: randomUUID() };
        jobs.push({ modality: input.modality, prompt: String(input.prompt), references: input.references, output });
        if (failFirstBatch && input.modality === 'video' && jobs.length <= 6 && jobs.length !== 4) {
          return { job: { id: randomUUID(), state: 'failed', error: 'test outage' } };
        }
        return { job: { id: randomUUID(), state: 'completed', ...output } };
      },
      async getJob() { throw new Error('No pending jobs'); },
      async cancelJob() { return {}; },
    },
    readAssetBytes: async () => Buffer.from('clip'),
    stitcher: {
      async stitchDramaAd() {
        if (settings.invalidFootage) throw new DramaClipAspectError([2], '9:16');
        return { cleanStorageKey: 'clean.mp4', cleanBytes: 4, finalStorageKey: 'final.mp4', finalBytes: 4, usedFfmpeg: true };
      },
    },
  });
  // Drive one persisted stage at a time, so access can change between stages.
  runner.nudge = () => {};
  const routes = createWorkflowAppRoutes({ store, runner, getAuth: () => settings.actor });
  const post = (path = '', body: unknown = { mode: 'confirm_turnaround', items: [item] }) =>
    routes.request('/drama-ad/runs' + path, {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    });
  async function create() {
    const created = await post();
    assert.equal(created.status, 201);
    const { runs } = await created.json() as { runs: WorkflowAppRunRecord[] };
    assert.deepEqual(runs[0].input.productReference, productReference);
    return runs[0].runId;
  }
  const read = (runId: string) => store.getRun(auth, 'drama-ad', runId);
  return { routes, post, create, read, store, runner, jobs, paidPlans, settings };
}

describe('Pinned scene images', () => {
  const sceneReference = { assetId: randomUUID(), versionId: randomUUID() };

  it('requires a verified paid action and returns the pinned library image without starting a batch', async () => {
    const { routes, settings, jobs, paidPlans } = setup();
    const order = { requestId: randomUUID(), confirmed: true, description: 'A rainy shop entrance',
      aspectRatio: '16:9', imageModel: image.id, script: 'dialogue to ignore' };
    const generate = (body: unknown) => routes.request('/drama-ad/scene', {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    });
    for (const change of [{ requestId: '' }, { confirmed: false }, { confirmed: 'yes' }, { imageModel: video.id },
      { aspectRatio: '4:3' }, { description: ' ' , script: '' }]) {
      assert.equal((await generate({ ...order, ...change })).status, 400);
    }
    settings.actor = { ...auth, scopes: ['assets:write', 'assets:read'] };
    assert.equal((await generate(order)).status, 403);
    settings.actor = auth;
    assert.equal(jobs.length, 0);
    const result = await generate(order);
    assert.equal(result.status, 202);
    const data = await result.json() as { state: string; reference: typeof sceneReference };
    assert.equal(data.state, 'ready');
    assert.deepEqual(data.reference, jobs[0].output);
    assert.match(jobs[0].prompt, /16:9/);
    assert.match(jobs[0].prompt, /rainy shop entrance/);
    assert.doesNotMatch(jobs[0].prompt, /dialogue to ignore/);
    assert.deepEqual(jobs.map(j => j.modality), ['image']);
    assert.equal(paidPlans.length, 0);
  });

  it('checks access and reference counts before any billable work, including on a model switch', async () => {
    const { post, settings, runner, jobs, paidPlans } = setup();
    assert.equal((await post('', { items: [script], sceneReference })).status, 400);
    assert.equal((await post('', { items: [{ ...script, sceneReference: 'file:///local' }] })).status, 400);
    assert.equal((await post('', { items: [script, { ...item, sceneReference }] })).status, 400);
    settings.available = false;
    assert.equal((await post('', { items: [{ ...script, sceneReference }] })).status, 404);
    assert.equal(await runner.tickOnce(), false);
    assert.equal(paidPlans.length, 0);
    settings.available = true;
    const response = await post('', { items: [{ ...script, sceneReference }] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    await runner.tickOnce();
    await runner.tickOnce();
    settings.models = [image, { ...video, maxInputImages: 1 }];
    assert.equal((await post('/' + runs[0].runId + '/confirm', {})).status, 400);
    assert.equal(jobs.length, 1);
  });

  it('uses the fixed scene and product in a landscape template, edited single retry and clone', async () => {
    const { post, runner, read, jobs, settings } = setup(false, {
      commerceDirector: true,
      async planDramaAd(input) {
        assert.equal(input.hasSceneReference, true);
        assert.equal(input.hasProductReference, true);
        const director = (await commercePlanner(input))!;
        assert.ok(JSON.parse(director.text).environment);
        return director.complete({ title: '雨天', characters: ['店员', '顾客'], cast: '店员和顾客。',
          continuity: '门洞朝街，两人左右相对。', shots: [
            { name: '抬手', camera: '中景看向窗外。' }, { name: '接伞', camera: '柜台前近景。' },
          ] }, director.model);
      },
    });
    settings.models = [image, { ...video, nativeOptions: { ...video.nativeOptions, ratios: ['16:9', '9:16'], image_roles: ['reference'] } }];
    const source = '(1) 5s\n店员：要不要借一把伞？\n(2) 5s\n顾客：那就谢谢了。';
    const start = await post('', { mode: 'auto', items: [{ ...item, script: source, aspectRatio: '16:9', sceneReference }] });
    assert.equal(start.status, 201);
    const { runs } = await start.json() as { runs: WorkflowAppRunRecord[] };
    const path = '/' + runs[0].runId;
    for (let i = 0; i < 5; i++) await runner.tickOnce();
    const run = (await read(runs[0].runId))!;
    assert.equal(run.status, 'succeeded', run.errorMessage ?? undefined);
    assert.deepEqual(jobs[0].references, [productReference]);
    const shot = run.state.shots![1];
    const edit = { prompt: '镜头向右摇，拍屋檐上的水珠。', version: shot.version, slot: shot.slot,
      turnaroundVersion: run.state.turnaround!.version };
    assert.equal((await post(path + '/shots/2/reroll', { videoModel: video.id, shotEdit: edit })).status, 200);
    for (let i = 0; i < 3; i++) await runner.tickOnce();
    assert.equal(jobs.length, 4);
    for (const job of jobs.slice(1)) {
      assert.deepEqual(job.references, [{ ...jobs[0].output, role: 'reference' }, { ...sceneReference, role: 'reference' }]);
      assert.match(job.prompt, /16:9/);
      assert.match(job.prompt, /图2固定场景/);
    }
    assert.ok(jobs[3].prompt.includes(edit.prompt));
    assert.match(jobs[3].prompt, /那就谢谢了/);
    assert.doesNotMatch(jobs[3].prompt, /柜台前近景/);
    const clone = await post(path + '/clone-variants', { count: 1 });
    assert.equal(clone.status, 201);
    const copy = (await clone.json() as { runs: WorkflowAppRunRecord[] }).runs[0];
    assert.deepEqual(copy.input.sceneReference, sceneReference);
    assert.equal(copy.input.aspectRatio, '16:9');
  });

  it('keeps the scene at reference three on the general planner when a separate product is present', async () => {
    const { post, runner, settings, jobs } = setup();
    settings.models = [image, { ...video, maxInputImages: 3 }];
    assert.equal((await post('', { mode: 'auto', items: [{ ...item, sceneReference }] })).status, 201);
    for (let i = 0; i < 5; i++) await runner.tickOnce();
    assert.equal(jobs.length, 3);
    for (const job of jobs.slice(1)) {
      assert.deepEqual(job.references, [jobs[0].output, productReference, sceneReference].map(r => ({ ...r, role: 'reference' })));
      assert.match(job.prompt, /Image 3 is the fixed location/);
    }
  });
});

describe('Drama ad product photos', () => {
  it('prefers balanced retry cuts, falls back to 4+6 for sparse models and keeps supported clips whole', async () => {
    const { post, runner, read, settings, jobs } = setup(true);
    const original = [8, 10, 9, 10, 6].map((d, i) => `(${i + 1}) ${d}s\nHost: Show the bag.\nGuest: Pass it here!`).join('\n');
    const response = await post('', { mode: 'auto', items: [{ ...item, script: original, timingMode: 'original' }] });
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const id = runs[0].runId;
    for (let i = 0; i < 4; i++) await runner.tickOnce();
    const before = (await read(id))!;
    const model = (durations: number[]): Model => ({ ...video, id: 'opendesign:sparse', modelId: 'sparse',
      nativeOptions: { durations, ratios: ['9:16'] } });
    assert.equal(retryDramaSplits(before, model([4])), undefined);
    assert.deepEqual(retryDramaSplits(before, model([4, 6, 10])), [{ index: 1, firstSec: 4 }]);
    const balanced = retryDramaSplits(before, model([4, 5, 6]));
    assert.deepEqual(balanced?.map(s => s.firstSec), [4, 5, 5]);
    const sparse = model([6, 4]);
    settings.models.push(sparse);
    const path = '/' + id + '/shots/1/reroll';
    const payload = { videoModel: sparse.modelId, retryAllFailed: true, expectedFailedClips: failedClipKeys(before) };
    assert.equal((await post(path, { ...payload, retrySplits: balanced })).status, 409);
    assert.equal(jobs.length, 6);
    assert.equal((await post(path, { ...payload, retrySplits: retryDramaSplits(before, sparse) })).status, 200);
    for (let i = 0; i < 4; i++) await runner.tickOnce();
    const final = (await read(id))!;
    assert.equal(final.status, 'succeeded', final.errorMessage ?? undefined);
    assert.deepEqual(final.state.shots!.map(s => s.durationSec), [4, 4, 4, 6, 9, 4, 6, 6]);
    const words = (run: WorkflowAppRunRecord) => run.state.shots!.flatMap(s => s.lines?.map(line => line.text)).join('');
    assert.equal(words(final), words(before));
    assert.equal(jobs.length, 13);
  });

  it('retries only the missing part of a saved timeline as eight approved short clips, preserving the original third clip', async () => {
    const { post, runner, read, settings, jobs, paidPlans } = setup(true);
    const durations = [8, 10, 9, 9, 10];
    const original = durations.map((d, i) => `(${i + 1}) ${d}s\nHost: Show the bag.\nGuest: Pass it here!`).join('\n');
    const response = await post('', { mode: 'auto', items: [{ ...item, script: original, timingMode: 'original' }] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const id = runs[0].runId;
    for (let i = 0; i < 4; i++) await runner.tickOnce();
    const before = (await read(id))!;
    assert.equal(before.status, 'failed');
    assert.equal(jobs.length, 6);
    const prior = before.state.shots![2];
    assert.equal(prior.status, 'succeeded');
    const short: Model = { ...video, id: 'opendesign:short', modelId: 'short',
      nativeOptions: { durations: { values: [5, 4], default: 5 }, ratios: ['9:16'] } };
    settings.models.push(short);
    const path = '/' + id + '/shots/1/reroll';
    const retrySplits = retryDramaSplits(before, short);
    assert.deepEqual(retrySplits?.map(s => s.firstSec), [4, 5, 4, 5]);
    const payload = { videoModel: short.modelId, retryAllFailed: true, expectedFailedClips: failedClipKeys(before), retrySplits };
    assert.equal((await post(path, { ...payload, expectedFailedClips: undefined })).status, 400);
    assert.equal((await post(path, { ...payload, retrySplits: retrySplits!.slice(1) })).status, 409);
    assert.equal((await post(path, { ...payload, expectedFailedClips: ['stale'] })).status, 409);
    assert.equal((await post(path, payload)).status, 200);
    assert.equal((await post(path, payload)).status, 409);
    for (let i = 0; i < 4; i++) await runner.tickOnce();
    const final = (await read(id))!;
    assert.equal(final.status, 'succeeded', final.errorMessage ?? undefined);
    assert.deepEqual(final.state.shots!.map(s => s.durationSec), [4, 4, 5, 5, 9, 4, 5, 5, 5]);
    assert.equal(final.state.plan!.beats.length, 9);
    assert.deepEqual(final.state.shots![4], { ...prior, index: 5 });
    assert.equal(jobs.length, 14);
    assert.equal(paidPlans.length, 1);
    for (const job of jobs.slice(6)) assert.deepEqual(job.references, [
      { ...jobs[0].output, role: 'reference' }, { ...productReference, role: 'reference' },
    ]);
  });

  it('pins the product version through planning, both sheet versions, every clip, clip reroll and cloning', async () => {
    const { create, post, read, runner, jobs, paidPlans } = setup();
    const id = await create();
    await runner.tickOnce();
    await runner.tickOnce();
    assert.deepEqual(paidPlans, [true]);
    assert.equal((await read(id))?.status, 'awaiting_confirmation');
    assert.equal((await post('/' + id + '/reroll-cast', {})).status, 200);
    await runner.tickOnce();
    assert.deepEqual(jobs.map(j => [j.modality, j.references]), [
      ['image', [productReference]], ['image', [productReference]],
    ]);
    assert.equal((await post('/approve-batch', {})).status, 200);
    await runner.tickOnce();
    await runner.tickOnce();
    assert.equal((await read(id))?.status, 'succeeded');
    const refs = [{ ...jobs[1].output, role: 'reference' }, { ...productReference, role: 'reference' }];
    assert.deepEqual(jobs.slice(2).map(j => [j.modality, j.references]), [['video', refs], ['video', refs]]);
    const reroll = '/' + id + '/shots/1/reroll';
    assert.equal((await post(reroll, { videoModel: 'unsupported' })).status, 400);
    assert.equal((await post(reroll, { videoModel: video.id })).status, 200);
    await runner.tickOnce();
    await runner.tickOnce();
    assert.equal(jobs.length, 5);
    assert.deepEqual(jobs[4].references, refs);
    const clone = await post('/' + id + '/clone-variants', { count: 2 });
    assert.equal(clone.status, 201);
    const { runs } = await clone.json() as { runs: WorkflowAppRunRecord[] };
    assert.deepEqual(runs.map(r => r.input.productReference), [productReference, productReference]);
    for (const run of runs) {
      assert.equal(run.input.script, item.script);
      assert.equal(run.input.adaptationNote, undefined);
    }
  });

  it('isolates the product to its own script in a mixed batch', async () => {
    const { post, runner, jobs, paidPlans } = setup();
    const result = await post('', { items: [script, item], mode: 'confirm_turnaround' });
    assert.equal(result.status, 201);
    for (let i = 0; i < 4; i++) await runner.tickOnce();
    assert.deepEqual(paidPlans.sort(), [false, true]);
    assert.equal(jobs.length, 2);
    assert.deepEqual(jobs.filter(j => j.references).map(j => j.references), [[productReference]]);
  });

  it('rejects raw URLs, malformed IDs, unsupported metadata or missing read access before enqueueing any script', async () => {
    const { post, settings, runner } = setup();
    const url = 'https://example.invalid/photo.jpg';
    for (const bad of [url, null, [productReference], { assetId: url, versionId: randomUUID() },
      { ...productReference, url }, { assetId: randomUUID() }]) {
      assert.equal((await post('', { items: [script, { ...item, productReference: bad }] })).status, 400);
    }
    assert.equal((await post('', { items: [script], productReference })).status, 400);
    assert.equal((await post('', { title: 'No script', productReference })).status, 400);
    const meta = settings.metadata;
    for (const bad of [{ modality: 'video' }, { mimeType: 'image/svg+xml' }, { sizeBytes: 0 }, { sizeBytes: 10 * 1024 ** 2 + 1 }]) {
      settings.metadata = { ...meta, ...bad };
      assert.equal((await post('', { items: [script, item] })).status, 400);
    }
    settings.metadata = meta;
    settings.actor = { ...auth, scopes: ['assets:write', 'media:generate'] };
    assert.equal((await post()).status, 403);
    settings.actor = { ...auth, workspaceId: randomUUID() };
    assert.equal((await post()).status, 403);
    settings.actor = auth;
    settings.available = false;
    assert.equal((await post()).status, 404);
    assert.equal(await runner.tickOnce(), false);
  });

  it('requires one editing reference and two ordinary video references within the live model limits', async () => {
    const { post, settings, runner } = setup();
    for (const models of [
      [{ ...image, supportsImageReference: false }, video],
      [image, { ...video, maxInputImages: 1 }],
      [image, { ...video, nativeOptions: { image_roles: ['first_frame', 'last_frame'] } }],
      [image, { ...video, limits: { by_modality: { image: { max_file_bytes: 100 } } } }],
      [{ ...image, limits: { allowed_mime_types: ['image/png'] } }, video],
      [video],
    ]) {
      settings.models = models;
      assert.equal((await post()).status, 400);
    }
    settings.models = [];
    assert.equal((await post()).status, 503);
    assert.equal(await runner.tickOnce(), false);
    settings.models = [image, video];
    settings.metadata.sizeBytes = 10 * 1024 ** 2;
    for (const mimeType of ['image/png', 'image/webp']) {
      settings.metadata.mimeType = mimeType;
      assert.equal((await post()).status, 201);
    }
  });

  it('checks acting teammate access for both approval paths, rerolls and variants, and rechecks before spending', async () => {
    const { create, post, runner, read, settings, jobs } = setup();
    const id = await create();
    await runner.tickOnce();
    await runner.tickOnce();
    settings.actor = { ...auth, userId: randomUUID() };
    for (const path of ['/approve-batch', '/' + id + '/confirm', '/' + id + '/reroll-cast', '/' + id + '/clone-variants']) {
      assert.equal((await post(path, {})).status, 403);
    }
    assert.equal((await read(id))?.status, 'awaiting_confirmation');
    settings.actor = auth;
    assert.equal((await post('/' + id + '/confirm', {})).status, 200);
    settings.available = false;
    await runner.tickOnce();
    assert.equal((await read(id))?.status, 'failed');
    assert.equal(jobs.length, 1);
  });

  it('stops before the LLM if access is revoked after enqueueing', async () => {
    const { create, runner, read, paidPlans, settings, jobs } = setup();
    const id = await create();
    settings.available = false;
    await runner.tickOnce();
    assert.equal((await read(id))?.status, 'failed');
    assert.equal(paidPlans.length + jobs.length, 0);
  });
});

describe('Same-origin product photo staging', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR8kAAAAASUVORK5CYII=', 'base64');
  const maxBytes = 10 * 1024 * 1024;
  const name = '商品 1.png';
  const uploadId = randomUUID();
  const key = 'server/staging/' + uploadId;

  function fixture(actor: AuthContext | undefined, fail = false) {
    const { store, runner } = setup();
    const tickets: unknown[] = [];
    const writes: unknown[] = [];
    const aborted: string[] = [];
    const routes = createWorkflowAppRoutes({
      store, runner, getAuth: () => actor,
      assets: {
        async createUploadTicket(ctx, input) {
          assert.equal(ctx, actor);
          tickets.push(input);
          return {
            uploadId, ticketId: uploadId, purpose: 'library_asset', s3StagingKey: key,
            uploadUrl: 'https://storage.invalid/signed', method: 'PUT', headers: {}, expiresAt: '', maxBytes,
          };
        },
        async abortUploadTicket(ctx, id) {
          assert.equal(ctx, actor);
          aborted.push(id);
          return { uploadId: id, aborted: true };
        },
      },
      storage: {
        async getObjectBuffer() { throw new Error('No object reads expected'); },
        async putObject(target, bytes, type, size) {
          writes.push([target, bytes, type, size]);
          if (fail) throw new Error('private storage error at ' + target);
        },
      },
    });
    const upload = (body: BodyInit | null = new Uint8Array(png), headers: Record<string, string> = {}) =>
      routes.request('/drama-ad/product-photo', {
        method: 'POST', body,
        headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent(name), ...headers },
      });
    return { upload, tickets, writes, aborted };
  }

  it('creates a fresh server-owned ticket and exposes only its confirmation IDs to an editor', async () => {
    const { upload, tickets, writes, aborted } = fixture({ ...auth, role: 'editor', scopes: ['assets:write'] });
    const res = await upload(undefined, { 'x-request-id': 'untrusted', 'x-s3-key': 'untrusted' });
    assert.equal(res.status, 201);
    const data = await res.json() as { requestId: string };
    assert.match(data.requestId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(data, { uploadId, requestId: data.requestId });
    assert.deepEqual(tickets, [{
      purpose: 'library_asset', filename: name, mimeType: 'image/png', expectedModality: 'image',
      sizeBytes: png.length, requestId: data.requestId,
    }]);
    assert.deepEqual(writes, [[key, png, 'image/png', png.length]]);
    assert.deepEqual(aborted, []);
  });

  it('requires a signed-in editor with asset write scope', async () => {
    assert.equal((await fixture(undefined).upload()).status, 401);
    assert.equal((await fixture({ ...auth, role: 'viewer' }).upload()).status, 403);
    assert.equal((await fixture({ ...auth, scopes: ['assets:read'] }).upload()).status, 403);
  });

  it('rejects mismatched bytes, unsafe filenames and oversized bodies before issuing a ticket', async () => {
    const { upload, tickets, writes } = fixture(auth);
    assert.equal((await upload(null)).status, 400);
    assert.equal((await upload(undefined, { 'content-type': 'image/jpeg' })).status, 400);
    assert.equal((await upload(undefined, { 'content-type': 'image/svg+xml' })).status, 415);
    assert.equal((await upload('https://storage.invalid/private')).status, 400);
    for (const filename of ['', '%zz', '..%2Funsafe.png']) {
      assert.equal((await upload(undefined, { 'x-file-name': filename })).status, 400);
    }
    assert.equal((await upload(undefined, { 'content-length': String(maxBytes + 1) })).status, 413);
    const bytes = new Uint8Array(maxBytes + 1);
    bytes.set(png);
    assert.equal((await upload(bytes)).status, 413);
    assert.equal((await upload(bytes, { 'content-length': '8' })).status, 413);
    assert.equal(tickets.length + writes.length, 0);
    assert.equal((await upload(bytes.subarray(0, maxBytes))).status, 201);
  });

  it('aborts the ticket and keeps storage details private on a failed write', async () => {
    const { upload, aborted } = fixture(auth, true);
    const res = await upload();
    assert.equal(res.status, 503);
    assert.deepEqual(aborted, [uploadId]);
    assert.ok(!(await res.text()).includes(key));
  });
});

// Independent source fixture from commerce-dialogue/example.txt.
const originalSample = `
女孩：哎你干啥！我刚买的！

外星人：给你升级一下地球补给。春小胖山药片。

女孩：你一个外星人还懂山药片？

外星人：我研究过。你们地球人吃到这个表情都一样。

外星人：确认了眼睛变大。嘴角上扬。手开始抓第一片。

女孩：山药片裹得是真厚。
外星人：咸里带一点回甜。

外星人：整根山药切出来的，每一片都裹得实在。山药是实的，片是脆的。一口下去先酥后香，越嚼越香真上头。

画外女孩：这山药片是脆的，压下去咔嚓响。掰开才知道里头是实的。山药给足，芝麻提味。酥香、清甜，越嚼越香。

女孩：越嚼越香是真的。行了，知道你懂了，多少钱？
外星人：39块9。

外星人：五种口味，一袋380克。五种口味三斤多。89块9全给你。

女孩：你干嘛？
外星人：带回母星继续研究。
`.trim();

describe('Original commerce-dialogue template in the Studio runner', () => {
  const dialogue = [
    '店主：你看看我今天准备的新茶，刚从茶园送来的，打开就能闻到清香。',
    '客人：我平时喜欢喝得淡些，这款怎么泡，才能保留新鲜的味道呢？',
    '店主：茶叶铺满杯底就行，水不要太烫，等几分钟，叶子就慢慢展开了。',
    '客人：果然很清香，那我就给家人带两份吧。', '店主：好，我帮你装好。',
  ].join('\n');
  const shortModel = { ...video, nativeOptions: { durations: [5, 4], ratios: ['9:16'] } };
  const adapted = { ...script, script: dialogue, timingMode: 'smart', adaptedDurationsSec: [5, 5, 5, 5] };

  it('checks clip estimates against the resolved timing mode when clients omit it', async () => {
    const { post, store, settings } = setup();
    settings.models = [image, shortModel];
    const untimed = { ...script, script: dialogue, adaptedDurationsSec: adapted.adaptedDurationsSec };
    const timed = { ...script, adaptedDurationsSec: [4, 4] };
    for (const invalid of [timed, { ...timed, timingMode: 'original' }, { ...untimed, timingMode: 'invalid' }]) {
      assert.equal((await post('', { items: [untimed, invalid] })).status, 400);
    }
    assert.deepEqual(await store.listRuns(auth, 'drama-ad'), []);
    const response = await post('', { items: [untimed, script] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    assert.deepEqual(runs.map(run => run.input.timingMode), ['smart', 'original']);
    assert.deepEqual(runs[0].input.adaptedDurationsSec, untimed.adaptedDurationsSec);
    assert.equal(runs[1].input.adaptedDurationsSec, undefined);
  });

  it('replays the approved smart timing through the director, image review, video and stitching', async () => {
    const { post, runner, jobs, read, settings } = setup(false, {
      commerceDirector: true,
      async planDramaAd(input) {
        assert.equal(input.script, dialogue);
        assert.deepEqual(input.commerce!.timeline.shots.map(s => s.durationSec), adapted.adaptedDurationsSec);
        const planner = (await commercePlanner(input))!;
        return planner.complete({
          title: '试茶', characters: ['店主', '客人'], cast: '店主和客人三视图', continuity: '店主和客人在茶桌前。', keywords: [],
          shots: input.commerce!.timeline.shots.map(() => ({ name: '泡茶', camera: '看着茶杯。' })),
        }, planner.model);
      },
    });
    settings.models = [image, shortModel];
    const response = await post('', { mode: 'confirm_turnaround', items: [adapted] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const id = runs[0].runId;
    for (let i = 0; i < 3; i++) await runner.tickOnce();
    const waiting = (await read(id))!;
    assert.equal(waiting.status, 'awaiting_confirmation', waiting.errorMessage ?? undefined);
    assert.deepEqual(waiting.state.plan?.durationChoicesSec, [4, 5]);
    assert.equal(jobs.length, 1);
    settings.models = [image, video];
    assert.equal((await post('/' + id + '/confirm', {})).status, 200);
    for (let i = 0; i < 12; i++) await runner.tickOnce();
    const saved = (await read(id))!;
    assert.equal(saved.status, 'succeeded', saved.errorMessage ?? undefined);
    assert.equal(jobs.filter(j => j.modality === 'video').length, adapted.adaptedDurationsSec.length);
    assert.deepEqual(saved.state.shots?.map(s => s.durationSec), adapted.adaptedDurationsSec);
  });

  it('honors an explicit switch from timed Chinese sections to the quoted smart cap', async () => {
    const { post, runner, jobs, read, settings } = setup(false, {
      commerceDirector: true,
      async planDramaAd(input) {
        const planner = (await commercePlanner(input))!;
        return planner.complete({
          title: '约电影', characters: ['李明'], cast: '李明三视图', continuity: '李明在车站。', keywords: [],
          shots: input.commerce!.timeline.shots.map(() => ({ name: '致电', camera: '跟拍。' })),
        }, planner.model);
      },
    });
    settings.models = [image, shortModel];
    const text = '(1) 9s\n李明：我和老周好久没见过面了，你什么时候有时间，我请你们去看电影吧！';
    const input = { ...adapted, script: text, adaptedDurationsSec: [4, 4] };
    const response = await post('', { mode: 'confirm_turnaround', items: [input] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    for (let i = 0; i < 3; i++) await runner.tickOnce();
    const waiting = (await read(runs[0].runId))!;
    assert.equal(waiting.status, 'awaiting_confirmation', waiting.errorMessage ?? undefined);
    assert.equal(waiting.state.plan?.maxClipSec, 5);
    assert.deepEqual(waiting.state.shots?.map(s => s.durationSec), [4, 4]);
    assert.equal(jobs.length, 1);
  });

  it('stops before Pilot if the model tier would add an unquoted generic shot', async () => {
    const { post, runner, jobs, read, settings } = setup(false, {
      commerceDirector: true, async planDramaAd() { assert.fail('unexpected planning'); },
    });
    settings.models = [image, shortModel];
    const text = 'Alice: The train will leave in three minutes, so grab the last bags now, and run to platform four. I have both tickets in my backpack.\nBob: Wait. I left a bag at the station.';
    const response = await post('', { items: [{ ...adapted, script: text, adaptedDurationsSec: [7, 6] }] });
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    await runner.tickOnce();
    assert.match((await read(runs[0].runId))?.errorMessage ?? '', /estimate changed/);
    assert.equal(jobs.length, 0);
  });

  it('rejects invalid or stale clip estimates before any paid planner or media call', async () => {
    const { post, runner, jobs, read, settings } = setup(false, {
      commerceDirector: true, async planDramaAd() { assert.fail('unexpected planning'); },
    });
    settings.models = [image, shortModel];
    for (const patch of [{ adaptedDurationsSec: [5.5] }, { adaptedDurationsSec: [] },
      { adaptedDurationsSec: Array(13).fill(5) }, { timingMode: 'original' }, { script: '(1) 9s\n店主：请喝茶。', timingMode: 'original' }]) {
      assert.equal((await post('', { items: [{ ...adapted, ...patch }] })).status, 400);
    }
    const response = await post('', { items: [{ ...adapted, adaptedDurationsSec: Array(8).fill(5) }] });
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    await runner.tickOnce();
    assert.match((await read(runs[0].runId))?.errorMessage ?? '', /estimate changed/);
    assert.equal(jobs.length, 0);
  });

  it('submits the saved per-shot delivery guide even when Pilot omits it and a single clip is retried', async () => {
    const { post, runner, jobs, read } = setup(false, {
      commerceDirector: true,
      async planDramaAd(input) {
        const planner = (await commercePlanner(input))!;
        return planner.complete({
          title: '试用', characters: ['店主'], cast: '店主三视图', continuity: '店主站在柜台后。', keywords: [],
          shots: [{ name: '展示', camera: '举起杯子。' }, { name: '说明', camera: '按下杯盖。' }],
        }, planner.model);
      },
    });
    const text = '(1) 5s\n店主：这个杯子好用，\n(2) 7s\n店主：按下这个开关，就能单手打开，喝完再按一下就能关上。';
    const response = await post('', { mode: 'auto', items: [{ ...item, script: text }] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const id = runs[0].runId;
    for (let i = 0; i < 4; i++) await runner.tickOnce();
    const saved = (await read(id))!;
    assert.equal(saved.status, 'succeeded', saved.errorMessage ?? undefined);
    assert.match(jobs[1].prompt, /下段接着说/);
    assert.match(jobs[2].prompt, /承接上段.*分组连读/);
    assert.equal(jobs[2].prompt.split('按下这个开关').length, 2);
    assert.equal((await post('/' + id + '/shots/2/reroll', { videoModel: video.id })).status, 200);
    await runner.tickOnce();
    await runner.tickOnce();
    assert.equal(jobs.length, 4);
    assert.equal(jobs[3].prompt, jobs[2].prompt);
  });

  it('directs the example through one normal planner request and uses the returned cast and camera directions', async () => {
    const source = originalSample.replace(/\n+/g, '\n');
    const durations = [8, 10, 9, 9, 10];
    const shots = durations.map((_, i) => ({ name: `镜头${i + 1}`, camera: `第${i + 1}镜，露台上的动作近景。` }));
    let plans = 0;
    const { post, runner, read, jobs } = setup(false, {
      commerceDirector: true,
      async planDramaAd(input) {
        plans++;
        assert.equal(input.script, source);
        assert.equal(input.hasProductReference, true);
        assert.equal(input.commerce?.templateId, 'commerce-dialogue/feed');
        const planner = (await commercePlanner(input))!;
        const payload = JSON.parse(planner.text);
        assert.equal(payload.source, source);
        assert.equal(payload.direction, '');
        assert.deepEqual(payload.scenes.map((scene: { duration: number }) => scene.duration), durations);
        return planner.complete({
          title: '露台试吃', characters: ['女孩', '外星人'], cast: '短发女孩与银衣外星人三视图。',
          continuity: '露台日光，女孩在左，外星人在右。', shots, keywords: ['39块9', '89块9'],
        }, planner.model);
      },
    });
    const response = await post('', { mode: 'auto', items: [{ ...item, script: source }] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    for (let i = 0; i < 5; i++) await runner.tickOnce();
    const run = (await read(runs[0].runId))!;
    assert.equal(run.status, 'succeeded', run.errorMessage ?? undefined);
    assert.equal(plans, 1);
    const plan = run.state.plan!;
    assert.equal(plan.templateId, 'commerce-dialogue/feed');
    assert.deepEqual(plan.beats.map(b => b.durationSec), durations);
    assert.equal(plan.beats.flatMap(b => b.lines!).map(l => l.text).join(''),
      source.split('\n').map(turn => turn.split('：')[1]).join(''));
    assert.equal(jobs.length, shots.length + 1);
    assert.equal(jobs[0].modality, 'image');
    assert.match(jobs[0].prompt, /短发女孩与银衣外星人/);
    assert.deepEqual(jobs[0].references, [productReference]);
    for (const [i, job] of jobs.slice(1).entries()) {
      assert.equal(job.modality, 'video');
      assert.deepEqual(job.references, [{ ...jobs[0].output, role: 'reference' }]);
      assert.ok(job.prompt.includes(shots[i].camera));
      assert.ok(job.prompt.includes(plan.continuityNote!));
      assert.doesNotMatch(job.prompt, /图2|胡桃木|橙色发夹/);
    }
  });

  it('never splits the example into extra billable clips on a short-only model without an approved estimate', async () => {
    let plans = 0;
    const { post, runner, read, settings, jobs } = setup(false, {
      commerceDirector: true,
      async planDramaAd() { plans++; assert.fail('Unexpected planner call'); },
    });
    settings.models = [image, shortModel];
    const response = await post('', { mode: 'auto', items: [{ ...item, script: originalSample }] });
    assert.equal(response.status, 201);
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    await runner.tickOnce();
    const run = (await read(runs[0].runId))!;
    assert.equal(run.status, 'failed');
    assert.match(run.errorMessage ?? '', /cannot render 8s clips/);
    assert.equal(plans, 0);
    assert.equal(jobs.length, 0);
    assert.equal(run.state.plan, undefined);
    assert.equal(retryDramaSplits(run, shortModel), undefined);
  });

  it('reopens only invalid footage, retains its original receipt and never charges a replacement automatically', async () => {
    const { post, runner, read, settings, jobs } = setup();
    settings.invalidFootage = true;
    const response = await post('', { mode: 'auto', items: [item] });
    const { runs } = await response.json() as { runs: WorkflowAppRunRecord[] };
    const id = runs[0].runId;
    for (let i = 0; i < 5; i++) await runner.tickOnce();
    const failed = (await read(id))!;
    assert.equal(failed.currentStep, 'shots');
    assert.equal(failed.status, 'failed');
    assert.equal(failed.state.shots![1].stage, 'invalid_output');
    assert.match(failed.errorMessage ?? '', /Clip 02.*9:16/);
    assert.ok(failed.state.shots![1].mediaJobId);
    assert.equal(failed.state.shots![0].status, 'succeeded');
    assert.equal(jobs.length, 3);
    settings.invalidFootage = false;
    assert.equal((await post('/' + id + '/shots/2/reroll', { videoModel: video.id })).status, 200);
    await runner.tickOnce();
    await runner.tickOnce();
    const final = (await read(id))!;
    assert.equal(final.status, 'succeeded', final.errorMessage ?? undefined);
    assert.deepEqual(final.state.shots![0], failed.state.shots![0]);
    assert.equal(jobs.length, 4);
  });
});
