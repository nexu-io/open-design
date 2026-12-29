import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { InMemoryAuthStore } from '../../src/auth/index.ts';
import { issuePilotTurnTokens } from '../../src/auth/pilot-turn-grants.ts';
import type { PilotTurnClaims } from '../../src/auth/pilot-turn-token.ts';
import { createPilotSkillBundleRoute } from '../../src/mcp/skill-bundle-route.ts';
import {
  createPilotSkillBundleStore,
  PilotSkillBundleStore,
  PilotSkillBundleStoreError,
  pilotSkillBundleRedisKey,
  type PilotSkillBundleRedisPort,
} from '../../src/services/pilot-skill-bundle-store.ts';
import {
  buildSkillPackage,
  CLOUD_SKILLS,
  packageDigest,
  serializeSkillPackage,
} from '../../shared/pilot-skill-bundle.ts';

const SECRET = 'a'.repeat(32);
const PILOT_CLIENT_ID = 'amr-pilot/cloud';
const PILOT_CLIENT_SECRET = 'sec:ret+1234567890abcdef1234567890';
const PUBLIC_ORIGIN = 'https://apps.open-design.ai';

const TURN_CLAIMS: PilotTurnClaims = {
  workspaceId: '0f0c3b8e-1d2a-4c5b-9e7f-1234567890ab',
  userId: '7a6b5c4d-3e2f-4a1b-8c9d-abcdef012345',
  chatId: 'chat-bundle-1',
  turnId: 'og-turn:chat-bundle-1:req-1',
};

function makeBasicHeader(clientId: string, clientSecret: string): string {
  const pair = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
  return `Basic ${Buffer.from(pair, 'utf8').toString('base64')}`;
}

function makeFakeRedis(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const sets: Array<{ key: string; ttl: number }> = [];
  const expires: Array<{ key: string; ttl: number }> = [];
  let failNextSet = false;
  let failNextGet = false;
  const port: PilotSkillBundleRedisPort = {
    async get(key) {
      if (failNextGet) {
        failNextGet = false;
        throw new Error('simulated_redis_read_outage');
      }
      return map.get(key) ?? null;
    },
    async set(key, value, _mode, ttl) {
      if (failNextSet) {
        failNextSet = false;
        throw new Error('simulated_redis_outage');
      }
      sets.push({ key, ttl });
      map.set(key, value);
    },
    async expire(key, ttl) {
      expires.push({ key, ttl });
    },
  };
  return {
    port,
    map,
    sets,
    expires,
    failOnceOnSet() {
      failNextSet = true;
    },
    failOnceOnGet() {
      failNextGet = true;
    },
  };
}

