import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import test from 'node:test';
import { mergedSiteOrigins } from '../src/auth/browser-origins.js';
import { createOpenGameIdentityResolver } from '../src/auth/opengame-resolver.js';
import { corsOrigins } from '../src/db/init-s3.js';

const legacy = 'https://apps.example.org';
const merged = 'https://example.org';
const second = 'https://second.example.org';
const preview = 'https://preview.example.org';
const env = { APP_PUBLIC_ORIGIN: legacy, PREVIEW_PUBLIC_ORIGIN: preview, SHARE_PUBLIC_ORIGIN: 'https://share.example.org' };

test('Design cookie mutations and bucket CORS use configured sites, never the projection hint', async () => {
  for (const enabled of [false, true]) {
    const config = { ...env, APP_MERGED_SITE_ORIGIN: enabled ? merged + ', ' + second : undefined };
    const mergedOrigins = mergedSiteOrigins(config);
    assert.deepEqual(corsOrigins(config), enabled ? [legacy, preview, merged, second] : [legacy, preview]);
    let calls = 0;
    const resolver = createOpenGameIdentityResolver({
      baseUrl: 'https://host.example.org', serviceToken: 'fixture', appPublicOrigin: legacy, mergedOrigins,
      fetcher: async () => { calls++; return new Response(null, { status: 401 }); },
    });
    for (const origin of [legacy, merged, second, 'null', merged + '/path', merged + '.evil', preview, '', merged + ', ' + legacy]) {
      const req = { method: 'POST', headers: { cookie: 'om_session=test', origin, 'x-od-public-origin': merged } } as unknown as IncomingMessage;
      const before = calls;
      if (origin === legacy || (enabled && [merged, second].includes(origin))) {
        assert.equal(await resolver.resolve(req), null);
        assert.equal(calls, before + 1);
      } else {
        await assert.rejects(resolver.resolve(req), /INVALID_ORIGIN/);
        req.headers.authorization = 'Bearer fixture';
        await assert.rejects(resolver.resolve(req), /INVALID_ORIGIN/);
        assert.equal(calls, before);
      }
    }
  }
});

test('Design rejects malformed or isolated merged origins before provisioning', () => {
  for (const value of ['http://example.org', 'https://*.example.org', 'https://a@b', merged + '/', merged + '/..',
    merged + '?q', merged + '#x', merged + ',', preview, env.SHARE_PUBLIC_ORIGIN, legacy, 'null']) {
    assert.throws(() => corsOrigins({ ...env, APP_MERGED_SITE_ORIGIN: value }), /APP_MERGED_SITE_ORIGIN/);
  }
});
