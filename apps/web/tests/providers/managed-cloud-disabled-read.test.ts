// #9729: the daemon answers the AMR status read with 403
// `MANAGED_CLOUD_DISABLED` when the operator turned managed cloud agents off.
// Onboarding keys its cloud sign-in off this classifier, so it must recognise
// that answer and nothing else.

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getManagedCloudDisabledSnapshot,
  isManagedCloudDisabledRead,
  readVelaLoginStatus,
  subscribeManagedCloudDisabled,
} from '../../src/providers/daemon';

describe('isManagedCloudDisabledRead', () => {
  it('recognises the operator opt-out', () => {
    expect(isManagedCloudDisabledRead({
      ok: false,
      httpStatus: 403,
      body: { error: { code: 'MANAGED_CLOUD_DISABLED', message: 'disabled' } },
    })).toBe(true);
  });

  it('ignores every other status answer', () => {
    expect(isManagedCloudDisabledRead({ ok: true, httpStatus: 200, body: { loggedIn: false } })).toBe(false);
    expect(isManagedCloudDisabledRead({
      ok: false,
      httpStatus: 503,
      body: { error: 'amr-runtime-unavailable' },
    })).toBe(false);
    expect(isManagedCloudDisabledRead({
      ok: false,
      httpStatus: 403,
      body: { error: { code: 'FORBIDDEN' } },
    })).toBe(false);
    expect(isManagedCloudDisabledRead({ ok: false, httpStatus: 403, body: null })).toBe(false);
  });
});

describe('managed cloud disabled store', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const answer = (status: number, body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));

  it('follows the status reads and notifies subscribers once per change', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeManagedCloudDisabled(listener);
    try {
      answer(403, { error: { code: 'MANAGED_CLOUD_DISABLED', message: 'disabled' } });
      await readVelaLoginStatus();
      expect(getManagedCloudDisabledSnapshot()).toBe(true);

      // An outage proves nothing either way.
      answer(502, { error: 'bad gateway' });
      await readVelaLoginStatus();
      expect(getManagedCloudDisabledSnapshot()).toBe(true);

      answer(200, { loggedIn: false });
      await readVelaLoginStatus();
      expect(getManagedCloudDisabledSnapshot()).toBe(false);
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });
});

describe('handoff CLI targets', () => {
  it('drops the managed agent fallback only when the operator turned it off', async () => {
    const { mergeCliTargets } = await import('../../src/components/HandoffButton');
    expect(mergeCliTargets([]).some((target) => target.id === 'amr')).toBe(true);
    const disabled = mergeCliTargets([], { managedCloudDisabled: true });
    expect(disabled.some((target) => target.id === 'amr')).toBe(false);
    expect(disabled.some((target) => target.id === 'claude')).toBe(true);
  });
});
