import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import {
  createGameBridge,
  createStandardGameBridge,
  getOrCreateGameBridge,
} from '../packages/opengame-sdk/src/index.ts';
import {
  buildTracertEnvelope,
  createAnalyticsModule,
  createMiniGameAnalyticsTransport,
  createTracertCollectorTransport,
  partitionTracertEnvelopes,
  sanitizeProperties,
  TRACERT_MAX_BATCH_BYTES,
  utf8ByteLength,
  validateEventName,
} from '../packages/opengame-sdk/src/modules/analytics/index.ts';
import { createAdsModule, createMockAdAdapter } from '../packages/opengame-sdk/src/modules/ads/index.ts';
import {
  buildPlaygamaBridgeConfig,
  buildPlaygamaOpenGameBridgeScript,
  findPlaygamaExternalHosts,
} from '../shared/game-sdk/playgama-bridge.ts';
import { buildGameAdsMockScript } from '../shared/game-sdk/preview-mock-script.ts';
import { buildWebFallbackSdkScript } from '../shared/game-sdk/web-fallback-script.ts';

test('analytics 3-layer funnel, delta sdk_usage_summary (no double counting), and sdk_api_error', async () => {
  let now = 1_700_000_000_000;
  const sentBatches: Array<{ events: Array<{ event: string; properties: Record<string, unknown> }>; urgent: boolean }> = [];
  const scope: Record<string, unknown> = { innerWidth: 390, innerHeight: 844, navigator: { language: 'zh-CN' } };

  const bridge = createGameBridge({
    mode: 'production',
    host: 'web',
    globalScope: scope,
    now: () => now,
  })
    .use(createAdsModule({ adapter: createMockAdAdapter({ mode: 'rewarded' }).adapter }))
    .use(
      createAnalyticsModule({
        gameId: 'game-uuid-123',
        channel: 'web_publish',
        flushIntervalMs: 0,
        flushBatchSize: 50,
        transport: {
          provider: 'capture',
          send(events, _meta, opts) {
            sentBatches.push({
              events: events.map((e) => ({ event: e.event, properties: { ...e.properties } })),
              urgent: Boolean(opts?.urgent),
            });
            return { ok: true };
          },
        },
      }),
    );

  // Trigger lifecycle + ad funnel
  now += 250;
  bridge.lifecycle.firstFrameReady();
  now += 150;
  bridge.lifecycle.ready();
  now += 100;
  bridge.lifecycle.gameplayStart();
  bridge.lifecycle.levelStart?.({ level: 1 });
  bridge.ads.trackButtonShown('revive', 'rewarded');
  const adRes = await bridge.ads.showRewarded('revive');
  assert.equal(adRes.rewarded, true);
  now += 5000;
  bridge.lifecycle.levelComplete?.({ level: 1 });
  bridge.lifecycle.gameplayStop();

  // Simulate 1,000 high-frequency read calls + 1 non-ad failure
  for (let i = 0; i < 1000; i += 1) {
    bridge.analytics.recordApiUsage('device', 'getViewport', 'success');
  }
  bridge.analytics.recordApiUsage('storage', 'set', 'failure', {
    provider: 'memory',
    errorCode: 'QUOTA_EXCEEDED',
    degradedToMemory: true,
  });

  // First urgent flush (e.g., background hide)
  await bridge.analytics.flush({ urgent: true });

  const firstEvents = sentBatches.flatMap((b) => b.events);
  const firstNames = firstEvents.map((e) => e.event);
  assert.equal(firstNames.includes('game_boot'), true);
  assert.equal(firstNames.includes('game_session_start'), true);
  assert.equal(firstNames.includes('game_first_frame'), true);
  assert.equal(firstNames.includes('game_ready'), true);
  assert.equal(firstNames.includes('game_round_start'), true);
  assert.equal(firstNames.includes('game_round_end'), true);
  assert.equal(firstNames.includes('level_start'), true);
  assert.equal(firstNames.includes('level_complete'), true);
  assert.equal(firstNames.includes('ad_button_shown'), true);
  assert.equal(firstNames.includes('ad_result'), true);
  assert.equal(firstNames.includes('sdk_api_error'), true);
  assert.equal(firstNames.filter((n) => n === 'sdk_usage_summary').length, 1);
  assert.equal(firstNames.filter((n) => n === 'game_session_end').length, 1);

  const summary1 = firstEvents.find((e) => e.event === 'sdk_usage_summary')!;
  assert.equal(summary1.properties.summary_seq, 1);
  assert.equal(summary1.properties.degraded_storage, true);
  assert.equal((summary1.properties.total_calls as number) >= 1001, true);
  assert.equal(String(summary1.properties.top_methods).includes('device.getViewport:1000'), true);
  assert.equal(summary1.properties.publication_id, undefined, 'optional publication_id must be omitted when not provided');
  assert.equal(summary1.properties.game_id, 'game-uuid-123');
  assert.equal(summary1.properties.viewport_bucket, 'mobile_portrait');
  assert.equal(summary1.properties.locale, 'zh');

  const session1 = firstEvents.find((e) => e.event === 'game_session_end')!;
  assert.equal(session1.properties.play_duration_ms, 5500);

  // Resume, do only 3 calls, wait 2000ms, urgent flush again -> delta ONLY (no double counting)
  sentBatches.length = 0;
  bridge.analytics.recordApiUsage('device', 'getViewport', 'success');
  bridge.analytics.recordApiUsage('device', 'getViewport', 'success');
  bridge.analytics.recordApiUsage('device', 'getViewport', 'success');
  now += 2000;
  await bridge.analytics.flush({ urgent: true });

  const secondEvents = sentBatches.flatMap((b) => b.events);
  const summary2 = secondEvents.find((e) => e.event === 'sdk_usage_summary')!;
  assert.equal(summary2.properties.summary_seq, 2);
  assert.equal(summary2.properties.total_calls, 3);
  assert.equal(summary2.properties.top_methods, 'device.getViewport:3');
  // Active timer was paused on hide and never resumed by hostShow, so no phantom session time!
  assert.equal(secondEvents.some((e) => e.event === 'game_session_end'), false);

  bridge.dispose();
});

