import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import type { Model } from '../../shared/gateway.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { createFakeMediaJobs, makeAuth } from './workflow-apps-fixtures.ts';

const image: Model = {
  id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', provider: 'opendesign',
  label: 'Seedream', modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true,
};
const scene = '/drama-ad/scene';

function setup() {
  const store = createMemoryWorkflowAppsStore();
  const owner = makeAuth();
  const media = createFakeMediaJobs(2);
  const requestId = randomUUID();
  const reads: string[] = [];
  const state = { auth: owner as AuthContext | undefined, visible: true, deleted: false, modality: 'image' };
  const runner = new WorkflowAppRunner({
    store,
    mediaJobs: media.port,
    async listModels() { return [image]; },
    async resolveProducts(actor, refs) {
      assert.equal(actor.userId, owner.userId);
      return refs.map(ref => ({ ...ref, modality: 'image', mimeType: 'image/png', sizeBytes: 1234 }));
    },
  });
  const routes = createWorkflowAppRoutes({
    store, runner, getAuth: () => state.auth,
    async findSceneRequest(workspaceId, key) {
      reads.push(key);
      if (!state.visible || workspaceId !== owner.workspaceId) return;
      const job = [...media.jobsById.values()].find(row => row.requestId === key);
      if (!job) return;
      return {
        id: job.id, deletedAt: state.deleted ? new Date() : null, projectId: null,
        inputPayload: { modality: state.modality, ownerUserId: owner.userId },
      };
    },
  });
  const submit = () => routes.request(scene, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId, confirmed: true, description: 'A courtyard', script: '', aspectRatio: '16:9', imageModel: image.id,
    }),
  });
  const check = (id: string = requestId) => routes.request(scene + '/requests/' + id);
  return { routes, submit, check, state, media, reads, requestId };
}

it('recovers a lost scene response by the original request UUID without another submission', async t => {
  const { submit, check, routes, media, state, requestId } = setup();
  const admission = t.mock.method(media.port, 'submitGeneration');
  assert.equal((await submit()).status, 202); // Discard the response body, including its job ID.
  state.auth = makeAuth({ scopes: ['assets:read'] });
  state.visible = false;
  assert.deepEqual(await (await check()).json(), { state: 'unknown', jobId: '' });
  state.visible = true;
  const [job] = media.jobsById.values();
  assert.ok(job);
  const pending = await check();
  assert.match(pending.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(await pending.json(), { state: 'pending', jobId: job.id });
  const ready = await (await routes.request(scene + '/' + job.id)).json();
  assert.deepEqual(ready, {
    state: 'ready', jobId: job.id, reference: { assetId: job.assetId, versionId: job.versionId },
    mimeType: 'image/png', sizeBytes: 1234,
  });
  assert.deepEqual(await (await check()).json(), ready);
  assert.deepEqual(
    admission.mock.calls.map(({ arguments: [, input, context] }) => [input.requestId, input.modality, context?.workflowApp]),
    [['drama_scene_' + requestId, 'image', 'drama-ad']],
  );
});

it('rejects malformed or unauthorized scene lookups and hides other owners and unrelated media', async () => {
  const { submit, check, media, state, reads, requestId } = setup();
  assert.equal((await submit()).status, 202);
  assert.equal((await check('drama_scene_' + requestId)).status, 400);
  state.auth = undefined;
  assert.equal((await check()).status, 401);
  state.auth = makeAuth({ scopes: ['assets:write'] });
  assert.equal((await check()).status, 403);
  assert.deepEqual(reads, []);
  const unknown = { state: 'unknown', jobId: '' };
  for (const actor of [makeAuth({ workspaceId: randomUUID() }), makeAuth({ userId: randomUUID() })]) {
    state.auth = actor;
    assert.deepEqual(await (await check()).json(), unknown);
  }
  state.auth = makeAuth();
  assert.deepEqual(await (await check(randomUUID())).json(), unknown);
  state.modality = 'video';
  assert.deepEqual(await (await check()).json(), unknown);
  state.modality = 'image';
  state.deleted = true;
  assert.deepEqual(await (await check()).json(), unknown);
  assert.deepEqual(media.submittedRequestIds, ['drama_scene_' + requestId]);
});
