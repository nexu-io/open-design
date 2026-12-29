/**
 * Deterministic Mock adapter for Studio local preview, Playwright, and Node automation.
 * Supports `?adsMock=rewarded|dismissed|unavailable|error|interactive`, `?adsMockDelay=<ms>`,
 * programmatic fault injection via `window.__OM_ADS_TEST__`, and an optional interactive
 * presenter hook for browser previews. Zero DOM hard dependencies.
 */
import type {
  AdAbortSignal,
  AdAdapter,
  AdAdapterContext,
  AdKind,
  AdResult,
  AdStatus,
  BannerOptions,
  LifecycleEventName,
  MockAdMode,
  MockAdsTestController,
  MockAdsTestRecord,
} from '../types.ts';

const VALID_MODES = new Set<MockAdMode>(['interactive', 'rewarded', 'dismissed', 'unavailable', 'error']);

export interface MockInteractiveRequest {
  placement: string;
  kind: AdKind;
  durationMs: number;
  signal: AdAbortSignal;
}

export type MockAdPresenter = (request: MockInteractiveRequest) => Promise<AdStatus>;

export interface MockAdAdapterOptions {
  /** Initial mock behavior mode; overrides `?adsMock=` when provided. */
  mode?: MockAdMode;
  /** Default delay in milliseconds before resolving in programmatic modes (default 0) or interactive countdown (default 3000). */
  delayMs?: number;
  /** Optional query string override (defaults to `host.location.search` if present). */
  search?: string;
  /** Optional interactive UI presenter used when `mode === 'interactive'`. */
  presenter?: MockAdPresenter;
  /** Host global where `__OM_ADS_TEST__` is attached when `installGlobalTestController !== false`. */
  host?: Record<string, unknown>;
  /** Attach `host.__OM_ADS_TEST__`. Defaults to true. */
  installGlobalTestController?: boolean;
  /** Optional clock for recorded history timestamps. Defaults to `Date.now`. */
  now?: () => number;
}

interface QueuedOverride {
  placement?: string;
  result: Partial<AdResult> & { status: AdStatus };
}

function readQueryParam(search: string, key: string): string | null {
  if (!search) return null;
  const raw = search.startsWith('?') ? search.slice(1) : search;
  if (!raw) return null;
  if (typeof URLSearchParams === 'function') {
    return new URLSearchParams(raw).get(key);
  }
  for (const part of raw.split('&')) {
    const eq = part.indexOf('=');
    const k = eq >= 0 ? part.slice(0, eq) : part;
    if (decodeURIComponent(k) === key) {
      return eq >= 0 ? decodeURIComponent(part.slice(eq + 1)) : '';
    }
  }
  return null;
}

function parseMode(raw: string | null | undefined): MockAdMode | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase() as MockAdMode;
  return VALID_MODES.has(normalized) ? normalized : null;
}

function parseDelay(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.min(10_000, Math.round(parsed));
}

function waitWithSignal(ms: number, signal: AdAbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted);
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function buildResultFromStatus(status: AdStatus, kind: AdKind, code?: string): AdResult {
  if (kind === 'rewarded') {
    if (status === 'rewarded') {
      return { ok: true, rewarded: true, status: 'rewarded', provider: 'mock' };
    }
    const resolvedCode = code ?? (status === 'unavailable' ? 'MOCK_UNAVAILABLE' : status === 'error' ? 'MOCK_ERROR' : undefined);
    return {
      ok: false,
      rewarded: false,
      status: status === 'completed' ? 'dismissed' : status,
      provider: 'mock',
      ...(resolvedCode ? { code: resolvedCode } : {}),
    };
  }
  if (status === 'completed' || status === 'rewarded') {
    return { ok: true, rewarded: false, status: 'completed', provider: 'mock' };
  }
  const resolvedCode = code ?? (status === 'unavailable' ? 'MOCK_UNAVAILABLE' : status === 'error' ? 'MOCK_ERROR' : undefined);
  return {
    ok: false,
    rewarded: false,
    status,
    provider: 'mock',
    ...(resolvedCode ? { code: resolvedCode } : {}),
  };
}

export interface MockAdAdapterHandle {
  adapter: AdAdapter;
  controller: MockAdsTestController;
}

