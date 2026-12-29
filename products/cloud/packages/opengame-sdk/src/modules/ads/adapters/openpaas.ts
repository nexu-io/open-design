/**
 * SUD OpenPaaS MiniGame adapter (`sud.*`) for pure-JS Runtime 3 games (Cocos / Canvas).
 * Zero DOM or Node dependencies. Strictly follows `developer.sud.tech/openpaas/minigame`:
 * - Single-use rewarded & interstitial instances: each flight creates a fresh ad instance,
 *   binds `onLoad` / `onClose` / `onError`, explicitly calls `load()` -> waits for `onLoad` ->
 *   calls `show()`, and safely destroys the instance (swallowing both sync throws and async
 *   rejected promises, e.g. iOS Runtime 3 delegate-unavailable rejections) on close, error,
 *   abort, or dispose.
 * - Strict `res?.isEnded === true` reward gating with one-shot settlement and single-cycle
 *   `onError` deduplication.
 * - 10-second `load()` rate-limit protection and official OpenPaaS error-code classification
 *   (`-21001`, `-22001`, `-22005`, `-23001`, `-29001`) while preserving full `errMsg` via
 *   `AdResult.message` and `onErrorDiagnostic`.
 * - Banner layout in logical pixels via `sud.getContainerInfo()` (normalizing physical pixels
 *   when a host reports raw screen pixels matching `__OM_OPENPAAS_SCREEN_PX__`).
 */
import type {
  AdAdapter,
  AdAdapterContext,
  AdKind,
  AdResult,
  BannerOptions,
} from '../types.ts';

export const DEFAULT_OPENPAAS_LOAD_INTERVAL_MS = 10_000;
export const DEFAULT_OPENPAAS_ERROR_COOLDOWN_MS = 10_000;
const BANNER_LOAD_TIMEOUT_MS = 12_000;
const BANNER_POST_SHOW_DEDUP_WINDOW_MS = 1_000;

export interface OpenPaaSCloseEvent {
  isEnded?: boolean;
}

export interface OpenPaaSErrorEvent {
  errCode?: number | string;
  errMsg?: string;
}

export interface OpenPaaSServerSideVerificationData {
  userId?: string;
  customData?: string;
}

export interface OpenPaaSRewardedVideoAd {
  load(): Promise<unknown> | void;
  show(): Promise<unknown> | void;
  onLoad(listener: () => void): void;
  offLoad?(listener: () => void): void;
  onClose(listener: (res?: OpenPaaSCloseEvent) => void): void;
  offClose?(listener: (res?: OpenPaaSCloseEvent) => void): void;
  onError(listener: (err?: OpenPaaSErrorEvent) => void): void;
  offError?(listener: (err?: OpenPaaSErrorEvent) => void): void;
  setServerSideVerificationData?(data: OpenPaaSServerSideVerificationData): void;
  destroy?(): void | Promise<unknown>;
}

export interface OpenPaaSInterstitialAd {
  load(): Promise<unknown> | void;
  show(): Promise<unknown> | void;
  onLoad(listener: () => void): void;
  offLoad?(listener: () => void): void;
  onClose(listener: () => void): void;
  offClose?(listener: () => void): void;
  onError(listener: (err?: OpenPaaSErrorEvent) => void): void;
  offError?(listener: (err?: OpenPaaSErrorEvent) => void): void;
  destroy?(): void | Promise<unknown>;
}

export interface OpenPaaSBannerResizeEvent {
  width?: number;
  height?: number;
}

export interface OpenPaaSBannerAd {
  show(): Promise<unknown> | void;
  hide(): void | Promise<unknown>;
  onLoad?(listener: () => void): void;
  offLoad?(listener: () => void): void;
  onError?(listener: (err?: OpenPaaSErrorEvent) => void): void;
  offError?(listener: (err?: OpenPaaSErrorEvent) => void): void;
  onResize?(listener: (res?: OpenPaaSBannerResizeEvent) => void): void;
  offResize?(listener: (res?: OpenPaaSBannerResizeEvent) => void): void;
  destroy?(): void | Promise<unknown>;
}