describe('Pilot code-bundled skills store and authenticated route (OPEND-6926)', () => {
  it('builds all 8 skills + L1/L2 instructions with sha256 matching packageDigest', async () => {
    const pkg = await buildSkillPackage();
    const serialized = serializeSkillPackage(pkg);
    assert.equal(serialized.skillCount, CLOUD_SKILLS.length);
    assert.ok(serialized.fileCount >= CLOUD_SKILLS.length);
    assert.ok(serialized.skillPackage.instructions?.content.includes('<business_instructions>'));
    assert.ok(serialized.skillPackage.instructions?.content.includes('<host_environment>'));
    assert.equal(`sha256:${serialized.sha256}`, packageDigest(pkg));
    assert.equal(
      createHash('sha256').update(Buffer.from(serialized.payloadJson, 'utf8')).digest('hex'),
      serialized.sha256,
    );
  });

  it('serves active bundle from memory and previous rolling-deploy digests from shared Redis', async () => {
    const oldPkg = await buildSkillPackage(undefined, ['brand'], { instructions: 'old-instructions' });
    const oldSerialized = serializeSkillPackage(oldPkg);
    const redis = makeFakeRedis({
      [pilotSkillBundleRedisKey(oldSerialized.sha256)]: oldSerialized.payloadJson,
    });

    const store = await createPilotSkillBundleStore({
      redis: redis.port,
      ttlSec: 3600,
    });
    try {
      assert.equal(store.persistedToRedis, true);
      assert.equal(redis.sets.length, 1);
      assert.equal(redis.sets[0]!.key, pilotSkillBundleRedisKey(store.sha256));
      assert.equal(redis.sets[0]!.ttl, 3600);

      // Active digest served directly from RAM.
      const activeRaw = await store.get(store.sha256);
      assert.equal(activeRaw, store.active.payloadJson);

      // Previous rolling-deploy digest fetched from shared Redis and refreshes TTL.
      const prevRaw = await store.get(oldSerialized.sha256);
      assert.equal(prevRaw, oldSerialized.payloadJson);
      assert.equal(redis.expires.length, 1);
      assert.equal(redis.expires[0]!.key, pilotSkillBundleRedisKey(oldSerialized.sha256));

      // Malformed or unknown digests return undefined.
      assert.equal(await store.get('not-a-sha'), undefined);
      assert.equal(await store.get('f'.repeat(64)), undefined);
    } finally {
      store.stop();
    }
  });

  it('schedules background retry when startup Redis write fails and stops cleanly', async () => {
    const pkg = await buildSkillPackage(undefined, ['brand'], { instructions: 'retry-test' });
    const serialized = serializeSkillPackage(pkg);
    const redis = makeFakeRedis();
    redis.failOnceOnSet();

    const warnings: string[] = [];
    const store = new PilotSkillBundleStore(serialized, {
      redis: redis.port,
      retryIntervalMs: 25,
      logger: { warn: (msg) => warnings.push(msg) },
    });
    try {
      assert.equal(await store.persistActive(), false);
      assert.equal(store.persistedToRedis, false);
      assert.equal(warnings.length, 1);

      // Wait briefly for the background retry to succeed and clear its timer.
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.equal(store.persistedToRedis, true);
      assert.equal(redis.map.get(pilotSkillBundleRedisKey(serialized.sha256)), serialized.payloadJson);
    } finally {
      store.stop();
    }
  });

  it('enforces Host validation, hybrid Pilot-only auth (Basic OAuth + live-grant og_ptt_), and rejects non-Pilot credentials', async () => {
    const store = await createPilotSkillBundleStore();
    const authStore = new InMemoryAuthStore();
    const turnTokens = await issuePilotTurnTokens(authStore, SECRET, TURN_CLAIMS, 600);

    const rateCalls: Array<{ key: string; max: number }> = [];
    let allowRate = true;
    const app = createPilotSkillBundleRoute({
      config: {
        APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
        PILOT_OAUTH_CLIENT_ID: PILOT_CLIENT_ID,
        PILOT_OAUTH_CLIENT_SECRET: PILOT_CLIENT_SECRET,
        SESSION_SECRET: SECRET,
        DEV_PAT: 'om_dev_pat_should_be_rejected_00000',
        AUTH_MODE: 'dev',
      },
      store,
      authStore,
      rateLimiter: {
        async consume(key, max) {
          rateCalls.push({ key, max });
          return allowRate
            ? { allowed: true, limit: max, remaining: max - 1, resetAtMs: Date.now() + 60_000, retryAfterSec: 0 }
            : { allowed: false, limit: max, remaining: 0, resetAtMs: Date.now() + 17_000, retryAfterSec: 17 };
        },
      },
    });

    const url = `${PUBLIC_ORIGIN}/mcp/skill-bundles/${store.sha256}`;

    // 1. Spoofed Host header -> 403 even with valid OAuth credentials.
    const badHost = await app.request(url, {
      headers: {
        host: 'evil.example.com',
        authorization: makeBasicHeader(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET),
      },
    });
    assert.equal(badHost.status, 403);

    // 2. Missing auth, browser cookie, DEV_PAT, PAT, OAuth user token -> 401.
    const rejectedHeaders: Array<Record<string, string>> = [
      { host: 'apps.open-design.ai' },
      { host: 'apps.open-design.ai', cookie: 'om_session=some-browser-session' },
      { host: 'apps.open-design.ai', authorization: 'Bearer om_dev_pat_should_be_rejected_00000' },
      { host: 'apps.open-design.ai', authorization: 'Bearer om_pat_prefix_secretvalue' },
      { host: 'apps.open-design.ai', authorization: 'Bearer om_at_user_oauth_token' },
      { host: 'apps.open-design.ai', authorization: makeBasicHeader(PILOT_CLIENT_ID, 'wrong-secret') },
      { host: 'apps.open-design.ai', authorization: makeBasicHeader('other-client', PILOT_CLIENT_SECRET) },
    ];
    for (const headers of rejectedHeaders) {
      const res = await app.request(url, { headers });
      assert.equal(res.status, 401, `expected 401 for headers ${JSON.stringify(headers)}`);
    }

    // 3. Valid Primary OAuth Basic auth (including RFC 6749 percent-encoded characters) -> 200 immutable JSON.
    const okBasic = await app.request(url, {
      headers: {
        host: 'apps.open-design.ai',
        authorization: makeBasicHeader(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET),
      },
    });
    assert.equal(okBasic.status, 200);
    assert.equal(okBasic.headers.get('cache-control'), 'private, max-age=31536000, immutable');
    const basicBody = await okBasic.text();
    assert.equal(basicBody, store.active.payloadJson);
    assert.equal(createHash('sha256').update(basicBody, 'utf8').digest('hex'), store.sha256);

    // 4. Valid Fallback og_ptt_ turn token -> 200 even without active-turn/AMR checks (B2 deadlock fix).
    const okBearer = await app.request(url, {
      headers: {
        host: 'apps.open-design.ai',
        authorization: `Bearer ${turnTokens.accessToken}`,
      },
    });
    assert.equal(okBearer.status, 200);
    assert.equal(await okBearer.text(), store.active.payloadJson);

    // 5. Revoked turn grant -> 401.
    await authStore.revokePilotTurnGrant(TURN_CLAIMS.turnId);
    const revokedRes = await app.request(url, {
      headers: {
        host: 'apps.open-design.ai',
        authorization: `Bearer ${turnTokens.accessToken}`,
      },
    });
    assert.equal(revokedRes.status, 401);

    // 6. Malformed digest -> 400; unknown valid digest -> 404.
    const badDigest = await app.request(`${PUBLIC_ORIGIN}/mcp/skill-bundles/not-hex`, {
      headers: {
        host: 'apps.open-design.ai',
        authorization: makeBasicHeader(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET),
      },
    });
    assert.equal(badDigest.status, 400);

    const missingDigest = await app.request(`${PUBLIC_ORIGIN}/mcp/skill-bundles/${'0'.repeat(64)}`, {
      headers: {
        host: 'apps.open-design.ai',
        authorization: makeBasicHeader(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET),
      },
    });
    assert.equal(missingDigest.status, 404);

    // 7. Dedicated rate-limit namespace enforced cleanly.
    assert.ok(rateCalls.every((entry) => entry.key.startsWith('pilot-skill-bundle:')));
    allowRate = false;
    const limited = await app.request(url, {
      headers: {
        host: 'apps.open-design.ai',
        authorization: makeBasicHeader(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET),
      },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '17');
  });

  it('returns 503 with Retry-After instead of 404 when Redis read fails for a rolling-deploy digest', async () => {
    const redis = makeFakeRedis();
    const warnings: string[] = [];
    const store = await createPilotSkillBundleStore({
      redis: redis.port,
      logger: { warn: (msg) => warnings.push(msg) },
    });
    const authStore = new InMemoryAuthStore();
    const app = createPilotSkillBundleRoute({
      config: {
        APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
        PILOT_OAUTH_CLIENT_ID: PILOT_CLIENT_ID,
        PILOT_OAUTH_CLIENT_SECRET: PILOT_CLIENT_SECRET,
        SESSION_SECRET: SECRET,
        DEV_PAT: 'om_dev_pat_unused_0000000000000000',
        AUTH_MODE: 'oidc',
      },
      store,
      authStore,
    });
    try {
      const otherSha = 'e'.repeat(64);

      // Direct store.get() propagates PilotSkillBundleStoreError rather than masking it as a miss.
      redis.failOnceOnGet();
      await assert.rejects(() => store.get(otherSha), PilotSkillBundleStoreError);
      assert.equal(warnings.length, 1);

      // HTTP route surfaces retryable 503 + Retry-After instead of terminal 404.
      redis.failOnceOnGet();
      const unavailable = await app.request(`${PUBLIC_ORIGIN}/mcp/skill-bundles/${otherSha}`, {
        headers: {
          host: 'apps.open-design.ai',
          authorization: makeBasicHeader(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET),
        },
      });
      assert.equal(unavailable.status, 503);
      assert.equal(unavailable.headers.get('retry-after'), '5');
      const body = (await unavailable.json()) as { error: string };
      assert.equal(body.error, 'STORE_UNAVAILABLE');

      // Active digest remains served directly from RAM even if Redis read fails.
      redis.failOnceOnGet();
      const activeOk = await app.request(`${PUBLIC_ORIGIN}/mcp/skill-bundles/${store.sha256}`, {
        headers: {
          host: 'apps.open-design.ai',
          authorization: makeBasicHeader(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET),
        },
      });
      assert.equal(activeOk.status, 200);
    } finally {
      store.stop();
    }
  });
});
