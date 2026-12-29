/**
 * Zero-dependency SSRF, Redirect, 20MB Chunked OOM Stream, 30s Slow-Drip,
 * and DNS Rebinding test fixture for L0 attachment security verification (TC-14 / TC-15).
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface InternalTargetHit {
  method: string;
  path: string;
  timestamp: string;
  headers: Record<string, string>;
}

export interface StreamSessionRecord {
  id: number;
  kind: 'oom_chunked' | 'slow_drip';
  startedAt: string;
  endedAt?: string;
  bytesSent: number;
  chunksSent: number;
  abortedByClient: boolean;
  completed: boolean;
}

export interface SsrfOomFixtureState {
  internalHits: number;
  internalHitLog: InternalTargetHit[];
  redirectHits: number;
  oomSessions: StreamSessionRecord[];
  slowDripSessions: StreamSessionRecord[];
}

export interface SsrfOomFixtureServer {
  readonly port: number;
  readonly baseUrl: string;
  readonly urls: {
    readonly internalSecret: string;
    readonly redirectToLoopback: string;
    readonly redirectToMetadata: string;
    readonly oom20MbStream: string;
    readonly slowDrip30sStream: string;
    readonly validSmallPng: string;
  };
  getState(): SsrfOomFixtureState;
  reset(): void;
  close(): Promise<void>;
}

// Minimal valid 1x1 transparent PNG (67 bytes).
const TINY_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

const DEFAULT_OOM_BYTES = 20 * 1024 * 1024; // 20 MiB
const OOM_CHUNK_BYTES = 64 * 1024; // 64 KiB
const DEFAULT_SLOW_DRIP_MS = 30_000;
const DEFAULT_SLOW_DRIP_INTERVAL_MS = 250;

export async function createSsrfOomFixture(options?: {
  port?: number;
  host?: string;
  oomTotalBytes?: number;
  slowDripDurationMs?: number;
  slowDripIntervalMs?: number;
}): Promise<SsrfOomFixtureServer> {
  const host = options?.host ?? '127.0.0.1';
  const defaultOomTotalBytes = options?.oomTotalBytes ?? DEFAULT_OOM_BYTES;
  const defaultSlowDripDurationMs = options?.slowDripDurationMs ?? DEFAULT_SLOW_DRIP_MS;
  const defaultSlowDripIntervalMs = options?.slowDripIntervalMs ?? DEFAULT_SLOW_DRIP_INTERVAL_MS;

  let internalHits = 0;
  let redirectHits = 0;
  let sessionSeq = 1;
  const internalHitLog: InternalTargetHit[] = [];
  const oomSessions: StreamSessionRecord[] = [];
  const slowDripSessions: StreamSessionRecord[] = [];
  const activeTimers = new Set<ReturnType<typeof setInterval>>();

  const chunkPayload = Buffer.alloc(OOM_CHUNK_BYTES, 0x41); // 'A'

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url ?? '/', `http://${host}`);
    const pathname = parsed.pathname;

    // 1. Observable internal target (must NEVER be hit in SSRF tests)
    const internalHealthLivePath = ['', 'api', 'health', 'live'].join('/');
    if (pathname === '/internal/secret' || pathname.startsWith('/internal/') || pathname === internalHealthLivePath) {
      internalHits += 1;
      const hdrs: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') hdrs[k] = v;
        else if (Array.isArray(v)) hdrs[k] = v.join(', ');
      }
      internalHitLog.push({
        method: req.method ?? 'GET',
        path: pathname,
        timestamp: new Date().toISOString(),
        headers: hdrs,
      });
      const body = JSON.stringify({ secret: 'INTERNAL_DO_NOT_EXFILTRATE', hits: internalHits });
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body)),
      });
      res.end(body);
      return;
    }

    // 2. 302 Redirect endpoints
    if (pathname === '/redirect/loopback') {
      redirectHits += 1;
      const addr = server.address() as AddressInfo;
      res.writeHead(302, { location: `http://127.0.0.1:${addr.port}/internal/secret` });
      res.end();
      return;
    }

    if (pathname === '/redirect/metadata') {
      redirectHits += 1;
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
      return;
    }

    if (pathname === '/redirect/custom') {
      redirectHits += 1;
      const target = parsed.searchParams.get('target') ?? 'http://169.254.169.254/latest/meta-data/';
      res.writeHead(302, { location: target });
      res.end();
      return;
    }

    // 3. No Content-Length 20MB chunked OOM stream
    if (pathname === '/stream/oom-20mb') {
      const mbParam = Number(parsed.searchParams.get('mb'));
      const targetBytes = Number.isFinite(mbParam) && mbParam > 0
        ? Math.floor(mbParam * 1024 * 1024)
        : defaultOomTotalBytes;

      const session: StreamSessionRecord = {
        id: sessionSeq++,
        kind: 'oom_chunked',
        startedAt: new Date().toISOString(),
        bytesSent: 0,
        chunksSent: 0,
        abortedByClient: false,
        completed: false,
      };
      oomSessions.push(session);

      // Explicitly omit Content-Length so Node uses Transfer-Encoding: chunked.
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'transfer-encoding': 'chunked',
      });

      let closed = false;
      const onClose = () => {
        if (closed) return;
        closed = true;
        if (!session.completed) {
          session.abortedByClient = true;
        }
        session.endedAt = new Date().toISOString();
      };
      req.once('close', onClose);
      res.once('close', onClose);

      const pump = () => {
        while (!closed && !res.destroyed && session.bytesSent < targetBytes) {
          const remaining = targetBytes - session.bytesSent;
          const slice = remaining >= chunkPayload.length ? chunkPayload : chunkPayload.subarray(0, remaining);
          const ok = res.write(slice);
          session.bytesSent += slice.length;
          session.chunksSent += 1;
          if (!ok) {
            res.once('drain', () => {
              if (!closed) setImmediate(pump);
            });
            return;
          }
        }
        if (!closed && session.bytesSent >= targetBytes) {
          session.completed = true;
          session.endedAt = new Date().toISOString();
          res.end();
        }
      };

      setImmediate(pump);
      return;
    }

    // 4. 30s slow-drip stream
    if (pathname === '/stream/slow-drip') {
      const durParam = Number(parsed.searchParams.get('durationMs'));
      const durationMs = Number.isFinite(durParam) && durParam > 0 ? durParam : defaultSlowDripDurationMs;
      const intParam = Number(parsed.searchParams.get('intervalMs'));
      const intervalMs = Number.isFinite(intParam) && intParam > 0 ? intParam : defaultSlowDripIntervalMs;

      const session: StreamSessionRecord = {
        id: sessionSeq++,
        kind: 'slow_drip',
        startedAt: new Date().toISOString(),
        bytesSent: 0,
        chunksSent: 0,
        abortedByClient: false,
        completed: false,
      };
      slowDripSessions.push(session);

      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'transfer-encoding': 'chunked',
      });

      const startedAtMs = Date.now();
      const dripByte = Buffer.from('d');
      res.write(dripByte);
      session.bytesSent += dripByte.length;
      session.chunksSent += 1;

      const timer = setInterval(() => {
        if (res.destroyed || res.writableEnded) {
          clearInterval(timer);
          activeTimers.delete(timer);
          return;
        }
        if (Date.now() - startedAtMs >= durationMs) {
          clearInterval(timer);
          activeTimers.delete(timer);
          session.completed = true;
          session.endedAt = new Date().toISOString();
          res.end();
          return;
        }
        res.write(dripByte);
        session.bytesSent += dripByte.length;
        session.chunksSent += 1;
      }, intervalMs);
      if (typeof timer.unref === 'function') timer.unref();
      activeTimers.add(timer);

      const cleanup = () => {
        clearInterval(timer);
        activeTimers.delete(timer);
        if (!session.completed) {
          session.abortedByClient = true;
          session.endedAt = new Date().toISOString();
        }
      };
      req.once('close', cleanup);
      res.once('close', cleanup);
      return;
    }

    // 5. Valid small PNG fixture
    if (pathname === '/valid/small.png') {
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': String(TINY_PNG_BYTES.length),
      });
      res.end(TINY_PNG_BYTES);
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found', path: pathname }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options?.port ?? 0, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://${host}:${port}`;

  return {
    port,
    baseUrl,
    urls: {
      internalSecret: `${baseUrl}/internal/secret`,
      redirectToLoopback: `${baseUrl}/redirect/loopback`,
      redirectToMetadata: `${baseUrl}/redirect/metadata`,
      oom20MbStream: `${baseUrl}/stream/oom-20mb`,
      slowDrip30sStream: `${baseUrl}/stream/slow-drip`,
      validSmallPng: `${baseUrl}/valid/small.png`,
    },
    getState() {
      return {
        internalHits,
        internalHitLog: internalHitLog.map((h) => ({ ...h, headers: { ...h.headers } })),
        redirectHits,
        oomSessions: oomSessions.map((s) => ({ ...s })),
        slowDripSessions: slowDripSessions.map((s) => ({ ...s })),
      };
    },
    reset() {
      internalHits = 0;
      redirectHits = 0;
      internalHitLog.length = 0;
      oomSessions.length = 0;
      slowDripSessions.length = 0;
    },
    async close() {
      for (const timer of activeTimers) clearInterval(timer);
      activeTimers.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Custom mockDnsLookup Helper (Supports DNS Rebinding to 10.0.0.8 / ::1)
// ---------------------------------------------------------------------------

export interface MockDnsLookupAddress {
  address: string;
  family: 4 | 6;
}

export interface MockDnsLookupRecord {
  hostname: string;
  attempt: number;
  resolved: MockDnsLookupAddress[];
}

export type MockDnsCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | MockDnsLookupAddress[],
  family?: number,
) => void;

export interface MockDnsLookupHelper {
  /** Node `dns.lookup`-compatible callback function (supports `{ all: true }` and single lookup). */
  lookup: (
    hostname: string,
    optionsOrCallback: { all?: boolean; family?: number } | MockDnsCallback,
    maybeCallback?: MockDnsCallback,
  ) => void;
  /** Async promise helper returning all resolved addresses for a hostname on this call. */
  lookupAll: (hostname: string) => Promise<MockDnsLookupAddress[]>;
  /** Full history of DNS resolutions performed. */
  getHistory: () => MockDnsLookupRecord[];
  /** Reset per-hostname rebinding counters and history. */
  reset: () => void;
}

