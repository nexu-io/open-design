// @vitest-environment happy-dom
import { notifyStudioRouteCommit } from './studioPerformance';
import { apiUrl } from '../../../shared/api-paths';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_REQUEST } from '../../../packages/observability/auth-privacy';
import { currentProductId } from '../../../shared/product-identity';
import {
  captureTracertEvent,
  configureTracert,
  flushTracert,
  getActiveCloudLens,
  getTracertStatus,
  resetTracertForTests,
  resetTracertIdentity,
  sanitizeTracertProperties,
  setTracertEnabled,
  setTracertSdkLoaderForTests,
  syncTracertIdentity,
  type TracertClientLike,
  type TracertModuleLike,
} from './tracertClient';
import {
  initBrowserObservability,
  resetBrowserObservabilityForTests,
  type SentryBrowserSdkLike,
} from '@openmotion/observability/browser';
import {
  TRACKING_RUNTIME_CONFIG_ELEMENT_ID,
  buildBrowserTrackingRuntimeConfig,
} from '../../../shared/tracking-runtime-config';
import {
  initializeTracking,
  resetMotionTrackingForTests,
  trackMotion,
} from './tracking';
import {
  resetMotionTrackingIdentity,
  syncMotionTrackingIdentity,
} from './trackingIdentity';
import { getBrowserTrackingDeviceId } from './trackingDeviceId';

function createFakeTracertModule() {
  const calls = {
    init: [] as unknown[],
    capture: [] as Array<{ event: string; props: unknown; options: unknown }>,
    identify: [] as Array<{ id: string; traits: unknown }>,
    reset: 0,
    setContext: [] as Array<{ scope: string; props: unknown }>,
    clearContext: [] as string[],
    setConsent: [] as string[],
    flush: 0,
    destroy: 0,
  };

  class FakeTracert implements TracertClientLike {
    init(config: unknown) {
      calls.init.push(config);
      return this;
    }
    capture(event: string, props?: Record<string, unknown>, options?: unknown) {
      calls.capture.push({ event, props, options });
      return { status: 'accepted', id: 'fake-id' };
    }
    identify(id: string, traits?: Record<string, unknown>) {
      calls.identify.push({ id, traits });
    }
    reset() {
      calls.reset += 1;
    }
    setContext(scope: string, props: Record<string, unknown>) {
      calls.setContext.push({ scope, props });
    }
    clearContext(scope: string) {
      calls.clearContext.push(scope);
    }
    setConsent(consent: string) {
      calls.setConsent.push(consent);
    }
    async flush() {
      calls.flush += 1;
      return { status: 'confirmed' as const, accepted: 0, duplicate: 0, rejected: 0, dropped: 0, pending: 0 };
    }
    destroy() {
      calls.destroy += 1;
    }
  }

  return { calls, mod: { Tracert: FakeTracert } };
}

