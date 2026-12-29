/**
 * Unified 3-layer game analytics & SDK telemetry module (`@opendesignai/game-sdk/analytics`).
 *
 * Layer 1 (SDK Health):
 *   - Delta-aggregated `sdk_usage_summary` flushed on hide/pagehide/dispose (zero double-counting).
 *   - Concise `sdk_api_error` emitted only on non-ad SDK failures/degradations.
 * Layer 2 (Game Funnel):
 *   - Zero-code automatic listeners over `ctx.onEvent` for boot, firstFrame, ready, round start/end,
 *     level progress, delta play duration (`game_session_end`), and ad button/result funnel.
 * Layer 3 (Custom Events):
 *   - `analytics.track(eventName, properties)` with strict snake_case validation, flat primitive
 *     redaction, bounded queue, batching, and error swallowing.
 *
 * Opt-in safety: external standalone installs default to silent `noop` unless `endpoint` + `spmA`
 * (or an explicit channel transport) is configured.
 */
import type { SdkEvent, SdkModule, SdkModuleContext } from '../../core/types.ts';
import {
  detectLocale,
  detectViewportBucket,
  generateUuidV4,
  isDoNotTrackEnabled,
  resolveAnonymousId,
  sanitizeFunnelStepName,
  sanitizeProperties,
  sanitizeShortCode,
  validateEventName,
} from './sanitize.ts';
import { createMiniGameAnalyticsTransport } from './transports/minigame.ts';
import { createMockAnalyticsTransport, type MockAnalyticsTransport } from './transports/mock.ts';
import { createNoopAnalyticsTransport } from './transports/noop.ts';
import { createPlaygamaAnalyticsTransport } from './transports/playgama.ts';
import { createTracertCollectorTransport } from './transports/tracert.ts';
import type {
  AnalyticsBatchMeta,
  AnalyticsEventRecord,
  AnalyticsEventSource,
  AnalyticsMockTestHandle,
  AnalyticsModuleOptions,
  AnalyticsProperties,
  AnalyticsRecordUsageDetails,
  AnalyticsTransport,
  GameBridgeAnalytics,
  SdkApiOutcome,
  SdkUsageBucket,
  SdkUsageSnapshot,
} from './types.ts';

const AD_RESULT_TYPES = new Set([
  'rewarded',
  'completed',
  'dismissed',
  'unavailable',
  'cooldown',
  'busy',
  'error',
]);

const LEVEL_EVENT_MAP: Record<string, string> = {
  levelStart: 'level_start',
  levelComplete: 'level_complete',
  levelFail: 'level_fail',
  levelPause: 'level_pause',
  levelResume: 'level_resume',
};

function resolveExternalCallsGate(
  ctx: SdkModuleContext,
  explicitGate?: () => boolean,
): () => boolean {
  return () => {
    if (typeof explicitGate === 'function') {
      try {
        if (!explicitGate()) return false;
      } catch {
        return false;
      }
    }
    if (ctx.driver?.isExternalCallsSupported === false) {
      return false;
    }
    const rawBridge = ctx.host.bridge as { platform?: { isExternalCallsSupported?: unknown } } | undefined;
    if (rawBridge?.platform && rawBridge.platform.isExternalCallsSupported === false) {
      return false;
    }
    return true;
  };
}

