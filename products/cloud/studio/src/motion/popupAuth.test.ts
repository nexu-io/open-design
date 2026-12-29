// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTH_POPUP_CHANNEL_NAME,
  AUTH_POPUP_MESSAGE_TYPE,
  AUTH_POPUP_STORAGE_KEY,
} from '../../../shared/auth-popup';
import { installMotionLane } from '../utils/motionLaneTestUtils';
import { safeLocalStorage } from '../utils/safeStorage';
import { updateAccountSwitch } from '../../../shared/account-switch';
import { cancelActiveAuthPopup, openAuthPopup } from './popupAuth';

interface MockPopupWindow {
  closed: boolean;
  close: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
}

function deliverPopupMessage(target: EventTarget, init: MessageEventInit) {
  target.dispatchEvent(new MessageEvent('message', init));
}

function createMockPopup(): MockPopupWindow {
  const popup: MockPopupWindow = {
    closed: false,
    close: vi.fn(() => {
      popup.closed = true;
    }),
    focus: vi.fn(),
  };
  return popup;
}

describe('popupAuth', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cancelActiveAuthPopup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns blocked immediately when window.open is blocked by the browser', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const outcome = await openAuthPopup('/auth/login?popup=1&returnTo=%2Fgame');
    expect(outcome).toEqual({ kind: 'blocked' });
  });

  it('requires the exact provider window as well as the origin and current attempt', async () => {
    const popup = createMockPopup() as unknown as Window;
    vi.spyOn(window, 'open').mockReturnValue(popup);
    const attemptId = 'studio_current_attempt';
    const result = openAuthPopup('/auth/login', { attemptId, requireWindowSource: true });
    const data = { type: AUTH_POPUP_MESSAGE_TYPE, status: 'error', attemptId, ts: Date.now() };
    const origin = window.location.origin;
    deliverPopupMessage(window, { data, origin, source: null });
    deliverPopupMessage(window, { data, origin, source: window });
    deliverPopupMessage(window, { data, origin: 'https://other.example.test', source: popup });
    deliverPopupMessage(window, { data: { ...data, attemptId: 'studio_previous_attempt' }, origin, source: popup });
    deliverPopupMessage(window, { data: { ...data, status: 'success' }, origin, source: popup });
    await expect(result).resolves.toEqual({ kind: 'success' });
  });

  it('cleans up only the aborted attempt, not a replacement popup', async () => {
    const first = createMockPopup();
    const second = createMockPopup();
    vi.spyOn(window, 'open')
      .mockReturnValueOnce(first as unknown as Window)
      .mockReturnValueOnce(second as unknown as Window);
    const controller = new AbortController();
    const replacementController = new AbortController();
    const firstOutcome = openAuthPopup('/auth/login?popup=1', { signal: controller.signal });
    const replacementOutcome = openAuthPopup('/auth/login?popup=1', { signal: replacementController.signal });
    await expect(firstOutcome).resolves.toEqual({ kind: 'closed' });
    controller.abort();
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).not.toHaveBeenCalled();
    replacementController.abort();
    await expect(replacementOutcome).resolves.toEqual({ kind: 'closed' });
    expect(second.close).toHaveBeenCalledTimes(1);
  });

  it('resolves success from a correlated same-origin postMessage and ignores cross-origin, wrong-attempt, or stale messages', async () => {
    const popup = createMockPopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);

    const attemptId = 'attempt_same_origin_1';
    const promise = openAuthPopup('/auth/login?popup=1&returnTo=%2Fgame', { attemptId });
    expect(window.open).toHaveBeenCalledWith(
      `/auth/login?popup=1&returnTo=%2Fgame&popup_id=${attemptId}`,
      `om-auth-popup-${attemptId}`,
      expect.stringContaining('popup=yes'),
    );

    // Cross-origin message must be ignored.
    deliverPopupMessage(window, {
      origin: 'https://evil.example',
      data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() },
    });

    // Another tab's attemptId must be ignored.
    deliverPopupMessage(window, {
      origin: window.location.origin,
      data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'cancelled', attemptId: 'other_tab_9999', ts: Date.now() },
    });

    // Stale message must be ignored.
    deliverPopupMessage(window, {
      origin: window.location.origin,
      data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() - 60_000 },
    });

    // Legitimate same-origin completion resolves and closes popup.
    deliverPopupMessage(window, {
      origin: window.location.origin,
      data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() },
    });

    const outcome = await promise;
    expect(outcome).toEqual({ kind: 'success' });
    expect(popup.close).toHaveBeenCalledTimes(1);
  });

  it('keeps BroadcastChannel alive after a COOP popup.closed disconnect so late completion still succeeds', async () => {
    const popup = createMockPopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);

    const listeners = new Map<string, Set<(event: MessageEvent) => void>>();
    class MockBroadcastChannel {
      readonly name: string;
      onmessage: ((event: MessageEvent) => void) | null = null;
      private readonly handler = (event: MessageEvent) => this.onmessage?.(event);
      constructor(name: string) {
        this.name = name;
        const set = listeners.get(name) ?? new Set();
        set.add(this.handler);
        listeners.set(name, set);
      }
      postMessage(data: unknown) {
        for (const fn of listeners.get(this.name) ?? []) {
          if (fn !== this.handler) fn(new MessageEvent('message', { data }));
        }
      }
      close() {
        listeners.get(this.name)?.delete(this.handler);
      }
    }
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

    const attemptId = 'attempt_coop_1234';
    const onPopupDisconnected = vi.fn();
    const verifySessionOnClose = vi.fn(async () => false);
    const promise = openAuthPopup('/auth/login?popup=1&returnTo=%2Fgame', {
      attemptId,
      pollIntervalMs: 100,
      closeGraceMs: 50,
      verifySessionOnClose,
      onPopupDisconnected,
    });

    // Simulate an IdP setting COOP: same-origin, causing popup.closed to flip true immediately.
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(160);
    expect(onPopupDisconnected).toHaveBeenCalledTimes(1);

    // User finishes login 10 seconds later; BroadcastChannel is still alive and delivers success!
    await vi.advanceTimersByTimeAsync(10_000);
    const sender = new MockBroadcastChannel(AUTH_POPUP_CHANNEL_NAME);
    sender.postMessage({ type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() });
    sender.close();

    await expect(promise).resolves.toEqual({ kind: 'success' });
  });

  it('resolves via storage fallback event on correlated cancellation', async () => {
    const popup = createMockPopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    const attemptId = 'attempt_cancel_42';

    const promise = openAuthPopup('/auth/login?popup=1&returnTo=%2Fgame', { attemptId });
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: AUTH_POPUP_STORAGE_KEY,
        newValue: JSON.stringify({ type: AUTH_POPUP_MESSAGE_TYPE, status: 'cancelled', attemptId, ts: Date.now() }),
      }),
    );

    await expect(promise).resolves.toEqual({ kind: 'cancelled' });
  });

  it('checks verifySessionOnClose when popup closes silently without delivering a signal', async () => {
    const popup = createMockPopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    const verifySessionOnClose = vi.fn(async () => true);

    const promise = openAuthPopup('/auth/login?popup=1&returnTo=%2Fgame', {
      attemptId: 'attempt_silent_ok',
      pollIntervalMs: 100,
      closeGraceMs: 50,
      verifySessionOnClose,
    });

    popup.closed = true;
    await vi.advanceTimersByTimeAsync(160);

    await expect(promise).resolves.toEqual({ kind: 'success', verifiedViaSession: true });
    expect(verifySessionOnClose).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('clears only the closing popup switch, newer attempt present = %s', async newer => {
    const popup = createMockPopup() as unknown as Window;
    vi.spyOn(window, 'open').mockReturnValue(popup);
    installMotionLane();
    vi.stubGlobal('location', new URL('https://game-ogsd.example.test'));
    const attemptId = 'attempt_manual_close';
    const storage = safeLocalStorage()!;
    const key = 'om:account-switch-pending';
    const promise = openAuthPopup('/auth/login?popup=1', { attemptId });
    const start = { phase: 'start', via: 'login' } as const;
    updateAccountSwitch(storage, window, 'first', start);
    deliverPopupMessage(window, {
      origin: window.location.origin, source: popup,
      data: { type: 'om:account-switch-start', attemptId, id: 'first' },
    });
    if (newer) updateAccountSwitch(storage, window, 'second', start);
    const before = storage.getItem(key);
    expect(before).toBeTruthy();
    popup.close();
    await vi.advanceTimersByTimeAsync(700);
    await expect(promise).resolves.toEqual({ kind: 'closed' });
    expect(storage.getItem(key)).toBe(newer ? before : null);
    storage.removeItem(key);
  });

  it('returns closed when user manually closes popup without onPopupDisconnected', async () => {
    const popup = createMockPopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    const verifySessionOnClose = vi.fn(async () => false);

    const promise = openAuthPopup('/auth/login?popup=1&returnTo=%2Fgame', {
      attemptId: 'attempt_manual_close',
      pollIntervalMs: 100,
      closeGraceMs: 50,
      verifySessionOnClose,
    });

    popup.closed = true;
    await vi.advanceTimersByTimeAsync(160);

    await expect(promise).resolves.toEqual({ kind: 'closed' });
  });
});
