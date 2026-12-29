/**
 * Browser-side privacy, automation, and local-dev-port telemetry guards,
 * plus unified OS-machine device ID rewriting for Tracert event drafts.
 */

import {
  isLocalDevPortHost,
  type BrowserTrackingRuntimeConfig,
} from '@shared/tracking-config';
import { isAutomatedBrowserAgent } from '../host.ts';

declare const __OPENTV_MOUNTED__: boolean;
const mountedProduct = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;

export interface TrackingIdentityDraftLike {
  readonly identity?: Record<string, unknown> & { readonly sessionId?: string | null };
  readonly previousIdentity?: Record<string, unknown>;
}

export interface TrackingEventDraftLike extends TrackingIdentityDraftLike {
  readonly context: {
    readonly custom?: Record<string, unknown>;
    readonly attribution?: Record<string, unknown>;
    readonly page?: {
      readonly path?: string;
      readonly canonical_path?: string;
      readonly canonicalPath?: string;
      readonly [key: string]: unknown;
    };
    readonly [key: string]: unknown;
  };
  readonly properties?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export function isBrowserDntEnabled(mounted = false): boolean {
  if (mountedProduct || mounted) return false;
  if (typeof navigator === 'undefined') return false;
  const winDnt = typeof window !== 'undefined' ? (window as { doNotTrack?: string }).doNotTrack : undefined;
  return (
    navigator.doNotTrack === '1' ||
    winDnt === '1' ||
    (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true
  );
}

export function isAutomatedBrowser(mounted = false): boolean {
  if (mountedProduct || mounted) return false;
  if (typeof navigator !== 'undefined') {
    if (navigator.webdriver === true) return true;
  }
  if (isAutomatedBrowserAgent()) return true;
  if (typeof window !== 'undefined') {
    const win = window as unknown as Record<string, unknown>;
    if (
      '__playwright__binding__' in win ||
      '__pwInitScripts' in win ||
      'Cypress' in win ||
      '__nightmare' in win
    ) {
      return true;
    }
  }
  return false;
}

export function isLocalDevBrowserContext(): boolean {
  if (mountedProduct) return false;
  const metaEnv = (import.meta as { env?: { DEV?: boolean } }).env;
  if (metaEnv?.DEV) return true;
  if (typeof window !== 'undefined') {
    const hostOrOrigin = window.location?.host || window.location?.origin;
    if (isLocalDevPortHost(hostOrOrigin)) return true;
  }
  return false;
}

export function isBrowserEnvBlockedForProd(
  cfg: BrowserTrackingRuntimeConfig | null | undefined,
  mounted = false,
): boolean {
  if (mountedProduct || mounted || cfg?.tracert?.environment !== 'prod') return false;
  return isLocalDevBrowserContext() || isAutomatedBrowser(mounted);
}

/**
 * Fail-closed server-tracking suppression for business API requests:
 * blocks when browser DNT is set, or when running in a local dev or automated
 * browser context unless the server explicitly enabled `environment === 'test'`.
 */
export function shouldSuppressServerTrackingForBrowser(
  cfg: BrowserTrackingRuntimeConfig | null | undefined,
  mounted = false,
): boolean {
  if (mountedProduct || mounted) return false;
  if (isBrowserDntEnabled(mounted)) return true;
  if (cfg?.tracert?.environment === 'test') return false;
  return isLocalDevBrowserContext() || isAutomatedBrowser(mounted);
}

export function buildTrackingConfigFetchHeaders(mounted = false): Record<string, string> {
  if (mountedProduct || mounted) return { Accept: 'application/json' };
  const devOrigin =
    isLocalDevBrowserContext() && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;
  return {
    Accept: 'application/json',
    ...(isBrowserDntEnabled(mounted) ? { 'X-OpenTV-DNT': '1' } : {}),
    ...(devOrigin ? { 'X-OpenTV-Dev-Origin': devOrigin } : {}),
  };
}

export function applyUnifiedDeviceIdentity<T extends TrackingIdentityDraftLike>(
  draft: T,
  deviceId: string | null,
): Partial<TrackingIdentityDraftLike> {
  if (mountedProduct || !deviceId) return {};
  return {
    ...(draft.identity
      ? {
          identity: {
            ...draft.identity,
            anonymousId: deviceId,
            deviceId,
          },
        }
      : {}),
    ...(draft.previousIdentity
      ? {
          previousIdentity: {
            ...draft.previousIdentity,
            anonymousId: deviceId,
            deviceId,
          },
        }
      : {}),
  };
}