export interface OpenPaaSContainerInfo {
  containerWidth?: number;
  containerHeight?: number;
  width?: number;
  height?: number;
  pixelRatio?: number;
}

export interface OpenPaaSHostApi {
  createRewardedVideoAd?(params: {
    adUnitId: string;
    multiton?: boolean;
    disableFallbackSharePage?: boolean;
  }): OpenPaaSRewardedVideoAd;
  createInterstitialAd?(params: { adUnitId: string }): OpenPaaSInterstitialAd;
  createBannerAd?(params: {
    adUnitId: string;
    style: { left: number; top: number; width: number; height: number };
    adIntervals?: number;
  }): OpenPaaSBannerAd;
  getContainerInfo?(): OpenPaaSContainerInfo;
  getMenuButtonBoundingClientRect?(): { width?: number; height?: number; right?: number };
}

export interface OpenPaaSErrorDiagnostic {
  placement: string;
  kind: AdKind;
  adUnitId: string;
  errCode?: number;
  errMsg?: string;
}

export interface OpenPaaSAdAdapterOptions {
  /** Placement ID -> OpenPaaS Console `adUnitId` map. */
  units?: Record<string, string>;
  /** Fallback rewarded `adUnitId` when a placement has no explicit mapping. */
  defaultRewardedUnitId?: string;
  /** Fallback interstitial `adUnitId` when a placement has no explicit mapping. */
  defaultInterstitialUnitId?: string;
  /** Fallback banner `adUnitId` when a placement has no explicit mapping. */
  defaultBannerUnitId?: string;
  /** Minimum interval in ms between `load()` attempts per unit (OpenPaaS enforces 10s). Defaults to 10,000 ms. */
  minLoadIntervalMs?: number;
  /** Cooldown backoff in ms after `-22001` / `-22005` / `-23001` / rate-limit errors. Defaults to 10,000 ms. */
  errorCooldownMs?: number;
  /** Optional server-side verification callback data provider for rewarded video (`ad_reward_notify`). */
  serverSideVerification?:
    | OpenPaaSServerSideVerificationData
    | ((placement: string) => OpenPaaSServerSideVerificationData | null | undefined);
  /** Optional diagnostic sink receiving full `errCode` + `errMsg` as recommended by OpenPaaS docs. */
  onErrorDiagnostic?: (diag: OpenPaaSErrorDiagnostic) => void;
  /** Explicit `sud` host API object for tests or custom bootstraps. */
  hostApi?: OpenPaaSHostApi | null;
  /** Optional global object used when auto-detecting `sud`. Defaults to `globalThis`. */
  globalScope?: Record<string, unknown>;
  /** Optional clock for deterministic throttle/backoff tests. Defaults to `Date.now`. */
  now?: () => number;
}

interface ActiveBannerRecord {
  adUnitId: string;
  instance: OpenPaaSBannerAd;
  destroyed: boolean;
  cancelLoad?: () => void;
  onErrorHandler?: (err?: OpenPaaSErrorEvent) => void;
  onLoadHandler?: () => void;
  onResizeHandler?: (res?: OpenPaaSBannerResizeEvent) => void;
  postShowErrors: Map<string, number>;
}

interface ClassifiedOpenPaaSError {
  status: 'unavailable' | 'error';
  code: string;
  shouldCooldown: boolean;
  errCode?: number;
  errMsg?: string;
}

function swallowThenable(value: unknown): void {
  if (value && typeof (value as PromiseLike<unknown>).then === 'function') {
    void Promise.resolve(value).catch(() => {
      // Swallow async host rejections (e.g. iOS Runtime 3 ad delegate unavailable).
    });
  }
}

function safeDestroy(instance?: { destroy?(): void | Promise<unknown> } | null): void {
  if (!instance || typeof instance.destroy !== 'function') return;
  try {
    swallowThenable(instance.destroy());
  } catch {
    // Ignore synchronous destroy failures.
  }
}

