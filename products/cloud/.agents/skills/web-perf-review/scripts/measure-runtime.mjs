#!/usr/bin/env node
/**
 * measure-runtime.mjs
 * Universal, zero-dependency headless Chrome/CDP runtime performance probe for
 * pages (--mode page), modals/motion (--mode modal), and UI interactions (--mode interaction).
 * Requires Node.js 22+ (native WebSocket & fetch) and a local Chrome/Chromium binary.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

function parseArgs(argv) {
  const args = {
    mode: 'page', // 'page' | 'modal' | 'interaction'
    url: null,
    serveDir: null,
    path: '/',
    spaFallback: false,
    stubApi: false,
    mockApiFile: null,
    noGzip: false,
    viewport: '1440x900',
    dpr: 2,
    throttleKbps: 0,
    latencyMs: 0,
    cpuRate: 1,
    reducedMotion: false,
    runs: 3,
    settleMs: 2200,
    activeMs: 2500,
    idleMs: 1500,
    scrollY: 0,
    timeoutMs: 25000,
    readySelector: null,
    triggerClick: null,
    triggerUrlQuery: null,
    modalSelector: '[role="dialog"]',
    readyMediaSelector: null,
    closeClick: null,
    closeKey: 'Escape',
    clickSelector: null,
    typeSelector: null,
    typeText: null,
    interactionSettleMs: 800,
    screenshot: null,
    chrome: process.env.CHROME_BIN || null,
    label: '',
    sha: '',
    out: null,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode') args.mode = argv[++i];
    else if (a === '--url') args.url = argv[++i];
    else if (a === '--serve-dir') args.serveDir = path.resolve(argv[++i]);
    else if (a === '--path') args.path = argv[++i];
    else if (a === '--spa-fallback') args.spaFallback = true;
    else if (a === '--stub-api') args.stubApi = true;
    else if (a === '--mock-api') args.mockApiFile = path.resolve(argv[++i]);
    else if (a === '--no-gzip') args.noGzip = true;
    else if (a === '--viewport') args.viewport = argv[++i];
    else if (a === '--dpr') args.dpr = Number(argv[++i]);
    else if (a === '--throttle-kbps') args.throttleKbps = Number(argv[++i]);
    else if (a === '--latency-ms') args.latencyMs = Number(argv[++i]);
    else if (a === '--cpu-rate') args.cpuRate = Number(argv[++i]);
    else if (a === '--reduced-motion') args.reducedMotion = true;
    else if (a === '--runs') args.runs = Math.max(1, Number(argv[++i]));
    else if (a === '--settle-ms') args.settleMs = Number(argv[++i]);
    else if (a === '--active-ms') args.activeMs = Number(argv[++i]);
    else if (a === '--idle-ms') args.idleMs = Number(argv[++i]);
    else if (a === '--scroll-y') args.scrollY = Number(argv[++i]);
    else if (a === '--timeout-ms') args.timeoutMs = Number(argv[++i]);
    else if (a === '--ready-selector') args.readySelector = argv[++i];
    else if (a === '--trigger-click') args.triggerClick = argv[++i];
    else if (a === '--trigger-url-query') args.triggerUrlQuery = argv[++i];
    else if (a === '--modal-selector') args.modalSelector = argv[++i];
    else if (a === '--ready-media-selector') args.readyMediaSelector = argv[++i];
    else if (a === '--close-click') args.closeClick = argv[++i];
    else if (a === '--close-key') args.closeKey = argv[++i];
    else if (a === '--click') args.clickSelector = argv[++i];
    else if (a === '--type-selector') args.typeSelector = argv[++i];
    else if (a === '--type-text') args.typeText = argv[++i];
    else if (a === '--interaction-settle-ms') args.interactionSettleMs = Number(argv[++i]);
    else if (a === '--screenshot') args.screenshot = path.resolve(argv[++i]);
    else if (a === '--chrome') args.chrome = argv[++i];
    else if (a === '--label') args.label = argv[++i];
    else if (a === '--sha') args.sha = argv[++i];
    else if (a === '--out') args.out = path.resolve(argv[++i]);
    else if (a === '--quiet') args.quiet = true;
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node measure-runtime.mjs [options]
  --mode <page|modal|interaction>  Probe mode (default: page)
  --url <http-url>                 Measure an existing URL
  --serve-dir <dir>                Serve a local production build directory on 127.0.0.1
  --path <route>                   Route path when using --serve-dir (default: /)
  --spa-fallback                   Serve index.html for extensionless 404 routes
  --stub-api                       Return deterministic 200 JSON stubs for /api/* and /motion-api/*
  --mock-api <json>                Optional JSON map of route -> fixture response body
  --no-gzip                        Disable gzip in built-in static server (for testing compression)
  --viewport <WxH>                 Viewport size (default: 1440x900)
  --dpr <n>                        Device pixel ratio (default: 2)
  --throttle-kbps <n>              Downlink throttle in kbps (0 = off, e.g. 12000)
  --latency-ms <n>                 Simulated network RTT in ms (default: 0)
  --cpu-rate <n>                   CPU throttling slowdown rate (default: 1)
  --reduced-motion                 Emulate prefers-reduced-motion: reduce
  --runs <n>                       Cold-context runs to compute median (default: 3)
  --settle-ms <ms>                 Post-load settle duration (default: 2200)
  --active-ms <ms>                 Active motion/rendering sample window (default: 2500)
  --idle-ms <ms>                   Idle/post-close rAF sample window (default: 1500)
  --scroll-y <px>                  Optional scroll offset before idle sample in page mode
  --ready-selector <css>           Wait for selector after page load
  --trigger-click <css>            Click selector to open modal (modal mode)
  --trigger-url-query <k=v>        Navigate with query param to trigger modal (modal mode)
  --modal-selector <css>           Modal container selector (default: [role="dialog"])
  --ready-media-selector <css>     Media elements defining modal readiness
  --close-click <css>              Selector to close modal before idle check
  --close-key <key>                Key to close modal if --close-click unset (default: Escape)
  --click <css>                    Element to click in interaction mode (tab, filter, button)
  --type-selector <css>            Input/textarea selector to type into in interaction mode
  --type-text <text>               Text to type into --type-selector
  --interaction-settle-ms <ms>     Post-interaction settle window (default: 800)
  --screenshot <png>               Save screenshot from the final run
  --label <name>                   Optional run label (e.g. before / after)
  --sha <sha>                      Optional git SHA recorded in output
  --out <json>                     Write structured measurement JSON to file`);
      process.exit(0);
    }
  }
  if (!args.url && !args.serveDir) {
    throw new Error('Provide either --url <url> or --serve-dir <dir>');
  }
  if (args.mode === 'interaction' && !args.clickSelector && !args.typeSelector) {
    throw new Error('Interaction mode requires --click <css> and/or --type-selector <css> --type-text <text>');
  }
  return args;
}

function findChromeBinary(explicit) {
  if (explicit && existsSync(explicit)) return explicit;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  const cacheRoots = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    path.join(os.homedir(), '.cache/ms-playwright'),
  ];
  for (const root of cacheRoots) {
    if (!existsSync(root)) continue;
    const dirs = readdirSync(root).filter((d) => /^chromium-\d+/.test(d)).sort().reverse();
    for (const d of dirs) {
      const macPaths = [
        path.join(root, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
        path.join(root, d, 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'),
        path.join(root, d, 'chrome-linux/chrome'),
      ];
      for (const p of macPaths) {
        if (existsSync(p)) return p;
      }
    }
  }
  throw new Error('Could not find Chrome or Chromium. Pass --chrome <path> or set CHROME_BIN.');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt']);

function startStaticServer({ serveDir, spaFallback, stubApi, mockApiFile, noGzip }) {
  const customMocks = mockApiFile && existsSync(mockApiFile)
    ? JSON.parse(readFileSync(mockApiFile, 'utf8'))
    : {};

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(urlObj.pathname);
    const acceptGzip = !noGzip && (req.headers['accept-encoding'] || '').includes('gzip');

    const hasCustomMock = Object.prototype.hasOwnProperty.call(customMocks, pathname);
    const isDefaultStub = stubApi && (pathname.startsWith('/api/') || pathname.startsWith('/motion-api/'));
    if (hasCustomMock || isDefaultStub) {
      const payload = hasCustomMock ? customMocks[pathname] : defaultApiStub(pathname);
      const raw = Buffer.from(JSON.stringify(payload), 'utf8');
      if (acceptGzip && raw.length > 512) {
        const gz = gzipSync(raw, { level: 6 });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Content-Length': String(gz.length), 'Cache-Control': 'no-store' });
        res.end(gz);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(raw.length), 'Cache-Control': 'no-store' });
        res.end(raw);
      }
      return;
    }

    let rel = pathname.replace(/^\/+/, '');
    if (!rel || pathname.endsWith('/')) rel = path.join(rel, 'index.html');
    let candidate = path.resolve(serveDir, rel);
    const relFromRoot = path.relative(serveDir, candidate);
    if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (existsSync(candidate) && statSync(candidate).isDirectory()) {
      candidate = path.join(candidate, 'index.html');
    }
    if (!existsSync(candidate) || !statSync(candidate).isFile()) {
      if (spaFallback && !path.extname(pathname)) {
        candidate = path.join(serveDir, 'index.html');
      } else {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
    }

    const ext = path.extname(candidate).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const raw = readFileSync(candidate);
    if (acceptGzip && COMPRESSIBLE_EXTS.has(ext) && raw.length > 512) {
      const gz = gzipSync(raw, { level: 6 });
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Encoding': 'gzip',
        'Content-Length': String(gz.length),
        'Cache-Control': 'no-cache',
      });
      res.end(gz);
    } else {
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(raw.length),
        'Cache-Control': 'no-cache',
      });
      res.end(raw);
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        origin: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function defaultApiStub(pathname) {
  if (pathname.endsWith('/health')) return { ok: true, ready: true, service: 'static-stub' };
  if (/projects|templates|catalog|games|skills|models|assets|history|runs/i.test(pathname)) {
    return { items: [], projects: [], templates: [], games: [], models: [], skills: [], total: 0, hasMore: false, nextOffset: null, nextCursor: null };
  }
  if (/auth|account|session|me|user|profile|wallet|quota/i.test(pathname)) {
    return { signedIn: false, authenticated: false, user: null, plan: 'free' };
  }
  return {};
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (err) => reject(err));
      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id) {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
            else entry.resolve(msg.result);
          }
        } else if (msg.method) {
          const handlers = this.listeners.get(msg.method);
          if (handlers) {
            for (const fn of handlers) fn(msg.params);
          }
        }
      });
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout waiting for ${method}`));
        }
      }, 20000);
      this.pending.set(id, {
        method,
        resolve: (val) => { clearTimeout(timer); resolve(val); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJS(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Runtime eval error: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    if (this.ws) {
      try { this.ws.close(); } catch {}
    }
  }
}

async function launchChrome(chromeBin) {
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'wpr-chrome-'));
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-client-side-phishing-detection',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--metrics-recording-only',
      '--mute-audio',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let stderrBuf = '';
  const wsBrowserUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out launching Chrome:\n${stderrBuf}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}):\n${stderrBuf}`));
    });
  });

  const debugPort = Number(new URL(wsBrowserUrl).port);
  const versionInfo = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();

  return {
    debugPort,
    chromeVersion: versionInfo.Browser || 'unknown',
    async openPageTarget() {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
      const created = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
      return created.webSocketDebuggerUrl;
    },
    async close() {
      try { proc.kill('SIGTERM'); } catch {}
      await new Promise((r) => setTimeout(r, 250));
      try { proc.kill('SIGKILL'); } catch {}
      try { rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    },
  };
}

const INIT_PROBE_SCRIPT = `(() => {
  if (window.__wpr) return;
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const state = {
    fcpMs: null,
    lcpMs: null,
    lcpElement: null,
    cls: 0,
    clsCumulative: 0,
    clsSessionValue: 0,
    clsSessionEntries: [],
    longTasks: [],
    eventTimings: [],
    appRafTotal: 0,
    sampleRafStacks: false,
    rafCallerCounts: Object.create(null),
    nativeRaf,
  };
  window.requestAnimationFrame = function(cb) {
    state.appRafTotal++;
    if (state.sampleRafStacks && state.appRafTotal % 10 === 0) {
      try {
        const stack = (new Error().stack || '').split('\\n').slice(2, 4).map((s) => s.trim()).join(' <- ');
        const cbName = cb && cb.name ? cb.name : 'anonymous';
        const key = cbName + ' @ ' + (stack || 'unknown').slice(0, 110);
        state.rafCallerCounts[key] = (state.rafCallerCounts[key] || 0) + 1;
      } catch {}
    }
    return nativeRaf(cb);
  };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.name === 'first-contentful-paint' && state.fcpMs === null) {
          state.fcpMs = e.startTime;
        }
      }
    }).observe({ type: 'paint', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        state.lcpMs = e.startTime;
        const el = e.element;
        state.lcpElement = el
          ? (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '') + (e.url ? ' [' + e.url.slice(0, 90) + ']' : ''))
          : (e.url || null);
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.hadRecentInput) continue;
        state.clsCumulative += e.value;
        const prev = state.clsSessionEntries[state.clsSessionEntries.length - 1];
        const first = state.clsSessionEntries[0];
        if (prev && e.startTime - prev.startTime < 1000 && e.startTime - first.startTime < 5000) {
          state.clsSessionValue += e.value;
          state.clsSessionEntries.push(e);
        } else {
          state.clsSessionValue = e.value;
          state.clsSessionEntries = [e];
        }
        if (state.clsSessionValue > state.cls) state.cls = state.clsSessionValue;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        state.longTasks.push({ start: e.startTime, duration: e.duration });
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.interactionId || e.duration >= 16) {
          state.eventTimings.push({
            name: e.name,
            duration: e.duration,
            processingMs: Math.max(0, (e.processingEnd || 0) - (e.processingStart || 0)),
            interactionId: e.interactionId || 0,
            start: e.startTime,
          });
        }
      }
    }).observe({ type: 'event', durationThreshold: 16, buffered: true });
  } catch {}
  window.__wpr = state;
})();`;

function metricsListToMap(metrics) {
  const m = {};
  for (const item of metrics || []) m[item.name] = item.value;
  return {
    recalcStyleMs: (m.RecalcStyleDuration || 0) * 1000,
    recalcStyleCount: m.RecalcStyleCount || 0,
    layoutMs: (m.LayoutDuration || 0) * 1000,
    layoutCount: m.LayoutCount || 0,
    scriptMs: (m.ScriptDuration || 0) * 1000,
    taskMs: (m.TaskDuration || 0) * 1000,
    nodes: m.Nodes || 0,
    jsHeapMB: (m.JSHeapUsedSize || 0) / (1024 * 1024),
  };
}

function diffMetrics(before, after) {
  return {
    recalcStyleMs: round2(after.recalcStyleMs - before.recalcStyleMs),
    recalcStyleCount: Math.round(after.recalcStyleCount - before.recalcStyleCount),
    layoutMs: round2(after.layoutMs - before.layoutMs),
    layoutCount: Math.round(after.layoutCount - before.layoutCount),
    scriptMs: round2(after.scriptMs - before.scriptMs),
    taskMs: round2(after.taskMs - before.taskMs),
  };
}

const TEXT_MIME_RE = /(?:javascript|ecmascript|css|json|html|svg|xml|text\/)/i;

function summarizeNetwork(records, pageOrigin) {
  const byType = {};
  let totalBytes = 0;
  let totalRequests = 0;
  let failedRequests = 0;
  const thirdPartyOrigins = new Map();
  const getUrlCounts = new Map();
  const uncompressedLarge = [];
  const timedRequests = [];

  for (const rec of records) {
    if (!rec.url || rec.url.startsWith('data:') || rec.url.startsWith('blob:')) continue;
    totalRequests++;
    if (rec.failed) failedRequests++;
    const bytes = Math.max(0, rec.transferBytes || 0);
    totalBytes += bytes;
    const type = rec.type || 'Other';
    if (!byType[type]) byType[type] = { requests: 0, bytes: 0 };
    byType[type].requests++;
    byType[type].bytes += bytes;

    if ((rec.method || 'GET').toUpperCase() === 'GET' && (!rec.status || rec.status < 400)) {
      getUrlCounts.set(rec.url, (getUrlCounts.get(rec.url) || 0) + 1);
    }

    if (bytes >= 30 * 1024 && !rec.contentEncoding && TEXT_MIME_RE.test(rec.mimeType || '')) {
      uncompressedLarge.push({
        url: rec.url.slice(0, 100),
        kb: round2(bytes / 1024),
        mimeType: rec.mimeType,
      });
    }

    if (typeof rec.durationMs === 'number' && Number.isFinite(rec.durationMs)) {
      timedRequests.push({
        url: rec.url.slice(0, 100),
        type,
        durationMs: Math.round(rec.durationMs),
        kb: round2(bytes / 1024),
      });
    }

    try {
      const origin = new URL(rec.url).origin;
      if (origin !== pageOrigin) {
        const prev = thirdPartyOrigins.get(origin) || { origin, requests: 0, bytes: 0 };
        prev.requests++;
        prev.bytes += bytes;
        thirdPartyOrigins.set(origin, prev);
      }
    } catch {}
  }

  const thirdPartyList = [...thirdPartyOrigins.values()].sort((a, b) => b.bytes - a.bytes);
  const thirdPartyBytes = thirdPartyList.reduce((acc, x) => acc + x.bytes, 0);
  const duplicateUrls = [...getUrlCounts.entries()]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1])
    .map(([url, count]) => ({ url: url.slice(0, 100), count }));
  const duplicateRequestCount = duplicateUrls.reduce((acc, d) => acc + (d.count - 1), 0);

  uncompressedLarge.sort((a, b) => b.kb - a.kb);
  timedRequests.sort((a, b) => b.durationMs - a.durationMs);

  return {
    totalRequests,
    failedRequests,
    totalKB: round2(totalBytes / 1024),
    imageKB: round2(((byType.Image?.bytes) || 0) / 1024),
    imageRequests: byType.Image?.requests || 0,
    mediaKB: round2(((byType.Media?.bytes) || 0) / 1024),
    mediaRequests: byType.Media?.requests || 0,
    fontKB: round2(((byType.Font?.bytes) || 0) / 1024),
    fontRequests: byType.Font?.requests || 0,
    scriptKB: round2(((byType.Script?.bytes) || 0) / 1024),
    scriptRequests: byType.Script?.requests || 0,
    stylesheetKB: round2(((byType.Stylesheet?.bytes) || 0) / 1024),
    thirdPartyOriginCount: thirdPartyList.length,
    thirdPartyKB: round2(thirdPartyBytes / 1024),
    thirdPartyOrigins: thirdPartyList.slice(0, 8).map((x) => ({
      origin: x.origin,
      requests: x.requests,
      kb: round2(x.bytes / 1024),
    })),
    duplicateRequestCount,
    duplicateUrls: duplicateUrls.slice(0, 6),
    uncompressedLargeCount: uncompressedLarge.length,
    uncompressedLarge: uncompressedLarge.slice(0, 6),
    slowestRequests: timedRequests.slice(0, 5),
  };
}

function round2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function median(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : round2((nums[mid - 1] + nums[mid]) / 2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function collectDomMediaAudit(cdp, dpr) {
  return cdp.evalJS(`(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const imgs = [...document.querySelectorAll('img')];
    let eagerImages = 0;
    let brokenImages = 0;
    let aboveFoldTotal = 0;
    let aboveFoldReady = 0;
    const oversized = [];
    for (const img of imgs) {
      if ((img.getAttribute('loading') || '').toLowerCase() === 'eager') eagerImages++;
      if (img.complete && img.naturalWidth === 0 && img.currentSrc) brokenImages++;
      const rect = img.getBoundingClientRect();
      const style = getComputedStyle(img);
      const visible = style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity || '1') > 0 && rect.width >= 20 && rect.height >= 20;
      const inViewport = visible && rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw;
      if (inViewport) {
        aboveFoldTotal++;
        if (img.complete && img.naturalWidth > 0) aboveFoldReady++;
      }
      const slotW = Math.max(rect.width, img.clientWidth || 0);
      const slotH = Math.max(rect.height, img.clientHeight || 0);
      if (visible && slotW >= 24 && slotH >= 24 && img.naturalWidth > 0) {
        const ratio = img.naturalWidth / (slotW * ${dpr});
        if (ratio > 2.0) {
          oversized.push({
            src: (img.currentSrc || img.src || '').slice(0, 100),
            natural: img.naturalWidth + 'x' + img.naturalHeight,
            rendered: Math.round(slotW) + 'x' + Math.round(slotH),
            overflowRatio: Math.round(ratio * 100) / 100,
          });
        }
      }
    }
    oversized.sort((a, b) => b.overflowRatio - a.overflowRatio);
    const videos = [...document.querySelectorAll('video')];
    let activeVideos = 0;
    let posterlessVideos = 0;
    for (const v of videos) {
      if (v.currentSrc || v.getAttribute('src')) activeVideos++;
      if (!v.getAttribute('poster')) posterlessVideos++;
    }
    return {
      totalImages: imgs.length,
      eagerImages,
      brokenImages,
      aboveFoldImagesTotal: aboveFoldTotal,
      aboveFoldImagesReady: aboveFoldReady,
      aboveFoldImagesReadyPct: aboveFoldTotal > 0 ? Math.round((aboveFoldReady / aboveFoldTotal) * 1000) / 10 : 100,
      oversizedImageCount: oversized.length,
      oversizedTop: oversized.slice(0, 5),
      totalVideos: videos.length,
      activeVideos,
      posterlessVideos,
    };
  })()`);
}

async function sampleActiveFrames(cdp, durationMs) {
  return cdp.evalJS(`new Promise((resolve) => {
    const wpr = window.__wpr;
    const nativeRaf = wpr.nativeRaf;
    const start = performance.now();
    const startAppRaf = wpr.appRafTotal;
    const startLongTasks = wpr.longTasks.length;
    const deltas = [];
    let last = start;
    function step(ts) {
      if (ts > last) deltas.push(ts - last);
      last = ts;
      if (ts - start >= ${durationMs}) {
        const elapsedSec = Math.max(0.001, (ts - start) / 1000);
        const appRafCalls = wpr.appRafTotal - startAppRaf;
        const sorted = [...deltas].sort((a, b) => a - b);
        const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
        const janky = deltas.filter((d) => d > 24).length;
        const windowLongTasks = wpr.longTasks.slice(startLongTasks);
        const windowTbt = windowLongTasks.reduce((acc, t) => acc + Math.max(0, t.duration - 50), 0);
        resolve({
          elapsedMs: Math.round(ts - start),
          frameCount: deltas.length,
          avgFps: Math.round((deltas.length / elapsedSec) * 10) / 10,
          p95FrameMs: Math.round(p95 * 100) / 100,
          jankyFramePct: deltas.length ? Math.round((janky / deltas.length) * 1000) / 10 : 0,
          appRafPerSec: Math.round((appRafCalls / elapsedSec) * 10) / 10,
          longTaskCount: windowLongTasks.length,
          tbtMs: Math.round(windowTbt * 10) / 10,
        });
        return;
      }
      nativeRaf(step);
    }
    nativeRaf(step);
  })`);
}

async function sampleIdleAppRaf(cdp, durationMs) {
  const startCount = await cdp.evalJS(`(() => {
    if (!window.__wpr) return 0;
    window.__wpr.rafCallerCounts = Object.create(null);
    window.__wpr.sampleRafStacks = true;
    return window.__wpr.appRafTotal;
  })()`);
  const t0 = Date.now();
  await sleep(durationMs);
  const res = await cdp.evalJS(`(() => {
    if (!window.__wpr) return { total: 0, callers: [] };
    window.__wpr.sampleRafStacks = false;
    const entries = Object.entries(window.__wpr.rafCallerCounts || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([caller, samples]) => ({ caller, samples }));
    return { total: window.__wpr.appRafTotal, callers: entries };
  })()`);
  const elapsedSec = Math.max(0.001, (Date.now() - t0) / 1000);
  const calls = Math.max(0, (res?.total || 0) - startCount);
  return {
    elapsedMs: Math.round(elapsedSec * 1000),
    appRafCalls: calls,
    appRafPerSec: round2(calls / elapsedSec),
    topCallers: res?.callers || [],
  };
}

async function waitForSelector(cdp, selector, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await cdp.evalJS(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return true;
    await sleep(50);
  }
  return false;
}

async function runSingleIteration(args, chromeBin, targetUrl, saveScreenshot) {
  const [vw, vh] = args.viewport.split('x').map(Number);
  const chrome = await launchChrome(chromeBin);
  const wsUrl = await chrome.openPageTarget();
  const cdp = new CDPClient(wsUrl);

  const reqMap = new Map();
  const reqList = [];
  let loadEventFired = false;
  let documentStatus = null;

  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Performance.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vw,
      height: vh,
      deviceScaleFactor: args.dpr,
      mobile: vw <= 500,
    });
    if (args.reducedMotion) {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      });
    }
    if (args.throttleKbps > 0 || args.latencyMs > 0) {
      const bps = args.throttleKbps > 0 ? (args.throttleKbps * 1000) / 8 : -1;
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: args.latencyMs,
        downloadThroughput: bps,
        uploadThroughput: bps > 0 ? Math.max(bps / 2, 128 * 1024) : -1,
      });
    }
    if (args.cpuRate > 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: args.cpuRate });
    }
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT_PROBE_SCRIPT });

    cdp.on('Page.loadEventFired', () => { loadEventFired = true; });
    cdp.on('Network.requestWillBeSent', (p) => {
      const rec = {
        id: p.requestId,
        url: p.request?.url || '',
        method: p.request?.method || 'GET',
        type: p.type || 'Other',
        status: null,
        mimeType: '',
        contentEncoding: '',
        startTimestamp: p.timestamp ?? null,
        durationMs: null,
        transferBytes: 0,
        failed: false,
      };
      reqMap.set(p.requestId, rec);
      reqList.push(rec);
    });
    cdp.on('Network.responseReceived', (p) => {
      const rec = reqMap.get(p.requestId);
      if (rec) {
        rec.status = p.response?.status ?? null;
        if (p.type) rec.type = p.type;
        if (p.type === 'Document' && documentStatus === null) documentStatus = rec.status;
        rec.mimeType = p.response?.mimeType || '';
        const headers = p.response?.headers || {};
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === 'content-encoding') rec.contentEncoding = String(v).toLowerCase();
        }
        if (p.response?.encodedDataLength > 0) rec.transferBytes = Math.max(rec.transferBytes, p.response.encodedDataLength);
      }
    });
    cdp.on('Network.loadingFinished', (p) => {
      const rec = reqMap.get(p.requestId);
      if (rec) {
        if (typeof p.encodedDataLength === 'number') rec.transferBytes = Math.max(rec.transferBytes, p.encodedDataLength);
        if (typeof rec.startTimestamp === 'number' && typeof p.timestamp === 'number') {
          rec.durationMs = Math.max(0, (p.timestamp - rec.startTimestamp) * 1000);
        }
      }
    });
    cdp.on('Network.loadingFailed', (p) => {
      const rec = reqMap.get(p.requestId);
      if (rec) rec.failed = !p.canceled;
    });

    const pageOrigin = new URL(targetUrl).origin;

    // --- PAGE MODE ---
    if (args.mode === 'page') {
      await cdp.send('Page.navigate', { url: targetUrl });
      const navDeadline = Date.now() + args.timeoutMs;
      while (!loadEventFired && Date.now() < navDeadline) await sleep(50);
      if (args.readySelector) await waitForSelector(cdp, args.readySelector, args.timeoutMs);
      await sleep(args.settleMs);

      const loadVitals = await cdp.evalJS(`(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const wpr = window.__wpr || {};
        const tbt = (wpr.longTasks || []).reduce((acc, t) => acc + Math.max(0, t.duration - 50), 0);
        return {
          domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
          loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
          fcpMs: wpr.fcpMs !== null ? Math.round(wpr.fcpMs) : null,
          lcpMs: wpr.lcpMs !== null ? Math.round(wpr.lcpMs) : null,
          lcpElement: wpr.lcpElement || null,
          cls: Math.round((wpr.cls || 0) * 100000) / 100000,
          tbtMs: Math.round(tbt),
          longTaskCount: (wpr.longTasks || []).length,
        };
      })()`);

      const domMedia = await collectDomMediaAudit(cdp, args.dpr);

      const metricsBeforeActive = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
      const activeFrames = await sampleActiveFrames(cdp, args.activeMs);
      const metricsAfterActive = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
      const activeDelta = diffMetrics(metricsBeforeActive, metricsAfterActive);

      if (saveScreenshot && args.screenshot) {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(args.screenshot, Buffer.from(shot.data, 'base64'));
      }

      if (args.scrollY > 0) {
        await cdp.evalJS(`window.scrollTo(0, ${args.scrollY})`);
        await sleep(600);
      }

      const metricsBeforeIdle = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
      const idle = await sampleIdleAppRaf(cdp, args.idleMs);
      const metricsAfterIdle = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
      const idleDelta = diffMetrics(metricsBeforeIdle, metricsAfterIdle);
      const network = summarizeNetwork(reqList, pageOrigin);

      return {
        chromeVersion: chrome.chromeVersion,
        documentStatus,
        vitals: loadVitals,
        network,
        domMedia,
        activeWindow: { ...activeFrames, ...activeDelta },
        idleWindow: { ...idle, recalcStyleCount: idleDelta.recalcStyleCount, recalcStyleMs: idleDelta.recalcStyleMs },
        totalsAtEnd: {
          nodes: Math.round(metricsAfterIdle.nodes),
          jsHeapMB: round2(metricsAfterIdle.jsHeapMB),
          recalcStyleMs: round2(metricsAfterIdle.recalcStyleMs),
          layoutMs: round2(metricsAfterIdle.layoutMs),
          scriptMs: round2(metricsAfterIdle.scriptMs),
        },
      };
    }

    // --- INTERACTION MODE (INP / click / search / filter / tab switching) ---
    if (args.mode === 'interaction') {
      await cdp.send('Page.navigate', { url: targetUrl });
      const navDeadline = Date.now() + args.timeoutMs;
      while (!loadEventFired && Date.now() < navDeadline) await sleep(50);
      if (args.readySelector) await waitForSelector(cdp, args.readySelector, args.timeoutMs);
      if (args.clickSelector) await waitForSelector(cdp, args.clickSelector, args.timeoutMs);
      if (args.typeSelector) await waitForSelector(cdp, args.typeSelector, args.timeoutMs);
      await sleep(args.settleMs);

      const reqWatermark = reqList.length;
      const beforeMetrics = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
      const mark = await cdp.evalJS(`({
        longTaskIdx: (window.__wpr?.longTasks || []).length,
        eventIdx: (window.__wpr?.eventTimings || []).length,
        clsCumulativeBefore: window.__wpr?.clsCumulative || 0,
      })`);

      let interactionToPaintMs = null;

      if (args.clickSelector) {
        const box = await cdp.evalJS(`(() => {
          const el = document.querySelector(${JSON.stringify(args.clickSelector)});
          if (!el) return null;
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (!box) throw new Error(`Interaction --click selector not found: ${args.clickSelector}`);
        const t0 = Date.now();
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        await cdp.evalJS(`new Promise((r) => window.__wpr.nativeRaf(() => window.__wpr.nativeRaf(r)))`);
        interactionToPaintMs = Date.now() - t0;
      }

      if (args.typeSelector) {
        const focused = await cdp.evalJS(`(() => {
          const el = document.querySelector(${JSON.stringify(args.typeSelector)});
          if (!el) return false;
          el.focus();
          return true;
        })()`);
        if (!focused) throw new Error(`Interaction --type-selector not found: ${args.typeSelector}`);
        const text = args.typeText || '';
        let maxCharPaintMs = 0;
        for (const ch of text) {
          const t0 = Date.now();
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch });
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
          await cdp.evalJS(`new Promise((r) => window.__wpr.nativeRaf(() => window.__wpr.nativeRaf(r)))`);
          maxCharPaintMs = Math.max(maxCharPaintMs, Date.now() - t0);
        }
        interactionToPaintMs = interactionToPaintMs === null ? maxCharPaintMs : Math.max(interactionToPaintMs, maxCharPaintMs);
      }

      await sleep(args.interactionSettleMs);

      const afterMetrics = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
      const delta = diffMetrics(beforeMetrics, afterMetrics);
      const interactionStats = await cdp.evalJS(`(() => {
        const wpr = window.__wpr || {};
        const lts = (wpr.longTasks || []).slice(${mark.longTaskIdx});
        const evs = (wpr.eventTimings || []).slice(${mark.eventIdx});
        const maxEventDuration = evs.length ? Math.max(...evs.map((e) => e.duration)) : null;
        const maxProcessing = evs.length ? Math.max(...evs.map((e) => e.processingMs)) : null;
        const tbt = lts.reduce((acc, t) => acc + Math.max(0, t.duration - 50), 0);
        return {
          longTaskCount: lts.length,
          tbtMs: Math.round(tbt),
          maxEventDurationMs: maxEventDuration !== null ? Math.round(maxEventDuration) : null,
          maxEventProcessingMs: maxProcessing !== null ? Math.round(maxProcessing) : null,
          clsDelta: Math.round(Math.max(0, (wpr.clsCumulative || 0) - ${mark.clsCumulativeBefore}) * 100000) / 100000,
        };
      })()`);

      if (saveScreenshot && args.screenshot) {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(args.screenshot, Buffer.from(shot.data, 'base64'));
      }

      const interactionNetwork = summarizeNetwork(reqList.slice(reqWatermark), pageOrigin);

      return {
        chromeVersion: chrome.chromeVersion,
        documentStatus,
        interactionToPaintMs,
        ...interactionStats,
        ...delta,
        network: interactionNetwork,
        domNodesBefore: Math.round(beforeMetrics.nodes),
        domNodesAfter: Math.round(afterMetrics.nodes),
        domNodesDelta: Math.round(afterMetrics.nodes - beforeMetrics.nodes),
        jsHeapAfterMB: round2(afterMetrics.jsHeapMB),
        jsHeapDeltaMB: round2(afterMetrics.jsHeapMB - beforeMetrics.jsHeapMB),
      };
    }

    // --- MODAL / MOTION MODE ---
    await cdp.send('Page.navigate', { url: targetUrl });
    const navDeadline = Date.now() + args.timeoutMs;
    while (!loadEventFired && Date.now() < navDeadline) await sleep(50);
    await sleep(Math.min(1500, args.settleMs));

    const preTriggerNetwork = summarizeNetwork(reqList, pageOrigin);
    const preTriggerMedia = await collectDomMediaAudit(cdp, args.dpr);
    const preTriggerModalCount = await cdp.evalJS(`document.querySelectorAll(${JSON.stringify(args.modalSelector)}).length`);

    const reqWatermark = reqList.length;
    const triggerWallStart = Date.now();
    const triggerMode = args.triggerClick ? 'click' : (args.triggerUrlQuery ? 'url-reload' : 'initial');

    if (args.triggerClick) {
      const clicked = await cdp.evalJS(`(() => {
        const el = document.querySelector(${JSON.stringify(args.triggerClick)});
        if (!el) return false;
        el.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`Modal trigger selector not found: ${args.triggerClick}`);
    } else if (args.triggerUrlQuery) {
      const u = new URL(targetUrl);
      const [k, v = '1'] = args.triggerUrlQuery.split('=');
      u.searchParams.set(k, v);
      loadEventFired = false;
      await cdp.send('Page.navigate', { url: u.toString() });
    }

    const mediaSel = args.readyMediaSelector || `${args.modalSelector} img, ${args.modalSelector} video`;
    let openToReadyMs = null;
    let modalReadyMediaCount = 0;
    const modalDeadline = Date.now() + args.timeoutMs;
    while (Date.now() < modalDeadline) {
      const check = await cdp.evalJS(`(() => {
        const modal = document.querySelector(${JSON.stringify(args.modalSelector)});
        if (!modal) return { open: false };
        const style = getComputedStyle(modal);
        const rect = modal.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
          return { open: false };
        }
        const media = [...document.querySelectorAll(${JSON.stringify(mediaSel)})].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        if (media.length === 0) return { open: true, ready: true, count: 0 };
        const ready = media.every((el) => {
          if (el.tagName === 'IMG') return el.complete && el.naturalWidth > 0;
          if (el.tagName === 'VIDEO') return el.readyState >= 2 || Boolean(el.getAttribute('poster'));
          return true;
        });
        return { open: true, ready, count: media.length };
      })()`);
      if (check?.open && check?.ready) {
        openToReadyMs = Date.now() - triggerWallStart;
        modalReadyMediaCount = check.count;
        break;
      }
      await sleep(40);
    }

    const metricsBeforeActive = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
    const activeFrames = await sampleActiveFrames(cdp, args.activeMs);
    const metricsAfterActive = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
    const activeDelta = diffMetrics(metricsBeforeActive, metricsAfterActive);
    const openDomMedia = await collectDomMediaAudit(cdp, args.dpr);

    if (saveScreenshot && args.screenshot) {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(args.screenshot, Buffer.from(shot.data, 'base64'));
    }

    const modalNetwork = summarizeNetwork(reqList.slice(reqWatermark), pageOrigin);

    if (args.closeClick) {
      await cdp.evalJS(`document.querySelector(${JSON.stringify(args.closeClick)})?.click()`);
    } else if (args.closeKey) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: args.closeKey, code: args.closeKey });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: args.closeKey, code: args.closeKey });
    }
    await sleep(500);

    const postCloseModalCount = await cdp.evalJS(`document.querySelectorAll(${JSON.stringify(args.modalSelector)}).length`);
    const metricsBeforeIdle = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
    const idle = await sampleIdleAppRaf(cdp, args.idleMs);
    const metricsAfterIdle = metricsListToMap((await cdp.send('Performance.getMetrics')).metrics);
    const idleDelta = diffMetrics(metricsBeforeIdle, metricsAfterIdle);
    const postCloseMedia = await collectDomMediaAudit(cdp, args.dpr);

    return {
      chromeVersion: chrome.chromeVersion,
      documentStatus,
      triggerMode,
      preTrigger: {
        modalMounted: preTriggerModalCount > 0,
        activeVideos: preTriggerMedia.activeVideos,
        networkKB: preTriggerNetwork.totalKB,
      },
      openToReadyMs,
      modalReadyMediaCount,
      modalNetwork,
      modalDeltaKB: triggerMode === 'url-reload'
        ? round2(modalNetwork.totalKB - preTriggerNetwork.totalKB)
        : modalNetwork.totalKB,
      openDomMedia,
      activeWindow: { ...activeFrames, ...activeDelta },
      postClose: {
        modalStillMounted: postCloseModalCount > 0,
        activeVideos: postCloseMedia.activeVideos,
        ...idle,
        recalcStyleCount: idleDelta.recalcStyleCount,
        recalcStyleMs: idleDelta.recalcStyleMs,
      },
    };
  } finally {
    cdp.close();
    await chrome.close();
  }
}

function aggregateRuns(mode, runs) {
  if (mode === 'page') {
    return {
      documentStatus: runs[runs.length - 1]?.documentStatus ?? null,
      fcpMs: median(runs.map((r) => r.vitals.fcpMs)),
      lcpMs: median(runs.map((r) => r.vitals.lcpMs)),
      cls: median(runs.map((r) => r.vitals.cls)),
      tbtMs: median(runs.map((r) => r.vitals.tbtMs)),
      longTaskCount: median(runs.map((r) => r.vitals.longTaskCount)),
      domContentLoadedMs: median(runs.map((r) => r.vitals.domContentLoadedMs)),
      loadEventMs: median(runs.map((r) => r.vitals.loadEventMs)),
      totalRequests: median(runs.map((r) => r.network.totalRequests)),
      failedRequests: median(runs.map((r) => r.network.failedRequests)),
      duplicateRequestCount: median(runs.map((r) => r.network.duplicateRequestCount)),
      uncompressedLargeCount: median(runs.map((r) => r.network.uncompressedLargeCount)),
      totalKB: median(runs.map((r) => r.network.totalKB)),
      imageKB: median(runs.map((r) => r.network.imageKB)),
      imageRequests: median(runs.map((r) => r.network.imageRequests)),
      mediaKB: median(runs.map((r) => r.network.mediaKB)),
      fontKB: median(runs.map((r) => r.network.fontKB)),
      scriptKB: median(runs.map((r) => r.network.scriptKB)),
      thirdPartyOriginCount: median(runs.map((r) => r.network.thirdPartyOriginCount)),
      thirdPartyKB: median(runs.map((r) => r.network.thirdPartyKB)),
      aboveFoldImagesReadyPct: median(runs.map((r) => r.domMedia.aboveFoldImagesReadyPct)),
      oversizedImageCount: median(runs.map((r) => r.domMedia.oversizedImageCount)),
      activeAvgFps: median(runs.map((r) => r.activeWindow.avgFps)),
      activeJankyFramePct: median(runs.map((r) => r.activeWindow.jankyFramePct)),
      activeAppRafPerSec: median(runs.map((r) => r.activeWindow.appRafPerSec)),
      activeRecalcStyleMs: median(runs.map((r) => r.activeWindow.recalcStyleMs)),
      activeRecalcStyleCount: median(runs.map((r) => r.activeWindow.recalcStyleCount)),
      activeLayoutMs: median(runs.map((r) => r.activeWindow.layoutMs)),
      activeScriptMs: median(runs.map((r) => r.activeWindow.scriptMs)),
      idleAppRafPerSec: median(runs.map((r) => r.idleWindow.appRafPerSec)),
      idleRecalcStyleCount: median(runs.map((r) => r.idleWindow.recalcStyleCount)),
      idleRafTopCallersSample: runs[runs.length - 1]?.idleWindow.topCallers ?? [],
      domNodes: median(runs.map((r) => r.totalsAtEnd.nodes)),
      jsHeapMB: median(runs.map((r) => r.totalsAtEnd.jsHeapMB)),
      lcpElementSample: runs[runs.length - 1]?.vitals.lcpElement ?? null,
      thirdPartyOriginsSample: runs[runs.length - 1]?.network.thirdPartyOrigins ?? [],
      duplicateUrlsSample: runs[runs.length - 1]?.network.duplicateUrls ?? [],
      uncompressedLargeSample: runs[runs.length - 1]?.network.uncompressedLarge ?? [],
      oversizedTopSample: runs[runs.length - 1]?.domMedia.oversizedTop ?? [],
    };
  }
  if (mode === 'interaction') {
    return {
      documentStatus: runs[runs.length - 1]?.documentStatus ?? null,
      interactionToPaintMs: median(runs.map((r) => r.interactionToPaintMs)),
      maxEventDurationMs: median(runs.map((r) => r.maxEventDurationMs)),
      maxEventProcessingMs: median(runs.map((r) => r.maxEventProcessingMs)),
      tbtMs: median(runs.map((r) => r.tbtMs)),
      longTaskCount: median(runs.map((r) => r.longTaskCount)),
      clsDelta: median(runs.map((r) => r.clsDelta)),
      recalcStyleMs: median(runs.map((r) => r.recalcStyleMs)),
      recalcStyleCount: median(runs.map((r) => r.recalcStyleCount)),
      layoutMs: median(runs.map((r) => r.layoutMs)),
      scriptMs: median(runs.map((r) => r.scriptMs)),
      triggeredRequests: median(runs.map((r) => r.network.totalRequests)),
      triggeredTransferKB: median(runs.map((r) => r.network.totalKB)),
      duplicateRequestCount: median(runs.map((r) => r.network.duplicateRequestCount)),
      domNodesBefore: median(runs.map((r) => r.domNodesBefore)),
      domNodesAfter: median(runs.map((r) => r.domNodesAfter)),
      domNodesDelta: median(runs.map((r) => r.domNodesDelta)),
      jsHeapAfterMB: median(runs.map((r) => r.jsHeapAfterMB)),
      jsHeapDeltaMB: median(runs.map((r) => r.jsHeapDeltaMB)),
    };
  }
  return {
    documentStatus: runs[runs.length - 1]?.documentStatus ?? null,
    triggerMode: runs[runs.length - 1]?.triggerMode ?? 'unknown',
    preTriggerModalMounted: runs.some((r) => r.preTrigger.modalMounted),
    preTriggerActiveVideos: median(runs.map((r) => r.preTrigger.activeVideos)),
    openToReadyMs: median(runs.map((r) => r.openToReadyMs)),
    modalReadyMediaCount: median(runs.map((r) => r.modalReadyMediaCount)),
    modalRequests: median(runs.map((r) => r.modalNetwork.totalRequests)),
    modalTransferKB: median(runs.map((r) => r.modalNetwork.totalKB)),
    modalDeltaKB: median(runs.map((r) => r.modalDeltaKB)),
    modalImageKB: median(runs.map((r) => r.modalNetwork.imageKB)),
    modalMediaKB: median(runs.map((r) => r.modalNetwork.mediaKB)),
    modalThirdPartyOriginCount: median(runs.map((r) => r.modalNetwork.thirdPartyOriginCount)),
    modalThirdPartyKB: median(runs.map((r) => r.modalNetwork.thirdPartyKB)),
    activeAvgFps: median(runs.map((r) => r.activeWindow.avgFps)),
    activeJankyFramePct: median(runs.map((r) => r.activeWindow.jankyFramePct)),
    activeAppRafPerSec: median(runs.map((r) => r.activeWindow.appRafPerSec)),
    activeRecalcStyleMs: median(runs.map((r) => r.activeWindow.recalcStyleMs)),
    activeRecalcStyleCount: median(runs.map((r) => r.activeWindow.recalcStyleCount)),
    activeLayoutMs: median(runs.map((r) => r.activeWindow.layoutMs)),
    activeScriptMs: median(runs.map((r) => r.activeWindow.scriptMs)),
    postCloseModalMounted: runs.some((r) => r.postClose.modalStillMounted),
    postCloseActiveVideos: median(runs.map((r) => r.postClose.activeVideos)),
    postCloseAppRafPerSec: median(runs.map((r) => r.postClose.appRafPerSec)),
    postCloseRecalcStyleCount: median(runs.map((r) => r.postClose.recalcStyleCount)),
    postCloseRafTopCallersSample: runs[runs.length - 1]?.postClose.topCallers ?? [],
    thirdPartyOriginsSample: runs[runs.length - 1]?.modalNetwork.thirdPartyOrigins ?? [],
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const chromeBin = findChromeBinary(args.chrome);
  let server = null;
  let targetUrl = args.url;

  try {
    if (args.serveDir) {
      server = await startStaticServer({
        serveDir: args.serveDir,
        spaFallback: args.spaFallback,
        stubApi: args.stubApi,
        mockApiFile: args.mockApiFile,
        noGzip: args.noGzip,
      });
      targetUrl = new URL(args.path, server.origin).toString();
    }

    const runs = [];
    for (let i = 0; i < args.runs; i++) {
      const result = await runSingleIteration(args, chromeBin, targetUrl, i === args.runs - 1);
      runs.push(result);
    }

    const report = {
      schemaVersion: 3,
      timestamp: new Date().toISOString(),
      label: args.label || args.mode,
      sha: args.sha || null,
      mode: args.mode,
      target: args.serveDir ? args.path : targetUrl,
      serveDirName: args.serveDir ? path.basename(args.serveDir) : null,
      stubApi: args.stubApi,
      hasCustomMocks: Boolean(args.mockApiFile),
      chromeVersion: runs[0]?.chromeVersion || 'unknown',
      config: {
        viewport: args.viewport,
        dpr: args.dpr,
        throttleKbps: args.throttleKbps,
        latencyMs: args.latencyMs,
        cpuRate: args.cpuRate,
        reducedMotion: args.reducedMotion,
        runs: args.runs,
        settleMs: args.settleMs,
        activeMs: args.activeMs,
        idleMs: args.idleMs,
        scrollY: args.scrollY,
        triggerClick: args.triggerClick,
        triggerUrlQuery: args.triggerUrlQuery,
        modalSelector: args.mode === 'modal' ? args.modalSelector : null,
        clickSelector: args.clickSelector,
        typeSelector: args.typeSelector,
        typeText: args.typeText,
        interactionSettleMs: args.mode === 'interaction' ? args.interactionSettleMs : null,
      },
      median: aggregateRuns(args.mode, runs),
      runs,
    };

    if (args.out) {
      writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }

    if (!args.quiet) {
      const m = report.median;
      console.log(`=== Runtime Perf Probe [${args.mode}] (${args.label || 'run'} · ${args.runs} cold runs median) ===`);
      console.log(`Viewport: ${args.viewport}@${args.dpr}x | Throttle: ${args.throttleKbps || 'none'} kbps / ${args.latencyMs} ms | CPU: ${args.cpuRate}x | HTTP: ${m.documentStatus ?? '?'} | Chrome: ${report.chromeVersion}`);
      if (m.documentStatus && m.documentStatus >= 400) {
        console.log(`⚠️ WARNING: Main document returned HTTP ${m.documentStatus}. Do NOT use this run as a benchmark!`);
      }
      if (args.mode === 'page') {
        if (m.domNodes !== null && m.domNodes < 30) {
          console.log(`⚠️ WARNING: Only ${m.domNodes} DOM nodes rendered — verify the route loaded properly.`);
        }
        console.log(`Vitals: FCP=${m.fcpMs}ms | LCP=${m.lcpMs}ms (${m.lcpElementSample || 'unknown'}) | CLS=${m.cls} | TBT=${m.tbtMs}ms (${m.longTaskCount} long tasks)`);
        console.log(`Network: ${m.totalKB} KB (${m.totalRequests} req, ${m.failedRequests} failed, ${m.duplicateRequestCount} dup, ${m.uncompressedLargeCount} uncompressed>=30KB) | Image=${m.imageKB} KB (${m.imageRequests}) | Font=${m.fontKB} KB | JS=${m.scriptKB} KB | 3rd-party=${m.thirdPartyKB} KB (${m.thirdPartyOriginCount} origins)`);
        if (m.duplicateUrlsSample?.length > 0) {
          console.log(`Duplicate GET URLs: ${m.duplicateUrlsSample.map((d) => `${d.url} (x${d.count})`).join(' | ')}`);
        }
        if (m.uncompressedLargeSample?.length > 0) {
          console.log(`Uncompressed text >=30KB: ${m.uncompressedLargeSample.map((u) => `${u.url} (${u.kb} KB)`).join(' | ')}`);
        }
        console.log(`Above-fold images ready: ${m.aboveFoldImagesReadyPct}% | Oversized visible imgs (>2x): ${m.oversizedImageCount}`);
        console.log(`Active (${args.activeMs}ms): FPS=${m.activeAvgFps} | Janky=${m.activeJankyFramePct}% | app rAF=${m.activeAppRafPerSec}/s | RecalcStyle=${m.activeRecalcStyleMs}ms (${m.activeRecalcStyleCount}x) | Layout=${m.activeLayoutMs}ms | Script=${m.activeScriptMs}ms`);
        console.log(`Idle (${args.idleMs}ms): app rAF=${m.idleAppRafPerSec}/s | RecalcStyle=${m.idleRecalcStyleCount}x | DOM nodes=${m.domNodes}`);
        if (m.idleRafTopCallersSample?.length > 0 && m.idleAppRafPerSec > 2) {
          console.log(`Idle rAF top callers: ${m.idleRafTopCallersSample.map((c) => `${c.caller} (${c.samples})`).join(' | ')}`);
        }
      } else if (args.mode === 'interaction') {
        console.log(`Responsiveness: Interaction->Paint=${m.interactionToPaintMs}ms | EventTiming max=${m.maxEventDurationMs ?? 'n/a'}ms (processing=${m.maxEventProcessingMs ?? 'n/a'}ms) | TBT=${m.tbtMs}ms (${m.longTaskCount} long tasks) | CLS delta=${m.clsDelta}`);
        console.log(`Main thread: RecalcStyle=${m.recalcStyleMs}ms (${m.recalcStyleCount}x) | Layout=${m.layoutMs}ms | Script=${m.scriptMs}ms`);
        console.log(`DOM & Network: nodes ${m.domNodesBefore} -> ${m.domNodesAfter} (${m.domNodesDelta >= 0 ? '+' : ''}${m.domNodesDelta}) | heap=${m.jsHeapAfterMB} MB | triggered=${m.triggeredRequests} req (${m.triggeredTransferKB} KB, ${m.duplicateRequestCount} dup)`);
      } else {
        console.log(`Pre-trigger: modalMounted=${m.preTriggerModalMounted} | activeVideos=${m.preTriggerActiveVideos}`);
        const transferNote = m.triggerMode === 'url-reload'
          ? `reload total=${m.modalTransferKB} KB (delta vs baseline=${m.modalDeltaKB} KB)`
          : `modal transfer=${m.modalTransferKB} KB`;
        console.log(`Open -> Ready: ${m.openToReadyMs}ms (${m.modalReadyMediaCount} media) | ${transferNote} (${m.modalRequests} req; img=${m.modalImageKB} KB, media=${m.modalMediaKB} KB, 3p=${m.modalThirdPartyKB} KB)`);
        console.log(`Active (${args.activeMs}ms): FPS=${m.activeAvgFps} | Janky=${m.activeJankyFramePct}% | app rAF=${m.activeAppRafPerSec}/s | RecalcStyle=${m.activeRecalcStyleMs}ms (${m.activeRecalcStyleCount}x) | Layout=${m.activeLayoutMs}ms | Script=${m.activeScriptMs}ms`);
        console.log(`Post-close (${args.idleMs}ms): stillMounted=${m.postCloseModalMounted} | activeVideos=${m.postCloseActiveVideos} | residual rAF=${m.postCloseAppRafPerSec}/s`);
        if (m.postCloseRafTopCallersSample?.length > 0 && m.postCloseAppRafPerSec > 2) {
          console.log(`Post-close rAF top callers: ${m.postCloseRafTopCallersSample.map((c) => `${c.caller} (${c.samples})`).join(' | ')}`);
        }
      }
    }
  } finally {
    if (server) await server.close();
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
