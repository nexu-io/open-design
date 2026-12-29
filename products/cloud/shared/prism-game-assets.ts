import assert from 'node:assert/strict';
import { matchesPrismPublication, prismCatalogUrl } from './prism-publication.ts';
import { runtimeEnv } from './runtime-env.ts';
import { catalogLocale } from './template-locale.ts';

export const GAME_ASSETS_RESOURCE_ID = '121f1b34-0a46-4841-8d43-b790c524d773';

export type PrismGameAssetType = 'texture' | 'audio' | '2d' | '3d' | 'ui';

export interface PrismGameAssetCategory {
  id: string;
  name: string;
  description?: string;
  assetType: PrismGameAssetType;
  sortWeight: number;
  isVisible: boolean;
}

export interface PrismGameAssetItem {
  id: string;
  name: string;
  summary: string;
  categoryId: string;
  assetType: PrismGameAssetType;
  subCategory?: string;
  provider: string;
  author?: string;
  license: string;
  sourceUrl: string;
  downloadUrl?: string;
  previewUrl?: string;
  fileFormat?: string;
  fileSizeBytes?: number;
  tags?: string[];
  badges?: string[];
  downloadable: boolean;
  sortWeight: number;
  isVisible: boolean;
}

export interface PrismGameAssetCatalog {
  pageId: string;
  title: string;
  description: string;
  categories: PrismGameAssetCategory[];
  assets: PrismGameAssetItem[];
}

interface PrismAssetsPublication {
  resourceId: string;
  environment: string;
  channel: string;
  publicationId: string;
  defaultLocale: string;
  content: Record<string, PrismGameAssetCatalog>;
}

const publicationIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const cacheTtlMs = 5 * 60_000;
const fetchTimeoutMs = 8_000;
const maxCatalogBytes = 8 * 1024 * 1024;

let cachedPublication: { key: string; publication: PrismAssetsPublication; expiresAt: number } | undefined;

export function resolvePrismAssetsEnvironment(): 'dev' | 'prod' {
  const configured = (
    runtimeEnv.raw('prismAssetsEnv')
    ?? runtimeEnv.raw('prismEnv')
    ?? 'prod'
  ).trim().toLowerCase();
  if (configured === 'dev' || configured === 'prod') return configured;
  throw new Error(`Unsupported Prism assets environment: ${configured}`);
}

const VALID_ASSET_TYPES = new Set<PrismGameAssetType>(['texture', 'audio', '2d', '3d', 'ui']);

function sanitizeAssetItem(raw: unknown): PrismGameAssetItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (item.isVisible === false) return null;
  if (
    typeof item.id !== 'string' || !item.id.trim()
    || typeof item.name !== 'string' || !item.name.trim()
    || typeof item.categoryId !== 'string' || !item.categoryId.trim()
    || typeof item.assetType !== 'string' || !VALID_ASSET_TYPES.has(item.assetType as PrismGameAssetType)
    || typeof item.provider !== 'string' || !item.provider.trim()
    || typeof item.license !== 'string' || !item.license.trim()
    || typeof item.sourceUrl !== 'string' || !item.sourceUrl.trim()
  ) return null;
  return {
    id: item.id,
    name: item.name,
    summary: typeof item.summary === 'string' ? item.summary : '',
    categoryId: item.categoryId,
    assetType: item.assetType as PrismGameAssetType,
    subCategory: typeof item.subCategory === 'string' ? item.subCategory : undefined,
    provider: item.provider,
    author: typeof item.author === 'string' ? item.author : undefined,
    license: item.license,
    sourceUrl: item.sourceUrl,
    downloadUrl: typeof item.downloadUrl === 'string' ? item.downloadUrl : undefined,
    previewUrl: typeof item.previewUrl === 'string' ? item.previewUrl : undefined,
    fileFormat: typeof item.fileFormat === 'string' ? item.fileFormat : undefined,
    fileSizeBytes: typeof item.fileSizeBytes === 'number' && Number.isFinite(item.fileSizeBytes) ? item.fileSizeBytes : undefined,
    tags: Array.isArray(item.tags) ? item.tags.filter((t): t is string => typeof t === 'string') : undefined,
    badges: Array.isArray(item.badges) ? item.badges.filter((b): b is string => typeof b === 'string') : undefined,
    downloadable: item.downloadable === true,
    sortWeight: typeof item.sortWeight === 'number' && Number.isFinite(item.sortWeight) ? item.sortWeight : 0,
    isVisible: true,
  };
}

async function fetchPublication(environment: 'dev' | 'prod', fetchImpl: typeof fetch): Promise<PrismAssetsPublication> {
  const url = prismCatalogUrl(environment, GAME_ASSETS_RESOURCE_ID);
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(fetchTimeoutMs) });
  if (!response.ok) throw new Error(`Prism game-assets HTTP ${response.status}`);
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxCatalogBytes) throw new Error('Prism game-assets payload too large');
  const pub = JSON.parse(text) as PrismAssetsPublication;
  assert(
    matchesPrismPublication(pub, environment, GAME_ASSETS_RESOURCE_ID)
    && publicationIdPattern.test(pub.publicationId)
    && pub.content && typeof pub.content === 'object',
    'Invalid Prism game-assets publication',
  );
  return pub;
}

export async function loadPrismGameAssets(options: {
  locale?: string;
  environment?: 'dev' | 'prod';
  fetch?: typeof fetch;
} = {}): Promise<PrismGameAssetCatalog | null> {
  let environment: 'dev' | 'prod';
  try {
    environment = options.environment ?? resolvePrismAssetsEnvironment();
  } catch {
    return null;
  }
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const cacheKey = `${environment}:${GAME_ASSETS_RESOURCE_ID}`;
  let pub: PrismAssetsPublication;
  if (cachedPublication && cachedPublication.key === cacheKey && cachedPublication.expiresAt > Date.now()) {
    pub = cachedPublication.publication;
  } else {
    try {
      pub = await fetchPublication(environment, fetchImpl);
      cachedPublication = { key: cacheKey, publication: pub, expiresAt: Date.now() + cacheTtlMs };
    } catch {
      return null;
    }
  }
  const available = Object.keys(pub.content);
  if (!available.length) return null;
  const chosen = catalogLocale(available, options.locale || 'en', pub.defaultLocale || 'zh-CN');
  const page = pub.content[chosen];
  if (!page || page.pageId !== 'game-assets' || !Array.isArray(page.assets)) return null;
  return {
    pageId: page.pageId,
    title: typeof page.title === 'string' ? page.title : '',
    description: typeof page.description === 'string' ? page.description : '',
    categories: Array.isArray(page.categories) ? page.categories.filter(c => c && typeof c === 'object' && c.isVisible !== false) : [],
    assets: page.assets
      .map(sanitizeAssetItem)
      .filter((item): item is PrismGameAssetItem => item !== null)
      .sort((a, b) => (b.sortWeight ?? 0) - (a.sortWeight ?? 0)),
  };
}

export function resetPrismGameAssetsCacheForTests() {
  cachedPublication = undefined;
}
