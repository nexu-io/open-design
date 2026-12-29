import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  BROWSER_MEMORY_PRODUCT_DOMAINS,
  BROWSER_MEMORY_SIGNALS,
  getLatestMemorySnapshot,
  installBrowserMemoryMonitor,
  resetBrowserMemoryMonitorForTests,
  sanitizeMemoryRouteTemplate,
  sendBrowserMemorySignal,
  type BrowserMemorySample,
  type BrowserMemorySignalPayload,
  type MediaElementLike,
  type MemoryMonitorDocumentLike,
  type MemoryMonitorNavigatorLike,
  type MemoryMonitorPerformanceLike,
  type MemoryMonitorWindowLike,
} from '../../packages/observability/memory.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { browserMemorySignalsTotal } from '../../src/observability/browser-memory-metrics.ts';
import { renderPrometheusMetrics } from '../../src/observability/metrics.ts';
import { PRODUCT_ID } from '../../shared/product-identity.ts';
import { validProperties } from '../../tracking/core.ts';
import { omEvents } from '../../tracking/events.ts';

interface FakeTimerEnv {
  nowMs: number;
  pendingCount: () => number;
  advanceBy: (ms: number) => void;
  setTimeoutImpl: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutImpl: (id: ReturnType<typeof setTimeout>) => void;
}

