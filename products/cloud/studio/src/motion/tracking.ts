export { getMotionSignedIn, setMotionSignedIn } from './trackingContext';
import { getMotionSignedIn } from './trackingContext';
import { createBrowserTracking } from '../../../tracking/browser.ts';
import { deviceContext, validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import type { StudioEvent } from '../../../tracking/events.ts';
import type { EventFields } from '../../../tracking/core.ts';
import {
  isCloudBrowserEventAllowed,
  parseTrackingRuntimeConfigResponse,
  readTrackingRuntimeConfigFromDocument,
  type BrowserTrackingRuntimeConfig,
} from '../../../shared/tracking-runtime-config.ts';
import {
  getBrowserTrackingDeviceId,
  resetBrowserTrackingDeviceIdForTests,
  setDeviceIdRotationDisabled,
} from './trackingDeviceId.ts';
import {
  clearTrackingV2Queue,
  configureTrackingV2,
  flushTrackingV2,
  isTrackingV2Active,
  isTrackingV2Protocol,
  resetTrackingV2ForTests,
  setTrackingV2Enabled,
  trackingV2PendingCount,
} from './trackingV2.ts';
import {
  captureTracertEvent,
  configureTracert,
  flushTracert,
  getTracertStatus,
  isTracertEnabled,
  resetTracertForTests,
  setTracertEnabled,
  setTracertIdentityResetListener,
  type TrackingUserIdentity,
} from './tracertClient.ts';
import {
  registerTrackingIdentityHooks,
  resetMotionTrackingIdentity,
  resetMotionTrackingIdentityStateForTests,
  syncMotionTrackingIdentity,
} from './trackingIdentity.ts';
import {
  captureLandingAttribution,
  resetLandingAttributionForTests,
} from './landingAttribution.ts';

export type { TrackingUserIdentity };
export { resetMotionTrackingIdentity, syncMotionTrackingIdentity };

export function isDoNotTrackEnabled(): boolean {
  return typeof navigator !== 'undefined' && navigator.doNotTrack === '1';
}

export function isBrowserTrackingSuppressed(): boolean {
  return isDoNotTrackEnabled() || configuration === 'disabled';
}

function createNoopBrowserTracker(): ReturnType<typeof createBrowserTracking<typeof studioEvents>> {
  let isEnabled = false;
  return {
    track: () => 'disabled',
    ingest: () => 'disabled',
    flush: async () => 'disabled',
    close: async () => 'disabled',
    pending: () => 0,
    enabled: () => isEnabled,
    setEnabled: (next: boolean) => {
      isEnabled = Boolean(next);
    },
    reset: () => {},
  };
}

const tracking =
  typeof window !== 'undefined'
    ? createBrowserTracking({
        registry: studioEvents,
        endpoint: '/motion-api/tracking',
        enabled: false,
        isEnabled: () => !isDoNotTrackEnabled(),
        getDeviceId: () => getBrowserTrackingDeviceId(),
      })
    : createNoopBrowserTracker();

// If Tracert clears a persisted authenticated identity discovered from storage
// after reload, discard any pre-hydration queued PostHog events before device_id rotates.
setTracertIdentityResetListener(() => {
  tracking.reset();
});

let initialization: Promise<void> | undefined;
let configuration: 'uninitialized' | 'loading' | 'ready' | 'disabled' | 'unavailable' = 'uninitialized';
let controller: AbortController | undefined;
let retryAt = 0;
let posthogEnabled = true;
let allowlistEnabled = false;

function applyRuntimeConfig(runtimeConfig: BrowserTrackingRuntimeConfig): void {
  configureTrackingV2(runtimeConfig);
  const isV2 = runtimeConfig.protocol === 'v2';
  setDeviceIdRotationDisabled(isV2);

  if (isV2) {
    // OpenDesign Cloud v2 direct replacement for business events (no legacy dual-run):
    // disable legacy v1 browser queue, while still booting browser WebLens / Tracert
    // foundation auto-instrumentation (4-segment SPM, webPerformance, HTTP session
    // propagation, Sentry linkage) whenever `runtimeConfig.tracert` is configured.
    // Legacy `trackMotion()` remains disabled in v2 so v2 business events never dual-report.
    posthogEnabled = false;
    allowlistEnabled = true;
    tracking.setEnabled(false);
    tracking.reset();
    configureTracert(runtimeConfig.tracert, runtimeConfig.enabled);
    configuration = runtimeConfig.enabled ? 'ready' : 'disabled';
    retryAt = 0;
    return;
  }

  posthogEnabled = runtimeConfig.posthogEnabled;
  allowlistEnabled = runtimeConfig.allowlistEnabled;
  tracking.setEnabled(runtimeConfig.enabled && runtimeConfig.posthogEnabled);
  configureTracert(runtimeConfig.tracert, runtimeConfig.enabled);
  configuration = runtimeConfig.enabled ? 'ready' : 'disabled';
  retryAt = 0;
}

function hydrateInjectedConfigIfPresent(): boolean {
  const injected = readTrackingRuntimeConfigFromDocument();
  if (!injected) return false;
  applyRuntimeConfig(injected);
  return true;
}

function retryDelay(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) finish();
  });
}

