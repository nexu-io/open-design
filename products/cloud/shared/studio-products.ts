/**
 * "My products" contract shared by Studio, the product library API and the legacy host hand-off.
 * Browser safe: no Node built-ins and no runtime dependencies.
 */
export type StudioProductImage = { assetId: string; versionId: string; name: string };

export type StudioProduct = {
  id: string;
  name: string;
  url: string;
  description: string;
  images: StudioProductImage[];
  createdAt: number;
};

export const STUDIO_PRODUCT_LIMITS = {
  /** Photos per product; the picker enforces the same number. */
  images: 8,
  /** Products one user keeps in one workspace. */
  perOwner: 500,
  /** Products one bulk import request may carry. */
  importBatch: 200,
  id: 64,
  name: 200,
  url: 2048,
  description: 8000,
  assetRef: 128,
  imageName: 256,
} as const;

const PRODUCT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function boundedText(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) return null;
  return value.trim();
}

function normalizeImage(value: unknown): StudioProductImage | null {
  if (!value || typeof value !== 'object') return null;
  const image = value as Record<string, unknown>;
  const { assetRef, imageName } = STUDIO_PRODUCT_LIMITS;
  if (typeof image.assetId !== 'string' || !image.assetId || image.assetId.length > assetRef) return null;
  if (typeof image.versionId !== 'string' || !image.versionId || image.versionId.length > assetRef) return null;
  const name = boundedText(image.name, imageName);
  return name === null ? null : { assetId: image.assetId, versionId: image.versionId, name };
}

/**
 * Returns a product in canonical form, or null when the value is not a valid product.
 * `fallbackCreatedAt` fills in a missing or invalid creation time.
 */
export function normalizeStudioProduct(value: unknown, fallbackCreatedAt = Date.now()): StudioProduct | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const limits = STUDIO_PRODUCT_LIMITS;
  if (typeof item.id !== 'string' || item.id.length > limits.id || !PRODUCT_ID.test(item.id)) return null;
  const name = boundedText(item.name, limits.name);
  const url = boundedText(item.url, limits.url);
  const description = boundedText(item.description, limits.description);
  if (!name || url === null || description === null) return null;
  if (!Array.isArray(item.images) || item.images.length > limits.images) return null;
  const images: StudioProductImage[] = [];
  for (const raw of item.images) {
    const image = normalizeImage(raw);
    if (!image) return null;
    images.push(image);
  }
  const createdAt = typeof item.createdAt === 'number' && Number.isSafeInteger(item.createdAt) && item.createdAt >= 0
    ? item.createdAt
    : fallbackCreatedAt;
  return { id: item.id, name, url, description, images, createdAt };
}

/**
 * Present in the Studio document while the merged-site switch is on: signed-in users then keep "My products" in
 * the product library API on every host. Absent, Studio keeps the list in the browser.
 */
export const SERVER_PRODUCT_LIBRARY_META_NAME = 'od-product-library';
export const SERVER_PRODUCT_LIBRARY_META = `<meta name="${SERVER_PRODUCT_LIBRARY_META_NAME}" content="server">`;

/**
 * The product library API, kept in one place for the server mount, Studio and tests. Built from segments under the
 * application API root, which the merged-site gateway maps like every other application API path.
 */
const STUDIO_PRODUCTS_API_SEGMENTS = ['motion-api', 'products'] as const;

/** `productId` selects one product; `'import'` is the bulk import endpoint. */
export function studioProductsApiPath(child?: string): string {
  const root = `/${STUDIO_PRODUCTS_API_SEGMENTS.join('/')}`;
  return child === undefined ? root : `${root}/${encodeURIComponent(child)}`;
}

// --- Legacy host hand-off ------------------------------------------------------------------------------------------

/** Browser list key on both hosts (compatibility data: the existing key name is kept). */
export const STUDIO_PRODUCTS_STORAGE_KEY = 'openmotion.studio.products.v1';
/** Verified `<userId>:<workspaceId>` scope of the signed-in account in this browser; absent for guests. */
export const ACCOUNT_SCOPE_STORAGE_KEY = 'om:swr:v1:private-scope';
/** Followed by an account scope: that account's browser list was imported into the product library. */
export const IMPORTED_PRODUCTS_MARKER_PREFIX = 'om.studio.products.imported.v1:';

/**
 * Collector run by the legacy host's hand-off page for the `products` field of `#og_carry`. Plain ES2017 with no
 * outer references, so it can be inlined under the page's nonce CSP next to the draft collector:
 * `(${DRAFT_CARRY_COLLECTOR_SOURCE})(window, { products: (${PRODUCT_CARRY_COLLECTOR_SOURCE})(window) })`.
 *
 * Returns the signed-in account's browser list, newest first, or an empty list for guests and once the list was
 * imported into the product library (the server already has it then). The products belong to the account scope the
 * draft collector carries (`om:swr:v1:private-scope`); the merged host imports them only for that same scope.
 */
export const PRODUCT_CARRY_COLLECTOR_SOURCE = `function collectOgCarryProducts(win) {
  function read(key) {
    try { var value = win.localStorage.getItem(key); return typeof value === 'string' ? value : null; } catch (e) { return null; }
  }
  var scope = (read(${JSON.stringify(ACCOUNT_SCOPE_STORAGE_KEY)}) || '').trim();
  if (!scope || read(${JSON.stringify(IMPORTED_PRODUCTS_MARKER_PREFIX)} + scope)) return [];
  var list;
  try { list = JSON.parse(read(${JSON.stringify(STUDIO_PRODUCTS_STORAGE_KEY)}) || '[]'); } catch (e) { return []; }
  if (!Array.isArray(list)) return [];
  var products = list.filter(function (item) {
    return item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.images);
  });
  products.sort(function (a, b) { return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0); });
  return products;
}`;

