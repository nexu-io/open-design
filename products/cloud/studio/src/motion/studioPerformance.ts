import type { PageSnapshot, Plugin } from '@powerformer/tracert';
import { readPublicBase } from '../../../shared/public-base';

const routeListeners = new Set<() => void>();

export function notifyStudioRouteCommit() {
  for (const commit of routeListeners) commit();
}

// The Create index can replace itself with /agent while the initial shell mounts.
// Keep IDs local so switching projects still starts a fresh SDK performance window.
function routeKey(pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0].replace(/^\/studio(?=\/|$)/, '').replace(/\/+$/, '');
  return path === '/agent' ? '' : path;
}

// Only literals and placeholders can leave the browser, including on unknown routes.
export function performancePagePath(pathname: string): string {
  const path = routeKey(pathname)
    .replace(/^\/(?:en|zh(?:-CN)?|ja|ko|de|fr|ru|es|pt-BR|it|tr)(?=\/)/i, '')
    .replace(/^\/studios\//, '/');
  if (!path) return '/studio';
  if (/^\/game(?:\/app)?\/play\/[^/]+$/.test(path)) return '/studio/game/play/:slug';
  if (/^\/game(?:\/app)?\/editor\/[^/]+$/.test(path)) return '/studio/game/editor/:slug';
  if (/^\/game(?:\/app)?\/explore$/.test(path)) return '/studio/game/explore';
  if (/^\/design\/projects\/[^/]+$/.test(path)) return '/studio/design/projects/:projectId';
  if (/^\/editor\/[^/]+$/.test(path)) return '/studio/editor/:projectId';
  if (/^\/agent\/[^/]+$/.test(path)) return '/studio/agent/:chatId';
  const section = path.split('/')[1];
  if (/^(game|explore|agent|editor|design|motion|cinema|tv|short-drama|create|audio|sound|scenarios|apps|skills|plugins|models|model-hub|assets|brand-kit|account|settings|channels|mcp|mcp-setup|templates|html|html-explore|profile|pricing|odi|404)$/.test(section)) {
    return '/studio/' + section;
  }
  return '/studio/other';
}

type ScriptTiming = {
  sourceURL?: string;
  duration: number;
  forcedStyleAndLayoutDuration?: number;
};

function scriptPath(source: string): string | undefined {
  if (!URL.canParse?.(source, location.origin)) return;
  const url = new URL(source, location.origin);
  const base = readPublicBase();
  if (url.origin !== location.origin && url.origin !== base?.origin) return;
  const path = base && url.pathname.startsWith(base.assetPrefix + '/')
    ? url.pathname.slice(base.assetPrefix.length) : url.pathname;
  // Accept only Vite output, never user projects, signed storage paths or inline code.
  if (/^\/editor-assets\/[\w.-]{1,96}-[\w-]{8}\.js$/.test(path)) return path;
}

function observeScripts() {
  let observer: PerformanceObserver | undefined;
  let since = 0;
  const top: Array<{ path: string; duration_ms: number; forced_style_and_layout_ms: number }> = [];
  function collect(entries: PerformanceEntry[]) {
    for (const frame of entries) {
      if (frame.startTime < since) continue;
      for (const script of (frame as PerformanceEntry & { scripts?: ScriptTiming[] }).scripts ?? []) {
        if (!script.sourceURL || !Number.isFinite(script.duration) || script.duration <= 0) continue;
        const path = scriptPath(script.sourceURL);
        if (!path) continue;
        const duration = Math.round(script.duration);
        const index = top.findIndex(item => item.path === path);
        if (index >= 0 && top[index].duration_ms >= duration) continue;
        if (index >= 0) top.splice(index, 1);
        const forced = script.forcedStyleAndLayoutDuration;
        top.push({ path, duration_ms: duration, forced_style_and_layout_ms: forced && Number.isFinite(forced) ? Math.round(forced) : 0 });
        top.sort((a, b) => b.duration_ms - a.duration_ms);
        top.length = Math.min(top.length, 3);
      }
    }
  }
  try {
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame')) {
      observer = new PerformanceObserver(list => collect(list.getEntries()));
      observer.observe({ type: 'long-animation-frame', buffered: true });
    }
  } catch {
    observer?.disconnect();
    observer = undefined;
  }
  return {
    snapshot() {
      try {
        if (observer) collect(observer.takeRecords());
      } catch {
        // An incomplete observer implementation must never suppress the SDK sample.
        observer?.disconnect();
        observer = undefined;
      }
      return top.length ? { loaf_scripts: top.slice() } : {};
    },
    reset() {
      since = performance.now();
      top.length = 0;
    },
    disconnect: () => observer?.disconnect(),
  };
}

/**
 * Give only webPerformance the router lifecycle. Tracert.page() would also
 * emit page_view/page_leave and consume the explicit page tracker's SPM.
 * The SDK owns every sample, including load/final and BFCache restoration.
 */
export function studioPerformance(plugin: Plugin): Plugin {
  return {
    ...plugin,
    setup(context) {
      if (typeof window === 'undefined') return plugin.setup(context);
      let pathname = routeKey(window.location.pathname);
      let pagePath = performancePagePath(window.location.pathname);
      let beforePage: ((previous: PageSnapshot) => void) | undefined;
      let onPage: (() => void) | undefined;
      const getPageContext = () => ({ ...context.getPageContext(), path: pagePath });
      let scripts: ReturnType<typeof observeScripts> | undefined;
      const cleanup = plugin.setup({
        ...context,
        getPageContext,
        getPageMode: () => 'manual',
        onBeforePage(callback) {
          beforePage = callback;
          return () => { beforePage = undefined; };
        },
        onPage(callback) {
          onPage = callback;
          return () => { onPage = undefined; };
        },
        capture(event, props, options) {
          return context.capture(event, event === 'page_performance'
            ? { ...props, page_path: pagePath, ...scripts?.snapshot() }
            : props, options);
        },
      });
      scripts = observeScripts();
      const commit = () => {
        const next = routeKey(window.location.pathname);
        if (pathname === next) return;
        const identity = context.getIdentitySnapshot();
        if (!identity) return;
        beforePage?.({ page: getPageContext(), identity });
        scripts?.reset();
        pathname = next;
        pagePath = performancePagePath(window.location.pathname);
        onPage?.();
      };
      const restore = (event: PageTransitionEvent) => {
        if (!event.persisted) return;
        scripts?.reset();
        commit();
      };
      routeListeners.add(commit);
      window.addEventListener('pageshow', restore);
      return () => {
        routeListeners.delete(commit);
        window.removeEventListener('pageshow', restore);
        scripts?.disconnect();
        cleanup?.();
      };
    },
  };
}
