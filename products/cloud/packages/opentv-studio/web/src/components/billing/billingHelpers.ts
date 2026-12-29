import { visibleInterval } from '@/utils/visibleInterval';
import {
  buildFallbackPricingConfig,
  DEFAULT_FIRST_TOPUP_BONUS_PERCENT,
  type OpenTvPricingCmsConfig,
  type PricingCheckoutMode,
  type RepeatBonusTier,
} from '@shared/prism-pricing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../../api/transport';
import { createTrackingEntryId } from '../../tracking/tracert';
import { repeatPercent } from './bonus';
import { hasRepeatOffer, type RechargeEligibility } from './eligibility';

export interface PendingOperationSummary {
  operationId: string;
  clientOperationId?: string;
  amountUsd?: number;
  expectedBonusCents?: number;
  paymentStatus?: string;
  entitlementStatus?: string;
}

export type Wallet = RechargeEligibility & {
  workspaceId: string;
  workspaceName: string;
  balanceCents: number;
  firstRechargeMaxUsd?: number;
  bonusCents?: Record<number, number>;
  pendingOperation?: PendingOperationSummary;
  settledCreditOperationId?: string;
};

export interface OfferOptions {
  firstBonusPercent?: number;
  repeatTiers?: readonly RepeatBonusTier[];
}

export type AccountIssue = 'expired' | 'forbidden' | 'workspaceChanged' | 'accountChanged';
export type WalletIssue = AccountIssue | 'stale' | 'rateLimited' | 'network';

export type CheckoutIssue =
  | 'popupBlocked'
  | 'unavailable'
  | 'failed'
  | 'rateLimited'
  | 'network'
  | 'loginFailed'
  | 'selectionInvalid'
  | 'workspaceRetry'
  | 'offerChanged';

export interface PendingRecharge {
  amount: number;
  kind: 'preset' | 'custom';
  expiresAt: number;
}

export interface ActiveDirectOrder {
  scope: string;
  workspaceId: string;
  amount: number;
  expectedBonusCents: number;
  clientOperationId: string;
  operationId?: string;
  pendingCancelOperationId?: string;
  baselineBalanceCents: number;
  paidObserved?: boolean;
  statusUncertain?: boolean;
}

export function accountIssue(status: number, errorCode?: string): AccountIssue | undefined {
  switch (status) {
    case 401: return 'expired';
    case 403: return 'forbidden';
    case 409: return errorCode === 'account_changed' ? 'accountChanged' : 'workspaceChanged';
  }
}

export async function readErrorPayload(res: Response): Promise<Record<string, unknown> | null> {
  const payload: unknown = await res.json().catch(() => {
    // fail-open: non-JSON error bodies fall back to status-based classification.
    return null;
  });
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
}

export async function readErrorCode(res: Response): Promise<string | undefined> {
  const payload = await readErrorPayload(res);
  return typeof payload?.error === 'string' ? payload.error : undefined;
}

export function createClientOperationId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return createTrackingEntryId();
}

export function createUseOffers(preview: boolean) {
  return function useOffers(wallet?: Wallet, options?: OfferOptions) {
    const [now, setNow] = useState(Date.now);
    const campaign = wallet?.repeatCampaign;
    const firstBonusPercent = options?.firstBonusPercent ?? DEFAULT_FIRST_TOPUP_BONUS_PERCENT;
    const activeRepeatTiers = options?.repeatTiers;
    useEffect(() => {
      if (!campaign) return;
      return visibleInterval(() => setNow(Date.now()), 1000);
    }, [campaign]);
    const repeat = hasRepeatOffer(wallet, now);
    function bonusFor(amount: number) {
      if (!wallet) return undefined;
      if (wallet.firstTopUp && wallet.firstRechargeMaxUsd != null && amount > wallet.firstRechargeMaxUsd) return undefined;
      if (campaign && !repeat && !wallet.firstTopUp) return 0;
      const quoted = wallet.bonusCents?.[amount];
      if (quoted != null) return quoted;
      if (repeat) return Math.round(amount * repeatPercent(amount, activeRepeatTiers));
      if (wallet.firstTopUp && (preview || wallet.firstRechargeMaxUsd != null)) {
        return Math.round(amount * firstBonusPercent);
      }
      return wallet.firstTopUp ? undefined : 0;
    }
    return { repeat, bonusFor };
  };
}

