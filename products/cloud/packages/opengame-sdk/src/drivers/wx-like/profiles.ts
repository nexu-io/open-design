/**
 * Declarative MiniGame platform profiles for the Wx-like API family.
 * Adding a new Wx-like MiniGame platform only requires adding a ~25-line profile here.
 */
import type { SdkHostPlatform } from '../../core/types.ts';

export interface WxLikeProfile {
  readonly id: SdkHostPlatform;
  readonly globalKey: string;
  readonly priority: number;
  /** Custom match predicate on the raw global host object. */
  readonly match?: (rawHost: Record<string, unknown>) => boolean;
  readonly ads: {
    readonly unitParamKey: 'adUnitId' | 'posId';
    readonly rewardedFactoryKey?: string;
    readonly noFillCodes: readonly number[];
    readonly supportsMultiton?: boolean;
    readonly reuseInterstitial?: boolean;
  };
  readonly storage: {
    /** `'positional'`: `getStorageSync(key)` | `'object'`: `my.getStorageSync({ key }).data` */
    readonly apiStyle: 'positional' | 'object';
  };
  readonly haptics: {
    readonly supportsTypeOption: boolean;
  };
  readonly share?: {
    readonly callbackStyle?: 'callback' | 'sync';
  };
  readonly ui?: {
    readonly supportedToastIcons?: readonly ('success' | 'error' | 'none')[];
  };
  readonly engagement?: {
    readonly supportsCloudScore?: boolean;
  };
}

function defaultMiniGameMatch(raw: Record<string, unknown>): boolean {
  return (
    typeof raw.createRewardedVideoAd === 'function'
    || typeof raw.getSystemInfoSync === 'function'
    || typeof raw.getWindowInfo === 'function'
  );
}

export const OPENPAAS_PROFILE: WxLikeProfile = {
  id: 'openpaas',
  globalKey: 'sud',
  priority: 95,
  match: (raw) =>
    typeof raw.createRewardedVideoAd === 'function'
    || typeof raw.getWindowInfo === 'function'
    || typeof raw.getSystemInfoSync === 'function'
    || typeof raw.getContainerInfo === 'function'
    || typeof raw.createCanvas === 'function'
    || typeof raw.onShow === 'function',
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004, -22001],
    reuseInterstitial: false,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: true },
  share: { callbackStyle: 'callback' },
  engagement: { supportsCloudScore: false },
};

export const DOUYIN_PROFILE: WxLikeProfile = {
  id: 'douyin',
  globalKey: 'tt',
  priority: 85,
  match: defaultMiniGameMatch,
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004, 120002],
    reuseInterstitial: false,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: false },
  share: { callbackStyle: 'sync' },
  engagement: { supportsCloudScore: false },
};

export const QQ_PROFILE: WxLikeProfile = {
  id: 'qq',
  globalKey: 'qq',
  priority: 84,
  match: defaultMiniGameMatch,
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004],
    reuseInterstitial: true,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: false },
  share: { callbackStyle: 'sync' },
  engagement: { supportsCloudScore: true },
};

export const KUAISHOU_PROFILE: WxLikeProfile = {
  id: 'kuaishou',
  globalKey: 'ks',
  priority: 83,
  match: defaultMiniGameMatch,
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004],
    reuseInterstitial: false,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: false },
  share: { callbackStyle: 'sync' },
  engagement: { supportsCloudScore: false },
};

export const BILIBILI_PROFILE: WxLikeProfile = {
  id: 'bilibili',
  globalKey: 'bl',
  priority: 82,
  match: defaultMiniGameMatch,
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004],
    reuseInterstitial: false,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: false },
  share: { callbackStyle: 'sync' },
  engagement: { supportsCloudScore: false },
};

export const XIAOHONGSHU_PROFILE: WxLikeProfile = {
  id: 'xiaohongshu',
  globalKey: 'xhs',
  priority: 81,
  match: defaultMiniGameMatch,
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004],
    reuseInterstitial: false,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: false },
  share: { callbackStyle: 'sync' },
  engagement: { supportsCloudScore: false },
};

export const ALIPAY_PROFILE: WxLikeProfile = {
  id: 'alipay',
  globalKey: 'my',
  priority: 80,
  match: (raw) =>
    typeof raw.createRewardedAd === 'function'
    || typeof raw.createRewardedVideoAd === 'function'
    || typeof raw.getSystemInfoSync === 'function',
  ads: {
    unitParamKey: 'adUnitId',
    rewardedFactoryKey: 'createRewardedAd',
    noFillCodes: [1004],
    reuseInterstitial: false,
  },
  storage: { apiStyle: 'object' },
  haptics: { supportsTypeOption: false },
  share: { callbackStyle: 'sync' },
  ui: { supportedToastIcons: ['success', 'none'] },
  engagement: { supportsCloudScore: false },
};

export const BAIDU_PROFILE: WxLikeProfile = {
  id: 'baidu',
  globalKey: 'swan',
  priority: 78,
  match: defaultMiniGameMatch,
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004],
    reuseInterstitial: false,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: false },
  share: { callbackStyle: 'sync' },
  engagement: { supportsCloudScore: false },
};

export const WECHAT_PROFILE: WxLikeProfile = {
  id: 'wechat',
  globalKey: 'wx',
  priority: 30,
  match: defaultMiniGameMatch,
  ads: {
    unitParamKey: 'adUnitId',
    noFillCodes: [1004],
    supportsMultiton: true,
    reuseInterstitial: true,
  },
  storage: { apiStyle: 'positional' },
  haptics: { supportsTypeOption: true },
  share: { callbackStyle: 'sync' },
  engagement: { supportsCloudScore: true },
};

export const BUILTIN_WX_LIKE_PROFILES: readonly WxLikeProfile[] = [
  OPENPAAS_PROFILE,
  DOUYIN_PROFILE,
  QQ_PROFILE,
  KUAISHOU_PROFILE,
  BILIBILI_PROFILE,
  XIAOHONGSHU_PROFILE,
  ALIPAY_PROFILE,
  BAIDU_PROFILE,
  WECHAT_PROFILE,
];

export function findWxLikeProfile(hostId: SdkHostPlatform): WxLikeProfile | null {
  for (const profile of BUILTIN_WX_LIKE_PROFILES) {
    if (profile.id === hostId) return profile;
  }
  return null;
}
