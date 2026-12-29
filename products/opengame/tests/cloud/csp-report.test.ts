import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { describe, it } from 'node:test';
import { cspReportRoutes } from '../../src/routes/csp-report.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { createLogger } from '../../src/infra/logger.ts';

const APP_ORIGIN = 'https://app.example.test';

function fixture(limiter = new WindowedRateLimiter()) {
  const entries: Record<string, unknown>[] = [];
  const logger = createLogger({ sink: (_, line) => entries.push(JSON.parse(line)) });
  const router = cspReportRoutes({
    logger,
    limiter,
    trustProxyHops: 0,
    appOrigin: APP_ORIGIN,
  });
  const report = (body: unknown, contentType = 'application/csp-report', origin = APP_ORIGIN) =>
    router.request('/', { method: 'POST', body: JSON.stringify(body), headers: {
      'content-type': contentType, origin,
    } });
  return { entries, report, router, logger };
}

describe('Studio CSP reports', () => {
  it('accepts both browser report formats without retaining URLs, samples or user information', async () => {
    const { entries, report } = fixture();
    assert.equal((await report({ 'csp-report': {
      'document-uri': 'https://app.example.test/private-document',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://assets.example.test/private-file?private-query#private-fragment',
      'script-sample': 'private-sample',
      'source-file': 'private-source',
    } })).status, 204);
    assert.equal((await report([{ type: 'csp-violation', url: 'private-document', body: {
      effectiveDirective: 'style-src-attr', blockedURL: 'inline', sample: 'private-sample',
    } }, { type: 'csp-violation', body: {
      effectiveDirective: 'img-src', blockedURL: 'data:text/plain,private-data',
    } }], 'application/reports+json')).status, 204);
    assert.deepEqual(entries.map(({ directive, resourceOrigin }) => ({ directive, resourceOrigin })), [
      { directive: 'script-src-elem', resourceOrigin: 'https://assets.example.test' },
      { directive: 'style-src-attr', resourceOrigin: 'inline' },
      { directive: 'img-src', resourceOrigin: 'data' },
    ]);
    assert.doesNotMatch(JSON.stringify(entries), /private-/);
  });

  it('rejects cross-origin, excessive and unsupported submissions, and rate limits entries not batches', async () => {
    const { entries, report } = fixture();
    const entry = { type: 'csp-violation', body: { effectiveDirective: 'script-src', blockedURL: 'inline' } };
    assert.equal((await report([entry], 'application/reports+json', 'https://other.example.test')).status, 403);
    assert.equal((await report(entry, 'application/json')).status, 415);
    assert.equal((await report(Array(21).fill(entry), 'application/reports+json')).status, 400);
    assert.equal((await report({ 'csp-report': { huge: 'x'.repeat(40_000) } })).status, 413);
    for (let i = 0; i < 3; i++) assert.equal((await report(Array(20).fill(entry), 'application/reports+json')).status, 204);
    assert.equal((await report([entry], 'application/reports+json')).status, 429);
    assert.equal(entries.length, 60);
  });
});

it('drops a chunked CSP report when the client disconnects during the body limit check', async () => {
  const { entries, router } = fixture();
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"csp-report":')); },
    pull(controller) { controller.error(new DOMException('Disconnected', 'AbortError')); },
  });
  const init = {
    method: 'POST', headers: { 'content-type': 'application/csp-report', origin: APP_ORIGIN },
    body, duplex: 'half',
  };
  const response = await router.request('/', init);
  assert.equal(response.status, 204);
  assert.deepEqual(entries, []);
});

for (const framing of ['chunked', 'fixed-length']) {
  const framingHeaders = framing === 'chunked' ? { 'transfer-encoding': 'chunked' } : { 'content-length': '32' };
  it(`drops a partial ${framing} HTTP report without logging an unhandled API error`, { timeout: 10_000 }, async t => {
    const { router, logger, entries } = fixture();
    router.onError((error, c) => {
      logger.error('Unhandled API error', { error });
      return c.body(null, 500);
    });
    // The disconnected client cannot receive the response. Observe it at the adapter boundary.
    const status = Promise.withResolvers<number>();
    const listener = getRequestListener(async req => {
      const response = await router.fetch(req);
      status.resolve(response.status);
      return response;
    });
    const server = createServer(listener);
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const client = request({
      host: '127.0.0.1', port: address.port, method: 'POST',
      headers: { 'content-type': 'application/csp-report', origin: APP_ORIGIN, ...framingHeaders },
    });
    client.on('error', error => {
      if (!client.destroyed || (error as NodeJS.ErrnoException).code !== 'ECONNRESET') status.reject(error);
    });
    server.once('request', incoming => incoming.once('data', () => client.destroy()));
    client.write('{"csp-report":');
    assert.deepEqual({ status: await status.promise, entries }, { status: 204, entries: [] });
  });
}

it('preserves malformed JSON handling for both report formats', async () => {
  const { router, entries } = fixture();
  for (const [type, expected] of [['application/csp-report', 204], ['application/reports+json', 400]] as const) {
    const response = await router.request('/', {
      method: 'POST', headers: { 'content-type': type, origin: APP_ORIGIN }, body: '{',
    });
    assert.equal(response.status, expected);
  }
  assert.deepEqual(entries, []);
});

it('only ignores disconnects while reading the body, including requests with Content-Length', async () => {
  const { router, entries } = fixture();
  const unexpected: Error[] = [];
  router.onError((error, c) => {
    unexpected.push(error);
    return c.body(null, 500);
  });
  const aborted = Object.assign(new Error('connection lost'), { code: 'ECONNRESET' });
  const otherReset = Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
  const otherAbort = new Error('aborted');
  for (const headers of [new Headers(), new Headers({ 'content-length': '32' })]) {
    headers.set('content-type', 'application/reports+json');
    for (const error of [aborted, otherReset, otherAbort]) {
      const body = new ReadableStream({ start(controller) { controller.error(error); } });
      const signal = error === otherReset ? undefined : AbortSignal.abort();
      const init = { method: 'POST', headers, body, signal, duplex: 'half' };
      assert.equal((await router.request('/', init)).status, error === aborted ? 204 : 500);
    }
  }
  assert.deepEqual(unexpected, [otherReset, otherAbort, otherReset, otherAbort]);
  assert.deepEqual(entries, []);
});

it('propagates a matching reset from a downstream dependency', async t => {
  const limiter = new WindowedRateLimiter();
  const reset = Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
  t.mock.method(limiter, 'allow', async () => { throw reset; });
  const { router, report } = fixture(limiter);
  const errors: Error[] = [];
  router.onError((error, c) => {
    errors.push(error);
    return c.body(null, 500);
  });
  assert.equal((await report({})).status, 500);
  assert.deepEqual(errors, [reset]);
});
