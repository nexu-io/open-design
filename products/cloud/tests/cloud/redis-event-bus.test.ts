import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { Redis } from 'ioredis';
import { setImmediate } from 'node:timers/promises';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { ExportService, type ExportServiceDeps, type ExportJobRecord } from '../../src/services/export-service.ts';
import { RedisEventBus, jobChannel } from '../../src/infra/redis.ts';

function fixture(t: TestContext, connected = true) {
  t.mock.method(Redis.prototype, 'connect', async () => {});
  const subscriptions: PromiseWithResolvers<void>[] = [];
  let client: Redis;
  const subscribe = t.mock.method(Redis.prototype, 'subscribe', function (this: Redis) {
    client = this;
    const ack = Promise.withResolvers<void>();
    subscriptions.push(ack);
    return ack.promise;
  });
  const unsubscribe = t.mock.method(Redis.prototype, 'unsubscribe', async () => {});
  const bus = new RedisEventBus('redis://127.0.0.1:6379');
  if (connected) bus['sub'].emit('ready');
  return {
    bus,
    subscriptions, subscribe, unsubscribe,
    send: () => client.emit('message', 'project', '{"change":1}'),
  };
}

it('waits for the same initial Redis ACK before either project listener is ready', async t => {
  const { bus, subscriptions, subscribe, unsubscribe, send } = fixture(t);
  const first = t.mock.fn(), second = t.mock.fn();
  const a = bus.subscribe('project', first);
  const b = bus.subscribe('project', second);
  let ready = 0;
  void a.then(() => { ready++; });
  void b.then(() => { ready++; });
  await Promise.resolve();
  assert.equal(ready, 0);
  assert.equal(subscribe.mock.callCount(), 1);
  subscriptions[0].resolve();
  const [releaseA, releaseB] = await Promise.all([a, b]);
  send();
  assert.deepEqual(first.mock.calls[0].arguments, [{change: 1}, 'project']);
  assert.equal(second.mock.callCount(), 1);
  await releaseA();
  send();
  assert.equal(first.mock.callCount(), 1);
  assert.equal(second.mock.callCount(), 2);
  assert.equal(unsubscribe.mock.callCount(), 0);
  await Promise.all([releaseB(), releaseB()]);
  assert.equal(unsubscribe.mock.callCount(), 1);
});

it('rejects every waiter on a failed ACK and can subscribe again without leaked listeners', async t => {
  const { bus, subscriptions, send } = fixture(t);
  const abandoned = t.mock.fn(), fresh = t.mock.fn();
  const failed = Promise.allSettled([bus.subscribe('project', abandoned), bus.subscribe('project', abandoned)]);
  const error = new Error('SUBSCRIBE failed');
  subscriptions[0].reject(error);
  const results = await failed;
  assert.deepEqual(results, [{status: 'rejected', reason: error}, {status: 'rejected', reason: error}]);
  const retry = bus.subscribe('project', fresh);
  assert.equal(subscriptions.length, 2);
  subscriptions[1].resolve();
  const release = await retry;
  send();
  assert.equal(abandoned.mock.callCount(), 0);
  assert.equal(fresh.mock.callCount(), 1);
  await release();
});

it('keeps each lease until release and a replacement subscription survives an outstanding unsubscribe', async t => {
  const { bus, subscriptions, unsubscribe, send } = fixture(t);
  const callback = t.mock.fn();
  const a = bus.subscribe('project', callback);
  const b = bus.subscribe('project', callback);
  subscriptions[0].resolve();
  const [releaseA, releaseB] = await Promise.all([a, b]);
  send();
  assert.equal(callback.mock.callCount(), 1);
  await releaseA();
  assert.equal(unsubscribe.mock.callCount(), 0);
  const ack = Promise.withResolvers<void>();
  unsubscribe.mock.mockImplementationOnce(() => ack.promise);
  const leaving = releaseB();
  const next = bus.subscribe('project', callback);
  assert.equal(subscriptions.length, 2);
  ack.resolve();
  await leaving;
  subscriptions[1].resolve();
  const releaseNext = await next;
  await releaseA();
  send();
  assert.equal(callback.mock.callCount(), 2);
  await releaseNext();
  assert.equal(unsubscribe.mock.callCount(), 2);
});

it('tells reconnect listeners when the subscriber connection is ready again, not on the first connect (OPEND-6672)', async t => {
  const { bus } = fixture(t, false);
  const sub = (bus as unknown as { sub: Redis }).sub;
  const reconnected = t.mock.fn();
  const failing = t.mock.fn(() => { throw new Error('listener failed'); });
  const releaseFailing = bus.onReconnect(failing);
  const release = bus.onReconnect(reconnected);
  sub.emit('ready');
  assert.equal(reconnected.mock.callCount(), 0);
  sub.emit('ready');
  assert.equal(failing.mock.callCount(), 1);
  assert.equal(reconnected.mock.callCount(), 1);
  release();
  releaseFailing();
  sub.emit('ready');
  assert.equal(reconnected.mock.callCount(), 1);
});

