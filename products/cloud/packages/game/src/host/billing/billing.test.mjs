import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mount, ok, settle, signedIn, unsupported } from '../account/fixture.mjs';
import { accountGatewayRequest } from '../account/index.ts';
import { formatBalance, quotaShare } from './balance.ts';
import { campaignPlansAttribution, rememberActiveTemplateAttribution } from './campaignAttribution.ts';
import { detectMonetizationGateFromError, openBalanceGate, openConcurrencyGate } from './gates.ts';
import { openPlansDialogWith, readAccountPlan, routeUpgradeClick } from './upgrade.ts';

test('the account snapshot follows billing, including quotas, refresh failures and resolution limits', async t => {
  const { host, state, account } = await mount(t, signedIn());
  state.update({ available: true, plan: 'plus', balance: '24', quota: { window: '7d', remainingPercent: 75, resetsAt: null } });
  assert.equal(readAccountPlan(account.read()), 'plus');
  assert.equal(quotaShare(account.read().quota), 0.75);
  assert.equal(account.read().quota.kind, '7d');
  assert.equal(formatBalance(account.read().balance), '$24.00');
  assert.equal(await account.billing.resolutionCap('image'), '2K');
  assert.deepEqual(state.calls, [['cap', { modelId: 'image' }]]);
  host.billing.getSummary = async ({ refresh }) => {
    assert.equal(refresh, true);
    return unsupported;
  };
  const unavailable = await accountGatewayRequest('settings/account?refresh=true');
  assert.equal(unavailable.billingUnavailable, true);
  assert.equal(readAccountPlan(unavailable), undefined);
  assert.equal(unavailable.balance, undefined);
  await assert.rejects(account.billing.open({ hookId: 'studio_free_gate', mode: 'upgrade' }), /unavailable/);
  assert.equal(state.calls.length, 1);
});

test('neither cancelled nor unsupported dialogs report success, and attribution stays on the same entry', async t => {
  const { host, state } = await mount(t, signedIn());
  const reports = [];
  let clicks = 0;
  const click = () => routeUpgradeClick({ preventDefault: () => clicks++ }, 'opengame_publish_unlisted', 'id', {
    report: destination => reports.push(destination),
  });
  rememberActiveTemplateAttribution({ gameId: 'game-1' });
  click();
  await settle();
  const [method, request] = state.calls[0];
  assert.equal(method, 'upgrade');
  assert.equal(request.hookId, 'game_publish_unlisted_upgrade');
  assert.equal(request.entryId, 'id');
  assert.equal(request.attribution.studioId, 'game');
  assert.equal(request.attribution.sceneId, 'game-1');
  for (const result of [ok({ opened: false }), unsupported]) {
    host.billing.openUpgrade = async () => result;
    click();
    await assert.rejects(openPlansDialogWith(campaignPlansAttribution('opengame_agent_upgrade', 'retry')), /open billing/);
    await settle();
  }
  assert.equal(clicks, 3);
  assert.deepEqual(reports, ['amr_plans']);
  assert.deepEqual(state.problems, ['billing', 'billing']);
});

test('server gates retain the provider and HTTP guards and only resume after a confirmed increase', async t => {
  const { state } = await mount(t, signedIn());
  const error = { status: 403, code: 'plan_required', message: 'Upgrade required' };
  assert.equal(detectMonetizationGateFromError(error)?.kind, 'plan');
  assert.equal(detectMonetizationGateFromError(error, { provider: 'fal' }), null);
  for (const status of [401, 503]) assert.equal(detectMonetizationGateFromError({ ...error, status }), null);
  let resumed = 0;
  openBalanceGate({ entryId: 'topup', reason: 'insufficient_balance', onRecovered: () => resumed++ });
  await settle();
  assert.equal(state.calls[0][0], 'checkout');
  assert.equal(state.calls[0][1].entryId, 'topup');
  assert.equal(resumed, 0);
  state.update({ ...state.summary, balance: '5' });
  state.update({ ...state.summary, balance: '6' });
  await settle();
  assert.equal(resumed, 1);
  openConcurrencyGate({ reason: 'concurrency_limit', onRecovered: () => resumed++ });
  await settle();
  assert.equal(state.calls[1][0], 'upgrade');
  state.update({ ...state.summary, balance: '15', mediaEntitlement: 'included' });
  await settle();
  assert.equal(resumed, 1);
});

