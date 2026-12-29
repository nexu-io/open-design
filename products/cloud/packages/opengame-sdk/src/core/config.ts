/**
 * Single source of truth for the OpenDesign / OpenGame browser global SDK naming.
 * Runtime mounts `globalName` (`window.OpenDesignGameSDK`) as primary and mirrors every
 * entry in `legacyGlobalAliases` onto the exact same object so renames stay 1-line safe.
 */
export const GAME_SDK_CONFIG = {
  /** Primary global property name attached to `window` / `globalThis`. */
  globalName: 'OpenDesignGameSDK',
  /** Legacy/compatibility aliases pointing to the exact same runtime SDK instance. */
  legacyGlobalAliases: ['OpenGameSDK', 'GameBridge', 'OpenGamePlaygama'] as const,
  /** Human-readable display label used in documentation and UI notices. */
  displayName: 'OpenDesign Game SDK',
} as const;

export const GAME_SDK_ALL_GLOBAL_NAMES: readonly string[] = [
  GAME_SDK_CONFIG.globalName,
  ...GAME_SDK_CONFIG.legacyGlobalAliases,
];