test('analytics validation & privacy redaction strip forbidden keys, nested values, and invalid names', () => {
  assert.equal(validateEventName('tutorial_completed'), 'tutorial_completed');
  assert.equal(validateEventName('BadCamelCase'), null);
  assert.equal(validateEventName('sdk_usage_summary'), null);
  assert.equal(validateEventName('__private'), null);
  assert.equal(validateEventName('a'.repeat(49)), null);

  const sanitized = sanitizeProperties({
    step: 3,
    passed: true,
    label: 'x'.repeat(200),
    nanVal: Number.NaN,
    infVal: Number.POSITIVE_INFINITY,
    nested: { secret: 1 },
    list: [1, 2, 3],
    value: 'player-save-json',
    title: 'secret-modal-title',
    content: 'secret-modal-body',
    url: 'https://private.example/token=abc',
    adUnitId: 'adunit-12345',
    stack: 'Error: boom at app.js:1',
    email: 'user@example.com',
    ownerMemberId: 'member-1',
    workspaceId: 'ws-1',
  });

  assert.deepEqual(sanitized, {
    step: 3,
    passed: true,
    label: 'x'.repeat(128),
  });
});

test('Tracert transport enforces Collector v1 schema, 48 KiB batch split, 403 circuit breaker, 413 split, DNT, and external-calls gate', async () => {
  const requests: Array<{ url: string; init: RequestInit; body: { schema_version: number; spmA: number; batch: unknown[] } }> = [];
  let nextStatus = 200;

  const transport = createTracertCollectorTransport({
    endpoint: 'https://play.open-design.app/t/events',
    spmA: 5,
    maxRetries: 0,
    fetchFn: async (url, init = {}) => {
      const parsed = JSON.parse(String(init.body));
      requests.push({ url, init, body: parsed });
      const status = nextStatus;
      nextStatus = 200;
      return { ok: status >= 200 && status < 300, status };
    },
  });

  const meta = {
    anonymousId: '11111111-1111-4111-8111-111111111111',
    sessionId: '22222222-2222-4222-8222-222222222222',
    environment: 'test' as const,
    sdkName: 'opengame-sdk',
    sdkVersion: '0.1.0-next.0',
    behaviorVersion: '1',
  };

  // 1. 48 KiB UTF-8 batch partitioning
  const bigEvents = Array.from({ length: 140 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    occurredAt: '2026-12-08T12:00:00.000Z',
    event: 'level_win',
    source: 'custom' as const,
    properties: {
      product: 'opengame_runtime',
      game_id: 'g-1',
      note: '测'.repeat(100), // 300 UTF-8 bytes
    },
  }));
  const envelopes = bigEvents.map((e) => buildTracertEnvelope(e, meta));
  const chunks = partitionTracertEnvelopes(envelopes, 5);
  assert.equal(chunks.length > 1, true);
  for (const chunk of chunks) {
    const payloadStr = JSON.stringify({ schema_version: 1, spmA: 5, batch: chunk });
    assert.equal(utf8ByteLength(payloadStr) <= TRACERT_MAX_BATCH_BYTES, true);
    assert.equal(chunk.length <= 100, true);
  }

  // 2. Collector v1 headers & credentials: omit
  await transport.send(bigEvents.slice(0, 2), meta);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://play.open-design.app/t/events');
  assert.equal((requests[0].init.headers as Record<string, string>)['Content-Type'], 'text/plain;charset=UTF-8');
  assert.equal(requests[0].init.credentials, 'omit');
  assert.equal(requests[0].body.schema_version, 1);
  assert.equal(requests[0].body.spmA, 5);

  // 3. 413 halving split
  requests.length = 0;
  nextStatus = 413;
  await transport.send(bigEvents.slice(0, 4), meta);
  assert.equal(requests.length, 3); // 1 initial 413 + 2 halved retries
  assert.equal(requests[1].body.batch.length, 2);
  assert.equal(requests[2].body.batch.length, 2);

  // 4. 403 permanent circuit breaker (stops further requests without retries)
  requests.length = 0;
  nextStatus = 403;
  const res403 = await transport.send(bigEvents.slice(0, 1), meta);
  assert.equal(res403.circuitTripped, true);
  assert.equal(requests.length, 1);
  const afterBreaker = await transport.send(bigEvents.slice(0, 1), meta);
  assert.equal(afterBreaker.circuitTripped, true);
  assert.equal(requests.length, 1, 'circuit breaker must block all subsequent sends');

  // 5. DNT=1 suppression
  let dntCalls = 0;
  const dntTransport = createTracertCollectorTransport({
    endpoint: 'https://play.open-design.app/t/events',
    spmA: 5,
    globalScope: { navigator: { doNotTrack: '1' } },
    fetchFn: async () => {
      dntCalls += 1;
      return { ok: true, status: 200 };
    },
  });
  await dntTransport.send(bigEvents.slice(0, 1), meta);
  assert.equal(dntCalls, 0);

  // 6. isExternalCallsSupported === false suppression
  let blockedCalls = 0;
  const blockedTransport = createTracertCollectorTransport({
    endpoint: 'https://play.open-design.app/t/events',
    spmA: 5,
    isExternalCallsSupported: () => false,
    fetchFn: async () => {
      blockedCalls += 1;
      return { ok: true, status: 200 };
    },
  });
  await blockedTransport.send(bigEvents.slice(0, 1), meta);
  assert.equal(blockedCalls, 0);

  // 7. Urgent flush prefers sendBeacon
  const beacons: Array<{ url: string; data: unknown }> = [];
  const beaconTransport = createTracertCollectorTransport({
    endpoint: 'https://play.open-design.app/t/events',
    spmA: 5,
    sendBeaconFn: (url, data) => {
      beacons.push({ url, data });
      return true;
    },
    fetchFn: async () => {
      throw new Error('fetch must not be called when sendBeacon succeeds');
    },
  });
  await beaconTransport.send(bigEvents.slice(0, 1), meta, { urgent: true });
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0].url, 'https://play.open-design.app/t/events');
});

