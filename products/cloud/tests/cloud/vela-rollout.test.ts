import assert from 'node:assert/strict';
import { it } from 'node:test';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import type { GatewaySubmitInput } from '../../src/services/model-gateway.ts';

const ctx = {
  workspaceId: 'local-workspace', externalWorkspaceId: 'amr-workspace',
  amrWorkspaceMemberId: 'member', amrWorkspaceRole: 'member', idempotencyKey: 'stable',
} as const;
const options = {
  apiUrl: 'https://amr.example.test', linkUrl: 'https://link.example.test', internalToken: 'fixture',
};
const input: GatewaySubmitInput = {
  jobId: 'test-job', modality: 'video', mode: 'text-to-video', modelId: 'video', prompt: 'sunrise',
  parameters: { duration: 8 }, inputs: [],
};

it('uses only authenticated AMR workspace decisions and pins submission across a rollback', async () => {
  const calls: string[] = [];
  let enabled = true;
  const gateway = new OpenDesignModelGateway({
    ...options,
    fetcher: async (url, init) => {
      if (init?.method === 'GET') {
        assert.equal(String(url), 'https://amr.example.test/api/v1/media/sdk-rollout');
        const headers = new Headers(init.headers);
        assert.equal(headers.get('x-workspace-team-id'), 'amr-workspace');
        assert.equal(headers.get('x-workspace-member-id'), 'member');
        assert.equal(headers.get('x-internal-token'), 'fixture');
        assert.equal(init.redirect, 'error');
        calls.push('decision');
        return Response.json({ enabled });
      }
      calls.push('legacy');
      return Response.json({ task_id: 'legacy' });
    },
    velaClient: () => ({
      async prepare(request) { calls.push('prepare'); return { ...request, rule_version: '1' }; },
      async submitPrepared() { calls.push('SDK'); return { taskId: 'sdk' }; },
    }),
  });
  const first = { ...ctx, mediaSdkEnabled: await gateway.resolveMediaSdk(ctx) };
  enabled = false;
  const next = { ...ctx, mediaSdkEnabled: await gateway.resolveMediaSdk(ctx) };
  assert.equal((await gateway.submitTask(first, input)).remoteTaskId, 'sdk');
  assert.equal((await gateway.submitTask(next, input)).remoteTaskId, 'legacy');
  assert.deepEqual(calls, ['decision', 'decision', 'prepare', 'SDK', 'legacy']);
});

it('reads only the selected product flag and defaults existing callers to Game', async () => {
  for (const [decision, game, design] of [
    [{ enabled: true }, true, false],
    [{ designEnabled: true }, false, true],
    [{ enabled: true, designEnabled: false }, true, false],
    [{ enabled: false, designEnabled: true }, false, true],
    [{ enabled: true, designEnabled: true }, true, true],
    [{ enabled: 'true', designEnabled: 1 }, false, false],
    [{ enabled: 1, designEnabled: 'true' }, false, false],
  ] as const) {
    const gateway = new OpenDesignModelGateway({ ...options, fetcher: async () => Response.json(decision) });
    assert.equal(await gateway.resolveMediaSdk(ctx), game);
    assert.equal(await gateway.resolveMediaSdk(ctx, 'game'), game);
    assert.equal(await gateway.resolveMediaSdk(ctx, 'design'), design);
  }
});

it('does not read rollout for unknown products or incomplete authenticated identities', async () => {
  let reads = 0;
  const gateway = new OpenDesignModelGateway({
    ...options, fetcher: async () => { reads++; return Response.json({ enabled: true, designEnabled: true }); },
  });
  // @ts-expect-error A runtime caller outside the contract must not inherit Game admission.
  assert.equal(await gateway.resolveMediaSdk(ctx, 'other'), false);
  assert.equal(await gateway.resolveMediaSdk({ ...ctx, externalWorkspaceId: ' ' }, 'design'), false);
  assert.equal(await gateway.resolveMediaSdk({ ...ctx, amrWorkspaceMemberId: null }, 'design'), false);
  assert.equal(await gateway.resolveMediaSdk({ ...ctx, amrWorkspaceRole: null }, 'game'), false);
  assert.equal(reads, 0);
});

it('keeps missing identity, unavailable decisions and malformed responses on the original path', async () => {
  for (const value of [Response.json({ enabled: 'true' }), Response.json({}), new Response(null, { status: 404 }), new Response(null, { status: 503 })]) {
    let reads = 0;
    const gateway = new OpenDesignModelGateway({ ...options, fetcher: async () => { reads++; return value.clone(); } });
    assert.equal(await gateway.resolveMediaSdk({ workspaceId: 'local' }), false);
    assert.equal(reads, 0);
    assert.equal(await gateway.resolveMediaSdk(ctx), false);
    assert.equal(await gateway.resolveMediaSdk(ctx, 'design'), false);
    assert.equal(reads, 2);
  }
});

it('never enables SDK just because a client is installed or a caller supplies a route parameter', async () => {
  const gateway = new OpenDesignModelGateway({
    ...options,
    velaClient: () => assert.fail('no trusted AMR decision'),
    fetcher: async () => Response.json({ task_id: 'legacy' }),
  });
  assert.equal((await gateway.submitTask(ctx, {
    ...input, parameters: { ...input.parameters, __velaRoute: 'sdk' },
  })).remoteTaskId, 'legacy');
});
