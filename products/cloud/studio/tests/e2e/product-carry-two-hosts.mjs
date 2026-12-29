// Run against a local dev backend with the same configuration as draft-carry-two-hosts.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createBrowserSession } from '../../../src/auth/session.ts';
import { createPgAuthStore } from '../../../src/auth/store.ts';
import { parseConfig } from '../../../src/infra/config.ts';
import { createDbHandle } from '../../../src/db/client.ts';
import { ACCOUNT_SCOPE_STORAGE_KEY, STUDIO_PRODUCTS_STORAGE_KEY, studioProductsApiPath } from '../../../shared/studio-products.ts';
import { OLD_ORIGIN, NEW_ORIGIN, AUTH_PREFIX, startHosts, stopHosts, storageProbe, until } from './handoff-hosts.mjs';

const browser = await chromium.launch();
try {
  await startHosts();
  const now = Date.now();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const storage = await storageProbe(context, page, [ACCOUNT_SCOPE_STORAGE_KEY]);
  await page.goto(`${OLD_ORIGIN}/agent`, { waitUntil: 'networkidle' });
  const product = { id: randomUUID(), name: 'Ceramic mug', images: [], description: 'Blue glaze', url: '', createdAt: now };
  await storage.write(OLD_ORIGIN, true, STUDIO_PRODUCTS_STORAGE_KEY, JSON.stringify([product]));
  const before = await storage.read(OLD_ORIGIN);
  assert.ok(before[ACCOUNT_SCOPE_STORAGE_KEY], 'the old host has a signed-in account scope');
  await page.goto(`${NEW_ORIGIN}/studio/agent`, { waitUntil: 'networkidle' });
  const libraryUrl = `${NEW_ORIGIN}/studio/_api/site${studioProductsApiPath()}`;
  const hasProduct = async () => {
    const response = await context.request.get(libraryUrl);
    assert.equal(response.status(), 200);
    return (await response.json()).products.some(item => item.id === product.id && item.name === product.name);
  };
  assert.equal(await hasProduct(), false, 'the browser-only product is absent before handoff');
  await storage.write(NEW_ORIGIN, false, 'og:draft-carry-expected', String(Date.now()));
  await page.goto(`${NEW_ORIGIN}${AUTH_PREFIX}/auth/legacy-handoff/start?returnTo=${encodeURIComponent('/studio/agent')}`);
  await page.waitForURL(url => url.origin === NEW_ORIGIN && url.pathname === '/studio/agent');
  await page.waitForLoadState('networkidle');
  // Query the real library through the gateway, then switch the browser to a different database-backed session.
  await until(hasProduct, 'carried product is stored in the merged library');
  const { DATABASE_URL: connectionString, AUTH_MODE } = parseConfig();
  assert.equal(AUTH_MODE, 'dev');
  assert.ok(connectionString && ['localhost', '127.0.0.1'].includes(new URL(connectionString).hostname), 'use a local test database');
  const handle = createDbHandle({ connectionString });
  try {
    const store = createPgAuthStore(handle.db);
    const other = await store.upsertOidcUserAndWorkspace({ oidcSub: 'handoff-other', displayName: 'Other owner' });
    const session = await createBrowserSession(store, { userId: other.user.id, workspaceId: other.workspace.id, ttlSec: 60 });
    await context.addCookies([{ name: 'om_session', value: session.token, url: NEW_ORIGIN, httpOnly: true }]);
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal((await storage.read(NEW_ORIGIN))[ACCOUNT_SCOPE_STORAGE_KEY], `${other.user.id}:${other.workspace.id}`);
    assert.equal(await hasProduct(), false, 'a different account cannot see the imported product');
    await context.clearCookies({ name: 'om_session' });
    assert.equal(await hasProduct(), true, 'the original owner still has the product');
    const cleanup = await context.request.delete(`${libraryUrl}/${product.id}`, { headers: { Origin: NEW_ORIGIN } });
    assert.equal(cleanup.status(), 204);
  } finally {
    await handle.pool.end();
  }
  console.log('PASS product handoff and account isolation');
} finally {
  await browser.close();
  stopHosts();
}