test('opaque-origin sandbox degrades anonymous_id to memory and external npm install defaults to silent noop', async () => {
  const opaqueScope: Record<string, unknown> = {};
  Object.defineProperty(opaqueScope, 'localStorage', {
    get() {
      throw new DOMException('localStorage is not available for opaque origins', 'SecurityError');
    },
  });

  const bridge = getOrCreateGameBridge({ globalScope: opaqueScope, forceNew: true });
  assert.equal(bridge.analytics.provider, 'noop');
  bridge.analytics.track('stage_clear', { stage: 2 });
  await bridge.analytics.flush({ urgent: true });
  bridge.dispose();
});

test('Web Fallback script stays silent by default and sends Tracert Collector v1 when configured', async () => {
  // Default silent mode
  const silentDom = new JSDOM(
    `<!doctype html><html><head>${buildWebFallbackSdkScript({ gameId: 'silent-game' })}</head><body></body></html>`,
    { runScripts: 'dangerously', url: 'https://play.open-design.app/artifact/p1/s1' },
  );
  try {
    const win = silentDom.window as unknown as Record<string, any>;
    let fetchCount = 0;
    win.fetch = async () => { fetchCount += 1; return { ok: true, status: 200 }; };
    assert.equal(win.OpenDesignGameSDK.analytics.provider, 'noop');
    assert.equal(win.OpenDesignGameSDK.platform.isExternalCallsSupported(), true);
    win.OpenDesignGameSDK.analytics.track('level_clear', { level: 1 });
    await win.OpenDesignGameSDK.analytics.flush({ urgent: true });
    assert.equal(fetchCount, 0);
  } finally {
    silentDom.window.close();
  }

  // Configured Tracert mode with publication_id + publish_version
  const activeDom = new JSDOM(
    `<!doctype html><html><head>${buildWebFallbackSdkScript({
      gameId: 'share-game-1',
      publicationId: 'slug-abc',
      publishVersion: 'v3',
      analytics: {
        endpoint: '/t/events',
        spmA: 5,
        environment: 'test',
      },
    })}</head><body></body></html>`,
    { runScripts: 'dangerously', url: 'https://play.open-design.app/artifact/p1/slug-abc' },
  );
  try {
    const win = activeDom.window as unknown as Record<string, any>;
    const posted: Array<{ url: string; body: any; headers: any }> = [];
    win.fetch = async (url: string, init: any) => {
      posted.push({ url, body: JSON.parse(init.body), headers: init.headers });
      return { ok: true, status: 200 };
    };
    assert.equal(win.OpenDesignGameSDK.analytics.provider, 'tracert');
    win.OpenDesignGameSDK.analytics.track('tutorial_completed', { step: 3, email: 'leak@example.com' });
    await win.OpenDesignGameSDK.analytics.flush({ urgent: true });
    assert.equal(posted.length >= 1, true);
    assert.equal(posted[0].url, '/t/events');
    assert.equal(posted[0].headers['Content-Type'], 'text/plain;charset=UTF-8');
    assert.equal(posted[0].body.spmA, 5);
    const customEv = posted.flatMap((p) => p.body.batch).find((e: any) => e.event === 'tutorial_completed');
    assert.ok(customEv);
    assert.equal(customEv.properties.game_id, 'share-game-1');
    assert.equal(customEv.properties.publication_id, 'slug-abc');
    assert.equal(customEv.properties.publish_version, 'v3');
    assert.equal(customEv.properties.step, 3);
    assert.equal(customEv.properties.email, undefined);
  } finally {
    activeDom.window.close();
  }
});

