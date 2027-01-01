import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono, type MiddlewareHandler } from 'hono';
import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import {
  InMemoryAuthStore,
  SESSION_COOKIE_NAME,
  createAuthMiddleware,
  createBrowserSession,
  type AuthEnv,
} from '../../src/auth/index.ts';
import { internalReturnTo } from '../../src/auth/merged-site-auth.ts';
import { assertSafeReturnTo } from '../../src/auth/store.ts';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  MERGED_SITE_ORIGIN_HEADER,
  publicLocation,
  resolveMergedSiteBase,
  type MergedSiteConfig,
} from '../../src/infra/merged-site.ts';
import { mountAssetRoutes } from '../../src/routes/assets.ts';
import type { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { MERGED_SITE_BASE_ENV } from './merged-site-harness.ts';

const ASSET_ID = '1f1d401e-c2ad-46f5-9924-c12e74057b2a';
const VERSION_ID = 'efa95d26-cbbc-4add-b21a-808b697c2cd6';
const ASSET_PATH = `${LEGACY_API_PREFIX}/assets/${ASSET_ID}/versions/${VERSION_ID}/file?download=1`;
const ALIAS_PATH = `${CLOUD_API_PREFIX}/assets/${ASSET_ID}/versions/${VERSION_ID}/file?download=1`;

const BROWSER_NAV_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'document',
};

const VALID_AUTH: AuthContext = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  role: 'editor',
  scopes: [...DEFAULT_PAT_SCOPES],
  authMode: 'oidc',
  authMethod: 'session_cookie',
  entry: 'web',
};

function createTestApp(options: {
  auth: MiddlewareHandler<AuthEnv>;
  openAssetVersionFile?: () => Promise<unknown>;
  mergedSite?: MergedSiteConfig;
}): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  if (options.mergedSite) {
    installMergedSite(app, options.mergedSite);
  }
  const fakeAssetService = {
    openAssetVersionFile:
      options.openAssetVersionFile ??
      (async () => {
        throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset version not found', { status: 404 });
      }),
    getAssetVersionMetadata: async () => {
      throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Asset version not found', { status: 404 });
    },
  } as unknown as AssetLibraryService;
  mountAssetRoutes(app, { auth: options.auth, assetService: fakeAssetService });
  return app;
}

const unauthenticatedMiddleware: MiddlewareHandler<AuthEnv> = async (c) =>
  c.json(
    { code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false, error: 'Authentication required' },
    401,
  );

const authenticatedMiddleware: MiddlewareHandler<AuthEnv> = async (c, next) => {
  c.set('auth', VALID_AUTH);
  await next();
};

const forbiddenMiddleware: MiddlewareHandler<AuthEnv> = async (c) =>
  c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace membership not found.' }, 403);

