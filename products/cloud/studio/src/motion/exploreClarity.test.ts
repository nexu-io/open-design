// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createExploreClarityController } from './exploreClarity';
import {
  TRACKING_RUNTIME_CONFIG_ELEMENT_ID,
  buildBrowserTrackingRuntimeConfig,
  serializeTrackingRuntimeConfigTag,
} from '../../../shared/tracking-runtime-config.ts';

function setLocationUrl(url: string) {
  const parsed = new URL(url);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: parsed,
  });
}

function mountTrackingConfig(clarityProjectId?: string) {
  const existing = document.getElementById(TRACKING_RUNTIME_CONFIG_ELEMENT_ID);
  existing?.remove();
  if (!clarityProjectId) return;
  const config = buildBrowserTrackingRuntimeConfig({
    posthogEnabled: false,
    protocol: 'v2',
    clarityProjectId,
  });
  const tag = serializeTrackingRuntimeConfigTag(config);
  const template = document.createElement('template');
  template.innerHTML = tag;
  document.head.appendChild(template.content.firstElementChild!);
}

const originalFetch = window.fetch;
const originalBeacon = navigator.sendBeacon;
const { open, send } = XMLHttpRequest.prototype;

afterEach(() => {
  window.fetch = originalFetch;
  if (originalBeacon) navigator.sendBeacon = originalBeacon;
  Object.assign(XMLHttpRequest.prototype, { open, send });
  vi.useRealTimers();
  document.head.innerHTML = '';
  delete (window as unknown as Record<string, unknown>).clarity;
  delete (window as unknown as Record<string, unknown>).__OPENMOTION_DESKTOP__;
  Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: null });
  Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: false });
});