export function createMockAdAdapter(options: MockAdAdapterOptions = {}): MockAdAdapterHandle {
  const host = options.host ?? (globalThis as Record<string, unknown>);
  const now = options.now ?? Date.now;
  const locationObj = host.location && typeof host.location === 'object'
    ? (host.location as { search?: unknown })
    : null;
  const search = typeof options.search === 'string'
    ? options.search
    : typeof locationObj?.search === 'string'
      ? locationObj.search
      : '';

  const queryMode = parseMode(readQueryParam(search, 'adsMock'));
  const queryDelay = parseDelay(readQueryParam(search, 'adsMockDelay'));
  const initialMode: MockAdMode = options.mode ?? queryMode ?? (options.presenter ? 'interactive' : 'rewarded');
  const initialDelayMs = options.delayMs ?? queryDelay ?? (initialMode === 'interactive' ? 3_000 : 0);

  let mode: MockAdMode = initialMode;
  let delayMs = initialDelayMs;
  const queue: QueuedOverride[] = [];
  const history: MockAdsTestRecord[] = [];
  const lifecycleLog: LifecycleEventName[] = [];

  const peekOverride = (placement: string): QueuedOverride | undefined => {
    return queue.find((item) => !item.placement || item.placement === placement);
  };

  const consumeOverride = (placement: string): QueuedOverride | undefined => {
    const idx = queue.findIndex((item) => !item.placement || item.placement === placement);
    if (idx < 0) return undefined;
    return queue.splice(idx, 1)[0];
  };

  const record = (placement: string, kind: AdKind, result: AdResult): AdResult => {
    history.push({ placement, kind, result, timestamp: now() });
    return result;
  };

  const runShow = async (placement: string, kind: 'rewarded' | 'interstitial', ctx: AdAdapterContext): Promise<AdResult> => {
    const queued = consumeOverride(placement);
    if (queued) {
      if (queued.result.status !== 'unavailable' && queued.result.status !== 'error') {
        ctx.notifyStart();
      }
      const completed = await waitWithSignal(delayMs, ctx.signal);
      if (!completed) {
        return record(placement, kind, { ok: false, rewarded: false, status: 'error', provider: 'mock', code: 'AD_TIMEOUT' });
      }
      const base = buildResultFromStatus(queued.result.status, kind, queued.result.code);
      const result: AdResult = {
        ...base,
        ...queued.result,
        provider: queued.result.provider ?? 'mock',
        rewarded: kind === 'rewarded' ? (queued.result.status === 'rewarded' && (queued.result.rewarded ?? true)) : false,
        ok: kind === 'rewarded'
          ? (queued.result.status === 'rewarded' && (queued.result.rewarded ?? true))
          : queued.result.status === 'completed',
      };
      return record(placement, kind, result);
    }

    if (mode === 'unavailable') {
      return record(placement, kind, buildResultFromStatus('unavailable', kind, 'MOCK_UNAVAILABLE'));
    }
    if (mode === 'error') {
      return record(placement, kind, buildResultFromStatus('error', kind, 'MOCK_ERROR'));
    }

    ctx.notifyStart();

    if (mode === 'interactive' && options.presenter) {
      const chosen = await options.presenter({
        placement,
        kind,
        durationMs: delayMs,
        signal: ctx.signal,
      });
      return record(placement, kind, buildResultFromStatus(chosen, kind));
    }

    const completed = await waitWithSignal(delayMs, ctx.signal);
    if (!completed) {
      return record(placement, kind, { ok: false, rewarded: false, status: 'error', provider: 'mock', code: 'AD_TIMEOUT' });
    }
    if (mode === 'dismissed') {
      return record(placement, kind, buildResultFromStatus('dismissed', kind));
    }
    return record(placement, kind, buildResultFromStatus(kind === 'rewarded' ? 'rewarded' : 'completed', kind));
  };

  const controller: MockAdsTestController = {
    setMode(nextMode: MockAdMode): void {
      if (VALID_MODES.has(nextMode)) {
        mode = nextMode;
      }
    },
    getMode(): MockAdMode {
      return mode;
    },
    setDelayMs(nextDelayMs: number): void {
      if (Number.isFinite(nextDelayMs) && nextDelayMs >= 0) {
        delayMs = Math.min(10_000, Math.round(nextDelayMs));
      }
    },
    setNextResult(result: Partial<AdResult> & { status: AdStatus }, placement?: string): void {
      queue.push({ placement: placement?.trim() || undefined, result: { ...result } });
    },
    clearNextResults(): void {
      queue.length = 0;
    },
    getHistory(): MockAdsTestRecord[] {
      return history.map((entry) => ({ ...entry, result: { ...entry.result } }));
    },
    getLifecycle(): LifecycleEventName[] {
      return [...lifecycleLog];
    },
    reset(): void {
      mode = initialMode;
      delayMs = initialDelayMs;
      queue.length = 0;
      history.length = 0;
      lifecycleLog.length = 0;
    },
  };

  if (options.installGlobalTestController !== false) {
    host.__OM_ADS_TEST__ = controller;
  }

  const adapter: AdAdapter = {
    provider: 'mock',
    isAvailable(placement: string): boolean {
      const next = peekOverride(placement);
      if (next) return next.result.status !== 'unavailable';
      return mode !== 'unavailable';
    },
    showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runShow(placement, 'rewarded', ctx);
    },
    showInterstitial(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runShow(placement, 'interstitial', ctx);
    },
    async showBanner(placement: string, _bannerOptions?: BannerOptions): Promise<AdResult> {
      if (mode === 'unavailable') {
        return record(placement, 'banner', { ok: false, rewarded: false, status: 'unavailable', provider: 'mock', code: 'MOCK_UNAVAILABLE' });
      }
      if (mode === 'error') {
        return record(placement, 'banner', { ok: false, rewarded: false, status: 'error', provider: 'mock', code: 'MOCK_ERROR' });
      }
      return record(placement, 'banner', { ok: true, rewarded: false, status: 'completed', provider: 'mock' });
    },
    hideBanner(): void {
      // No-op in headless mock; browser interactive presenter manages DOM cleanup when mounted.
    },
    onLifecycle(event: LifecycleEventName): void {
      lifecycleLog.push(event);
    },
    dispose(): void {
      if (options.installGlobalTestController !== false && host.__OM_ADS_TEST__ === controller) {
        delete host.__OM_ADS_TEST__;
      }
    },
  };

  return { adapter, controller };
}