test('Playgama export sets sendAnalyticsEvents=true, exposes isExternalCallsSupported, forwards analytics with 0 external hosts', async () => {
  const cfg = JSON.parse(buildPlaygamaBridgeConfig());
  assert.equal(cfg.sendAnalyticsEvents, true);

  const script = buildPlaygamaOpenGameBridgeScript({ gameId: 'pg-game-1' });
  const externalHosts = findPlaygamaExternalHosts([{ name: 'playgama-opengame-bridge.js', content: script }]);
  assert.deepEqual(externalHosts, []);

  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    runScripts: 'dangerously',
    url: 'https://games.example/index.html',
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    const sentToPlaygama: Array<{ name: string; data: Record<string, unknown> }> = [];
    win.bridge = {
      initialize: () => Promise.resolve(),
      platform: {
        id: 'yandex',
        language: 'en',
        isAudioEnabled: true,
        isExternalCallsSupported: false,
        isExternalLinksAllowed: true,
        sendMessage: () => Promise.resolve(),
        on: () => {},
      },
      analytics: {
        send: (name: string, data: Record<string, unknown>) => {
          sentToPlaygama.push({ name, data });
        },
      },
      advertisement: { isRewardedSupported: false, isInterstitialSupported: false, on: () => {} },
    };
    win.eval(script);

    assert.equal(win.OpenDesignGameSDK.platform.isExternalCallsSupported(), false);
    assert.equal(win.OpenDesignGameSDK.platform.isExternalLinksAllowed(), true);
    assert.equal(win.OpenDesignGameSDK.analytics.provider, 'playgama');

    win.OpenDesignGameSDK.analytics.track('shop_opened', { item_count: 4, secret: 'nope' });
    await win.OpenDesignGameSDK.analytics.flush();

    const shopEv = sentToPlaygama.find((e) => e.name === 'shop_opened');
    assert.ok(shopEv);
    assert.equal(shopEv.data.item_count, 4);
    assert.equal(shopEv.data.secret, undefined);
    assert.equal(shopEv.data.game_id, 'pg-game-1');
    assert.equal(shopEv.data.publication_id, undefined);
  } finally {
    dom.window.close();
  }
});

test('Studio preview mock captures analytics in memory via __OM_ANALYTICS_TEST__ with zero network calls', async () => {
  const dom = new JSDOM(
    `<!doctype html><html><head>${buildGameAdsMockScript({ gameId: 'preview-g1' })}</head><body></body></html>`,
    { runScripts: 'dangerously', url: 'http://127.0.0.1:4100/api/games/preview-g1/play/index.html' },
  );
  try {
    const win = dom.window as unknown as Record<string, any>;
    let fetchCalls = 0;
    win.fetch = async () => { fetchCalls += 1; return { ok: true, status: 200 }; };

    assert.equal(win.OpenDesignGameSDK.analytics.provider, 'mock');
    assert.equal(win.OpenDesignGameSDK.platform.isExternalCallsSupported(), false);
    assert.ok(win.__OM_ANALYTICS_TEST__);

    win.OpenDesignGameSDK.analytics.track('boss_defeated', { boss_id: 2 });
    const events = win.__OM_ANALYTICS_TEST__.getEvents();
    assert.equal(events.some((e: any) => e.event === 'boss_defeated' && e.properties.boss_id === 2), true);
    assert.equal(fetchCalls, 0);

    win.__OM_ADS_TEST__.reset();
    assert.equal(win.__OM_ANALYTICS_TEST__.getEvents().length, 0);
  } finally {
    dom.window.close();
  }
});

