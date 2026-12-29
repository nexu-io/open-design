import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createBilling } from '../src/auth/billing.js';
import type { Session } from '../src/auth/session.js';

const session: Session = {
  id: 's', authUserId: 'subject', appUserId: 'actor', activeWorkspaceId: 'personal',
  email: 'user@example.test', name: null, avatarUrl: null, credentialRevision: '1',
};
const billing = '/api/workspace/billing';
const wallet = '/api/integrations/vela/wallet';
const headers = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'current' };

function setup(t: TestContext) {
  const calls: Request[] = [];
  let count = 0;
  const state = {
    member: 'current', responseMember: 'current', status: 200, appUserId: 'actor',
    writeAccess: 'writable', afterReadAccess: 'writable',
    summary: {
      balanceUsd: '-0.20', totalAvailableCreditsUsd: '0', creditsPerUsd: 10_000,
      membershipTier: 'team_plus', subscriptionEntitlementStatus: 'past_due',
      balances: { subscriptionCredits: '0', rechargeCredits: '0', totalAvailableCredits: '0' },
      availableActions: ['billing_portal'], latestPaidSubscriptionInvoiceId: 'private',
    } as Record<string, unknown>,
  };
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    calls.push(new Request(url, init));
    const id = url.searchParams.get('workspaceId');
    if (url.pathname === '/api/internal/identity/subject') {
      return Response.json({
        active: true, status: 'active', appUserId: state.appUserId, authUserId: 'subject', workspaces: [],
        workspace: {
          workspaceId: id, workspaceName: 'Selected', workspaceType: id === 'team' ? 'team' : 'personal',
          workspaceMemberId: count++ ? state.responseMember : state.member, role: 'member',
          lifecycleState: 'billing_past_due', effectiveWriteAccess: count === 1 ? state.writeAccess : state.afterReadAccess,
        },
      });
    }
    assert.equal(url.pathname, '/api/internal/billing/summary/actor');
    return Response.json(state.summary, { status: state.status });
  });
  const read = createBilling({ AMR_API_INTERNAL_URL: 'https://internal.test', OPENDESIGN_INTERNAL_API_TOKEN: 'service' });
  return { read, calls, state };
}

test('authoritative web projection keeps debt and current plan, not a zero-clamped total or account metadata', async t => {
  const { read, calls } = setup(t);
  const query = new URLSearchParams('scope=workspace&workspaceId=team&freshness=authoritative&includePreflight=1');
  const { status, body } = await read(billing, query, headers, session);
  assert.equal(status, 200);
  const data = JSON.parse(JSON.stringify(body));
  assert.deepEqual(data.workspaceBalance, {
    workspaceId: 'team', workspaceMemberId: 'current', billingScopeVersion: 2,
    balanceUsd: '-0.20', updatedAt: null, expiresAt: null,
  });
  assert.deepEqual(data.workspaceSnapshot.billing, { planId: 'team_plus', billingState: 'past_due' });
  assert.deepEqual(data.summary.availableActions, []);
  assert.equal(data.summary.workspaceId, null);
  assert.equal(data.summary.creditsPerUsd, 10_000);
  assert(!JSON.stringify(body).includes('private'));
  assert.equal(data.preflight, null);
  assert.equal(data.authoritativeWorkspaceRead.observedAt, data.workspaceRuntime.observedAt);
  assert.equal(data.workspaceRuntime.status, 'fresh');
  assert(Date.parse(data.workspaceRuntime.hardExpiresAt) > Date.now());
  assert.equal(calls.length, 3);
  for (const req of calls) {
    assert.equal(req.method, 'GET');
    assert.equal(req.redirect, 'error');
    assert.equal(new URL(req.url).searchParams.get('workspaceId'), 'team');
    assert.equal(req.headers.get('authorization'), null);
    assert.equal(req.headers.get('cookie'), null);
  }
  assert.equal(calls[1]!.headers.get('x-vela-workspace-id'), 'team');
  assert.equal(calls[1]!.headers.get('x-workspace-member-id'), 'current');
});

test('a live zero balance does not imply a Free plan or fabricated credit buckets', async t => {
  const { read, state } = setup(t);
  state.summary = { balanceUsd: '0.0000', membershipTier: null, subscriptionStatus: null, updatedAt: null };
  const { body } = await read(billing, new URLSearchParams('workspaceId=team'), {}, session);
  const data = JSON.parse(JSON.stringify(body));
  assert.equal(data.summary, null);
  assert.deepEqual(data.workspaceSnapshot.billing, { planId: null, billingState: null });
  assert.equal(data.workspaceBalance.balanceUsd, '0.0000');
  assert.equal(data.authoritativeWorkspaceRead, undefined);
  assert.equal(data.workspaceRuntime, undefined);
});

