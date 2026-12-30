/** Shared setup for the merged-site document tests. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { text } from 'node:stream/consumers';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import type { AuthKeyValueCache, AuthStore, OidcService } from '../../src/auth/index.ts';
import { createApiApp, type CreateApiAppDeps, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { SERVER_PRODUCT_LIBRARY_META } from '../../shared/studio-products.ts';

export const FIXTURE_DIR = fileURLToPath(new URL('./fixtures/merged-site/', import.meta.url));
export const SNAPSHOT_PATH = path.join(FIXTURE_DIR, 'default-off.snapshot.json');
export const PUBLIC_ORIGIN = 'https://apps.example.test';
export const MERGED_ORIGIN = 'https://site.example.test';
export const PROJECT_ID = '10000000-0000-4000-8000-000000000001';
export const SESSION_ID = '20000000-0000-4000-8000-000000000002';

export const MERGED_SITE_BASE_ENV: Readonly<Record<string, string>> = {
  NODE_ENV: 'test',
  WORKER_ROLE: 'api',
  APP_PRODUCT: 'opengame',
  APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
  AUTH_MODE: 'oidc',
  OIDC_ISSUER: 'https://idp.example.test/oauth',
  OIDC_CLIENT_ID: 'merged-site-test-client',
  OIDC_CLIENT_SECRET: 'merged-site-test-secret',
  SESSION_SECRET: '0'.repeat(32),
  MODEL_GATEWAY_MODE: 'mock',
  OPENDESIGN_PRICING_URL: 'https://site.example.test/pricing',
  DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/merged_site_test',
  REDIS_URL: 'redis://127.0.0.1:6379',
};

/** Deterministic OIDC start so login Set-Cookie and Location can be compared byte for byte. */
const fixedOidc = {
  async prepareSilentSession() {},
  async startLogin(returnTo: string, options: { callbackUrl?: string; prompt?: string | null } = {}) {
    const prompt = options.prompt === 'none' ? '&prompt=none' : '';
    const callback = options.callbackUrl ? `&redirect_uri=${encodeURIComponent(options.callbackUrl)}` : '';
    return {
      authorizationUrl: `https://idp.example.test/oauth/authorize?state=fixed-state&return=${encodeURIComponent(returnTo)}${callback}${prompt}`,
      txCookieValue: 'fixed-transaction',
      state: 'fixed-state',
    };
  },
} as unknown as OidcService;

export async function createMergedSiteTestRuntime(): Promise<string> {
  const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'om-merged-site-'));
  await mkdir(path.join(runtimeRoot, 'studio/build/editor-assets'), { recursive: true });
  await copyFile(path.join(FIXTURE_DIR, 'index.html'), path.join(runtimeRoot, 'studio/build/index.html'));
  await writeFile(path.join(runtimeRoot, 'studio/build/editor-assets/index-fixture.js'), 'console.log("fixture");', 'utf8');
  return runtimeRoot;
}

export function createMergedSiteTestApp(
  runtimeRoot: string,
  env: Record<string, string | undefined> = {},
  authStore?: AuthStore,
  authCache?: AuthKeyValueCache,
  overrides?: Pick<CreateApiAppDeps, 'lens' | 'logger' | 'oidc'> & Partial<Pick<CreateApiAppDeps, 'storage'>>,
) {
  const eventBus = { publish: async () => {}, subscribe: () => () => {}, checkHealth: async () => true };
  return createApiApp({
    config: parseConfig({ ...MERGED_SITE_BASE_ENV, ...env }),
    db: {} as unknown as Database,
    storage: {} as unknown as StoragePort,
    queues: {} as unknown as ApiQueuesPort,
    eventBus: eventBus as unknown as ApiEventBusPort,
    oidc: fixedOidc,
    ...overrides,
    authStore,
    authCache,
    // Pin the build identity the tracking config embeds, so the document does not depend on the checkout's commit.
    trackingEnv: { NODE_ENV: 'test', APP_COMMIT: '0000000' },
    runtimeRoot,
    disableWelcomeBootstrap: true,
  }).app;
}

export interface SnapshotRequest {
  readonly name: string;
  readonly path: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
}

