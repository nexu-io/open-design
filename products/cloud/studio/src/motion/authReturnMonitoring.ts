import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import type { AuthReturnVerification } from './authRecoveryStore';
import { browserRequest } from './diagnosticRequests';
import { captureTracertEvent } from './tracertClient';
import { isBrowserTrackingSuppressed } from './tracking';

const STABILITY_SIGNAL_ENDPOINT = '/cloud-api/tracking/stability-signal';

const STATIC_TOP_ROUTES = new Set([
  'explore', 'agent', 'motion', 'game', 'design', 'assets', 'settings', 'pricing', 'templates', 'projects',
]);
const STUDIO_ROUTES = new Set([
  'game', 'motion', 'design', 'ads', 'cinema', 'image', 'sound', 'tv', 'video', 'audio',
]);
const CREATE_ROUTES = new Set([
  'image', 'video', 'audio', 'game', 'sound', 'music', 'speech',
]);
const LOCALE_SEGMENTS = new Set(['en', 'zh', 'zh-cn', 'zh-tw', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'pt-br']);

export type AuthReturnStabilitySignal = 'auth_return_matched' | 'auth_return_redirect_drift' | 'auth_return_draft_lost';

function createEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // fail-open: fall back to a local random ID when Web Crypto is unavailable
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Maps a URL/path onto a strict allowlist of first-party route templates so dynamic segments,
 * emails, slugs, and query strings can never leak into Lens telemetry.
 */
export function normalizeRoutePathForTelemetry(rawUrlOrPath: string): string {
  try {
    const pathname = new URL(rawUrlOrPath || '/', 'https://opendesign.invalid').pathname;
    const segments = pathname.split('/').filter(Boolean).map((seg) => seg.toLowerCase());
    if (segments.length === 0) return '/';
    const [first, second] = segments;
    if (first === 'studios') {
      if (!second || !STUDIO_ROUTES.has(second)) return '/studios/:id';
      return segments.length > 2 ? `/studios/${second}/*` : `/studios/${second}`;
    }
    if (first === 'create') {
      return second && CREATE_ROUTES.has(second) ? `/create/${second}` : '/create/:id';
    }
    if (first === 'editor' || first === 'share') {
      return segments.length > 1 ? `/${first}/:id` : `/${first}`;
    }
    if (first === 'model-hub' || (LOCALE_SEGMENTS.has(first) && second === 'models')) {
      return '/model-hub';
    }
    if (STATIC_TOP_ROUTES.has(first)) {
      return segments.length > 1 ? `/${first}/:id` : `/${first}`;
    }
    return 'other';
  } catch {
    // fail-open: malformed paths map to 'other' without throwing
    return 'other';
  }
}

function isStabilityBeaconSuppressed(): boolean {
  if (isBrowserTrackingSuppressed()) return true;
  try {
    return (
      typeof navigator !== 'undefined' &&
      (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true
    );
  } catch {
    // fail-open: treat inaccessible navigator privacy flags as unset
    return false;
  }
}

export function sendAuthReturnStabilitySignal(signal: AuthReturnStabilitySignal): void {
  if (!getCachedCloudDisklessMode() || isStabilityBeaconSuppressed() || typeof globalThis.fetch !== 'function') return;
  try {
    void browserRequest(STABILITY_SIGNAL_ENDPOINT, {
      method: 'POST', credentials: 'omit', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signal }),
    }).catch(() => {
      // fail-open: stability beacon is best-effort and must never surface network errors
    });
  } catch {
    // fail-open: stability telemetry must never interrupt user flows
  }
}

export function reportAuthReturnVerified(verification: AuthReturnVerification): void {
  captureTracertEvent('auth_return_verified', {
    outcome: verification.outcome,
    entry_type: verification.entryType,
    expected_path: normalizeRoutePathForTelemetry(verification.expectedReturnTo),
    actual_path: normalizeRoutePathForTelemetry(verification.actualPath),
    had_draft: verification.hadDraft,
    draft_preserved: verification.draftPreserved,
    attachment_dropped: verification.attachmentDropped,
    stability_module: 'auth',
  }, { eventId: createEventId(), occurredAt: new Date() });

  const signal: AuthReturnStabilitySignal =
    verification.outcome === 'redirect_drift' ? 'auth_return_redirect_drift'
      : verification.outcome === 'draft_lost' ? 'auth_return_draft_lost'
        : 'auth_return_matched';
  sendAuthReturnStabilitySignal(signal);
}
