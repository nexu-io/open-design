import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { browserAutomation, browserExecutable } from '../../shared/browser-executable.ts';
import { pluginRoot, runHyperframesIsolated } from '../../hyperframes.ts';
import {
  applyRenderEgressProxyArgs,
  fixCaptureModule,
  registerRenderAllowedLoopbackHost,
} from '../../shared/hyperframes-capture-fix.mjs';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import {
  RenderEgressDnsCache,
  isRenderEgressHostnameAllowed,
  isRenderEgressPublicIp,
  sanitizeBlockedLogTarget,
  startRenderEgressProxy,
  type ResolvedDnsRecord,
} from '../../src/workers/render-egress-proxy.ts';
import {
  assertRenderSubprocessEnvClean,
  assertValidRenderEgressProxyUrl,
  buildRenderSubprocessEnv,
} from '../../src/workers/render-env.ts';

function trackNetServer(server: net.Server): () => Promise<void> {
  const sockets = new Set<net.Socket>();
  server.on('connection', (sock) => {
    sockets.add(sock);
    sock.once('close', () => sockets.delete(sock));
  });
  return () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      for (const sock of sockets) {
        if (!sock.destroyed) sock.destroy();
      }
    });
}

function sendRawConnect(
  proxyPort: number,
  authority: string,
  payload?: string,
): Promise<{ statusCode: number; statusLine: string; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: proxyPort });
    let buffer = '';
    let headersParsed = false;
    let statusCode = 0;
    let statusLine = '';
    let body = '';

    socket.setTimeout(5_000, () => {
      socket.destroy();
      reject(new Error(`CONNECT ${authority} timed out`));
    });
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (!headersParsed) {
        buffer += text;
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd < 0) return;
        headersParsed = true;
        const headerPart = buffer.slice(0, headerEnd);
        const remainder = buffer.slice(headerEnd + 4);
        statusLine = headerPart.split('\r\n')[0] ?? '';
        const match = /^HTTP\/1\.\d\s+(\d{3})/.exec(statusLine);
        statusCode = match ? Number.parseInt(match[1], 10) : 0;
        body += remainder;
        if (statusCode === 200) {
          if (payload !== undefined) {
            socket.write(payload);
          } else {
            socket.end();
          }
        }
      } else {
        body += text;
      }
    });
    socket.on('close', () => {
      resolve({ statusCode, statusLine, body });
    });
  });
}

function sendRawHttpProxyRequest(
  proxyPort: number,
  rawRequest: string,
): Promise<{ statusCode: number; raw: string; closedWithoutHttp: boolean }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: proxyPort });
    let raw = '';
    socket.setTimeout(5_000, () => {
      socket.destroy();
      reject(new Error('HTTP proxy request timed out'));
    });
    socket.on('error', () => {
      resolve({ statusCode: 0, raw, closedWithoutHttp: raw.length === 0 });
    });
    socket.on('connect', () => {
      socket.write(rawRequest);
    });
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    socket.on('close', () => {
      const match = /^HTTP\/1\.\d\s+(\d{3})/.exec(raw);
      resolve({
        statusCode: match ? Number.parseInt(match[1], 10) : 0,
        raw,
        closedWithoutHttp: !match,
      });
    });
  });
}

async function resolveOptionalChromePath(): Promise<string | undefined> {
  try {
    return await browserExecutable();
  } catch {
    // fail-open: skip live Chrome E2E tests when no local browser binary is installed.
    return undefined;
  }
}

