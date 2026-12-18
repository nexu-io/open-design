import { getOpenDesignHost } from '@open-design/host';
import { reportExperienceEvent } from '../observability/experience-diagnostics';
// Direct-fetch safety telemetry transport.
//
// Why this exists alongside posthog-js's autocapture
// ---------------------------------------------------
// Two design constraints make posthog-js's normal capture path insufficient
// for safety / reliability telemetry:
//
//   1. **Consent gate.** `posthog.opt_out_capturing()` silences ALL captures.
//      Product policy is that *safety* telemetry — exceptions, white
//      screens, dropped chunks, long tasks, stuck runs — flows
//      unconditionally so we don't lose ground truth on stability when a
//      user opts out of general analytics. The user-facing copy in
//      Settings → Privacy must reflect this.
//
//   2. **Lazy-load window.** posthog-js is dynamically `import()`-ed only
//      after `/api/analytics/config` returns AND the user has consented.
//      Errors / metrics that fire during the first 1-2 seconds (React
//      hydration, early effects, route init) are lost. We hook the
//      relevant browser events synchronously at module load, before any
//      of that, and buffer until we have credentials.
//
// This module exposes two surfaces:
//
//   - `reportHandledException` / `installErrorHandlers` — emit shaped
//     `$exception` events (used directly + via `window.error` /
//     `unhandledrejection`).
//   - `reportSafetyEvent(eventName, properties)` — generic transport for
//     non-exception observability events (long tasks, white screens,
//     resource errors, boot timing, etc.) that need the same
//     consent-bypass + early-buffer guarantees.
//
// To avoid duplicate `$exception` events, `client.ts` sets
// `capture_exceptions: false` on the posthog-js init — this module is the
// single source of truth for browser exception capture.

import {
  buildClientTelemetryParams,
  isClientMetricEventName,
  parseClientMetricEvent,
  parseInputAggregationTrial,
  type InputAggregationTrial,
  type ClientMetricProps,
  type AnalyticsClientType,
} from '@open-design/contracts/analytics';
import { isResolvedAppVersion } from './app-version';
import { scrubExceptionList, scrubFilePath, scrubMcpTokens } from './scrub';
import { InputAggregation } from './input-aggregation';
import { openInputAggregationStore } from './input-aggregation-store';
import { inputAggregationSender, inputTelemetryCapture } from './input-aggregation-transport';

export type BrowserOsName =
  | 'Mac OS X'
  | 'Windows'
  | 'Linux'
  | 'Android'
  | 'iOS'
  | 'Chrome OS'
  | 'unknown';

interface BrowserOsSignals {
  platform?: string;
  userAgent?: string;
  userAgentDataPlatform?: string;
  maxTouchPoints?: number;
}

/** Keep direct-fetch telemetry on the same low-cardinality OS vocabulary as PostHog. */
export function classifyBrowserOsName(signals: BrowserOsSignals): BrowserOsName {
  const platform = `${signals.userAgentDataPlatform ?? ''} ${signals.platform ?? ''}`.toLowerCase();
  const userAgent = (signals.userAgent ?? '').toLowerCase();
  const combined = `${platform} ${userAgent}`;

  if (combined.includes('android')) return 'Android';
  if (
    /iphone|ipad|ipod/u.test(combined)
    || (platform.includes('mac') && (signals.maxTouchPoints ?? 0) > 1)
  ) {
    return 'iOS';
  }
  if (/windows|win32|win64/u.test(combined)) return 'Windows';
  if (/macintosh|mac os|macintel|darwin/u.test(combined)) return 'Mac OS X';
  if (/cros|chrome os/u.test(combined)) return 'Chrome OS';
  if (/linux|x11/u.test(combined)) return 'Linux';
  return 'unknown';
}

export function detectBrowserOsName(): BrowserOsName {
  if (typeof navigator === 'undefined') return 'unknown';
  const navigatorWithUaData = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  return classifyBrowserOsName({
    platform: navigator.platform,
    userAgent: navigator.userAgent,
    userAgentDataPlatform: navigatorWithUaData.userAgentData?.platform,
    maxTouchPoints: navigator.maxTouchPoints,
  });
}

interface ExceptionTrackingContext {
  apiKey: string;
  host: string;
  distinctId: string;
  clientType: AnalyticsClientType;
  osName: BrowserOsName;
  appVersion?: string;
  sessionId?: string;
  telemetryEnv?: string;
  channel?: string;
  appSessionId?: string;
  platform?: string;
  osVersion?: string;
  arch?: string;
  /** Bootstrap had no installation id yet (fresh install, not opted out). */
  identityPending?: boolean;
  inputAggregation?: InputAggregationTrial | null;
}

