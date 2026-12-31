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

it.each(['shorts', 'marketing', 'ads', 'explainer', '3d'])('keeps specialty studio %s distinct', id => {
  expect(performancePagePath('/studio/studios/' + id + '/private')).toBe('/studio/' + id);
  expect(performancePagePath('/' + id + '/')).toBe('/studio/' + id);
});

it('rotates for recognized destinations only and keeps query IDs local', () => {
  history.replaceState(null, '', '/studio/agent?mode=coding&token=secret');
  const { samples, hide, stop } = start();
  try {
    commit('/studio/agent?mode=coding&token=changed');
    commit('/studio/agent?mode=research');
    commit('/studio/agent?mode=image');
    commit('/studio/agent?mode=secret');
    commit('/studio/agent?mode=unknown');
    commit('/studio/agent?mode=game');
    commit('/studio/studios/game?view=news');
    commit('/studio/studios/game?view=templates');
    commit('/studio/studios/game?game=secret-a');
    commit('/studio/studios/game?id=secret-a&view=news');
    commit('/studio/studios/game?game=secret-b');
    commit('/studio/agent?chat=secret-c');
    hide();
    expect(samples.map(sample => sample.page_path)).toEqual([
      '/studio/agent/coding', '/studio/agent/research', '/studio/agent/image', '/studio',
      '/studio/game', '/studio/game/news', '/studio/game/templates',
      '/studio/game/:gameId', '/studio/game/:gameId', '/studio/agent/:chatId',
    ]);
    expect(new Set(samples.map(sample => sample.perf_id)).size).toBe(samples.length);
    expect(JSON.stringify(samples)).not.toMatch(/secret|token|unknown|changed/);
  } finally {
    stop?.();
  }
});

it('includes navigation work spanning the reset and excludes work completed before it', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(100);
  const records: unknown[] = [];
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = ['long-animation-frame'];
    observe() {}
    takeRecords = () => records.splice(0);
    disconnect() {}
  });
  const { samples, hide, stop } = start();
  const script = (name: string, startTime: number, duration: number) => ({
    sourceURL: '/editor-assets/' + name + '-abcdefgh.js', startTime, duration,
  });
  try {
    commit('/studio/game');
    records.push(
      { startTime: 0, duration: 100, scripts: [script('stale', 0, 100)] },
      { startTime: 10, duration: 175, scripts: [script('previous', 10, 75), script('navigation', 90, 91)] },
      { startTime: 185, duration: 95, scripts: [script('following', 187, 90)] },
    );
    hide();
    expect(samples[0].loaf_scripts).toBeUndefined();
    expect(samples[1]).toMatchObject({
      page_path: '/studio/game',
      loaf_scripts: [
        { path: '/editor-assets/navigation-abcdefgh.js', duration_ms: 91 },
        { path: '/editor-assets/following-abcdefgh.js', duration_ms: 90 },
      ],
    });
  } finally {
    stop?.();
    now.mockRestore();
  }
});