test('WxLikeDriver analytics capability forwards via wx.reportEvent / tt.reportAnalytics with isExternalCallsSupported=false', async () => {
  const ttCalls: Array<{ name: string; data: Record<string, unknown> }> = [];
  const ttScope: Record<string, unknown> = {
    GameGlobal: {},
    tt: {
      reportAnalytics(name: string, data: Record<string, unknown>) {
        ttCalls.push({ name, data });
      },
      getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844 }),
      getStorageSync: () => '',
      setStorageSync: () => {},
    },
  };
  (ttScope.GameGlobal as Record<string, unknown>).tt = ttScope.tt;

  const bridge = createStandardGameBridge({
    globalScope: ttScope,
    analytics: {
      transport: 'minigame',
      gameId: 'tt-game-99',
      flushIntervalMs: 0,
    },
  });
  assert.equal(bridge.env.host, 'douyin');
  assert.equal(bridge.analytics.provider, 'douyin');
  bridge.analytics.track('daily_claim', { day: 3 });
  await bridge.analytics.flush();
  assert.equal(ttCalls.some((c) => c.name === 'daily_claim' && c.data.day === 3 && c.data.game_id === 'tt-game-99'), true);
  bridge.dispose();

  // Direct MiniGame transport fallback when capability absent
  const emptyMini = createMiniGameAnalyticsTransport(undefined);
  const res = emptyMini.send([], {
    anonymousId: 'a',
    sessionId: 'b',
    environment: 'prod',
    sdkName: 'opengame-sdk',
    sdkVersion: '0.1.0-next.0',
    behaviorVersion: '1',
  });
  assert.equal((res as { ok: boolean }).ok, false);
});

