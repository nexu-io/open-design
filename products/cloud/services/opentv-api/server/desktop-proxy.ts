import type { Hono } from 'hono';
import { standaloneApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';
import http from 'node:http';
import { localStartupRead, waitForProxyOrAbort } from '../../../packages/opentv-shared/desktop-startup.ts';
import { configureCompatibleProxy } from './providers/compatible-proxy.ts';
import { installDesktopExtraCa } from './desktop-extra-ca.ts';

const keys = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY'] as const;

// Bundled Node wires both http(s) and fetch through this API. Restoring
// first also resets protocols that disappear from the next snapshot.
export function installDesktopNetwork(parent: NodeJS.Process) {
  installDesktopExtraCa();
  const { env } = parent;
  if (!parent.connected || env.OPENTV_DESKTOP_APP !== '1' || env.OPENTV_NO_SYSTEM_PROXY === '1') return;
  // A custom executable can predate this API even if Electron supports
  // it. Leave its native startup agents intact when there is no direct
  // restore point, so a later DIRECT cannot restore a stale proxy.
  if (env.OPENTV_INSTALL_ENV_PROXY === '1') {
    delete env.OPENTV_INSTALL_ENV_PROXY;
    env.NODE_USE_ENV_PROXY = '1';
  } else if (env.NODE_USE_ENV_PROXY === '1' && (env.HTTP_PROXY || env.HTTPS_PROXY)) return;
  const { setGlobalProxyFromEnv } = http as typeof http & {
    setGlobalProxyFromEnv?: (env: NodeJS.ProcessEnv) => () => void;
  };
  if (!setGlobalProxyFromEnv && env.NODE_USE_ENV_PROXY === '1') return;
  const install = () => env.NODE_USE_ENV_PROXY === '1' ? setGlobalProxyFromEnv?.(env) : undefined;
  const pending = env.OPENTV_PROXY_PENDING === '1' ? Promise.withResolvers<void>() : undefined;
  delete env.OPENTV_PROXY_PENDING;
  function apply(next: NodeJS.ProcessEnv) {
    for (const key of keys) {
      const value = next[key];
      for (const name of parent.platform === 'win32' ? [key] : [key, key.toLowerCase()]) {
        if (value === undefined) delete env[name];
        else env[name] = value;
      }
    }
  }
  const warn = () => console.warn('[opentv-sidecar] proxy installation failed');
  let restore: ReturnType<typeof install>;
  try {
    restore = install();
  } catch {
    warn();
  }
  parent.on('message', message => {
    if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'opentv:proxy') return;
    const next = message as NodeJS.ProcessEnv;
    if (!next.NO_PROXY) return;
    if (!restore || keys.some(key => env[key] !== next[key])) {
      const previous = Object.fromEntries(keys.map(key => [key, env[key]]));
      try {
        restore?.();
        apply(next);
        restore = install();
        configureCompatibleProxy(env);
      } catch {
        warn();
        apply(previous);
        try {
          restore = install();
        } catch {
          restore = undefined;
          warn();
        }
      }
    }
    pending?.resolve();
  });
  // The parent owns the deadline, which starts only after app.whenReady().
  // Repeat the handshake if the initial reply was lost on the IPC channel.
  const failed = () => console.warn('[opentv-sidecar] proxy IPC failed');
  const request = () => {
    try {
      parent.send?.({ type: 'opentv:proxy-ready' }, error => { if (error) failed(); });
    } catch {
      failed();
    }
  };
  request();
  if (pending) {
    const timer = setInterval(request, 2500).unref();
    // Independent last resort for a broken parent pipe. The normal PAC
    // deadline and retry start after Chromium is ready, in the parent.
    const deadline = setTimeout(() => {
      console.warn('[opentv-sidecar] proxy IPC timed out, using launch settings');
      pending.resolve();
    }, 30_000).unref();
    void pending.promise.then(() => { clearInterval(timer); clearTimeout(deadline); });
    return pending.promise;
  }
}

export function deferDesktopNetwork(app: Hono, initialProxy?: Promise<void>, shutdown?: () => AbortSignal) {
  // Keep static files, local Studio reads and readiness independent of PAC.
  // Queue every other API (including CLI-backed routes) before it can cache
  // a network failure or spawn a child with the wrong proxy environment.
  if (initialProxy) {
    void initialProxy.then(() => { initialProxy = undefined; });
    app.use('*', async (c, next) => {
      const path = c.req.path;
      if (initialProxy && (path.startsWith(standaloneApiPrefix + '/') || path === '/mcp')) {
        const route = path.slice(standaloneApiPrefix.length);
        const read = (c.req.method === 'GET' || c.req.method === 'HEAD') &&
          c.req.query('waitForProxy') !== '1' && (localStartupRead(route) ||
            (route === '/runtime-config' && c.req.query('wake') !== '1'));
        if (!read) {
          const { signal } = c.req.raw;
          const closing = shutdown?.();
          await waitForProxyOrAbort(initialProxy, closing ? AbortSignal.any([signal, closing]) : signal);
          // The parent stops answering PAC requests during shutdown. Local
          // preference and canvas saves can still commit without a network connection.
          if (signal.aborted) return new Response(null, { status: 499 });
          const localSave = c.req.method === 'PATCH' && route === '/settings' ||
            ['PATCH', 'PUT'].includes(c.req.method) && /^\/projects\/[^/]+(?:\/canvases\/[^/]+)?$/.test(route);
          if (closing?.aborted && !localSave) {
            return c.body(null, 503, { Connection: 'close' });
          }
        }
      }
      await next();
    });
  }
  function afterProxy(signal: AbortSignal, start: () => void) {
    if (!initialProxy) return start();
    void initialProxy.then(() => { if (!signal.aborted) start(); });
  }
  function markPending(html: string) {
    return initialProxy ? html.replace('<html ', '<html data-proxy-pending ') : html;
  }
  return { afterProxy, markPending, proxyPending: () => !!initialProxy };
}