interface BufferedSafetyEvent {
  eventName: string;
  body: { properties: Record<string, unknown> };
  timestamp: string;
}

// Cap the buffer so a chain of early errors (e.g. infinite render loop
// before posthog-js loads) cannot grow indefinitely. 50 is enough to
// capture the burst that usually surrounds a real bug while keeping the
// memory footprint trivial.
const MAX_BUFFER_SIZE = 50;

// PostHog's exception ingestion requires a `platform` on each stack frame.
// Mirrors the value posthog-js stamps so our hand-built events pass the
// same server-side processing. See `buildExceptionList`.
const FRAME_PLATFORM = 'web:javascript';

let context: ExceptionTrackingContext | null = null;
// Installation identity pushed by the provider; survives a late bootstrap.
let installationDistinctId: string | null = null;
const buffer: BufferedSafetyEvent[] = [];
let installed = false;
type CloudExceptionForwarder = (
  error: unknown,
  meta: {
    source: 'window_error' | 'unhandled_rejection' | 'handled_exception';
    message?: string;
    filename?: string;
  },
) => boolean;
let cloudExceptionForwarder: CloudExceptionForwarder | null = null;

/**
 * Registers the Cloud Lens exception forwarder so cloud mode routes browser
 * exceptions to Lens instead of buffering/sending them to PostHog. Returns an
 * idempotent teardown callback.
 */
export function setCloudExceptionForwarder(
  forwarder: CloudExceptionForwarder | null,
): () => void {
  cloudExceptionForwarder = forwarder;
  if (forwarder) {
    // Discard pre-bootstrap PostHog buffer items so cloud mode never leaks them.
    buffer.length = 0;
  }
  return () => {
    if (cloudExceptionForwarder === forwarder) {
      cloudExceptionForwarder = null;
    }
  };
}
let inputAggregation: { instance: InputAggregation; destination: string; unsubscribeShutdown?: () => void } | null = null;
let retiringInputAggregation: Promise<void> = Promise.resolve();
let inputAggregationTimer: ReturnType<typeof setInterval> | null = null;
let flushInputCollector: (() => void) | null = null;
let lastInputStatusAt = 0;
let lastInputStatus = '';

export function registerInputCollectorFlush(flush: () => void): () => void {
  flushInputCollector = flush;
  return () => { if (flushInputCollector === flush) flushInputCollector = null; };
}

function ensureInputAggregation(): InputAggregation | null {
  if (typeof window === 'undefined' || window.location.pathname === '/desktop-pet' || !context || holdsMetricsForIdentity()) return null;
  const trial = parseInputAggregationTrial(context.inputAggregation, context.host, context.apiKey);
  if (!trial) {
    void inputAggregation?.instance.setMode('paused');
    return null;
  }
  const destination = `${context.host.replace(/\/+$/, '')}/i/v0/e/`;
  const contextHost = context.host.replace(/\/+$/, '');
  const key = context.apiKey;
  const scope = `${destination}:${key}:${context.distinctId}`;
  const owner = `${scope}:shadow`;
  if (!inputAggregation || inputAggregation.destination !== owner) {
    if (inputAggregation) {
      inputAggregation.unsubscribeShutdown?.();
      const previous = inputAggregation.instance;
      retiringInputAggregation = retiringInputAggregation.then(() => previous.setMode('paused')).then(() => previous.close());
    }
    const summaries = inputAggregationSender(contextHost, key);
    const originals = inputAggregationSender(contextHost, key, true);
    const send = async (events: Parameters<typeof summaries>[0]) => {
      for (const event of events.filter(e => e.event === 'client_input_responsiveness')) {
        if (!await originals([event])) return false;
      }
      const batch = events.filter(e => e.event === 'client_input_responsiveness_summary');
      return !batch.length || await summaries(batch);
    };
    const instance = new InputAggregation(send, retiringInputAggregation.then(() => openInputAggregationStore(scope)),
      { retryBackoff: true, mode: trial.mode });
    inputAggregation = { instance, destination: owner };
    inputAggregation.unsubscribeShutdown = getOpenDesignHost()?.inputTelemetry?.subscribeShutdown?.(async () => {
      if (inputAggregation?.instance !== instance) return;
      flushInputCollector?.();
      await instance.prepareShutdown();
    });
    void instance.tick();
    if (!inputAggregationTimer) {
      inputAggregationTimer = setInterval(() => {
        const instance = inputAggregation?.instance;
        if (!instance) return;
        void instance.tick().then(() => {
          const trial = context && parseInputAggregationTrial(context.inputAggregation, context.host, context.apiKey);
          if (!trial) return;
          const status = instance.diagnostics();
          const key = `${instance.pageId}:${trial.revision}:${status.mode}:${status.stopped_reason}:${status.persistence_ready}`;
          if (Date.now() - lastInputStatusAt < 3_600_000 && key === lastInputStatus) return;
          lastInputStatusAt = Date.now(); lastInputStatus = key;
          reportSafetyEvent('client_input_aggregation_status', { metric_schema_version: 1, telemetry_capability: 'supported',
            aggregation_page_id: instance.pageId, input_trial_id: trial.trial_id, input_trial_revision: trial.revision, ...status });
        });
      }, 5000);
      window.addEventListener('pagehide', () => { flushInputCollector?.(); void inputAggregation?.instance.flush('pagehide'); });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') { flushInputCollector?.(); void inputAggregation?.instance.flush('hidden'); }
      });
      // A network flap retries saved facts without bypassing the hourly summary deadline.
      window.addEventListener('online', () => { flushInputCollector?.(); void inputAggregation?.instance.tick(); });
    }
  }
  void inputAggregation.instance.setMode(trial?.mode ?? 'shadow');
  return inputAggregation.instance;
}

