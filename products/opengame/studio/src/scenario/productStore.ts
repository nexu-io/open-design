/**
 * Where "My products" lives for the current visitor.
 *
 * While the Studio document carries the server product library element (the merged-site switch is on), a signed-in
 * user's list is the product library API, the same on every host. The first time, the browser list and any products
 * carried from the legacy host are imported; the browser list is kept. Guests, and every visitor while the switch is
 * off, keep the browser list exactly as before.
 */
import { useEffect, useRef } from 'react';
import { SERVER_PRODUCT_LIBRARY_META_NAME, STUDIO_PRODUCT_LIMITS, studioProductsApiPath, type StudioProduct } from '../../../shared/studio-products';
import { getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch, subscribePrivateSwrIdentity } from '../motion/swrCache';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import { studioApiFetch } from '../utils/studioApiFetch';
import { clearCarriedProducts, markProductsImported, productsToImport, readProducts, saveProduct } from './productLibrary';

type ProductList = { products: StudioProduct[] };
type ImportResult = ProductList & { overLimit?: number };

function serverProductLibraryEnabled(): boolean {
  return Boolean(globalThis.document?.head?.querySelector(`meta[name="${SERVER_PRODUCT_LIBRARY_META_NAME}"][content="server"]`));
}

/** The signed-in account whose products live in the library, or null while they stay in this browser. */
function libraryScope(): string | null {
  if (!serverProductLibraryEnabled() || isKnownCloudGuest()) return null;
  return getPrivateSwrIdentity();
}

let snapshot: { scope: string; products: StudioProduct[] } | null = null;
let loading: { scope: string; promise: Promise<StudioProduct[]> } | null = null;
const listeners = new Set<() => void>();
let identityUnsubscribe: (() => void) | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function setSnapshot(scope: string, products: StudioProduct[]): void {
  if (libraryScope() !== scope) return; // The account changed while the request was running.
  snapshot = { scope, products };
  notify();
}

async function requestLibrary<T>(child: string | undefined, init: RequestInit = {}): Promise<T> {
  const response = await studioApiFetch(studioProductsApiPath(child), {
    ...init,
    headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!response.ok) throw new Error(`Product library request failed with status ${response.status}`);
  return await response.json() as T;
}

/** Imports what this browser still holds for the account; returns the library afterwards, or null if nothing was sent. */
async function importBrowserProducts(scope: string, carriedOnly = false): Promise<StudioProduct[] | null> {
  const pending = productsToImport(scope, carriedOnly);
  if (!pending.length) return null;
  let list: StudioProduct[] | null = null;
  let rejected = 0;
  for (let start = 0; start < pending.length; start += STUDIO_PRODUCT_LIMITS.importBatch) {
    const products = pending.slice(start, start + STUDIO_PRODUCT_LIMITS.importBatch);
    const result = await requestLibrary<ImportResult>('import', { method: 'POST', body: JSON.stringify({ expectedScope: scope, products }) });
    list = result.products;
    rejected += Number(result.overLimit) || 0;
  }
  // A full library leaves products behind; keep them pending so a later load imports them once there is room.
  // Invalid products can never be imported and do not hold the marker back.
  if (!rejected) {
    if (carriedOnly) clearCarriedProducts(scope);
    else if (libraryScope() === scope) markProductsImported(scope);
  }
  return list;
}

/** Import only the old host's scoped list. The destination browser list may belong to another account. */
export async function importHandoffProducts(scope: string): Promise<void> {
  if (!serverProductLibraryEnabled()) return;
  const products = await importBrowserProducts(scope, true);
  if (products) setSnapshot(scope, products);
}

async function loadLibrary(scope: string): Promise<StudioProduct[]> {
  try {
    const imported = await importBrowserProducts(scope);
    if (imported) return imported;
  } catch (error) {
    // The browser list stays unmarked, so the next load imports it again; still show what the library has.
    console.warn('[products] Could not import the browser product list', error);
  }
  return (await requestLibrary<ProductList>(undefined)).products;
}

function watchIdentity(): void {
  identityUnsubscribe ??= subscribePrivateSwrIdentity(() => {
    snapshot = null;
    loading = null;
    notify();
  });
}

/** The list as currently known, newest first; call `refreshStudioProducts` to load the library. */
export function currentStudioProducts(): StudioProduct[] {
  const scope = libraryScope();
  if (!scope) return readProducts();
  return snapshot?.scope === scope ? snapshot.products : [];
}

export function subscribeStudioProducts(listener: () => void): () => void {
  watchIdentity();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Loads the current list; for a signed-in user of the library this imports the browser list first. */
export function refreshStudioProducts(): Promise<StudioProduct[]> {
  const scope = libraryScope();
  if (!scope) return Promise.resolve(readProducts());
  watchIdentity();
  if (loading?.scope === scope) return loading.promise;
  const promise = loadLibrary(scope).then((products) => {
    setSnapshot(scope, products);
    return products;
  }).finally(() => {
    if (loading?.promise === promise) loading = null;
  });
  loading = { scope, promise };
  return promise;
}

/** Saves a new product and returns the list, newest first. */
export async function saveStudioProduct(product: StudioProduct): Promise<StudioProduct[]> {
  const scope = libraryScope();
  if (!scope) return saveProduct(product);
  await requestLibrary<{ product: StudioProduct }>(undefined, { method: 'POST', body: JSON.stringify(product) });
  const known = snapshot?.scope === scope ? snapshot.products : [];
  const products = [product, ...known.filter(item => item.id !== product.id)];
  setSnapshot(scope, products);
  return products;
}

/** The saved product with this name, from the list as currently known. */
export function findStudioProduct(name: string): StudioProduct | null {
  return name ? currentStudioProducts().find(product => product.name === name) ?? null : null;
}

/**
 * A brief names its product; for a signed-in user of the library the list may still be loading when the studio
 * opens. Loads it when the product is not known yet and reports the match for the same account.
 */
export function useLibraryProduct(name: string, onFound: (product: StudioProduct) => void): void {
  const found = useRef(onFound);
  found.current = onFound;
  useEffect(() => {
    if (!name || findStudioProduct(name)) return;
    const epoch = getPrivateStorageEpoch();
    refreshStudioProducts()
      .then((list) => {
        const match = list.find(product => product.name === name);
        if (match && isCurrentPrivateStorageEpoch(epoch)) found.current(match);
      })
      .catch((error: unknown) => console.warn('[products] Could not load My products', error));
  }, [name]);
}
