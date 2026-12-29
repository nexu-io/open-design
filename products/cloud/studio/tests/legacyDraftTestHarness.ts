import { Hono } from 'hono';
import { Headers, Request, Response } from 'undici';
import { expect, vi } from 'vitest';
import { InMemoryAuthCache } from '../../src/auth/key-value-cache';
import { mountLegacyHostHandoff } from '../../src/auth/legacy-host-handoff';
import { createBrowserSession, SESSION_COOKIE_NAME } from '../../src/auth/session';
import { InMemoryAuthStore } from '../../src/auth/store';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware';
import { MERGED_SITE_ORIGIN_HEADER, renderMergedSiteDocument } from '../../src/infra/merged-site';
import { resetPublicBaseCache } from '../../shared/public-base';

/** Drive the real passthrough redirects and document flags with separate legacy and Studio cookies. */
export async function legacyDraftHandoff(returnTo: string) {
  const config = {
    AUTH_MODE: 'oidc' as const, TRUST_PROXY_HOPS: 1,
    APP_PUBLIC_ORIGIN: 'https://apps.example.test',
    APP_MERGED_SITE_ORIGIN: location.origin, APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test',
    APP_MERGED_SITE_PASSTHROUGH: true, APP_MERGED_SITE_PAGE_PREFIX: '/studio',
    APP_MERGED_SITE_API_PREFIX: '/studio', APP_MERGED_SITE_AUTH_PREFIX: '/studio',
    APP_MERGED_SITE_ASSET_PREFIX: '/studio', APP_MERGED_SITE_SESSION_PATH: '/studio',
  };
  const store = new InMemoryAuthStore();
  const account = { userId: 'user-1', workspaceId: 'ws-1' };
  store.seedWorkspace(account);
  const original = await createBrowserSession(store, account);
  // happy-dom strips navigation headers and Set-Cookie from the server-side exchange.
  vi.stubGlobal('Request', Request);
  vi.stubGlobal('Response', Response);
  vi.stubGlobal('Headers', Headers);
  const app = new Hono();
  installMergedSite(app, config);
  mountLegacyHostHandoff(app, { config, store, cache: new InMemoryAuthCache() });
  const headers = { [MERGED_SITE_ORIGIN_HEADER]: location.origin, 'x-forwarded-host': config.APP_MERGED_SITE_GATEWAY_HOST };
  const nav = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  const jar = new Map<string, string>();
  const visit = async (path: string) => {
    const cookie = [...jar].map(([key, value]) => key + '=' + value).join('; ');
    const response = await app.request(path, { headers: { ...nav, ...headers, cookie } });
    expect(response.status).toBe(302);
    for (const line of response.headers.getSetCookie()) {
      const [name, value] = line.split(';')[0]!.split('=');
      if (value) jar.set(name!, value);
      else jar.delete(name!);
    }
    return response.headers.get('location')!;
  };
  const html = renderMergedSiteDocument('<head></head>', config, new Request(location.href, { headers }));
  const metas = [...new DOMParser().parseFromString(html, 'text/html').head.querySelectorAll('meta')];
  document.head.append(...metas);
  resetPublicBaseCache();
  return {
    signedIn: () => jar.has(SESSION_COOKIE_NAME),
    async issue() {
      const old = await visit('/studio/auth/legacy-handoff/start?' + new URLSearchParams({ returnTo }));
      const response = await app.request(old, { headers: { ...nav, cookie: SESSION_COOKIE_NAME + '=' + original.token } });
      expect(response.status).toBe(302);
      expect(await response.text()).toBe('');
      const target = new URL(response.headers.get('location')!);
      expect(target.searchParams.has('code')).toBe(true);
      expect(target.href.endsWith('#')).toBe(true);
      return target.pathname + target.search;
    },
    async complete(ticket: string) {
      const target = await visit(ticket);
      expect(jar.has(SESSION_COOKIE_NAME)).toBe(true);
      expect(target).toBe(returnTo + '#');
      return target.slice(0, -1);
    },
    cleanup() {
      metas.forEach(meta => meta.remove());
      resetPublicBaseCache();
    },
  };
}
