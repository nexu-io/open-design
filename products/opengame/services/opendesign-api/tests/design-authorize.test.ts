import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAmrAuthority } from '../src/auth/amr-authority.js';
import {
  createDesignAuthorize, DesignAccessError, withAccessErrors, type DesignPrincipal, type DesignResources,
} from '../src/auth/design-authorize.js';
import type { AmrWorkspaceRole, DesignAccessRequest, DesignAuthContext } from '../src/auth/design-auth-context.js';

const principal: DesignPrincipal = {
  authUserId: 'signed-in', appUserId: 'actor', workspaceId: 'team', allows: () => true,
};
const team: DesignAuthContext = {
  appUserId: 'actor', workspaceId: 'team', workspaceMemberId: 'tm', workspaceType: 'team',
  role: 'member', effectiveWriteAccess: 'writable', membershipVersion: null,
};
const personal: DesignAuthContext = {
  ...team, workspaceId: 'personal', workspaceMemberId: 'pm', workspaceType: 'personal', role: 'owner',
};
const resources: DesignResources = {
  async project(_, id) {
    if (id === 'missing') return null;
    return {
      ownerMemberId: id === 'mine' || id === 'archived' ? 'tm' : 'peer',
      visibility: id === 'private' ? 'private' : 'team',
      mode: id === 'archived' ? 'archived' : 'editable',
    };
  },
  async commentAuthor(_ws, _project, id) { return id === 'mine' ? 'tm' : 'peer'; },
  async memberRole(_, id) { return id === 'user' ? 'member' : 'owner'; },
};
function setup(role: AmrWorkspaceRole = 'member') {
  const source = { ...team, role };
  const destination = { ...personal };
  const calls: Request[] = [];
  const state = { status: 200, summary: { balanceUsd: '0' } as unknown, wrongUser: false };
  const amr = createAmrAuthority({
    origin: 'https://amr.invalid', internalToken: 'test-only',
    fetcher: async (input, init) => {
      const req = new Request(input, init);
      calls.push(req);
      const url = new URL(req.url);
      if (url.pathname === '/api/internal/identity/signed-in') {
        const workspace = url.searchParams.get('workspaceId') === 'personal' ? destination : source;
        return Response.json({
          active: true, status: 'active', authUserId: 'signed-in', appUserId: state.wrongUser ? 'other' : 'actor',
          workspace: { lifecycleState: 'active', ...workspace },
        });
      }
      assert.equal(url.pathname, '/api/internal/billing/summary/actor');
      return Response.json(state.summary, { status: state.status });
    },
  });
  const authorize = createDesignAuthorize(principal, amr, resources);
  return { source, destination, state, calls, amr, authorize };
}

const start = { action: 'pilot.start', workspaceId: 'team', projectId: 'mine', requestId: 'turn-1' } as const;
const reject = (promise: Promise<unknown>, code: DesignAccessError['code']) =>
  assert.rejects(promise, error => error instanceof DesignAccessError && error.code === code && !error.applied);

test('preflight pins user, workspace, member and request across retries without imposing a local balance threshold', async () => {
  const { authorize, calls, source } = setup();
  const grant = await authorize(start);
  assert.deepEqual(grant.billing, { appUserId: 'actor', workspaceId: 'team', workspaceMemberId: 'tm', requestId: 'turn-1' });
  assert.equal(grant.destination, null);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url, 'https://amr.invalid/api/internal/identity/signed-in?workspaceId=team');
  assert.equal(new URL(calls[1]!.url).searchParams.get('workspaceId'), 'team');
  assert.equal(calls[1]!.headers.get('x-vela-workspace-id'), 'team');
  assert.equal(calls[1]!.headers.get('x-workspace-member-id'), 'tm');
  for (const call of calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.redirect, 'error');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.headers.get('authorization'), null);
    assert.equal(call.headers.get('cookie'), null);
  }
  const retry = { ...start, expectedMemberId: grant.context.workspaceMemberId };
  assert.deepEqual((await authorize(retry)).billing, grant.billing);
  source.workspaceMemberId = 'rejoined';
  await reject(authorize(retry), 'WORKSPACE_FORBIDDEN');
  assert.equal(calls.length, 5, 'no billing request after revocation');
});

test('caller scope, actor mismatch and workspace fallback cannot authorize work', async () => {
  const { authorize, calls, amr, state, source } = setup();
  const limited = createDesignAuthorize({ ...principal, allows: request => request.action === 'project.read' }, amr, resources);
  await reject(limited(start), 'INSUFFICIENT_SCOPE');
  await reject(authorize({ ...start, workspaceId: 'personal' }), 'WORKSPACE_FORBIDDEN');
  assert.equal(calls.length, 0);
  state.wrongUser = true;
  await reject(authorize(start), 'WORKSPACE_FORBIDDEN');
  state.wrongUser = false;
  source.workspaceId = 'personal';
  await reject(authorize(start), 'WORKSPACE_FORBIDDEN');
  assert.equal(calls.length, 2);
});