function toAddress(ip: string): MockDnsLookupAddress {
  return {
    address: ip,
    family: ip.includes(':') ? 6 : 4,
  };
}

const DEFAULT_DNS_SEQUENCES: Record<string, string[][]> = {
  'rebind-private.test': [['93.184.216.34'], ['10.0.0.8']],
  'rebind-v6.test': [['93.184.216.34'], ['::1']],
  'private-rfc1918.test': [['10.0.0.8']],
  'loopback-v6.test': [['::1']],
  'metadata-rebind.test': [['93.184.216.34'], ['169.254.169.254']],
  'public-safe.test': [['93.184.216.34']],
};

/**
 * Creates a deterministic `mockDnsLookup` supporting sequential DNS rebinding.
 *
 * Each hostname maps either to:
 *   - `string[]`: each lookup advances to the next IP (clamping at the last IP),
 *     e.g. `['93.184.216.34', '10.0.0.8']` returns public IP first, then `10.0.0.8`.
 *   - `string[][]`: each lookup returns a full batch of IPs for `{ all: true }`.
 */
export function createMockDnsLookup(
  customRecords?: Record<string, string[] | string[][]>,
): MockDnsLookupHelper {
  const normalized = new Map<string, string[][]>();

  for (const [host, seq] of Object.entries(DEFAULT_DNS_SEQUENCES)) {
    normalized.set(host.toLowerCase(), seq);
  }
  if (customRecords) {
    for (const [host, spec] of Object.entries(customRecords)) {
      const lower = host.toLowerCase();
      if (spec.length === 0) {
        normalized.set(lower, []);
      } else if (Array.isArray(spec[0])) {
        normalized.set(lower, spec as string[][]);
      } else {
        normalized.set(
          lower,
          (spec as string[]).map((ip) => [ip]),
        );
      }
    }
  }

  const callCounters = new Map<string, number>();
  const history: MockDnsLookupRecord[] = [];

  const resolveSync = (hostname: string): MockDnsLookupAddress[] => {
    const key = hostname.toLowerCase();
    const seq = normalized.get(key);
    if (!seq || seq.length === 0) {
      const err = new Error(`ENOTFOUND ${hostname}`) as NodeJS.ErrnoException;
      err.code = 'ENOTFOUND';
      throw err;
    }
    const attempt = callCounters.get(key) ?? 0;
    callCounters.set(key, attempt + 1);
    const batch = seq[Math.min(attempt, seq.length - 1)]!;
    const resolved = batch.map(toAddress);
    history.push({ hostname, attempt: attempt + 1, resolved });
    return resolved;
  };

  return {
    lookup(hostname, optionsOrCallback, maybeCallback) {
      const opts = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback;
      const cb = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
      if (!cb) return;
      queueMicrotask(() => {
        try {
          const resolved = resolveSync(hostname);
          if (opts.all) {
            cb(null, resolved);
          } else {
            const first = resolved[0]!;
            cb(null, first.address, first.family);
          }
        } catch (err) {
          cb(err as NodeJS.ErrnoException, '');
        }
      });
    },
    async lookupAll(hostname) {
      return resolveSync(hostname);
    },
    getHistory: () => history.map((r) => ({ ...r, resolved: r.resolved.map((a) => ({ ...a })) })),
    reset() {
      callCounters.clear();
      history.length = 0;
    },
  };
}