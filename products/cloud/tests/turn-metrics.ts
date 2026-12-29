import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { serve } from '@hono/node-server';
import { createApiApp } from '../src/entrypoints/api.ts';
import { parseConfig } from '../src/infra/config.ts';

/** Scrape the API in the same process that runs the test conversations. */
export async function serveTurnMetrics(t: TestContext, runtimeRoot: string) {
  const { app, unregisterShelfBridge, cloudTracking } = createApiApp({
    config: parseConfig({
      NODE_ENV: 'test', WORKER_ROLE: 'api', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'unused', REDIS_URL: 'unused', LOG_LEVEL: 'error',
    }),
    db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
    runtimeRoot,
    disableWelcomeBootstrap: true,
  });
  const api = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  t.after(async () => {
    unregisterShelfBridge();
    await cloudTracking.shutdown({ timeoutMs: 1000 });
    await new Promise<void>(resolve => api.close(() => resolve()));
  });
  await once(api, 'listening');
  const origin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  const readMetrics = async (headers?: HeadersInit) => {
    const response = await fetch(`${origin}/metrics`, { headers });
    assert.equal(response.status, 200);
    return response.text();
  };
  return { origin, readMetrics };
}