function createFakeTimers(startMs = 1_700_000_000_000): FakeTimerEnv {
  let nowMs = startMs;
  let nextId = 1;
  const timers = new Map<number, { fireAt: number; cb: () => void }>();

  return {
    get nowMs() {
      return nowMs;
    },
    set nowMs(value: number) {
      nowMs = value;
    },
    pendingCount: () => timers.size,
    setTimeoutImpl(cb, ms) {
      const id = nextId++;
      timers.set(id, { fireAt: nowMs + Math.max(0, ms), cb });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutImpl(id) {
      timers.delete(id as unknown as number);
    },
    advanceBy(ms) {
      const target = nowMs + ms;
      while (true) {
        let nextKey: number | null = null;
        let nextFireAt = Infinity;
        for (const [key, entry] of timers.entries()) {
          if (entry.fireAt <= target && entry.fireAt < nextFireAt) {
            nextFireAt = entry.fireAt;
            nextKey = key;
          }
        }
        if (nextKey === null) break;
        const entry = timers.get(nextKey)!;
        timers.delete(nextKey);
        nowMs = entry.fireAt;
        entry.cb();
      }
      nowMs = target;
    },
  };
}

function createFakeDom(initial: {
  hidden?: boolean;
  cookie?: string;
  domNodes?: number;
  videos?: MediaElementLike[];
  audios?: MediaElementLike[];
  canvases?: number;
  search?: string;
  embedded?: boolean;
  webdriver?: boolean;
  doNotTrack?: string;
  globalPrivacyControl?: boolean;
  syntheticGlobal?: boolean;
  playwrightGlobal?: boolean;
} = {}) {
  const docListeners = new Map<string, Set<() => void>>();
  const winListeners = new Map<string, Set<() => void>>();
  const state = {
    hidden: initial.hidden ?? false,
    cookie: initial.cookie ?? '',
    domNodes: initial.domNodes ?? 120,
    videos: initial.videos ?? ([] as MediaElementLike[]),
    audios: initial.audios ?? ([] as MediaElementLike[]),
    canvases: initial.canvases ?? 1,
  };

  const doc: MemoryMonitorDocumentLike = {
    get hidden() {
      return state.hidden;
    },
    get cookie() {
      return state.cookie;
    },
    getElementsByTagName(tag: string) {
      if (tag === '*') return { length: state.domNodes };
      if (tag === 'video') return state.videos;
      if (tag === 'audio') return state.audios;
      if (tag === 'canvas') return { length: state.canvases };
      return { length: 0 };
    },
    addEventListener(type, listener) {
      const set = docListeners.get(type) ?? new Set();
      set.add(listener);
      docListeners.set(type, set);
    },
    removeEventListener(type, listener) {
      docListeners.get(type)?.delete(listener);
    },
  };

  const selfToken = {};
  const topToken = initial.embedded ? {} : selfToken;
  const win: MemoryMonitorWindowLike = {
    self: selfToken,
    top: topToken,
    location: { search: initial.search ?? '' },
    ...(initial.syntheticGlobal ? { __OD_SYNTHETIC__: true } : {}),
    ...(initial.playwrightGlobal ? { __playwright__binding__: true } : {}),
    addEventListener(type, listener) {
      const set = winListeners.get(type) ?? new Set();
      set.add(listener);
      winListeners.set(type, set);
    },
    removeEventListener(type, listener) {
      winListeners.get(type)?.delete(listener);
    },
  };

  const nav: MemoryMonitorNavigatorLike = {
    webdriver: initial.webdriver ?? false,
    doNotTrack: initial.doNotTrack ?? null,
    globalPrivacyControl: initial.globalPrivacyControl ?? false,
  };

  return {
    state,
    doc,
    win,
    nav,
    docListenerCount: (type: string) => docListeners.get(type)?.size ?? 0,
    winListenerCount: (type: string) => winListeners.get(type)?.size ?? 0,
    dispatchVisibility(hidden: boolean) {
      state.hidden = hidden;
      for (const fn of Array.from(docListeners.get('visibilitychange') ?? [])) fn();
    },
    dispatchPageHide() {
      for (const fn of Array.from(winListeners.get('pagehide') ?? [])) fn();
    },
  };
}

function createMemoryApi(usedMb: number, totalMb: number, limitMb: number) {
  const mib = 1024 * 1024;
  return {
    usedJSHeapSize: usedMb * mib,
    totalJSHeapSize: totalMb * mib,
    jsHeapSizeLimit: limitMb * mib,
  };
}

describe('@openmotion/observability/memory (OPEND-9243)', () => {
  afterEach(() => {
    resetBrowserMemoryMonitorForTests();
  });

  it('collects Chromium heap, 5m delta, DOM/active-media/canvas residency, and validates against omEvents schema', () => {
    const timers = createFakeTimers();
    let heapMb = 200;
    const perf: MemoryMonitorPerformanceLike = {
      get memory() {
        return createMemoryApi(heapMb, heapMb + 40, 2048);
      },
    };
    const fake = createFakeDom({
      domNodes: 420,
      canvases: 2,
      embedded: true,
      videos: [
        { currentSrc: 'blob:https://apps.open-design.ai/1', readyState: 4, getAttribute: () => null },
        { currentSrc: '', src: 'https://apps.open-design.ai/', readyState: 0, getAttribute: () => '' },
        { currentSrc: '', readyState: 2, getAttribute: () => null },
      ],
      audios: [
        { currentSrc: '', src: 'https://cdn.example.invalid/a.mp3', readyState: 0, getAttribute: () => 'https://cdn.example.invalid/a.mp3' },
        { currentSrc: '', src: '', readyState: 0, getAttribute: () => null },
      ],
    });

    const samples: BrowserMemorySample[] = [];
    installBrowserMemoryMonitor({
      surface: 'opentv_iframe',
      getProductDomain: () => 'tv',
      getRouteTemplate: () => '/opentv-app/projects/:id/canvas?token=secret#frag',
      sampleRate: 1,
      initialDelayMs: 0,
      intervalMs: 60_000,
      onSample: (sample) => samples.push(sample),
      win: fake.win,
      doc: fake.doc,
      nav: fake.nav,
      perf,
      now: () => timers.nowMs,
      random: () => 0,
      setTimeoutImpl: timers.setTimeoutImpl,
      clearTimeoutImpl: timers.clearTimeoutImpl,
    });

    assert.equal(samples.length, 1);
    assert.deepEqual(samples[0], {
      memory_api: 'chromium_performance_memory',
      used_js_heap_mb: 200,
      total_js_heap_mb: 240,
      js_heap_limit_mb: 2048,
      heap_utilization_pct: 9.8,
      dom_nodes: 420,
      media_elements: 5,
      active_media_elements: 3,
      canvas_elements: 2,
      product_domain: 'tv',
      surface: 'opentv_iframe',
      route_template: '/opentv-app/projects/:id/canvas',
      session_age_bucket: 'lt_10m',
      embedded: true,
    });
    assert.equal(validProperties(omEvents, 'renderer_memory_sample', samples[0]), true);
    assert.equal(getLatestMemorySnapshot()?.session_age_min, 0);

    // Advance 5 minutes with +45 MB growth -> heap_delta_5m_mb populated accurately.
    for (let i = 1; i <= 5; i += 1) {
      heapMb = 200 + i * 9;
      timers.advanceBy(60_000);
    }
    assert.equal(samples.length, 6);
    assert.equal(samples[4]!.heap_delta_5m_mb, undefined);
    assert.equal(samples[5]!.heap_delta_5m_mb, 45);
    assert.equal(validProperties(omEvents, 'renderer_memory_sample', samples[5]), true);

    // Verify negative delta after GC is accepted by schema as well.
    heapMb = 180;
    timers.advanceBy(60_000);
    assert.equal(samples[6]!.heap_delta_5m_mb, -29);
    assert.equal(validProperties(omEvents, 'renderer_memory_sample', samples[6]), true);
  });

  it('degrades cleanly on non-Chromium browsers without performance.memory and still collects DOM/media counts', () => {
    const timers = createFakeTimers();
    const fake = createFakeDom({
      domNodes: 310,
      canvases: 1,
      videos: [{ currentSrc: 'https://cdn.example.invalid/v.mp4', readyState: 1 }],
    });
    const samples: BrowserMemorySample[] = [];

    installBrowserMemoryMonitor({
      surface: 'studio_shell',
      getProductDomain: () => 'motion',
      getRouteTemplate: () => '/editor/:id',
      sampleRate: 1,
      initialDelayMs: 0,
      onSample: (sample) => samples.push(sample),
      win: fake.win,
      doc: fake.doc,
      nav: fake.nav,
      perf: {},
      now: () => timers.nowMs,
      random: () => 0,
      setTimeoutImpl: timers.setTimeoutImpl,
      clearTimeoutImpl: timers.clearTimeoutImpl,
    });

    assert.equal(samples.length, 1);
    assert.equal(samples[0]!.memory_api, 'unsupported');
    assert.equal('used_js_heap_mb' in samples[0]!, false);
    assert.equal('heap_delta_5m_mb' in samples[0]!, false);
    assert.equal(samples[0]!.dom_nodes, 310);
    assert.equal(samples[0]!.media_elements, 1);
    assert.equal(samples[0]!.active_media_elements, 1);
    assert.equal(samples[0]!.canvas_elements, 1);
    assert.equal(validProperties(omEvents, 'renderer_memory_sample', samples[0]), true);
  });

  it('pauses on document.hidden, resumes on visibilitychange, and cleans up timers and listeners on pagehide', () => {
    const timers = createFakeTimers();
    const fake = createFakeDom({ domNodes: 100 });
    const samples: BrowserMemorySample[] = [];

    installBrowserMemoryMonitor({
      surface: 'studio_shell',
      getProductDomain: () => 'explore',
      getRouteTemplate: () => '/explore',
      sampleRate: 1,
      initialDelayMs: 0,
      intervalMs: 60_000,
      onSample: (sample) => samples.push(sample),
      win: fake.win,
      doc: fake.doc,
      nav: fake.nav,
      perf: { memory: createMemoryApi(150, 200, 2048) },
      now: () => timers.nowMs,
      random: () => 0,
      setTimeoutImpl: timers.setTimeoutImpl,
      clearTimeoutImpl: timers.clearTimeoutImpl,
    });

    assert.equal(samples.length, 1);
    assert.equal(timers.pendingCount(), 1);
    assert.equal(fake.docListenerCount('visibilitychange'), 1);
    assert.equal(fake.winListenerCount('pagehide'), 1);

    // Hide page for 20 minutes: timer cleared, zero samples collected, active time frozen.
    fake.dispatchVisibility(true);
    assert.equal(timers.pendingCount(), 0);
    timers.advanceBy(20 * 60_000);
    assert.equal(samples.length, 1);

    // Resume page: timer re-armed; session_age_bucket reflects active time (<10m), not hidden 20m.
    fake.dispatchVisibility(false);
    assert.equal(timers.pendingCount(), 1);
    timers.advanceBy(60_000);
    assert.equal(samples.length, 2);
    assert.equal(samples[1]!.session_age_bucket, 'lt_10m');

    // Fire pagehide: timer cleared and both listeners removed so no callbacks ever fire again.
    fake.dispatchPageHide();
    assert.equal(timers.pendingCount(), 0);
    assert.equal(fake.docListenerCount('visibilitychange'), 0);
    assert.equal(fake.winListenerCount('pagehide'), 0);
    timers.advanceBy(5 * 60_000);
    assert.equal(samples.length, 2);
  });

  it('triggers memory_pressure_high after 2 consecutive high samples (>=75% or >=1024MB) and deduplicates per session', () => {
    const timers = createFakeTimers();
    let heapMb = 1600; // 78.1% of 2048MB
    let limitMb = 2048;
    const perf: MemoryMonitorPerformanceLike = {
      get memory() {
        return createMemoryApi(heapMb, Math.max(heapMb, 1700), limitMb);
      },
    };
    const fake = createFakeDom();
    const signals: BrowserMemorySignalPayload[] = [];
    const samples: BrowserMemorySample[] = [];

    // Also verify sampled-out sessions (sampleRate: 0) STILL fire threshold signals!
    installBrowserMemoryMonitor({
      surface: 'studio_shell',
      getProductDomain: () => 'tv',
      getRouteTemplate: () => '/studios/tv',
      sampleRate: 0,
      initialDelayMs: 0,
      intervalMs: 60_000,
      onSample: (sample) => samples.push(sample),
      onThresholdSignal: (payload) => signals.push(payload),
      win: fake.win,
      doc: fake.doc,
      nav: fake.nav,
      perf,
      now: () => timers.nowMs,
      random: () => 0.99,
      setTimeoutImpl: timers.setTimeoutImpl,
      clearTimeoutImpl: timers.clearTimeoutImpl,
    });

    assert.equal(samples.length, 0);
    // Single spike must NOT fire yet.
    assert.equal(signals.length, 0);

    // Drop below threshold -> consecutive counter resets.
    heapMb = 500;
    timers.advanceBy(60_000);
    assert.equal(signals.length, 0);

    // Trigger via absolute >= 1024 MB even when utilization < 75% (4096 MB limit).
    limitMb = 4096;
    heapMb = 1050;
    timers.advanceBy(60_000);
    assert.equal(signals.length, 0);

    heapMb = 1100;
    timers.advanceBy(60_000);
    assert.deepEqual(signals, [
      { signal: 'memory_pressure_high', product_domain: 'tv', surface: 'studio_shell' },
    ]);

    // Further high samples must NOT emit a second memory_pressure_high signal in this session.
    heapMb = 1800;
    timers.advanceBy(60_000);
    timers.advanceBy(60_000);
    assert.equal(signals.length, 1);
  });

  it('triggers memory_leak_suspected for monotonic >=10m heap growth (>=250MB) or DOM growth (>=5000) and ignores GC recoveries', () => {
    // 1. Heap leak path with recovery reset first, then sustained 10m monotonic growth.
    const timers = createFakeTimers();
    let heapMb = 100;
    const perf: MemoryMonitorPerformanceLike = {
      get memory() {
        return createMemoryApi(heapMb, heapMb + 50, 4096);
      },
    };
    const fake = createFakeDom({ domNodes: 200 });
    const signals: BrowserMemorySignalPayload[] = [];

    installBrowserMemoryMonitor({
      surface: 'opentv_iframe',
      getProductDomain: () => 'tv',
      getRouteTemplate: () => '/opentv-app/projects/:id/canvas',
      sampleRate: 1,
      initialDelayMs: 0,
      intervalMs: 60_000,
      onThresholdSignal: (payload) => signals.push(payload),
      win: fake.win,
      doc: fake.doc,
      nav: fake.nav,
      perf,
      now: () => timers.nowMs,
      random: () => 0,
      setTimeoutImpl: timers.setTimeoutImpl,
      clearTimeoutImpl: timers.clearTimeoutImpl,
    });

    // Rise for 5m, drop back (GC recovery), then rise for 5m -> 10m window is NOT monotonic, must NOT fire.
    for (let i = 1; i <= 5; i += 1) {
      heapMb = 100 + i * 40;
      timers.advanceBy(60_000);
    }
    heapMb = 120; // GC recovery drop
    timers.advanceBy(60_000);
    for (let i = 1; i <= 5; i += 1) {
      heapMb = 120 + i * 30;
      timers.advanceBy(60_000);
    }
    assert.equal(signals.length, 0);

    // Continue monotonic climb for 5 more minutes (total 10m contiguous monotonic window from 120 -> 420, +300MB).
    for (let i = 6; i <= 10; i += 1) {
      heapMb = 120 + i * 30;
      timers.advanceBy(60_000);
    }
    assert.deepEqual(signals, [
      { signal: 'memory_leak_suspected', product_domain: 'tv', surface: 'opentv_iframe' },
    ]);

    // Session dedupe: further growth does not re-emit.
    heapMb = 600;
    timers.advanceBy(60_000);
    assert.equal(signals.length, 1);

    // 2. Non-Chromium DOM leak path (>= 5000 net DOM nodes over >= 10 active minutes).
    resetBrowserMemoryMonitorForTests();
    const domTimers = createFakeTimers();
    const domFake = createFakeDom({ domNodes: 1000 });
    const domSignals: BrowserMemorySignalPayload[] = [];
    installBrowserMemoryMonitor({
      surface: 'studio_shell',
      getProductDomain: () => 'design',
      getRouteTemplate: () => '/design/projects/:id',
      sampleRate: 1,
      initialDelayMs: 0,
      intervalMs: 60_000,
      onThresholdSignal: (payload) => domSignals.push(payload),
      win: domFake.win,
      doc: domFake.doc,
      nav: domFake.nav,
      perf: {},
      now: () => domTimers.nowMs,
      random: () => 0,
      setTimeoutImpl: domTimers.setTimeoutImpl,
      clearTimeoutImpl: domTimers.clearTimeoutImpl,
    });

    for (let i = 1; i <= 9; i += 1) {
      domFake.state.domNodes = 1000 + i * 500;
      domTimers.advanceBy(60_000);
    }
    assert.equal(domSignals.length, 0);

    domFake.state.domNodes = 6000;
    domTimers.advanceBy(60_000);
    assert.deepEqual(domSignals, [
      { signal: 'memory_leak_suspected', product_domain: 'design', surface: 'studio_shell' },
    ]);
  });

  it('skips completely for webdriver, DNT, Sec-GPC, and synthetic traffic markers', () => {
    const cases = [
      { label: 'webdriver', opts: { webdriver: true } },
      { label: 'dnt', opts: { doNotTrack: '1' } },
      { label: 'gpc', opts: { globalPrivacyControl: true } },
      { label: 'query is_synthetic', opts: { search: '?is_synthetic=1' } },
      { label: 'cookie od_synthetic', opts: { cookie: 'od_synthetic=1' } },
      { label: 'window __OD_SYNTHETIC__', opts: { syntheticGlobal: true } },
      { label: 'playwright global', opts: { playwrightGlobal: true } },
    ];

    for (const testCase of cases) {
      resetBrowserMemoryMonitorForTests();
      const timers = createFakeTimers();
      const fake = createFakeDom(testCase.opts);
      let sampled = 0;

      installBrowserMemoryMonitor({
        surface: 'studio_shell',
        getProductDomain: () => 'explore',
        getRouteTemplate: () => '/explore',
        sampleRate: 1,
        initialDelayMs: 0,
        onSample: () => {
          sampled += 1;
        },
        win: fake.win,
        doc: fake.doc,
        nav: fake.nav,
        perf: { memory: createMemoryApi(300, 400, 2048) },
        now: () => timers.nowMs,
        random: () => 0,
        setTimeoutImpl: timers.setTimeoutImpl,
        clearTimeoutImpl: timers.clearTimeoutImpl,
      });

      timers.advanceBy(5 * 60_000);
      assert.equal(sampled, 0, `${testCase.label} must not emit samples`);
      assert.equal(timers.pendingCount(), 0, `${testCase.label} must not schedule timers`);
      assert.equal(getLatestMemorySnapshot(), null, `${testCase.label} must not populate snapshot`);
    }

    // Mid-session privacy/synthetic opt-out clears any previously cached snapshot and stops timers.
    resetBrowserMemoryMonitorForTests();
    const timers = createFakeTimers();
    const fake = createFakeDom();
    installBrowserMemoryMonitor({
      surface: 'studio_shell',
      getProductDomain: () => 'explore',
      getRouteTemplate: () => '/explore',
      sampleRate: 1,
      initialDelayMs: 0,
      intervalMs: 60_000,
      win: fake.win,
      doc: fake.doc,
      nav: fake.nav,
      perf: { memory: createMemoryApi(256, 300, 2048) },
      now: () => timers.nowMs,
      random: () => 0,
      setTimeoutImpl: timers.setTimeoutImpl,
      clearTimeoutImpl: timers.clearTimeoutImpl,
    });
    assert.ok(getLatestMemorySnapshot() !== null);
    fake.state.cookie = 'od_synthetic=1';
    timers.advanceBy(60_000);
    assert.equal(getLatestMemorySnapshot(), null);
    assert.equal(timers.pendingCount(), 0);
  });

  it('sanitizes route templates and rejects raw UUIDs, queries, and invalid beacon tuples', () => {
    assert.equal(sanitizeMemoryRouteTemplate('/editor/550e8400-e29b-41d4-a716-446655440000'), 'other');
    assert.equal(sanitizeMemoryRouteTemplate('/studios/tv/projects/:id?email=a@b.com'), '/studios/tv/projects/:id');
    assert.equal(sanitizeMemoryRouteTemplate('https://evil.example/a'), 'other');
    assert.equal(
      validProperties(omEvents, 'renderer_memory_sample', {
        memory_api: 'unsupported',
        dom_nodes: 10,
        media_elements: 0,
        active_media_elements: 0,
        canvas_elements: 0,
        product_domain: 'tv',
        surface: 'studio_shell',
        route_template: '/editor/550e8400-e29b-41d4-a716-446655440000',
        session_age_bucket: 'lt_10m',
        embedded: false,
      }),
      false,
    );

    const calls: Array<{ url: string; body?: string }> = [];
    sendBrowserMemorySignal(
      { signal: 'memory_pressure_high', product_domain: 'explore', surface: 'opentv_iframe' },
      {
        fetchImpl: async (url, init) => {
          calls.push({ url, body: init?.body });
        },
      },
    );
    assert.equal(calls.length, 0, 'disallowed (opentv_iframe, explore) tuple must not be sent');

    sendBrowserMemorySignal(
      { signal: 'memory_pressure_high', product_domain: 'tv', surface: 'opentv_iframe' },
      {
        endpoint: '/studio/_api/site/cloud-api/tracking/memory-signal',
        fetchImpl: async (url, init) => {
          calls.push({ url, body: init?.body });
        },
      },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, '/studio/_api/site/cloud-api/tracking/memory-signal');
    assert.deepEqual(JSON.parse(calls[0]!.body!), {
      signal: 'memory_pressure_high',
      product_domain: 'tv',
      surface: 'opentv_iframe',
    });
  });
});

function createTestApi(runtimeRoot: string, trackingEnabled = true) {
  return createApiApp({
    config: parseConfig({
      NODE_ENV: 'development',
      WORKER_ROLE: 'api',
      APP_PRODUCT: PRODUCT_ID,
      APP_DEPLOYMENT_MODE: 'cloud',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
      AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_BUCKET: 'openmotion',
    }),
    db: {} as unknown as Database,
    storage: {} as unknown as StoragePort,
    queues: {} as unknown as ApiQueuesPort,
    eventBus: {
      publish: async () => {},
      subscribe: () => () => {},
      checkHealth: async () => true,
    } as unknown as ApiEventBusPort,
    runtimeRoot,
    disableWelcomeBootstrap: true,
    trackingEnv: trackingEnabled
      ? {
          APP_TRACKING_ENABLED: '1',
          APP_TRACERT_SPM_A: '1',
          APP_TRACKING_ENV: 'test',
          APP_TRACKING_TEST_RUN_ID: '44444444-4444-4444-8444-444444444444',
        }
      : { APP_TRACKING_ENABLED: '0', APP_TRACKING_ENV: 'test' },
  });
}

async function readMemoryCounter(
  signal: string,
  productDomain: string,
  surface: string,
): Promise<number> {
  const metric = await browserMemorySignalsTotal.get();
  return (
    metric.values.find(
      (v) =>
        v.labels.signal === signal &&
        v.labels.product_domain === productDomain &&
        v.labels.surface === surface,
    )?.value ?? 0
  );
}

describe('POST /{cloud-api,motion-api}/tracking/memory-signal (OPEND-9243)', () => {
  it('enforces bounded allowlists, same-origin, size/type limits, synthetic/DNT bypass, and low Prometheus cardinality', async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'og-memory-sig-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const { app } = createTestApi(root);
    const headers = {
      'content-type': 'application/json',
      origin: 'https://apps.open-design.ai',
      'sec-fetch-site': 'same-origin',
    };
    const post = (url: string, body: string, hdrs: Record<string, string> = headers) =>
      app.request(url, { method: 'POST', headers: hdrs, body });

    const initialMetrics = await renderPrometheusMetrics();
    for (const signal of BROWSER_MEMORY_SIGNALS) {
      for (const domain of BROWSER_MEMORY_PRODUCT_DOMAINS) {
        assert.ok(
          initialMetrics.includes(
            `opengame_browser_memory_signals_total{signal="${signal}",product_domain="${domain}",surface="studio_shell"}`,
          ),
        );
      }
      assert.ok(
        initialMetrics.includes(
          `opengame_browser_memory_signals_total{signal="${signal}",product_domain="tv",surface="opentv_iframe"}`,
        ),
      );
    }

    // Valid cloud-api & motion-api increments
    const beforeTvPressure = await readMemoryCounter('memory_pressure_high', 'tv', 'opentv_iframe');
    assert.equal(
      (
        await post(
          'https://apps.open-design.ai/cloud-api/tracking/memory-signal',
          JSON.stringify({ signal: 'memory_pressure_high', product_domain: 'tv', surface: 'opentv_iframe' }),
        )
      ).status,
      204,
    );
    assert.equal(
      await readMemoryCounter('memory_pressure_high', 'tv', 'opentv_iframe'),
      beforeTvPressure + 1,
    );

    const beforeMotionLeak = await readMemoryCounter('memory_leak_suspected', 'motion', 'studio_shell');
    assert.equal(
      (
        await post(
          'https://apps.open-design.ai/motion-api/tracking/memory-signal',
          JSON.stringify({ signal: 'memory_leak_suspected', product_domain: 'motion', surface: 'studio_shell' }),
        )
      ).status,
      204,
    );
    assert.equal(
      await readMemoryCounter('memory_leak_suspected', 'motion', 'studio_shell'),
      beforeMotionLeak + 1,
    );

    // Synthetic patrol, DNT, Sec-GPC, and disabled server tracking return 204 without incrementing.
    const beforeBypass = await readMemoryCounter('memory_leak_suspected', 'tv', 'opentv_iframe');
    const validTvLeak = JSON.stringify({
      signal: 'memory_leak_suspected',
      product_domain: 'tv',
      surface: 'opentv_iframe',
    });
    assert.equal(
      (
        await post('https://apps.open-design.ai/cloud-api/tracking/memory-signal', validTvLeak, {
          ...headers,
          'x-od-synthetic': '1',
        })
      ).status,
      204,
    );
    assert.equal(
      (
        await post('https://apps.open-design.ai/cloud-api/tracking/memory-signal', validTvLeak, {
          ...headers,
          dnt: '1',
        })
      ).status,
      204,
    );
    assert.equal(
      (
        await post('https://apps.open-design.ai/cloud-api/tracking/memory-signal', validTvLeak, {
          ...headers,
          'sec-gpc': '1',
        })
      ).status,
      204,
    );
    const { app: disabledApp } = createTestApi(root, false);
    assert.equal(
      (
        await disabledApp.request('https://apps.open-design.ai/cloud-api/tracking/memory-signal', {
          method: 'POST',
          headers,
          body: validTvLeak,
        })
      ).status,
      204,
    );
    assert.equal(
      await readMemoryCounter('memory_leak_suspected', 'tv', 'opentv_iframe'),
      beforeBypass,
    );

    // Reject invalid signal/domain/surface, disallowed pair, high-cardinality/PII keys, cross-origin, non-JSON, oversized.
    assert.equal(
      (
        await post(
          'https://apps.open-design.ai/cloud-api/tracking/memory-signal',
          JSON.stringify({ signal: 'oom_free_text', product_domain: 'tv', surface: 'opentv_iframe' }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await post(
          'https://apps.open-design.ai/cloud-api/tracking/memory-signal',
          JSON.stringify({ signal: 'memory_pressure_high', product_domain: 'explore', surface: 'opentv_iframe' }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await post(
          'https://apps.open-design.ai/cloud-api/tracking/memory-signal',
          JSON.stringify({
            signal: 'memory_pressure_high',
            product_domain: 'tv',
            surface: 'opentv_iframe',
            route: '/projects/secret-123',
            user_id: 'u-secret',
          }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await post('https://apps.open-design.ai/cloud-api/tracking/memory-signal', validTvLeak, {
          ...headers,
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await post('https://apps.open-design.ai/cloud-api/tracking/memory-signal', 'plain', {
          origin: 'https://apps.open-design.ai',
          'sec-fetch-site': 'same-origin',
          'content-type': 'text/plain',
        })
      ).status,
      415,
    );
    assert.equal(
      (
        await post(
          'https://apps.open-design.ai/cloud-api/tracking/memory-signal',
          JSON.stringify({ signal: 'x'.repeat(300), product_domain: 'tv', surface: 'studio_shell' }),
        )
      ).status,
      413,
    );

    const finalMetrics = await renderPrometheusMetrics();
    assert.ok(!finalMetrics.includes('oom_free_text'));
    assert.ok(!finalMetrics.includes('u-secret'));
    assert.ok(!finalMetrics.includes('secret-123'));

    // Verify total emitted series stays strictly < 30.
    const metric = await browserMemorySignalsTotal.get();
    assert.ok(metric.values.length < 30, `expected < 30 memory signal series, got ${metric.values.length}`);
  });
});
