/**
 * My products: a product added once (photos, name, link, details) is reused by every
 * product studio. Photos are real workspace assets. This module keeps the list in this
 * browser; while the merged-site switch is on, `productStore` keeps a signed-in user's list
 * in the product library API instead and imports the browser list once.
 */
import {
  IMPORTED_PRODUCTS_MARKER_PREFIX,
  normalizeStudioProduct,
  STUDIO_PRODUCT_LIMITS,
  STUDIO_PRODUCTS_STORAGE_KEY,
  type StudioProduct,
} from '../../../shared/studio-products';
import { HANDOFF_PRODUCTS_STORAGE_KEY } from '../motion/privateAccountStorage';
import { safeLocalStorage } from '../utils/safeStorage';

export type { StudioProduct, StudioProductImage } from '../../../shared/studio-products';

export const MAX_PRODUCT_IMAGES = STUDIO_PRODUCT_LIMITS.images;
const STORAGE_KEY = STUDIO_PRODUCTS_STORAGE_KEY;

function isProduct(value: unknown): value is StudioProduct {
  const item = value as StudioProduct;
  return Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.images)
    && item.images.every(image => image && typeof image.assetId === 'string' && typeof image.versionId === 'string'));
}

export function readProducts(): StudioProduct[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter(isProduct).map(item => ({ ...item, url: item.url ?? '', description: item.description ?? '' }))
      : [];
  } catch {
    return [];
  }
}

function writeProducts(products: StudioProduct[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(products));
  } catch {
    // Private windows can refuse storage; the product still works for this session.
  }
}

/** Adds or replaces a product and returns the list, newest first. */
export function saveProduct(product: StudioProduct): StudioProduct[] {
  const next = [product, ...readProducts().filter(item => item.id !== product.id)];
  writeProducts(next);
  return next;
}

export function removeProduct(id: string): StudioProduct[] {
  const next = readProducts().filter(item => item.id !== id);
  writeProducts(next);
  return next;
}

/** Brief fields a product fills, for the studios that ask for one. */
export function productBrief(product: StudioProduct, fieldIds: ReadonlySet<string>): Record<string, string> {
  const brief: Record<string, string> = {};
  if (fieldIds.has('productName')) brief.productName = product.name;
  // Write empty values too, so switching products never keeps the previous product's details or link.
  if (fieldIds.has('productDescription')) brief.productDescription = product.description;
  if (fieldIds.has('pageUrl')) brief.pageUrl = product.url;
  return brief;
}

export const studioUsesProduct = (fieldIds: ReadonlySet<string>) => fieldIds.has('productName');

// --- Moving the browser list into the product library -------------------------------------------------------------

const importedMarkerKey = (scope: string) => `${IMPORTED_PRODUCTS_MARKER_PREFIX}${scope}`;

function readStoredList(key: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(safeLocalStorage()?.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // fail-open: a damaged entry is treated as an empty list; the server copy is unaffected.
    return [];
  }
}

function writeStoredList(key: string, items: readonly unknown[]): void {
  try {
    if (items.length) safeLocalStorage()?.setItem(key, JSON.stringify(items));
    else safeLocalStorage()?.removeItem(key);
  } catch {
    // fail-open: storage can be full or refused; the import is keyed by product id and simply runs again.
  }
}

/** Products carried from the legacy host, waiting per account scope (`#og_carry` with its `om:swr:v1:private-scope`). */
type CarriedProducts = { scope: string; products: StudioProduct[] };

function readCarried(): CarriedProducts[] {
  return readStoredList(HANDOFF_PRODUCTS_STORAGE_KEY).flatMap((entry) => {
    const { scope, products } = (entry ?? {}) as { scope?: unknown; products?: unknown };
    if (typeof scope !== 'string' || !scope || !Array.isArray(products)) return [];
    return [{ scope, products: products.map(item => normalizeStudioProduct(item)).filter((item): item is StudioProduct => item !== null) }];
  });
}

/**
 * Merged host, before any route renders: keeps the carried `products` of `#og_carry` until the product library
 * imports them for the account scope carried with them. Products without a carried scope are dropped (they cannot be
 * attributed to an account); invalid entries are dropped and a product already waiting keeps its copy. Returns how
 * many products wait for that scope.
 */
export function restoreHandoffProducts(products: unknown, carriedScope: unknown): number {
  const scope = typeof carriedScope === 'string' ? carriedScope.trim() : '';
  if (!scope || scope.length > 256) return 0;
  const carried = readCarried();
  let entry = carried.find(item => item.scope === scope);
  if (!entry) {
    entry = { scope, products: [] };
    carried.push(entry);
  }
  const known = new Set(entry.products.map(item => item.id));
  for (const item of Array.isArray(products) ? products : []) {
    const product = normalizeStudioProduct(item);
    if (!product || known.has(product.id)) continue;
    known.add(product.id);
    entry.products.push(product);
  }
  writeStoredList(HANDOFF_PRODUCTS_STORAGE_KEY, carried.filter(item => item.products.length));
  return entry.products.length;
}

const isProductListImported = (scope: string) => Boolean(safeLocalStorage()?.getItem(importedMarkerKey(scope)));

/**
 * Products of the account `scope` still to be imported: carried ones of the same scope, then the browser list unless
 * it was imported before. Deduplicated by id; the server keeps its own copy of a product it already has.
 */
export function productsToImport(scope: string, carriedOnly = false): StudioProduct[] {
  const carried = readCarried().find(item => item.scope === scope)?.products ?? [];
  if (carriedOnly) return carried;
  const local = isProductListImported(scope) ? [] : readProducts().map(item => normalizeStudioProduct(item)).filter((item): item is StudioProduct => item !== null);
  return [...new Map([...local, ...carried].map(item => [item.id, item])).values()];
}

/** After a successful import: mark the browser list as imported (it is kept, never deleted) and drop carried copies. */
export function markProductsImported(scope: string): void {
  try {
    safeLocalStorage()?.setItem(importedMarkerKey(scope), String(Date.now()));
  } catch {
    // fail-open: without the marker the next import repeats; it is keyed by product id and changes nothing.
  }
  clearCarriedProducts(scope);
}

export function clearCarriedProducts(scope: string): void {
  writeStoredList(HANDOFF_PRODUCTS_STORAGE_KEY, readCarried().filter(item => item.scope !== scope));
}