export function createUsePricingCms(preview: boolean) {
  return function usePricingCms(
    locale: string,
    refreshToken = 0,
    enabled = true,
    reloadToken = 0,
  ): { config: OpenTvPricingCmsConfig; ready: boolean } {
    const [loaded, setLoaded] = useState<{ locale: string; config: OpenTvPricingCmsConfig }>();
    const [settledLocale, setSettledLocale] = useState<string>();
    const lastRefreshRef = useRef(refreshToken);
    useEffect(() => {
      if (!enabled) return;
      const controller = new AbortController();
      const forceRefresh = refreshToken > lastRefreshRef.current;
      lastRefreshRef.current = refreshToken;
      const query = forceRefresh
        ? `/pricing/config?locale=${encodeURIComponent(locale)}&refresh=true`
        : `/pricing/config?locale=${encodeURIComponent(locale)}`;
      apiFetch(query, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: OpenTvPricingCmsConfig | null) => {
          if (!controller.signal.aborted && data && Array.isArray(data.presetsUsd) && data.presetsUsd.length > 0) {
            setLoaded({ locale, config: data });
          }
        })
        .catch(() => {
          // fail-open: keep bundled fallback defaults when local server or Prism CMS is offline.
        })
        .finally(() => {
          if (!controller.signal.aborted) setSettledLocale(locale);
        });
      return () => controller.abort();
    }, [locale, refreshToken, enabled, reloadToken]);
    const fallbackConfig = useMemo(() => buildFallbackPricingConfig('prod', locale), [locale]);
    return {
      config: loaded?.locale === locale ? loaded.config : fallbackConfig,
      ready: preview || settledLocale === locale,
    };
  };
}

export function createUseManagedPricingCms(preview: boolean) {
  const usePricingCms = createUsePricingCms(preview);
  return function useManagedPricingCms(locale: string, enabled: boolean) {
    const [activated, setActivated] = useState(preview);
    const [mountedSurfaces, setMountedSurfaces] = useState(0);
    const activatedRef = useRef(preview);
    const [version, setVersion] = useState(0);
    const [reloadToken, setReloadToken] = useState(0);
    const [observedMode, setObservedMode] = useState<{ baseConfig: OpenTvPricingCmsConfig; mode: PricingCheckoutMode }>();
    const activeEnabled = (enabled && activated) || preview;
    const { config: rawCmsConfig, ready: cmsReady } = usePricingCms(locale, version, activeEnabled, reloadToken);
    const rawCmsConfigRef = useRef(rawCmsConfig);
    rawCmsConfigRef.current = rawCmsConfig;
    const cmsConfig = useMemo(() => (
      observedMode && observedMode.baseConfig === rawCmsConfig && rawCmsConfig.checkoutMode !== observedMode.mode
        ? { ...rawCmsConfig, checkoutMode: observedMode.mode }
        : rawCmsConfig
    ), [rawCmsConfig, observedMode]);
    const cmsConfigRef = useRef(cmsConfig);
    cmsConfigRef.current = cmsConfig;
    const ensureActivated = () => {
      if (!activatedRef.current) {
        activatedRef.current = true;
        setActivated(true);
      }
    };
    const mountPricingSurface = useCallback(() => {
      setMountedSurfaces(count => count + 1);
      if (!activatedRef.current) {
        activatedRef.current = true;
        setActivated(true);
      } else {
        setReloadToken(token => token + 1);
      }
      return () => {
        setMountedSurfaces(count => Math.max(0, count - 1));
      };
    }, []);
    const bumpPricingConfig = () => {
      ensureActivated();
      setVersion(v => v + 1);
    };
    const syncObservedCheckoutMode = (mode: PricingCheckoutMode) => {
      ensureActivated();
      if (cmsConfigRef.current.checkoutMode === mode) return;
      const baseConfig = rawCmsConfigRef.current;
      if (baseConfig.checkoutMode === mode) {
        setObservedMode(undefined);
      } else {
        setObservedMode({ baseConfig, mode });
      }
      setVersion(v => v + 1);
    };
    const lastFocusRefreshRef = useRef(0);
    useEffect(() => {
      if (!enabled || preview || mountedSurfaces <= 0) return;
      lastFocusRefreshRef.current = Date.now();
      const maybeRefreshCms = () => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (now - lastFocusRefreshRef.current < 2_500) return;
        lastFocusRefreshRef.current = now;
        setVersion(v => v + 1);
      };
      window.addEventListener('focus', maybeRefreshCms);
      document.addEventListener('visibilitychange', maybeRefreshCms);
      return () => {
        window.removeEventListener('focus', maybeRefreshCms);
        document.removeEventListener('visibilitychange', maybeRefreshCms);
      };
    }, [enabled, mountedSurfaces]);
    return {
      pricingConfigVersion: version,
      cmsConfig,
      cmsReady,
      mountPricingSurface,
      bumpPricingConfig,
      syncObservedCheckoutMode,
    };
  };
}
