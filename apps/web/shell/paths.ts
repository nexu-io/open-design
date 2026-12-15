import { isBasePath, isInAppPath, productApiPrefix, productBasePath } from '@opendesignai/contracts';

export function workbenchPrefixes(basePath: string, apiOverride?: string, assetOverride?: string) {
  const productPath = productBasePath('design');
  if (!isBasePath(basePath)) throw new Error('Invalid OpenDesign mount path');
  const platformBase = basePath.endsWith(productPath) ? basePath.slice(0, -productPath.length) : '';
  if (!basePath.endsWith(productPath) && !apiOverride) throw new Error('Custom mount path requires an API prefix');
  const apiPrefix = apiOverride || platformBase + productApiPrefix('design');
  const assetPrefix = assetOverride || apiPrefix + '/__od_frame';
  if (!isBasePath(apiPrefix) || apiPrefix === '/' || !isBasePath(assetPrefix) || assetPrefix === '/') {
    throw new Error('OpenDesign prefixes must be non-root same-origin paths');
  }
  return { apiPrefix, assetPrefix: assetPrefix + '/' };
}

export function insideProduct(basePath: string, href: string): string | null {
  const url = new URL(href, 'https://workbench.invalid');
  if (url.pathname !== basePath && !url.pathname.startsWith(basePath + '/')) return null;
  return (url.pathname.slice(basePath.length) || '/') + url.search + url.hash;
}

export function shellHref(basePath: string, path: string): string {
  if (!isInAppPath(path)) throw new Error('Invalid OpenDesign route');
  const target = basePath + (path === '/' ? '' : path);
  const normalized = new URL(target, 'https://workbench.invalid');
  if (normalized.pathname !== basePath && !normalized.pathname.startsWith(basePath + '/')) {
    throw new Error('OpenDesign route escaped its mount path');
  }
  return target;
}
