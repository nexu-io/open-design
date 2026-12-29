/**
 * Host-First entry facade for `@opengame/sdk`.
 * - Reuses any host/exporter-injected `OpenDesignGameSDK` (Studio preview mock,
 *   Playgama Bridge, SUD OpenPaaS, or Web Fallback) so distribution bridges stay
 *   hot-upgradable without coupling game source to channels.
 * - Falls back cleanly to installing the local standard 6-module bridge across
 *   `globalThis`, `GameGlobal`, and `window` when running standalone.
 */
import { createGameBridge, installGameBridge, type CreateGameBridgeOptions } from './core/bridge.ts';
import { GAME_SDK_ALL_GLOBAL_NAMES } from './core/config.ts';
import { readGlobalProp } from './core/global-scope.ts';
import type { GameBridgeCore } from './core/types.ts';
import { createAdsModule, type AdsModuleOptions } from './modules/ads/module.ts';
import type { GameBridgeAds } from './modules/ads/types.ts';
import { createAnalyticsModule } from './modules/analytics/module.ts';
import type { AnalyticsModuleOptions, GameBridgeAnalytics } from './modules/analytics/types.ts';
import { createDeviceModule, type GameBridgeDevice } from './modules/device.ts';
import { createEngagementModule, type GameBridgeEngagement } from './modules/engagement.ts';
import { createShareModule, type GameBridgeShare } from './modules/share.ts';
import { createStorageModule, type GameBridgeStorage, type StorageModuleOptions } from './modules/storage.ts';
import { createUiModule, type GameBridgeUi } from './modules/ui.ts';

export interface GameBridgePlatformHooks {
  readonly id?: string;
  readonly language?: string;
  isAudioEnabled?(): boolean;
  isPaused?(): boolean;
  isExternalCallsSupported?(): boolean;
  isExternalLinksAllowed?(): boolean;
  onAudioChange?(listener: (enabled: boolean) => void): () => void;
  onPauseChange?(listener: (paused: boolean) => void): () => void;
}

export interface StandardGameBridge extends GameBridgeCore {
  readonly ads: GameBridgeAds;
  readonly storage: GameBridgeStorage;
  readonly device: GameBridgeDevice;
  readonly share: GameBridgeShare;
  readonly ui: GameBridgeUi;
  readonly engagement: GameBridgeEngagement;
  readonly analytics: GameBridgeAnalytics;
  init?(): Promise<void> | void;
  readonly platform?: GameBridgePlatformHooks;
}

export interface GetOrCreateGameBridgeOptions extends CreateGameBridgeOptions {
  ads?: AdsModuleOptions;
  storage?: StorageModuleOptions;
  analytics?: AnalyticsModuleOptions;
  /** When `true`, creates a fresh bridge instead of reusing a preinstalled host global. */
  forceNew?: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function looksLikeInstalledBridge(candidate: unknown): candidate is StandardGameBridge {
  if (!isObject(candidate)) return false;
  return (
    isObject(candidate.ads)
    || isObject(candidate.lifecycle)
    || isObject(candidate.storage)
    || typeof candidate.sdkVersion === 'string'
  );
}

/**
 * Looks up an already-installed `OpenDesignGameSDK` (or legacy alias) across
 * `globalThis`, `GameGlobal`, `window`, and `self`.
 */
export function findInstalledGameBridge(globalScope?: Record<string, unknown>): StandardGameBridge | null {
  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    const candidate = readGlobalProp(name, globalScope);
    if (looksLikeInstalledBridge(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Host-First entry point for games importing `@opengame/sdk`.
 * Returns an existing host-injected bridge when present; otherwise creates and installs
 * the standard 6-module bridge onto all resolved global scopes.
 */
export function getOrCreateGameBridge(options: GetOrCreateGameBridgeOptions = {}): StandardGameBridge {
  if (!options.forceNew) {
    const existing = findInstalledGameBridge(options.globalScope);
    if (existing) return existing;
  }

  const bridge = createGameBridge(options)
    .use(createAdsModule(options.ads))
    .use(createStorageModule(options.storage))
    .use(createDeviceModule())
    .use(createShareModule())
    .use(createUiModule())
    .use(createEngagementModule())
    .use(createAnalyticsModule(options.analytics)) as unknown as StandardGameBridge;

  return installGameBridge(bridge, options.globalScope);
}

/**
 * Lazy Host-First singleton proxy (`import { sdk } from '@opengame/sdk'`).
 * Defers resolution until first property access so host/exporter scripts loaded
 * after module evaluation are still picked up automatically.
 */
export const sdk: StandardGameBridge = typeof Proxy === 'function'
  ? new Proxy({} as StandardGameBridge, {
      get(_target, prop) {
        const instance = getOrCreateGameBridge() as unknown as Record<PropertyKey, unknown>;
        const value = instance[prop];
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(instance) : value;
      },
      has(_target, prop) {
        return prop in getOrCreateGameBridge();
      },
      ownKeys() {
        return Reflect.ownKeys(getOrCreateGameBridge());
      },
      getOwnPropertyDescriptor(_target, prop) {
        const instance = getOrCreateGameBridge();
        return Object.getOwnPropertyDescriptor(instance, prop);
      },
    })
  : getOrCreateGameBridge();
