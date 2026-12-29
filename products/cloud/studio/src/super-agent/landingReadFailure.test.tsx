// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { safeSessionStorage } from '../utils/safeStorage';
import { flush, LandingHarness, type HandoffHarnessControls } from './landingHandoff.testHarness';
import { landingSubmissionGuard } from './useLandingHomeHandoff';

const mocks = vi.hoisted(() => ({
  url: '', account: vi.fn(), read: vi.fn(), claim: vi.fn(), remove: vi.fn(), upload: vi.fn(), hold: vi.fn(),
}));
vi.mock('../gameHostBoundary/chrome', () => ({ currentGameUrl: () => new URL(mocks.url), replaceGameUrl: vi.fn() }));
vi.mock('../motion/AccountSettings', () => ({ readHostedAccountSummary: mocks.account }));
vi.mock('../motion/superAgentHandoff', () => ({ holdSuperAgentHandoff: mocks.hold }));
vi.mock('../utils/cloudRuntime', () => ({ getCachedCloudDisklessMode: () => true }));
vi.mock('./superAgentClient', () => ({ uploadSuperAgentFile: mocks.upload }));
vi.mock('./landingHomeHandoff', async importOriginal => ({
  ...await importOriginal<typeof import('./landingHomeHandoff')>(),
  readLandingHomeHandoff: mocks.read, claimLandingHomeHandoff: mocks.claim, deleteLandingHomeHandoff: mocks.remove,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each(['503', 'offline', 'timeout', 'database', 'recovered', 'navigated', 'switched', 'taken', 'consumed'])(
  'only explains an exhausted read on the active draft for %s', async scenario => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    safeSessionStorage()?.clear();
    mocks.url = 'https://example.test/agent?home_handoff=draft';
    const record = { id: 'draft', ownerKind: 'authenticated', ownerAccountId: 'first', createdAt: Date.now(),
      prompt: 'original', media: {}, rolloutAutoSend: false };
    const rollout = { flowId: 'landing-prompt-to-studio', operationRef: crypto.randomUUID(), variant: 'new',
      reason: 'included', revision: '1', autoSend: false };
    let taken = false;
    mocks.read.mockImplementation(async (_, observe) => {
      if (scenario === 'database') return 'unavailable';
      if (taken && scenario === 'consumed') return null;
      observe?.(rollout, taken ? 'other-tab' : undefined);
      return record;
    });
    mocks.claim.mockResolvedValue({ status: 'claimed', record, canAutoSend: false });
    const owner = { state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: 'space' } };
    mocks.account.mockImplementation(async () => {
      if (scenario === 'offline') throw new TypeError('offline');
      if (scenario === 'timeout') throw new DOMException('Timeout', 'TimeoutError');
      if (mocks.account.mock.calls.length > 1) {
        if (scenario === 'recovered') return owner;
        if (scenario === 'switched') return { ...owner, appUserId: 'second' };
        if (scenario === 'navigated') mocks.url = 'https://example.test/explore';
        taken = scenario === 'taken' || scenario === 'consumed';
      }
      throw Object.assign(new Error('unavailable'), { status: 503 });
    });
    const notice = vi.fn();
    const controls = {} as HandoffHarnessControls;
    const root = createRoot(document.createElement('div'));
    try {
      await act(async () => root.render(<LandingHarness controls={controls} onNotice={notice} applyPendingHandoff={vi.fn()} />));
      await flush();
      expect(notice).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      await flush();
      if (scenario === 'recovered') {
        expect(mocks.hold).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: 'original', autoSend: false }));
        expect(notice).not.toHaveBeenCalled();
        return;
      }
      expect(mocks.upload).not.toHaveBeenCalled();
      expect(mocks.hold).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
      if (scenario === 'switched') {
        expect(notice).toHaveBeenCalledExactlyOnceWith('Switch back to the original account and workspace to retrieve your prompt.');
        return;
      }
      if (['navigated', 'taken', 'consumed'].includes(scenario)) {
        expect(notice).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        return;
      }
      await act(async () => controls.setAgentsLoaded(false));
      await flush();
      expect(notice).toHaveBeenCalledExactlyOnceWith(scenario === 'database'
        ? 'Your prompt could not be transferred. Resubmit it from the homepage.'
        : 'We could not verify your account. Return to the homepage in this tab and resubmit. Add any attachments again.');
      expect(send).toHaveBeenCalledTimes(1);
      expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ result: 'failed', reason_code: 'read_failed', auto_send: 'skipped' });
    } finally {
      await act(async () => root.unmount());
    }
  },
);

