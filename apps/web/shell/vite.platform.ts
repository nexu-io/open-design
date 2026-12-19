import { readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { isInAppPath } from '@opendesignai/contracts';
import type { InlineConfig, Plugin } from 'vite';

const root = resolve(import.meta.dirname, '..');
const prefix = '/__design/dev';
const framePath = prefix + '/development/index.html';
const frameHtml = resolve(root, 'shell/frame.html');

// Never forward the developer's own cookies. Hono and the gateway inspect
// different Node header views, so replace the value consistently in all three.
export function isolateSession(req: IncomingMessage, browserCookie: string, motionCookie: string) {
  const match = req.headers.cookie?.split(';').some(pair => pair.trim() === browserCookie);
  delete req.headers.cookie;
  delete req.headersDistinct.cookie;
  for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
    if (req.rawHeaders[i]?.toLowerCase() === 'cookie') req.rawHeaders.splice(i, 2);
  }
  if (match) {
    req.rawHeaders.push('Cookie', motionCookie);
    req.headers.cookie = motionCookie;
    req.headersDistinct.cookie = [motionCookie];
  }
}

// A frame reload can race the parent's full reload. Never consume
// connectWorkbench twice, even on a manual child-only refresh.
export function guardFrameReload(html: string) {
  const marker = 'src="./frame.tsx"></script>';
  if (!html.includes(marker)) throw new Error('Missing frame.tsx script marker in shell/frame.html');
  return html.replace(marker, `>
    if (window.frameElement?.connectWorkbench) import('/shell/frame.tsx');
    else if (window.parent !== window) window.parent.location.reload();
  </script>`);
}

function designFrame(origin: URL, browserCookie: string, motionCookie: string, studios: boolean): Plugin {
  return {
    name: 'design-local-frame',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.headers.host !== origin.host || (req.headers.origin && req.headers.origin !== origin.origin)) {
          return res.writeHead(403).end();
        }
        const path = req.url?.split('?')[0];
        isolateSession(req, browserCookie, motionCookie);
        if (path === '/od-notifications-sw.js') return res.writeHead(404).end();
        if (path === '/motion-api/tracking') return res.writeHead(204).end();
        if (studios) {
          res.setHeader('Content-Security-Policy', "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://" + origin.host + "; form-action 'self'; base-uri 'self'");
          if (path === '/auth/login' && req.method === 'GET') {
            const query = new URL(req.url ?? '/', origin).searchParams;
            if (query.get('prompt') === 'none' || req.headers['sec-fetch-dest'] !== 'document') {
              return res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end();
            }
            const target = query.get('returnTo') ?? '/';
            res.setHeader('Set-Cookie', browserCookie + '; HttpOnly; SameSite=Strict; Path=/');
            return res.writeHead(302, { Location: isInAppPath(target) ? new URL(target, origin).href : '/', 'Cache-Control': 'no-store' }).end();
          }
          if (path === '/auth/logout' && req.method === 'POST') {
            res.setHeader('Set-Cookie', browserCookie.split('=')[0] + '=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/');
            return res.writeHead(204).end();
          }
        } else if (req.headers['sec-fetch-dest'] === 'document' && (path === '/design' || path?.startsWith('/design/'))) {
          res.setHeader('Set-Cookie', browserCookie + '; HttpOnly; SameSite=Strict; Path=/');
        }
        if (path !== framePath) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        void readFile(frameHtml, 'utf8')
          .then(html => server.transformIndexHtml('/shell/frame.html', guardFrameReload(html)))
          .then(body => res.end(body)).catch(next);
      });
    },
    handleHotUpdate({ file, server, modules, timestamp }) {
      if (!/\/shell\/(frame\.html|frame\.tsx|frame-runtime\.ts|App\.ts)$/.test(file)) return;
      for (const mod of modules) server.moduleGraph.invalidateModule(mod, new Set(), timestamp, true);
      server.ws.send({ type: 'full-reload', path: '*' });
      return [];
    },
  };
}

// tools-dev supplies the runtime plugins and Vite 8. build:shell stays on Vite 7.
export function platformConfig(origin: URL, browserCookie: string, motionCookie: string,
  react: Plugin[], shell: Plugin, studios = false): InlineConfig {
  return {
    root, configFile: false, envDir: false,
    server: { host: origin.hostname, port: Number(origin.port), strictPort: true, cors: false },
    resolve: { alias: { '@': root }, dedupe: ['react', 'react-dom'] },
    optimizeDeps: { entries: ['shell/App.ts', 'shell/frame.tsx'] },
    define: { __OD_SHELL_ASSET_PREFIX__: JSON.stringify(prefix), 'process.env.NEXT_PUBLIC_CMS_HOST_RELEASE': 'undefined' },
    plugins: [react, designFrame(origin, browserCookie, motionCookie, studios), shell],
  };
}
