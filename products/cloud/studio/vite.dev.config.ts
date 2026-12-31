import { createServer } from 'node:http';
import { DESIGN_RUNNER_PATH } from '../shared/design-preview-runner.ts';
import { designPreviewRunner } from '../src/routes/design-preview-runner.ts';
import { defineConfig, mergeConfig, type Plugin, type ProxyOptions, type UserConfig } from 'vite';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http';
import studioConfig from './vite.config';
import { randomUUID } from 'node:crypto';
import { isReservedBackendPath, isSpaRoutePath } from '../shared/spa-routes.ts';
import { DEV_CALLBACK_PATH, supportsDevLogin } from './devStudioLogin.ts';
import { RuntimeEnv, runtimeEnv } from '../shared/runtime-env.ts';
import {
  DEFAULT_CLOUD_SHELL_TAGS,
  DEV_AUTH_COOKIE,
  devProxyCookies,
  applyRemoteAuthState,
  buildOpenDesignApiProxyEntries,
  extractCloudShellTags,
  markRemotePreviewOrigin,
  expiredDevSessionCookies,
  isLocalStudioRequest,
  hasCloudSessionCookie,
  devProxyAuthHeaders,
  devProxyOriginHeaders,
  normalizeExtraCookie,
  parseRemoteOrigin,
  rewriteSetCookieForLocalhost,
} from './remoteDevProxy.ts';

const SHELL_CACHE_TTL_MS = 60_000;

