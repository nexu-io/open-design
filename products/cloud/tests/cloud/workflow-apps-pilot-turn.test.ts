import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPilotWorkflowAppLlmPort, WorkflowAppLeaseLostError } from '../../src/services/workflow-app-llm.ts';
import { runStoryboardTurn } from '../../src/services/workflow-app-pilot-turn.ts';
import { DEFAULT_DRAMA_AD_CONFIG } from '../../src/services/workflow-app-runner-helpers.ts';
import { WorkflowAppRunner, buildActorSnapshotFromAuth, buildInitialWorkflowRunState } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';

const actor: AuthContext = {
  userId: 'u', workspaceId: 'w', workspaceType: 'personal', role: 'owner', authMode: 'oidc',
  scopes: ['media:generate'], authMethod: 'session_cookie', entry: 'web',
};

function fixture() {
  const counts = { submissions: 0, polls: 0, history: 0, cancellations: 0, heartbeats: 0 };
  const turn: Parameters<typeof runStoryboardTurn>[0] = {
    requestId: 'plan_123',
    pollInitialMs: 1,
    pollMaxMs: 1,
    async onHeartbeat() { counts.heartbeats++; return true; },
    async submit() { counts.submissions++; },
    async status() { counts.polls++; return { state: 'completed' }; },
    async history() { counts.history++; return { items: [{ type: 'assistant', text: 'ready' }] }; },
    async cancel() { counts.cancellations++; },
  };
  return { counts, turn };
}

test('a lost Pilot receipt and delayed history recover through reads of the same input without another charge', async () => {
  let posts = 0, polls = 0, history = 0, revocations = 0;
  const planner = createPilotWorkflowAppLlmPort({
    config: { PILOT_URLS: 'https://pilot.test', OPENDESIGN_API_URL: 'https://amr.test' },
    amrPilotAuth: {
      async resolveIdentity() { return { actor: 'user', workspace: 'workspace' }; },
      async issuePilotGrant(identity) {
        return { ...identity, id: 'grant', token: 'test-grant', expires: new Date(Date.now() + 600_000).toISOString() };
      },
      async revokePilotGrant() { revocations++; },
    },
    pollInitialMs: 1,
    pollMaxMs: 1,
    fetchImpl: async (url, init) => {
      const path = String(url).slice('https://pilot.test'.length);
      if (path === '/v1/models') return Response.json({ models: [{ provider: 'test', id: 'planner' }] });
      if (path === '/v1/sessions') return Response.json({ sessionId: 's1' });
      if (path === '/v1/sessions/s1/inputs') {
        posts++;
        assert.equal(init?.method, 'POST');
        assert.equal(JSON.parse(String(init?.body)).requestId, 'plan_123_t');
        throw new TypeError('connection closed after dispatch');
      }
      assert.equal(init?.method, 'GET');
      if (path === '/v1/sessions/s1/inputs?requestId=plan_123_t') {
        polls++;
        if (polls === 1) return new Response(null, { status: 404 });
        if (polls === 2) return Response.json({ state: 'unknown' });
        if (polls === 3) return Response.json({ state: 'processing' });
        return Response.json({ state: 'completed', requestId: 'plan_123_t' });
      }
      assert.equal(path, '/v1/sessions/s1/history?limit=50');
      history++;
      if (history === 1) return new Response(null, { status: 503 });
      if (history === 2) return Response.json({ items: [{ type: 'user', text: 'Original' }] });
      const text = JSON.stringify({ title: 'Restored', cast: 'Team', beats: [{ action: 'Wave' }] });
      return Response.json({ items: [{ type: 'assistant', text }] });
    },
  });
  assert.ok(planner);
  const plan = await planner.planDramaAd({
    title: 'Example', script: 'A team waves goodbye.', requestId: 'plan_123', config: DEFAULT_DRAMA_AD_CONFIG,
    actor,
  });
  assert.equal(plan.title, 'Restored');
  assert.deepEqual([posts, polls, history, revocations], [1, 4, 3, 1]);
});

test('starting work late in the queue preserves a separate processing window and renews the lease', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const { counts, turn } = fixture();
  turn.status = async () => {
    counts.polls++;
    now += 40_000;
    return { state: ['queued', 'processing', 'processing', 'completed'][counts.polls - 1] };
  };
  assert.equal(await runStoryboardTurn(turn), 'ready');
  assert.equal(counts.heartbeats, 5);
  assert.equal(counts.submissions, 1);
  assert.equal(counts.cancellations, 0);
});

