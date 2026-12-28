import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  WindowedRateLimiter,
  resolveTrustedClientIp,
  type RateLimitConsumer,
} from '../../src/infra/request-rate-limit.ts';

const headers = (values: Record<string, string>): { get(name: string): string | null } => ({
  get(name: string) {
    return values[name.toLowerCase()] ?? null;
  },
});

describe('resolveTrustedClientIp', () => {
  it('counts trusted hops from the right of X-Forwarded-For and keeps the nearest proxy address', () => {
    const forwarded = headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1, 10.0.0.2' });
    assert.equal(resolveTrustedClientIp(forwarded, { trustProxyHops: 1, fallback: 'direct' }), '10.0.0.2');
    assert.equal(resolveTrustedClientIp(forwarded, { trustProxyHops: 2, fallback: 'direct' }), '10.0.0.1');
    assert.equal(resolveTrustedClientIp(forwarded, { trustProxyHops: 3, fallback: 'direct' }), '203.0.113.7');
    // More trusted hops than entries must not read past the list.
    assert.equal(resolveTrustedClientIp(forwarded, { trustProxyHops: 9, fallback: 'direct' }), '203.0.113.7');
  });

  it('falls back to X-Real-IP so a proxy that only sets that header still yields per-client buckets', () => {
    const realIpOnly = headers({ 'x-real-ip': '198.51.100.24' });
    assert.equal(resolveTrustedClientIp(realIpOnly, { trustProxyHops: 1, fallback: 'direct' }), '198.51.100.24');
    assert.equal(resolveTrustedClientIp(realIpOnly, { trustProxyHops: 1, fallback: 'local' }), '198.51.100.24');
    // An empty forwarded list is not an address: keep looking.
    const blankForwarded = headers({ 'x-forwarded-for': ' , ', 'x-real-ip': '198.51.100.25' });
    assert.equal(resolveTrustedClientIp(blankForwarded, { trustProxyHops: 1, fallback: 'direct' }), '198.51.100.25');
  });

  it('ignores proxy headers entirely when no hop is trusted and keeps the caller vocabulary', () => {
    const spoofed = headers({ 'x-forwarded-for': '203.0.113.7', 'x-real-ip': '198.51.100.24' });
    assert.equal(resolveTrustedClientIp(spoofed, { trustProxyHops: 0, fallback: 'direct' }), 'direct');
    assert.equal(resolveTrustedClientIp(headers({}), { trustProxyHops: 1, fallback: 'local' }), 'local');
  });
});

describe('WindowedRateLimiter', () => {
  it('enforces a per-key window, isolates namespaces and resets after the window', async () => {
    let now = 1_000;
    const limiter = new WindowedRateLimiter({ now: () => now });
    const policy = { perKeyLimit: 2, windowMs: 60_000 };

    assert.equal(await limiter.allow('tracking', '203.0.113.7', policy), true);
    assert.equal(await limiter.allow('tracking', '203.0.113.7', policy), true);
    assert.equal(await limiter.allow('tracking', '203.0.113.7', policy), false);
    // Another key keeps its own allowance.
    assert.equal(await limiter.allow('tracking', '203.0.113.8', policy), true);
    // Another namespace never shares the bucket.
    assert.equal(await limiter.allow('game-play', '203.0.113.7', policy), true);

    now += 60_001;
    assert.equal(await limiter.allow('tracking', '203.0.113.7', policy), true);
  });

  it('applies a shared global budget across keys without spending it for an already throttled key', async () => {
    let now = 5_000;
    const limiter = new WindowedRateLimiter({ now: () => now });
    const policy = { perKeyLimit: 1, globalLimit: 2, windowMs: 60_000 };

    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.1', policy), true);
    // Same key again: rejected by its own limit, so the shared budget stays untouched.
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.1', policy), false);
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.2', policy), true);
    // The global budget is now exhausted for new keys.
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.3', policy), false);

    now += 60_001;
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.3', policy), true);
  });

  it('uses the shared limiter when available and falls back to the local window when it fails', async () => {
    const consumed: string[] = [];
    let fail = false;
    const consumer: RateLimitConsumer = {
      async consume(key, limit) {
        if (fail) throw new Error('Redis unavailable');
        consumed.push(`${key}:${limit}`);
        return { allowed: !key.endsWith(':global') || limit > 0 };
      },
    };
    const limiter = new WindowedRateLimiter({ rateLimiter: consumer, now: () => 10_000 });

    assert.equal(
      await limiter.allow('tracking', '203.0.113.7', { perKeyLimit: 60, globalLimit: 1200 }),
      true,
    );
    assert.equal(consumed.length, 2);
    assert.match(consumed[0]!, /^tracking:[0-9a-f]{24}:60$/);
    assert.equal(consumed[1], 'tracking:global:1200');

    // A failing shared limiter degrades to the bounded local window instead of rejecting traffic.
    fail = true;
    assert.equal(
      await limiter.allow('tracking', '203.0.113.7', { perKeyLimit: 1, globalLimit: 1200 }),
      true,
    );
    assert.equal(
      await limiter.allow('tracking', '203.0.113.7', { perKeyLimit: 1, globalLimit: 1200 }),
      false,
    );
  });

  it('never spends the shared global budget for a key the distributed limiter already throttled', async () => {
    const consumed: string[] = [];
    let perKeyAllowed = false;
    let globalAllowed = true;
    const limiter = new WindowedRateLimiter({
      rateLimiter: {
        async consume(key) {
          consumed.push(key);
          return { allowed: key.endsWith(':global') ? globalAllowed : perKeyAllowed };
        },
      },
    });
    const policy = { perKeyLimit: 60, globalLimit: 600 };

    // A throttled key returns before the global bucket is consumed at all.
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.24', policy), false);
    assert.equal(consumed.length, 1);
    assert.match(consumed[0]!, /^game-play:[0-9a-f]{24}$/);
    assert.deepEqual(
      consumed.filter((key) => key.endsWith(':global')),
      [],
    );

    // An allowed key still spends the shared budget, in per-key-then-global order.
    perKeyAllowed = true;
    consumed.length = 0;
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.25', policy), true);
    assert.equal(consumed.length, 2);
    assert.match(consumed[0]!, /^game-play:[0-9a-f]{24}$/);
    assert.equal(consumed[1], 'game-play:global');

    // And the shared budget keeps enforcing its own limit for an otherwise allowed key.
    globalAllowed = false;
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.26', policy), false);
    assert.equal(consumed.filter((key) => key === 'game-play:global').length, 2);
    // A global rejection is a policy answer, not a shared-limiter failure: nothing falls back to memory.
    assert.equal(await limiter.allow('game-play', 'guest:198.51.100.26', policy), false);
  });

  it('hashes the raw key so no address reaches the shared limiter or the local map verbatim', async () => {
    const consumed: string[] = [];
    const limiter = new WindowedRateLimiter({
      rateLimiter: { async consume(key) { consumed.push(key); return { allowed: true }; } },
    });
    await limiter.allow('game-play', 'guest:198.51.100.24:Mozilla/5.0', { perKeyLimit: 60 });
    assert.equal(consumed.length, 1);
    assert.doesNotMatch(consumed[0]!, /198\.51\.100\.24/);
    assert.match(consumed[0]!, /^game-play:[0-9a-f]{24}$/);
  });
});
