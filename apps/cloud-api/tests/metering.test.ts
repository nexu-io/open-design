import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDesignPilot } from '../src/auth/pilot.js';
import { createAmrAuthority } from '../src/auth/amr-authority.js';
import { createDesignMetering, type DesignMediaInput } from '../src/auth/metering.js';

const scope = { appUserId: 'app-a', workspaceId: 'team-b', workspaceMemberId: 'member-b', requestId: 'turn-b' };
const actor = {
  ...scope, authUserId: 'subject-a', workspaceType: 'team', role: 'member',
  membershipVersion: null, effectiveWriteAccess: 'writable',
} as const;
const grant = {
  actor: scope.appUserId, workspace: scope.workspaceId, id: 'grant-b',
  token: 'amr-grant-' + 'b'.repeat(43), expires: '2099-01-01T00:00:00Z',
};
const media: DesignMediaInput = { operation: 'image', payload: { prompt: 'Map', model: 'fixture' } };
const path = '/api/internal/pilot/authorizations';
const serviceToken = 's'.repeat(32);
const origin = 'https://amr.invalid';
const accepted = () => Response.json({ task_id: 'task-1', status: 'queued' }, { status: 202 });

function fixture(...responses: Array<Response | Error>) {
  const calls: Request[] = [];
  const api = createDesignMetering({
    origin, internalToken: 'internal', serviceToken,
    fetcher: async (url, init) => {
      calls.push(new Request(url, init));
      const result = responses.shift();
      if (result instanceof Error) throw result;
      if (!result) throw new Error('Unexpected request');
      return result;
    },
  });
  return { api, calls };
}

test('AMR grant uses canonical scope and only the strict issue, renew and revoke wire fields', async () => {
  const renewed = { id: grant.id, actor: grant.actor, workspace: grant.workspace, expires: '2099-02-01T00:00:00Z' };
  const { api, calls } = fixture(Response.json(grant, { status: 201 }), Response.json(renewed), new Response(null, { status: 204 }));
  const issued = await api.issuePilotGrant(scope);
  assert.deepEqual(issued, { ...grant, scope });
  assert.notEqual(issued.scope, scope);
  const extended = await api.renewPilotGrant(scope, issued);
  assert.deepEqual(extended, { ...issued, expires: renewed.expires });
  await api.revokePilotGrant(extended);
  assert.deepEqual(await Promise.all(calls.map(async r => [r.method, r.url, await r.json()])), [
    ['POST', origin + path, { actor: grant.actor, workspace: grant.workspace }],
    ['POST', origin + path + '/grant-b/renew', { actor: grant.actor }],
    ['DELETE', origin + path + '/grant-b', { actor: grant.actor }],
  ]);
  for (const r of calls) {
    assert.equal(r.headers.get('x-opengame-service-token'), serviceToken);
    assert.equal(r.headers.has('x-internal-token'), false);
    assert.equal(r.redirect, 'error');
  }
});

test('wrong or expired AMR replies never reach the worker and issuance is never blindly retried', async () => {
  for (const change of [{ actor: 'other' }, { workspace: 'personal' }, { expires: '2000-01-01T00:00:00Z' }, { token: 'bad' }]) {
    const { api, calls } = fixture(Response.json({ ...grant, ...change }, { status: 201 }), new Response(null, { status: 204 }));
    await assert.rejects(api.issuePilotGrant(scope), { code: 'SERVICE_UNAVAILABLE', retryable: false });
    assert.deepEqual(calls.map(c => c.method), ['POST', 'DELETE']);
  }
  const { api, calls } = fixture(new Error('private error'));
  await assert.rejects(api.issuePilotGrant(scope), { message: 'AMR request outcome unavailable', retryable: false });
  assert.equal(calls.length, 1);
});

test('renewal binds the original member and turn and verifies the renewed grant ID and scope', async () => {
  const issued = { ...grant, scope };
  const { api, calls } = fixture();
  for (const changed of [{ workspaceMemberId: 'rejoined' }, { requestId: 'other' }, { appUserId: 'other' }, { workspaceId: 'other' }]) {
    await assert.rejects(api.renewPilotGrant({ ...scope, ...changed }, issued), { code: 'WORKSPACE_FORBIDDEN' });
  }
  assert.equal(calls.length, 0);
  for (const changed of [{ id: 'other' }, { actor: 'other' }, { workspace: 'other' }]) {
    const client = fixture(Response.json({ ...grant, ...changed })).api;
    await assert.rejects(client.renewPilotGrant(scope, issued), { code: 'SERVICE_UNAVAILABLE' });
  }
});

test('media retries use identical payload and caller, with a single idempotency key and no Pilot credentials', async () => {
  for (const transient of [new Error('lost response'), new Response(null, { status: 503 })]) {
    const { api, calls } = fixture(transient, accepted());
    assert.deepEqual(await api.submitMedia(scope, actor, media, async () => scope), { scope, taskId: 'task-1', operation: 'image' });
    assert.equal(calls.length, 2);
    for (const r of calls) {
      assert.equal(r.method, 'POST');
      assert.equal(r.url, origin + '/api/v1/media/images/generations');
      assert.equal(r.redirect, 'error');
      assert.equal(r.headers.get('x-workspace-team-id'), scope.workspaceId);
      assert.equal(r.headers.get('x-vela-workspace-id'), scope.workspaceId);
      assert.equal(r.headers.get('x-workspace-member-id'), scope.workspaceMemberId);
      assert.equal(r.headers.get('x-workspace-role'), actor.role);
      assert.equal(r.headers.get('x-opendesign-user-id'), actor.authUserId);
      assert.equal(r.headers.get('idempotency-key'), scope.requestId);
      assert.equal(r.headers.get('x-internal-token'), 'internal');
      assert.equal(r.headers.has('authorization') || r.headers.has('x-opengame-service-token'), false);
      assert.equal(await r.text(), JSON.stringify(media.payload));
    }
  }
});

