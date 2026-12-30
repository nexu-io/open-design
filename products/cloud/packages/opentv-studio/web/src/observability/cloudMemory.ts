import {
  DEFAULT_MEMORY_SAMPLE_RATE,
  DEFAULT_MEMORY_SIGNAL_ENDPOINT,
  installBrowserMemoryMonitor,
  sendBrowserMemorySignal,
  type BrowserMemorySample,
  type InstallBrowserMemoryMonitorOptions,
} from '../../../../observability/memory.ts';
import { apiPath } from '../../../../../shared/public-base.ts';
import { trackingRoute } from '../tracking/page-privacy.ts';

export interface OpenTvMemoryTrackingStatus {
  readonly configured?: boolean;
  readonly locked?: boolean;
  readonly dntBlocked?: boolean;
  readonly active: boolean;
}

export interface OpenTvCloudMemoryMonitorOptions {
  readonly embedded?: boolean | (() => boolean);
  readonly getTrackingStatus: () => OpenTvMemoryTrackingStatus;
  readonly shouldSuppressServerTracking?: () => boolean;
  readonly trackSample: (sample: BrowserMemorySample) => void;
  readonly getRouteTemplate?: () => string;
  readonly sampleRate?: number;
  readonly intervalMs?: number;
  readonly initialDelayMs?: number;
  readonly win?: InstallBrowserMemoryMonitorOptions['win'];
  readonly doc?: InstallBrowserMemoryMonitorOptions['doc'];
  readonly nav?: InstallBrowserMemoryMonitorOptions['nav'];
  readonly perf?: InstallBrowserMemoryMonitorOptions['perf'];
  readonly now?: () => number;
  readonly random?: () => number;
  readonly setTimeoutImpl?: InstallBrowserMemoryMonitorOptions['setTimeoutImpl'];
  readonly clearTimeoutImpl?: InstallBrowserMemoryMonitorOptions['clearTimeoutImpl'];
}

function readTrackingStatus(
  getTrackingStatus: () => OpenTvMemoryTrackingStatus,
): OpenTvMemoryTrackingStatus | null {
  try {
    return getTrackingStatus() ?? null;
  } catch {
    // fail-closed: unreadable tracking status must prevent sampling and beacons.
    return null;
  }
}

/**
 * Only collect or report OpenTV memory telemetry while usage-tracking consent is active.
 * Both disabled consent (`consentEnabled = false`) and `APP_TRACKING_ENABLED=0` turn
 * `active` off, so sampling and threshold beacons stop for either condition.
 */
export function isOpenTvMemoryTrackingAllowed(
  getTrackingStatus: () => OpenTvMemoryTrackingStatus,
): boolean {
  const status = readTrackingStatus(getTrackingStatus);
  return Boolean(status?.active && status.configured && !status.locked && !status.dntBlocked);
}

function isServerTrackingSuppressed(
  shouldSuppressServerTracking: (() => boolean) | undefined,
): boolean {
  try {
    return Boolean(shouldSuppressServerTracking?.());
  } catch {
    // fail-closed: unknown suppression state must not send beacons.
    return true;
  }
}

export function installOpenTvCloudMemoryMonitor(
  options: OpenTvCloudMemoryMonitorOptions,
): () => void {
  const getTrackingStatus = options.getTrackingStatus;
  const isAllowed = () => isOpenTvMemoryTrackingAllowed(getTrackingStatus);
  const getRouteTemplate =
    options.getRouteTemplate ??
    (() => trackingRoute(typeof window === 'undefined' ? undefined : window.location?.pathname));

  return installBrowserMemoryMonitor({
    surface: 'opentv_iframe',
    getProductDomain: () => 'tv',
    getRouteTemplate,
    embedded: options.embedded ?? false,
    sampleRate: options.sampleRate ?? DEFAULT_MEMORY_SAMPLE_RATE,
    isAllowed,
    onSample: (sample) => {
      if (!isAllowed()) return;
      options.trackSample({ ...sample });
    },
    onThresholdSignal: (signal) => {
      if (!isAllowed() || isServerTrackingSuppressed(options.shouldSuppressServerTracking)) return;
      sendBrowserMemorySignal(signal, {
        endpoint: apiPath(DEFAULT_MEMORY_SIGNAL_ENDPOINT),
      });
    },
    ...(options.intervalMs !== undefined ? { intervalMs: options.intervalMs } : {}),
    ...(options.initialDelayMs !== undefined ? { initialDelayMs: options.initialDelayMs } : {}),
    ...(options.win !== undefined ? { win: options.win } : {}),
    ...(options.doc !== undefined ? { doc: options.doc } : {}),
    ...(options.nav !== undefined ? { nav: options.nav } : {}),
    ...(options.perf !== undefined ? { perf: options.perf } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.random !== undefined ? { random: options.random } : {}),
    ...(options.setTimeoutImpl !== undefined ? { setTimeoutImpl: options.setTimeoutImpl } : {}),
    ...(options.clearTimeoutImpl !== undefined ? { clearTimeoutImpl: options.clearTimeoutImpl } : {}),
  });
}
