import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { IdentityResolutionError, type IdentityResolver, type ResolvedIdentity } from './identityResolver.ts';
import {
  coalesceIdentityResolver,
  createSessionTouchThrottle,
  resolvePgPoolMax,
  resolveSessionCacheTtlMs,
  resolveSessionTimeoutMs,
  wrapCachedCatalogMedia,
} from './sessionCoalesce.ts';

function makeIdentity(workspaceId: string, writable = true): ResolvedIdentity {
  return {
    actor: {
      appUserId: 'app-u1',
      workspaceId,
      memberId: `mem-${workspaceId}`,
      role: 'owner',
      writable,
    },
    authUserId: 'auth-u1',
    sessionSecret: 'om-session:sess-1',
  };
}

describe('OPEND-8520: coalesceIdentityResolver', () => {
  it('coalesces concurrent GET requests and serves short-TTL cache hits with isolated clones', async () => {
    let calls = 0;
    let clock = 10_000;
    const inner: IdentityResolver = {
      name: 'mock',
      async resolve(_c, wsId) {
        calls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return makeIdentity(wsId || 'ws-1');
      },
    };
    const resolver = coalesceIdentityResolver(inner, { cacheTtlMs: 5_000, now: () => clock });
    const app = new Hono();
    app.get('/items', async (c) => {
      const res = await resolver.resolve(c, c.req.header('x-ws'));
      if (res) res.actor.role = 'mutated-by-caller';
      return c.json({ res });
    });

    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        app.request('https://app.example.test/items', {
          headers: { cookie: 'om_session=tok-abc', 'x-ws': 'ws-1' },
        }),
      ),
    );
    assert.equal(calls, 1, '8 concurrent GETs with same cookie+workspace must share 1 resolve call');
    for (const r of responses) assert.equal(r.status, 200);

    // Within 5s TTL: cached hit, and caller mutation did not corrupt cached actor.role
    clock += 2_000;
    const cached = await resolver.resolve(
      { req: { method: 'GET', header: (k: string) => (k === 'cookie' ? 'om_session=tok-abc' : undefined) } } as never,
      'ws-1',
    );
    assert.equal(calls, 1);
    assert.equal(cached?.actor.role, 'owner', 'cached clone must not reflect caller mutation');

    // Different workspace isolates key
    await resolver.resolve(
      { req: { method: 'GET', header: (k: string) => (k === 'cookie' ? 'om_session=tok-abc' : undefined) } } as never,
      'ws-2',
    );
    assert.equal(calls, 2);

    // After TTL expiry, refreshes cleanly
    clock += 4_000;
    await resolver.resolve(
      { req: { method: 'GET', header: (k: string) => (k === 'cookie' ? 'om_session=tok-abc' : undefined) } } as never,
      'ws-1',
    );
    assert.equal(calls, 3);
  });

  it('bypasses cache on mutations and evicts cached read entry on revocation or 403', async () => {
    let calls = 0;
    let revoked = false;
    const clock = 10_000;
    const inner: IdentityResolver = {
      name: 'mock',
      async resolve() {
        calls += 1;
        if (revoked) throw new IdentityResolutionError(403, 'revoked');
        return makeIdentity('ws-1');
      },
    };
    const resolver = coalesceIdentityResolver(inner, { cacheTtlMs: 5_000, now: () => clock });
    const req = (method: string) =>
      ({ req: { method, header: (k: string) => (k === 'cookie' ? 'om_session=tok-live' : undefined) } }) as never;

    assert.ok(await resolver.resolve(req('GET'), 'ws-1'));
    assert.equal(calls, 1);
    // Mutation always verifies live
    assert.ok(await resolver.resolve(req('POST'), 'ws-1'));
    assert.equal(calls, 2);

    // Revoke session: next POST fails 403 AND evicts cached read entry immediately
    revoked = true;
    await assert.rejects(() => resolver.resolve(req('POST'), 'ws-1'), (err: unknown) => err instanceof IdentityResolutionError && err.status === 403);
    assert.equal(calls, 3);

    // Next GET must NOT see stale cached session!
    await assert.rejects(() => resolver.resolve(req('GET'), 'ws-1'), (err: unknown) => err instanceof IdentityResolutionError && err.status === 403);
    assert.equal(calls, 4);
  });

  it('never caches null (unauthenticated) or 503 errors', async () => {
    let mode: 'null' | '503' | 'ok' = '503';
    let calls = 0;
    const inner: IdentityResolver = {
      name: 'mock',
      async resolve() {
        calls += 1;
        if (mode === '503') throw new IdentityResolutionError(503, 'temp');
        if (mode === 'null') return null;
        return makeIdentity('ws-1');
      },
    };
    const resolver = coalesceIdentityResolver(inner, { cacheTtlMs: 5_000 });
    const req = { req: { method: 'GET', header: (k: string) => (k === 'cookie' ? 'om_session=tok-err' : undefined) } } as never;

    await assert.rejects(() => resolver.resolve(req, 'ws-1'));
    mode = 'null';
    assert.equal(await resolver.resolve(req, 'ws-1'), null);
    mode = 'ok';
    assert.ok(await resolver.resolve(req, 'ws-1'));
    assert.equal(calls, 3);
  });
});