function safeHide(instance?: { hide?(): void | Promise<unknown> } | null): void {
  if (!instance || typeof instance.hide !== 'function') return;
  try {
    swallowThenable(instance.hide());
  } catch {
    // Ignore synchronous hide failures.
  }
}

function attachRejectionHandler(value: unknown, onError: (err?: OpenPaaSErrorEvent) => void): void {
  if (value && typeof (value as PromiseLike<unknown>).then === 'function') {
    void Promise.resolve(value).catch((err: unknown) => {
      onError(err as OpenPaaSErrorEvent);
    });
  }
}

function parseNumericCode(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readErrInfo(err: unknown): { errCode?: number; errMsg?: string } {
  if (!err || typeof err !== 'object') {
    return typeof err === 'string' && err ? { errMsg: err } : {};
  }
  const rec = err as Record<string, unknown>;
  const errCode = parseNumericCode(rec.errCode) ?? parseNumericCode(rec.code);
  const errMsg = typeof rec.errMsg === 'string'
    ? rec.errMsg
    : typeof rec.message === 'string'
      ? rec.message
      : undefined;
  return { errCode, errMsg };
}

function classifyOpenPaaSError(err: unknown): ClassifiedOpenPaaSError {
  const { errCode, errMsg } = readErrInfo(err);
  if (errCode === -22001) {
    return { status: 'unavailable', code: 'OPENPAAS_22001', shouldCooldown: true, errCode, errMsg };
  }
  if (errCode === -23001) {
    return { status: 'unavailable', code: 'OPENPAAS_23001', shouldCooldown: true, errCode, errMsg };
  }
  if (errCode === -21001) {
    // Match both English and Chinese host rate-limit messages returned by SUD OpenPaaS.
    const rateLimited = typeof errMsg === 'string' && /freq|rate|frequent|10|频繁|频次/i.test(errMsg);
    return {
      status: rateLimited ? 'unavailable' : 'error',
      code: 'OPENPAAS_21001',
      shouldCooldown: rateLimited,
      errCode,
      errMsg,
    };
  }
  if (errCode === -22005) {
    return { status: 'error', code: 'OPENPAAS_22005', shouldCooldown: true, errCode, errMsg };
  }
  if (errCode === -29001) {
    return { status: 'error', code: 'OPENPAAS_29001', shouldCooldown: false, errCode, errMsg };
  }
  return {
    status: 'error',
    code: errCode !== undefined ? `OPENPAAS_${Math.abs(errCode)}` : 'OPENPAAS_ERROR',
    shouldCooldown: false,
    errCode,
    errMsg,
  };
}

function resolveBannerContainerSize(
  api: OpenPaaSHostApi,
  globalScope: Record<string, unknown>,
): { width: number; height: number } {
  let container: OpenPaaSContainerInfo | undefined;
  try {
    container = api.getContainerInfo?.();
  } catch {
    container = undefined;
  }
  const rawCw = container?.containerWidth ?? container?.width;
  const rawCh = container?.containerHeight ?? container?.height;
  let width = typeof rawCw === 'number' && Number.isFinite(rawCw) && rawCw > 0 ? rawCw : 360;
  let height = typeof rawCh === 'number' && Number.isFinite(rawCh) && rawCh > 0 ? rawCh : 640;
  const pixelRatio = typeof container?.pixelRatio === 'number' && Number.isFinite(container.pixelRatio)
    ? container.pixelRatio
    : 1;
  let menuHeight = 0;
  try {
    const mb = api.getMenuButtonBoundingClientRect?.();
    if (mb && typeof mb.height === 'number' && Number.isFinite(mb.height) && mb.height > 0) {
      menuHeight = mb.height;
    }
  } catch {
    menuHeight = 0;
  }
  const hasMenu = menuHeight > 0;
  const isMenuPhysical = hasMenu
    && pixelRatio >= 1.5
    && menuHeight >= 48
    && (menuHeight / pixelRatio) >= 20
    && (menuHeight / pixelRatio) <= 52;
  const isMenuLogical = hasMenu && menuHeight < 48;
  const screenPx = globalScope.__OM_OPENPAAS_SCREEN_PX__;
  const screenPxW = screenPx && typeof screenPx === 'object'
    && typeof (screenPx as Record<string, unknown>).width === 'number'
    ? (screenPx as Record<string, number>).width
    : 0;
  const matchesScreenPx = screenPxW > 0
    && Math.abs(width - screenPxW) <= Math.max(4, screenPxW * 0.02);
  // Normalize physical-pixel container dimensions only with corroborating evidence so a logical
  // tablet surface whose drawing buffer matches its logical width (e.g. 1024x1366 @2x) is never halved.
  const isPhysicalContainer = !isMenuLogical && (
    (isMenuPhysical && width >= 640 && (width / pixelRatio) >= 260)
    || (!hasMenu && matchesScreenPx && pixelRatio >= 2.5 && (width / pixelRatio) >= 260 && (width / pixelRatio) <= 480)
  );
  if (isPhysicalContainer) {
    width = Math.max(1, Math.round(width / pixelRatio));
    height = Math.max(1, Math.round(height / pixelRatio));
  }
  return { width, height };
}

export function createOpenPaaSAdAdapter(options: OpenPaaSAdAdapterOptions = {}): AdAdapter {
  const provider = 'openpaas';
  const now = options.now ?? (() => Date.now());
  const minLoadIntervalMs = Math.max(
    0,
    typeof options.minLoadIntervalMs === 'number' && Number.isFinite(options.minLoadIntervalMs)
      ? options.minLoadIntervalMs
      : DEFAULT_OPENPAAS_LOAD_INTERVAL_MS,
  );
  const errorCooldownMs = Math.max(
    0,
    typeof options.errorCooldownMs === 'number' && Number.isFinite(options.errorCooldownMs)
      ? options.errorCooldownMs
      : DEFAULT_OPENPAAS_ERROR_COOLDOWN_MS,
  );
  const globalScope = options.globalScope ?? (globalThis as unknown as Record<string, unknown>);
  const units = { ...(options.units ?? {}) };

  const lastLoadAt = new Map<string, number>();
  const cooldownUntil = new Map<string, number>();
  const activeBanners = new Map<string, ActiveBannerRecord>();
  const activeCleanups = new Set<() => void>();
  let disposed = false;

  function toErrorResult(classified: ClassifiedOpenPaaSError): AdResult {
    const message = typeof classified.errMsg === 'string' && classified.errMsg.trim()
      ? classified.errMsg.trim()
      : undefined;
    return {
      ok: false,
      rewarded: false,
      status: classified.status,
      provider,
      code: classified.code,
      ...(message ? { message } : {}),
    };
  }

  function resolveHostApi(): OpenPaaSHostApi | null {
    if (options.hostApi !== undefined) return options.hostApi;
    const candidate = globalScope.sud;
    return candidate && typeof candidate === 'object' ? (candidate as OpenPaaSHostApi) : null;
  }

  function resolveUnitId(placement: string, kind: AdKind): string | null {
    const mapped = units[placement];
    if (typeof mapped === 'string' && mapped.trim()) return mapped.trim();
    const fallback = kind === 'rewarded'
      ? options.defaultRewardedUnitId
      : kind === 'interstitial'
        ? options.defaultInterstitialUnitId
        : options.defaultBannerUnitId;
    return typeof fallback === 'string' && fallback.trim() ? fallback.trim() : null;
  }

  function unitKey(kind: AdKind, adUnitId: string): string {
    return `${kind}:${adUnitId}`;
  }

  function isUnitCoolingDown(kind: AdKind, adUnitId: string): boolean {
    const key = unitKey(kind, adUnitId);
    const current = now();
    const until = cooldownUntil.get(key) ?? 0;
    if (until > current) return true;
    if (minLoadIntervalMs > 0) {
      const last = lastLoadAt.get(key);
      if (last !== undefined && current - last < minLoadIntervalMs) return true;
    }
    return false;
  }

  function markCooldown(kind: AdKind, adUnitId: string): void {
    if (errorCooldownMs > 0) {
      cooldownUntil.set(unitKey(kind, adUnitId), now() + errorCooldownMs);
    }
  }

  function reportDiagnostic(placement: string, kind: AdKind, adUnitId: string, errCode?: number, errMsg?: string): void {
    if (!options.onErrorDiagnostic) return;
    try {
      options.onErrorDiagnostic({ placement, kind, adUnitId, errCode, errMsg });
    } catch {
      // Never let telemetry listeners disrupt ad flow.
    }
  }

  function reportPostShowBannerError(placement: string, record: ActiveBannerRecord, err: unknown): void {
    if (record.destroyed || activeBanners.get(placement) !== record) return;
    const classified = classifyOpenPaaSError(err);
    const current = now();
    for (const [key, ts] of record.postShowErrors.entries()) {
      if (current - ts >= BANNER_POST_SHOW_DEDUP_WINDOW_MS) {
        record.postShowErrors.delete(key);
      }
    }
    const sig = `${classified.code}:${classified.errMsg ?? ''}`;
    const lastAt = record.postShowErrors.get(sig);
    if (lastAt !== undefined && current - lastAt < BANNER_POST_SHOW_DEDUP_WINDOW_MS) {
      return;
    }
    record.postShowErrors.set(sig, current);
    reportDiagnostic(placement, 'banner', record.adUnitId, classified.errCode, classified.errMsg);
    if (classified.shouldCooldown) markCooldown('banner', record.adUnitId);
  }

  function destroyBannerRecord(record: ActiveBannerRecord): void {
    if (record.destroyed) return;
    record.destroyed = true;
    try {
      record.cancelLoad?.();
    } catch {
      // Ignore cleanup errors.
    }
    record.cancelLoad = undefined;
    try {
      if (record.onErrorHandler) record.instance.offError?.(record.onErrorHandler);
    } catch {
      // Ignore cleanup errors.
    }
    try {
      if (record.onLoadHandler) record.instance.offLoad?.(record.onLoadHandler);
    } catch {
      // Ignore cleanup errors.
    }
    try {
      if (record.onResizeHandler) record.instance.offResize?.(record.onResizeHandler);
    } catch {
      // Ignore cleanup errors.
    }
    safeHide(record.instance);
    safeDestroy(record.instance);
  }

  async function runFullscreen(
    kind: 'rewarded' | 'interstitial',
    placement: string,
    ctx: AdAdapterContext,
  ): Promise<AdResult> {
    if (disposed) {
      return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_DISPOSED' };
    }
    const api = resolveHostApi();
    const creator = kind === 'rewarded' ? api?.createRewardedVideoAd : api?.createInterstitialAd;
    if (!api || typeof creator !== 'function') {
      return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'OPENPAAS_API_UNAVAILABLE' };
    }
    const adUnitId = resolveUnitId(placement, kind);
    if (!adUnitId) {
      return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'OPENPAAS_UNIT_NOT_CONFIGURED' };
    }
    if (isUnitCoolingDown(kind, adUnitId)) {
      return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'OPENPAAS_COOLDOWN' };
    }
    if (ctx.signal.aborted) {
      return { ok: false, rewarded: false, status: 'error', provider, code: 'ABORTED' };
    }

    let instance: OpenPaaSRewardedVideoAd | OpenPaaSInterstitialAd;
    try {
      instance = kind === 'rewarded'
        ? api.createRewardedVideoAd!({ adUnitId })
        : api.createInterstitialAd!({ adUnitId });
      if (!instance || typeof instance !== 'object') {
        throw new Error(`OpenPaaS host returned invalid ${kind} ad instance`);
      }
    } catch (err) {
      const classified = classifyOpenPaaSError(err);
      reportDiagnostic(placement, kind, adUnitId, classified.errCode, classified.errMsg);
      if (classified.shouldCooldown) markCooldown(kind, adUnitId);
      return toErrorResult(classified);
    }

    if (
      kind === 'rewarded'
      && options.serverSideVerification
      && typeof (instance as OpenPaaSRewardedVideoAd).setServerSideVerificationData === 'function'
    ) {
      try {
        const ssv = typeof options.serverSideVerification === 'function'
          ? options.serverSideVerification(placement)
          : options.serverSideVerification;
        if (ssv && (ssv.userId !== undefined || ssv.customData !== undefined)) {
          (instance as OpenPaaSRewardedVideoAd).setServerSideVerificationData!(ssv);
        }
      } catch {
        // Non-fatal: continue displaying the ad.
      }
    }

    lastLoadAt.set(unitKey(kind, adUnitId), now());

    return new Promise<AdResult>((resolve) => {
      let settled = false;
      let errorReported = false;
      let showTriggered = false;

      const finish = (result: AdResult) => {
        if (settled) return;
        settled = true;
        activeCleanups.delete(abortCleanup);
        ctx.signal.removeEventListener('abort', onAbort);
        try { instance.offLoad?.(onLoad); } catch { /* ignore */ }
        try { instance.offClose?.(onClose); } catch { /* ignore */ }
        try { instance.offError?.(onError); } catch { /* ignore */ }
        safeDestroy(instance);
        resolve(result);
      };

      const onError = (err?: OpenPaaSErrorEvent) => {
        if (settled || errorReported) return;
        errorReported = true;
        const classified = classifyOpenPaaSError(err);
        reportDiagnostic(placement, kind, adUnitId, classified.errCode, classified.errMsg);
        if (classified.shouldCooldown) markCooldown(kind, adUnitId);
        finish(toErrorResult(classified));
      };

      const onClose = (res?: OpenPaaSCloseEvent) => {
        if (settled || !showTriggered) return;
        if (kind === 'rewarded') {
          if (res?.isEnded === true) {
            finish({ ok: true, rewarded: true, status: 'rewarded', provider });
          } else {
            finish({ ok: false, rewarded: false, status: 'dismissed', provider });
          }
          return;
        }
        finish({ ok: true, rewarded: false, status: 'completed', provider });
      };

      const onLoad = () => {
        if (settled || showTriggered) return;
        showTriggered = true;
        ctx.notifyStart();
        // Recheck settled in case an impression listener synchronously called dispose() or aborted.
        if (settled) return;
        try {
          attachRejectionHandler(instance.show(), onError);
        } catch (err) {
          onError(err as OpenPaaSErrorEvent);
        }
      };

      const onAbort = () => {
        finish({ ok: false, rewarded: false, status: 'error', provider, code: 'ABORTED' });
      };

      const abortCleanup = () => {
        finish({ ok: false, rewarded: false, status: 'error', provider, code: 'DISPOSED' });
      };

      activeCleanups.add(abortCleanup);
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      try {
        instance.onLoad(onLoad);
        instance.onClose(onClose);
        instance.onError(onError);
        attachRejectionHandler(instance.load(), onError);
      } catch (err) {
        onError(err as OpenPaaSErrorEvent);
      }
    });
  }

  return {
    provider,

    isAvailable(placement: string, kind: AdKind): boolean {
      if (disposed) return false;
      const api = resolveHostApi();
      if (!api) return false;
      const adUnitId = resolveUnitId(placement, kind);
      if (!adUnitId) return false;
      if (kind === 'rewarded' && typeof api.createRewardedVideoAd !== 'function') return false;
      if (kind === 'interstitial' && typeof api.createInterstitialAd !== 'function') return false;
      if (kind === 'banner' && typeof api.createBannerAd !== 'function') return false;
      return !isUnitCoolingDown(kind, adUnitId);
    },

    showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runFullscreen('rewarded', placement, ctx);
    },

    showInterstitial(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runFullscreen('interstitial', placement, ctx);
    },

    async showBanner(placement: string, bannerOptions?: BannerOptions): Promise<AdResult> {
      if (disposed) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_DISPOSED' };
      }
      const api = resolveHostApi();
      if (!api || typeof api.createBannerAd !== 'function') {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'OPENPAAS_API_UNAVAILABLE' };
      }
      const adUnitId = resolveUnitId(placement, 'banner');
      if (!adUnitId) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'OPENPAAS_UNIT_NOT_CONFIGURED' };
      }
      if (isUnitCoolingDown('banner', adUnitId)) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'OPENPAAS_COOLDOWN' };
      }

      const previous = activeBanners.get(placement);
      if (previous) {
        activeBanners.delete(placement);
        destroyBannerRecord(previous);
      }

      // OpenPaaS Banner style uses logical pixels (dp/pt) from `sud.getContainerInfo()`.
      const { width: containerWidth, height: containerHeight } = resolveBannerContainerSize(api, globalScope);
      const requestedWidth = typeof bannerOptions?.width === 'number' && Number.isFinite(bannerOptions.width) && bannerOptions.width > 0
        ? bannerOptions.width
        : containerWidth;
      const width = Math.max(1, Math.min(requestedWidth, containerWidth));
      const height = 60;
      const left = Math.max(0, Math.floor((containerWidth - width) / 2));
      const top = bannerOptions?.position === 'top' ? 0 : Math.max(0, Math.floor(containerHeight - height));

      lastLoadAt.set(unitKey('banner', adUnitId), now());

      let instance: OpenPaaSBannerAd;
      try {
        instance = api.createBannerAd({
          adUnitId,
          style: { left, top, width, height },
        });
        if (!instance || typeof instance !== 'object') {
          throw new Error('OpenPaaS host returned invalid banner ad instance');
        }
      } catch (err) {
        const classified = classifyOpenPaaSError(err);
        reportDiagnostic(placement, 'banner', adUnitId, classified.errCode, classified.errMsg);
        if (classified.shouldCooldown) markCooldown('banner', adUnitId);
        return toErrorResult(classified);
      }

      const record: ActiveBannerRecord = { adUnitId, instance, destroyed: false, postShowErrors: new Map() };
      activeBanners.set(placement, record);

      let cycleErrorReported = false;
      let capturedCycleError: unknown;
      let hasCapturedCycleError = false;

      const failBanner = (err: unknown, codeOverride?: string): AdResult => {
        // Clear cancelLoad before destroying so failure codes are not shadowed by OPENPAAS_BANNER_DISMISSED.
        record.cancelLoad = undefined;
        if (activeBanners.get(placement) === record) {
          activeBanners.delete(placement);
        }
        destroyBannerRecord(record);
        if (codeOverride) {
          return { ok: false, rewarded: false, status: 'error', provider, code: codeOverride };
        }
        // Prefer an `onError` payload with an explicit numeric errCode when `show()` rejects generically.
        const effectiveErr = readErrInfo(err).errCode === undefined && hasCapturedCycleError
          ? capturedCycleError
          : err;
        const classified = classifyOpenPaaSError(effectiveErr);
        if (!cycleErrorReported) {
          cycleErrorReported = true;
          reportDiagnostic(placement, 'banner', adUnitId, classified.errCode, classified.errMsg);
          if (classified.shouldCooldown) markCooldown('banner', adUnitId);
        }
        return toErrorResult(classified);
      };

      const hasOnLoad = typeof instance.onLoad === 'function';
      // Per SUD OpenPaaS docs, wait for `onLoad` before calling `show()` when `onLoad` is exposed.
      // Both `onLoad` and direct-`show()` paths share the same timeout, cancellation, and error guards.
      return new Promise<AdResult>((resolve) => {
        let settled = false;
        let showQueued = false;

        const isCancelled = () => settled || record.destroyed || activeBanners.get(placement) !== record;

        const finish = (res: AdResult) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          record.cancelLoad = undefined;
          activeCleanups.delete(disposeBannerWait);
          if (record.onLoadHandler) {
            try { instance.offLoad?.(record.onLoadHandler); } catch { /* ignore */ }
            record.onLoadHandler = undefined;
          }
          resolve(res);
        };
        const finishWithFailure = (err: unknown, codeOverride?: string) => {
          if (settled) return;
          finish(failBanner(err, codeOverride));
        };
        const finishWithShowRejection = (err: unknown) => {
          if (settled) return;
          // If show() rejects without a numeric errCode, yield one microtask so a companion
          // onError({ errCode }) queued in the same turn can supply the native code first.
          if (readErrInfo(err).errCode === undefined && !hasCapturedCycleError) {
            void Promise.resolve().then(() => {
              if (!settled) finish(failBanner(err));
            });
            return;
          }
          finishWithFailure(err);
        };
        const disposeBannerWait = () => {
          finish({ ok: false, rewarded: false, status: 'unavailable', provider, code: 'OPENPAAS_BANNER_DISMISSED' });
        };
        const invokeShowOnce = () => {
          if (showQueued) return;
          if (isCancelled()) {
            if (!settled) disposeBannerWait();
            return;
          }
          showQueued = true;
          let skipped = false;
          Promise.resolve()
            .then(() => {
              // Recheck after the microtask in case hideBanner(), replacement, or dispose() ran.
              if (isCancelled()) {
                skipped = true;
                return undefined;
              }
              return instance.show();
            })
            .then(
              () => {
                if (skipped || settled) return;
                if (record.destroyed || activeBanners.get(placement) !== record) {
                  disposeBannerWait();
                  return;
                }
                if (hasCapturedCycleError) {
                  finishWithFailure(capturedCycleError);
                  return;
                }
                finish({ ok: true, rewarded: false, status: 'completed', provider });
              },
              (err: unknown) => {
                if (skipped) return;
                finishWithShowRejection(err);
              },
            );
        };
        const onErrorHandler = (err?: OpenPaaSErrorEvent) => {
          if (record.destroyed || activeBanners.get(placement) !== record) return;
          if (!settled) {
            if (!hasCapturedCycleError) {
              capturedCycleError = err;
              hasCapturedCycleError = true;
            }
            finishWithFailure(err);
            return;
          }
          reportPostShowBannerError(placement, record, err);
        };
        const timer = setTimeout(() => {
          finishWithFailure(null, 'OPENPAAS_BANNER_TIMEOUT');
        }, BANNER_LOAD_TIMEOUT_MS);
        (timer as unknown as { unref?: () => void }).unref?.();

        record.cancelLoad = disposeBannerWait;
        record.onErrorHandler = onErrorHandler;
        activeCleanups.add(disposeBannerWait);
        try {
          instance.onError?.(onErrorHandler);
          if (hasOnLoad) {
            const onLoadHandler = () => {
              invokeShowOnce();
            };
            record.onLoadHandler = onLoadHandler;
            instance.onLoad?.(onLoadHandler);
          } else {
            invokeShowOnce();
          }
        } catch (err) {
          finishWithFailure(err);
        }
      });
    },

    hideBanner(placement?: string): void {
      if (placement) {
        const record = activeBanners.get(placement);
        if (!record) return;
        activeBanners.delete(placement);
        destroyBannerRecord(record);
        return;
      }
      for (const [key, record] of [...activeBanners.entries()]) {
        activeBanners.delete(key);
        destroyBannerRecord(record);
      }
    },

    dispose(): void {
      disposed = true;
      for (const cleanup of [...activeCleanups]) {
        cleanup();
      }
      activeCleanups.clear();
      for (const [key, record] of [...activeBanners.entries()]) {
        activeBanners.delete(key);
        destroyBannerRecord(record);
      }
      lastLoadAt.clear();
      cooldownUntil.clear();
    },
  };
}
