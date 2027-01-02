import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { inspect } from 'node:util';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createAmrIdentityFetch, createCloudNodeLens } from '../../src/infra/node-lens.ts';

function config(origin: string) {
  return parseConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://localhost/test',
    REDIS_URL: 'redis://localhost',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
    AMR_IDENTITY_INTERNAL_URL: origin,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://localhost:4318/v1/traces',
    OTEL_TRACES_SAMPLE_RATE: '1',
  });
}

test('only HTTP(S) Kubernetes Service origins with an optional port pass startup validation', () => {
  for (const origin of [
    'http://a.b.svc', 'http://account-api.team-1.svc:8080/',
    'https://accounts.demo.svc.cluster.local', 'https://accounts.demo.svc.cluster.local:65535',
  ]) {
    assert.equal(config(origin).AMR_IDENTITY_INTERNAL_URL, origin);
  }
  const host = 'accounts.demo.svc';
  for (const origin of [
    'bad', 'http://localhost', 'http://127.0.0.1:8080', 'https://[::1]', 'https://example.test',
    'http://example.test', 'http://accounts.svc', 'http://accounts.demo', 'http://extra.accounts.demo.svc',
    'http://accounts.demo.svc.cluster.local.example.test', 'http://accounts.demo.svc.example.test',
    'http://accounts.demo.svcx', 'http://accounts.demo.svc.', 'http://accounts.demo.svc.cluster',
    'http://accounts-.demo.svc', 'http://-accounts.demo.svc', 'http://a.-demo.svc', 'http://a.demo-.svc',
    'http://account_api.demo.svc', 'http://a..svc', `http://${'a'.repeat(64)}.demo.svc`,
    'http://accounts%2edemo.svc', 'http://accounts.\tdemo.svc', 'http://accounts.demo.svc\\evil',
    `ftp://${host}`, `http://user@${host}`, `https://${host}@example.test`, `http://${host}:0`,
    `http://${host}:65536`, `http://${host}:`, `https://${host}/path`, `https://${host}/a/..`,
    `https://${host}?q`, `https://${host}#fragment`,
  ]) {
    assert.throws(() => config(origin), /INVALID_CONFIG: AMR_IDENTITY_INTERNAL_URL/, origin);
  }
});

const authUserId = 'private-auth-subject';
const appUserId = 'private-app-subject';
const workspaceId = 'private-workspace';
const email = 'private-email@example.test';
const internalToken = 'test-only-private-credential';
const body = 'private-response-marker';
const sensitive = [authUserId, appUserId, workspaceId, email, internalToken, body];
const identity = {
  active: true, authUserId, appUserId, email, name: body, membershipTier: 'pro',
  workspace: { workspaceId, workspaceMemberId: 'member', role: 'owner' },
};

function assertPrivate(value: unknown) {
  const text = inspect(value, { depth: null, showHidden: true, maxStringLength: null });
  for (const marker of sensitive) assert.equal(text.includes(marker), false, 'private field in diagnostic');
}