test('old reads, events and checkout completions are discarded on workspace switch or unmount', async t => {
  const { host, state, account, abort } = await mount(t, signedIn());
  const oldEvent = state.listeners.get('summaryChanged');
  const oldRead = Promise.withResolvers();
  const oldCheckout = Promise.withResolvers();
  host.billing.getSummary = () => oldRead.promise;
  host.billing.openCheckout = () => oldCheckout.promise;
  const read = account.billing.refresh();
  const checkout = account.billing.open({ entryId: '1' });
  const snapshots = [];
  account.subscribe(() => snapshots.push(account.read().plan));
  host.billing.getSummary = async () => ok({ available: true, plan: 'go' });
  state.change(signedIn('second'));
  assert.deepEqual(snapshots, [undefined]);
  oldRead.resolve(ok({ available: true, plan: 'max' }));
  oldEvent({ available: true, plan: 'max' });
  oldCheckout.resolve(ok({ opened: true }));
  await assert.rejects(checkout, /changed/);
  await read;
  assert.equal(account.read().plan, 'go');
  const late = Promise.withResolvers();
  host.billing.openUpgrade = () => late.promise;
  const dialog = openPlansDialogWith(campaignPlansAttribution('opengame_agent_upgrade', 'late'));
  abort();
  late.resolve(ok({ opened: true }));
  await assert.rejects(dialog, { name: 'AbortError' });
});

test('manual and automatic cards wait for opened and remain retryable on refusal or unavailability', async t => {
  const { runUpgradeHandoff } = await import('../account/boundary.ts');
  const { host, state } = await mount(t, signedIn());
  const entry = campaignPlansAttribution('opengame_agent_upgrade', 'entry');
  for (const automatic of [true, false]) {
    for (const response of [ok({ opened: true }), ok({ opened: false }), unsupported]) {
      const dialog = Promise.withResolvers();
      host.billing.openUpgrade = () => dialog.promise;
      const seen = [];
      state.problems.length = 0;
      runUpgradeHandoff(
        automatic ? () => openPlansDialogWith(entry) : () => routeUpgradeClick(
          { preventDefault() {} }, 'opengame_agent_upgrade', entry.entryId, { report: () => seen.push('click') },
        ),
        () => seen.push('wait'),
        automatic ? () => seen.push('receipt') : undefined,
      );
      assert.deepEqual(seen, []);
      dialog.resolve(response);
      await settle();
      if (response.ok && response.data.opened) {
        assert.deepEqual(seen, automatic ? ['wait', 'receipt'] : ['click', 'wait']);
        assert.deepEqual(state.problems, []);
      } else {
        assert.deepEqual(seen, []);
        assert.deepEqual(state.problems, ['billing']);
      }
    }
  }
});

test('late failures from gates and entitlement prompts cannot surface in a different workspace', async t => {
  const { openEntitlementModal } = await import('./upgrade.ts');
  const { host, state } = await mount(t, signedIn());
  const opened = Promise.withResolvers();
  host.billing.openCheckout = host.billing.openUpgrade = () => opened.promise;
  openBalanceGate({ reason: 'insufficient_balance' });
  openEntitlementModal({ mode: 'upgrade', hookId: 'studio_free_gate' });
  await settle();
  state.change(signedIn('other'));
  opened.reject(new Error('Old checkout failed'));
  await settle();
  assert.deepEqual(state.problems, []);
});

test('server denials refresh stale entitlements even for inline gates', async t => {
  const { handleMonetizationGateError } = await import('./gates.ts');
  const { host, account, state } = await mount(t, signedIn());
  let notified = 0;
  account.subscribeNotifications(() => notified++);
  host.billing.getSummary = async ({ refresh }) => {
    assert.equal(refresh, true);
    return ok({ available: true, plan: 'go' });
  };
  handleMonetizationGateError({ status: 403, code: 'plan_required' }, {}, { openModal: false });
  await settle();
  assert.equal(account.read().plan, 'go');
  assert.equal(notified, 1);
  assert.deepEqual(state.calls, []);
});

test('guest cancellation is silent whereas a rejected sign-in reports a failure', async t => {
  const { host, account, state } = await mount(t);
  const click = () => routeUpgradeClick({ preventDefault() {} }, 'opengame_agent_upgrade', 'guest');
  await click();
  await account.cancel();
  assert.deepEqual(state.problems, []);
  host.chrome.requestSignIn = async () => ok({ started: false });
  await click();
  assert.deepEqual(state.problems, ['sign-in']);
});

test('plan-only summaries can unlock a gate without misclassifying a failed continuation', async t => {
  const { state } = await mount(t, signedIn());
  state.update({ available: true, plan: 'go' });
  let resumed = 0;
  openBalanceGate({ reason: 'plan_not_included', onRecovered: async () => { resumed++; throw new Error('Retry failed'); } });
  await settle();
  state.update({ available: true, plan: 'plus' });
  await settle();
  assert.equal(resumed, 1);
  assert.deepEqual(state.problems, []);
});

