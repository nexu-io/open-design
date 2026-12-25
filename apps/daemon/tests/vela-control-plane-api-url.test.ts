import { describe, expect, it } from 'vitest';

import { velaApiUrl } from '../src/integrations/vela.js';

// Regression coverage for #9453: on desktop, `vela login` stores the daemon's
// loopback IPv4 fallback proxy (#4210) as the profile apiUrl. A control-plane
// URL built as `new URL('/api/v1/...', apiUrl)` dropped the proxy prefix and
// pointed the daemon back at its own root (404), so the Settings model picker
// hung on "Loading…" forever.
describe('velaApiUrl', () => {
  const proxy = 'http://127.0.0.1:52431/api/integrations/vela/api-proxy';

  it('keeps the api-proxy prefix, so the read stays on the IPv4 fallback proxy', () => {
    expect(velaApiUrl(proxy, '/api/v1/workspaces').toString())
      .toBe('http://127.0.0.1:52431/api/integrations/vela/api-proxy/api/v1/workspaces');
    expect(velaApiUrl(`${proxy}/`, '/api/v1/workspaces').toString())
      .toBe('http://127.0.0.1:52431/api/integrations/vela/api-proxy/api/v1/workspaces');
  });

  it('keeps the query string', () => {
    expect(velaApiUrl(proxy, '/api/v1/touchpoints/runtime/context?cursor=a%2Fb').toString())
      .toBe('http://127.0.0.1:52431/api/integrations/vela/api-proxy/api/v1/touchpoints/runtime/context?cursor=a%2Fb');
  });

  it.each([
    'https://amr-api.open-design.ai',
    'https://amr-api.open-design.ai/',
    'http://localhost:18080',
  ])('builds the same URL as before for an apiUrl with no path (%s)', (apiUrl) => {
    for (const path of ['/api/v1/workspaces', '/api/v1/collab/events', '/api/v1/workspaces/w%201/invites?x=1']) {
      expect(velaApiUrl(apiUrl, path).toString()).toBe(new URL(path, apiUrl).toString());
    }
  });

  it('rejects an unparseable apiUrl, as resolving against it did', () => {
    expect(() => velaApiUrl('not a url', '/api/v1/workspaces')).toThrow();
  });
});
