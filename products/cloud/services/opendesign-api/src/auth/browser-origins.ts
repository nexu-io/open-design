// These origins can authorize cookie mutations. Never derive them from forwarding headers.
export function mergedSiteOrigins(env: NodeJS.ProcessEnv): string[] {
  const raw = env.APP_MERGED_SITE_ORIGIN?.trim();
  if (!raw) return [];
  const isolated = [env.PREVIEW_PUBLIC_ORIGIN, env.SHARE_PUBLIC_ORIGIN]
    .map(value => value && new URL(value).hostname.replace(/\.$/, ''));
  const app = new URL(env.APP_PUBLIC_ORIGIN || 'http://127.0.0.1:4173');
  const origins = new Set<string>();
  for (const entry of raw.split(',')) {
    const value = entry.trim();
    const url = URL.parse(value);
    if (!url || url.protocol !== 'https:' || url.origin !== value || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/.test(url.hostname) ||
        isolated.includes(url.hostname.replace(/\.$/, '')) || value === app.origin) {
      throw new Error('APP_MERGED_SITE_ORIGIN requires distinct, canonical HTTPS origins outside preview and share hosts');
    }
    origins.add(value);
  }
  return [...origins];
}