function resolveTransport(
  ctx: SdkModuleContext,
  options: AnalyticsModuleOptions,
  externalCallsGate: () => boolean,
): { transport: AnalyticsTransport; mockHandle: MockAnalyticsTransport | null } {
  const spec = options.transport ?? 'auto';
  if (spec && typeof spec === 'object' && typeof spec.send === 'function') {
    return { transport: spec, mockHandle: null };
  }
  if (spec === 'noop') {
    return { transport: createNoopAnalyticsTransport(), mockHandle: null };
  }
  if (spec === 'mock' || (spec === 'auto' && ctx.env.mode === 'preview')) {
    const mock = createMockAnalyticsTransport();
    return { transport: mock, mockHandle: mock };
  }
  if (spec === 'playgama') {
    return {
      transport: createPlaygamaAnalyticsTransport({
        getBridge: options.getPlaygamaBridge,
        globalScope: ctx.host,
      }),
      mockHandle: null,
    };
  }
  if (spec === 'minigame') {
    return {
      transport: createMiniGameAnalyticsTransport(ctx.driver?.analytics),
      mockHandle: null,
    };
  }
  if (
    (spec === 'tracert' || spec === 'auto')
    && typeof options.endpoint === 'string'
    && options.endpoint.trim().length > 0
    && typeof options.spmA === 'number'
    && Number.isFinite(options.spmA)
    && options.spmA > 0
  ) {
    return {
      transport: createTracertCollectorTransport({
        endpoint: options.endpoint,
        spmA: options.spmA,
        scopeId: options.scopeId ?? options.gameId,
        globalScope: ctx.host,
        respectDoNotTrack: options.respectDoNotTrack,
        isExternalCallsSupported: externalCallsGate,
        fetchFn: options.fetchFn,
        sendBeaconFn: options.sendBeaconFn,
      }),
      mockHandle: null,
    };
  }
  return { transport: createNoopAnalyticsTransport(), mockHandle: null };
}

function cloneUsageSnapshot(
  buckets: Map<string, SdkUsageBucket>,
  totalCalls: number,
  errorCalls: number,
  degradedStorage: boolean,
): SdkUsageSnapshot {
  const methods: Record<string, SdkUsageBucket> = {};
  for (const [key, b] of buckets.entries()) {
    methods[key] = { ...b };
  }
  return { methods, totalCalls, errorCalls, degradedStorage };
}

function formatTopMethodsSummary(buckets: Map<string, SdkUsageBucket>, maxLen = 120): string {
  const entries = [...buckets.entries()].sort((a, b) => b[1].count - a[1].count);
  const parts: string[] = [];
  let len = 0;
  for (const [key, b] of entries) {
    const token = `${key}:${b.count}`;
    const nextLen = len + (parts.length > 0 ? 1 : 0) + token.length;
    if (nextLen > maxLen) break;
    parts.push(token);
    len = nextLen;
  }
  return parts.join(',');
}

function normalizeErrorType(raw: unknown): string {
  if (raw && typeof raw === 'object') {
    const name = (raw as { name?: unknown }).name;
    if (typeof name === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(name.trim())) {
      return name.trim();
    }
  }
  return 'RuntimeError';
}