describe('Render Egress Guard Proxy — Pre-DNS SSRF Blocking & IP Validation (INFRA-392)', () => {
  it('validates public vs non-public IPs and rejects obfuscated/internal hostnames before DNS', () => {
    for (const ip of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '142.250.190.46', '2606:4700:4700::1111']) {
      assert.equal(isRenderEgressPublicIp(ip), true, `Expected ${ip} to be public`);
    }
    for (const ip of [
      '169.254.169.254',
      '10.20.104.143',
      '172.16.0.1',
      '192.168.1.1',
      '100.64.0.1',
      '127.0.0.1',
      '0.0.0.0',
      '198.51.100.1',
      '203.0.113.1',
      '192.88.99.1',
      '::1',
      'fc00::1',
      'fe80::1',
      'fe80::1%eth0',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.1',
      'not-an-ip',
    ]) {
      assert.equal(isRenderEgressPublicIp(ip), false, `Expected ${ip} to be rejected`);
    }

    assert.deepEqual(isRenderEgressHostnameAllowed('fonts.googleapis.com'), {
      allowed: true,
      normalized: 'fonts.googleapis.com',
    });
    assert.deepEqual(isRenderEgressHostnameAllowed('Fonts.Gstatic.COM.'), {
      allowed: true,
      normalized: 'fonts.gstatic.com',
    });

    for (const ipLiteral of [
      '169.254.169.254',
      '10.20.104.143',
      '127.0.0.1',
      '[::1]',
      '[::ffff:169.254.169.254]',
      '0xa9fea9fe',
      '2852039166',
      '0251.0376.0251.0376',
    ]) {
      const check = isRenderEgressHostnameAllowed(ipLiteral);
      assert.equal(check.allowed, false, `Expected IP literal ${ipLiteral} to be blocked`);
      if (!check.allowed) assert.equal(check.reason, 'ip_literal_blocked');
    }

    for (const internalHost of [
      'localhost',
      'doris',
      'argocd-redis',
      'metadata',
      'metadata.google.internal',
      'argocd-redis.argocd.svc.cluster.local',
      'redis.internal',
      'service.local',
      '169.254.169.254.nip.io',
      '169.254.169.254.sslip.io',
      '7f000001.a9fea9fe.rbndr.us',
      'demo.rebind.network',
      'foo.localtest.me',
    ]) {
      const check = isRenderEgressHostnameAllowed(internalHost);
      assert.equal(check.allowed, false, `Expected internal/rebinding host ${internalHost} to be blocked`);
      if (!check.allowed) assert.equal(check.reason, 'internal_hostname_blocked');
    }
  });

  it('blocks plain HTTP, WebSocket upgrade, raw IP literals, non-443 ports, and internal suffixes with ZERO DNS queries', async () => {
    let resolverCalls = 0;
    const proxy = await startRenderEgressProxy({
      dnsCacheOptions: {
        resolveHost: async () => {
          resolverCalls += 1;
          return [{ address: '93.184.216.34', family: 4, ttlSeconds: 60 }];
        },
      },
    });

    try {
      // Plain HTTP requests (IMDS + internal worker metrics + public URL) are rejected with 403 and 0 DNS.
      const imdsHttp = await sendRawHttpProxyRequest(
        proxy.port,
        'GET http://169.254.169.254/latest/meta-data/iam/security-credentials/ HTTP/1.1\r\nHost: 169.254.169.254\r\nConnection: close\r\n\r\n',
      );
      assert.equal(imdsHttp.statusCode, 403);

      const metricsHttp = await sendRawHttpProxyRequest(
        proxy.port,
        'GET http://127.0.0.1:9090/metrics HTTP/1.1\r\nHost: 127.0.0.1:9090\r\nConnection: close\r\n\r\n',
      );
      assert.equal(metricsHttp.statusCode, 403);

      const upgradeRes = await sendRawHttpProxyRequest(
        proxy.port,
        'GET http://169.254.169.254/ws HTTP/1.1\r\nHost: 169.254.169.254\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
      );
      assert.equal(upgradeRes.closedWithoutHttp, true);

      // Blocked CONNECT targets: raw/obfuscated IPs, non-443 ports, single-label & internal/rebinding suffixes.
      const blockedAuthorities = [
        '169.254.169.254:443',
        '10.20.104.143:443',
        '127.0.0.1:443',
        '[::1]:443',
        '[::ffff:169.254.169.254]:443',
        '0xa9fea9fe:443',
        '2852039166:443',
        'fonts.googleapis.com:80',
        'fonts.googleapis.com:6379',
        'fonts.googleapis.com:9030',
        'doris:443',
        'argocd-redis.argocd.svc.cluster.local:443',
        '169.254.169.254.nip.io:443',
        '7f000001.a9fea9fe.rbndr.us:443',
        'metadata.google.internal:443',
      ];
      for (const authority of blockedAuthorities) {
        const res = await sendRawConnect(proxy.port, authority);
        assert.equal(res.statusCode, 403, `Expected CONNECT ${authority} to return 403, got ${res.statusLine}`);
      }

      assert.equal(resolverCalls, 0, 'Pre-DNS rejections MUST emit zero DNS queries');
      const stats = proxy.getStats();
      assert.equal(stats.allowedTunnels, 0);
      assert.equal(stats.dnsCacheMisses, 0);
      assert.ok((stats.blockedByReason.plain_http_blocked ?? 0) >= 2);
      assert.ok((stats.blockedByReason.upgrade_blocked ?? 0) >= 1);
      assert.ok((stats.blockedByReason.ip_literal_blocked ?? 0) >= 7);
      assert.ok((stats.blockedByReason.port_not_allowed ?? 0) >= 3);
      assert.ok((stats.blockedByReason.internal_hostname_blocked ?? 0) >= 5);
    } finally {
      await proxy.close();
    }
  });

  it('logs only validated hostname/port and never leaks asset paths, filenames, or query params on blocked or malformed requests', async () => {
    assert.equal(
      sanitizeBlockedLogTarget('http://cdn.example.com:8080/assets/secret-frame.png?token=abc123#frag'),
      'cdn.example.com:8080',
    );
    assert.equal(
      sanitizeBlockedLogTarget('https://user:pass@evil.example.com/private/key.pem?sig=xyz'),
      'evil.example.com',
    );
    assert.equal(sanitizeBlockedLogTarget('169.254.169.254:443'), '169.254.169.254:443');
    assert.equal(sanitizeBlockedLogTarget('[::1]:443'), '[::1]:443');
    assert.equal(sanitizeBlockedLogTarget('/relative/secret-asset.png?token=leak'), undefined);
    assert.equal(sanitizeBlockedLogTarget('http:///secret-file.png?token=abc'), undefined);
    assert.equal(sanitizeBlockedLogTarget('https://\\secret-file.png?token=abc'), undefined);
    assert.equal(sanitizeBlockedLogTarget('bad/path?secret=1:443'), undefined);
    assert.equal(sanitizeBlockedLogTarget('http://[broken/secret.png?x=1'), undefined);

    const warnEntries: Array<Record<string, unknown>> = [];
    const proxy = await startRenderEgressProxy({
      logger: {
        warn(_msg, fields) {
          if (fields) warnEntries.push(fields as Record<string, unknown>);
        },
        info() {},
        debug() {},
      },
    });
    try {
      await sendRawHttpProxyRequest(
        proxy.port,
        'GET http://asset-leak.example.com:8080/synthetic-secret.png?sig=topsecret HTTP/1.1\r\nHost: asset-leak.example.com:8080\r\nConnection: close\r\n\r\n',
      );
      await sendRawHttpProxyRequest(
        proxy.port,
        'GET /malformed-relative/secret-file.png?auth=leak HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n',
      );
      await sendRawHttpProxyRequest(
        proxy.port,
        'GET http://ws-leak.example.com/socket/secret-room?key=999 HTTP/1.1\r\nHost: ws-leak.example.com\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
      );
      await sendRawConnect(proxy.port, 'bad/secret-file.png?tok=1:443');

      assert.ok(warnEntries.length >= 4);
      const serialized = JSON.stringify(warnEntries);
      for (const secretFragment of ['synthetic-secret', 'topsecret', 'malformed-relative', 'secret-file', 'auth=leak', 'secret-room', 'key=999', 'tok=1']) {
        assert.equal(serialized.includes(secretFragment), false, `Blocked log leaked URL detail: ${secretFragment}`);
      }
      assert.equal(warnEntries[0].target, 'asset-leak.example.com:8080');
      assert.equal(warnEntries[1].target, undefined);
      assert.equal(warnEntries[2].target, 'ws-leak.example.com');
      assert.equal(warnEntries[3].target, undefined);
    } finally {
      await proxy.close();
    }
  });
});