test('upgrade keeps the chat deep link and explicit scene, while checkout relies on shell focus', async t => {
  const { host, state, account } = await mount(t, signedIn());
  const path = '/studios/game?chat=old%20chat&mode=game#preview';
  let route = path;
  host.route.current = () => new URL(route, 'https://app.invalid');
  rememberActiveTemplateAttribution({ gameId: 'stale' });
  await openPlansDialogWith(campaignPlansAttribution('opengame_agent_upgrade', 'plans', { templateId: 'selected' }));
  const upgrade = state.calls[0][1];
  assert.equal(upgrade.returnTo, path);
  assert.equal(upgrade.attribution.sceneId, 'selected');
  assert.equal(upgrade.attribution.placement, 'opengame_agent_upgrade');
  const resume = t.mock.fn();
  openBalanceGate({ reason: 'insufficient_balance', entryId: 'balance', onRecovered: resume });
  await settle();
  const [method, checkout] = state.calls[1];
  assert.equal(method, 'checkout');
  assert.equal('returnTo' in checkout, false);
  assert.equal(checkout.entryId, 'balance');
  assert.equal(checkout.attribution.gateReason, 'insufficient_credits');
  assert.equal(checkout.attribution.studioId, 'game');
  route = '/studios/game?chat=new';
  host.billing.getSummary = async ({ refresh }) => {
    assert.ok(refresh);
    return ok({ available: true, balance: '20' });
  };
  state.change(signedIn());
  await settle();
  assert.equal(account.read().balance, '20');
  assert.equal(resume.mock.callCount(), 0);
  route = path;
  state.update({ available: true, balance: '30' });
  await settle();
  assert.equal(resume.mock.callCount(), 0);
});

test('a late checkout acknowledgement cannot replace the newer recovery', async t => {
  const { host, state } = await mount(t, signedIn());
  const slow = Promise.withResolvers();
  host.billing.openCheckout = ({ entryId }) => entryId === 'old' ? slow.promise : Promise.resolve(ok({ opened: true }));
  const calls = [];
  for (const entryId of ['old', 'new']) {
    openBalanceGate({ reason: 'insufficient_balance', entryId, onRecovered: () => calls.push(entryId) });
  }
  await settle();
  slow.resolve(ok({ opened: true }));
  await settle();
  state.update({ available: true, balance: '9' });
  await settle();
  assert.deepEqual(calls, ['new']);
});

test('post-login gates use the first loaded summary even when recovery overtakes dialog acknowledgement', async t => {
  for (const [reason, method, recovered] of [
    ['insufficient_balance', 'openCheckout', { available: true, plan: 'go', balance: '12' }],
    ['plan_not_included', 'openUpgrade', { available: true, plan: 'plus', balance: '0' }],
  ]) {
    const { host, state, abort } = await mount(t);
    const first = Promise.withResolvers();
    const dialog = Promise.withResolvers();
    const resume = t.mock.fn();
    host.billing.getSummary = () => first.promise;
    host.billing[method] = t.mock.fn(() => dialog.promise);
    state.change(signedIn());
    openBalanceGate({ reason, onRecovered: resume });
    await settle();
    assert.equal(host.billing[method].mock.callCount(), 0);
    first.resolve(ok({ available: true, plan: 'go', balance: '0' }));
    await settle();
    assert.equal(host.billing[method].mock.callCount(), 1);
    state.update(recovered);
    await settle();
    assert.equal(resume.mock.callCount(), 0);
    dialog.resolve(ok({ opened: true }));
    await settle();
    assert.equal(resume.mock.callCount(), 1);
    assert.equal(host.billing[method].mock.calls[0].arguments[0].attribution.userPlan, 'go');
    state.update(recovered);
    await settle();
    assert.equal(resume.mock.callCount(), 1);
    abort();
  }
});

test('openBalanceGate infers real studioId from active route instead of hardcoding game', async t => {
  const { host, state } = await mount(t, signedIn());
  const cases = [
    ['/design/projects/p1', 'design'],
    ['/motion/editor', 'motion'],
    ['/agent/chat-1', 'super_agent'],
    ['/studios/game/play', 'game'],
  ];
  for (const [routePath, expectedStudio] of cases) {
    state.calls.length = 0;
    host.basePath = '/';
    host.route.current = () => new URL(routePath, 'https://app.invalid');
    openBalanceGate({ reason: 'insufficient_balance' });
    await settle();
    assert.equal(state.calls[0]?.[1]?.attribution?.studioId, expectedStudio);
  }
});
