import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { confirmLeave, connectShell, shellFetch } from '@opendesignai/shell-sdk';
import type { MountContext, MountHandle, SessionAccount } from '@opendesignai/contracts';
import type { WorkbenchFrameElement, WorkbenchHost, WorkbenchSnapshot } from '../src/platform/hosted-runtime';
import { insideProduct, shellHref, workbenchPrefixes } from './paths';

declare const __OD_FRAME_REVISION__: string;
declare const __OD_SHELL_API_PREFIX__: string | undefined;
declare const __OD_SHELL_ASSET_PREFIX__: string | undefined;
const FRAME_REVISION = typeof __OD_FRAME_REVISION__ === 'string' ? __OD_FRAME_REVISION__ : 'development';

const TOKEN_NAMES = ['--od-font-sans', '--od-font-mono', '--od-color-accent', '--od-color-surface', '--od-color-text'];

export async function mount(el: HTMLElement, ctx: MountContext): Promise<MountHandle> {
  const sdk = await connectShell(ctx.bridge);
  const { apiPrefix, assetPrefix: assetBase } = workbenchPrefixes(
    ctx.basePath,
    typeof __OD_SHELL_API_PREFIX__ === 'string' ? __OD_SHELL_API_PREFIX__ : undefined,
    typeof __OD_SHELL_ASSET_PREFIX__ === 'string' ? __OD_SHELL_ASSET_PREFIX__ : undefined,
  );
  const assetPrefix = assetBase + FRAME_REVISION + '/';
  let active = true;
  const lifetime = new AbortController();
  let account: SessionAccount = { state: 'unavailable' };
  let locale = ctx.locale;
  let href = insideProduct(ctx.basePath, location.href) ?? '/';
  let leaveGuard: (() => Promise<boolean>) | null = null;
  let routeSequence = 0;
  let allowedRoute: string | undefined;
  let pendingNavigation: { target: string; finish(ok: boolean): void } | undefined;
  const storageWrites = new Map<'local' | 'session', Promise<void>>();

  const listeners = new Set<(snapshot: WorkbenchSnapshot) => void>();
  const snapshot = (): WorkbenchSnapshot => {
    const style = getComputedStyle(el);
    return {
      href, locale, account,
      tokens: Object.fromEntries(TOKEN_NAMES.map(name => [name, style.getPropertyValue(name).trim()])),
    };
  };
  const publish = () => {
    if (active) for (const listener of listeners) listener(snapshot());
  };
  const routeChanged = () => {
    const next = insideProduct(ctx.basePath, location.href);
    if (next === null) return;
    if (next === href) { routeSequence++; return; }
    const sequence = ++routeSequence;
    const allowed = allowedRoute === next || allowedRoute === '*';
    allowedRoute = undefined;
    const commit = () => {
      if (!active || sequence !== routeSequence) return;
      href = next;
      publish();
      const pending = pendingNavigation;
      if (pending) pending.finish(pending.target === '*' || pending.target === next);
    };
    if (!leaveGuard || allowed) { commit(); return; }
    void leaveGuard().then(ok => {
      if (!active || sequence !== routeSequence) return;
      if (ok) commit();
      else void sdk.chrome.navigate({ to: shellHref(ctx.basePath, href), replace: true });
    }).catch(() => {
      if (active && sequence === routeSequence) void sdk.chrome.navigate({ to: shellHref(ctx.basePath, href), replace: true });
    });
  };
  // chrome.navigate acknowledges the request; it is not a commit receipt.
  // Keep existing router onCommit callbacks tied to the shell's actual URL.
  function waitForRoute(action: () => Promise<{ ok: boolean }>, target: string): Promise<boolean> {
    pendingNavigation?.finish(false);
    allowedRoute = target;
    return new Promise(resolve => {
      const timer = window.setTimeout(() => finish(false), 5000);
      const finish = (ok: boolean) => {
        window.clearTimeout(timer);
        if (pendingNavigation?.finish === finish) {
          pendingNavigation = undefined;
          allowedRoute = undefined;
        }
        resolve(ok);
      };
      pendingNavigation = { target, finish };
      void action().then(result => {
        if (!result.ok) finish(false);
        else routeChanged();
      }).catch(() => finish(false));
    });
  }
  let accountChanged = false;
  const unsubscribers = [
    sdk.session.on('accountChanged', next => { accountChanged = true; account = next; publish(); }),
    sdk.i18n.on('localeChanged', next => { locale = next.locale; publish(); }),
  ];
  // Subscribe before the initial read: a concurrent accountChanged wins.
  void sdk.session.getAccount().then(result => {
    if (active && result.ok && !accountChanged) { account = result.data; publish(); }
  });
  unsubscribers.push(sdk.chrome.on('leaveRequested', async ({ requestId }) => {
    if (leaveGuard && await leaveGuard().catch(() => false) && active) {
      if (requestId) await confirmLeave(sdk, requestId);
      else await sdk.chrome.setLeaveGuard({ id: 'workbench', guard: null });
    }
  }));
  window.addEventListener('popstate', routeChanged);
  const theme = new MutationObserver(publish);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  let frame!: WorkbenchFrameElement;
  const root = createRoot(el);
  // The child is the trusted, independently built product document, not a
  // user artifact. Frame isolation is for lifecycle/CSS/React, not a trust boundary.
  const connectWorkbench: NonNullable<WorkbenchFrameElement['connectWorkbench']> = child => {
    if (!active || child !== frame.contentWindow) throw new Error('OpenDesign mount is no longer active');
    const host: WorkbenchHost = {
      apiPrefix, assetPrefix, snapshot,
      subscribe(listener) {
        if (!active) return () => undefined;
        listeners.add(listener);
        listener(snapshot());
        return () => listeners.delete(listener);
      },
      async navigate(path, replace) {
        if (!active) return false;
        if (href === path) return true;
        return waitForRoute(() => sdk.chrome.navigate({ to: shellHref(ctx.basePath, path), replace }), path);
      },
      async back(fallback) {
        if (!active) return false;
        return waitForRoute(() => sdk.chrome.back({ fallback: shellHref(ctx.basePath, fallback) }), '*');
      },
      setLeaveGuard(guard) {
        if (!active) return;
        leaveGuard = guard;
        void sdk.chrome.setLeaveGuard({ id: 'workbench', guard: guard ? { message: 'OpenDesign has pending edits.' } : null });
      },
      async fetch(input, init) {
        if (!active) throw new DOMException('OpenDesign unmounted', 'AbortError');
        const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.origin);
        if (url.origin !== location.origin || !url.pathname.startsWith(apiPrefix + '/')) {
          throw new TypeError('OpenDesign SDK fetch requires a product API URL');
        }
        const signal = init?.signal ? AbortSignal.any([lifetime.signal, init.signal]) : lifetime.signal;
        const response = await (sdk.fetch ?? shellFetch)(input, { ...init, signal });
        // A local daemon's Vela/API credentials are independent of shell
        // identity. Report failures only for a service explicitly configured
        // to share the platform session authority.
        if (active && ctx.env.features.platformSession && response.status === 401) {
          void sdk.session.reportAuthFailure({ status: 401, returnTo: shellHref(ctx.basePath, href) });
        }
        return response;
      },
      track(event, properties) { if (active) void sdk.tracking.track({ event, properties }); },
      setLocale(next) { if (active) void sdk.i18n.setLocale({ locale: next }); },
      openSettings() { if (active) void sdk.chrome.openSettings({ section: 'account', source: 'design' }); },
      signIn() { if (active) void sdk.chrome.requestSignIn({ returnTo: shellHref(ctx.basePath, href) }); },
      storage: {
        async read(area) {
          if (!active) return null;
          const result = await sdk.storage.get({ key: 'workbench-state', area });
          return result.ok ? result.data.value : null;
        },
        async write(area, value) {
          if (!active) return;
          const pending = (storageWrites.get(area) ?? Promise.resolve()).then(async () => {
            await sdk.storage.set({ key: 'workbench-state', area, value });
          });
          storageWrites.set(area, pending);
          await pending;
        },
      },
    };
    return host;
  };
  await new Promise<void>(resolve => {
    root.render(createElement('iframe', {
      title: 'OpenDesign workbench',
      style: { display: 'block', border: 0, width: '100%', height: '100%', minHeight: 0, flex: 1 },
      ref: (node: HTMLIFrameElement | null) => {
        if (!node) return;
        frame = node as WorkbenchFrameElement;
        frame.connectWorkbench = connectWorkbench;
        // Set the URL only after the mount-scoped handshake is installed.
        frame.src = assetPrefix + 'index.html';
        resolve();
      },
    }));
  });
  return {
    async unmount() {
      if (!active) return;
      active = false;
      lifetime.abort();
      pendingNavigation?.finish(false);
      routeSequence++;
      if (leaveGuard) void sdk.chrome.setLeaveGuard({ id: 'workbench', guard: null });
      leaveGuard = null;
      delete frame.connectWorkbench;
      root.unmount();
      window.removeEventListener('popstate', routeChanged);
      theme.disconnect();
      for (const unsubscribe of unsubscribers) unsubscribe();
      listeners.clear();
      await Promise.allSettled(storageWrites.values());
    },
  };
}
