import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { it } from 'node:test';
import { RESERVED_BACKEND_PREFIXES } from '../../shared/spa-routes.ts';
import { InMemoryAuthCache } from '../../src/auth/index.ts';
import { legacyPageTarget } from '../../src/entrypoints/legacy-page-navigation.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { MERGED_SITE_BASE_ENV, createMergedSiteTestApp, createMergedSiteTestRuntime } from './merged-site-harness.ts';

const host = 'apps.open-design.ai';
const env = {
  APP_PUBLIC_ORIGIN: 'https://' + host, APP_MERGED_SITE_ORIGIN: 'https://open-design.ai',
  APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test', APP_MERGED_SITE_PASSTHROUGH: 'true',
};
const config = parseConfig({ ...MERGED_SITE_BASE_ENV, ...env });
const nav = { host, accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
function target(path: string, headers: Record<string, string> = {}, method = 'GET', rawHeaders = ['Host', host]) {
  const request = new Request(env.APP_PUBLIC_ORIGIN + path, { method, headers: { ...nav, ...headers } });
  return legacyPageTarget(config, request, { url: path, rawHeaders } as IncomingMessage);
}

it('requires unambiguous direct legacy host, HTML and explicit top-level metadata', () => {
  assert.ok(target('/agent', { accept: 'application/json, TEXT/HTML; charset=utf-8; q=0.5' }));
  assert.equal(target('/agent', {}, 'GET', ['Host', host, 'HOST', host]), null);
  for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(target('/agent', {}, method), null);
  for (const [name, value] of [
    ['host', host + ':443'], ['x-forwarded-host', host + ':443'], ['x-forwarded-host', ''],
    ['host', host.toUpperCase()], ['x-forwarded-host', host.toUpperCase()],
    ['host', ''], ['host', host + ':444'], ['host', host + ',example.test'], ['host', host + '.'],
    ['host', 'preview.open-design.app'], ['host', 'open-design.ai'], ['x-forwarded-host', 'gateway.example.test'],
    ['x-forwarded-host', host + ',' + host], ['x-od-public-origin', 'https://open-design.ai'],
    ['sec-fetch-mode', ''], ['sec-fetch-dest', ''], ['sec-fetch-mode', 'cors'], ['sec-fetch-dest', 'iframe'],
    ['sec-fetch-dest', 'embed'], ['sec-fetch-dest', 'empty'], ['sec-fetch-dest', 'document, iframe'],
    ['accept', '*/*'], ['accept', 'text/html;q=0'], ['accept', 'text/html; q = 0.00,*/*'],
    ['accept', 'text/html;q=2'], ['accept', 'text/html;q=0;q=1'], ['accept', 'text/html,text/event-stream;q=0'],
    ['upgrade', 'websocket'], ['connection', 'keep-alive, Upgrade'], ['sec-websocket-key', 'fixture'],
    ['range', 'bytes=0-2'], ['content-length', '1'], ['transfer-encoding', 'chunked'], ['authorization', ''],
    ['purpose', 'prefetch'], ['sec-purpose', 'prefetch;prerender'], ['x-moz', 'prefetch'],
    ['x-requested-with', 'XMLHttpRequest'], ['user-agent', 'Mozilla/5.0 Electron/39'], ['x-od-desktop', '1'],
  ]) assert.equal(target('/agent', { [name]: value }), null, name);
  assert.equal(target('/agent', { host: 'example.test', 'x-forwarded-host': host }), null);
  const bare = new Request(env.APP_PUBLIC_ORIGIN, { headers: { host, accept: 'text/html' } });
  assert.equal(legacyPageTarget(config, bare), null);
  for (const override of [
    { APP_MERGED_SITE_ORIGIN: 'https://example.test' }, { APP_MERGED_SITE_PASSTHROUGH: false },
    { APP_MERGED_SITE_PAGE_PREFIX: '/other' }, { TRUST_PROXY_HOPS: 0 }, { APP_PUBLIC_ORIGIN: 'https://example.test' },
  ]) assert.equal(legacyPageTarget({ ...config, ...override }, new Request(env.APP_PUBLIC_ORIGIN, { headers: nav })), null);
});

it('leaves callbacks, payment, handoff, malformed and ambiguous routes on the original host', () => {
  for (const query of [
    'billingReturn=1', 'a=1&billingReturn=&billingReturn=1', 'billing%52eturn', '%62illingReturnContext=x',
    'auth_cancelled', 'od_sso', 'code=x', 'ticket=x', 'access_token=x', 'id_token=x', 'refresh_token=x',
    'token', 't%6Fken=', 'a=1&ToKeN=&a=2', 'authorization_code', 'AUTHORIZATION%5FCode',
    'authorizationCode', 'authorization-code', 'auth.code', 'oauth_code', 'authCode', 'authorization%255Fcode',
    'oauth2_code', 'ssoCode', 'login_code', 'code_verifier', 'one-time-code', 'bearer', 'authorisation_code',
    'accessToken', 'ID-Token', 'refresh.token', 'session_token', 'auth_ticket', 'handoffTicket',
    'ticket%5B%5D', 'ToKeN%5B0%5D', 'code%5B%5D', '%74icket', 'od_sso', 'state', 'og_carry',
    'handoff=x', 'embed=0&embed=1', 'hostChrome=1', 'desktop=1', 'download=1', 'bad=%XX',
  ]) {
    for (const path of ['/', '/settings/subscription', '/super-agent', '/agent']) assert.equal(target(path + '?' + query), null, query);
  }
  for (const path of [
    '/404', '/?page=404', '/missing', '/open', '/open?type=game&slug=../', '/studios/unknown?page=agent',
    '/pricing', '/pricing/', '/en/pricing', '/zh/pricing', '/zh-cn/pricing', '/ja/pricing', '/pt-br/pricing',
    '/pricing/team', '/ja/studios/unknown',
    '/agent/../game', '/agent/%2e%2e/game', '/agent/./game', '/agent/%5C', '/agent/a\\b',
    '/editor/%2F', '/editor/%252F', '/editor/%09', '/editor/%7F', '/editor/%ZZ', '/editor/%ff',
    '/agent//x', '/game/play/%25', '/studios/game/play/x/y', '/super-agent/report.js', '/super-agent/x/y', '/assets/file%2Ejs',
  ]) assert.equal(target(path), null, path);
});

it('excludes protocol handlers, hosted content, shares, previews, operational and static paths', () => {
  for (const prefix of RESERVED_BACKEND_PREFIXES) {
    assert.equal(target(prefix), null, prefix);
    if (!prefix.endsWith('api')) continue;
    for (const route of [
      'assets/uploads/tickets', 'connections', 'cutover-status', 'events',
      'exports/id/download', 'exports/id/progress', 'fonts', 'games/id/play/x',
      'games/id/rooms/x', 'health', 'health/ready', 'motion-guide-preview.html',
      'onboarding/cards.html', 'preview/x', 'products', 'projects/id/preview',
      'projects/id/upload', 'render/id/progress', 'runtime.js', 'security/csp-report',
      'super-agent/chats/id/events', 'super-agent/uploads', 'tokens', 'v1/billing/stripe/webhook',
      'vendor',
    ]) assert.equal(target(prefix + '/' + route), null, route);
  }
  for (const path of [
    '/internal/trailer-recording', '/__hyperframes_config', '/design-api', '/sessions',
    '/mcp', '/mcp/', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server',
    '/oauth/authorize', '/oauth/token', '/auth/login', '/auth/callback',
    '/auth/logout', '/auth/desktop/start', '/auth/desktop/exchange', '/auth/legacy-handoff',
    '/auth/legacy-handoff/start', '/auth/legacy-handoff/complete', '/metrics', '/healthz',
    '/readyz', '/connect/integration', '/install.md', '/publish-approval/id',
    '/share/game/x', '/share/motion/x/index.html', '/share/design/x/__od_track', '/t/events',
    '/games/preview/x', '/design-system/x', '/web/catalog', '/favicon.svg',
    '/editor-assets/x', '/guide-assets/x', '/mcp-ui/template-recommendations', '/assets/a.js',
    '/manifest.json', '/robots.txt', '/index.html', '/studio/agent/',
  ]) assert.equal(target(path), null, path);
});

it('does not consult the control for excluded routes through the application', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  let reads = 0;
  const cache = new InMemoryAuthCache();
  cache.get = async () => { reads++; return 'v1:1:100'; };
  const app = createMergedSiteTestApp(root, env, undefined, cache);
  for (const path of ['/assets/absent.js', '/editor-assets/index-fixture.js', '/404', '/open', '/agent?billingReturn', '/super-agent?code=x']) {
    const response = await app.request(path, { headers: nav });
    assert.notEqual(response.status, 302, path);
  }
  assert.equal(reads, 0);
});
