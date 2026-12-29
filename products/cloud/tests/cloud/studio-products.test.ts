/**
 * "My products" library: the HTTP routes behind the shared auth middleware (session, CSRF origin, scopes, roles,
 * owner isolation), bulk import deduplication and the merged-site switch. The PostgreSQL store, migration and rollback
 * run in `db-migrations-contract.test.ts` with the other database checks.
 */
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { Hono } from 'hono';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { SERVER_PRODUCT_LIBRARY_META, STUDIO_PRODUCT_LIMITS, studioProductsApiPath, type StudioProduct } from '../../shared/studio-products.ts';
import { InMemoryAuthStore, createBrowserSession, createPat } from '../../src/auth/index.ts';
import { createAuthMiddleware, type AuthEnv } from '../../src/auth/middleware.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import type { Database } from '../../src/db/client.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime } from './merged-site-harness.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { MERGED_SITE_ORIGIN_HEADER } from '../../src/infra/merged-site.ts';
import { injectServerProductLibraryMeta, mountStudioProductRoutes } from '../../src/routes/studio-products.ts';
import type { StudioProductStore } from '../../src/services/studio-products.ts';

const ORIGIN = 'https://apps.example.test';
const MERGED_ORIGIN = 'https://site.example.test';

function config(env: Record<string, string> = {}) {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: ORIGIN,
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://idp.example.test/oauth',
    OIDC_CLIENT_ID: 'products-test-client',
    OIDC_CLIENT_SECRET: 'products-test-secret',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    PAT_AUTH_ENABLED: 'true',
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/products_test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    ...env,
  });
}

/** Same contract as the PostgreSQL store, kept in memory for the route tests. */
function memoryStore(): StudioProductStore & { rows: Map<string, StudioProduct> } {
  const rows = new Map<string, StudioProduct>();
  const key = (owner: CloudDataOwner, id: string) => `${owner.workspaceId}/${owner.userId}/${id}`;
  const owned = (owner: CloudDataOwner) => [...rows.entries()]
    .filter(([k]) => k.startsWith(`${owner.workspaceId}/${owner.userId}/`)).map(([, v]) => v);
  return {
    rows,
    async list(owner) { return owned(owner).sort((a, b) => b.createdAt - a.createdAt); },
    async create(owner, product) {
      if (rows.has(key(owner, product.id))) throw new CloudError('VERSION_CONFLICT', 'exists', { status: 409 });
      rows.set(key(owner, product.id), product);
      return product;
    },
    async update(owner, product) {
      const current = rows.get(key(owner, product.id));
      if (!current) throw new CloudError('NOT_FOUND', 'Product not found', { status: 404 });
      const next = { ...product, createdAt: current.createdAt };
      rows.set(key(owner, product.id), next);
      return next;
    },
    async remove(owner, id) { return rows.delete(key(owner, id)); },
    async importMany(owner, products) {
      let imported = 0;
      let skipped = 0;
      for (const product of products) {
        if (rows.has(key(owner, product.id))) skipped += 1;
        else { rows.set(key(owner, product.id), product); imported += 1; }
      }
      return { imported, skipped, overLimit: 0 };
    },
  };
}

const product = (id: string, overrides: Partial<StudioProduct> = {}): StudioProduct => ({
  id,
  name: `Product ${id}`,
  url: 'https://shop.example.test/item',
  description: 'Soft cotton tee',
  images: [{ assetId: `asset-${id}`, versionId: `version-${id}`, name: 'Front' }],
  createdAt: 1_700_000_000_000,
  ...overrides,
});