/** A missing/invalid runtime configuration pauses only summaries; original safety events keep flowing. */
export function patchInputAggregationTrial(value: unknown): void {
  if (!context) return;
  const next = parseInputAggregationTrial(value, context.host, context.apiKey);
  if (JSON.stringify(next) === JSON.stringify(context.inputAggregation ?? null)) return;
  flushInputCollector?.();
  context = { ...context, inputAggregation: next };
  ensureInputAggregation();
}

// Upper bound on how long stability metrics wait for the installation id. If
// the id never arrives (e.g. a failed config write), held metrics are released
// under the bootstrap identity rather than lost.
const IDENTITY_HOLD_MS = 60_000;
let identityHoldTimer: ReturnType<typeof setTimeout> | null = null;

/** Metrics are held while a fresh install has not minted its installation id. */
function holdsMetricsForIdentity(): boolean {
  return context?.identityPending === true && installationDistinctId == null;
}

/** Every safety event except exceptions waits for the installation id, so
 * legacy stability events (e.g. client_boot_timing) share the session identity
 * too. Exceptions keep flowing immediately: capture beats attribution. */
function heldForIdentity(eventName: string): boolean {
  return eventName !== '$exception';
}

function releaseHeldMetrics(): void {
  if (identityHoldTimer !== null) { clearTimeout(identityHoldTimer); identityHoldTimer = null; }
  if (context) context = { ...context, identityPending: false };
  drainBuffer();
}

function drainBuffer(): void {
  ensureInputAggregation();
  if (context == null || buffer.length === 0) return;
  const holding = holdsMetricsForIdentity();
  const keep: BufferedSafetyEvent[] = [];
  for (const item of buffer.splice(0, buffer.length)) {
    if (holding && heldForIdentity(item.eventName)) keep.push(item);
    else dispatch(item);
  }
  buffer.push(...keep);
}

export function setExceptionTrackingContext(next: ExceptionTrackingContext): void {
  const updated = {
    ...next,
    // An installation id learned via setIdentity outranks a bootstrap that
    // resolved its config before the id was minted (OPEND-4220).
    distinctId: installationDistinctId ?? next.distinctId,
    appSessionId: next.appSessionId ?? context?.appSessionId,
    // A later re-bridge that does not know about identity keeps the hold.
    identityPending: next.identityPending ?? context?.identityPending,
  };
  if (context && ['apiKey', 'host', 'distinctId', 'appSessionId', 'appVersion', 'channel', 'telemetryEnv'].some(k =>
    context?.[k as keyof ExceptionTrackingContext] !== updated[k as keyof ExceptionTrackingContext])) flushInputCollector?.();
  context = updated;
  // Invariant (OPEND-4220 retest 2): on a fresh install, stability metrics
  // emitted before the installation id exists are held, not sent under the
  // anonymous id, so one first session never splits across device ids — e.g.
  // a navigation's `started` and its terminal events. Exceptions still flow.
  if (holdsMetricsForIdentity() && identityHoldTimer === null) {
    identityHoldTimer = setTimeout(() => { identityHoldTimer = null; releaseHeldMetrics(); }, IDENTITY_HOLD_MS);
  }
  drainBuffer();
}

