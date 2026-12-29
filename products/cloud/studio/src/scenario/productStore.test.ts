// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRODUCT_CARRY_COLLECTOR_SOURCE, SERVER_PRODUCT_LIBRARY_META, studioProductsApiPath, type StudioProduct } from '../../../shared/studio-products';
import { dispatchPrivateAccountChanged, setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { safeLocalStorage } from '../utils/safeStorage';
import { readProducts, restoreHandoffProducts, saveProduct } from './productLibrary';
import { currentStudioProducts, refreshStudioProducts, saveStudioProduct, subscribeStudioProducts } from './productStore';

const LOCAL_KEY = 'openmotion.studio.products.v1';

const product = (id: string, createdAt = 1): StudioProduct => ({
  id,
  name: `Product ${id}`,
  url: '',
  description: 'Example',
  images: [{ assetId: `asset-${id}`, versionId: `version-${id}`, name: 'Photo' }],
  createdAt,
});

type Call = { path: string; method: string; body: unknown };

/** A product library behind `fetch`, keyed by account scope through the `scope` closure. */
function stubLibrary(options: { failImport?: boolean; capacity?: number } = {}) {
  const rows = new Map<string, StudioProduct>();
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined;
    calls.push({ path, method, body });
    const list = () => [...rows.values()].sort((a, b) => b.createdAt - a.createdAt);
    if (path === studioProductsApiPath('import') && method === 'POST') {
      if (options.failImport) return new Response('{}', { status: 503 });
      let overLimit = 0;
      for (const item of (body as { products: StudioProduct[] }).products) {
        if (rows.has(item.id)) continue;
        if (rows.size >= (options.capacity ?? Infinity)) overLimit += 1;
        else rows.set(item.id, item);
      }
      return Response.json({ imported: 0, skipped: 0, invalid: 0, overLimit, products: list() });
    }
    if (path === studioProductsApiPath() && method === 'POST') {
      rows.set((body as StudioProduct).id, body as StudioProduct);
      return Response.json({ product: body }, { status: 201 });
    }
    if (path === studioProductsApiPath()) return Response.json({ products: list() });
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { rows, calls, fetchMock };
}

function enableServerLibrary() {
  document.head.insertAdjacentHTML('beforeend', SERVER_PRODUCT_LIBRARY_META);
}

describe('My products storage', () => {
  beforeEach(() => {
    safeLocalStorage()?.clear();
    document.head.innerHTML = '';
    setCachedCloudDisklessMode(true);
    setCloudAuthHint(null);
    setPrivateSwrIdentity(null);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setPrivateSwrIdentity(null);
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    document.head.innerHTML = '';
  });

  it('keeps the browser list and makes no request while the merged-site switch is off', async () => {
    const { fetchMock } = stubLibrary();
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    saveProduct(product('local-1'));
    expect(currentStudioProducts().map(item => item.id)).toEqual(['local-1']);
    expect((await refreshStudioProducts()).map(item => item.id)).toEqual(['local-1']);
    expect((await saveStudioProduct(product('local-2', 2))).map(item => item.id)).toEqual(['local-2', 'local-1']);
    expect(readProducts().map(item => item.id)).toEqual(['local-2', 'local-1']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the browser list for guests while the switch is on', async () => {
    const { fetchMock } = stubLibrary();
    enableServerLibrary();
    setCloudAuthHint('guest');
    await saveStudioProduct(product('guest-1'));
    expect(currentStudioProducts().map(item => item.id)).toEqual(['guest-1']);
    expect((await refreshStudioProducts()).map(item => item.id)).toEqual(['guest-1']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('imports a signed-in user’s browser list once, keeps it, and then uses the library', async () => {
    const { calls, rows } = stubLibrary();
    enableServerLibrary();
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    saveProduct(product('old-1', 1));
    saveProduct(product('old-2', 2));
    const listener = vi.fn();
    const unsubscribe = subscribeStudioProducts(listener);

    // Before the library answers, the browser list is not shown as the account's list.
    expect(currentStudioProducts()).toEqual([]);
    expect((await refreshStudioProducts()).map(item => item.id)).toEqual(['old-2', 'old-1']);
    expect(calls.map(call => `${call.method} ${call.path}`)).toEqual([`POST ${studioProductsApiPath('import')}`]);
    expect(listener).toHaveBeenCalled();
    expect(currentStudioProducts().map(item => item.id)).toEqual(['old-2', 'old-1']);
    expect(readProducts().map(item => item.id)).toEqual(['old-2', 'old-1']);

    await refreshStudioProducts();
    expect(calls.map(call => call.method)).toEqual(['POST', 'GET']);

    await saveStudioProduct(product('new-1', 3));
    expect(rows.has('new-1')).toBe(true);
    expect(readProducts().map(item => item.id)).toEqual(['old-2', 'old-1']);
    expect(currentStudioProducts().map(item => item.id)).toEqual(['new-1', 'old-2', 'old-1']);
    unsubscribe();
  });

  it('retries the import on the next load when it fails, still showing the library', async () => {
    const { calls } = stubLibrary({ failImport: true });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    enableServerLibrary();
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    saveProduct(product('old-1'));
    expect(await refreshStudioProducts()).toEqual([]);
    await refreshStudioProducts();
    expect(calls.map(call => call.method)).toEqual(['POST', 'GET', 'POST', 'GET']);
  });

  it('keeps products a full library rejected pending until there is room', async () => {
    const library = stubLibrary({ capacity: 1 });
    enableServerLibrary();
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    saveProduct(product('old-1', 1));
    saveProduct(product('old-2', 2));
    expect((await refreshStudioProducts()).map(item => item.id)).toEqual(['old-2']);
    // Not marked as imported: the browser list is still collected and offered again.
    expect(library.calls.map(call => call.method)).toEqual(['POST']);
    library.rows.clear();
    await refreshStudioProducts();
    expect(library.calls.map(call => call.method)).toEqual(['POST', 'POST']);
  });

  it('switches between the library and the browser list as the visitor signs in and out', async () => {
    const { rows } = stubLibrary();
    enableServerLibrary();
    rows.set('server-1', product('server-1'));
    setCloudAuthHint('guest');
    saveProduct(product('guest-1'));
    expect(currentStudioProducts().map(item => item.id)).toEqual(['guest-1']);

    setCloudAuthHint(null);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    // Signing in clears the guest's browser list, as it did before the library existed.
    expect(readProducts()).toEqual([]);
    expect((await refreshStudioProducts()).map(item => item.id)).toEqual(['server-1']);

    setPrivateSwrIdentity(null);
    dispatchPrivateAccountChanged(true);
    setCloudAuthHint('guest');
    expect(currentStudioProducts()).toEqual([]);
    expect(await refreshStudioProducts()).toEqual([]);
  });
});

describe('My products in the legacy host hand-off', () => {
  beforeEach(() => {
    safeLocalStorage()?.clear();
    document.head.innerHTML = '';
    setCachedCloudDisklessMode(true);
    setCloudAuthHint(null);
    setPrivateSwrIdentity(null);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    document.head.innerHTML = '';
  });

  const SCOPE_A = 'user-a:workspace-a';
  // Evaluated exactly as the hand-off page inlines it.
  const collect = () => (new Function(`return (${PRODUCT_CARRY_COLLECTOR_SOURCE});`)() as (win: Window) => StudioProduct[])(window);

  it('collects the signed-in account’s list, newest first, and nothing for guests', () => {
    expect(collect()).toEqual([]);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    saveProduct(product('one', 1));
    saveProduct(product('two', 2));
    const storage = safeLocalStorage()!;
    storage.setItem(LOCAL_KEY, JSON.stringify([...JSON.parse(storage.getItem(LOCAL_KEY)!), { id: 'broken' }]));
    expect(collect().map(item => item.id)).toEqual(['two', 'one']);
    storage.setItem(LOCAL_KEY, '{not json');
    expect(collect()).toEqual([]);
  });

  it('collects nothing once the list was imported into the library', async () => {
    stubLibrary();
    enableServerLibrary();
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    saveProduct(product('one'));
    await refreshStudioProducts();
    expect(collect()).toEqual([]);
  });

  it('imports carried products for the carried account scope and drops them afterwards', async () => {
    const { calls } = stubLibrary();
    enableServerLibrary();
    expect(restoreHandoffProducts([product('carried-1'), { id: 'broken' }], SCOPE_A)).toBe(1);
    expect(restoreHandoffProducts('not a list', SCOPE_A)).toBe(1);
    expect(restoreHandoffProducts([product('other')], 'user-b:workspace-b')).toBe(1);
    // Products without an account scope cannot be attributed and are not kept.
    expect(restoreHandoffProducts([product('orphan')], null)).toBe(0);
    // The first sign-in on the new host does not discard what was carried.
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    expect((await refreshStudioProducts()).map(item => item.id)).toEqual(['carried-1']);
    expect(calls[0].body).toMatchObject({ expectedScope: SCOPE_A });
    expect((calls[0].body as { products: StudioProduct[] }).products.map(item => item.id)).toEqual(['carried-1']);
    expect(restoreHandoffProducts([], SCOPE_A)).toBe(0);
    // Another account's carried products stay until this account signs out.
    expect(restoreHandoffProducts([], 'user-b:workspace-b')).toBe(1);
    setPrivateSwrIdentity(null);
    dispatchPrivateAccountChanged(true);
    expect(restoreHandoffProducts([], 'user-b:workspace-b')).toBe(0);
  });

  it('never imports carried products into a different account or workspace', async () => {
    const { calls } = stubLibrary();
    enableServerLibrary();
    restoreHandoffProducts([product('carried-1')], SCOPE_A);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-b' });
    expect(await refreshStudioProducts()).toEqual([]);
    expect(calls.map(call => call.method)).toEqual(['GET']);
  });
});