test('repeated processing and stale queued states cannot extend the running deadline', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const { counts, turn } = fixture();
  turn.status = async timeout => {
    counts.polls++;
    assert.ok(timeout > 0 && timeout <= 8000);
    now += 61_000;
    return { state: counts.polls === 2 ? 'queued' : 'processing' };
  };
  await assert.rejects(runStoryboardTurn(turn), /timed out waiting for LLM response/);
  assert.equal(counts.polls, 4);
  assert.equal(counts.cancellations, 1);
});

test('a stalled queue stops without another submission and honors the caller deadline', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const { counts, turn } = fixture();
  turn.timeoutMs = 450;
  turn.status = async timeout => {
    assert.equal(timeout, 450);
    now += 451;
    return { state: 'queued' };
  };
  await assert.rejects(runStoryboardTurn(turn), /timed out in the LLM queue/);
  assert.equal(counts.submissions, 1);
  assert.equal(counts.cancellations, 1);
  assert.equal(counts.history, 0);
});

test('lease loss during recovery cancels only a still pending turn', async () => {
  for (const state of ['processing', 'completed']) {
    const { counts, turn } = fixture();
    turn.heartbeatIntervalMs = 0;
    turn.onHeartbeat = async () => counts.heartbeats++ < 2;
    turn.status = async () => ({ state });
    await assert.rejects(runStoryboardTurn(turn), WorkflowAppLeaseLostError);
    assert.equal(counts.cancellations, state === 'processing' ? 1 : 0);
    assert.equal(counts.history, 0);
  }
});

test('definitive rejection never replays an input or fetches unrelated history', async () => {
  const { counts, turn } = fixture();
  turn.submit = async () => {
    counts.submissions++;
    throw Object.assign(new Error('Payment required'), { status: 402 });
  };
  await assert.rejects(runStoryboardTurn(turn), /Payment required/);
  assert.equal(counts.submissions, 1);
  assert.equal(counts.polls + counts.history + counts.cancellations, 0);
});

test('a completed turn with missing history has bounded recovery and never resubmits or cancels', async () => {
  const { counts, turn } = fixture();
  turn.history = async () => { counts.history++; return { items: [] }; };
  await assert.rejects(runStoryboardTurn(turn), /result is not available yet/);
  assert.ok(counts.history > 1 && counts.history <= 6);
  assert.equal(counts.polls, 1);
  assert.equal(counts.submissions, 1);
  assert.equal(counts.cancellations, 0);
});

test('a plan is visible while Pilot is working and a late failure cannot overwrite cancellation or a new lease', async () => {
  for (const outcome of ['timeout', 'cancel', 'handover']) {
    const store = createMemoryWorkflowAppsStore();
    const app = (await store.getApp('drama-ad', actor.workspaceId))!;
    const [run] = await store.createRuns(actor, [{
      batchId: 'planning', appSlug: app.slug, title: 'Example', mode: 'auto',
      input: { title: 'Example', script: 'A customer at the counter.' },
      state: buildInitialWorkflowRunState(app, 'auto'), actorSnapshot: buildActorSnapshotFromAuth(actor),
    }]);
    const read = () => store.getRun(actor, app.slug, run.runId);
    let during: Awaited<ReturnType<typeof read>> | undefined;
    let handover = false;
    const runner = new WorkflowAppRunner({
      store, workerId: 'first',
      llm: {
        async planDramaAd() {
          during = await read();
          if (outcome === 'cancel') await store.cancelRun(actor, app.slug, run.runId);
          if (outcome === 'handover') {
            await store.updateRunProgress(actor.workspaceId, run.runId, { expectedLeaseOwner: 'first', releaseLease: true });
            handover = Boolean(await store.claimNextRunnableRun('next'));
          }
          throw new Error('Planning timed out');
        },
      },
      mediaJobs: {
        async submitGeneration() { throw new Error('Unexpected media job'); },
        async getJob() { throw new Error('Unexpected poll'); },
        async cancelJob() { return {}; },
      },
    });
    await runner.tickOnce();
    assert.equal(during?.status, 'running');
    assert.equal(during?.currentStep, 'plan');
    const step = during.state.steps.find(item => item.id === 'plan');
    assert.equal(step?.status, 'running');
    assert.ok(step.startedAt);
    const after = await read();
    if (outcome === 'timeout') {
      assert.equal(after?.status, 'failed');
      assert.equal(after.currentStep, 'plan');
      const failed = after.state.steps.find(item => item.id === 'plan');
      assert.equal(failed?.status, 'failed');
      assert.equal(failed.startedAt, step.startedAt);
      assert.equal(failed.error, 'Planning timed out');
    } else if (outcome === 'handover') {
      assert.equal(handover, true);
      assert.equal(after?.status, 'running');
      assert.equal(after.state.steps.find(item => item.id === 'plan')?.status, 'running');
    } else {
      assert.equal(after?.status, 'cancelled');
    }
  }
});
