// @vitest-environment happy-dom
import { webPerformance, type PluginContext } from '@powerformer/tracert';
import { afterEach, expect, it, vi } from 'vitest';
import { notifyStudioRouteCommit, performancePagePath, studioPerformance } from './studioPerformance';

afterEach(() => {
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  ['/', '/studio'],
  ['/studio/?token=hidden', '/studio'],
  ['/studios/game/', '/studio/game'],
  ['/studio/game/app/play/private#source', '/studio/game/play/:slug'],
  ['/studio/editor/secret?session=x', '/studio/editor/:projectId'],
  ['/studio/agent/my-chat', '/studio/agent/:chatId'],
  ['/studio/zh-CN/studios/design/projects/id', '/studio/design/projects/:projectId'],
  ['/studio/unknown-id/secret', '/studio/other'],
])('normalizes %s without forwarding dynamic values', (input, expected) => {
  expect(performancePagePath(input)).toBe(expected);
});

function start() {
  const samples: Record<string, unknown>[] = [];
  let hide: (() => void) | undefined;
  const stop = studioPerformance(webPerformance({ softNavigation: true, navigation: false, vitals: false })).setup({
    capture: (event: string, props: Record<string, unknown>) => {
      if (event === 'page_performance') samples.push(props);
    },
    onBeforeUnload: (fn: () => void) => { hide = fn; return () => { hide = undefined; }; },
    getPageContext: () => ({}),
    getIdentitySnapshot: () => ({}),
    getViewId: () => undefined,
    getExcludedEndpoints: () => [],
    getPageMode: () => undefined,
  } as unknown as PluginContext);
  return { samples, hide: () => hide?.(), stop };
}

function commit(path: string) {
  history.replaceState(null, '', path);
  notifyStudioRouteCommit();
}

it('keeps SDK load/final IDs, ignores repeated commits and covers POP and BFCache without an extra view', () => {
  vi.useFakeTimers();
  vi.stubGlobal('PerformanceObserver', undefined);
  const { samples, hide, stop } = start();
  try {
    document.body.dispatchEvent(new Event('load', { bubbles: true }));
    vi.advanceTimersByTime(1);
    commit('/?token=secret');
    commit('/studio/agent/');
    commit('/studio/game');
    notifyStudioRouteCommit();
    commit('/studio/game#hash');
    commit('/');
    hide();
    hide();
    expect(samples).toMatchObject([
      { page_path: '/studio', stage: 'load', sample_seq: 1, long_task_count: 0 },
      { page_path: '/studio', stage: 'final', sample_seq: 2 },
      { page_path: '/studio/game', from_path: '/studio', stage: 'final', sample_seq: 1 },
      { page_path: '/studio', from_path: '/studio/game', stage: 'final', sample_seq: 1 },
    ]);
    expect(samples[0].perf_id).toBe(samples[1].perf_id);
    expect(new Set(samples.map(sample => sample.perf_id)).size).toBe(3);
    document.body.dispatchEvent(Object.assign(new Event('pageshow', { bubbles: true }), { persisted: true }));
    notifyStudioRouteCommit();
    hide();
    expect(samples).toHaveLength(5);
    expect(samples[4]).toMatchObject({ page_path: '/studio', perf_id: samples[3].perf_id, sample_seq: 2 });
    expect(JSON.stringify(samples)).not.toMatch(/secret|loaf_scripts/);
  } finally {
    stop?.();
  }
});

it('drains only the three slowest distinct Studio scripts, redacts URLs and isolates route windows', () => {
  const disconnect = vi.fn();
  const records = [{
    startTime: 0,
    scripts: [
      ...[10, 100, 90, 80, 70].map(duration => ({
        sourceURL: '/editor-assets/chunk' + (duration === 10 ? 100 : duration) + '-aBc123_4.js?token=secret#id',
        duration, forcedStyleAndLayoutDuration: 13.2,
      })),
      { sourceURL: 'https://private.example/editor-assets/private-abcdefgh.js', duration: 500 },
      { sourceURL: '/projects/secret/code.js', duration: 900 },
    ],
  }];
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = ['long-animation-frame'];
    observe = vi.fn();
    takeRecords = () => records.splice(0);
    disconnect = disconnect;
  });
  const { samples, hide, stop } = start();
  commit('/editor/secret');
  commit('/editor/another-secret');
  hide();
  stop?.();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(samples[0].loaf_scripts).toEqual([100, 90, 80].map(duration => ({
    path: '/editor-assets/chunk' + duration + '-aBc123_4.js', duration_ms: duration, forced_style_and_layout_ms: 13,
  })));
  expect(samples[1].loaf_scripts).toBeUndefined();
  expect(samples[2].from_path).toBe('/studio/editor/:projectId');
  expect(JSON.stringify(samples)).not.toMatch(/private|secret|token/);
});

it('retains performance reporting if LoAF registration throws', () => {
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = ['long-animation-frame'];
    observe() { throw new Error('unsupported'); }
    disconnect() {}
  });
  const { samples, hide, stop } = start();
  hide();
  stop?.();
  expect(samples).toMatchObject([{ page_path: '/studio', long_task_count: 0 }]);
});