describe('Explore-only Microsoft Clarity controller (Plan A)', () => {
  function explore(marker = 'data-embedded-auth="1"') {
    vi.useFakeTimers();
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });
    setLocationUrl('https://app.example.test/studio/explore');
    mountTrackingConfig('og123456');
    document.head.insertAdjacentHTML('beforeend', `<meta name="openmotion-auth" ${marker}>`);
    return createExploreClarityController({ isTestMode: false });
  }

  it.each(['data-embedded-auth="1"', 'data-hosted-popup-origin="https://accounts.example.test"'])(
    'records Explore until sign-in and stays stopped after navigation (%s)', marker => {
      const controller = explore(marker);
      controller.sync(true);
      vi.advanceTimersByTime(2000);
      expect(document.querySelector('script[data-openmotion-clarity]')).not.toBeNull();
      const active = vi.fn();
      Object.assign(window, { clarity: active });
      controller.stopForSignIn();
      expect(active.mock.calls).toEqual([['stop']]);
      controller.sync(false);
      controller.sync(true, { locale: 'en' });
      controller.stopForSignIn();
      vi.advanceTimersByTime(2000);
      expect(active).toHaveBeenCalledTimes(1);
      expect(controller.getState().stopped).toBe(true);
    },
  );

  it.each(['before Explore', 'before load', 'before idle'])('cancels scheduling on sign-in %s', when => {
    const controller = explore();
    if (when === 'before load') Object.defineProperty(document, 'readyState', { configurable: true, value: 'loading' });
    const remove = vi.spyOn(window, 'removeEventListener');
    try {
      if (when !== 'before Explore') controller.sync(true);
      controller.stopForSignIn();
      if (when === 'before load') expect(remove).toHaveBeenCalledWith('load', expect.any(Function));
    } finally {
      remove.mockRestore();
    }
    controller.sync(true);
    vi.advanceTimersByTime(2000);
    expect(controller.getState()).toEqual({ started: false, scheduled: false, stopped: true });
    expect(document.querySelector('script[data-openmotion-clarity]')).toBeNull();
  });

  it.each(['sign-in', 'exit'])('reports a failed stop on %s without forwarding the error and retries synchronously', reason => {
    const controller = explore();
    controller.sync(true);
    vi.advanceTimersByTime(2000);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let recording = true;
    const active = vi.fn((command: string) => {
      if (command === 'stop') recording = false;
    }).mockImplementationOnce(() => { throw new Error('private-fixture'); });
    Object.assign(window, { clarity: active });
    try {
      if (reason === 'exit') controller.sync(false);
      else controller.stopForSignIn();
      expect(warn.mock.calls).toEqual([['[Clarity] stop failed']]);
      expect(active.mock.calls).toEqual([['stop'], ['pause'], ['stop']]);
      expect(recording).toBe(false);
      controller.sync(true);
      vi.advanceTimersByTime(2000);
      expect(active).toHaveBeenCalledTimes(3);
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps embedded inputs blocked when recorder commands keep throwing', () => {
    const controller = explore();
    controller.sync(true);
    vi.advanceTimersByTime(2000);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const active = vi.fn(() => { throw new Error('private-fixture'); });
    Object.assign(window, { clarity: active });
    try {
      expect(controller.stopForSignIn()).toBe(false);
      controller.sync(true);
      expect(controller.stopForSignIn()).toBe(false);
      expect(active.mock.calls).toEqual([['stop'], ['pause'], ['stop']]);
      expect(warn.mock.calls).toEqual([['[Clarity] stop failed'], ['[Clarity] pause failed'], ['[Clarity] stop failed']]);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not inject the recorder when upload protection cannot be installed', () => {
    const controller = explore();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const descriptor = Object.getOwnPropertyDescriptor(window, 'fetch')!;
    try {
      Object.defineProperty(window, 'fetch', { configurable: true, writable: false, value: originalFetch });
      controller.sync(true);
      vi.advanceTimersByTime(2000);
      expect(document.querySelector('script[data-openmotion-clarity]')).toBeNull();
      expect(controller.getState()).toEqual({ started: false, scheduled: false, stopped: true });
      expect(warn.mock.calls).toEqual([['[Clarity] upload protection unavailable']]);
    } finally {
      Object.defineProperty(window, 'fetch', descriptor);
      warn.mockRestore();
    }
  });

  it('does not schedule recording when privacy settings cannot be read', () => {
    const controller = explore();
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      configurable: true, get: () => { throw new Error('private-fixture'); },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      controller.sync(true);
      expect(controller.getState().scheduled).toBe(false);
      expect(warn.mock.calls).toEqual([['[Clarity] recording eligibility unavailable']]);
    } finally {
      warn.mockRestore();
    }
  });

  it('discards queued startup even if the removed tag finishes after sign-in', () => {
    const controller = explore();
    controller.sync(true);
    vi.advanceTimersByTime(2000);
    const { clarity } = window as unknown as { clarity: { q: unknown[][] } };
    clarity.q.unshift(['start']);
    controller.sync(false);
    controller.stopForSignIn();
    clarity.q.unshift(['start']);
    expect(clarity.q).toEqual([]);
    expect(document.querySelector('script[data-openmotion-clarity]')).toBeNull();
  });

  it('discards late startup on Explore exit even without opening the dialog', () => {
    const controller = explore();
    controller.sync(true);
    vi.advanceTimersByTime(2000);
    const { clarity } = window as unknown as { clarity: { q: unknown[][] } };
    controller.sync(false);
    clarity.q.unshift(['start']);
    expect(clarity.q).toEqual([]);
    expect(document.querySelector('script[data-openmotion-clarity]')).toBeNull();
  });

  it('locks uploads on Explore exit even when every stop command fails', () => {
    const original = vi.fn(() => true);
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'sendBeacon');
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, writable: true, value: original });
    const controller = explore();
    controller.sync(true);
    vi.advanceTimersByTime(2000);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.assign(window, { clarity: () => { throw new Error('private-fixture'); } });
    try {
      controller.sync(false);
      expect(navigator.sendBeacon('https://k.clarity.ms/collect', 'test')).toBe(true);
      expect(original).not.toHaveBeenCalled();
      expect(controller.stopForSignIn()).toBe(false);
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'sendBeacon', descriptor);
      else Reflect.deleteProperty(navigator, 'sendBeacon');
      warn.mockRestore();
    }
  });

  it('queues a stop for a pending SDK restart on a route change', () => {
    const controller = explore();
    controller.sync(true);
    vi.advanceTimersByTime(2000);
    const inactive = vi.fn();
    const active = vi.fn(() => { Object.assign(window, { clarity: inactive }); });
    Object.assign(window, { clarity: active });
    controller.stopForSignIn();
    expect(active.mock.calls).toEqual([['stop']]);
    expect(inactive.mock.calls).toEqual([['stop']]);
  });

  it('stays silent when clarityProjectId is unset, on loopback, on desktop, or under DNT', () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });

    // Unset config
    setLocationUrl('https://app.open-design.ai/explore');
    const c1 = createExploreClarityController({ isTestMode: false });
    c1.sync(true, { locale: 'en', pathname: '/explore' });
    vi.advanceTimersByTime(2000);
    expect(document.querySelector('script[data-openmotion-clarity="1"]')).toBeNull();

    // Loopback origin
    mountTrackingConfig('og123456');
    setLocationUrl('http://127.0.0.1:4173/explore');
    const c2 = createExploreClarityController({ isTestMode: false });
    c2.sync(true, { locale: 'en', pathname: '/explore' });
    vi.advanceTimersByTime(2000);
    expect(document.querySelector('script[data-openmotion-clarity="1"]')).toBeNull();

    // Desktop Electron shell
    setLocationUrl('https://app.open-design.ai/explore');
    (window as unknown as Record<string, unknown>).__OPENMOTION_DESKTOP__ = { platform: 'darwin' };
    const c3 = createExploreClarityController({ isTestMode: false });
    c3.sync(true, { locale: 'en', pathname: '/explore' });
    vi.advanceTimersByTime(2000);
    expect(document.querySelector('script[data-openmotion-clarity="1"]')).toBeNull();
    delete (window as unknown as Record<string, unknown>).__OPENMOTION_DESKTOP__;

    // DNT enabled
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '1' });
    const c4 = createExploreClarityController({ isTestMode: false });
    c4.sync(true, { locale: 'en', pathname: '/explore' });
    vi.advanceTimersByTime(2000);
    expect(document.querySelector('script[data-openmotion-clarity="1"]')).toBeNull();
  });

  it('defers script injection, sets Consent v2 with ad_Storage denied, and stops permanently when leaving Explore', () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });
    setLocationUrl('https://app.open-design.ai/explore');
    mountTrackingConfig('og987654');

    const controller = createExploreClarityController({ isTestMode: false });
    controller.sync(true, { locale: 'zh-CN', pathname: '/explore' });

    // Deferred: should not inject synchronously before idle timer fires.
    expect(controller.getState().scheduled).toBe(true);
    expect(document.querySelector('script[data-openmotion-clarity="1"]')).toBeNull();

    vi.advanceTimersByTime(400);

    const script = document.querySelector<HTMLScriptElement>('script[data-openmotion-clarity="1"]');
    expect(script).not.toBeNull();
    expect(script?.async).toBe(true);
    expect(script?.src).toBe('https://www.clarity.ms/tag/og987654');
    expect(controller.getState().started).toBe(true);

    const queued = ((window as unknown as { clarity?: { q?: unknown[][] } }).clarity?.q ?? []).map(args => Array.from(args));
    expect(queued).toContainEqual(['consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' }]);
    expect(queued).toContainEqual(['set', 'surface', 'opengame_explore']);
    expect(queued).toContainEqual(['set', 'locale', 'zh-CN']);
    expect(queued).toContainEqual(['set', 'page_path', '/explore']);

    // Leaving Explore into Studio immediately calls clarity('stop').
    controller.sync(false);
    expect(controller.getState().stopped).toBe(true);
    const afterStop = ((window as unknown as { clarity?: { q?: unknown[][] } }).clarity?.q ?? []).map(args => Array.from(args));
    expect(afterStop[afterStop.length - 1]).toEqual(['stop']);

    // Returning to Explore in the same SPA session does not resurrect Clarity (Plan A).
    const countBeforeReturn = afterStop.length;
    controller.sync(true, { locale: 'zh-CN', pathname: '/explore' });
    vi.advanceTimersByTime(2000);
    expect(((window as unknown as { clarity?: { q?: unknown[][] } }).clarity?.q ?? []).length).toBe(countBeforeReturn);
    expect(document.querySelectorAll('script[data-openmotion-clarity="1"]').length).toBe(1);
  });

  it('cancels deferred Clarity injection and stays stopped permanently if leaving Explore before idle load fires', () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });
    setLocationUrl('https://app.open-design.ai/explore');
    mountTrackingConfig('og555666');

    const controller = createExploreClarityController({ isTestMode: false });

    // An initial non-Explore sync(false) before ever visiting Explore must not lock out Explore.
    controller.sync(false);
    expect(controller.getState().stopped).toBe(false);

    controller.sync(true, { locale: 'en', pathname: '/explore' });
    expect(controller.getState().scheduled).toBe(true);

    // User immediately clicks into Studio before Clarity loads.
    controller.sync(false);
    vi.advanceTimersByTime(2000);

    expect(controller.getState().started).toBe(false);
    expect(controller.getState().scheduled).toBe(false);
    expect(controller.getState().stopped).toBe(true);
    expect(document.querySelector('script[data-openmotion-clarity="1"]')).toBeNull();

    // Returning to Explore in the same SPA session must not re-schedule or inject Clarity (Plan A).
    controller.sync(true, { locale: 'en', pathname: '/explore' });
    vi.advanceTimersByTime(2000);

    expect(controller.getState().started).toBe(false);
    expect(controller.getState().scheduled).toBe(false);
    expect(controller.getState().stopped).toBe(true);
    expect(document.querySelector('script[data-openmotion-clarity="1"]')).toBeNull();
  });
});