export function clearExceptionTrackingContext(): void {
  // Called when /api/analytics/config returns `key: null` (no build-time
  // POSTHOG_KEY, e.g. a fork build). The buffered events stay in memory
  // until the page unloads — no key, nowhere to send them, but also
  // nothing leaks.
  flushInputCollector?.();
  context = null;
  installationDistinctId = null;
  if (inputAggregation) {
    inputAggregation.unsubscribeShutdown?.();
    const previous = inputAggregation.instance;
    retiringInputAggregation = retiringInputAggregation.then(() => previous.setMode('paused')).then(() => previous.close());
  }
  inputAggregation = null;
  if (identityHoldTimer !== null) { clearTimeout(identityHoldTimer); identityHoldTimer = null; }
}

// Switches the safety channel to the installation identity once it exists.
// On a fresh install bootstrap runs before the installation id is minted and
// falls back to the anonymous id; without this patch every stability event in
// that session keeps the anonymous id while native events use the
// installation id (OPEND-4220). No-op until a context exists.
export function patchExceptionTrackingDistinctId(distinctId: string | null): void {
  if (!distinctId) return;
  if (context && context.distinctId !== distinctId) flushInputCollector?.();
  installationDistinctId = distinctId;
  if (!context) return;
  if (context.distinctId !== distinctId) context = { ...context, distinctId };
  // Held first-session metrics now go out under the installation id.
  releaseHeldMetrics();
}

// Patches only the appVersion field on an existing context. Safe to call
// mid-session when the real version arrives after boot (e.g. /api/version
// resolves after the initial '0.0.0' placeholder). No-op if context hasn't
// been set yet.
export function patchExceptionTrackingAppVersion(version: string): void {
  if (!context || !isResolvedAppVersion(version)) return;
  if (context.appVersion !== version) flushInputCollector?.();
  context = { ...context, appVersion: version };
}

