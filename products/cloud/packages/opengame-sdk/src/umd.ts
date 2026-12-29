/**
 * Single-file UMD/IIFE runtime entry (`dist/umd/opengame-sdk.min.js`) for
 * Cocos Creator 2.x plugin scripts, LayaAir 2.x `bin/libs/`, and plain `<script>` games.
 * Automatically adopts any host-injected `OpenDesignGameSDK` or installs the standard bridge
 * across `globalThis`, `GameGlobal`, and `window`.
 */
import { writeGlobalPropAll } from './core/global-scope.ts';
import { bindCocosEngine } from './engines/cocos.ts';
import { bindLayaEngine } from './engines/laya.ts';
import { findInstalledGameBridge, getOrCreateGameBridge, sdk } from './facade.ts';
import { installMiniGameBridge } from './presets/minigame.ts';

export {
  bindCocosEngine,
  bindLayaEngine,
  findInstalledGameBridge,
  getOrCreateGameBridge,
  installMiniGameBridge,
  sdk,
};

// Auto-bootstrap on script load without clobbering any preinstalled host bridge.
const activeBridge = getOrCreateGameBridge();
writeGlobalPropAll('OpenGameSdkHelpers', {
  getOrCreateGameBridge,
  findInstalledGameBridge,
  installMiniGameBridge,
  bindCocosEngine,
  bindLayaEngine,
  sdk: activeBridge,
});