test('review regressions: skip aid persistence when noop/DNT, clear opt-out aggregates, keep attribution authoritative', async () => {
  // 1. Noop and DNT installs must not write localStorage['og:aid:*']
  const lsWrites: string[] = [];
  const lsSpy = {
    getItem: () => null,
    setItem: (k: string) => { lsWrites.push(k); },
    removeItem: () => {},
  };
  const noopBridge = createStandardGameBridge({
    globalScope: { localStorage: lsSpy },
    analytics: { gameId: 'noop-g' },
  });
  await noopBridge.analytics.flush({ urgent: true });
  assert.deepEqual(
    lsWrites.filter((k) => k.startsWith('og:aid:')),
    [],
    'noop analytics must not persist anonymous_id',
  );
  noopBridge.dispose();

  lsWrites.length = 0;
  const dntBridge = createStandardGameBridge({
    globalScope: { localStorage: lsSpy, navigator: { doNotTrack: '1' } },
    analytics: { gameId: 'dnt-g', endpoint: 'https://play.open-design.app/t/events', spmA: 5 },
  });
  await dntBridge.analytics.flush({ urgent: true });
  assert.deepEqual(
    lsWrites.filter((k) => k.startsWith('og:aid:')),
    [],
    'DNT analytics must not persist anonymous_id',
  );
  dntBridge.dispose();

  // 2. setEnabled(false) clears opt-out-window aggregates & pauses active duration timer
  let now = 1_700_000_000_000;
  const captured: Array<{ event: string; properties: Record<string, unknown> }> = [];
  const b = createGameBridge({ mode: 'production', host: 'web', globalScope: {}, now: () => now }).use(
    createAnalyticsModule({
      gameId: 'auth-g',
      channel: 'web_publish',
      flushIntervalMs: 0,
      transport: {
        provider: 'capture',
        send(events) {
          for (const e of events) captured.push({ event: e.event, properties: { ...e.properties } });
          return { ok: true };
        },
      },
    }),
  );
  await b.analytics.flush();
  captured.length = 0;

  now += 1000;
  b.analytics.setEnabled(false);
  now += 60_000; // 60s opt-out window
  b.analytics.recordApiUsage('device', 'getViewport', 'success');
  b.analytics.track('ignored_during_optout', { n: 1 });

  b.analytics.setEnabled(true);
  now += 500; // only 500ms while enabled
  b.analytics.track('after_reenable', {
    channel: 'spoofed_ios',
    game_id: 'spoofed_game',
    publication_id: 'spoofed_pub',
    product: 'spoofed_prod',
    legit_key: 42,
  });
  await b.analytics.flush({ urgent: true });

  assert.equal(captured.some((e) => e.event === 'ignored_during_optout'), false);
  assert.equal(captured.some((e) => e.event === 'sdk_usage_summary'), false, 'opt-out API usage must not leak after re-enable');
  const sessionEv = captured.find((e) => e.event === 'game_session_end');
  assert.ok(sessionEv);
  assert.equal(sessionEv.properties.play_duration_ms, 500, 'opt-out 60s window must not leak into play_duration_ms');

  // 3. Authoritative base attribution cannot be overwritten or spoofed by track()
  const afterEv = captured.find((e) => e.event === 'after_reenable');
  assert.ok(afterEv);
  assert.equal(afterEv.properties.channel, 'web_publish');
  assert.equal(afterEv.properties.game_id, 'auth-g');
  assert.equal(afterEv.properties.product, 'opengame_runtime');
  assert.equal(afterEv.properties.publication_id, undefined, 'caller must not spoof unset publication_id');
  assert.equal(afterEv.properties.legit_key, 42);
  b.dispose();

  // 4. Urgent flush preserves urgent=true when delta enqueue crosses flushBatchSize, and dispose waits for final send
  const traceCalls: Array<{ op: 'send' | 'dispose'; urgent?: boolean; count?: number }> = [];
  let tNow = 1_700_000_100_000;
  const urgentBridge = createGameBridge({ mode: 'production', host: 'web', globalScope: {}, now: () => tNow }).use(
    createAnalyticsModule({
      gameId: 'urgent-g',
      flushIntervalMs: 0,
      flushBatchSize: 10,
      transport: {
        provider: 'spy',
        send(events, _meta, opts) {
          traceCalls.push({ op: 'send', urgent: Boolean(opts?.urgent), count: events.length });
          return { ok: true };
        },
        dispose() {
          traceCalls.push({ op: 'dispose' });
        },
      },
    }),
  );
  // 2 boot/session events are already queued; add 7 more -> 9 queued (1 below flushBatchSize=10)
  for (let i = 0; i < 7; i += 1) {
    urgentBridge.analytics.track(`step_${i}`, { i });
  }
  assert.equal(traceCalls.length, 0);
  tNow += 3000;
  urgentBridge.analytics.recordApiUsage('device', 'getViewport', 'success');
  await urgentBridge.analytics.flush({ urgent: true });
  assert.equal(traceCalls.length, 1, 'urgent flush must send one combined urgent batch, not re-entrantly flush non-urgently');
  assert.equal(traceCalls[0].op, 'send');
  assert.equal(traceCalls[0].urgent, true);
  assert.equal(traceCalls[0].count, 11);

  // Dispose must complete final flush send BEFORE calling transport.dispose()
  traceCalls.length = 0;
  urgentBridge.analytics.track('final_action', { ok: true });
  urgentBridge.dispose();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    traceCalls.map((c) => c.op),
    ['send', 'dispose'],
    'transport.dispose() must run after final flush send settles',
  );
  assert.equal(traceCalls[0].urgent, true);
});

test('Tracert Collector v1 places scope_id at top-level CollectRequest (sibling of spmA) and never in properties/context', async () => {
  const posted: Array<Record<string, unknown>> = [];
  const bridge = createGameBridge({ mode: 'production', host: 'web', globalScope: {} }).use(
    createAnalyticsModule({
      gameId: 'ugc-game-001',
      channel: 'web_publish',
      endpoint: '/t/events',
      spmA: 5,
      flushIntervalMs: 0,
      flushBatchSize: 50,
      fetchFn: async (_url, init) => {
        posted.push(JSON.parse(String(init?.body)));
        return { ok: true, status: 204 };
      },
    }),
  );

  bridge.analytics.track('stage_cleared', { stage: 2, scope_id: 'spoofed-prop', scopeId: 'spoofed-camel' });
  await bridge.analytics.flush();
  bridge.dispose();

  assert.equal(posted.length >= 1, true);
  const req = posted[0];
  assert.equal(req.schema_version, 1);
  assert.equal(req.spmA, 5);
  assert.equal(req.scope_id, 'ugc-game-001', 'scope_id must sit at HTTP request body top level');
  const events = req.batch as Array<Record<string, any>>;
  assert.equal(events.length >= 1, true);
  for (const ev of events) {
    assert.equal('scope_id' in ev, false, 'scope_id must not be on individual event envelope');
    assert.equal('scope_id' in ev.context, false, 'scope_id must not be inside context');
    assert.equal('scope_id' in ev.properties, false, 'scope_id must not be inside properties');
    assert.equal('scopeId' in ev.properties, false, 'scopeId must not be inside properties');
  }

  // Verify partitionTracertEnvelopes accounts for scope_id overhead within 48 KiB limit
  const bigScopeId = 'g'.repeat(120);
  const envelopes = Array.from({ length: 60 }, (_, idx) =>
    buildTracertEnvelope(
      {
        id: `00000000-0000-4000-8000-${String(idx).padStart(12, '0')}`,
        occurredAt: '2026-12-09T00:00:00.000Z',
        event: 'custom_step',
        source: 'custom',
        properties: { payload: 'x'.repeat(128), idx },
      },
      {
        anonymousId: '11111111-1111-4111-8111-111111111111',
        sessionId: '22222222-2222-4222-8222-222222222222',
        environment: 'prod',
        sdkName: 'opengame-sdk',
        sdkVersion: '0.1.0-next.0',
        behaviorVersion: '1',
      },
    ),
  );
  const chunks = partitionTracertEnvelopes(envelopes, 5, bigScopeId);
  for (const chunk of chunks) {
    const body = JSON.stringify({ schema_version: 1, spmA: 5, scope_id: bigScopeId, batch: chunk });
    assert.equal(utf8ByteLength(body) <= TRACERT_MAX_BATCH_BYTES, true);
  }
});

