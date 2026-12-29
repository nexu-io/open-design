import { useEffect } from 'react';
import { canShowAuthForm } from '../../../packages/observability/auth-privacy';
import { prepareClarityTransport } from './clarityTransport';
import { studioPathname } from '../utils/publicBase';
import {
  parseClarityProjectId,
  readTrackingRuntimeConfigFromDocument,
} from '../../../shared/tracking-runtime-config.ts';

type ClarityFn = ((...args: unknown[]) => void) & { q?: unknown[] };

export interface ExploreClarityMeta {
  readonly locale?: string;
  readonly pathname?: string;
}

export interface ExploreClarityEnv {
  readonly window: Window & Pick<typeof window, 'XMLHttpRequest'> & {
    clarity?: ClarityFn;
    __OPENMOTION_DESKTOP__?: unknown;
    doNotTrack?: string | null;
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  readonly document: Document;
  readonly navigator: Navigator & { globalPrivacyControl?: boolean };
  readonly isTestMode?: boolean;
  readonly getProjectId?: () => string | null;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const CLARITY_SCRIPT_DATA_ATTR = 'data-openmotion-clarity';

function isVitestOrTestMode(): boolean {
  const env = (import.meta as { env?: { MODE?: string; VITEST?: unknown } }).env;
  return env?.MODE === 'test' || Boolean(env?.VITEST);
}

function canRecord(win: ExploreClarityEnv['window'], nav: ExploreClarityEnv['navigator']): boolean {
  try {
    const { protocol, hostname } = win.location;
    return (protocol === 'https:' || protocol === 'http:') &&
      !LOOPBACK_HOSTS.has(hostname.toLowerCase()) &&
      nav.doNotTrack !== '1' && win.doNotTrack !== '1' && nav.globalPrivacyControl !== true;
  } catch {
    console.warn('[Clarity] recording eligibility unavailable');
    return false;
  }
}

function recorderCommand(win: ExploreClarityEnv['window'], action: 'stop' | 'pause'): boolean {
  try {
    if (typeof win.clarity === 'function') {
      win.clarity(action);
      return true;
    }
  } catch {
    console.warn(`[Clarity] ${action} failed`);
    return false;
  }
  console.warn('[Clarity] recorder unavailable');
  return false;
}

function stopRecorder(win: ExploreClarityEnv['window'], guardRestart: boolean): boolean {
  const current = win.clarity;
  if (!recorderCommand(win, 'stop')) {
    // Pause alone does not confirm a stop. Retry before allowing embedded inputs.
    recorderCommand(win, 'pause');
    if (!recorderCommand(win, 'stop')) return false;
  }
  // The SDK installs a new queue on stop. A pending SPA restart drains it.
  return !guardRestart || win.clarity === current || recorderCommand(win, 'stop');
}

function readRuntimeClarityProjectId(doc: Document): string | null {
  const config = readTrackingRuntimeConfigFromDocument(doc);
  return parseClarityProjectId(config?.clarityProjectId);
}

export interface ExploreClarityController {
  sync(active: boolean, meta?: ExploreClarityMeta): void;
  stopForSignIn(): boolean;
  dispose(): void;
  getState(): { readonly started: boolean; readonly stopped: boolean; readonly scheduled: boolean };
}

/**
 * Plan A Explore-only Microsoft Clarity controller:
 * - Fail-closed when `PUBLIC_CLARITY_PROJECT_ID` is unset/invalid, on Electron desktop,
 *   loopback/non-web origins, test mode, or when DNT/GPC is active.
 * - Defers remote script injection until `window` `load` + `requestIdleCallback`
 *   (or bounded fallback timeout) so Explore LCP/CLS budgets are unaffected.
 * - Configures Consent v2 with `ad_Storage: 'denied'` and `analytics_Storage: 'granted'`.
 * - Immediately cancels pending loads or calls `window.clarity('stop')` upon leaving
 *   Explore (entering Studio, Settings, Templates, etc.) and never restarts in the same
 *   SPA lifecycle to keep Studio free of MutationObserver overhead and privacy exposure.
 */
export function createExploreClarityController(
  overrides?: Partial<ExploreClarityEnv>,
): ExploreClarityController {
  let started = false;
  let stopped = false;
  let hasEnteredExplore = false;
  let lockUploads: (() => void) | null = null;
  let sealed: boolean | undefined;
  let bootstrap: ClarityFn | undefined;
  let tag: HTMLScriptElement | undefined;
  let cancelPending: (() => void) | null = null;
  let lastTagKey = '';

  const resolveEnv = (): ExploreClarityEnv | null => {
    const win =
      overrides?.window ??
      (typeof window !== 'undefined' ? (window as ExploreClarityEnv['window']) : null);
    const doc =
      overrides?.document ?? (typeof document !== 'undefined' ? document : null);
    const nav =
      overrides?.navigator ??
      (typeof navigator !== 'undefined' ? (navigator as ExploreClarityEnv['navigator']) : null);
    if (!win || !doc || !nav) return null;
    return {
      window: win,
      document: doc,
      navigator: nav,
      isTestMode: overrides?.isTestMode ?? isVitestOrTestMode(),
      getProjectId: overrides?.getProjectId ?? (() => readRuntimeClarityProjectId(doc)),
    };
  };

  const clearPendingSchedule = () => {
    if (cancelPending) {
      cancelPending();
      cancelPending = null;
    }
  };

  const applyTags = (win: ExploreClarityEnv['window'], meta?: ExploreClarityMeta) => {
    const clarity = win.clarity;
    if (typeof clarity !== 'function') return;
    const locale = meta?.locale?.trim() || '';
    const pathname = meta?.pathname?.trim() || '';
    const key = `${locale}|${pathname}`;
    if (key === lastTagKey) return;
    lastTagKey = key;
    clarity('set', 'surface', 'opengame_explore');
    if (locale) clarity('set', 'locale', locale);
    if (pathname) clarity('set', 'page_path', pathname);
  };

  const injectScript = (
    env: ExploreClarityEnv,
    projectId: string,
    meta?: ExploreClarityMeta,
  ) => {
    if (started || stopped) return;
    const win = env.window;
    const doc = env.document;
    if (canShowAuthForm(doc)) {
      lockUploads = prepareClarityTransport(win);
      if (!lockUploads) {
        stopped = true;
        return;
      }
    }
    started = true;

    if (typeof win.clarity !== 'function') {
      const queueFn: ClarityFn = function (...args: unknown[]) {
        (queueFn.q = queueFn.q || []).push(args);
      };
      bootstrap = queueFn;
      win.clarity = queueFn;
    }

    win.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });
    applyTags(win, meta);

    if (doc.querySelector(`script[${CLARITY_SCRIPT_DATA_ATTR}="1"]`)) return;
    const script = doc.createElement('script');
    tag = script;
    script.async = true;
    script.setAttribute(CLARITY_SCRIPT_DATA_ATTR, '1');
    if ('fetchPriority' in script) {
      (script as HTMLScriptElement & { fetchPriority: string }).fetchPriority = 'low';
    }
    script.src = `https://www.clarity.ms/tag/${encodeURIComponent(projectId)}`;
    const first = doc.getElementsByTagName('script')[0];
    if (first?.parentNode) first.parentNode.insertBefore(script, first);
    else if (doc.head) doc.head.appendChild(script);
  };

