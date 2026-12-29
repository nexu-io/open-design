/**
 * Priority-based platform detector registry & driver resolver for `@opengame/sdk`.
 * Solves MiniGame platform spoofing (e.g. Douyin/QQ/Kuaishou aliasing `wx`),
 * QuickGame shared `qg` vendor disambiguation, and `GameGlobal` lookup.
 */
import { createQuickGameDriver, detectQuickGameHost, type QuickGameVendor } from '../drivers/quickgame/driver.ts';
import { createWxLikeDriver } from '../drivers/wx-like/driver.ts';
import { BUILTIN_WX_LIKE_PROFILES, findWxLikeProfile, type WxLikeProfile } from '../drivers/wx-like/profiles.ts';
import type { PlatformDriver } from './driver.ts';
import { collectGlobalScopes, readGlobalProp, resolvePrimaryScope, type AnyGlobal } from './global-scope.ts';
import type { SdkHostPlatform } from './types.ts';

export interface PlatformDetector {
  readonly id: SdkHostPlatform;
  /** Higher priority runs first (e.g. OpenPaaS 95 > Playgama 90 > Douyin/QQ/KS/Alipay 78-85 > QuickGame 70 > WeChat 30 > Web 10). */
  readonly priority: number;
  detect(scopes: readonly AnyGlobal[]): boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isPlaygamaPresent(scopes: readonly AnyGlobal[]): boolean {
  for (const scope of scopes) {
    if (scope.__omPlaygamaBridgeInstalled === true) return true;
    const pg = isObject(scope.bridge) ? scope.bridge : isObject(scope.playgamaBridge) ? scope.playgamaBridge : null;
    if (!pg || typeof pg.initialize !== 'function') continue;
    const pgEventName = isObject(pg.EVENT_NAME) ? pg.EVENT_NAME : null;
    if (
      isObject(pg.platform)
      || isObject(pg.advertisement)
      || isObject(pg.storage)
      || isObject(pg.game)
      || typeof pg.isInitialized === 'boolean'
      || Boolean(
        pgEventName
        && (
          'INTERSTITIAL_STATE_CHANGED' in pgEventName
          || 'REWARDED_STATE_CHANGED' in pgEventName
          || 'VISIBILITY_STATE_CHANGED' in pgEventName
        ),
      )
    ) {
      return true;
    }
  }
  return false;
}

function wxLikeDetector(profile: WxLikeProfile): PlatformDetector {
  return {
    id: profile.id,
    priority: profile.priority,
    detect(scopes) {
      for (const scope of scopes) {
        const raw = scope[profile.globalKey];
        if (!isObject(raw)) continue;
        if (profile.match ? profile.match(raw) : true) return true;
      }
      return false;
    },
  };
}

const PLAYGAMA_DETECTOR: PlatformDetector = {
  id: 'playgama',
  priority: 90,
  detect: isPlaygamaPresent,
};

const QUICKGAME_VENDORS: readonly QuickGameVendor[] = ['huawei', 'vivo', 'xiaomi', 'oppo'];

const QUICKGAME_DETECTORS: readonly PlatformDetector[] = QUICKGAME_VENDORS.map((vendor, idx) => ({
  id: vendor,
  priority: 74 - idx,
  detect(scopes) {
    const match = detectQuickGameHost(scopes);
    return match?.vendor === vendor;
  },
}));

const WEB_DETECTOR: PlatformDetector = {
  id: 'web',
  priority: 10,
  detect(scopes) {
    for (const scope of scopes) {
      if (isObject(scope.window) && isObject(scope.document)) return true;
    }
    return false;
  },
};

export const DEFAULT_PLATFORM_DETECTORS: readonly PlatformDetector[] = [
  ...BUILTIN_WX_LIKE_PROFILES.map(wxLikeDetector),
  PLAYGAMA_DETECTOR,
  ...QUICKGAME_DETECTORS,
  WEB_DETECTOR,
].sort((a, b) => b.priority - a.priority);

/**
 * Detects the active host platform using priority-ordered detectors across all resolved
 * global scopes (`globalThis`, `GameGlobal`, `window`, `self`).
 * Honors an explicit build/runtime override via `__OPENGAME_PLATFORM__`.
 */
export function detectPlatformWithRegistry(
  explicitScope?: AnyGlobal,
  detectors: readonly PlatformDetector[] = DEFAULT_PLATFORM_DETECTORS,
): SdkHostPlatform {
  const scopes = collectGlobalScopes(explicitScope);

  for (const scope of scopes) {
    if (typeof scope.__OPENGAME_PLATFORM__ === 'string' && scope.__OPENGAME_PLATFORM__.trim()) {
      return scope.__OPENGAME_PLATFORM__.trim();
    }
  }

  const ordered = detectors === DEFAULT_PLATFORM_DETECTORS
    ? detectors
    : [...detectors].sort((a, b) => b.priority - a.priority);

  for (const detector of ordered) {
    try {
      if (detector.detect(scopes)) return detector.id;
    } catch {
      // Never let a misbehaving host probe break detection.
    }
  }

  return 'unknown';
}

function isQuickGameVendor(host: SdkHostPlatform): host is QuickGameVendor {
  return host === 'oppo' || host === 'vivo' || host === 'xiaomi' || host === 'huawei';
}

/**
 * Resolves a matching `PlatformDriver` for the detected (or explicitly requested) host platform.
 * Returns `null` for platforms handled by web fallbacks or external preinstalled host bridges.
 */
export function resolvePlatformDriver(
  host: SdkHostPlatform,
  explicitScope?: AnyGlobal,
): PlatformDriver | null {
  const primary = resolvePrimaryScope(explicitScope);
  const wxProfile = findWxLikeProfile(host);
  if (wxProfile) {
    const rawHost = readGlobalProp<Record<string, unknown>>(wxProfile.globalKey, explicitScope);
    if (isObject(rawHost)) {
      return createWxLikeDriver(wxProfile, rawHost, primary);
    }
    return null;
  }

  if (isQuickGameVendor(host)) {
    const vendor = host;
    const scopes = collectGlobalScopes(explicitScope);
    const match = detectQuickGameHost(scopes);
    if (match) {
      return createQuickGameDriver(vendor, match.rawHost);
    }
    const rawFallback = readGlobalProp<Record<string, unknown>>(vendor === 'huawei' ? 'hbs' : 'qg', explicitScope)
      ?? readGlobalProp<Record<string, unknown>>('qg', explicitScope);
    if (isObject(rawFallback)) {
      return createQuickGameDriver(vendor, rawFallback);
    }
  }

  return null;
}
