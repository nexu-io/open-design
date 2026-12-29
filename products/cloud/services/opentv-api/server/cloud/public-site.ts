import type { MiddlewareHandler } from 'hono';
import { cloudPrefix } from '../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CloudEnv } from './auth/session.ts';

export function publicSite(env: NodeJS.ProcessEnv) {
  const app = new URL(env.APP_PUBLIC_ORIGIN!);
  if (!['http:', 'https:'].includes(app.protocol) || app.username || app.password || app.hostname.includes('*')) {
    throw new Error('Invalid APP_PUBLIC_ORIGIN');
  }
  const preview = env.INTERACTIVE_PREVIEW_PUBLIC_ORIGIN ? new URL(env.INTERACTIVE_PREVIEW_PUBLIC_ORIGIN) : undefined;
  const merged = new Set<string>();
  const raw = env.APP_MERGED_SITE_ORIGIN?.trim();
  for (const entry of raw ? raw.split(',') : []) {
    const value = entry.trim();
    const url = URL.parse(value);
    if (!url || url.protocol !== 'https:' || url.origin !== value || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/.test(url.hostname) ||
        url.hostname.replace(/\.$/, '') === preview?.hostname.replace(/\.$/, '') || value === app.origin) {
      throw new Error('APP_MERGED_SITE_ORIGIN requires distinct, canonical HTTPS origins outside the preview host');
    }
    merged.add(value);
  }
  const prefix = env.APP_MERGED_SITE_PAGE_PREFIX ?? '/studio';
  if (merged.size && !/^(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/.test(prefix)) {
    throw new Error('Invalid APP_MERGED_SITE_PAGE_PREFIX');
  }
  // This hint selects URL presentation only. Cookie writes still require independent CSRF validation.
  const project: MiddlewareHandler<CloudEnv> = async (c, next) => {
    if (merged.size) {
      c.header('Vary', 'X-OD-Public-Origin', { append: true });
      if (merged.has(c.req.header('X-OD-Public-Origin') ?? '')) c.set('publicPagePrefix', prefix);
    }
    await next();
  };
  return { allowedOrigins: [app.origin, ...merged], project };
}

// Persist canonical paths so a draft can move between the old and merged hosts.
export function projectMediaUrl(url: string, prefix = '', inbound = false) {
  const root = cloudPrefix + '/';
  if (!prefix) return url;
  if (inbound) return url.startsWith(prefix + root) ? url.slice(prefix.length) : url;
  return url.startsWith(root) ? prefix + url : url;
}
