import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { switchWorkspace } from '../../web/src/api/cloud';
import { subscribeEvents } from '../../web/src/api/sse';
import { watchBannerVideo } from '../../web/src/components/home/bannerVideo';
import { CloudStudio } from '../../web/src/layouts/CloudStudio';
import { initializeStore, useAppStore } from '../../web/src/store/useAppStore';
import { syncHostVisibility } from '../../web/src/utils/pageVisibility';

afterEach(() => {
  switchWorkspace();
  syncHostVisibility(message(true));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function message(visible: boolean, source = window.parent, origin = window.location.origin) {
  return new MessageEvent('message', { source, origin, data: { type: 'opentv:host-sync', visible } });
}

function embed() {
  const parent = document.createElement('iframe');
  document.body.append(parent);
  vi.stubGlobal('parent', parent.contentWindow);
  const send = (visible: boolean) => window.dispatchEvent(message(visible));
  return { parent, send };
}

it('combines host, browser and frame visibility, releases video buffers and cancels stream retries', () => {
  vi.useFakeTimers();
  const { parent, send } = embed();
  let hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const hide = (value: boolean) => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const disconnect = vi.fn();
  let intersect: (visible: boolean) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      intersect = visible => callback([{ isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    observe() {}
    disconnect = disconnect;
  });
  const sources: Array<EventTarget & { close: () => void }> = [];
  vi.stubGlobal('EventSource', class extends EventTarget {
    close = vi.fn();
    constructor() { super(); sources.push(this); }
  });
  const video = document.createElement('video');
  video.play = vi.fn().mockResolvedValue(undefined);
  video.pause = vi.fn();
  video.load = vi.fn();
  const stopVideo = watchBannerVideo(video, 'preview.mp4', true);
  const stopStream = subscribeEvents(vi.fn(), null, { pauseWhenHidden: true });
  try {
    expect(video.play).toHaveBeenCalledTimes(1);
    window.dispatchEvent(message(false, window));
    window.dispatchEvent(message(false, window.parent, 'https://other.example'));
    expect(video.hasAttribute('src')).toBe(true);
    send(false);
    expect(video.pause).toHaveBeenCalledOnce();
    expect(video.hasAttribute('src')).toBe(false);
    expect(video.load).toHaveBeenCalledOnce();
    expect(sources[0].close).toHaveBeenCalledOnce();
    hide(true);
    intersect!(false);
    send(true);
    hide(false);
    expect(sources).toHaveLength(1);
    expect(video.hasAttribute('src')).toBe(false);
    intersect!(true);
    expect(sources).toHaveLength(2);
    expect(video.getAttribute('src')).toBe('preview.mp4');
    expect(video.play).toHaveBeenCalledTimes(2);
    const baselineTimers = vi.getTimerCount();
    sources[1].dispatchEvent(new Event('error'));
    expect(vi.getTimerCount()).toBe(baselineTimers + 1);
    hide(true);
    expect(vi.getTimerCount()).toBe(baselineTimers);
    expect(video.load).toHaveBeenCalledTimes(2);
    send(false);
    hide(false);
    window.dispatchEvent(new Event('opentv:service-recovered'));
    expect(sources).toHaveLength(2);
    send(true);
    send(true);
    expect(sources).toHaveLength(3);
  } finally {
    stopVideo();
    stopStream();
    parent.remove();
  }
  expect(disconnect).toHaveBeenCalledOnce();
  expect(sources[2].close).toHaveBeenCalledOnce();
  hide(true);
  hide(false);
  expect(sources).toHaveLength(3);
  expect(video.load).toHaveBeenCalledTimes(2);
});

it('keeps standalone command streams live in background tabs', () => {
  const close = vi.fn();
  vi.stubGlobal('EventSource', class extends EventTarget { close = close; });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const stop = subscribeEvents(vi.fn());
  document.dispatchEvent(new Event('visibilitychange'));
  expect(close).not.toHaveBeenCalled();
  stop();
  expect(close).toHaveBeenCalledOnce();
});

it('honors an early hidden handshake and aborts the cloud stream on hide and unmount', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { parent, send } = embed();
  syncHostVisibility(message(false));
  switchWorkspace('ws');
  const app = initializeStore({ get: () => null, set() {} });
  useAppStore.setState({ handleAppEvent: vi.fn() });
  const requests: AbortSignal[] = [];
  vi.stubGlobal('EventSource', { CONNECTING: 0, OPEN: 1, CLOSED: 2 });
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    requests.push(init.signal!);
    return new Promise(() => {});
  });
  const root = createRoot(document.createElement('div'));
  try {
    await act(() => root.render(createElement(MemoryRouter, {}, createElement(CloudStudio))));
    expect(requests).toHaveLength(0);
    send(true);
    expect(requests).toHaveLength(1);
    send(false);
    expect(requests[0].aborted).toBe(true);
    send(true);
    expect(requests).toHaveLength(2);
  } finally {
    act(() => root.unmount());
    await app.dispose();
    parent.remove();
  }
  expect(requests[1].aborted).toBe(true);
});