it('keeps cancelled subscriptions out of both real ioredis queues while disconnected', async t => {
  t.mock.method(Redis.prototype, 'connect', async () => {});
  const bus = new RedisEventBus('redis://127.0.0.1:6379');
  const sub = bus['sub'];
  sub.emit('ready');
  sub.emit('close');
  const channel = 'om:mcp:cancel:session';
  const subscribe = t.mock.method(sub, 'subscribe');
  for (let i = 0; i < 100; i++) {
    const controller = new AbortController();
    const pending = bus.subscribe(channel, () => {}, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
  }
  assert.equal(bus['channels'].size, 0);
  assert.equal(bus['deferredSubscriptions'].size, 0);
  assert.equal(sub['commandQueue'].length, 0);
  assert.equal(sub['offlineQueue'].length, 0);
  assert.equal(subscribe.mock.callCount(), 0);

  const listener = t.mock.fn();
  const ack = Promise.withResolvers<number>();
  subscribe.mock.mockImplementation(() => ack.promise);
  const first = bus.subscribe(channel, listener);
  const second = bus.subscribe(channel, listener);
  assert.equal(subscribe.mock.callCount(), 0);
  sub.emit('ready');
  assert.deepEqual(subscribe.mock.calls.map(call => call.arguments), [[channel]]);
  ack.resolve(1);
  const releases = await Promise.all([first, second]);
  sub.emit('message', channel, '{"requestId":42}');
  assert.deepEqual(listener.mock.calls.map(call => call.arguments), [[{ requestId: 42 }, channel]]);
  t.mock.method(sub, 'unsubscribe', async () => 0);
  await Promise.all(releases.map(release => release()));
  assert.equal(bus['channels'].size, 0);
});

function exportFixture(t: TestContext) {
  const { bus, subscriptions, unsubscribe } = fixture(t);
  const jobId = '44444444-4444-4444-8444-444444444444';
  const auth = { workspaceId: 'workspace' } as AuthContext;
  const service = new ExportService({ eventBus: bus } as unknown as ExportServiceDeps);
  t.mock.method(service, 'getExport', async () => ({ state: 'running' } as ExportJobRecord));
  const channel = jobChannel(jobId);
  return {
    wait: (signal?: AbortSignal) => service.waitForExport(auth, jobId, { waitMs: 25, signal }),
    listenerCount: () => bus['channels'].get(channel)?.listeners.size ?? 0,
    pendingCount: () => bus['channels'].get(channel)?.['pending']?.size ?? 0,
    subscriptions, unsubscribe,
  };
}

it('detaches each timed-out export listener and ACK waiter even if Redis never replies', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = exportFixture(t);
  for (let i = 0; i < 3; i++) {
    const result = f.wait();
    await setImmediate();
    assert.equal(f.listenerCount(), 1);
    t.mock.timers.tick(25);
    assert.equal(f.listenerCount(), 0);
    assert.equal(f.pendingCount(), 0);
    assert.equal((await result).state, 'running');
  }
  assert.equal(f.subscriptions.length, 1);
});

it('prunes empty online channels after a stalled ACK without unsubscribing replacements', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { bus, subscriptions, unsubscribe } = fixture(t);
  const controller = new AbortController();
  const abandoned = bus.subscribe('project', () => {}, { signal: controller.signal });
  controller.abort();
  await assert.rejects(abandoned, { name: 'AbortError' });
  t.mock.timers.tick(1000);
  assert.equal(bus['channels'].size, 0);
  const active = bus.subscribe('project', () => {});
  subscriptions[0].resolve();
  subscriptions[1].resolve();
  const release = await active;
  assert.equal(unsubscribe.mock.callCount(), 0);
  await release();
  assert.equal(unsubscribe.mock.callCount(), 1);
});

it('cancels shared export waits independently and unsubscribes once after an orphaned ACK', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = exportFixture(t);
  const first = new AbortController();
  const second = new AbortController();
  const a = f.wait(first.signal);
  const b = f.wait(second.signal);
  await setImmediate();
  assert.equal(f.listenerCount(), 2);
  first.abort();
  assert.equal(f.listenerCount(), 1);
  assert.equal(f.pendingCount(), 1);
  assert.equal(f.unsubscribe.mock.callCount(), 0);
  second.abort();
  assert.equal(f.listenerCount(), 0);
  await Promise.all([a, b]);
  assert.equal(f.unsubscribe.mock.callCount(), 0);
  f.subscriptions[0].resolve();
  await setImmediate();
  assert.equal(f.unsubscribe.mock.callCount(), 1);
});

it('preserves a surviving subscription to the same listener across a pre-ACK abort', async t => {
  const { bus, subscriptions, unsubscribe, send } = fixture(t);
  const listener = t.mock.fn();
  const controller = new AbortController();
  const first = bus.subscribe('project', listener, { signal: controller.signal });
  const second = bus.subscribe('project', listener);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  subscriptions[0].resolve();
  const release = await second;
  send();
  assert.equal(listener.mock.callCount(), 1);
  assert.equal(unsubscribe.mock.callCount(), 0);
  await release();
  assert.equal(unsubscribe.mock.callCount(), 1);
});

for (const event of ['close', 'error', 'end']) {
  it(`prunes abandoned Redis channels before and during a subscriber ${event}`, async t => {
    const { bus, subscriptions, unsubscribe } = fixture(t);
    const controller = new AbortController();
    const abandoned = Array.from({ length: 80 }, (_, i) => {
      const abort = new AbortController();
      const pending = bus.subscribe('job-' + i, () => {}, { signal: abort.signal });
      abort.abort();
      return assert.rejects(pending, { name: 'AbortError' });
    });
    await Promise.all(abandoned);
    const active = bus.subscribe('active', () => {}, { signal: controller.signal });
    bus['sub'].emit(event, new Error('offline'));
    assert.equal(bus['channels'].size, 1);
    controller.abort();
    await assert.rejects(active, { name: 'AbortError' });
    assert.equal(bus['channels'].size, 0);

    bus['sub'].emit('ready');
    const replacement = bus.subscribe('job-0', () => {});
    subscriptions[0].resolve();
    subscriptions[1].resolve();
    subscriptions.at(-1)!.resolve();
    const release = await replacement;
    assert.deepEqual(unsubscribe.mock.calls.map(call => call.arguments), [['job-1']]);
    await release();
    assert.equal(bus['channels'].size, 0);
    assert.equal(unsubscribe.mock.callCount(), 2);
  });
}