function serveDevLogin(res: ServerResponse, target: string, returnTo: string) {
  const nonce = randomUUID();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', `default-src 'none'; frame-ancestors 'none'; script-src 'self' 'nonce-${nonce}'; connect-src 'self'`);
  res.end(`<!doctype html><html lang="en"><head><title>Studio local sign-in</title></head>
    <body data-target="${target}" data-return-to="${encodeURIComponent(returnTo)}">
    <p>Returning to your local Studio…</p>
    <a hidden href="/__dev-auth">Sign-in failed. Open local sign-in options</a>
    <script type="module" nonce="${nonce}">
      try {
        const { runDevLogin } = await import('/devStudioLogin.ts');
        await runDevLogin();
      } catch {
        document.querySelector('p').hidden = true;
        document.querySelector('a').hidden = false;
      }
    </script></body></html>`);
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function renderDevAuthPage(targetOrigin: string, state: { hasCookie: boolean; hasToken: boolean }): string {
  const status = state.hasToken
    ? 'Bearer token active'
    : state.hasCookie
      ? 'Session cookie active'
      : 'Guest mode (no credentials configured)';
  const safeTarget = targetOrigin.replace(/[<>&"]/g, '');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Local Cloud Dev Auth</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #e6e8ec; max-width: 640px; margin: 48px auto; padding: 0 20px; line-height: 1.5; }
    code { background: #1c2028; padding: 2px 6px; border-radius: 4px; }
    label { display: block; margin-top: 16px; font-weight: 600; }
    textarea, input { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 10px; border-radius: 8px; border: 1px solid #2e3440; background: #171a21; color: #f5f7fa; font-family: ui-monospace, monospace; font-size: 13px; }
    .row { display: flex; gap: 10px; margin-top: 18px; }
    button { padding: 9px 16px; border-radius: 8px; border: 0; font-weight: 600; cursor: pointer; }
    .primary { background: #63fe13; color: #0a0c0e; }
    .secondary { background: #262b36; color: #e6e8ec; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #1d2430; font-size: 13px; margin-top: 6px; }
    a { color: #8ab4f8; }
  </style>
</head>
<body>
  <h1>Studio Local Dev Auth</h1>
  <p>Proxying local Studio HMR to <code>${safeTarget}</code></p>
  <div class="badge">Status: ${status}</div>
  <p><a href="/auth/login?returnTo=/explore">Sign in with Studio and return to the local preview</a></p>
  <form method="POST" action="/__dev-auth" autocomplete="off">
    <label for="cookie">Session Cookie (<code>om_session</code> value or full Cookie header from the target environment)</label>
    <input id="cookie" name="cookie" type="password" autocomplete="off" placeholder="om_session value" />
    <label for="token">Or Bearer Token (optional, takes precedence over cookie)</label>
    <input id="token" name="token" type="password" placeholder="pat_... / Bearer token" />
    <div class="row">
      <button class="primary" type="submit">Apply &amp; Open Studio</button>
      <button class="secondary" type="submit" name="clear" value="1">Clear &amp; Use Guest Mode</button>
    </div>
  </form>
  <p style="margin-top: 24px; font-size: 13px; color: #9aa3b2;">
    Manual overrides stay in this dev server until cleared or restarted. Do not save these credentials in your browser.
    <a href="/explore">Return to /explore</a>
  </p>
</body>
</html>`;
}

function buildOpentvDevProxies(
  backendProxy: ProxyOptions,
  opentvApiProxyOverride?: ProxyOptions,
): Record<string, ProxyOptions> {
  const opentvApiOrigin = runtimeEnv.get('devOpentvApiOrigin') || '';
  const opentvWebOrigin = runtimeEnv.get('devOpentvWebOrigin') || '';
  return {
    ...(opentvApiOrigin
      ? {
          '^/api/opentv(?:/|$)': opentvApiProxyOverride ?? {
            target: opentvApiOrigin,
            changeOrigin: true,
            ws: true,
          },
        }
      : {}),
    '^/opentv-app(?:/|$)': opentvWebOrigin ? { target: opentvWebOrigin, changeOrigin: true, ws: true } : backendProxy,
  };
}

function buildWorkflowAppsDevProxies(
  backendProxy: ProxyOptions,
  workflowAppsApiProxyOverride?: ProxyOptions,
): Record<string, ProxyOptions> {
  const apiOrigin = runtimeEnv.get('devWorkflowAppsApiOrigin') || '';
  const webOrigin = runtimeEnv.get('devWorkflowAppsWebOrigin') || '';
  return {
    ...(apiOrigin
      ? {
          '^/api/workflow-apps(?:/|$)': workflowAppsApiProxyOverride ?? {
            target: apiOrigin,
            changeOrigin: true,
          },
        }
      : {}),
    '^/workflow-apps-ui(?:/|$)': webOrigin
      ? { target: webOrigin, changeOrigin: true, ws: true }
      : apiOrigin
        ? { target: apiOrigin, changeOrigin: true }
        : backendProxy,
  };
}

function buildStudioDevProxy(
  apiPattern: string,
  backendProxy: ProxyOptions,
  options?: {
    designApiProxy?: ProxyOptions;
    opentvApiProxyOverride?: ProxyOptions;
    workflowAppsApiProxyOverride?: ProxyOptions;
  },
): Record<string, ProxyOptions> {
  return {
    ...buildOpenDesignApiProxyEntries(options?.designApiProxy),
    ...buildOpentvDevProxies(backendProxy, options?.opentvApiProxyOverride),
    ...buildWorkflowAppsDevProxies(backendProxy, options?.workflowAppsApiProxyOverride),
    [apiPattern]: backendProxy,
    '^/__hyperframes_config$': backendProxy,
    '^/connect/': backendProxy,
    '/guide-assets/': backendProxy,
    '/web/catalog/': backendProxy,
  };
}

function openmotionStudioDevBackendPlugin(): Plugin {
  let cloudProxyMode = false;
  let designPreviewOrigin = '';
  // Vite's HTML transform has no request object. Carry only the session hint
  // along the current middleware chain, never credentials or a shared flag.
  const sessionHint = new AsyncLocalStorage<boolean>();
  let targetOrigin = '';
  let runtimeCookie = runtimeEnv.get('remoteStudioCookie') || '';
  let runtimeToken = runtimeEnv.get('remoteStudioToken') || '';
  let manualOwner: string | undefined;
  const usesOverride = (req: IncomingMessage) => !manualOwner || devProxyCookies(req.headers.cookie, manualOwner).matches;
  let cachedTags: { tags: string[]; fetchedAt: number } | null = null;
  let inflightFetch: Promise<string[]> | null = null;

  const loadCloudShellTags = async (): Promise<string[]> => {
    const now = Date.now();
    if (cachedTags && now - cachedTags.fetchedAt < SHELL_CACHE_TTL_MS) {
      return cachedTags.tags;
    }
    if (inflightFetch) return inflightFetch;
    inflightFetch = (async () => {
      try {
        const res = await fetch(`${targetOrigin}/`, {
          headers: { Accept: 'text/html' },
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        const extracted = extractCloudShellTags(html);
        const tags = extracted.length > 0 ? extracted : [...DEFAULT_CLOUD_SHELL_TAGS];
        cachedTags = { tags, fetchedAt: Date.now() };
        return tags;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[dev] Could not read cloud shell <meta> from ${targetOrigin} (${msg}); using cloud-diskless defaults.`);
        return cachedTags?.tags ?? [...DEFAULT_CLOUD_SHELL_TAGS];
      } finally {
        inflightFetch = null;
      }
    })();
    return inflightFetch;
  };

  return {
    name: 'openmotion-studio-dev-backend',
    apply: 'serve',
    async configureServer(server) {
      // Cloud runners trust only deployed Studio origins. Keep local project scripts
      // on a separate loopback host with the same sandbox and parent checks.
      if (cloudProxyMode && server.httpServer) {
        const studio = server.httpServer;
        const runner = createServer(async (req, res) => {
          const address = studio.address();
          if (!address || typeof address === 'string' || req.url !== DESIGN_RUNNER_PATH ||
              'http://' + req.headers.host !== designPreviewOrigin ||
              (req.method !== 'GET' && req.method !== 'HEAD')) {
            res.writeHead(404).end();
            return;
          }
          const response = designPreviewRunner(['http://127.0.0.1:' + address.port], req.method === 'HEAD');
          res.writeHead(response.status, Object.fromEntries(response.headers));
          res.end(await response.text());
        });
        await new Promise<void>((resolve, reject) => {
          runner.once('error', reject);
          runner.listen(0, '127.0.0.1', resolve);
        });
        const address = runner.address();
        if (address && typeof address !== 'string') designPreviewOrigin = 'http://localhost:' + address.port;
        studio.once('close', () => { runner.close(); });
      }
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const { pathname, searchParams } = new URL(req.url || '/', 'http://127.0.0.1');

        // A cloud OIDC callback belongs to the cloud origin. Only full-page
        // Studio sign-ins use loopback. Leave popups, silent sync and backend
        // handoffs on their existing proxy routes.
        if (cloudProxyMode && req.method === 'GET') {
          if (pathname === DEV_CALLBACK_PATH) {
            serveDevLogin(res, targetOrigin, '/explore');
            return;
          }
          if (pathname === '/auth/login' && req.headers['sec-fetch-dest'] === 'document'
            && supportsDevLogin(searchParams)
            && (!(runtimeCookie || runtimeToken) || !usesOverride(req)) && isLocalStudioRequest(req.headers, req.socket.localPort)) {
            const dest = URL.parse(searchParams.get('returnTo') || '/explore', 'http://127.0.0.1');
            if (dest?.origin === 'http://127.0.0.1' && isSpaRoutePath(dest.pathname)) {
              serveDevLogin(res, targetOrigin, dest.pathname + dest.search + dest.hash);
              return;
            }
          }
        }

        if (cloudProxyMode && pathname === '/__dev-auth') {
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'");
          if (req.method === 'POST') {
            if (!isLocalStudioRequest(req.headers, req.socket.localPort)) {
              res.statusCode = 403;
              res.end('Local Studio origin required');
              return;
            }
            try {
              const raw = await readRequestBody(req);
              const form = new URLSearchParams(raw);
              if (form.get('clear') === '1') {
                runtimeCookie = '';
                runtimeToken = '';
                manualOwner = undefined;
                res.setHeader('Set-Cookie', [...expiredDevSessionCookies(req.headers.cookie), `${DEV_AUTH_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`]);
              } else {
                const nextCookie = form.get('cookie')?.trim() || '';
                const nextToken = form.get('token')?.trim() || '';
                const normalized = normalizeExtraCookie(nextCookie);
                runtimeCookie = normalized ?? '';
                runtimeToken = nextToken;
                manualOwner = runtimeCookie || runtimeToken ? randomUUID() : undefined;
                if (manualOwner) {
                  res.setHeader('Set-Cookie', `${DEV_AUTH_COOKIE}=${manualOwner}; Path=/; HttpOnly; SameSite=Strict`);
                }
              }
              res.statusCode = 303;
              res.setHeader('Location', '/explore');
              res.end();
              return;
            } catch (err) {
              res.statusCode = 400;
              res.end(String(err));
              return;
            }
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(renderDevAuthPage(targetOrigin, {
            hasCookie: (Boolean(runtimeCookie) && usesOverride(req)) || hasCloudSessionCookie(req.headers.cookie),
            hasToken: Boolean(runtimeToken) && usesOverride(req),
          }));
          return;
        }

        // Never allow Vite's SPA HTML fallback to swallow reserved backend or MCP endpoints.
        if (pathname === '/mcp' || pathname.startsWith('/mcp/')) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Not found' }));
          return;
        }
        if (isReservedBackendPath(pathname) && pathname.startsWith('/.well-known')) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        if (cloudProxyMode) {
          const override = Boolean(runtimeCookie || runtimeToken) && usesOverride(req);
          return sessionHint.run(override || hasCloudSessionCookie(req.headers.cookie), next);
        }
        next();
      });
    },
    // Static analysis imports this file without starting a development server.
    config(): UserConfig {
      const remoteOrigin = runtimeEnv.get('remoteStudioOrigin') || '';
      if (remoteOrigin) {
        const target = parseRemoteOrigin(remoteOrigin);
        cloudProxyMode = true;
        targetOrigin = target.origin;
        void loadCloudShellTags();

        const prepareRequest = (remoteOrigin?: string) => (proxyReq: ClientRequest, req: IncomingMessage) => {
          const local = isLocalStudioRequest(req.headers, req.socket.localPort);
          const { cookie, authorization } = devProxyAuthHeaders(req.headers, local, manualOwner, runtimeToken, runtimeCookie);
          if (cookie) proxyReq.setHeader('cookie', cookie);
          else proxyReq.removeHeader('cookie');
          if (!local) return;
          if (authorization) proxyReq.setHeader('authorization', authorization);
          const { origin, referer } = devProxyOriginHeaders(req.headers, remoteOrigin);
          if (origin) proxyReq.setHeader('origin', origin);
          if (referer) proxyReq.setHeader('referer', referer);
        };

        const backendProxy: ProxyOptions = {
          target: target.origin,
          changeOrigin: true,
          secure: true,
          ws: true,
          bypass(req) {
            if (isLocalStudioRequest(req.headers, req.socket.localPort)) return;
            // Keep anonymous, non-browser read-only probes usable.
            const anonymousProbe = (req.method === 'GET' || req.method === 'HEAD')
              && !req.headers.origin && !req.headers.referer && !req.headers['sec-fetch-site']
              && !req.headers.upgrade && !req.headers.cookie && !req.headers.authorization
              && !runtimeToken && !runtimeCookie;
            if (!anonymousProbe) return false;
          },
          configure(proxy) {
            const prepareBackend = prepareRequest(target.origin);
            proxy.on('proxyReq', prepareBackend);
            proxy.on('proxyReqWs', prepareBackend);
            proxy.on('proxyRes', (proxyRes) => {
              const rewritten = rewriteSetCookieForLocalhost(proxyRes.headers['set-cookie']);
              if (rewritten) {
                proxyRes.headers['set-cookie'] = rewritten;
              }
            });
          },
        };

        const localDesignApiOrigin = runtimeEnv.get('devOpenDesignApiOrigin')?.trim() || '';
        let designApiProxy: ProxyOptions | undefined;
        if (localDesignApiOrigin) {
          const designTarget = new URL(localDesignApiOrigin);
          if (designTarget.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(designTarget.hostname) || !designTarget.port) {
            throw new Error('APP_DEV_OPENDESIGN_API_ORIGIN must be an HTTP loopback origin with a port.');
          }
          designApiProxy = { target: designTarget.origin, changeOrigin: false };
        }

        const opentvApiOrigin = runtimeEnv.get('devOpentvApiOrigin') || '';
        const opentvApiProxy: ProxyOptions | undefined = opentvApiOrigin
          ? {
              target: opentvApiOrigin,
              changeOrigin: true,
              ws: true,
              configure(proxy) {
                const prepareOpenTV = prepareRequest();
                proxy.on('proxyReq', prepareOpenTV);
                proxy.on('proxyReqWs', prepareOpenTV);
              },
            }
          : undefined;

        const workflowAppsApiOrigin = runtimeEnv.get('devWorkflowAppsApiOrigin') || '';
        const workflowAppsApiProxy: ProxyOptions | undefined = workflowAppsApiOrigin
          ? {
              target: workflowAppsApiOrigin,
              changeOrigin: true,
              configure(proxy) {
                const prepareWorkflowApps = prepareRequest();
                proxy.on('proxyReq', prepareWorkflowApps);
              },
            }
          : undefined;

        return {
          server: {
            host: '127.0.0.1',
            proxy: buildStudioDevProxy('^/(?:api|motion-api|cloud-api|design-api|auth)/', backendProxy, {
              designApiProxy,
              opentvApiProxyOverride: opentvApiProxy,
              workflowAppsApiProxyOverride: workflowAppsApiProxy,
            }),
          },
        };
      }

      // Loopback mode: proxy to a local backend named by the environment.
      const backend = runtimeEnv.get('devStudioBackend');
      if (!backend) {
        throw new Error(
          `Set APP_REMOTE_STUDIO_ORIGIN (recommended via \`npm run dev\`) or ${RuntimeEnv.nameOf('devStudioBackend')} for loopback dev.`,
        );
      }

      const target = new URL(backend);
      if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
        || !target.port || target.pathname !== '/' || target.username || target.password || target.search || target.hash) {
        throw new Error('APP_DEV_STUDIO_BACKEND must be an HTTP loopback origin with a port.');
      }

      const localDesignApiOrigin = runtimeEnv.get('devOpenDesignApiOrigin')?.trim() || '';
      let designApiProxy: ProxyOptions | undefined;
      if (localDesignApiOrigin) {
        const designTarget = new URL(localDesignApiOrigin);
        if (designTarget.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(designTarget.hostname) || !designTarget.port) {
          throw new Error('APP_DEV_OPENDESIGN_API_ORIGIN must be an HTTP loopback origin with a port.');
        }
        designApiProxy = { target: designTarget.origin, changeOrigin: false };
      }

      // Preserve the browser Host so Studio can check it against Origin on writes.
      // ws: game rooms use a WebSocket on /motion-api/games/:id/rooms/:room.
      const backendProxy = { target: target.origin, changeOrigin: false, ws: true };
      return {
        server: {
          host: '127.0.0.1',
          proxy: buildStudioDevProxy('^/(?:api|motion-api|cloud-api|design-api)/', backendProxy, { designApiProxy }),
        },
      };
    },
    transformIndexHtml: {
      order: 'post',
      async handler(html: string) {
        if (!cloudProxyMode) return html;
        const baseTags = await loadCloudShellTags();
        const hasAuth = sessionHint.getStore() === true;
        const tags = [...applyRemoteAuthState(markRemotePreviewOrigin(baseTags), hasAuth)];
        if (designPreviewOrigin) tags.push(`<meta name="dev-design-preview-origin" content="${designPreviewOrigin}">`);
        const injected = tags.join('\n    ');
        return html.replace('</head>', () => `    ${injected}\n  </head>`);
      },
    },
  };
}

export default mergeConfig(studioConfig, defineConfig({
  plugins: [openmotionStudioDevBackendPlugin()],
}));