describe('Render Egress Guard Proxy — Pinned-IP Anti-Rebinding & DNS Cache/Rate-Limit Protection', () => {
  it('blocks dual-record DNS rebinding and connects strictly to validated pinned IP without a second DNS lookup', async () => {
    const echoServer = net.createServer((socket) => {
      socket.once('data', (chunk) => {
        socket.end(`ECHO:${chunk.toString('utf8')}`);
      });
    });
    const closeEchoServer = trackNetServer(echoServer);
    await new Promise<void>((resolve) => echoServer.listen(0, '127.0.0.1', resolve));
    const echoAddr = echoServer.address();
    assert.ok(echoAddr && typeof echoAddr !== 'string');

    let rebindCalls = 0;
    let dualCalls = 0;
    const dialedTargets: Array<{ host: string; port: number; family: 4 | 6 }> = [];

    const proxy = await startRenderEgressProxy({
      dnsCacheOptions: {
        minDnsTtlMs: 60_000,
        negativeDnsTtlMs: 60_000,
        resolveHost: async (hostname): Promise<readonly ResolvedDnsRecord[]> => {
          if (hostname === 'dual-record.attacker.com') {
            dualCalls += 1;
            return [
              { address: '93.184.216.34', family: 4, ttlSeconds: 60 },
              { address: '169.254.169.254', family: 4, ttlSeconds: 60 },
            ];
          }
          if (hostname === 'toctou-rebind.attacker.com') {
            rebindCalls += 1;
            // First lookup returns public IP; second lookup flips to IMDS.
            return rebindCalls === 1
              ? [{ address: '93.184.216.34', family: 4, ttlSeconds: 1 }]
              : [{ address: '169.254.169.254', family: 4, ttlSeconds: 1 }];
          }
          throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
        },
      },
      connectFn: (target) => {
        dialedTargets.push(target);
        // Route the pinned public IP dial to our local echo server to verify end-to-end tunnel framing.
        return net.connect({ host: '127.0.0.1', port: echoAddr.port });
      },
    });

    try {
      // 1. Dual-record response (one public + one IMDS) MUST fail closed and negative-cache.
      const dual1 = await sendRawConnect(proxy.port, 'dual-record.attacker.com:443');
      const dual2 = await sendRawConnect(proxy.port, 'dual-record.attacker.com:443');
      assert.equal(dual1.statusCode, 403);
      assert.equal(dual2.statusCode, 403);
      assert.equal(dualCalls, 1, 'Dual-record failure must be negative-cached');
      assert.equal(dialedTargets.length, 0);

      // 2. TOCTOU rebinding host: single lookup returns public IP, proxy dials pinned IP directly
      //    and caches for at least minDnsTtlMs (60s) even though upstream sent TTL=1s.
      const ok1 = await sendRawConnect(proxy.port, 'toctou-rebind.attacker.com:443', 'hello-1');
      const ok2 = await sendRawConnect(proxy.port, 'toctou-rebind.attacker.com:443', 'hello-2');
      assert.equal(ok1.statusCode, 200);
      assert.equal(ok1.body, 'ECHO:hello-1');
      assert.equal(ok2.statusCode, 200);
      assert.equal(ok2.body, 'ECHO:hello-2');
      assert.equal(rebindCalls, 1, 'Proxy must NEVER re-resolve within clamped TTL');
      assert.deepEqual(dialedTargets, [
        { host: '93.184.216.34', port: 443, family: 4 },
        { host: '93.184.216.34', port: 443, family: 4 },
      ]);
    } finally {
      await proxy.close();
      await closeEchoServer();
    }
  });

  it('deduplicates concurrent lookups (singleflight), shares positive/negative TTL cache across jobs, and enforces per-job & worker RPM DNS caps', async () => {
    const echoServer = net.createServer((socket) => {
      socket.end('OK');
    });
    const closeEchoServer = trackNetServer(echoServer);
    await new Promise<void>((resolve) => echoServer.listen(0, '127.0.0.1', resolve));
    const echoAddr = echoServer.address();
    assert.ok(echoAddr && typeof echoAddr !== 'string');

    let fakeNow = 1_700_000_000_000;
    const callsByHost = new Map<string, number>();

    const sharedCache = new RenderEgressDnsCache({
      minDnsTtlMs: 60_000,
      maxDnsTtlMs: 300_000,
      negativeDnsTtlMs: 60_000,
      maxDnsLookupsPerMinute: 5,
      now: () => fakeNow,
      resolveHost: async (hostname): Promise<readonly ResolvedDnsRecord[]> => {
        callsByHost.set(hostname, (callsByHost.get(hostname) ?? 0) + 1);
        await new Promise((resolve) => setTimeout(resolve, 25));
        if (hostname === 'nx.invalid-demo.com') {
          throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
        }
        return [{ address: '142.250.190.46', family: 4, ttlSeconds: 2 }];
      },
    });

    const connectToEcho = () => net.connect({ host: '127.0.0.1', port: echoAddr.port });

    // Job 1: 20 concurrent requests to cold fonts.googleapis.com => singleflight emits exactly 1 DNS query!
    const proxy1 = await startRenderEgressProxy({
      dnsCache: sharedCache,
      maxUniqueHostsPerJob: 3,
      maxDnsLookupsPerJob: 4,
      connectFn: connectToEcho,
    });
    try {
      const burst = await Promise.all(
        Array.from({ length: 20 }, () => sendRawConnect(proxy1.port, 'fonts.googleapis.com:443')),
      );
      assert.ok(burst.every((res) => res.statusCode === 200 && res.body === 'OK'));
      assert.equal(callsByHost.get('fonts.googleapis.com'), 1, 'Singleflight must collapse 20 concurrent queries into 1');

      // Negative cache: 10 requests to NXDOMAIN host => exactly 1 DNS query!
      for (let i = 0; i < 10; i++) {
        const res = await sendRawConnect(proxy1.port, 'nx.invalid-demo.com:443');
        assert.equal(res.statusCode, 502);
      }
      assert.equal(callsByHost.get('nx.invalid-demo.com'), 1, 'Negative cache must suppress repeated NXDOMAIN queries');

      // Third unique host succeeds (uses 3rd unique host slot).
      const host3 = await sendRawConnect(proxy1.port, 'cdn-a.public-demo.com:443');
      assert.equal(host3.statusCode, 200);

      // Fourth unique host exceeds maxUniqueHostsPerJob=3 -> 429 with ZERO DNS query!
      const host4 = await sendRawConnect(proxy1.port, 'cdn-b.public-demo.com:443');
      assert.equal(host4.statusCode, 429);
      assert.equal(callsByHost.get('cdn-b.public-demo.com') ?? 0, 0);

      const stats1 = proxy1.getStats();
      assert.equal(stats1.dnsCacheMisses, 3);
      assert.equal(stats1.dnsCacheHits, 19);
      assert.equal(stats1.dnsNegativeHits, 9);
      assert.equal(stats1.blockedByReason.unique_host_cap_exceeded, 1);
    } finally {
      await proxy1.close();
    }

    // Job 2 sharing the same RenderEgressDnsCache: fonts.googleapis.com is ALREADY warm (0 DNS queries!),
    // while worker-wide RPM cap (5/min; 3 already spent in Job 1) allows only 2 more cold lookups before 429!
    const proxy2 = await startRenderEgressProxy({
      dnsCache: sharedCache,
      maxUniqueHostsPerJob: 10,
      maxDnsLookupsPerJob: 10,
      connectFn: connectToEcho,
    });
    try {
      const warmRes = await sendRawConnect(proxy2.port, 'fonts.googleapis.com:443');
      assert.equal(warmRes.statusCode, 200);
      assert.equal(callsByHost.get('fonts.googleapis.com'), 1, 'Cross-job cache hit must emit 0 DNS queries');

      assert.equal((await sendRawConnect(proxy2.port, 'miss-4.public-demo.com:443')).statusCode, 200);
      assert.equal((await sendRawConnect(proxy2.port, 'miss-5.public-demo.com:443')).statusCode, 200);

      // 6th miss inside 60s hits worker-wide maxDnsLookupsPerMinute=5 -> 429 with 0 DNS lookup!
      const rateLimited = await sendRawConnect(proxy2.port, 'miss-6.public-demo.com:443');
      assert.equal(rateLimited.statusCode, 429);
      assert.equal(callsByHost.get('miss-6.public-demo.com') ?? 0, 0);
      assert.equal(proxy2.getStats().blockedByReason.dns_rate_limited, 1);

      // Advance fake clock past 60s rolling window + clamped minDnsTtlMs (60s): rate limit resets and TTL refreshes.
      fakeNow += 61_000;
      const afterWindow = await sendRawConnect(proxy2.port, 'miss-6.public-demo.com:443');
      assert.equal(afterWindow.statusCode, 200);
      assert.equal(callsByHost.get('miss-6.public-demo.com'), 1);

      const refreshed = await sendRawConnect(proxy2.port, 'fonts.googleapis.com:443');
      assert.equal(refreshed.statusCode, 200);
      assert.equal(callsByHost.get('fonts.googleapis.com'), 2);
    } finally {
      await proxy2.close();
      await closeEchoServer();
    }
  });

  it('enforces maxConcurrentTunnels=64 strictly across a 72-request concurrent burst with 100ms DNS delay and releases slots afterward', async () => {
    let activeUpstream = 0;
    let peakUpstream = 0;
    const holdServer = net.createServer((socket) => {
      activeUpstream += 1;
      peakUpstream = Math.max(peakUpstream, activeUpstream);
      const timer = setTimeout(() => {
        if (!socket.destroyed) socket.end('HELD');
      }, 150);
      timer.unref?.();
      socket.once('close', () => {
        clearTimeout(timer);
        activeUpstream = Math.max(0, activeUpstream - 1);
      });
    });
    const closeHoldServer = trackNetServer(holdServer);
    await new Promise<void>((resolve) => holdServer.listen(0, '127.0.0.1', resolve));
    const holdAddr = holdServer.address();
    assert.ok(holdAddr && typeof holdAddr !== 'string');

    const proxy = await startRenderEgressProxy({
      maxConcurrentTunnels: 64,
      maxConnections: 128,
      dnsCacheOptions: {
        resolveHost: async (): Promise<readonly ResolvedDnsRecord[]> => {
          await new Promise((resolve) => setTimeout(resolve, 100));
          return [{ address: '142.250.190.46', family: 4, ttlSeconds: 120 }];
        },
      },
      connectFn: () => net.connect({ host: '127.0.0.1', port: holdAddr.port }),
    });

    try {
      const results = await Promise.all(
        Array.from({ length: 72 }, () => sendRawConnect(proxy.port, 'burst.public-cdn.com:443', 'ping')),
      );
      const okCount = results.filter((r) => r.statusCode === 200 && r.body === 'HELD').length;
      const limitedCount = results.filter((r) => r.statusCode === 503).length;
      assert.equal(okCount, 64, `Expected exactly 64 tunnels allowed, got ${okCount}`);
      assert.equal(limitedCount, 8, `Expected exactly 8 overflow requests rejected with 503, got ${limitedCount}`);
      assert.equal(peakUpstream, 64, `Peak concurrent upstream tunnels ${peakUpstream} must equal cap 64`);
      assert.equal(proxy.getStats().blockedByReason.tunnel_limit_exceeded, 8);

      // Once burst tunnels close, slots are fully released and subsequent tunnels succeed.
      const afterBurst = await sendRawConnect(proxy.port, 'burst.public-cdn.com:443', 'ping');
      assert.equal(afterBurst.statusCode, 200);
      assert.equal(afterBurst.body, 'HELD');
    } finally {
      await proxy.close();
      await closeHoldServer();
    }
  });

  it('fails over across multiple validated DNS A records without extra DNS lookups when the first pinned IP is unreachable', async () => {
    const echoServer = net.createServer((socket) => {
      socket.once('data', (chunk) => socket.end(`ECHO:${chunk.toString('utf8')}`));
    });
    const closeEchoServer = trackNetServer(echoServer);
    await new Promise<void>((resolve) => echoServer.listen(0, '127.0.0.1', resolve));
    const echoAddr = echoServer.address();
    assert.ok(echoAddr && typeof echoAddr !== 'string');

    let dnsCalls = 0;
    const dialedHosts: string[] = [];
    const proxy = await startRenderEgressProxy({
      dnsCacheOptions: {
        resolveHost: async (): Promise<readonly ResolvedDnsRecord[]> => {
          dnsCalls += 1;
          return [
            { address: '93.184.216.34', family: 4, ttlSeconds: 120 },
            { address: '142.250.190.46', family: 4, ttlSeconds: 120 },
          ];
        },
      },
      connectFn: (target) => {
        dialedHosts.push(target.host);
        if (target.host === '93.184.216.34') {
          const dead = new net.Socket();
          queueMicrotask(() => dead.destroy(Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' })));
          return dead;
        }
        return net.connect({ host: '127.0.0.1', port: echoAddr.port });
      },
    });

    try {
      const res = await sendRawConnect(proxy.port, 'multi-a.public-cdn.com:443', 'failover-ok');
      assert.equal(res.statusCode, 200);
      assert.equal(res.body, 'ECHO:failover-ok');
      assert.deepEqual(dialedHosts, ['93.184.216.34', '142.250.190.46']);
      assert.equal(dnsCalls, 1, 'Multi-record failover must not emit extra DNS queries');
      assert.equal(proxy.getStats().upstreamConnectErrors, 0);
    } finally {
      await proxy.close();
      await closeEchoServer();
    }
  });
});

describe('Chromium Egress Lockdown Hook & Render Env Validation', () => {
  it('validates HYPERFRAMES_RENDER_EGRESS_PROXY_URL and rewrites Chromium args fail-closed', async (t) => {
    t.mock.method(process, 'emitWarning', () => {});
    assert.equal(assertValidRenderEgressProxyUrl('http://127.0.0.1:41234'), 'http://127.0.0.1:41234');
    for (const bad of [
      'http://localhost:41234',
      'http://10.0.0.1:41234',
      'https://127.0.0.1:41234',
      'http://127.0.0.1:41234/path',
      'http://user:pass@127.0.0.1:41234',
      'http://127.0.0.1:0',
      'http://127.0.0.1:70000',
    ]) {
      assert.throws(() => assertValidRenderEgressProxyUrl(bad), /RENDER_ENV_SECURITY_VIOLATION/);
      assert.throws(() => applyRenderEgressProxyArgs([], bad), /RENDER_EGRESS_PROXY_INVALID/);
    }

    const env = buildRenderSubprocessEnv({
      ephemeralHomeDir: '/tmp/om-render-egress/home',
      ephemeralTmpDir: '/tmp/om-render-egress/tmp',
      egressProxyUrl: 'http://127.0.0.1:45123',
      sourceEnv: { PATH: '/usr/bin:/bin', AWS_SECRET_ACCESS_KEY: 'should-be-stripped' },
    });
    assert.equal(env.HYPERFRAMES_RENDER_EGRESS_PROXY_URL, 'http://127.0.0.1:45123');
    assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
    assert.doesNotThrow(() => assertRenderSubprocessEnvClean(env));
    assert.throws(
      () => assertRenderSubprocessEnvClean({ ...env, HYPERFRAMES_RENDER_EGRESS_PROXY_URL: 'http://169.254.169.254:80' }),
      /RENDER_ENV_SECURITY_VIOLATION/,
    );

    // Strips conflicting proxy/resolver/webrtc flags, merges --disable-features, and sets <-loopback>;<allowed>.
    const args = [
      '--headless',
      '--no-proxy-server',
      '--proxy-server=http://evil.example:8080',
      '--proxy-bypass-list=*',
      '--host-resolver-rules=MAP * 169.254.169.254',
      '--disable-features=Translate,AudioServiceOutOfProcess',
    ];
    const release = registerRenderAllowedLoopbackHost('http://127.0.0.1:43210');
    try {
      applyRenderEgressProxyArgs(args, 'http://127.0.0.1:45123', (globalThis as Record<string, unknown>).__hfRenderAllowedLoopbackHosts);
      assert.ok(args.includes('--proxy-server=http://127.0.0.1:45123'));
      assert.ok(args.includes('--proxy-bypass-list=<-loopback>;127.0.0.1:43210;localhost:43210'));
      assert.ok(args.includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'));
      assert.ok(args.includes('--disable-quic'));
      assert.ok(args.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'));
      assert.equal(args.includes('--no-proxy-server'), false);
      assert.equal(args.filter((a) => a.startsWith('--proxy-server=')).length, 1);
      const disabled = args.find((a) => a.startsWith('--disable-features='))!;
      assert.match(disabled, /Translate/);
      assert.match(disabled, /AudioServiceOutOfProcess/);
      assert.match(disabled, /AsyncDns/);
      assert.match(disabled, /DnsOverHttps/);
    } finally {
      release();
    }

    // Verify real pinned Puppeteer ChromeLauncher.js and Hyperframes chunks patch cleanly and fail closed.
    const launcherUrl = new URL('../../node_modules/puppeteer-core/lib/puppeteer/node/ChromeLauncher.js', import.meta.url);
    const launcherSrc = await readFile(launcherUrl, 'utf8');
    const patchedLauncher = fixCaptureModule(launcherUrl.href, launcherSrc);
    assert.match(patchedLauncher, /HYPERFRAMES_RENDER_EGRESS_PROXY_URL/);
    assert.match(patchedLauncher, /__hfApplyRenderEgressProxyArgs/);

    assert.throws(
      () => fixCaptureModule(launcherUrl.href, 'export class ChromeLauncher {}', { requireEgressProxy: true }),
      /Unsupported Puppeteer ChromeLauncher code/,
    );

    for (const chunkName of ['chunk-IAZ2A7D6.js', 'chunk-Y2R4N6HQ.js']) {
      const chunkUrl = new URL(`../../node_modules/hyperframes/dist/${chunkName}`, import.meta.url);
      const chunkSrc = await readFile(chunkUrl, 'utf8');
      const patched = fixCaptureModule(chunkUrl.href, chunkSrc);
      assert.match(patched, /__hfRegisterRenderLoopbackPort/);
    }

    // Verify chunk-IAZ2A7D6.js fails closed when preload hook is missing and releases closed/failed preview ports.
    const captureChunkUrl = new URL('../../node_modules/hyperframes/dist/chunk-IAZ2A7D6.js', import.meta.url);
    const patchedCapture = fixCaptureModule(captureChunkUrl.href, await readFile(captureChunkUrl, 'utf8'));

    const fpMatch = patchedCapture.match(/^function createBrowserLaunchFingerprint\([^]*?^}/m);
    assert.ok(fpMatch, 'createBrowserLaunchFingerprint must exist in patched chunk');
    const runFpMissingHook = runInNewContext(`${fpMatch[0]}\ncreateBrowserLaunchFingerprint`, {
      DEFAULT_CONFIG: { browserTimeout: 1000, protocolTimeout: 1000, forceScreenshot: false },
      resolveHeadlessShellPath: () => '/usr/bin/chrome',
      process: { platform: 'linux', env: { HYPERFRAMES_RENDER_EGRESS_PROXY_URL: 'http://127.0.0.1:45123' } },
      globalThis: {},
    });
    assert.throws(() => runFpMissingHook(['--headless'], {}), /RENDER_EGRESS_PROXY_HOOK_MISSING/);

    const createSessionMatch = patchedCapture.match(/^async function createCaptureSession\([^]*?^}/m);
    const closeSessionMatch = patchedCapture.match(/^async function closeCaptureSession\([^]*?^}/m);
    assert.ok(createSessionMatch && closeSessionMatch);

    const activeRegistry = new Map<string, number>();
    const registerTracked = (raw: string) => {
      const port = new URL(raw).port;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      for (const h of hosts) activeRegistry.set(h, (activeRegistry.get(h) ?? 0) + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        for (const h of hosts) {
          const next = (activeRegistry.get(h) ?? 0) - 1;
          if (next <= 0) activeRegistry.delete(h);
          else activeRegistry.set(h, next);
        }
      };
    };

    const sessionCtx = runInNewContext(
      `${createSessionMatch[0]}\n${closeSessionMatch[0]}\n({ createCaptureSession, closeCaptureSession })`,
      {
        globalThis: { __hfRegisterRenderLoopbackPort: registerTracked },
        existsSync3: () => false,
        mkdirSync: (dir: string) => {
          if (dir.includes('fail-enotdir')) {
            throw Object.assign(new Error('ENOTDIR: not a directory'), { code: 'ENOTDIR' });
          }
        },
        resolveHeadlessShellPath: () => '/usr/bin/chrome',
        process: { platform: 'linux' },
        DEFAULT_CONFIG: { forceScreenshot: true, enablePageSideCompositing: false, browserGpuMode: 'software', browserTimeout: 1000 },
        capturesAlpha: () => false,
        resolveBrowserGpuMode: async () => 'software',
        applyConcreteGpuScreenshotClamp: () => true,
        buildChromeArgs: () => ['--headless'],
        captureWithoutWaylandDisplay: async () => false,
        acquireBrowser: async () => ({ release: async () => {}, forceRelease() {} }),
        constructCaptureSessionWithRollback: async () => ({ pageReleased: true, browserReleased: true }),
        usesSoftwareWebGpu: () => true,
        waitForCloseWithTimeout: async () => true,
        console: { warn() {}, error() {} },
      },
    );

    // Repeated ENOTDIR failures must never leave stale closed preview ports registered.
    for (const stalePort of [41001, 41002]) {
      await assert.rejects(
        () => sessionCtx.createCaptureSession(`http://localhost:${stalePort}`, '/tmp/fail-enotdir', { width: 320, height: 180, requiresWebGpu: false }),
        { code: 'ENOTDIR' },
      );
    }
    assert.deepEqual([...activeRegistry.keys()], [], 'Failed createCaptureSession must release preview port immediately');

    // Successful session registers port while open and releases it on closeCaptureSession.
    const liveSession = await sessionCtx.createCaptureSession('http://localhost:41003', '/tmp/ok-dir', { width: 320, height: 180, requiresWebGpu: false });
    const launchArgsWhileOpen = applyRenderEgressProxyArgs(['--headless'], 'http://127.0.0.1:45123', activeRegistry);
    assert.ok(launchArgsWhileOpen.includes('--proxy-bypass-list=<-loopback>;127.0.0.1:41003;localhost:41003'));

    await sessionCtx.closeCaptureSession(liveSession);
    assert.deepEqual([...activeRegistry.keys()], [], 'closeCaptureSession must release preview port');
    const launchArgsAfterClose = applyRenderEgressProxyArgs(['--headless'], 'http://127.0.0.1:45123', activeRegistry);
    assert.ok(launchArgsAfterClose.includes('--proxy-bypass-list=<-loopback>'));
  });

  it('enforces preview-only loopback, blocks IMDS/other loopback ports, and tunnels public HTTPS CONNECT in real headless Chrome', async (t) => {
    const executablePath = await resolveOptionalChromePath();
    if (!executablePath) {
      t.skip('Local Chrome is unavailable');
      return;
    }

    // 1. Preview server (allowed via --proxy-bypass-list=<-loopback>;127.0.0.1:<preview>;localhost:<preview>)
    const previewServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body><h1 id="ok">Preview Loaded</h1><script>
window.__probe = async (url) => {
  try {
    const r = await window.fetch(url, { signal: AbortSignal.timeout(3000) });
    return { ok: true, status: r.status };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
};
</script></body></html>`);
    });
    await new Promise<void>((resolve) => previewServer.listen(0, '127.0.0.1', resolve));
    const previewAddr = previewServer.address();
    assert.ok(previewAddr && typeof previewAddr !== 'string');

    // 2. Forbidden local worker metrics server (MUST NEVER be reached from Chromium!)
    let forbiddenMetricsHits = 0;
    const forbiddenMetricsServer = http.createServer((_req, res) => {
      forbiddenMetricsHits += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('SECRET_METRICS_PAYLOAD');
    });
    await new Promise<void>((resolve) => forbiddenMetricsServer.listen(0, '127.0.0.1', resolve));
    const metricsAddr = forbiddenMetricsServer.address();
    assert.ok(metricsAddr && typeof metricsAddr !== 'string');

    // 3. Guard Proxy with mocked resolver + pinned-IP dial recorder
    const dialedPinnedTargets: Array<{ host: string; port: number; family: 4 | 6 }> = [];
    const seenDnsHosts: string[] = [];
    const blackholeTcp = net.createServer((sock) => sock.destroy());
    const closeBlackholeTcp = trackNetServer(blackholeTcp);
    await new Promise<void>((resolve) => blackholeTcp.listen(0, '127.0.0.1', resolve));
    const blackholeAddr = blackholeTcp.address();
    assert.ok(blackholeAddr && typeof blackholeAddr !== 'string');

    const proxy = await startRenderEgressProxy({
      dnsCacheOptions: {
        resolveHost: async (hostname): Promise<readonly ResolvedDnsRecord[]> => {
          seenDnsHosts.push(hostname);
          if (hostname === 'fonts.allowed-cdn.com') {
            return [{ address: '93.184.216.34', family: 4, ttlSeconds: 120 }];
          }
          if (hostname === 'rebind-imds.attacker.com') {
            return [{ address: '169.254.169.254', family: 4, ttlSeconds: 120 }];
          }
          throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
        },
      },
      connectFn: (target) => {
        dialedPinnedTargets.push(target);
        return net.connect({ host: '127.0.0.1', port: blackholeAddr.port });
      },
    });

    const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'om-egress-chrome-e2e-'));
    const releasePreview = registerRenderAllowedLoopbackHost(previewAddr.port);
    let browser: Awaited<ReturnType<Awaited<ReturnType<typeof browserAutomation>>['launch']>> | undefined;
    try {
      const puppeteer = await browserAutomation(path.resolve(import.meta.dirname, '../..'));
      const args = applyRenderEgressProxyArgs(
        ['--disable-background-networking', '--no-first-run'],
        proxy.url,
        (globalThis as Record<string, unknown>).__hfRenderAllowedLoopbackHosts,
      );
      browser = await puppeteer.launch({
        executablePath,
        headless: true,
        pipe: true,
        userDataDir,
        args,
        timeout: 20_000,
      });
      const page = await browser.newPage();

      // A. Preview origin loads directly without hitting the proxy.
      await page.goto(`http://127.0.0.1:${previewAddr.port}/`, { waitUntil: 'load', timeout: 10_000 });
      const title = await page.$eval('#ok', (el) => el.textContent);
      assert.equal(title, 'Preview Loaded');

      // B. Other loopback port (worker metrics) is routed to Guard Proxy and blocked (0 hits on metrics server).
      const metricsOutcome = await page.evaluate(
        (url: string) => (window as unknown as { __probe: (u: string) => Promise<{ ok: boolean; status?: number }> }).__probe(url),
        `http://127.0.0.1:${metricsAddr.port}/metrics`,
      );
      assert.equal(forbiddenMetricsHits, 0, 'Chromium MUST NOT reach non-preview loopback ports');
      assert.ok(!metricsOutcome.ok || metricsOutcome.status === 403);

      // C. IMDS plain HTTP & HTTPS IP literal are blocked with 0 DNS lookups.
      for (const imdsUrl of [
        'http://169.254.169.254/latest/meta-data/',
        'https://169.254.169.254/latest/meta-data/',
      ]) {
        const res = await page.evaluate(
          (url: string) => (window as unknown as { __probe: (u: string) => Promise<{ ok: boolean; status?: number }> }).__probe(url),
          imdsUrl,
        );
        assert.ok(!res.ok || res.status === 403, `Expected ${imdsUrl} to be blocked`);
      }

      // D. DNS-rebinding domain resolving to IMDS is blocked by proxy after single lookup (never dialed).
      await page.evaluate(
        (url: string) => (window as unknown as { __probe: (u: string) => Promise<{ ok: boolean; status?: number }> }).__probe(url),
        'https://rebind-imds.attacker.com/token',
      );
      assert.ok(seenDnsHosts.includes('rebind-imds.attacker.com'));
      assert.equal(
        dialedPinnedTargets.some((t) => t.host === '169.254.169.254'),
        false,
        'Proxy MUST NEVER dial IMDS IP',
      );

      // E. Public HTTPS CDN hostname traverses proxy CONNECT even with --host-resolver-rules=MAP * ~NOTFOUND!
      await page.evaluate(
        (url: string) => (window as unknown as { __probe: (u: string) => Promise<{ ok: boolean; status?: number }> }).__probe(url),
        'https://fonts.allowed-cdn.com/css2?family=Inter',
      );
      assert.ok(
        seenDnsHosts.includes('fonts.allowed-cdn.com'),
        'Chrome with --host-resolver-rules must still forward HTTPS CONNECT hostnames to the Guard Proxy',
      );
      assert.ok(
        dialedPinnedTargets.some((t) => t.host === '93.184.216.34' && t.port === 443),
        'Guard Proxy must open pinned-IP tunnel for allowed public HTTPS hostname',
      );

      const stats = proxy.getStats();
      assert.ok((stats.blockedByReason.plain_http_blocked ?? 0) >= 2);
      assert.ok((stats.blockedByReason.ip_literal_blocked ?? 0) >= 1);
      assert.ok((stats.blockedByReason.non_public_ip ?? 0) >= 1);
      assert.ok(stats.allowedTunnels >= 1);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'EPERM' || code === 'EACCES') {
        t.skip('Host sandbox prevents launching Chrome in test');
        return;
      }
      throw error;
    } finally {
      releasePreview();
      await browser?.close().catch(() => {});
      await proxy.close();
      previewServer.closeAllConnections();
      forbiddenMetricsServer.closeAllConnections();
      await Promise.all([
        new Promise<void>((resolve) => previewServer.close(() => resolve())),
        new Promise<void>((resolve) => forbiddenMetricsServer.close(() => resolve())),
        closeBlackholeTcp(),
      ]);
      await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('locks down real hyperframes snapshot subprocesses via NODE_OPTIONS preload and HYPERFRAMES_RENDER_EGRESS_PROXY_URL', async (t) => {
    const executablePath = await resolveOptionalChromePath();
    if (!executablePath) {
      t.skip('Local Chrome is unavailable');
      return;
    }

    let forbiddenMetricsHits = 0;
    const forbiddenMetricsServer = http.createServer((_req, res) => {
      forbiddenMetricsHits += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('SECRET_WORKER_METRICS');
    });
    await new Promise<void>((resolve) => forbiddenMetricsServer.listen(0, '127.0.0.1', resolve));
    const metricsAddr = forbiddenMetricsServer.address();
    assert.ok(metricsAddr && typeof metricsAddr !== 'string');

    const proxy = await startRenderEgressProxy({
      dnsCacheOptions: {
        resolveHost: async () => [{ address: '169.254.169.254', family: 4, ttlSeconds: 60 }],
      },
    });

    const workDir = await mkdtemp(path.join(os.tmpdir(), 'om-hf-egress-e2e-'));
    const projectDir = path.join(workDir, 'project');
    const homeDir = path.join(workDir, 'home');
    const tmpDir = path.join(workDir, 'tmp');
    const framesDir = path.join(workDir, 'frames');

    try {
      await Promise.all([
        mkdir(projectDir, { recursive: true }),
        mkdir(homeDir, { recursive: true }),
        mkdir(tmpDir, { recursive: true }),
        mkdir(framesDir, { recursive: true }),
      ]);
      await writeFile(
        path.join(projectDir, 'index.html'),
        `<!doctype html>
<html>
  <body style="margin:0;background:#111827;color:#f8fafc;">
    <div id="root" data-composition-id="main" data-width="320" data-height="180" data-fps="30" data-duration="1">
      <h1>Egress Guard E2E</h1>
    </div>
    <script>
      fetch('http://127.0.0.1:${metricsAddr.port}/metrics').catch(() => {});
      fetch('http://169.254.169.254/latest/meta-data/').catch(() => {});
      fetch('https://rebind-imds.attacker.com/token').catch(() => {});
    </script>
  </body>
</html>`,
        'utf8',
      );

      const env = buildRenderSubprocessEnv({
        ephemeralHomeDir: homeDir,
        ephemeralTmpDir: tmpDir,
        egressProxyUrl: proxy.url,
        sourceEnv: {
          PATH: runtimeEnv.source.PATH,
          HYPERFRAMES_BROWSER_PATH: executablePath,
        },
      });

      const res = await runHyperframesIsolated(
        pluginRoot,
        projectDir,
        ['snapshot', '.', '--output', framesDir, '--at', '0', '--no-end', '--json'],
        { env, timeoutMs: 60_000 },
      );

      if (res.code !== 0 && /EPERM|EACCES|Operation not permitted|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(res.stderr + res.stdout)) {
        t.skip('Host sandbox prevents launching hyperframes snapshot Chrome: ' + (res.stderr || res.stdout).slice(-200));
        return;
      }

      assert.equal(res.code, 0, `hyperframes snapshot failed: ${res.stderr || res.stdout}`);
      const pngs = (await readdir(framesDir)).filter((name) => name.endsWith('.png'));
      assert.ok(pngs.length >= 1, 'Expected real hyperframes snapshot to render at least one PNG frame');
      assert.equal(forbiddenMetricsHits, 0, 'Hyperframes subprocess Chromium MUST NOT reach other loopback ports');

      const stats = proxy.getStats();
      assert.ok(stats.blockedRequests >= 2, `Expected Guard Proxy to intercept & block malicious fetches, got ${JSON.stringify(stats)}`);
      assert.ok((stats.blockedByReason.plain_http_blocked ?? 0) >= 1);
      assert.equal(stats.allowedTunnels, 0);
    } finally {
      await proxy.close();
      forbiddenMetricsServer.closeAllConnections();
      await new Promise<void>((resolve) => forbiddenMetricsServer.close(() => resolve()));
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