test('analytics.trackFunnel emits validated genre-agnostic funnel_step across TS module, ES5 Tracert, Playgama, and Preview mock', async () => {
  const captured: Array<{ event: string; source: string; properties: Record<string, unknown> }> = [];
  const bridge = createGameBridge({ mode: 'production', host: 'web', globalScope: {} }).use(
    createAnalyticsModule({
      gameId: 'funnel-game-1',
      channel: 'web_publish',
      flushIntervalMs: 0,
      flushBatchSize: 50,
      transport: {
        provider: 'capture',
        send(events) {
          for (const e of events) captured.push({ event: e.event, source: e.source, properties: { ...e.properties } });
          return { ok: true };
        },
      },
    }),
  );

  // Valid calls: 4-arg, 3-arg shorthand (props without stepName), 2-arg minimal
  bridge.analytics.trackFunnel('onboarding', 1, 'select_hero\n\t', {
    hero: 'cat',
    funnel_name: 'spoofed',
    step_index: 99,
    step_name: 'spoofed_step',
    email: 'nope@example.com',
  });
  bridge.analytics.trackFunnel('score_milestone', 2, { milestone: 512, fast: true });
  bridge.analytics.trackFunnel('onboarding', 3);

  // Invalid calls: silently ignored
  bridge.analytics.trackFunnel('BadFunnel', 1, 'bad');
  bridge.analytics.trackFunnel('sdk_reserved', 1, 'bad');
  bridge.analytics.trackFunnel('onboarding', 0, 'zero');
  bridge.analytics.trackFunnel('onboarding', 101, 'too_high');
  bridge.analytics.trackFunnel('onboarding', 1.5, 'float');
  bridge.analytics.trackFunnel('onboarding', Number.NaN, 'nan');

  // Caller calling track() cannot spoof funnel schema keys
  bridge.analytics.track('custom_event', {
    funnel_name: 'spoofed',
    step_index: 1,
    step_name: 'spoofed',
    ok: true,
  });

  await bridge.analytics.flush();
  bridge.dispose();

  const funnelEvents = captured.filter((e) => e.event === 'funnel_step');
  assert.equal(funnelEvents.length, 3);
  assert.equal(funnelEvents[0].source, 'funnel');
  assert.equal(funnelEvents[0].properties.funnel_name, 'onboarding');
  assert.equal(funnelEvents[0].properties.step_index, 1);
  assert.equal(funnelEvents[0].properties.step_name, 'select_hero');
  assert.equal(funnelEvents[0].properties.hero, 'cat');
  assert.equal(funnelEvents[0].properties.email, undefined);

  assert.equal(funnelEvents[1].properties.funnel_name, 'score_milestone');
  assert.equal(funnelEvents[1].properties.step_index, 2);
  assert.equal(funnelEvents[1].properties.step_name, undefined);
  assert.equal(funnelEvents[1].properties.milestone, 512);
  assert.equal(funnelEvents[1].properties.fast, true);

  assert.equal(funnelEvents[2].properties.funnel_name, 'onboarding');
  assert.equal(funnelEvents[2].properties.step_index, 3);
  assert.equal(funnelEvents[2].properties.step_name, undefined);

  const customEv = captured.find((e) => e.event === 'custom_event')!;
  assert.equal(customEv.properties.funnel_name, undefined);
  assert.equal(customEv.properties.step_index, undefined);
  assert.equal(customEv.properties.step_name, undefined);
  assert.equal(customEv.properties.ok, true);

  // ES5 Web Fallback (Tracert) + top-level scope_id
  const webHtml = buildWebFallbackSdkScript({
    gameId: 'es5-funnel-game',
    analytics: { endpoint: '/t/events', spmA: 5, environment: 'test' },
  });
  const webDom = new JSDOM(`<!doctype html><html><head>${webHtml}</head><body></body></html>`, {
    runScripts: 'dangerously',
    url: 'https://play.open-design.app/share/game/f1/index.html',
  });
  try {
    const posted: Array<Record<string, any>> = [];
    const win = webDom.window as unknown as Record<string, any>;
    win.fetch = async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(String(init.body)));
      return { ok: true, status: 204 };
    };
    win.OpenDesignGameSDK.analytics.trackFunnel('onboarding', 1, 'enter_lobby', { mode: 'endless', funnel_name: 'spoof' });
    win.OpenDesignGameSDK.analytics.trackFunnel('onboarding', 2, { reached: true });
    win.OpenDesignGameSDK.analytics.trackFunnel('onboarding', 0, 'invalid');
    await win.OpenDesignGameSDK.analytics.flush();
    assert.equal(posted.length >= 1, true);
    assert.equal(posted[0].scope_id, 'es5-funnel-game');
    const es5Funnels = posted.flatMap((p) => p.batch).filter((e: any) => e.event === 'funnel_step');
    assert.equal(es5Funnels.length, 2);
    assert.equal(es5Funnels[0].properties.funnel_name, 'onboarding');
    assert.equal(es5Funnels[0].properties.step_index, 1);
    assert.equal(es5Funnels[0].properties.step_name, 'enter_lobby');
    assert.equal(es5Funnels[0].properties.mode, 'endless');
    assert.equal(es5Funnels[1].properties.funnel_name, 'onboarding');
    assert.equal(es5Funnels[1].properties.step_index, 2);
    assert.equal(es5Funnels[1].properties.step_name, undefined);
    assert.equal(es5Funnels[1].properties.reached, true);
  } finally {
    webDom.window.close();
  }

  // Playgama bridge forwards funnel_step (must not be skipped)
  const pgScript = buildPlaygamaOpenGameBridgeScript({ gameId: 'pg-funnel-1' });
  const pgDom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    runScripts: 'dangerously',
    url: 'https://games.example/index.html',
  });
  try {
    const sent: Array<{ name: string; data: Record<string, unknown> }> = [];
    const win = pgDom.window as unknown as Record<string, any>;
    win.bridge = {
      initialize: () => Promise.resolve(),
      platform: { id: 'yandex', language: 'en', isAudioEnabled: true, isExternalCallsSupported: false, sendMessage: () => Promise.resolve(), on: () => {} },
      analytics: { send: (name: string, data: Record<string, unknown>) => sent.push({ name, data }) },
      advertisement: { isRewardedSupported: false, isInterstitialSupported: false, on: () => {} },
    };
    win.eval(pgScript);
    win.OpenDesignGameSDK.analytics.trackFunnel('shop_checkout', 1, 'open_shop', { currency: 'gold' });
    await win.OpenDesignGameSDK.analytics.flush();
    const pgFunnel = sent.find((e) => e.name === 'funnel_step');
    assert.ok(pgFunnel);
    assert.equal(pgFunnel.data.funnel_name, 'shop_checkout');
    assert.equal(pgFunnel.data.step_index, 1);
    assert.equal(pgFunnel.data.step_name, 'open_shop');
    assert.equal(pgFunnel.data.currency, 'gold');
  } finally {
    pgDom.window.close();
  }

  // Studio preview mock captures funnel_step in __OM_ANALYTICS_TEST__
  const mockDom = new JSDOM(
    `<!doctype html><html><head>${buildGameAdsMockScript({ gameId: 'preview-funnel' })}</head><body></body></html>`,
    { runScripts: 'dangerously', url: 'http://127.0.0.1:4100/api/games/preview-funnel/play/index.html' },
  );
  try {
    const win = mockDom.window as unknown as Record<string, any>;
    win.OpenDesignGameSDK.analytics.trackFunnel('tutorial', 1, 'move');
    const mockEvents = win.__OM_ANALYTICS_TEST__.getEvents();
    assert.equal(
      mockEvents.some((e: any) => e.event === 'funnel_step' && e.properties.funnel_name === 'tutorial' && e.properties.step_index === 1 && e.properties.step_name === 'move'),
      true,
    );
  } finally {
    mockDom.window.close();
  }
});