export function initializeTracking() {
  if (configuration === 'disabled' || configuration === 'ready' || isDoNotTrackEnabled()) return Promise.resolve();
  if (hydrateInjectedConfigIfPresent()) return Promise.resolve();
  if (initialization) return initialization;
  if (Date.now() < retryAt) return Promise.resolve();
  const request = new AbortController(); controller = request; configuration = 'loading';
  initialization = (async () => {
    for (let attempt = 0; attempt < 3 && !request.signal.aborted; attempt++) {
      try {
        const response = await fetch('/motion-api/tracking', {
          redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(1000)]),
        });
        if (!response.ok) throw new Error('CONFIG_UNAVAILABLE');
        const raw: unknown = await response.json();
        const parsed = parseTrackingRuntimeConfigResponse(raw);
        if (!parsed) throw new Error('INVALID_CONFIG');
        if (request.signal.aborted) return;
        applyRuntimeConfig(parsed);
        return;
      } catch {
        if (request.signal.aborted) return;
        if (attempt < 2) await retryDelay(1000 * 2 ** attempt, request.signal);
      }
    }
    if (!request.signal.aborted) { configuration = 'unavailable'; retryAt = Date.now() + 30_000; }
  })().finally(() => { initialization = undefined; if (controller === request) controller = undefined; });
  return initialization;
}

export async function trackMotion<E extends StudioEvent>(event: E, fields: EventFields<typeof studioEvents[E]>) {
  // Snapshot the landing URL and referrer synchronously before awaiting config hydration,
  // so an SPA route change during a slow/retrying `/motion-api/tracking` fetch never drops landing UTMs.
  const landingSnapshot =
    typeof window !== 'undefined'
      ? {
          search: window.location.search,
          referrer: typeof document !== 'undefined' ? document.referrer : '',
          hostname: window.location.hostname,
        }
      : undefined;
  await initializeTracking();
  if (isTrackingV2Protocol()) return 'disabled' as const;
  if (configuration === 'unavailable' && !isDoNotTrackEnabled()) return 'config_unavailable' as const;
  if (isDoNotTrackEnabled()) return 'disabled' as const;

  const usePosthog = posthogEnabled && tracking.enabled();
  const useTracert = isTracertEnabled();
  if (!usePosthog && !useTracert) return 'disabled' as const;

  const signedIn = getMotionSignedIn();
  const eventSpec = Object.hasOwn(studioEvents, event) ? studioEvents[event] : undefined;
  const baseFields: Record<string, unknown> = signedIn !== undefined && eventSpec && !('signed_in' in fields) && 'signed_in' in eventSpec.fields
    ? { signed_in: signedIn, ...fields }
    : { ...fields };
  if (eventSpec) {
    const landing = captureLandingAttribution(landingSnapshot);
    for (const [key, value] of Object.entries(landing)) {
      if (value !== undefined && !(key in baseFields) && key in eventSpec.fields) {
        baseFields[key] = value;
      }
    }
  }
  const properties = baseFields as EventFields<typeof studioEvents[E]>;
  if (!validProperties(studioEvents, event, properties)) return 'invalid' as const;
  if (allowlistEnabled && !isCloudBrowserEventAllowed({ event, properties })) return 'disabled' as const;

  const eventId = crypto.randomUUID();
  const occurredAt = new Date();

  if (usePosthog) {
    const status = tracking.ingest({
      event,
      properties,
      event_id: eventId,
      occurred_at: occurredAt.toISOString(),
      entrypoint: 'studio',
      ...deviceContext(),
    });
    if (useTracert && (status === 'queued' || status === 'full')) {
      captureTracertEvent(event, properties as Record<string, unknown>, { eventId, occurredAt });
    }
    return status;
  }

  captureTracertEvent(event, properties as Record<string, unknown>, { eventId, occurredAt });
  return 'queued' as const;
}

