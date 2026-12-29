import { SignJWT } from 'jose';
import { InMemoryAuthCache, InMemoryAuthStore, OidcService } from '../src/auth/index.ts';
import { createMergedSiteTestApp, MERGED_SITE_BASE_ENV } from './cloud/merged-site-harness.ts';

// Run the merged gateway, OIDC transactions and session checks in-process. The
// browser owns the cookie jar. Only the upstream identity service is simulated.
export function githubEmailFixture(runtime, config, email) {
  const cache = new InMemoryAuthCache();
  const issuer = config.OIDC_ISSUER;
  const clientId = MERGED_SITE_BASE_ENV.OIDC_CLIENT_ID;
  const clientSecret = MERGED_SITE_BASE_ENV.OIDC_CLIENT_SECRET;
  let nonce;
  const oidc = new OidcService({
    issuer, clientId, clientSecret, callbackUrl: MERGED_SITE_BASE_ENV.APP_PUBLIC_ORIGIN + '/auth/callback',
    scopes: 'openid email', claimSub: 'sub', claimEmail: 'email', claimName: 'name',
    discovery: { issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token' },
    fetcher: async () => {
      const idToken = await new SignJWT({ nonce, email, sub: 'account-id', email_verified: true })
        .setProtectedHeader({ alg: 'HS256' }).setIssuer(issuer).setAudience(clientId)
        .setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(clientSecret));
      return Response.json({ id_token: idToken });
    },
  }, cache);
  const app = createMergedSiteTestApp(runtime, config, new InMemoryAuthStore(), cache, { oidc });
  return {
    authorize(url) {
      nonce = url.searchParams.get('nonce');
      const callback = new URL(url.searchParams.get('redirect_uri'));
      callback.searchParams.set('state', url.searchParams.get('state'));
      callback.searchParams.set('code', 'fixture');
      return callback.href;
    },
    async respond(route, url, context) {
      const request = route.request();
      const incoming = await request.allHeaders();
      // WebKit omits Cookie from intercepted headers. Read the browser's
      // URL-scoped cookies for these same-origin Studio requests.
      if (!incoming.cookie && context.browser().browserType().name() === 'webkit') {
        const jar = await context.cookies(url.href);
        incoming.cookie = jar.map(({ name, value }) => name + '=' + value).join('; ');
      }
      const response = await app.request(url.pathname + url.search, {
        method: request.method(),
        headers: { ...incoming, host: config.APP_MERGED_SITE_GATEWAY_HOST, 'x-od-public-origin': config.APP_MERGED_SITE_ORIGIN },
      });
      const headers = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers['set-cookie'] = cookies.join('\n');
      // WebKit cannot fulfill intercepted redirects. Navigate to the server's
      // exact Location with the same response cookies in all three engines.
      if (response.status === 302) {
        return route.fulfill({ headers, contentType: 'text/html',
          body: `<script>location.replace(${JSON.stringify(headers.location)})</script>` });
      }
      return route.fulfill({ status: response.status, headers, body: await response.text() });
    },
  };
}