it.each(['recovery', 'failure', 'repeated refresh', 'stale confirmation', 'account switch',
  'slow failures', 'late success', 'late draft', 'slow success', 'slow catalog'])(
  'bounds landing retries across account epochs on %s', async scenario => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    safeSessionStorage()?.clear();
    mocks.url = 'https://example.test/agent?home_handoff=draft';
    const ownerWorkspaceId = crypto.randomUUID();
    const owner = { state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: ownerWorkspaceId } };
    const record = { id: 'draft', ownerKind: 'authenticated', ownerAccountId: 'first', ownerWorkspaceId,
      createdAt: Date.now(), prompt: 'original', media: {}, rolloutAutoSend: true };
    const rollout = { flowId: 'landing-prompt-to-studio', operationRef: crypto.randomUUID(), variant: 'new',
      reason: 'included', revision: '1', autoSend: true };
    let finishCheck: (() => void) | undefined;
    mocks.read.mockImplementation(async (_, observe) => {
      observe?.(rollout);
      if (scenario === 'stale confirmation' && mocks.read.mock.calls.length === 3) {
        await new Promise<void>(resolve => { finishCheck = resolve; });
      }
      return record;
    });
    mocks.claim.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.account.mockRejectedValue(new Error('unavailable'));
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    if (scenario === 'late draft') {
      mocks.read.mockResolvedValueOnce('unavailable').mockImplementationOnce(async () => { await wait(3000); return record; });
      mocks.account.mockResolvedValue(owner);
    }
    if (scenario === 'slow failures') mocks.account.mockImplementation(async () => { await wait(430); throw Error('503'); });
    if (scenario === 'late success' || scenario === 'slow success') {
      if (scenario === 'late success') mocks.account.mockRejectedValueOnce(new Error('503'));
      mocks.account.mockImplementationOnce(async () => { await wait(3000); return owner; }).mockResolvedValue(owner);
    }
    if (scenario === 'slow catalog') {
      mocks.account.mockRejectedValueOnce(new Error('503')).mockResolvedValue(owner);
      Object.assign(record, { model: 'unavailable' });
    }
    const notice = vi.fn();
    const controls = {} as HandoffHarnessControls;
    const root = createRoot(document.createElement('div'));
    const advance = async (ms: number) => {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await flush();
    };
    const refresh = async (epoch: number) => {
      await act(async () => controls.setEpoch(epoch));
      await flush();
    };
    try {
      await act(async () => root.render(<LandingHarness controls={controls} initialAgentsLoaded={scenario !== 'slow catalog'}
        onNotice={notice} applyPendingHandoff={vi.fn()} />));
      await flush();
      if (scenario === 'slow failures' || scenario === 'late success' || scenario === 'late draft') {
        if (scenario === 'slow failures') {
          for (let epoch = 2; epoch <= 16; epoch++) {
            await advance(200);
            await refresh(epoch);
          }
        } else {
          await advance(1000);
          await advance(1000);
        }
        expect(notice).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledTimes(1);
        await advance(5000);
        expect(send).toHaveBeenCalledTimes(1);
        expect(notice).toHaveBeenCalledTimes(1);
        expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ result: 'failed', reason_code: 'read_failed', auto_send: 'skipped' });
        expect(mocks.upload).not.toHaveBeenCalled();
        expect(mocks.remove).not.toHaveBeenCalled();
        expect(mocks.hold).not.toHaveBeenCalled();
        return;
      }
      if (scenario.startsWith('slow ')) {
        await advance(1000);
        await advance(3200);
        if (scenario === 'slow catalog') await act(async () => controls.setAgentsLoaded(true));
        await flush();
        expect(notice).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(mocks.hold).toHaveBeenCalledTimes(1);
        return;
      }
      if (scenario === 'stale confirmation') {
        await advance(1000);
        expect(finishCheck).toBeDefined();
        mocks.account.mockResolvedValue(owner);
      } else await advance(400);
      if (scenario === 'account switch') mocks.account.mockResolvedValue({ ...owner, appUserId: 'second' });
      await refresh(2);
      if (scenario === 'account switch') {
        await advance(2000);
        expect(mocks.remove).not.toHaveBeenCalled();
        expect(mocks.hold).not.toHaveBeenCalled();
        expect(notice).toHaveBeenCalledExactlyOnceWith('Switch back to the original account and workspace to retrieve your prompt.');
        expect(JSON.parse(send.mock.calls[0][1].body).reason_code).toBe('owner_mismatch');
        return;
      }
      finishCheck?.();
      await advance(600);
      expect(send).not.toHaveBeenCalled();
      expect(notice).not.toHaveBeenCalled();
      expect(mocks.account).toHaveBeenCalledTimes(scenario === 'stale confirmation' ? 4 : 2);
      if (scenario === 'recovery' || scenario === 'stale confirmation') {
        mocks.account.mockResolvedValue(owner);
        await advance(400);
        expect(mocks.hold).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: true }));
        const guard = landingSubmissionGuard(mocks.hold.mock.calls[0][0])!;
        expect(await guard()).toBe(true);
        expect(await guard()).toBe(false);
        expect(send).not.toHaveBeenCalled();
        expect(notice).not.toHaveBeenCalled();
        return;
      }
      if (scenario === 'repeated refresh') {
        for (let epoch = 3; epoch <= 10; epoch++) {
          await refresh(epoch);
          await advance(200);
        }
      } else await advance(400);
      expect(notice).toHaveBeenCalledExactlyOnceWith('We could not verify your account. Return to the homepage in this tab and resubmit. Add any attachments again.');
      const attempts = mocks.account.mock.calls.length;
      await advance(3000);
      expect(mocks.account).toHaveBeenCalledTimes(attempts);
      expect(notice).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ result: 'failed', reason_code: 'read_failed', auto_send: 'skipped' });
      expect(mocks.hold).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
    }
  },
);