  const stop = (env: ExploreClarityEnv | null, forSignIn = false): boolean => {
    if (sealed !== undefined) return sealed;
    clearPendingSchedule();
    if (!forSignIn && (stopped || !hasEnteredExplore)) return true;
    stopped = true;
    if (!started) return true;
    if (!env) return false;
    const win = env.window;
    // Preserve the original route behavior on documents without embedded sign-in.
    if (!lockUploads && !forSignIn) return stopRecorder(win, false);
    // A late capability change must also protect a previously loaded tag.
    lockUploads ??= prepareClarityTransport(win);
    if (bootstrap && win.clarity === bootstrap) {
      lockUploads?.();
      // Removing a script cannot cancel execution once the browser has fetched it.
      // Discard queued calls and any late startup commands from the tag.
      tag?.remove();
      Object.defineProperty(bootstrap, 'q', { get: () => [], set: () => {} });
      sealed = Boolean(lockUploads);
      return sealed;
    }
    // Allow the synchronous final flush, then seal every later upload.
    try {
      sealed = stopRecorder(win, true) && Boolean(lockUploads);
    } finally {
      lockUploads?.();
    }
    // Clarity also registers a persistent page-cache restore listener.
    win.addEventListener('pageshow', event => {
      if (event.persisted && !stopRecorder(win, true)) sealed = false;
    });
    return sealed;
  };

  return {
    sync(active: boolean, meta?: ExploreClarityMeta) {
      const env = resolveEnv();
      if (!active) {
        stop(env);
        return;
      }

      if (!env || env.isTestMode || stopped) return;
      if ('__OPENMOTION_DESKTOP__' in env.window && env.window.__OPENMOTION_DESKTOP__) return;
      if (!canRecord(env.window, env.navigator)) return;

      const projectId = parseClarityProjectId(env.getProjectId?.());
      if (!projectId) return;

      hasEnteredExplore = true;

      if (started) {
        applyTags(env.window, meta);
        return;
      }

      if (cancelPending) return;

      let idleId: number | null = null;
      let timerId: number | null = null;
      let loadListenerAttached = false;

      const runInject = () => {
        idleId = null;
        timerId = null;
        cancelPending = null;
        injectScript(env, projectId, meta);
      };

      const scheduleIdle = () => {
        if (typeof env.window.requestIdleCallback === 'function') {
          idleId = env.window.requestIdleCallback(runInject, { timeout: 1500 });
        } else {
          timerId = env.window.setTimeout(runInject, 300);
        }
      };

      const onLoad = () => {
        loadListenerAttached = false;
        scheduleIdle();
      };

      cancelPending = () => {
        if (loadListenerAttached) {
          env.window.removeEventListener('load', onLoad);
          loadListenerAttached = false;
        }
        if (idleId !== null && typeof env.window.cancelIdleCallback === 'function') {
          env.window.cancelIdleCallback(idleId);
          idleId = null;
        }
        if (timerId !== null) {
          env.window.clearTimeout(timerId);
          timerId = null;
        }
      };

      if (env.document.readyState === 'complete') {
        scheduleIdle();
      } else {
        loadListenerAttached = true;
        env.window.addEventListener('load', onLoad, { once: true });
      }
    },

    stopForSignIn() {
      return stop(resolveEnv(), true);
    },

    dispose() {
      stop(resolveEnv());
    },

    getState() {
      return {
        started,
        stopped,
        scheduled: cancelPending !== null,
      };
    },
  };
}

let sharedController: ExploreClarityController | null = null;

function getSharedExploreClarityController(): ExploreClarityController {
  if (!sharedController) {
    sharedController = createExploreClarityController();
  }
  return sharedController;
}

export function stopExploreClarityForSignIn(): boolean {
  return getSharedExploreClarityController().stopForSignIn();
}

export function useExploreClarity(active: boolean, meta?: ExploreClarityMeta): void {
  const locale = meta?.locale;
  const pathname = meta?.pathname === undefined ? undefined : studioPathname(meta.pathname);
  useEffect(() => {
    getSharedExploreClarityController().sync(active, { locale, pathname });
  }, [active, locale, pathname]);
}