export function createAnalyticsModule(
  options: AnalyticsModuleOptions = {},
): SdkModule<'analytics', GameBridgeAnalytics> {
  return {
    name: 'analytics',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      const externalCallsGate = resolveExternalCallsGate(ctx, options.isExternalCallsSupported);
      const { transport, mockHandle } = resolveTransport(ctx, options, externalCallsGate);

      const maxQueueSize = Math.max(10, Math.min(200, options.maxQueueSize ?? 80));
      const flushBatchSize = Math.max(1, Math.min(100, options.flushBatchSize ?? 10));
      const flushIntervalMs = Math.max(0, options.flushIntervalMs ?? 12_000);
      const maxRuntimeErrors = Math.max(0, Math.min(20, options.maxRuntimeErrors ?? 5));
      const respectDoNotTrack = options.respectDoNotTrack !== false;

      let enabled = options.enabled !== false && !(respectDoNotTrack && isDoNotTrackEnabled(ctx.host));
      let disposed = false;

      let resolvedAnonymousId: string | null = null;
      const sessionId = generateUuidV4(ctx.host);
      const environment = options.environment ?? (ctx.env.mode === 'preview' ? 'test' : 'prod');
      const channel = options.channel ?? (ctx.env.mode === 'preview' ? 'preview' : String(ctx.env.host));
      const viewportBucket = detectViewportBucket(ctx.host);
      const locale = detectLocale(ctx.host);

      function getBatchMeta(): AnalyticsBatchMeta {
        if (resolvedAnonymousId === null) {
          resolvedAnonymousId = enabled && transport.provider !== 'noop'
            ? resolveAnonymousId(ctx.host, options.gameId)
            : generateUuidV4(ctx.host);
        }
        return {
          anonymousId: resolvedAnonymousId,
          sessionId,
          environment,
          sdkName: 'opengame-sdk',
          sdkVersion: ctx.sdkVersion,
          behaviorVersion: '1',
        };
      }

      const baseProps: AnalyticsProperties = {
        product: 'opengame_runtime',
        channel,
        sdk_version: ctx.sdkVersion,
        viewport_bucket: viewportBucket,
        locale,
        ...(typeof options.gameId === 'string' && options.gameId.trim()
          ? { game_id: options.gameId.trim().slice(0, 128) }
          : {}),
        ...(typeof options.publicationId === 'string' && options.publicationId.trim()
          ? { publication_id: options.publicationId.trim().slice(0, 128) }
          : {}),
        ...(typeof options.publishVersion === 'string' && options.publishVersion.trim()
          ? { publish_version: options.publishVersion.trim().slice(0, 64) }
          : {}),
      };

      const queue: AnalyticsEventRecord[] = [];
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      let flushing: Promise<void> | null = null;
      let preparingUrgentFlush = false;

      // Delta usage buckets (cleared on every summary flush to prevent double counting).
      const deltaUsage = new Map<string, SdkUsageBucket>();
      let deltaTotalCalls = 0;
      let deltaErrorCalls = 0;
      let deltaUnavailableCalls = 0;
      let degradedStorage = false;
      let summarySeq = 0;

      // Cumulative usage view for mock/test inspection.
      const cumulativeUsage = new Map<string, SdkUsageBucket>();
      let cumulativeTotalCalls = 0;
      let cumulativeErrorCalls = 0;

      // Session / round timers.
      const bootAt = ctx.now();
      let activeSince: number | null = enabled ? bootAt : null;
      let pendingPlayDurationMs = 0;
      let sessionSeq = 0;
      let roundIndex = 0;
      let roundStartedAt: number | null = null;
      let runtimeErrorCount = 0;

      function clearTimer(): void {
        if (flushTimer !== null) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
      }

      function scheduleFlush(): void {
        if (disposed || !enabled || flushTimer !== null || flushIntervalMs <= 0) return;
        flushTimer = setTimeout(() => {
          flushTimer = null;
          void flushNow({ urgent: false });
        }, flushIntervalMs);
        if (typeof (flushTimer as { unref?: () => void }).unref === 'function') {
          (flushTimer as { unref: () => void }).unref();
        }
      }

      function enqueue(
        eventName: string,
        source: AnalyticsEventSource,
        extraProps: AnalyticsProperties = {},
      ): void {
        if (disposed || !enabled) return;
        const record: AnalyticsEventRecord = {
          id: generateUuidV4(ctx.host),
          occurredAt: new Date(ctx.now()).toISOString(),
          event: eventName,
          source,
          properties: {
            ...extraProps,
            ...baseProps,
          },
        };
        if (queue.length >= maxQueueSize) {
          queue.shift();
        }
        queue.push(record);
        if (preparingUrgentFlush) return;
        if (queue.length >= flushBatchSize) {
          clearTimer();
          void flushNow({ urgent: false });
        } else {
          scheduleFlush();
        }
      }

      function recordUsageBucket(
        map: Map<string, SdkUsageBucket>,
        key: string,
        outcome: SdkApiOutcome,
      ): void {
        let b = map.get(key);
        if (!b) {
          b = { count: 0, okCount: 0, failCount: 0, unavailableCount: 0 };
          map.set(key, b);
        }
        b.count += 1;
        if (outcome === 'success') b.okCount += 1;
        else if (outcome === 'unavailable') b.unavailableCount += 1;
        else if (outcome === 'failure') b.failCount += 1;
      }

      function recordApiUsage(
        moduleName: string,
        methodName: string,
        outcome: SdkApiOutcome = 'success',
        details?: AnalyticsRecordUsageDetails,
      ): void {
        if (disposed || !enabled) return;
        const mod = sanitizeShortCode(moduleName, 24) ?? 'unknown';
        const method = sanitizeShortCode(methodName, 32) ?? 'unknown';
        const key = `${mod}.${method}`;

        recordUsageBucket(deltaUsage, key, outcome);
        recordUsageBucket(cumulativeUsage, key, outcome);
        deltaTotalCalls += 1;
        cumulativeTotalCalls += 1;
        if (outcome === 'failure') {
          deltaErrorCalls += 1;
          cumulativeErrorCalls += 1;
        } else if (outcome === 'unavailable') {
          deltaUnavailableCalls += 1;
        }
        if (details?.degradedToMemory) {
          degradedStorage = true;
        }

        // Emit concise error event only for non-ad failures/degradations (avoids doubling ad_result).
        if (mod !== 'ads' && (outcome === 'failure' || outcome === 'unavailable')) {
          const errProps: AnalyticsProperties = {
            sdk_module: mod,
            sdk_method: method,
            outcome,
            ...(details?.provider ? { provider: sanitizeShortCode(details.provider, 24) ?? 'unknown' } : {}),
            ...(details?.errorCode ? { error_code: sanitizeShortCode(details.errorCode, 48) ?? 'UNKNOWN' } : {}),
            ...(typeof details?.durationMs === 'number' && Number.isFinite(details.durationMs)
              ? { duration_ms: Math.max(0, Math.round(details.durationMs)) }
              : {}),
            ...(details?.degradedToMemory ? { degraded_to_memory: true } : {}),
          };
          enqueue('sdk_api_error', 'sdk_error', errProps);
        }
      }

      function enqueueDeltaSummary(): void {
        if (deltaTotalCalls <= 0) return;
        summarySeq += 1;
        const topMethods = formatTopMethodsSummary(deltaUsage);
        const props: AnalyticsProperties = {
          summary_seq: summarySeq,
          total_calls: deltaTotalCalls,
          error_calls: deltaErrorCalls,
          unavailable_calls: deltaUnavailableCalls,
          unique_methods: deltaUsage.size,
          degraded_storage: degradedStorage,
          ...(topMethods ? { top_methods: topMethods } : {}),
        };
        deltaUsage.clear();
        deltaTotalCalls = 0;
        deltaErrorCalls = 0;
        deltaUnavailableCalls = 0;
        enqueue('sdk_usage_summary', 'sdk_summary', props);
      }

      function accrueActiveDuration(): void {
        if (activeSince === null) return;
        const nowTs = ctx.now();
        if (nowTs > activeSince) {
          pendingPlayDurationMs += nowTs - activeSince;
        }
        activeSince = null;
      }

      function enqueueSessionDelta(): void {
        accrueActiveDuration();
        if (pendingPlayDurationMs <= 0) return;
        sessionSeq += 1;
        const duration = Math.max(0, Math.round(pendingPlayDurationMs));
        pendingPlayDurationMs = 0;
        enqueue('game_session_end', 'funnel', {
          session_seq: sessionSeq,
          play_duration_ms: duration,
        });
      }

      async function flushNow(flushOpts: { urgent?: boolean } = {}): Promise<void> {
        clearTimer();
        if (!enabled) {
          queue.length = 0;
          return;
        }
        if (flushOpts.urgent) {
          preparingUrgentFlush = true;
          try {
            enqueueSessionDelta();
            enqueueDeltaSummary();
          } finally {
            preparingUrgentFlush = false;
          }
        }
        if (queue.length === 0) return;
        if (flushing && !flushOpts.urgent) {
          await flushing;
          if (queue.length === 0) return;
        }

        const batch = queue.splice(0, queue.length);
        const meta = getBatchMeta();
        const run = Promise.resolve()
          .then(() => transport.send(batch, meta, { urgent: Boolean(flushOpts.urgent) }))
          .then(() => undefined, () => undefined);

        flushing = run;
        try {
          await run;
        } finally {
          if (flushing === run) flushing = null;
        }
      }

      function handleBackgroundHide(): void {
        if (disposed) return;
        void flushNow({ urgent: true });
      }

      function handleForegroundShow(): void {
        if (disposed || !enabled) return;
        if (activeSince === null) {
          activeSince = ctx.now();
        }
      }

      function handleKernelEvent(ev: SdkEvent): void {
        if (disposed) return;
        const payload = ev.payload ?? {};

        if (ev.module === 'core') {
          if (ev.type === 'firstFrameReady') {
            recordApiUsage('lifecycle', 'firstFrameReady', 'success');
            enqueue('game_first_frame', 'funnel', {
              load_ms: Math.max(0, Math.round(ev.timestamp - bootAt)),
            });
          } else if (ev.type === 'ready') {
            recordApiUsage('lifecycle', 'ready', 'success');
            enqueue('game_ready', 'funnel', {
              ready_ms: Math.max(0, Math.round(ev.timestamp - bootAt)),
            });
          } else if (ev.type === 'gameplayStart') {
            recordApiUsage('lifecycle', 'gameplayStart', 'success');
            roundIndex += 1;
            roundStartedAt = ev.timestamp;
            enqueue('game_round_start', 'funnel', { round_index: roundIndex });
          } else if (ev.type === 'gameplayStop') {
            recordApiUsage('lifecycle', 'gameplayStop', 'success');
            const roundDurationMs = roundStartedAt !== null ? Math.max(0, Math.round(ev.timestamp - roundStartedAt)) : 0;
            roundStartedAt = null;
            enqueue('game_round_end', 'funnel', {
              round_index: roundIndex,
              round_duration_ms: roundDurationMs,
            });
          } else if (ev.type in LEVEL_EVENT_MAP) {
            recordApiUsage('lifecycle', ev.type, 'success');
            const levelProps: AnalyticsProperties = {};
            if (typeof payload.level === 'number' && Number.isFinite(payload.level)) {
              levelProps.level = payload.level;
            } else if (typeof payload.level === 'string' && payload.level.trim()) {
              levelProps.level = payload.level.trim().slice(0, 32);
            }
            enqueue(LEVEL_EVENT_MAP[ev.type], 'funnel', levelProps);
          } else if (ev.type === 'hostHide') {
            handleBackgroundHide();
          } else if (ev.type === 'hostShow') {
            handleForegroundShow();
          }
          return;
        }

        if (ev.module === 'ads') {
          const placement = typeof payload.placement === 'string' && payload.placement.trim()
            ? payload.placement.trim().slice(0, 64)
            : 'default';
          const adKind = typeof payload.kind === 'string' && payload.kind.trim()
            ? payload.kind.trim().slice(0, 24)
            : 'rewarded';

          if (ev.type === 'button_shown') {
            recordApiUsage('ads', 'trackButtonShown', 'success');
            enqueue('ad_button_shown', 'funnel', { placement, ad_kind: adKind });
            return;
          }

          if (AD_RESULT_TYPES.has(ev.type)) {
            const method = adKind === 'interstitial'
              ? 'showInterstitial'
              : adKind === 'banner'
                ? 'showBanner'
                : 'showRewarded';
            const outcome: SdkApiOutcome = ev.type === 'rewarded' || ev.type === 'completed'
              ? 'success'
              : ev.type === 'dismissed'
                ? 'dismissed'
                : ev.type === 'cooldown'
                  ? 'cooldown'
                  : ev.type === 'busy'
                    ? 'busy'
                    : ev.type === 'unavailable'
                      ? 'unavailable'
                      : 'failure';
            recordApiUsage('ads', method, outcome);
            const resultProps: AnalyticsProperties = {
              placement,
              ad_kind: adKind,
              status: ev.type,
              rewarded: ev.type === 'rewarded' || payload.rewarded === true,
              ...(typeof payload.provider === 'string' && payload.provider.trim()
                ? { provider: payload.provider.trim().slice(0, 24) }
                : {}),
              ...(typeof payload.code === 'string' && payload.code.trim()
                ? { error_code: sanitizeShortCode(payload.code, 48) ?? 'AD_ERROR' }
                : {}),
            };
            enqueue('ad_result', 'funnel', resultProps);
          }
          return;
        }

        if (ev.module === 'storage') {
          const degraded = payload.provider === 'memory';
          recordApiUsage('storage', ev.type, 'success', {
            provider: typeof payload.provider === 'string' ? payload.provider : undefined,
            degradedToMemory: degraded,
          });
          return;
        }

        if (
          ev.module === 'device'
          || ev.module === 'share'
          || ev.module === 'ui'
          || ev.module === 'engagement'
        ) {
          recordApiUsage(ev.module, ev.type, 'success', {
            provider: typeof payload.provider === 'string' ? payload.provider : undefined,
          });
        }
      }

      const cleanups: Array<() => void> = [];
      cleanups.push(ctx.onEvent(handleKernelEvent));

      // Bind browser visibilitychange & pagehide listeners for reliable flush on tab switch / close.
      const doc = ctx.host.document as
        | { hidden?: boolean; visibilityState?: string; addEventListener?: Function; removeEventListener?: Function }
        | undefined;
      if (doc && typeof doc.addEventListener === 'function') {
        const onVisibility = () => {
          const isHidden = doc.hidden === true || doc.visibilityState === 'hidden';
          if (isHidden) handleBackgroundHide();
          else handleForegroundShow();
        };
        doc.addEventListener('visibilitychange', onVisibility);
        cleanups.push(() => {
          try { doc.removeEventListener?.('visibilitychange', onVisibility); } catch { /* ignore */ }
        });
      }
      if (typeof ctx.host.addEventListener === 'function') {
        const onPageHide = () => handleBackgroundHide();
        (ctx.host.addEventListener as Function)('pagehide', onPageHide);
        cleanups.push(() => {
          try { (ctx.host.removeEventListener as Function | undefined)?.('pagehide', onPageHide); } catch { /* ignore */ }
        });

        if (options.captureRuntimeErrors) {
          const onError = (errEvent: { error?: unknown }) => {
            if (runtimeErrorCount >= maxRuntimeErrors) return;
            runtimeErrorCount += 1;
            enqueue('game_runtime_error', 'sdk_error', {
              error_type: normalizeErrorType(errEvent?.error),
              source: 'window_error',
            });
          };
          const onRejection = (rejEvent: { reason?: unknown }) => {
            if (runtimeErrorCount >= maxRuntimeErrors) return;
            runtimeErrorCount += 1;
            enqueue('game_runtime_error', 'sdk_error', {
              error_type: normalizeErrorType(rejEvent?.reason),
              source: 'unhandled_rejection',
            });
          };
          (ctx.host.addEventListener as Function)('error', onError);
          (ctx.host.addEventListener as Function)('unhandledrejection', onRejection);
          cleanups.push(() => {
            try { (ctx.host.removeEventListener as Function | undefined)?.('error', onError); } catch { /* ignore */ }
            try { (ctx.host.removeEventListener as Function | undefined)?.('unhandledrejection', onRejection); } catch { /* ignore */ }
          });
        }
      }

      // Emit initial boot & session start funnel events.
      enqueue('game_boot', 'funnel', {});
      enqueue('game_session_start', 'funnel', {});

      // Expose preview/test inspection handle when using MockAnalyticsTransport.
      if (mockHandle && options.exposeTestHook !== false) {
        const testHandle: AnalyticsMockTestHandle = {
          getEvents() {
            return [...mockHandle.getEvents(), ...queue.map((item) => ({ ...item, properties: { ...item.properties } }))];
          },
          getSdkSummary() {
            return cloneUsageSnapshot(cumulativeUsage, cumulativeTotalCalls, cumulativeErrorCalls, degradedStorage);
          },
          reset() {
            mockHandle.reset();
            queue.length = 0;
            deltaUsage.clear();
            cumulativeUsage.clear();
            deltaTotalCalls = 0;
            deltaErrorCalls = 0;
            deltaUnavailableCalls = 0;
            cumulativeTotalCalls = 0;
            cumulativeErrorCalls = 0;
            degradedStorage = false;
            pendingPlayDurationMs = 0;
            activeSince = ctx.now();
            summarySeq = 0;
            sessionSeq = 0;
            roundIndex = 0;
            roundStartedAt = null;
            runtimeErrorCount = 0;
          },
        };
        try {
          ctx.host.__OM_ANALYTICS_TEST__ = testHandle;
        } catch {
          // Ignore non-writable scopes.
        }
      }

      const api: GameBridgeAnalytics = {
        get provider() {
          return transport.provider;
        },
        track(eventName: string, properties?: Record<string, unknown>) {
          try {
            if (!enabled || disposed) return;
            const validName = validateEventName(eventName, false);
            if (!validName) {
              if (ctx.env.mode === 'preview' && typeof console !== 'undefined' && typeof console.warn === 'function') {
                console.warn(`[OpenDesignGameSDK.analytics] Ignored invalid event name: ${String(eventName)}`);
              }
              return;
            }
            const cleanProps = sanitizeProperties(properties);
            enqueue(validName, 'custom', cleanProps);
          } catch {
            // Never throw into game code.
          }
        },
        trackFunnel(
          funnelName: string,
          stepIndex: number,
          stepNameOrProps?: string | Record<string, unknown>,
          maybeProps?: Record<string, unknown>,
        ) {
          try {
            if (!enabled || disposed) return;
            const validFunnel = validateEventName(funnelName, false);
            if (!validFunnel) {
              if (ctx.env.mode === 'preview' && typeof console !== 'undefined' && typeof console.warn === 'function') {
                console.warn(`[OpenDesignGameSDK.analytics] Ignored invalid funnel name: ${String(funnelName)}`);
              }
              return;
            }
            if (typeof stepIndex !== 'number' || !Number.isInteger(stepIndex) || stepIndex < 1 || stepIndex > 100) {
              if (ctx.env.mode === 'preview' && typeof console !== 'undefined' && typeof console.warn === 'function') {
                console.warn(`[OpenDesignGameSDK.analytics] Ignored invalid funnel stepIndex (expected integer 1..100): ${String(stepIndex)}`);
              }
              return;
            }
            let cleanStepName: string | undefined;
            let rawProps: Record<string, unknown> | undefined = maybeProps;
            if (typeof stepNameOrProps === 'string') {
              cleanStepName = sanitizeFunnelStepName(stepNameOrProps, 48);
            } else if (
              stepNameOrProps
              && typeof stepNameOrProps === 'object'
              && !Array.isArray(stepNameOrProps)
              && rawProps === undefined
            ) {
              rawProps = stepNameOrProps;
            }
            const cleanProps = sanitizeProperties(rawProps, { maxKeys: 12 });
            const funnelProps: AnalyticsProperties = {
              ...cleanProps,
              funnel_name: validFunnel,
              step_index: stepIndex,
              ...(cleanStepName ? { step_name: cleanStepName } : {}),
            };
            enqueue('funnel_step', 'funnel', funnelProps);
          } catch {
            // Never throw into game code.
          }
        },
        flush(flushOpts?: { urgent?: boolean }) {
          return flushNow(flushOpts).catch(() => undefined);
        },
        setEnabled(next: boolean) {
          const nextEnabled = Boolean(next);
          if (nextEnabled === enabled) return;
          enabled = nextEnabled;
          if (!enabled) {
            clearTimer();
            queue.length = 0;
            deltaUsage.clear();
            deltaTotalCalls = 0;
            deltaErrorCalls = 0;
            deltaUnavailableCalls = 0;
            pendingPlayDurationMs = 0;
            activeSince = null;
          } else {
            activeSince = ctx.now();
          }
        },
        isEnabled() {
          return enabled;
        },
        recordApiUsage,
      };

      return {
        api,
        dispose() {
          if (disposed) return;
          const finalFlush = enabled ? flushNow({ urgent: true }) : null;
          disposed = true;
          clearTimer();
          for (const cleanup of cleanups) {
            try { cleanup(); } catch { /* ignore */ }
          }
          cleanups.length = 0;
          if (finalFlush) {
            void finalFlush.finally(() => {
              try { transport.dispose?.(); } catch { /* ignore */ }
            });
          } else {
            try { transport.dispose?.(); } catch { /* ignore */ }
          }
        },
      };
    },
  };
}