for (const scenario of ['success', 'timeout', 'transport', 'http', 'malformed', 'invalid']) {
  test(`account reads keep private inputs and responses out of logs, errors and spans on ${scenario}`, async (t) => {
    const exported: string[] = [];
    const warnings: unknown[] = [];
    const calls: Array<{ url: string; headers: Headers }> = [];
    const apiUrl = 'http://accounts.demo.svc:8080';
    const lens = createCloudNodeLens({
      role: 'api', config: config(apiUrl), version: 'test',
      otlpOverrides: {
        flushIntervalMs: 0,
        fetchImpl: async (_input, init) => {
          exported.push(String(init?.body));
          return Response.json({});
        },
      },
    });
    t.after(() => lens.shutdown(1000));
    const fetcher = createAmrIdentityFetch(lens, async (input, init) => {
      calls.push({ url: String(input), headers: new Headers(init?.headers) });
      if (scenario === 'success') return Response.json(identity);
      if (scenario === 'http') return Response.json(identity, { status: 503 });
      if (scenario === 'malformed') return new Response(sensitive.join(' '));
      if (scenario === 'invalid') return Response.json({ active: true, error: body, email });
      if (scenario === 'timeout') await delay(1000, undefined, { signal: init?.signal ?? undefined });
      throw new Error(sensitive.join(' '));
    });
    const client = new AmrIdentityClient({
      apiUrl, internalToken, fetcher, timeoutMs: scenario === 'timeout' ? 10 : 5000,
      logger: { warn: (...args) => warnings.push(args) },
    });
    await lens.withContext({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) }, async () => {
      const lookup = client.lookupIdentity(authUserId, { externalWorkspaceId: workspaceId });
      if (scenario === 'success') {
        assert.equal((await lookup).kind, 'ok');
      } else {
        await assert.rejects(lookup, (error: unknown) => {
          assert.ok(error instanceof CloudError);
          assert.equal(error.status, 503);
          assert.equal(error.cause, undefined);
          assertPrivate([error, error.toJSON()]);
          return true;
        });
      }
      assert.equal(await client.lookupBillingPlanTier(appUserId), scenario === 'success' ? 'pro' : 'unknown');
    });
    await lens.flush({ timeoutMs: 2000 });
    assert.deepEqual(calls.map(call => call.url), [
      `${apiUrl}/api/internal/identity/${authUserId}?workspaceId=${workspaceId}`,
      `${apiUrl}/api/internal/billing/summary/${appUserId}`,
    ]);
    for (const { headers } of calls) {
      assert.equal(headers.get('x-internal-token'), internalToken);
      assert.ok(headers.has('traceparent'));
    }
    assert.equal(exported.join('').match(/amr-identity GET/g)?.length, 2);
    assert.equal(warnings.length, scenario === 'success' ? 0 : ['malformed', 'invalid'].includes(scenario) ? 1 : 2);
    assertPrivate([warnings, exported]);
  });
}

test('identity cache failures never expose command arguments', async () => {
  for (const operation of ['get', 'set', 'del']) {
    const fail = () => { throw Object.assign(new Error(body), { command: { args: sensitive } }); };
    const client = new AmrIdentityClient({
      apiUrl: 'https://example.test', internalToken,
      fetcher: async () => Response.json(identity),
      cache: {
        get: async () => operation === 'get' ? fail() : operation === 'del' ? body : null,
        set: async () => fail(),
        del: async () => fail(),
      },
    });
    await assert.rejects(client.lookupIdentity(authUserId), (error: unknown) => {
      assert.ok(error instanceof Error);
      assertPrivate(error);
      return true;
    });
  }
});

test('redacting cache diagnostics preserves the public error code and HTTP status', async () => {
  const client = new AmrIdentityClient({
    apiUrl: 'https://example.test', internalToken,
    cache: {
      async get() {
        throw new CloudError('AUTH_UNAVAILABLE', body, { status: 503, cause: new Error(email), details: { workspaceId } });
      },
      async set() { assert.fail('unexpected write'); },
      async del() { assert.fail('unexpected eviction'); },
    },
  });
  await assert.rejects(client.lookupIdentity(authUserId), (error: unknown) => {
    assert.ok(error instanceof CloudError);
    assert.equal(error.status, 503);
    assert.equal(error.toJSON().errorCode, 'auth_unavailable');
    assertPrivate(error);
    return true;
  });
});

test('account reads release stalled error responses before their upstream timeout', async t => {
  const statuses = [429, 500, 502, 503, 403, 503];
  let received = 0;
  let open = 0;
  const server = createServer((_req, res) => {
    open++;
    res.once('close', () => { open--; });
    res.writeHead(statuses[received++]!);
    res.flushHeaders();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const client = new AmrIdentityClient({
    apiUrl: `http://127.0.0.1:${address.port}`, internalToken, logger: { warn() {} }, timeoutMs: 5000,
  });
  for (const status of statuses.slice(0, -1)) {
    await assert.rejects(client.lookupIdentity(authUserId, { strictGame: status === 403 }), {
      code: 'AUTH_UNAVAILABLE', status: 503, message: new RegExp(`HTTP ${status}`),
    });
  }
  assert.equal(await client.lookupBillingPlanTier(appUserId), 'unknown');
  assert.equal(received, statuses.length);
  for (let i = 0; i < 100 && open; i++) await delay(10);
  assert.equal(open, 0);
});