async function setup() {
  const cfg = config({ APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
  const authStore = new InMemoryAuthStore();
  const store = memoryStore();
  const app = new Hono<AuthEnv>();
  // As in the API application: the merged-site translation runs ahead of every other middleware.
  installMergedSite(app, cfg);
  mountStudioProductRoutes(app, {
    config: cfg,
    authenticate: createAuthMiddleware({ config: cfg, store: authStore }),
    db: {} as Database,
    store,
  });
  const member = async (role: 'owner' | 'viewer' = 'owner') => {
    const seeded = authStore.seedWorkspace({ role });
    const owner = { workspaceId: seeded.workspace.id, userId: seeded.user.id };
    const session = await createBrowserSession(authStore, owner);
    return {
      owner,
      seeded,
      headers: { Cookie: `om_session=${session.token}`, Origin: ORIGIN, 'Content-Type': 'application/json' },
    };
  };
  const call = (child: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => app.request(studioProductsApiPath(child ? child.slice(1) : undefined), {
    method: init.method ?? 'GET',
    headers: init.headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { app, authStore, store, member, call };
}

describe('studio product routes', () => {
  it('are not mounted and documents are unchanged while the merged-site switch is off', async () => {
    const cfg = config();
    const app = new Hono<AuthEnv>();
    const store = memoryStore();
    mountStudioProductRoutes(app, { config: cfg, authenticate: createAuthMiddleware({ config: cfg, store: new InMemoryAuthStore() }), db: {} as Database, store });
    assert.equal(app.routes.length, 0);
    assert.equal((await app.request(studioProductsApiPath())).status, 404);
    assert.equal((await app.request(studioProductsApiPath('import'), { method: 'POST', body: '{}' })).status, 404);
    const html = '<html><head><title>x</title></head></html>';
    assert.equal(injectServerProductLibraryMeta(html, cfg), html);
    assert.equal(
      injectServerProductLibraryMeta(html, config({ APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN })),
      html.replace('</head>', `${SERVER_PRODUCT_LIBRARY_META}</head>`),
    );
  });

  it('require a session and a same-origin request for every change', async () => {
    const { call, member, store } = await setup();
    assert.equal((await call('')).status, 401);
    assert.equal((await call('', { method: 'POST', body: product('a'), headers: { 'Content-Type': 'application/json' } })).status, 401);
    const a = await member();
    for (const origin of ['https://evil.example.test', MERGED_ORIGIN, 'null']) {
      const res = await call('', { method: 'POST', body: product('a'), headers: { ...a.headers, Origin: origin } });
      assert.equal(res.status, 403, origin);
    }
    const { Origin: _origin, ...withoutOrigin } = a.headers;
    assert.equal((await call('/import', { method: 'POST', body: { products: [product('a')] }, headers: withoutOrigin })).status, 403);
    assert.equal((await call('/a', { method: 'DELETE', headers: { ...a.headers, Origin: 'https://evil.example.test' } })).status, 403);
    assert.equal(store.rows.size, 0);
  });

  it('accept writes from the merged host only when its gateway marked the request', async () => {
    const { call, member, store } = await setup();
    const a = await member();
    const merged = { ...a.headers, Origin: MERGED_ORIGIN, [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN };
    assert.equal((await call('', { method: 'POST', body: product('m1'), headers: merged })).status, 201);
    const imported = await call('/import', { method: 'POST', body: { expectedScope: `${a.owner.userId}:${a.owner.workspaceId}`, products: [product('m2')] }, headers: merged });
    assert.equal(imported.status, 200);
    assert.equal((await call('/m1', { method: 'DELETE', headers: merged })).status, 204);
    assert.deepEqual([...store.rows.values()].map(item => item.id), ['m2']);
    // A spoofed gateway header with another origin, or the merged origin without the header, is still rejected.
    for (const headers of [
      { ...a.headers, Origin: 'https://evil.example.test', [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN },
      { ...a.headers, Origin: MERGED_ORIGIN, [MERGED_SITE_ORIGIN_HEADER]: 'https://evil.example.test' },
      { ...a.headers, Origin: MERGED_ORIGIN },
    ]) {
      assert.equal((await call('', { method: 'POST', body: product('m3'), headers })).status, 403, JSON.stringify(headers));
    }
    assert.equal(store.rows.has('m3'), false);
  });

  it('keep each user and workspace in its own library', async () => {
    const { call, member } = await setup();
    const a = await member();
    const b = await member();
    const created = await call('', { method: 'POST', body: product('shared-id'), headers: a.headers });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('cache-control'), 'private, no-store');
    // The same product id is a separate product for another owner.
    assert.equal((await call('', { method: 'POST', body: product('shared-id', { name: 'B' }), headers: b.headers })).status, 201);
    assert.equal((await call('/shared-id', { method: 'PUT', body: { ...product('x'), name: 'Hijacked' }, headers: b.headers })).status, 200);
    assert.equal((await call('/shared-id', { method: 'DELETE', headers: b.headers })).status, 204);
    assert.equal((await call('/shared-id', { method: 'DELETE', headers: b.headers })).status, 404);
    const listA = await (await call('', { headers: a.headers })).json() as { products: StudioProduct[] };
    assert.deepEqual(listA.products.map(item => [item.id, item.name]), [['shared-id', 'Product shared-id']]);
    const listB = await (await call('', { headers: b.headers })).json() as { products: StudioProduct[] };
    assert.deepEqual(listB.products, []);
  });

  it('create, update and delete with validation', async () => {
    const { call, member } = await setup();
    const a = await member();
    assert.equal((await call('', { method: 'POST', body: product('p1'), headers: a.headers })).status, 201);
    assert.equal((await call('', { method: 'POST', body: product('p1'), headers: a.headers })).status, 409);
    for (const invalid of [
      { ...product('bad'), name: '   ' },
      { ...product('bad'), id: '../x' },
      { ...product('bad'), images: Array.from({ length: STUDIO_PRODUCT_LIMITS.images + 1 }, (_, i) => ({ assetId: `a${i}`, versionId: 'v', name: '' })) },
      { ...product('bad'), images: [{ assetId: 'a' }] },
      { ...product('bad'), url: 'x'.repeat(STUDIO_PRODUCT_LIMITS.url + 1) },
      [product('bad')],
    ]) {
      assert.equal((await call('', { method: 'POST', body: invalid, headers: a.headers })).status, 400, JSON.stringify(invalid).slice(0, 80));
    }
    const badJson = await call('', { method: 'POST', headers: a.headers });
    assert.equal(badJson.status, 400);
    const updated = await call('/p1', { method: 'PUT', body: { ...product('ignored'), name: '  Renamed  ', createdAt: 5 }, headers: a.headers });
    assert.equal(updated.status, 200);
    const body = await updated.json() as { product: StudioProduct };
    assert.equal(body.product.id, 'p1');
    assert.equal(body.product.name, 'Renamed');
    assert.equal(body.product.createdAt, 1_700_000_000_000);
    assert.equal((await call('/missing', { method: 'PUT', body: product('missing'), headers: a.headers })).status, 404);
    assert.equal((await call('/p1', { method: 'DELETE', headers: a.headers })).status, 204);
    assert.deepEqual(((await (await call('', { headers: a.headers })).json()) as { products: unknown[] }).products, []);
  });

  it('let viewers and read-only tokens read but not change the library', async () => {
    const { authStore, call, member } = await setup();
    const viewer = await member('viewer');
    assert.equal((await call('', { headers: viewer.headers })).status, 200);
    assert.equal((await call('', { method: 'POST', body: product('v'), headers: viewer.headers })).status, 403);
    assert.equal((await call('/import', { method: 'POST', body: { products: [product('v')] }, headers: viewer.headers })).status, 403);

    const a = await member();
    const auth = { workspaceId: a.owner.workspaceId, userId: a.owner.userId, role: 'owner' as const, scopes: ['assets:read' as const], authMode: 'oidc' as const, authMethod: 'session_cookie' as const };
    const readOnly = await createPat(authStore, auth, { name: 'Read only', scopes: ['assets:read'] });
    const bearer = { Authorization: `Bearer ${readOnly.token}`, 'Content-Type': 'application/json' };
    assert.equal((await call('', { headers: bearer })).status, 200);
    const denied = await call('', { method: 'POST', body: product('t'), headers: bearer });
    assert.equal(denied.status, 403);
    assert.equal(((await denied.json()) as { code: string }).code, 'INSUFFICIENT_SCOPE');
    const projectsOnly = await createPat(authStore, auth, { name: 'Projects', scopes: ['projects:read'] });
    assert.equal((await call('', { headers: { Authorization: `Bearer ${projectsOnly.token}` } })).status, 403);
  });

  it('rejects missing, stale user and stale workspace scopes before importing', async () => {
    const { call, member, store } = await setup();
    const { owner, headers } = await member();
    for (const expectedScope of [undefined, `other:${owner.workspaceId}`, `${owner.userId}:other`]) {
      const body = { expectedScope, products: [product('private')] };
      assert.equal((await call('/import', { method: 'POST', body, headers })).status, 403);
    }
    assert.equal(store.rows.size, 0);
  });

  it('import a browser list once, however often it is sent', async () => {
    const { call, member } = await setup();
    const a = await member();
    const expectedScope = `${a.owner.userId}:${a.owner.workspaceId}`;
    const list = [product('one'), product('two', { createdAt: 1_700_000_000_500 }), { id: 'broken' }, product('one')];
    const first = await call('/import', { method: 'POST', body: { expectedScope, products: list }, headers: a.headers });
    assert.equal(first.status, 200);
    const firstBody = await first.json() as { imported: number; skipped: number; invalid: number; products: StudioProduct[] };
    assert.deepEqual([firstBody.imported, firstBody.skipped, firstBody.invalid], [2, 1, 1]);
    assert.deepEqual(firstBody.products.map(item => item.id), ['two', 'one']);
    // An edit on the server is not overwritten by a later import of the old browser copy.
    await call('/one', { method: 'PUT', body: { ...product('one'), name: 'Edited on the server' }, headers: a.headers });
    const again = await (await call('/import', { method: 'POST', body: { expectedScope, products: list }, headers: a.headers })).json() as typeof firstBody;
    assert.deepEqual([again.imported, again.skipped], [0, 3]);
    assert.equal(again.products.find(item => item.id === 'one')?.name, 'Edited on the server');
    assert.equal((await call('/import', { method: 'POST', body: { expectedScope, products: 'nope' }, headers: a.headers })).status, 400);
    const tooMany = Array.from({ length: STUDIO_PRODUCT_LIMITS.importBatch + 1 }, (_, i) => product(`p${i}`));
    assert.equal((await call('/import', { method: 'POST', body: { expectedScope, products: tooMany }, headers: a.headers })).status, 400);
  });
});

describe('studio product routes in the API application', () => {
  let runtimeRoot = '';
  before(async () => { runtimeRoot = await createMergedSiteTestRuntime(); });
  after(() => rm(runtimeRoot, { recursive: true, force: true }));

  it('exist only while the merged origin is configured, behind the shared session check', async () => {
    const off = createMergedSiteTestApp(runtimeRoot);
    assert.equal(off.routes.some(route => route.path.startsWith(studioProductsApiPath())), false);
    const on = createMergedSiteTestApp(runtimeRoot, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
    for (const [path, method] of [[studioProductsApiPath(), 'GET'], [studioProductsApiPath('import'), 'POST'], [studioProductsApiPath('p1'), 'DELETE']] as const) {
      const response = await on.request(path, { method, headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{"products":[]}' } : {}) });
      assert.equal(response.status, 401, `${method} ${path}`);
    }
  });
});
