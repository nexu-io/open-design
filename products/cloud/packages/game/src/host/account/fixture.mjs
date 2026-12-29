import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { bindGameHost } from '../binding.ts';
import { createGameAccount } from './index.ts';

export const ok = data => ({ ok: true, data });
export const unsupported = { ok: false, error: { code: 'UNSUPPORTED', message: 'Unavailable' } };
export const settle = () => setImmediate();
export const signedIn = (workspace = 'first') => ({
  state: 'signed-in', user: { id: 'user', name: 'Guest' },
  workspace: { id: workspace, name: workspace, role: 'editor' },
});

export async function mount(t, initial = { state: 'signed-out' }, options = {}) {
  const controller = new AbortController();
  const listeners = new Map();
  function on(event, listener) {
    assert.ok(!listeners.has(event), 'one listener per capability');
    listeners.set(event, listener);
    return () => listeners.delete(event);
  }
  const state = {
    account: initial,
    summary: { available: true, plan: 'free', balance: '0', mediaEntitlement: 'not-included' },
    intent: null,
    calls: [], problems: [], listeners,
    change(next) {
      state.account = next;
      listeners.get('accountChanged')(next);
    },
    update(next) {
      state.summary = next;
      listeners.get('summaryChanged')(next);
    },
  };
  const record = (method, result) => async params => {
    state.calls.push([method, params]);
    return ok(result);
  };
  const host = {
    signal: controller.signal,
    basePath: '/studios/game',
    route: { current: () => new URL('https://app.invalid/studios/game/play?game=a#details') },
    storage: { flush: async () => {}, notify: t.mock.fn() },
    onUnavailable: kind => state.problems.push(kind),
    session: {
      on,
      getAccount: t.mock.fn(async () => ok(state.account)),
      savePendingIntent: async ({ intent }) => { state.intent = intent; return ok(null); },
      readPendingIntent: async () => ok({ intent: state.intent }),
      clearPendingIntent: async () => { state.intent = null; return ok(null); },
      reportAuthFailure: record('failure', { handled: true }),
    },
    chrome: { requestSignIn: record('login', { started: true }) },
    billing: {
      on,
      getSummary: t.mock.fn(async () => ok(state.summary)),
      getResolutionCap: record('cap', { cap: '2K' }),
      openUpgrade: record('upgrade', { opened: true }),
      openCheckout: record('checkout', { opened: true }),
    },
  };
  t.after(() => controller.abort());
  Object.assign(host, options);
  host.account = await createGameAccount(host);
  bindGameHost(host);
  return { host, state, account: host.account, abort: () => controller.abort() };
}