describe('OPEND-8520: createSessionTouchThrottle & wrapCachedCatalogMedia & env parsers', () => {
  it('coalesces concurrent auth-session upserts and skips redundant writes within TTL', async () => {
    let writes = 0;
    let clock = 1_000;
    const throttle = createSessionTouchThrottle({ ttlMs: 60_000, now: () => clock });

    await Promise.all(
      Array.from({ length: 6 }, () =>
        throttle.touch('sess-a:ws-1', async () => {
          writes += 1;
          await new Promise((r) => setTimeout(r, 10));
        }),
      ),
    );
    assert.equal(writes, 1);

    clock += 30_000;
    await throttle.touch('sess-a:ws-1', async () => {
      writes += 1;
    });
    assert.equal(writes, 1, 'within 60s TTL should skip redundant DB write');

    clock += 35_000;
    await throttle.touch('sess-a:ws-1', async () => {
      writes += 1;
    });
    assert.equal(writes, 2, 'after TTL expiry should refresh tv_auth_sessions');
  });

  it('caches media catalog per workspace+member, deduplicates concurrent calls, and propagates errors without caching', async () => {
    let calls = 0;
    let shouldFail = false;
    const wrapped = wrapCachedCatalogMedia({
      async catalog(_actor: { appUserId: string; workspaceId: string; memberId: string; role: string; writable: boolean }) {
        calls += 1;
        await new Promise((r) => setTimeout(r, 10));
        if (shouldFail) throw new Error('AMR 503');
        return [
          {
            id: 'opendesign:nano-banana-3',
            name: 'Nano Banana 3',
            displayName: 'Nano Banana 3',
            providerId: 'opendesign-account',
            providerKind: 'opendesign-account',
            modality: 'image',
            categories: ['IMAGE'],
            description: '',
            supportedModes: ['text-to-image'],
            source: 'live',
          },
        ];
      },
    });
    const actor = { appUserId: 'u1', workspaceId: 'ws-1', memberId: 'm1', role: 'owner', writable: true };
    const [r1, r2] = await Promise.all([wrapped.catalog(actor), wrapped.catalog(actor)]);
    assert.equal(calls, 1);
    assert.equal(r1.length, 1);
    assert.equal(r2.length, 1);

    shouldFail = true;
    const otherActor = { ...actor, workspaceId: 'ws-2' };
    await assert.rejects(() => wrapped.catalog(otherActor), /AMR 503/);
    shouldFail = false;
    assert.equal((await wrapped.catalog(otherActor)).length, 1);
    assert.equal(calls, 3);
  });

  it('bounds env config values cleanly', () => {
    assert.equal(resolveSessionCacheTtlMs({}), 5_000);
    assert.equal(resolveSessionCacheTtlMs({ OPENTV_SESSION_CACHE_TTL_MS: '0' }), 0);
    assert.equal(resolveSessionCacheTtlMs({ OPENTV_SESSION_CACHE_TTL_MS: '999999' }), 30_000);
    assert.equal(resolveSessionTimeoutMs({}), 8_000);
    assert.equal(resolvePgPoolMax({}), 20);
    assert.equal(resolvePgPoolMax({ PG_POOL_MAX: '40' }), 40);
  });
});
