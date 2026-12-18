import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { connectShell, shellFetch } from '@opendesignai/shell-sdk';
import type { MountContext, MountHandle, SessionAccount } from '@opendesignai/contracts';
import type { WorkbenchFrameElement, WorkbenchHost, WorkbenchSnapshot } from '../src/platform/hosted-runtime';
import { parseCompanionCommand, type CompanionCommand } from '../src/platform/design-companion';
import { shellHref, workbenchPrefixes } from './paths';
import { createWorkbenchNavigation } from './navigation';

declare const __OD_FRAME_REVISION__: string;
declare const __OD_SHELL_API_PREFIX__: string | undefined;
declare const __OD_SHELL_ASSET_PREFIX__: string | undefined;
const FRAME_REVISION = typeof __OD_FRAME_REVISION__ === 'string' ? __OD_FRAME_REVISION__ : 'development';
const TOKEN_NAMES = ['--od-font-sans', '--od-font-mono', '--od-color-accent', '--od-color-surface', '--od-color-text'];

function sessionIdentity(account: SessionAccount): string | null {
  return account.state === 'signed-in' && account.user?.id
    ? JSON.stringify([account.user.id, account.workspace?.id ?? null, account.workspace?.role ?? null])
    : null;
}

async function storageKey(identity: string): Promise<string> {
  if (identity === 'local') return 'workbench-state';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return 'workbench-state:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function mount(el: HTMLElement, ctx: MountContext): Promise<MountHandle> {
  const sdk = await connectShell(ctx.bridge);
  const { apiPrefix, assetPrefix: assetBase } = workbenchPrefixes(
    ctx.basePath,
    typeof __OD_SHELL_API_PREFIX__ === 'string' ? __OD_SHELL_API_PREFIX__ : undefined,
    typeof __OD_SHELL_ASSET_PREFIX__ === 'string' ? __OD_SHELL_ASSET_PREFIX__ : undefined,
  );
  const assetPrefix = assetBase + FRAME_REVISION + '/';
  const sharedSession = ctx.env.features.platformSession === true;
  const root = createRoot(el);
  let active = true;
  let account: SessionAccount = { state: 'unavailable' };
  let locale = ctx.locale;
  let locales = [ctx.locale];
  let frame: WorkbenchFrameElement | null = null;
  let generation = 0;
  let identity: string | null = sharedSession ? null : 'local';
  let lifetime: AbortController | null = null;
  const storageWrites = new Map<string, Promise<void>>();
  const listeners = new Set<(snapshot: WorkbenchSnapshot) => void>();
  const snapshot = (): WorkbenchSnapshot => {
    const style = getComputedStyle(el);
    return {
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      href: navigation.href(), locale, locales, account: { state: account.state },
      tokens: Object.fromEntries(TOKEN_NAMES.map(name => [name, style.getPropertyValue(name).trim()])),
    };
  };
  const publish = () => {
    if (active) for (const listener of listeners) listener(snapshot());
  };
  const navigation = createWorkbenchNavigation(sdk, ctx.basePath, publish);
  function signIn() {
    if (active) void sdk.chrome.requestSignIn({ returnTo: shellHref(ctx.basePath, navigation.href()) });
  }

  // Each frame has its own revocable lifetime and storage partition. The
  // local daemon mode deliberately retains its legacy local preferences;
  // shared-session mode must never reuse state across users/workspaces.
  let resetLayout: (() => void) | undefined;
  let resetContext: (() => void) | undefined;
  let detachCommandListener: (() => void) | undefined;
  const commandListeners = new Set<(command: CompanionCommand) => void>();
  function revokeFrame() {
    const layoutReset = resetLayout;
    const contextReset = resetContext;
    resetLayout = undefined;
    resetContext = undefined;
    detachCommandListener?.();
    detachCommandListener = undefined;
    commandListeners.clear();
    generation++;
    lifetime?.abort();
    lifetime = null;
    if (frame) delete frame.connectWorkbench;
    frame = null;
    listeners.clear();
    navigation.revoke();
    // Emit teardown resets only after invalidating listeners so synchronous host callbacks cannot re-enter the revoked frame.
    layoutReset?.();
    contextReset?.();
  }

  function renderWorkbench(onRendered?: () => void) {
    const ticket = generation;
    const boundIdentity = identity;
    if (!boundIdentity) {
      root.render(createElement('div', {
        ref: (node: HTMLDivElement | null) => { if (node) onRendered?.(); },
        role: 'status',
        style: { padding: 24 },
      },
      account.state === 'unavailable' ? 'OpenDesign platform session unavailable.' : 'Sign in to open OpenDesign.',
      createElement('button', { type: 'button', onClick: signIn }, 'Sign in')));
      return;
    }
    const connectionLifetime = new AbortController();
    lifetime = connectionLifetime;
    const valid = () => active && ticket === generation && !connectionLifetime.signal.aborted;
    let keyPromise: Promise<string> | undefined;
    const key = () => keyPromise ??= storageKey(boundIdentity);
    root.render(createElement('iframe', {
      key: ticket,
      title: 'OpenDesign workbench',
      style: { display: 'block', border: 0, width: '100%', height: '100%', minHeight: 0, flex: 1 },
      ref: (node: HTMLIFrameElement | null) => {
        if (!node || !valid()) return;
        const mountedFrame = node as WorkbenchFrameElement;
        frame = mountedFrame;
        let connected = false;
        // The independently built product document is trusted; this is a
        // lifecycle/CSS boundary, not a sandbox for generated/user content.
        mountedFrame.connectWorkbench = child => {
          if (!valid() || connected || child !== mountedFrame.contentWindow) {
            throw new Error('OpenDesign mount is no longer active');
          }
          if (child.location.href !== 'about:blank' && child.location.pathname !== assetPrefix + 'index.html') {
            throw new Error('Unexpected OpenDesign workbench document');
          }
          connected = true;
          delete mountedFrame.connectWorkbench;
          const onCommand = (event: Event) => {
            if (!valid() || event.target !== el || !(event instanceof CustomEvent)) return;
            const command = parseCompanionCommand(event.detail);
            if (!command) return;
            for (const listener of [...commandListeners]) listener(command);
          };
          el.addEventListener('od:design-companion-command', onCommand);
          detachCommandListener = () => el.removeEventListener('od:design-companion-command', onCommand);
          const host: WorkbenchHost = {
            apiPrefix, assetPrefix,
            get embedded() {
              return ctx.env.features.embedded === true
                || new URL(navigation.href(), location.origin).searchParams.get('embedded') === '1';
            },
            onCompanionEvent(detail) {
              if (!valid()) return false;
              // Landing prompts and active-project context can relay before the editor is embedded.
              if (!host.embedded && detail.type !== 'prompt' && detail.type !== 'context'
                && (detail.type !== 'layout' || detail.fullscreen || detail.collapseNavigation)) return false;
              // Only the mount owner can acknowledge receipt via preventDefault.
              const emit = (data: typeof detail) => !el.dispatchEvent(new CustomEvent('od:design-companion', {
                detail: data, cancelable: true,
              }));
              if (detail.type === 'layout') {
                resetLayout = detail.collapseNavigation || detail.fullscreen
                  ? () => emit({ type: 'layout', fullscreen: false, collapseNavigation: false }) : undefined;
              } else if (detail.type === 'context') {
                resetContext = detail.project
                  ? () => emit({ type: 'context', project: null }) : undefined;
              }
              return emit(detail);
            },
            subscribeCompanionCommand(listener) {
              if (!valid()) return () => undefined;
              commandListeners.add(listener);
              return () => { commandListeners.delete(listener); };
            },
            snapshot() {
              if (!valid()) throw new Error('OpenDesign mount is no longer active');
              return snapshot();
            },
            subscribe(listener) {
              if (!valid()) return () => undefined;
              listeners.add(listener);
              listener(snapshot());
              return () => listeners.delete(listener);
            },
            navigate(path, replace) {
              let target = path;
              if (host.embedded) {
                const parsed = new URL(target, 'https://workbench.invalid');
                if (parsed.searchParams.get('embedded') !== '1') {
                  parsed.searchParams.set('embedded', '1');
                  target = parsed.pathname + parsed.search + parsed.hash;
                }
              }
              return navigation.navigate(target, replace, valid);
            },
            back(fallback) { return navigation.back(fallback, valid); },
            setLeaveGuard(guard) { if (valid()) navigation.setGuard(guard); },
            async fetch(input, init) {
              if (!valid()) throw new DOMException('OpenDesign unmounted', 'AbortError');
              const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.origin);
              if (url.origin !== location.origin || !url.pathname.startsWith(apiPrefix + '/')) {
                throw new TypeError('OpenDesign SDK fetch requires a product API URL');
              }
              const signal = init?.signal
                ? AbortSignal.any([connectionLifetime.signal, init.signal])
                : connectionLifetime.signal;
              const response = await (sdk.fetch ?? shellFetch)(input, { ...init, signal });
              if (valid() && sharedSession && response.status === 401) {
                void sdk.session.reportAuthFailure({ status: 401, returnTo: shellHref(ctx.basePath, navigation.href()) });
              }
              if (!valid()) throw new DOMException('OpenDesign session changed', 'AbortError');
              return response;
            },
            track(event, properties) { if (valid()) void sdk.tracking.track({ event, properties }); },
            setLocale(next) {
              if (!valid()) return;
              const requested = next === 'es-ES' ? 'es' : next;
              if (locales.includes(requested)) void sdk.i18n.setLocale({ locale: requested });
            },
            openSettings() { if (valid()) void sdk.chrome.openSettings({ section: 'account', source: 'design' }); },
            signIn() { if (valid()) signIn(); },
            storage: {
              async read(area) {
                if (!valid()) return null;
                const name = await key();
                if (!valid()) return null;
                const result = await sdk.storage.get({ key: name, area });
                return valid() && result.ok ? result.data.value : null;
              },
              async write(area, value) {
                if (!valid()) return;
                // Capture the old account partition at call time. Revocation
                // prevents new writes, but already queued writes may finish
                // against their original identity, never the next account.
                const partition = area + ':' + boundIdentity;
                const pending = (storageWrites.get(partition) ?? Promise.resolve()).then(async () => {
                  await sdk.storage.set({ key: await key(), area, value });
                }).catch(() => undefined);
                storageWrites.set(partition, pending);
                await pending;
              },
            },
          };
          return host;
        };
        mountedFrame.src = assetPrefix + 'index.html';
        onRendered?.();
      },
    }));
  }

  let initialRendered: (() => void) | undefined;
  const ready = new Promise<void>(resolve => { initialRendered = resolve; });
  function updateAccount(next: SessionAccount) {
    if (!active) return;
    account = next;
    const nextIdentity = sharedSession ? sessionIdentity(account) : 'local';
    if (identity !== nextIdentity) {
      revokeFrame();
      identity = nextIdentity;
      renderWorkbench(initialRendered);
    } else if (!identity) {
      renderWorkbench(initialRendered);
    } else publish();
  }
  let accountChanged = false;
  const unsubscribers = [
    sdk.session.on('accountChanged', next => { accountChanged = true; updateAccount(next); }),
    sdk.i18n.on('localeChanged', next => { locale = next.locale; publish(); }),
  ];
  void sdk.session.getAccount().then(result => {
    if (active && result.ok && !accountChanged) updateAccount(result.data);
  });
  void sdk.i18n.listLocales().then(result => {
    if (active && result.ok && result.data.locales.length) {
      locales = result.data.locales.map(item => item.code);
      publish();
    }
  });
  const theme = new MutationObserver(publish);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  renderWorkbench(initialRendered);
  await ready;
  initialRendered = undefined;

  return {
    async unmount() {
      if (!active) return;
      active = false;
      revokeFrame();
      navigation.dispose();
      root.unmount();
      theme.disconnect();
      for (const unsubscribe of unsubscribers) unsubscribe();
      await Promise.allSettled(storageWrites.values());
    },
  };
}
