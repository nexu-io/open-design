import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { AmrIdentityClient, AmrOneTapError } from '../../src/auth/amr-identity.ts';
import { createCloudNodeLens, createIdentityFetch } from '../../src/infra/node-lens.ts';

const detail = 'fixture-token test@example.invalid fixture-account';
const ticket = { authUserId: 'fixture-account', appUserId: 'fixture-app', sessionProof: 'fixture-token' };

function client(fetcher: typeof fetch, logs: unknown[]) {
  return new AmrIdentityClient({
    apiUrl: 'https://example.invalid',
    internalToken: 'fixture-token',
    oneTapApiUrl: 'https://example.invalid',
    oneTapInternalToken: 'fixture-token',
    transientRetryDelayMs: 0,
    logger: { warn: (...args) => logs.push(args) },
    fetcher,
  });
}

test('One Tap transport diagnostics keep a fixed reason and diagnostic ID after retry', async () => {
  const logs: unknown[] = [];
  let calls = 0;
  const identity = client(async () => {
    calls++;
    throw new Error(detail, { cause: new Error(detail) });
  }, logs);
  await assert.rejects(identity.createOneTapHandoffTicket(ticket), (error) => {
    if (!(error instanceof AmrOneTapError)) return false;
    const logged = JSON.stringify(logs);
    assert.deepEqual({
      calls,
      status: error.status,
      code: error.code,
      cause: error.cause,
      hasDiagnosticId: /"diagnosticId":"[a-f0-9-]{36}"/.test(logged),
      transport: logged.includes('"reason":"transport"'),
      hasFixture: /fixture-|test@/.test(inspect([logs, error], { depth: null })),
    }, {
      calls: 2,
      status: 503,
      code: 'AUTH_UNAVAILABLE',
      cause: undefined,
      hasDiagnosticId: true,
      transport: true,
      hasFixture: false,
    });
    return true;
  });
});

for (const [status, code, expectedStatus, expectedCode, attempts] of [
  [400, 'CHALLENGE_INVALID', 400, 'CHALLENGE_INVALID', 1],
  [401, 'SESSION_PROOF_INVALID', 401, 'SESSION_PROOF_INVALID', 1],
  [403, 'ACCOUNT_BANNED', 403, 'ACCOUNT_BANNED', 1],
  [403, 'CHALLENGE_INVALID', 403, 'CHALLENGE_INVALID', 1],
  [404, 'USER_NOT_FOUND', 404, 'USER_NOT_FOUND', 1],
  [409, 'LINK_CONFIRM_REQUIRED', 409, 'LINK_CONFIRM_REQUIRED', 1],
  [503, 'ONE_TAP_UNAVAILABLE', 503, 'ONE_TAP_UNAVAILABLE', 1],
  [502, 'UNKNOWN', 503, 'AUTH_UNAVAILABLE', 2],
  [503, 'AUTH_UNAVAILABLE', 503, 'AUTH_UNAVAILABLE', 2],
  [504, 'UNKNOWN', 503, 'AUTH_UNAVAILABLE', 2],
  [400, 'fixture-account', 400, 'INVALID_ID_TOKEN', 1],
  [403, 'fixture-account', 403, 'FORBIDDEN', 1],
  [409, 'fixture-account', 409, 'LINK_CONFIRM_REQUIRED', 1],
] as const) {
  const label = code === 'fixture-account' ? 'unregistered code' : code;
  test(`One Tap HTTP ${status} keeps fixed diagnostics for ${label}`, async () => {
    const logs: unknown[] = [];
    let calls = 0;
    const identity = client(async () => {
      calls++;
      return Response.json({ code, message: detail, error: detail }, { status });
    }, logs);
    await assert.rejects(identity.createOneTapHandoffTicket(ticket), (error) => {
      if (!(error instanceof AmrOneTapError)) return false;
      const message = `OpenDesign authentication service failed with HTTP ${status}.`;
      assert.deepEqual({
        calls,
        status: error.status,
        code: error.code,
        body: error.toJSON(),
        hasFixture: /fixture-|test@/.test(inspect([logs, error, error.toJSON()], { depth: null })),
      }, {
        calls: attempts,
        status: expectedStatus,
        code: expectedCode,
        body: { code: expectedCode, message, error: message },
        hasFixture: false,
      });
      return true;
    });
  });
}

test('identity POST spans keep fixed diagnostics and timing across a One Tap retry', async (t) => {
  const traces: string[] = [];
  const lens = createCloudNodeLens({
    role: 'api',
    version: 'test',
    config: { NODE_ENV: 'test', OTEL_TRACES_SAMPLE_RATE: 1, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://collector.invalid' },
    otlpOverrides: {
      flushIntervalMs: 0,
      fetchImpl: async (_, init) => {
        traces.push(String(init?.body));
        return new Response('{}');
      },
    },
  });
  t.after(() => lens.shutdown());
  let calls = 0;
  const base: typeof fetch = async () => {
    if (++calls === 1) throw new Error(detail);
    return Response.json({ error: detail }, { status: 502 });
  };
  const identity = client(createIdentityFetch(lens, base), []);
  const failure = await lens.withContext({ traceId: 'a'.repeat(32) }, () =>
    identity.createOneTapHandoffTicket(ticket).catch((error: unknown) => error),
  );
  await lens.flush({ timeoutMs: 2000 });
  const exported = traces.join('');
  assert.deepEqual({
    message: failure instanceof AmrOneTapError ? failure.message : undefined,
    spans: exported.match(/amr-identity POST/g)?.length,
    timed: exported.match(/startTimeUnixNano.*?endTimeUnixNano/g)?.length,
    status: exported.match(/"http\.response\.status_code","value":\{"intValue":"(\d+)"/)?.[1],
    hasFixture: /fixture-|test@/.test(exported),
  }, {
    message: 'OpenDesign authentication service failed with HTTP 502.',
    spans: 2,
    timed: 2,
    status: '502',
    hasFixture: false,
  });
});