test('media only accepts a writable, matching membership and an unambiguous request', async () => {
  const { api, calls } = fixture();
  for (const changed of [{ appUserId: 'other' }, { workspaceId: 'other' }, { workspaceMemberId: 'other' },
    { effectiveWriteAccess: 'read_only' as const }]) {
    await assert.rejects(api.submitMedia(scope, { ...actor, ...changed }, media), { code: 'WORKSPACE_FORBIDDEN' });
  }
  for (const key of ['workspace_id', 'workspaceMemberId', 'user_id', 'requestId', 'idempotency_key']) {
    await assert.rejects(api.submitMedia(scope, actor, { ...media, payload: { [key]: 'other' } }), { code: 'INVALID_ARGUMENT' });
  }
  await assert.rejects(api.submitMedia({ ...scope, requestId: '' }, actor, media), { code: 'INVALID_ARGUMENT' });
  assert.equal(calls.length, 0);
});

test('funding refusal, conflicts, bad task receipts and cross-space replies never trigger a new generation', async () => {
  for (const [status, body, code, retryable] of [
    [402, {}, 'QUOTA_EXCEEDED', false],
    [403, {}, 'WORKSPACE_FORBIDDEN', false],
    [409, { error: 'idempotency_key_reused' }, 'CONFLICT', false],
    [409, { error: 'request_state_unknown' }, 'CONFLICT', false],
    [409, { error: 'request_in_progress' }, 'CONFLICT', true],
    [202, { task_id: 'task', status: 'failed' }, 'SERVICE_UNAVAILABLE', false],
    [202, { task_id: '../other', status: 'queued' }, 'SERVICE_UNAVAILABLE', false],
    [202, { task_id: 'task', status: 'queued', workspace_id: 'other' }, 'SERVICE_UNAVAILABLE', false],
  ] as const) {
    const { api, calls } = fixture(Response.json(body, { status }));
    await assert.rejects(api.submitMedia(scope, actor, media), { code, retryable });
    assert.equal(calls.length, 1);
  }
});

test('a lost response never causes a second send without fresh approval for the original scope', async () => {
  const { api, calls } = fixture(new Error('lost response'), accepted());
  await assert.rejects(api.submitMedia(scope, actor, media), { code: 'SERVICE_UNAVAILABLE', retryable: true });
  assert.equal(calls.length, 1);
  const changed = fixture(new Error('lost response'), accepted());
  await assert.rejects(changed.api.submitMedia(scope, actor, media, async () => ({
    ...scope, workspaceMemberId: 'new-membership',
  })), { code: 'WORKSPACE_FORBIDDEN' });
  assert.equal(changed.calls.length, 1);
});

test('the domain 5 handoff rechecks live AMR membership before replaying a lost media response', async () => {
  const credential = {
    ...actor, credentialKind: 'session' as const, credentialId: 'server-session', credentialRevision: 'v1', allows: () => true,
  };
  let submissions = 0;
  const fetcher: typeof fetch = async (url, init) => {
    const request = new Request(url, init);
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/api/internal/identity/subject-a') {
      assert.equal(searchParams.get('workspaceId'), scope.workspaceId);
      return Response.json({
        appUserId: actor.appUserId, authUserId: actor.authUserId, active: true, status: 'active',
        workspace: { ...actor, lifecycleState: 'active', workspaceMemberId: submissions ? 'replacement' : scope.workspaceMemberId },
      });
    }
    if (pathname === '/api/internal/billing/summary/app-a') {
      assert.equal(request.headers.get('x-workspace-member-id'), scope.workspaceMemberId);
      return Response.json({ ...scope, balanceUsd: '1' });
    }
    assert.equal(pathname, '/api/v1/media/images/generations');
    submissions++;
    return new Response(null, { status: 503 });
  };
  const config = { origin, internalToken: 'internal', serviceToken, fetcher };
  const pilot = createDesignPilot({
    authority: createAmrAuthority(config), metering: createDesignMetering(config),
    resolveCredential: async () => credential,
    resources: { async project() { return null; }, async commentAuthor() { return null; } },
  });
  const prepared = await pilot.prepare(credential, {
    workspaceId: scope.workspaceId, requestId: scope.requestId, action: 'media.generate', projectId: null,
  });
  await assert.rejects(pilot.media(prepared, media), { code: 'WORKSPACE_FORBIDDEN' });
  assert.equal(submissions, 1);
});

test('a media worker can use its existing CLOUD credential without access to Pilot grants', async () => {
  let calls = 0;
  const api = createDesignMetering({
    origin, internalToken: 'cloud', fetcher: async (_, init) => {
      calls++;
      assert.equal(new Headers(init?.headers).get('x-internal-token'), 'cloud');
      assert.equal(new Headers(init?.headers).has('x-opengame-service-token'), false);
      return accepted();
    },
  });
  await assert.rejects(api.issuePilotGrant(scope), { code: 'SERVICE_UNAVAILABLE' });
  assert.equal(calls, 0);
  assert.equal((await api.submitMedia(scope, actor, media)).taskId, 'task-1');
  assert.equal(calls, 1);
});