test('wallet uses explicit tab selection, or the selected session space, never an unscoped lookup', async t => {
  const { read, state, calls } = setup(t);
  state.summary = { balanceUsd: '0' };
  const params = new URLSearchParams();
  for (const selection of [headers, {}]) {
    const { body } = await read(wallet, params, selection, session);
    assert.match(JSON.stringify(body), /"status":"available"/);
    assert.match(JSON.stringify(body), /"balanceUsd":"0"/);
  }
  assert.deepEqual(calls.map(call => new URL(call.url).searchParams.get('workspaceId')),
    ['team', 'team', 'team', 'personal', 'personal', 'personal']);
  const missing = await read(wallet, params, {}, { ...session, activeWorkspaceId: null });
  assert.match(JSON.stringify(missing.body), /"status":"unavailable"/);
  assert.match(JSON.stringify((await read(wallet, params, {}, null)).body), /"status":"signed_out"/);
  assert.equal(calls.length, 6);
});

test('rejects ambiguous selectors and stale session or member before a billing read', async t => {
  const { read, calls, state } = setup(t);
  for (const query of ['', 'workspaceId=', 'workspaceId=team&workspaceId=personal']) {
    await assert.rejects(read(billing, new URLSearchParams(query), {}, session), { status: 400 });
  }
  await assert.rejects(read(billing, new URLSearchParams('workspaceId=personal'), headers, session), { status: 403 });
  assert.equal(calls.length, 0);
  await assert.rejects(read(billing, new URLSearchParams('workspaceId=team&workspaceMemberId=old'), {}, session), { status: 403 });
  state.appUserId = 'other';
  await assert.rejects(read(billing, new URLSearchParams(), headers, session), { status: 401 });
  assert(calls.every(call => call.url.includes('/identity/')));
});

test('a member removed and re-added during the summary request cannot inherit the previous read', async t => {
  const { read, state } = setup(t);
  state.responseMember = 'new';
  await assert.rejects(read(billing, new URLSearchParams(), headers, session), { status: 403 });
});

test('wrong scope, malformed balances and service failure cannot produce a successful balance or fallback', async t => {
  const { read, state, calls } = setup(t);
  for (const invalid of [
    {}, { balanceUsd: null }, { balanceUsd: ' ' }, { balanceUsd: '0x10' }, { totalAvailableCreditsUsd: '0' },
    { balanceUsd: '1', billingScopeVersion: 1 }, { balanceUsd: '1', workspaceId: 'personal' },
    { balanceUsd: '1', workspaceMemberId: 'old' }, { balanceUsd: '1', appUserId: 'other' },
  ]) {
    state.summary = invalid;
    await assert.rejects(read(billing, new URLSearchParams(), headers, session), { status: 503 });
  }
  state.status = 503;
  const { body } = await read(wallet, new URLSearchParams(), headers, session);
  assert.match(JSON.stringify(body), /"balanceUsd":null/);
  state.status = 403;
  await assert.rejects(read(wallet, new URLSearchParams(), headers, session), { status: 403 });
  assert(calls.every(req => new URL(req.url).searchParams.get('workspaceId') === 'team'));
});

test('advisory endpoints do not claim funding or available slots from a wallet balance', async t => {
  const { read, calls } = setup(t);
  assert.deepEqual(await read(billing + '/preflight', new URLSearchParams(), headers, session),
    { status: 404, body: { error: 'billing_preflight_unsupported' } });
  assert.deepEqual(await read(billing + '/request-concurrency', new URLSearchParams(), headers, session),
    { status: 200, body: { requestConcurrencyHint: null } });
  assert(calls.every(call => call.url.includes('/identity/')));
});

test('an AMR write-access change during a summary read cannot certify an old snapshot as fresh', async t => {
  const { read, state, calls } = setup(t);
  const query = new URLSearchParams('workspaceId=team&freshness=authoritative');
  state.afterReadAccess = 'read_only';
  await assert.rejects(read(billing, query, headers, session), { status: 503 });

  // A new scoped read can show a top-up while writes are still disabled.
  state.summary = { ...state.summary, balanceUsd: '2.00' };
  const { body } = await read(billing, query, headers, session);
  assert.match(JSON.stringify(body), /"balanceUsd":"2.00"/);
  assert.match(JSON.stringify(body), /"billingState":"past_due"/);
  assert.equal(calls.length, 6);
  assert(calls.every(call => new URL(call.url).searchParams.get('workspaceId') === 'team'));
});
