/**
 * Chinese MiniGame & QuickGame multi-platform preset (`@opengame/sdk/preset-minigame`).
 * Bundles the shared WxLikeDriver + all built-in Wx-like profiles (WeChat, Douyin, QQ,
 * Kuaishou, Bilibili, Xiaohongshu, Alipay, Baidu, SUD OpenPaaS) and QuickGameDriver
 * (OPPO, VIVO, Xiaomi, Huawei) into one zero-config entry.
 */
import { resolvePlatformDriver } from '../core/detector.ts';
import { detectSdkHostPlatform } from '../core/env.ts';
import type { DriverAdAdapterOptions } from '../core/driver.ts';
import { getOrCreateGameBridge, type GetOrCreateGameBridgeOptions, type StandardGameBridge } from '../facade.ts';

export {
  ALIPAY_PROFILE,
  BAIDU_PROFILE,
  BILIBILI_PROFILE,
  BUILTIN_WX_LIKE_PROFILES,
  DOUYIN_PROFILE,
  KUAISHOU_PROFILE,
  OPENPAAS_PROFILE,
  QQ_PROFILE,
  WECHAT_PROFILE,
  XIAOHONGSHU_PROFILE,
  findWxLikeProfile,
  type WxLikeProfile,
} from '../drivers/wx-like/profiles.ts';
export { createWxLikeDriver } from '../drivers/wx-like/driver.ts';
export {
  QUICKGAME_VENDOR_PROFILES,
  createQuickGameDriver,
  detectQuickGameHost,
  type QuickGameVendor,
  type QuickGameVendorProfile,
} from '../drivers/quickgame/driver.ts';

export interface InstallMiniGameBridgeOptions extends Omit<GetOrCreateGameBridgeOptions, 'ads'> {
  /** Optional channel ad unit mapping passed straight to the detected MiniGame/QuickGame driver. */
  adUnits?: DriverAdAdapterOptions;
}

/**
 * Convenience bootstrap for standalone MiniGame / QuickGame exports (e.g. Cocos / Laya
 * builds targeting WeChat, Douyin, QQ, Kuaishou, Alipay, or OPPO/VIVO/Xiaomi/Huawei).
 */
export function installMiniGameBridge(options: InstallMiniGameBridgeOptions = {}): StandardGameBridge {
  const host = options.host ?? detectSdkHostPlatform(options.globalScope, options.detectors);
  const driver = options.driver !== undefined ? options.driver : resolvePlatformDriver(host, options.globalScope);
  const adapter = options.adUnits && driver?.createAdAdapter
    ? driver.createAdAdapter(options.adUnits)
    : undefined;
  return getOrCreateGameBridge({
    ...options,
    host,
    driver,
    ...(adapter ? { ads: { adapter } } : {}),
  });
}