test('ordinary members can read, export, comment and fork visible projects but cannot modify originals', async () => {
  const { authorize } = setup();
  const project = { workspaceId: 'team', projectId: 'visible' };
  for (const action of ['project.read', 'project.export', 'project.preview', 'project.comment'] as const) {
    assert.equal((await authorize({ ...project, action })).billing, null);
  }
  for (const action of ['project.write', 'project.publish', 'project.restoreVersion'] as const) {
    await reject(authorize({ ...project, action }), 'FORBIDDEN');
  }
  await authorize({ ...project, action: 'comment.manage', commentId: 'mine' });
  await reject(authorize({ ...project, action: 'comment.manage', commentId: 'other' }), 'FORBIDDEN');
  const fork = await authorize({ ...project, action: 'project.fork', destinationWorkspaceId: 'personal' });
  assert.equal(fork.destination?.workspaceMemberId, 'pm');
  assert.equal(fork.context.workspaceMemberId, 'tm');
  await reject(authorize({ ...start, projectId: 'visible' }), 'FORBIDDEN');
  for (const projectId of ['missing', 'private']) {
    await reject(authorize({ ...project, action: 'project.read', projectId }), 'PROJECT_NOT_FOUND');
  }
});

test('a fresh check catches frozen, unknown, archived and independently frozen destinations', async () => {
  const { authorize, source, destination } = setup();
  const fork = { action: 'project.fork', projectId: 'mine', workspaceId: 'team', destinationWorkspaceId: 'personal' } as const;
  destination.effectiveWriteAccess = 'read_only';
  await reject(authorize(fork), 'FORBIDDEN');
  await reject(authorize({ ...start, projectId: 'archived' }), 'FORBIDDEN');
  source.effectiveWriteAccess = 'read_only';
  await reject(authorize(start), 'FORBIDDEN');
  await reject(authorize(fork), 'FORBIDDEN');
  source.effectiveWriteAccess = 'unknown';
  await reject(authorize(start), 'AUTH_UNAVAILABLE');
  await authorize({ action: 'project.export', workspaceId: 'team', projectId: 'mine' });
});

test('AMR membership administration follows the current three-role matrix', async () => {
  for (const role of ['member', 'admin', 'owner'] as const) {
    const { authorize } = setup(role);
    const cases: [DesignAccessRequest, boolean][] = [
      [{ action: 'invite.send', role: 'member', workspaceId: 'team' }, true],
      [{ action: 'invite.send', role: 'admin', workspaceId: 'team' }, role === 'owner'],
      [{ action: 'invite.manage', workspaceId: 'team' }, role !== 'member'],
      [{ action: 'member.remove', workspaceId: 'team', targetMemberId: 'user' }, role !== 'member'],
      [{ action: 'member.remove', workspaceId: 'team', targetMemberId: 'owner' }, false],
      [{ action: 'member.changeRole', workspaceId: 'team', targetMemberId: 'tm' }, false],
      [{ action: 'member.changeRole', workspaceId: 'team', targetMemberId: 'user' }, role === 'owner'],
      [{ action: 'billing.manage', workspaceId: 'team' }, role === 'owner'],
    ];
    for (const [input, allowed] of cases) {
      if (allowed) await authorize(input);
      else await reject(authorize(input), 'FORBIDDEN');
    }
  }
});

test('failed, missing or cross-workspace billing responses never produce a grant', async () => {
  const { authorize, state } = setup();
  state.status = 402;
  await assert.rejects(authorize(start), { status: 402, code: 'QUOTA_EXCEEDED', applied: false });
  state.status = 429;
  await assert.rejects(authorize(start), { status: 429, applied: false });
  state.status = 503;
  await reject(authorize(start), 'SERVICE_UNAVAILABLE');
  state.status = 200;
  for (const summary of [
    {}, { balanceUsd: 'invalid' }, { balanceUsd: '10', workspaceId: 'other' },
    { balanceUsd: '10', appUserId: 'peer' }, { balanceUsd: '10', unavailable: true },
    { balanceUsd: '10', workspaceMemberId: 'older' }, { balanceUsd: '10', billingScopeVersion: 1 },
    { balanceUsd: '0x10' },
  ]) {
    state.summary = summary;
    await reject(authorize(start), 'SERVICE_UNAVAILABLE');
  }
  await reject(authorize({ ...start, requestId: '' }), 'INVALID_ARGUMENT');
  await reject(authorize({ ...start, projectId: '' }), 'INVALID_ARGUMENT');
});

test('an unavailable upstream is sanitized for the HTTP adapter', async () => {
  const amr = createAmrAuthority({
    origin: 'https://amr.invalid', internalToken: 'test-only',
    fetcher: async () => { throw new Error('sensitive upstream detail'); },
  });
  const check = withAccessErrors(createDesignAuthorize(principal, amr, resources), failure =>
    Object.assign(new Error(failure.message), { status: failure.status }));
  await assert.rejects(check(start), { status: 503, message: 'AMR check unavailable' });
});

test('moving an original requires ownership, distinct workspace types and two live write grants', async () => {
  const { authorize, destination } = setup('admin');
  const move = { action: 'project.move', workspaceId: 'team', projectId: 'mine', destinationWorkspaceId: 'personal' } as const;
  assert.equal((await authorize(move)).destination?.workspaceId, 'personal');
  await reject(authorize({ ...move, projectId: 'visible' }), 'FORBIDDEN');
  await reject(authorize({ ...move, destinationWorkspaceId: 'team' }), 'FORBIDDEN');
  destination.effectiveWriteAccess = 'unknown';
  await reject(authorize(move), 'AUTH_UNAVAILABLE');
});

test('new unbound generation has explicit null project and no authority survives a credential change', async () => {
  const { amr, authorize } = setup();
  const request = { ...start, action: 'media.generate', projectId: null } as const;
  const grant = await authorize(request);
  assert.equal(grant.billing?.workspaceMemberId, 'tm');
  const next = createDesignAuthorize({ ...principal, appUserId: 'replacement' }, amr, resources);
  await reject(next({ ...request, expectedMemberId: grant.context.workspaceMemberId }), 'WORKSPACE_FORBIDDEN');
});