/** Requests whose document, cookies and redirects the merged-site work touches. */
export const SNAPSHOT_REQUESTS: readonly SnapshotRequest[] = [
  { name: 'home', path: '/' },
  { name: 'home head', path: '/', method: 'HEAD' },
  { name: 'index document', path: '/index.html' },
  { name: 'agent with an expired sign-in probe', path: '/agent', headers: { cookie: 'om_oidc_probe=interactive.x.0.y' } },
  { name: 'editor with bearer preload', path: `/editor/${PROJECT_ID}?session=${SESSION_ID}`, headers: { authorization: 'Bearer test-token' } },
  { name: 'game studio', path: '/studios/game?game=demo' },
  { name: 'unknown route', path: '/not-a-studio-route' },
  { name: 'legacy agent redirect', path: '/super-agent?mode=game' },
  { name: 'login', path: '/auth/login?returnTo=%2Fagent' },
  { name: 'guest upgrade handoff', path: '/auth/upgrade-handoff?targetPath=%2Fpricing' },
  { name: 'logout', path: '/auth/logout', method: 'POST', headers: { origin: PUBLIC_ORIGIN } },
  { name: 'session', path: '/auth/session' },
  { name: 'static asset', path: '/editor-assets/index-fixture.js' },
];

/** Header sets a request may carry that must not switch the merged site on. */
export const OLD_HOST_HEADER_VARIANTS: Readonly<Record<string, Record<string, string>>> = {
  plain: {},
  'spoofed merged origin': { 'x-od-public-origin': MERGED_ORIGIN, 'x-forwarded-host': 'site.example.test' },
};

/** Values that are random per request on every branch; only these are masked before comparison. */
const PER_REQUEST_HEADERS = new Set(['traceparent', 'x-request-id']);
const RANDOM_COOKIE_VALUE = /^(om_oidc_intent=)[A-Za-z0-9_-]+/;

export async function captureResponse(app: ReturnType<typeof createMergedSiteTestApp>, request: SnapshotRequest, extra: Record<string, string>) {
  const response = await app.request(request.path, {
    method: request.method ?? 'GET',
    headers: { ...request.headers, ...extra },
  });
  const headers: Record<string, string> = {};
  for (const [name, value] of response.headers) {
    if (name !== 'set-cookie') headers[name] = PER_REQUEST_HEADERS.has(name) ? '<per-request>' : value;
  }
  return {
    status: response.status,
    headers: Object.fromEntries(Object.entries(headers).sort(([a], [b]) => a.localeCompare(b))),
    setCookie: response.headers.getSetCookie().map(cookie => cookie.replace(RANDOM_COOKIE_VALUE, '$1<random>')),
    location: response.headers.get('location'),
    body: await response.text(),
  };
}

/** The Studio document handler's Vary includes the country headers; only its responses carry document elements. */
export const isStudioDocumentResponse = (response: CapturedResponse): boolean => Boolean(response.headers.vary?.includes('X-Country-Code'));

type CapturedResponse = Awaited<ReturnType<typeof captureResponse>>;

/**
 * While the merged origin is configured, every Studio document (on either host) also carries the server product
 * library element. Asserts it appears exactly once before `</head>` with a matching length and ETag, then returns the
 * response as it would be without it, so the remaining bytes can be compared with the base snapshot.
 */
export function withoutServerProductLibraryMeta(actual: CapturedResponse, base: CapturedResponse, name: string): CapturedResponse {
  if (!isStudioDocumentResponse(base)) {
    assert.ok(!actual.body.includes(SERVER_PRODUCT_LIBRARY_META), name);
    return actual;
  }
  const headers = { ...actual.headers };
  if (base.headers['content-length'] !== undefined) {
    const length = Number(headers['content-length']);
    if (actual.body) assert.equal(length, Buffer.byteLength(actual.body), name);
    else assert.ok(length >= Number(base.headers['content-length']) + Buffer.byteLength(SERVER_PRODUCT_LIBRARY_META), name);
    headers['content-length'] = base.headers['content-length'];
  }
  let body = actual.body;
  if (body) {
    assert.equal(body.split(SERVER_PRODUCT_LIBRARY_META).length, 2, name);
    assert.ok(body.indexOf(SERVER_PRODUCT_LIBRARY_META) < body.indexOf('</head>'), name);
    if (headers.etag) {
      const digest = createHash('sha256').update(body).digest('hex');
      assert.match(headers.etag, new RegExp(`^"sha256:${digest}:[a-zA-Z0-9_-]{43}"$`), name);
      const sameOrigin = headers['reporting-endpoints'] === base.headers['reporting-endpoints'];
      assert.equal(headers.etag.split(':')[2] === base.headers.etag.split(':')[2], sameOrigin, name);
    }
    body = body.replace(SERVER_PRODUCT_LIBRARY_META, '');
  }
  if (base.headers.etag !== undefined) {
    assert.notEqual(headers.etag, base.headers.etag, name);
    headers.etag = base.headers.etag;
  }
  return { ...actual, headers, body };
}

// Exercise the Node adapter and its IncomingMessage, which app.request() does not provide.
export function studioHttpRequest(port: number, path: string, method: string, headers: Record<string, string>, body?: string) {
  return new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers }, res => {
      text(res).then(body => resolve({ status: res.statusCode, body }), reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}
