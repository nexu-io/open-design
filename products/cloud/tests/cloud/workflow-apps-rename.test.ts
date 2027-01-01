import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { workflowAppsApiPath, type WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { WORKFLOW_APP_LIMITS } from '../../src/services/workflow-apps-store.ts';
import { makeAuth, mountTestApp } from './workflow-apps-fixtures.ts';

async function setup() {
  const owner = makeAuth();
  const { app, store, runner, media } = mountTestApp({
    defaultAuth: owner, pollsBeforeComplete: 0,
    authByHeader: {
      viewer: makeAuth({ role: 'viewer' }),
      reader: makeAuth({ scopes: ['assets:read'] }),
      editor: makeAuth({ role: 'editor', scopes: ['assets:write'] }),
      teammate: makeAuth({ userId: randomUUID() }),
      other: makeAuth({ workspaceId: randomUUID() }),
    },
  });
  runner.nudge = () => {};
  const path = workflowAppsApiPath('/drama-ad/runs');
  const result = await app.request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'First cut', mode: 'confirm_turnaround', script: '(1) 5s\nHost: Thanks for coming!',
    }),
  });
  assert.equal(result.status, 201);
  const { runs } = await result.json() as { runs: WorkflowAppRunRecord[] };
  const runId = runs[0].runId;
  const snapshot = async () => structuredClone((await store.getRunWithActor(owner.workspaceId, runId))!);
  const rename = (title: unknown, actor = 'editor', headers: Record<string, string> = {}) =>
    app.request(path + '/' + runId + '/rename', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-actor': actor, ...headers },
      body: JSON.stringify({ title }),
    });
  return { rename, snapshot, runner, media, store, owner, runId };
}

describe('Drama task display names', () => {
  it('requires the creator in the right workspace with write permission and a matching active session', async () => {
    const { rename, snapshot, media, owner } = await setup();
    const before = await snapshot();
    for (const actor of ['teammate', 'other']) assert.equal((await rename('Changed', actor)).status, 404);
    for (const actor of ['reader', 'viewer']) assert.equal((await rename('Changed', actor)).status, 403);
    const headers = {
      'x-studio-draft-state': 'owned', 'x-studio-draft-user-id': owner.userId, 'x-studio-draft-workspace-id': owner.workspaceId,
    };
    for (const field of ['x-studio-draft-user-id', 'x-studio-draft-workspace-id']) {
      assert.equal((await rename('Changed', 'editor', { ...headers, [field]: randomUUID() })).status, 409);
    }
    for (const title of [null, 30, {}, '  ', 'x'.repeat(WORKFLOW_APP_LIMITS.maxTitleChars + 1)]) {
      assert.equal((await rename(title)).status, 400);
    }
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(media.submittedRequestIds, []);
  });

  it('keeps the source, checkpoint, outputs, receipts, spend and timestamps intact without generation rights', async () => {
    const { rename, snapshot, runner, media } = await setup();
    await runner.tickOnce();
    await runner.tickOnce();
    const before = await snapshot();
    assert.equal(before.run.status, 'awaiting_confirmation');
    assert.ok(before.run.state.outputs.turnaround);
    const jobs = [...media.submittedRequestIds];
    const response = await rename('  Final cut  ');
    assert.equal(response.status, 200);
    const { run } = await response.json() as { run: WorkflowAppRunRecord };
    assert.equal(run.title, 'Final cut');
    assert.equal(run.input.title, 'First cut');
    assert.deepEqual(await snapshot(), { ...before, run: { ...before.run, title: 'Final cut' } });
    assert.equal(await runner.tickOnce(), false);
    assert.deepEqual(media.submittedRequestIds, jobs);
  });

  it('does not interrupt an active worker or lose the new display name when it saves progress', async () => {
    const { rename, snapshot, store, owner, runId } = await setup();
    const workerId = randomUUID();
    const claimed = await store.claimNextRunnableRun(workerId);
    assert.equal(claimed?.run.runId, runId);
    const before = await snapshot();
    assert.equal((await rename('Version two')).status, 200);
    assert.deepEqual(await snapshot(), { ...before, run: { ...before.run, title: 'Version two' } });
    assert.ok(await store.updateRunProgress(owner.workspaceId, runId, {
      expectedLeaseOwner: workerId, releaseLease: true, status: 'succeeded',
    }));
    const completed = await snapshot();
    assert.equal(completed.run.title, 'Version two');
    assert.equal((await rename('Archived')).status, 200);
    assert.deepEqual(await snapshot(), { ...completed, run: { ...completed.run, title: 'Archived' } });
  });
});