export function getMotionTrackingStatus() {
  if (isTrackingV2Protocol()) {
    return {
      configuration,
      enabled: isTrackingV2Active(),
      pending: trackingV2PendingCount(),
      retryAfterMs: Math.max(0, retryAt - Date.now()),
    };
  }
  return {
    configuration,
    enabled: tracking.enabled() || isTracertEnabled(),
    pending: tracking.pending(),
    retryAfterMs: Math.max(0, retryAt - Date.now()),
  };
}

export function getMotionTrackingDiagnostics() {
  return {
    ...getMotionTrackingStatus(),
    protocol: isTrackingV2Protocol() ? ('v2' as const) : ('legacy' as const),
    posthogEnabled,
    allowlistEnabled,
    tracert: getTracertStatus(),
  };
}

export async function flushMotionTracking() {
  if (isTrackingV2Protocol()) {
    const [receipt] = await Promise.all([flushTrackingV2(), flushTracert()]);
    return receipt;
  }
  const tracertPromise = flushTracert();
  if (!posthogEnabled && isTracertEnabled()) {
    await tracertPromise;
    return 'accepted' as const;
  }
  const [receipt] = await Promise.all([tracking.flush(), tracertPromise]);
  if (receipt === 'accepted' && posthogEnabled && !tracking.enabled()) {
    // Same-origin PostHog receipt returned `{ enabled: false }`; mirror disablement to Tracert.
    setTracertEnabled(false);
  }
  return receipt;
}

export function setMotionTrackingEnabled(enabled: boolean) {
  controller?.abort(); retryAt = 0;
  setTrackingV2Enabled(enabled);
  if (isTrackingV2Protocol()) {
    tracking.setEnabled(false);
    setTracertEnabled(enabled);
    configuration = enabled ? 'ready' : 'disabled';
    return;
  }
  tracking.setEnabled(enabled && posthogEnabled);
  setTracertEnabled(enabled);
  configuration = enabled ? 'ready' : 'disabled';
}

registerTrackingIdentityHooks({
  onBeforeSync: () => {
    if (configuration === 'uninitialized' && !isDoNotTrackEnabled()) {
      hydrateInjectedConfigIfPresent();
    }
  },
  onReset: () => {
    clearTrackingV2Queue();
    tracking.reset();
  },
});

export function resetMotionTrackingForTests() {
  controller?.abort();
  controller = undefined;
  initialization = undefined;
  configuration = 'uninitialized';
  retryAt = 0;
  posthogEnabled = true;
  allowlistEnabled = false;
  resetMotionTrackingIdentityStateForTests();
  tracking.reset();
  tracking.setEnabled(false);
  resetTracertForTests();
  resetTrackingV2ForTests();
  resetBrowserTrackingDeviceIdForTests();
  resetLandingAttributionForTests();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (isTrackingV2Protocol()) {
      void flushTrackingV2();
      void flushTracert();
      return;
    }
    void tracking.flush();
    void flushTracert();
  });
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (isTrackingV2Protocol()) {
        void flushTrackingV2();
        void flushTracert();
        return;
      }
      void tracking.flush();
      void flushTracert();
    }
  });
}
