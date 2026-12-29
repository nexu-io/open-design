/**
 * Local preview & automated self-test subpath (`@opengame/sdk/mock`).
 * Lets external coding agents and test runners exercise all 3 ad branches
 * (`rewarded`, `dismissed`, `unavailable`) without launching OpenGame Studio.
 */
import { writeGlobalPropAll } from './core/global-scope.ts';
import { getOrCreateGameBridge, type GetOrCreateGameBridgeOptions, type StandardGameBridge } from './facade.ts';
import {
  createMockAdAdapter,
  type MockAdAdapterHandle,
  type MockAdAdapterOptions,
} from './modules/ads/adapters/mock.ts';

export {
  createMockAdAdapter,
  type MockAdAdapterHandle,
  type MockAdAdapterOptions,
};
export type { MockAdMode, MockAdsTestController, MockAdsTestRecord } from './modules/ads/types.ts';

export interface InstallMockGameBridgeOptions extends Omit<GetOrCreateGameBridgeOptions, 'ads' | 'mode'> {
  mock?: MockAdAdapterOptions;
  /** Also mount `__OM_ADS_TEST__` onto global scopes. Defaults to `true`. */
  exposeTestController?: boolean;
}

export interface InstalledMockGameBridge {
  readonly bridge: StandardGameBridge;
  readonly controller: MockAdAdapterHandle['controller'];
  dispose(): void;
}

/**
 * Installs a full 6-module SDK backed by `MockAdAdapter` and exposes `window.__OM_ADS_TEST__`
 * for deterministic 3-branch testing (`rewarded` / `dismissed` / `unavailable`).
 */
export function installMockGameBridge(options: InstallMockGameBridgeOptions = {}): InstalledMockGameBridge {
  const { mock, exposeTestController = true, ...bridgeOpts } = options;
  const { adapter, controller } = createMockAdAdapter(mock);
  const bridge = getOrCreateGameBridge({
    ...bridgeOpts,
    mode: 'preview',
    forceNew: true,
    ads: { adapter },
  });
  if (exposeTestController) {
    writeGlobalPropAll('__OM_ADS_TEST__', controller, options.globalScope);
  }
  return {
    bridge,
    controller,
    dispose() {
      bridge.dispose();
    },
  };
}