describe('assetDownloadBrowserNoticeMiddleware', () => {
  it('redirects 401 top-level browser navigations to /asset-access?reason=signin with safe returnTo', async () => {
    const app = createTestApp({ auth: unauthenticatedMiddleware });
    const res = await app.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
        headers: BROWSER_NAV_HEADERS,
      }),
    );

    assert.equal(res.status, 302);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(
      res.headers.get('location'),
      `/asset-access?reason=signin&returnTo=${encodeURIComponent(ASSET_PATH)}`,
    );
  });

  it('redirects 404 top-level browser navigations to /asset-access?reason=unavailable without leaking assetId', async () => {
    const app = createTestApp({ auth: authenticatedMiddleware });
    const res = await app.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
        headers: BROWSER_NAV_HEADERS,
      }),
    );

    assert.equal(res.status, 302);
    const location = res.headers.get('location') ?? '';
    assert.equal(location, '/asset-access?reason=unavailable');
    assert.ok(!location.includes(ASSET_ID));
    assert.ok(!location.includes(VERSION_ID));
  });

  it('redirects 403 on /cloud-api compatibility alias to /asset-access?reason=unavailable', async () => {
    const app = createTestApp({ auth: forbiddenMiddleware });
    const res = await app.fetch(
      new Request(`https://apps.open-design.ai${ALIAS_PATH}`, {
        headers: BROWSER_NAV_HEADERS,
      }),
    );

    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/asset-access?reason=unavailable');
  });

  it('rewrites redirect Location under merged-site passthrough prefixes (/studio)', async () => {
    const gatewayHost = 'gateway.example.test';
    const passthroughConfig: MergedSiteConfig = {
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
      APP_COMMIT: 'abcdef0',
      TRUST_PROXY_HOPS: 1,
      APP_MERGED_SITE_ORIGIN: 'https://open-design.ai',
      APP_MERGED_SITE_GATEWAY_HOST: gatewayHost,
      APP_MERGED_SITE_PASSTHROUGH: true,
      APP_MERGED_SITE_PAGE_PREFIX: '/studio',
      APP_MERGED_SITE_API_PREFIX: '/studio',
      APP_MERGED_SITE_AUTH_PREFIX: '/studio',
      APP_MERGED_SITE_ASSET_PREFIX: '/studio',
      APP_MERGED_SITE_SESSION_PATH: '/studio',
    };
    const gatewayHeaders = {
      'x-forwarded-host': gatewayHost,
      [MERGED_SITE_ORIGIN_HEADER]: 'https://open-design.ai',
    };

    const app401 = createTestApp({ auth: unauthenticatedMiddleware, mergedSite: passthroughConfig });
    const res401 = await app401.fetch(
      new Request(`https://${gatewayHost}/studio${ASSET_PATH}`, {
        headers: { ...BROWSER_NAV_HEADERS, ...gatewayHeaders },
      }),
    );
    assert.equal(res401.status, 302);
    assert.equal(
      res401.headers.get('location'),
      `/studio/asset-access?reason=signin&returnTo=${encodeURIComponent(ASSET_PATH)}`,
    );

    // Verify returnTo round-trips through /auth/login -> /auth/callback redirect translation.
    const loginReq = new Request(`https://${gatewayHost}/auth/login?returnTo=${encodeURIComponent(ASSET_PATH)}`, {
      headers: gatewayHeaders,
    });
    const internal = assertSafeReturnTo(internalReturnTo(passthroughConfig, loginReq, ASSET_PATH));
    const base = resolveMergedSiteBase(passthroughConfig, loginReq)!;
    assert.equal(publicLocation(internal, base, passthroughConfig.APP_PUBLIC_ORIGIN), `/studio${ASSET_PATH}`);

    const app404 = createTestApp({ auth: authenticatedMiddleware, mergedSite: passthroughConfig });
    const res404 = await app404.fetch(
      new Request(`https://${gatewayHost}/studio${ASSET_PATH}`, {
        headers: { ...BROWSER_NAV_HEADERS, ...gatewayHeaders },
      }),
    );
    assert.equal(res404.status, 302);
    assert.equal(res404.headers.get('location'), '/studio/asset-access?reason=unavailable');
  });

  it('rewrites redirect Location under merged-site split prefixes', async () => {
    const splitConfig: MergedSiteConfig = {
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
      APP_COMMIT: 'abcdef0',
      TRUST_PROXY_HOPS: 1,
      APP_MERGED_SITE_ORIGIN: 'https://open-design.ai',
      APP_MERGED_SITE_PAGE_PREFIX: '/studio',
      APP_MERGED_SITE_API_PREFIX: '/studio/_api/site',
      APP_MERGED_SITE_AUTH_PREFIX: '/studio/_api/game',
      APP_MERGED_SITE_ASSET_PREFIX: '/studio-assets/game',
      APP_MERGED_SITE_SESSION_PATH: '/studio',
    };

    const app401 = createTestApp({ auth: unauthenticatedMiddleware, mergedSite: splitConfig });
    const res401 = await app401.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
        headers: {
          ...BROWSER_NAV_HEADERS,
          [MERGED_SITE_ORIGIN_HEADER]: 'https://open-design.ai',
        },
      }),
    );
    assert.equal(res401.status, 302);
    assert.equal(
      res401.headers.get('location'),
      `/studio/asset-access?reason=signin&returnTo=${encodeURIComponent(ASSET_PATH)}`,
    );

    const loginReq = new Request(`https://apps.open-design.ai/auth/login?returnTo=${encodeURIComponent(ASSET_PATH)}`, {
      headers: { [MERGED_SITE_ORIGIN_HEADER]: 'https://open-design.ai' },
    });
    const internal = assertSafeReturnTo(internalReturnTo(splitConfig, loginReq, ASSET_PATH));
    const base = resolveMergedSiteBase(splitConfig, loginReq)!;
    assert.equal(publicLocation(internal, base, splitConfig.APP_PUBLIC_ORIGIN), `/studio/_api/site${ASSET_PATH}`);
  });

  it('works end-to-end with real createAuthMiddleware across unauthenticated, expired cookie, and cross-workspace 404', async () => {
    const store = new InMemoryAuthStore();
    const seeded = await store.upsertOidcUserAndWorkspace({
      oidcSub: 'sub-visitor',
      email: 'visitor@example.com',
      displayName: 'Visitor',
    });
    const { token } = await createBrowserSession(store, {
      userId: seeded.user.id,
      workspaceId: seeded.workspace.id,
    });
    const config = parseConfig({
      ...MERGED_SITE_BASE_ENV,
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
      AUTH_MODE: 'oidc',
    });
    const realAuth = createAuthMiddleware({ config, store });
    const app = createTestApp({ auth: realAuth });

    const unauthRes = await app.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, { headers: BROWSER_NAV_HEADERS }),
    );
    assert.equal(unauthRes.status, 302);
    assert.equal(
      unauthRes.headers.get('location'),
      `/asset-access?reason=signin&returnTo=${encodeURIComponent(ASSET_PATH)}`,
    );

    const expiredRes = await app.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
        headers: {
          ...BROWSER_NAV_HEADERS,
          Cookie: `${SESSION_COOKIE_NAME}=invalid-expired-token`,
        },
      }),
    );
    assert.equal(expiredRes.status, 302);
    assert.equal(
      expiredRes.headers.get('location'),
      `/asset-access?reason=signin&returnTo=${encodeURIComponent(ASSET_PATH)}`,
    );

    const crossWsRes = await app.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
        headers: {
          ...BROWSER_NAV_HEADERS,
          Cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
      }),
    );
    assert.equal(crossWsRes.status, 302);
    assert.equal(crossWsRes.headers.get('location'), '/asset-access?reason=unavailable');

    const apiRes = await app.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
        headers: {
          Accept: 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
      }),
    );
    assert.equal(apiRes.status, 404);
    assert.match(apiRes.headers.get('content-type') ?? '', /\bapplication\/json\b/i);
    assert.equal(((await apiRes.json()) as { code: string }).code, 'ASSET_VERSION_UNAVAILABLE');
  });

  it('preserves raw JSON errors for API, fetch, image, Bearer, and HEAD requests', async () => {
    const app = createTestApp({ auth: authenticatedMiddleware });

    const cases: Array<{ name: string; method?: string; headers: Record<string, string> }> = [
      { name: 'Accept application/json', headers: { Accept: 'application/json' } },
      { name: 'default Accept */*', headers: { Accept: '*/*' } },
      {
        name: 'img subresource with Sec-Fetch-Mode no-cors',
        headers: { Accept: 'text/html,*/*', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' },
      },
      {
        name: 'fetch cors request',
        headers: { Accept: 'text/html,*/*', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' },
      },
      {
        name: 'Bearer auth request',
        headers: { ...BROWSER_NAV_HEADERS, Authorization: 'Bearer om_pat_demo_secret' },
      },
      {
        name: 'HEAD request',
        method: 'HEAD',
        headers: { ...BROWSER_NAV_HEADERS },
      },
    ];

    for (const tc of cases) {
      const res = await app.fetch(
        new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
          method: tc.method ?? 'GET',
          headers: tc.headers,
        }),
      );
      assert.equal(res.status, 404, tc.name);
      assert.match(res.headers.get('content-type') ?? '', /\bapplication\/json\b/i, tc.name);
      if ((tc.method ?? 'GET') === 'GET') {
        const body = (await res.json()) as { code: string; error: string };
        assert.equal(body.code, 'ASSET_VERSION_UNAVAILABLE', tc.name);
      }
    }
  });

  it('passes successful binary downloads through untouched', async () => {
    const payload = Buffer.from('fake-png-bytes');
    const app = createTestApp({
      auth: authenticatedMiddleware,
      openAssetVersionFile: async () => ({
        status: 200,
        contentLength: payload.byteLength,
        metadata: {
          assetId: ASSET_ID,
          versionId: VERSION_ID,
          filename: 'sticker.png',
          mimeType: 'image/png',
          sizeBytes: payload.byteLength,
          sha256: 'a'.repeat(64),
          etag: `"sha256:${'a'.repeat(64)}"`,
          s3Key: 'blobs/a',
          metadata: null,
        },
        body: (async function* () {
          yield payload;
        })(),
      }),
    });

    const res = await app.fetch(
      new Request(`https://apps.open-design.ai${ASSET_PATH}`, {
        headers: BROWSER_NAV_HEADERS,
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment;/);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(bytes, payload);
  });
});
