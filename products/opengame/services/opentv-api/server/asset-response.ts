import type { Context } from 'hono';
import { basePath } from 'hono/route';
import { standaloneApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';
import { buildAssetUrl } from '../../../packages/opentv-shared/asset-urls.ts';

// The store and event bus are shared by both mounts. Rebase local file URLs
// only on the wire, including nested node outputs, without changing the event.
export function serializeAssets(value: unknown, prefix: string): string {
  if (prefix === standaloneApiPrefix) return JSON.stringify(value);
  return JSON.stringify(value, (key, item) => {
    if (key !== 'url' || typeof item !== 'string' || !item.startsWith('/')) return item;
    return buildAssetUrl(null, item, prefix) || item;
  });
}

export function assetResponse(c: Context, value: unknown, status: 200 | 201 = 200) {
  return c.body(serializeAssets(value, basePath(c)), status, { 'Content-Type': 'application/json' });
}