// Called once at app boot. Idempotent — repeated calls are no-ops.
export function installErrorHandlers(): void {
  if (installed) return;
  if (typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (event) => {
    const message = event.message || 'Uncaught error';
    const filename = typeof event.filename === 'string' ? event.filename : undefined;
    if (
      cloudExceptionForwarder?.(event.error ?? event.message, {
        source: 'window_error',
        message,
        filename,
      })
    ) {
      return;
    }
    captureException(event.error, message, {
      filename,
      lineno: typeof event.lineno === 'number' ? event.lineno : undefined,
      colno: typeof event.colno === 'number' ? event.colno : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const fallback =
      typeof reason === 'string' ? reason : 'Unhandled promise rejection';
    if (cloudExceptionForwarder?.(reason, { source: 'unhandled_rejection', message: fallback })) {
      return;
    }
    captureException(reason, fallback);
  });
}

// Public entry point for code paths that catch their own error but still
// want it visible in PostHog (e.g. an ErrorBoundary's componentDidCatch).
// Unhandled errors go through the window listeners above.
export function reportHandledException(error: unknown, message?: string): void {
  const resolvedMessage = message || defaultMessage(error);
  if (cloudExceptionForwarder?.(error, { source: 'handled_exception', message: resolvedMessage })) {
    return;
  }
  captureException(error, resolvedMessage, { handled: true });
}

interface CaptureMetadata {
  filename?: string;
  lineno?: number;
  colno?: number;
  handled?: boolean;
}

// Generic "the fetch could not complete" wordings across engines. As an
// uncaught exception these carry no URL and no status, so they're
// uninformative on their own — but we only suppress them in the packaged
// runtime (see `isIgnorableNoise`), never the web app.
const FETCH_FAILURE_MESSAGES = new Set([
  'Failed to fetch', // Chromium (Electron, Chrome)
  'Load failed', // WebKit (Safari)
  'NetworkError when attempting to fetch resource.', // Firefox
]);

// A frame originates in packaged desktop app code when its (pre-scrub) path
// is either:
//   - served from the `od://` scheme — the packaged renderer, all platforms;
//   - a `file://` path inside the macOS app bundle, i.e. it contains
//     `.app/Contents/Resources` (source-mapped frames; scrub.ts rewrites
//     these for privacy — see `scrubFilePath`). We match the bundle marker
//     rather than a channel-specific app name so `Open Design Beta.app` /
//     `Open Design Preview.app` builds are covered too.
function isPackagedFramePath(path: string): boolean {
  return path.startsWith('od://') || path.includes('.app/Contents/Resources');
}

// True when the exception originated in packaged desktop app code. We key off
// the stack origin rather than `window.location` so the decision is tied to
// where the failing call actually ran, and so it's deterministic to test.
function originatesInPackagedApp(list: Array<Record<string, unknown>>): boolean {
  const stacktrace = list[0]?.stacktrace as
    | { frames?: Array<Record<string, unknown>> }
    | undefined;
  const frames = stacktrace?.frames ?? [];
  return frames.some((frame) => {
    const path = typeof frame.abs_path === 'string' ? frame.abs_path : frame.filename;
    return typeof path === 'string' && isPackagedFramePath(path);
  });
}

// Fetch failures are environmental noise ONLY in the packaged app, where the
// renderer constantly polls the local daemon and a momentary gap (daemon
// restart, boot race, navigation/unmount abort, offline blip) makes
// `Failed to fetch` ~90% of all captured exceptions — pure churn that buries
// real bugs. We scope the drop to that runtime deliberately: in a normal
// web context the very same TypeError can be the only signal of a broken
// `/api/*` deployment or a CORS/TLS regression, so it must stay captured.
function isIgnorableNoise(list: Array<Record<string, unknown>>): boolean {
  const value = list[0]?.value;
  if (typeof value !== 'string' || !FETCH_FAILURE_MESSAGES.has(value)) return false;
  return originatesInPackagedApp(list);
}

function captureException(
  error: unknown,
  fallbackMessage: string,
  metadata: CaptureMetadata = {},
): void {
  const list = buildExceptionList(error, fallbackMessage, metadata);
  if (isIgnorableNoise(list)) return;
  const scrubbed = scrubExceptionList(list);
  const properties: Record<string, unknown> = {
    $exception_list: scrubbed,
    $exception_type: scrubbed[0]?.type,
    $exception_message: scrubbed[0]?.value,
    $exception_source: scrubFirstFrameSource(scrubbed),
    $current_url: scrubUrl(typeof window !== 'undefined' ? window.location.href : ''),
    $insert_id: randomId(),
    capture_source: 'web/error-tracking',
    handled: metadata.handled === true,
  };

  reportExperienceEvent('client_exception', {});
  enqueue('$exception', properties);
}

// Generic safety-telemetry surface for non-exception observability events
// (long tasks, white screens, resource errors, boot timing, stuck runs,
// visibility changes, etc.). Goes through the same buffer + direct-fetch
// transport as `$exception` so the same consent-bypass + early-firing
// guarantees apply. Callers should namespace event names with `client_*`
// (or `desktop_*` / `daemon_*` for cross-process forwards) so they're
// easy to filter against posthog-js-captured product events.
/** Registered stability metrics share the safety buffer and schema projection. */
export function reportClientMetricEvent(event: string, properties: Record<string, unknown>): boolean {
  if (!isClientMetricEventName(event)) return false;
  reportSafetyEvent(event, properties);
  return true;
}

export function reportSafetyEvent(
  eventName: string,
  properties: Record<string, unknown> = {},
  options: { currentUrlOverride?: string } = {},
): void {
  if (isClientMetricEventName(eventName)) {
    // Use the safety buffer without legacy URL fields or extra local diagnostics.
    // Dispatch projects the strict metric schema before sending.
    enqueue(eventName, { ...properties, $insert_id: typeof properties.event_id === 'string' ? properties.event_id : randomId() });
    return;
  }
  reportExperienceEvent(eventName, scrubMcpTokens(properties));
  const merged: Record<string, unknown> = {
    ...properties,
    $current_url: scrubUrl(
      options.currentUrlOverride
        ?? (typeof window !== 'undefined' ? window.location.href : ''),
    ),
    $insert_id: typeof properties.event_id === 'string' ? properties.event_id : randomId(),
    capture_source: 'web/error-tracking',
  };
  enqueue(eventName, merged);
}

function enqueue(eventName: string, properties: Record<string, unknown>): void {
  const timestamp = new Date().toISOString();
  const item: BufferedSafetyEvent = {
    eventName,
    body: { properties },
    timestamp,
  };
  if (context == null || (holdsMetricsForIdentity() && heldForIdentity(eventName))) {
    if (buffer.length >= MAX_BUFFER_SIZE) buffer.shift();
    buffer.push(item);
    return;
  }
  dispatch(item);
}

function telemetryParams(original: Record<string, unknown>, timestamp: string) {
  const ctx = context!;
  return buildClientTelemetryParams(original, {
    eventId: String(original.$insert_id), deviceId: ctx.distinctId,
    appSessionId: ctx.appSessionId ?? ctx.sessionId ?? null,
    appVersion: ctx.appVersion ?? null,
    ...(ctx.channel ? { channel: ctx.channel } : {}),
    clientType: ctx.clientType, captureSource: 'web/error-tracking',
    env: ctx.telemetryEnv ?? 'unknown',
    platform: ctx.platform ?? null, osVersion: ctx.osVersion ?? null,
    arch: ctx.arch ?? null, occurredAt: timestamp, reportedAt: new Date().toISOString(),
  });
}

/** A cumulative source window stays mutable until it is finalized. */
export function checkpointInputResponsiveness(properties: Record<string, unknown>, final: boolean): boolean {
  if (!['settings', 'search'].includes(String(properties.area))) return false;
  const aggregation = ensureInputAggregation();
  if (!aggregation || !aggregation.collectingEnabled || !context) return false;
  const trial = context.inputAggregation;
  const tagged = { ...properties, aggregation_page_id: aggregation.pageId,
    ...(trial ? { input_trial_id: trial.trial_id, input_trial_revision: trial.revision } : {}) };
  const common = telemetryParams({ ...tagged, $insert_id: properties.event_id }, new Date().toISOString());
  const metric = parseClientMetricEvent('client_input_responsiveness', { ...tagged, ...common });
  if (!metric) return false;
  const destination = `${context.host.replace(/\/+$/, '')}/i/v0/e/`, key = context.apiKey;
  void aggregation.checkpointSource(metric, final).then(saved => {
    if (!saved && final && !aggregation.ownsSource(common.event_id)) sendSafetyPayload(destination, { api_key: key, ...inputTelemetryCapture({ event: 'client_input_responsiveness',
      properties: metric as ClientMetricProps<'client_input_responsiveness'> }) });
  });
  return true;
}

function dispatch(item: BufferedSafetyEvent): void {
  if (context == null) return;
  const trial = item.eventName === 'client_input_responsiveness'
    ? parseInputAggregationTrial(context.inputAggregation, context.host, context.apiKey) : null;
  const original = trial ? { ...item.body.properties, input_trial_id: trial.trial_id, input_trial_revision: trial.revision,
    ...(inputAggregation ? { aggregation_page_id: inputAggregation.instance.pageId } : {}) } : item.body.properties;
  const common = telemetryParams(original, item.timestamp);
  const metric = isClientMetricEventName(item.eventName)
    ? parseClientMetricEvent(item.eventName, { ...original, ...common }) : null;
  if (isClientMetricEventName(item.eventName) && !metric) return;
  const payload = {
    api_key: context.apiKey,
    event: item.eventName,
    distinct_id: common.device_id ?? context.distinctId,
    properties: metric ? { ...metric, $insert_id: common.event_id } : {
      ...item.body.properties,
      $lib: 'web/error-tracking',
      $os: context.osName,
      ...(context.sessionId ? { session_id: context.sessionId } : {}),
      ...common,
      ui_version: common.app_version,
      $insert_id: common.event_id,
    },
    timestamp: common.occurred_at,
  };
  const destination = `${context.host.replace(/\/+$/, '')}/i/v0/e/`;
  const send = (properties = payload.properties) => sendSafetyPayload(destination, { ...payload, properties });
  if (metric && item.eventName === 'client_input_responsiveness') {
    const aggregation = ensureInputAggregation();
    if (aggregation) {
      // The durable outbox sends raw and summary events; never also dispatch the raw witness here.
      const source = parseClientMetricEvent('client_input_responsiveness', { ...metric, aggregation_page_id: aggregation.pageId }) as ClientMetricProps<'client_input_responsiveness'>;
      void aggregation.observe(source).then(saved => {
        if (!saved && !aggregation.ownsSource(common.event_id)) sendSafetyPayload(destination, { api_key: payload.api_key,
          ...inputTelemetryCapture({ event: 'client_input_responsiveness', properties: source }) });
      });
      return;
    }
  }
  send();
}

function sendSafetyPayload(destination: string, payload: unknown): void {
  // `keepalive` ensures the request survives an immediate window unload —
  // important for events that fire during navigation that are followed by
  // a route change a millisecond later.
  try {
    void fetch(destination, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: scrubMcpTokens(JSON.stringify(payload)),
      keepalive: true,
      // No credentials — PostHog ingest uses the public `phc_` key as the
      // auth surface; cookies are irrelevant and sending them would just
      // add CORS preflight friction.
      credentials: 'omit',
    }).catch(() => {
      // Swallow the async rejection too. The synchronous try/catch below
      // only guards against fetch throwing on a malformed argument; the
      // returned promise rejects separately when the beacon can't reach
      // PostHog (offline, ingest down). Left unhandled, that rejection is
      // itself scooped up by the `unhandledrejection` listener above and
      // re-reported as a `Failed to fetch` $exception — a self-amplifying
      // loop where our own telemetry transport manufactures telemetry.
    });
  } catch {
    // best-effort: safety telemetry must never propagate
  }
}

// Frame-level source-map correlation.
//
// `@posthog/cli sourcemap inject` (run from tools/pack/src/web-sourcemaps.ts
// on every packaged build) bakes a unique chunk id into each browser chunk
// and the matching id into the .map it uploads to PostHog. At load time each
// injected chunk registers `globalThis._posthogChunkIds[<its Error().stack>] =
// <chunkId>`. Symbolication then requires that chunk id to ride along on each
// captured frame: packaged chunks load over the `od://` scheme, which PostHog
// cannot fetch a `.map` from, so the chunk id is the ONLY correlation key.
//
// posthog-js stamps it natively, but we set `capture_exceptions: false` and
// hand-build exceptions here, so we must replicate the stamping or every
// packaged frame ships un-symbolicatable (observed in prod: 100% of frames
// failed with "had no source url or chunk id"). This mirrors
// @posthog/core error-tracking/chunk-ids.ts so the filename→chunkId map is
// identical to what the uploaded maps were injected against.
type ChunkIdMap = Record<string, string>;

let cachedRegistry: ChunkIdMap | undefined;
let cachedFilenameChunkIds: ChunkIdMap | undefined;
let cachedRegistryKeyCount = -1;

function getFilenameToChunkIdMap(): ChunkIdMap {
  const registry = (globalThis as { _posthogChunkIds?: ChunkIdMap })._posthogChunkIds;
  if (!registry) return {};
  const keys = Object.keys(registry);
  // Chunks register lazily as they load, so the registry grows over the
  // session. Rebuild only when it changes (same identity + same size = hit).
  if (
    cachedFilenameChunkIds &&
    cachedRegistry === registry &&
    keys.length === cachedRegistryKeyCount
  ) {
    return cachedFilenameChunkIds;
  }
  const map: ChunkIdMap = {};
  for (const stackKey of keys) {
    const chunkId = registry[stackKey];
    if (!chunkId) continue;
    // The registry key is an Error().stack captured inside the injected chunk.
    // Key the chunk id on the frame where that Error was constructed — the
    // chunk's own file. @posthog/core scans its stackParser output (which it
    // reverses to oldest-first) from the end, i.e. the NEWEST frame; parseStack
    // here keeps Error.stack's native newest-first order, so the newest frame
    // is frames[0]. Take the first frame with a filename. A registration stack
    // is typically multi-frame (the injected IIFE sits above webpack
    // require/loader frames), so picking the wrong end would key the id onto a
    // runtime-chunk filename and leave the real chunk with no entry.
    const frames = parseStack(stackKey, {});
    for (const frame of frames) {
      const filename = frame?.filename;
      if (typeof filename === 'string' && filename) {
        map[filename] = chunkId;
        break;
      }
    }
  }
  cachedRegistry = registry;
  cachedRegistryKeyCount = keys.length;
  cachedFilenameChunkIds = map;
  return map;
}

function buildExceptionList(
  error: unknown,
  fallbackMessage: string,
  metadata: CaptureMetadata,
): Array<Record<string, unknown>> {
  const isError = error instanceof Error;
  // Every branch below must yield a NON-EMPTY type and value. An empty string
  // here ships an exception PostHog cannot type or group — in production 70
  // events on the current release carried neither. `error.name` can be '' when
  // a minifier mangles a `this.name = new.target.name` subclass, and
  // `error.message` is '' for a bare `new Error()`.
  const type =
    (isError ? error.name : typeof error === 'string' ? 'Error' : 'NonError') || 'Error';
  const value =
    (isError
      ? error.message
      : typeof error === 'string'
        ? error
        : fallbackMessage) || fallbackMessage || 'Unknown error';
  const stack = isError && typeof error.stack === 'string' ? error.stack : '';
  const chunkIds = getFilenameToChunkIdMap();
  // Stamp `platform` on every frame. PostHog's exception ingestion treats
  // it as a required field (it selects the symbolication / issue-grouping
  // strategy per frame); a frame without it fails the exceptions pipeline
  // with "missing field platform" and the whole event is dropped
  // server-side — which is why 100% of our hand-built `$exception` events
  // were failing to ingest. posthog-js stamps the same value on each frame;
  // we replicate it because client.ts sets `capture_exceptions: false` and
  // this module is the sole browser-exception transport.
  //
  // Also stamp `chunk_id` when the frame's chunk registered one (see
  // `getFilenameToChunkIdMap`). Without it, packaged `od://` frames carry no
  // source URL PostHog can fetch, so the uploaded sourcemap can never be
  // matched and every frame stays minified — the reason production stacks
  // showed `?:?` despite the tools-pack sourcemap upload succeeding.
  const frames = parseStack(stack, metadata).map((frame) => {
    const filename = typeof frame.filename === 'string' ? frame.filename : undefined;
    const chunkId = filename ? chunkIds[filename] : undefined;
    return {
      ...frame,
      platform: FRAME_PLATFORM,
      ...(chunkId ? { chunk_id: chunkId } : {}),
    };
  });
  return [
    {
      type,
      value,
      stacktrace: { type: 'raw', frames },
      mechanism: {
        type: metadata.handled === true ? 'handled' : 'generic',
        handled: metadata.handled === true,
      },
    },
  ];
}

// Minimal stack parser. Covers V8 (`at Foo (url:1:2)` and `at url:1:2`)
// and the SpiderMonkey-style `Foo@url:1:2`. Lines we cannot parse are
// kept as a raw line so the report stays useful even without symbolicated
// frames.
const STACK_RE_V8 = /^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/;
const STACK_RE_SPIDERMONKEY = /^(.*?)@(.+?):(\d+):(\d+)$/;

/**
 * Never ship a zero-frame stacktrace.
 *
 * PostHog derives `$exception_types` / `$exception_values` from
 * `$exception_list` during ingestion and skips entries that fail frame-level
 * validation, so an empty `frames` array is how an exception lands with neither
 * field set — the `Error` row with no value in the stability report.
 *
 * The guard runs on the PARSED result, not on the raw string: a header-only
 * stack (`"Error: Script error."`) is truthy yet yields no frames, because the
 * first line is dropped as a message rather than a frame. Checking the input
 * only would let exactly that case through.
 */
function parseStack(stack: string, metadata: CaptureMetadata): Array<Record<string, unknown>> {
  const parsed = stack ? parseStackFrames(stack) : [];
  if (parsed.length > 0) return parsed;
  if (metadata.filename) {
    return [
      {
        function: '<anonymous>',
        filename: metadata.filename,
        abs_path: metadata.filename,
        lineno: metadata.lineno ?? 0,
        colno: metadata.colno ?? 0,
        in_app: true,
      },
    ];
  }
  return [
    {
      function: '<unknown>',
      filename: '<no stack>',
      abs_path: '<no stack>',
      lineno: metadata.lineno ?? 0,
      colno: metadata.colno ?? 0,
      in_app: true,
    },
  ];
}

function parseStackFrames(stack: string): Array<Record<string, unknown>> {
  const lines = stack.split('\n');
  // The first line is usually the message (e.g. "TypeError: foo is not a
  // function") rather than a frame — skip it when it doesn't start with
  // `at` or contain `@`.
  const frameLines = lines[0]?.match(/^\s*at\b|@/) ? lines : lines.slice(1);
  return frameLines
    .map((line) => parseFrame(line))
    .filter((frame): frame is Record<string, unknown> => frame != null);
}

function parseFrame(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const v8 = STACK_RE_V8.exec(trimmed);
  if (v8) {
    return {
      function: v8[1] ?? '<anonymous>',
      filename: v8[2],
      abs_path: v8[2],
      lineno: Number(v8[3]),
      colno: Number(v8[4]),
      in_app: true,
    };
  }
  const sm = STACK_RE_SPIDERMONKEY.exec(trimmed);
  if (sm) {
    return {
      function: sm[1] || '<anonymous>',
      filename: sm[2],
      abs_path: sm[2],
      lineno: Number(sm[3]),
      colno: Number(sm[4]),
      in_app: true,
    };
  }
  return { raw: trimmed, in_app: true };
}

function scrubFirstFrameSource(list: Array<Record<string, unknown>>): string | undefined {
  const first = list[0];
  if (!first) return undefined;
  const stacktrace = first.stacktrace as
    | { frames?: Array<{ abs_path?: unknown }> }
    | undefined;
  const frame = stacktrace?.frames?.[0];
  if (frame == null || typeof frame.abs_path !== 'string') return undefined;
  // Already scrubbed by scrubExceptionList; just narrow the type.
  return frame.abs_path;
}

function scrubUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function defaultMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Unknown error';
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback for older browsers / SSR — collision risk is negligible
  // because $insert_id only needs to dedupe within a single user-session
  // window on the PostHog ingest side.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Re-exported helpers for the file-path scrub so callers that hand-build
// frames (e.g. legacy code paths) can apply the same redaction without
// reaching into scrub.ts directly.
export { scrubFilePath };