beforeEach(() => {
  resetTracertForTests();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  resetTracertForTests();
  Reflect.deleteProperty(navigator, 'doNotTrack');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('tracertClient adapter', () => {
  it('never loads the SDK when unconfigured (self-hosted default)', () => {
    const loader = vi.fn(async () => createFakeTracertModule().mod);
    setTracertSdkLoaderForTests(loader);

    configureTracert(null, true);
    captureTracertEvent('ui_click', { page_name: 'home', area: 'header', element: 'open_pricing' }, {
      eventId: crypto.randomUUID(),
      occurredAt: new Date(),
    });

    expect(loader).not.toHaveBeenCalled();
    expect(getTracertStatus()).toEqual({ configured: false, loaded: false, enabled: false, queued: 0 });
  });

  it('strips undefined and non-finite property values defensively', () => {
    expect(
      sanitizeTracertProperties({
        page_name: 'explore',
        area: 'hub_videos',
        hub_id: undefined,
        position: 2,
        bad_nan: Number.NaN,
        bad_inf: Number.POSITIVE_INFINITY,
        signed_in: true,
        nullable: null,
        nested_ignored: { a: 1 },
      }),
    ).toEqual({
      page_name: 'explore',
      area: 'hub_videos',
      position: 2,
      signed_in: true,
      nullable: null,
    });
  });

  it('buffers early events and identity while the SDK chunk loads, and replays in order', async () => {
    const { calls, mod } = createFakeTracertModule();
    let resolveLoad!: (value: typeof mod) => void;
    setTracertSdkLoaderForTests(
      () => new Promise<typeof mod>((resolve) => { resolveLoad = resolve; }),
    );

    configureTracert({ spmA: 42, environment: 'prod', appVersion: '0.1.0' }, true);
    syncTracertIdentity({
      signedIn: true,
      userId: 'app-user-123',
      workspaceId: 'ext-ws-9',
      workspaceRole: 'owner',
      planTier: 'plus',
    });

    const eventId = '11111111-1111-4111-8111-111111111111';
    const occurredAt = new Date('2026-11-26T04:00:00.000Z');
    captureTracertEvent(
      'ui_click',
      { page_name: 'explore', area: 'hub_videos', element: 'open_detail', hub_id: undefined },
      { eventId, occurredAt },
    );

    expect(getTracertStatus()).toMatchObject({ configured: true, loaded: false, enabled: true });

    resolveLoad(mod);
    await flushTracert();

    expect(calls.init).toHaveLength(1);
    expect(calls.init[0]).toMatchObject({
      spmA: 42,
      environment: 'prod',
      appVersion: '0.1.0',
      enabled: true,
      consent: { initial: 'granted' },
      autoClick: true,
      autoExpo: true,
      autoSubmit: true,
      autoChange: true,
      autoDeadClick: true,
      spmPre: true,
    });
    // Explicitly force-syncs consent after init and sets runtime context.
    expect(calls.setConsent).toEqual(['granted']);
    expect(calls.setContext[0]?.scope).toBe('runtime');
    expect(calls.setContext[0]?.props).toMatchObject({
      product: currentProductId(),
      entrypoint: 'studio',
      runtime: 'browser',
      capture_source: 'explicit',
      env: 'prod',
      app_version: '0.1.0',
    });

    // Replayed identity + deduplicated user context + sanitized capture with matching eventId.
    expect(calls.identify).toEqual([{ id: 'app-user-123', traits: undefined }]);
    expect(calls.setContext.find((entry) => entry.scope === 'user')?.props).toEqual({
      workspace_id: 'ext-ws-9',
      workspace_role: 'owner',
      plan_tier: 'plus',
    });
    expect(calls.capture).toEqual([
      {
        event: 'ui_click',
        props: { page_name: 'explore', area: 'hub_videos', element: 'open_detail' },
        options: { uuid: eventId, timestamp: occurredAt },
      },
    ]);

    // Session expiry after authentication clears user context AND resets SDK identity once,
    // while a subsequent signed-out update while already anonymous does NOT call reset() again.
    syncTracertIdentity({ signedIn: false });
    expect(calls.reset).toBe(1);
    expect(calls.clearContext).toContain('user');

    syncTracertIdentity({ signedIn: false });
    expect(calls.reset).toBe(1);

    // Explicit sign-out calls reset().
    resetTracertIdentity();
    expect(calls.reset).toBe(2);

    // Disabling calls setConsent('denied') to wipe memory + cross-page outbox.
    setTracertEnabled(false);
    expect(calls.setConsent).toEqual(['granted', 'denied']);
  });

  it('preserves in-flight initialization for equivalent configs and restarts load when config genuinely changes', async () => {
    const first = createFakeTracertModule();
    const second = createFakeTracertModule();
    const resolvers: Array<(value: typeof first.mod) => void> = [];
    const loader = vi.fn(
      () => new Promise<typeof first.mod>((resolve) => {
        resolvers.push(resolve);
      }),
    );
    setTracertSdkLoaderForTests(loader);

    // Simulate account hydration parsing the injected config tag first, then tracking init
    // parsing the exact same tag into a second distinct object while import() is still pending.
    configureTracert({ spmA: 3, environment: 'test', appVersion: '0.1.0' }, true);
    syncTracertIdentity({ signedIn: true, userId: 'app-user-race', workspaceId: 'ws-race' });
    configureTracert({ spmA: 3, environment: 'test', appVersion: '0.1.0' }, true);
    const eventId = '33333333-3333-4333-8333-333333333333';
    captureTracertEvent('session_start', {}, { eventId, occurredAt: new Date('2026-11-26T09:00:00.000Z') });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(resolvers).toHaveLength(1);
    resolvers[0]!(first.mod);
    await flushTracert();

    expect(getTracertStatus()).toEqual({ configured: true, loaded: true, enabled: true, queued: 0 });
    expect(first.calls.init).toHaveLength(1);
    expect(first.calls.identify).toEqual([{ id: 'app-user-race', traits: undefined }]);
    expect(first.calls.capture).toHaveLength(1);

    // Now test genuinely changed config while a load is in flight: stale import must be ignored
    // and the new config must start a fresh load immediately.
    resetTracertForTests();
    resolvers.length = 0;
    loader.mockClear();
    setTracertSdkLoaderForTests(loader);

    configureTracert({ spmA: 3, environment: 'test', appVersion: '0.1.0' }, true);
    configureTracert({ spmA: 99, environment: 'prod', appVersion: '0.2.0' }, true);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(resolvers).toHaveLength(2);

    // Resolve stale first load first (must be ignored), then resolve second load.
    resolvers[0]!(first.mod);
    await Promise.resolve();
    expect(getTracertStatus().loaded).toBe(false);

    resolvers[1]!(second.mod);
    await flushTracert();
    expect(getTracertStatus()).toMatchObject({ configured: true, loaded: true, enabled: true });
    expect(second.calls.init).toHaveLength(1);
    expect(second.calls.init[0]).toMatchObject({ spmA: 99, environment: 'prod', appVersion: '0.2.0' });
  });

  it('integrates cleanly with the real @powerformer/tracert SDK over Collector v1', async () => {
    const sentRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          batch?: Array<{ id: string }>;
        };
        sentRequests.push({ url: String(url), body: parsed });
        const results = (parsed.batch ?? []).map((item, index) => ({
          index,
          id: item.id,
          status: 'accepted',
        }));
        return new Response(
          JSON.stringify({ schema_version: 1, request_id: `req-${sentRequests.length}`, results }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      }),
    );

    const realMod = (await import('@powerformer/lens/plugins/tracert/sync')).bundledTracertModule;
    setTracertSdkLoaderForTests(async () => realMod as unknown as { Tracert: new () => TracertClientLike });

    configureTracert(
      { spmA: 77, endpoint: 'http://127.0.0.1:4173/t/events', environment: 'test', appVersion: '0.1.0-test' },
      true,
    );
    await flushTracert();

    const eventId = '22222222-2222-4222-8222-222222222222';
    const occurredAt = new Date('2026-11-26T04:10:00.000Z');
    syncTracertIdentity({
      signedIn: true,
      userId: 'app-user-real-1',
      workspaceId: 'ext-ws-real-1',
      workspaceRole: 'editor',
      planTier: 'pro',
    });
    captureTracertEvent(
      'ui_click',
      { page_name: 'explore', area: 'hub_videos', element: 'open_detail', hub_id: undefined },
      { eventId, occurredAt },
    );

    const original = location.href;
    try {
      history.pushState(null, '', '/studio/editor/private-id?token=secret');
      notifyStudioRouteCommit();
      notifyStudioRouteCommit();
      history.replaceState(null, '', '/studio/game');
      notifyStudioRouteCommit();
    } finally {
      history.replaceState(null, '', original);
    }
    await flushTracert();

    expect(sentRequests.length).toBeGreaterThanOrEqual(1);
    expect(sentRequests[0]?.url).toBe('http://127.0.0.1:4173/t/events');
    const envelopes = sentRequests.flatMap((req) => (req.body.batch as Array<Record<string, unknown>>) ?? []);
    const finals = envelopes.filter(env => env.event === 'page_performance')
      .map(env => env.properties as Record<string, unknown>).filter(props => props.stage === 'final');
    expect(finals).toMatchObject([
      { page_path: '/studio', navigation_scope: 'hard' },
      { page_path: '/studio/editor/:projectId', navigation_scope: 'soft', app_version: '0.1.0-test' },
    ]);
    expect(envelopes.some(env => env.event === 'page_view' || env.event === 'page_leave')).toBe(false);
    expect(JSON.stringify(finals)).not.toMatch(/private-id|secret/);
    const identifyEnv = envelopes.find((env) => env.type === 'identify');
    const captureEnv = envelopes.find((env) => env.type === 'capture' && env.event === 'ui_click');

    expect(identifyEnv).toBeDefined();
    expect((identifyEnv?.identity as Record<string, unknown>)?.user_id).toBe('app-user-real-1');

    expect(captureEnv).toBeDefined();
    expect(captureEnv?.id).toBe(eventId);
    expect(captureEnv?.occurred_at).toBe(occurredAt.toISOString());
    expect((captureEnv?.identity as Record<string, unknown>)?.user_id).toBe('app-user-real-1');
    expect((captureEnv?.identity as Record<string, unknown>)?.device_id).toBeTruthy();
    expect(captureEnv?.properties).toMatchObject({
      product: currentProductId(),
      entrypoint: 'studio',
      env: 'test',
      app_version: '0.1.0-test',
      workspace_id: 'ext-ws-real-1',
      workspace_role: 'editor',
      plan_tier: 'pro',
      page_name: 'explore',
      area: 'hub_videos',
      element: 'open_detail',
    });
    expect('hub_id' in (captureEnv?.properties as Record<string, unknown>)).toBe(false);
  });

  it('clears persisted SDK user_id on session expiry (same-tab and across reloads) while preserving anonymous reload continuity', async () => {
    const envelopes: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          batch?: Array<{ id: string } & Record<string, unknown>>;
        };
        const batch = parsed.batch ?? [];
        envelopes.push(...batch);
        return new Response(
          JSON.stringify({
            schema_version: 1,
            request_id: `req-${envelopes.length}`,
            results: batch.map((item, index) => ({ index, id: item.id, status: 'accepted' })),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const realMod = (await import('@powerformer/lens/plugins/tracert/sync')).bundledTracertModule;
    const config = {
      spmA: 3,
      endpoint: 'http://127.0.0.1:4173/t/events',
      environment: 'test' as const,
      appVersion: '0.1.0-test',
    };
    const simulatePageReload = () => {
      const persisted = Array.from({ length: localStorage.length }, (_, i) => {
        const key = localStorage.key(i)!;
        return [key, localStorage.getItem(key)!] as const;
      });
      resetTracertForTests();
      localStorage.clear();
      for (const [k, v] of persisted) localStorage.setItem(k, v);
      setTracertSdkLoaderForTests(async () => realMod as unknown as { Tracert: new () => TracertClientLike });
      configureTracert(config, true);
    };

    // 1. Genuinely anonymous visitor: reload while signed out keeps the same device_id & anonymous_id.
    setTracertSdkLoaderForTests(async () => realMod as unknown as { Tracert: new () => TracertClientLike });
    configureTracert(config, true);
    await flushTracert();
    syncTracertIdentity({ signedIn: false });
    const anonId1 = '44444444-4444-4444-8444-444444444441';
    captureTracertEvent('session_start', {}, { eventId: anonId1, occurredAt: new Date() });
    await flushTracert();

    simulatePageReload();
    await flushTracert();
    syncTracertIdentity({ signedIn: false });
    const anonId2 = '44444444-4444-4444-8444-444444444442';
    captureTracertEvent('session_start', {}, { eventId: anonId2, occurredAt: new Date() });
    await flushTracert();

    const anonEv1 = envelopes.find((e) => e.id === anonId1)?.identity as Record<string, unknown>;
    const anonEv2 = envelopes.find((e) => e.id === anonId2)?.identity as Record<string, unknown>;
    expect(anonEv1.user_id).toBeNull();
    expect(anonEv2.user_id).toBeNull();
    expect(anonEv2.device_id).toBe(anonEv1.device_id);
    expect(anonEv2.anonymous_id).toBe(anonEv1.anonymous_id);

    // 2. Alice signs in, then session expires in the same tab without clicking Sign Out.
    syncTracertIdentity({
      signedIn: true,
      userId: 'amr_alice_expiry',
      workspaceId: 'ws_alice',
      workspaceRole: 'owner',
      planTier: 'pro',
    });
    const aliceEvId = '44444444-4444-4444-8444-444444444443';
    captureTracertEvent('session_start', {}, { eventId: aliceEvId, occurredAt: new Date() });
    await flushTracert();
    expect((envelopes.find((e) => e.id === aliceEvId)?.identity as Record<string, unknown>).user_id).toBe(
      'amr_alice_expiry',
    );

    syncTracertIdentity({ signedIn: false });
    const afterSameTabExpiryId = '44444444-4444-4444-8444-444444444444';
    captureTracertEvent('session_start', {}, { eventId: afterSameTabExpiryId, occurredAt: new Date() });
    await flushTracert();
    const afterSameTab = envelopes.find((e) => e.id === afterSameTabExpiryId);
    expect((afterSameTab?.identity as Record<string, unknown>).user_id).toBeNull();
    expect((afterSameTab?.properties as Record<string, unknown>).workspace_id).toBeUndefined();

    // 3. Alice signs in again, page reloads with persisted storage, and server reports session expired.
    syncTracertIdentity({ signedIn: true, userId: 'amr_alice_expiry', workspaceId: 'ws_alice' });
    await flushTracert();

    simulatePageReload();
    await flushTracert();
    syncTracertIdentity({ signedIn: false });
    const afterReloadExpiryId = '44444444-4444-4444-8444-444444444445';
    captureTracertEvent('session_start', {}, { eventId: afterReloadExpiryId, occurredAt: new Date() });
    await flushTracert();
    const afterReloadExpiry = envelopes.find((e) => e.id === afterReloadExpiryId)?.identity as Record<string, unknown>;
    expect(afterReloadExpiry.user_id).toBeNull();

    // 4. Another reload while still signed out preserves the new anonymous device_id without resetting again.
    simulatePageReload();
    await flushTracert();
    syncTracertIdentity({ signedIn: false });
    const afterSecondAnonReloadId = '44444444-4444-4444-8444-444444444446';
    captureTracertEvent('session_start', {}, { eventId: afterSecondAnonReloadId, occurredAt: new Date() });
    await flushTracert();
    const afterSecondAnonReload = envelopes.find((e) => e.id === afterSecondAnonReloadId)?.identity as Record<string, unknown>;
    expect(afterSecondAnonReload.user_id).toBeNull();
    expect(afterSecondAnonReload.device_id).toBe(afterReloadExpiry.device_id);
  });

  it('uses dynamic product identity from window.__OM_SOURCE_PRODUCT__ in Tracert runtime context', async () => {
    const win = window as unknown as { __OM_SOURCE_PRODUCT__?: string };
    const previous = win.__OM_SOURCE_PRODUCT__;
    try {
      win.__OM_SOURCE_PRODUCT__ = 'opengame';
      const { mod, calls } = createFakeTracertModule();
      setTracertSdkLoaderForTests(async () => mod);
      configureTracert({ spmA: 12, environment: 'prod', appVersion: '0.2.0' }, true);
      await flushTracert();

      expect(calls.setContext[0]?.scope).toBe('runtime');
      expect(calls.setContext[0]?.props).toMatchObject({
        product: 'opengame',
        entrypoint: 'studio',
      });
    } finally {
      if (previous === undefined) delete win.__OM_SOURCE_PRODUCT__;
      else win.__OM_SOURCE_PRODUCT__ = previous;
    }
  });

  it('boots via @powerformer/lens with 4-segment SPM auto-instrumentation, root scopeId, and Sentry tag linkage', async () => {
    const happyDomCtrl = (globalThis as unknown as { happyDOM?: { setURL: (url: string) => void } }).happyDOM;
    const prevHref = window.location.href;
    happyDomCtrl?.setURL('https://app.open-design.ai/');
    const collectorRequests: Array<{ spmA: unknown; scope_id?: unknown; batch: Array<Record<string, unknown>> }> = [];
    const originalWindowFetch = window.fetch;
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        spmA: unknown;
        scope_id?: unknown;
        batch: Array<{ id: string } & Record<string, unknown>>;
      };
      collectorRequests.push(parsed);
      return new Response(
        JSON.stringify({
          schema_version: 1,
          request_id: 'cloud-lens-req',
          results: parsed.batch.map((ev, index) => ({ index, id: ev.id, status: 'accepted' })),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    window.fetch = fetchSpy as unknown as typeof fetch;

    const sentryTags: Record<string, string | undefined> = {};
    const sentryBreadcrumbs: Array<Record<string, unknown>> = [];
    const sentryExceptions: unknown[] = [];
    let beforeBreadcrumbHook: ((b: Record<string, unknown>) => Record<string, unknown> | null) | undefined;

    const fakeSentry: SentryBrowserSdkLike = {
      init: ((opts: Record<string, unknown>) => {
        beforeBreadcrumbHook = opts.beforeBreadcrumb as typeof beforeBreadcrumbHook;
      }) as SentryBrowserSdkLike['init'],
      browserTracingIntegration: (() => ({ name: 'BrowserTracing' })) as unknown as SentryBrowserSdkLike['browserTracingIntegration'],
      captureException: ((err: unknown) => {
        sentryExceptions.push(err);
        return 'evt-1';
      }) as SentryBrowserSdkLike['captureException'],
      captureReactException: (() => 'evt-2') as unknown as SentryBrowserSdkLike['captureReactException'],
      reactErrorHandler: (() => () => {}) as unknown as SentryBrowserSdkLike['reactErrorHandler'],
      setUser: () => {},
      setTag: (key: string, value: unknown) => {
        sentryTags[key] = value === undefined ? undefined : String(value);
      },
      setContext: () => {},
      addBreadcrumb: (crumb: Record<string, unknown>) => {
        sentryBreadcrumbs.push(crumb);
      },
      flush: async () => true,
      metrics: { distribution: () => {} } as unknown as SentryBrowserSdkLike['metrics'],
    };

    const section = document.createElement('section');
    section.setAttribute('data-tracert-spm-c', 'game_stage');
    const playBtn = document.createElement('button');
    playBtn.setAttribute('data-tracert-spm-d', 'play_btn');
    playBtn.textContent = 'Play Now';
    section.appendChild(playBtn);
    document.body.appendChild(section);

    try {
      await initBrowserObservability({
        config: {
          dsn: 'https://publickey@sentry.example.invalid/42',
          environment: 'test',
          tracesSampleRate: 0.1,
          appVersion: '0.2.0',
          deploymentMode: 'cloud-container',
        },
        sdk: fakeSentry,
      });

      const realMod = (await import('@powerformer/lens/plugins/tracert/sync')).bundledTracertModule;
      setTracertSdkLoaderForTests(async () => realMod as unknown as TracertModuleLike);
      configureTracert(
        {
          spmA: 'opengame_ugc',
          scopeId: 'game_cloud_99',
          endpoint: 'http://127.0.0.1:4173/t/events',
          environment: 'test',
          appVersion: '0.2.0',
        },
        true,
      );
      await flushTracert();

      // Trigger autoClick (4-segment SPM) + next page_view (consumes spm_pre) + Lens captureError
      playBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      captureTracertEvent(
        'page_view',
        { page_name: 'game_play' },
        { eventId: '77777777-7777-4777-8777-777777777777', occurredAt: new Date() },
      );
      const lens = getActiveCloudLens();
      expect(lens).not.toBeNull();
      expect(lens!.getContext().scopeId).toBe('game_cloud_99');
      lens!.captureError(new Error('cloud-lens-verify'), { area: 'game_stage' });
      await flushTracert();

      const allEvents = collectorRequests.flatMap((req) => req.batch);
      expect(collectorRequests.length).toBeGreaterThan(0);
      expect(collectorRequests.every((req) => req.spmA === 'opengame_ugc' && req.scope_id === 'game_cloud_99')).toBe(true);

      const clickEvent = allEvents.find((ev) => ev.event === 'element_click');
      expect(clickEvent?.properties).toMatchObject({
        spm_a: 'opengame_ugc',
        spm_c: 'game_stage',
        spm_d: 'play_btn',
      });
      const clickSpm = (clickEvent?.properties as Record<string, unknown>)?.spm;
      expect(typeof clickSpm).toBe('string');

      const pageView = allEvents.find((ev) => ev.event === 'page_view');
      expect((pageView?.properties as Record<string, unknown>)?.spm_pre).toBe(clickSpm);

      // Existing Sentry instance received linked scope_id, matching session_id, and error via Lens bridge
      const tracertSessionId = (pageView?.identity as Record<string, unknown>)?.session_id;
      expect(sentryTags.scope_id).toBe('game_cloud_99');
      expect(sentryTags.session_id).toBe(tracertSessionId);
      expect(sentryExceptions).toHaveLength(1);
      // Tracert /t/events breadcrumbs are filtered out from existing Sentry
      expect(beforeBreadcrumbHook?.({ category: 'fetch', data: { url: 'https://tracert-analytics.com/t/events' } })).toBeNull();

      // Presigned-storage redirect URLs MUST NOT receive X-Tracert-* headers (avoids S3/R2 CORS preflight),
      // while normal same-origin API calls DO receive X-Tracert-Session-Id.
      const seenHeaders = new Map<string, Headers>();
      const wrappedFetch = window.fetch;
      fetchSpy.mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        seenHeaders.set(url, new Headers(init?.headers));
        return new Response(JSON.stringify({ ok: true, accepted: 1 }), { status: 200 });
      });
      for (const path of [apiUrl('catalog?next=/auth/session'), apiUrl('projects/auth/files')]) {
        await wrappedFetch(path);
        expect(seenHeaders.get(path)?.get('x-tracert-session-id'), path).toBeTruthy();
      }
      await wrappedFetch('/api/projects');
      await wrappedFetch('/api/projects/p1/preview/index.html');
      await wrappedFetch('/api/assets/a1/versions/v1/file');
      await wrappedFetch('/api/exports/e1/download');
      await wrappedFetch('/motion-api/template-source');

      expect(seenHeaders.get('/api/projects')?.get('x-tracert-session-id')).toBeTruthy();
      expect(seenHeaders.get('/api/projects/p1/preview/index.html')?.get('x-tracert-session-id')).toBeNull();
      expect(seenHeaders.get('/api/assets/a1/versions/v1/file')?.get('x-tracert-session-id')).toBeNull();
      expect(seenHeaders.get('/api/exports/e1/download')?.get('x-tracert-session-id')).toBeNull();
      expect(seenHeaders.get('/motion-api/template-source')?.get('x-tracert-session-id')).toBeNull();

      // Identity, consent denial, and teardown all stay synced through `activeLens` without writing fallback sessionStorage
      syncTracertIdentity({ signedIn: true, userId: 'usr_lens_sync' });
      expect(lens!.getContext().userId).toBe('usr_lens_sync');
      setTracertEnabled(false);
      expect(sessionStorage.getItem('lens.fallback.session.v1')).toBeNull();

      resetTracertForTests();
      expect(sentryTags.session_id).toBeUndefined();
      expect(sentryTags.scope_id).toBeUndefined();
    } finally {
      section.remove();
      window.fetch = originalWindowFetch;
      resetBrowserObservabilityForTests();
      if (prevHref) happyDomCtrl?.setURL(prevHref);
    }
  });

  it('boots createWebLens in Cloud protocol: v2 via initializeTracking() without rotating od_device_id or dual-reporting legacy trackMotion', async () => {
    resetMotionTrackingForTests();
    const { mod: fakeMod, calls } = createFakeTracertModule();
    setTracertSdkLoaderForTests(async () => fakeMod);

    const runtimeCfg = buildBrowserTrackingRuntimeConfig({
      posthogEnabled: false,
      allowlistEnabled: true,
      protocol: 'v2',
      env: 'test',
      surface: 'cloud_web',
      appVersion: '0.2.0',
      appCommit: '1234567',
      tracert: {
        spmA: 1,
        endpoint: '/t/events',
        environment: 'test',
        appVersion: '0.2.0',
        scopeId: 'opengame',
      },
    });
    const script = document.createElement('script');
    script.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    script.type = 'application/json';
    script.textContent = JSON.stringify(runtimeCfg);
    document.head.appendChild(script);

    try {
      await initializeTracking();
      await flushTracert();

      const lens = getActiveCloudLens();
      expect(lens).not.toBeNull();
      expect(lens!.getContext().scopeId).toBe('opengame');
      expect(calls.init).toHaveLength(1);

      // Legacy trackMotion() remains strictly disabled in Cloud v2 (no dual-report of v2 business events)
      const legacyStatus = await trackMotion('page_view', {
        page_name: 'explore',
        view_id: crypto.randomUUID(),
        embedded: false,
        has_project: false,
      });
      expect(legacyStatus).toBe('disabled');
      expect(calls.capture).toHaveLength(0);

      // Identity syncs through activeLens while preserving od_device_id across sign-in/sign-out/reset
      const initialDeviceId = getBrowserTrackingDeviceId();
      syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_v2_1', workspaceId: 'ws_v2_1' });
      expect(lens!.getContext().userId).toBe('acct_v2_1');
      expect(getBrowserTrackingDeviceId()).toBe(initialDeviceId);

      resetMotionTrackingIdentity();
      expect(lens!.getContext().userId).toBeNull();
      expect(getBrowserTrackingDeviceId()).toBe(initialDeviceId);
    } finally {
      script.remove();
      resetMotionTrackingForTests();
    }
  });

  it('activates @powerformer/tracert Option B webPerformance.resources by default via @powerformer/lens@0.1.7', async () => {
    const { calls, mod } = createFakeTracertModule();
    const webPerformanceSpy = vi.fn((opts: unknown) => ({ name: 'web-performance', opts }));
    setTracertSdkLoaderForTests(async () => ({
      ...mod,
      webPerformance: webPerformanceSpy,
    }) as unknown as TracertModuleLike);

    configureTracert(
      {
        spmA: 42,
        endpoint: 'http://127.0.0.1:4173/t/events',
        environment: 'test',
        appVersion: '0.2.0',
      },
      true,
    );
    await flushTracert();

    expect(webPerformanceSpy).toHaveBeenCalledTimes(1);
    expect(webPerformanceSpy).toHaveBeenCalledWith({
      softNavigation: true,
      resources: {
        enabled: true,
        mode: 'entries',
        slowThresholdMs: 1000,
        maxEntries: 150,
        excludeUrls: [AUTH_REQUEST],
        sampleRate: 1,
      },
    });
    expect(calls.init).toHaveLength(1);
    const initCfg = calls.init[0] as { plugins?: Array<{ name?: string; opts?: unknown }> };
    expect(initCfg.plugins).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'web-performance',
          opts: {
            softNavigation: true,
            resources: {
              enabled: true,
              mode: 'entries',
              slowThresholdMs: 1000,
              maxEntries: 150,
              excludeUrls: [AUTH_REQUEST],
              sampleRate: 1,
            },
          },
        }),
      ]),
    );
  });
});
