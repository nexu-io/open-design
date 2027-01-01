import { Resolver } from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import { isPublicAddress } from '../../gateway/network.ts';
import type { Logger } from '../infra/logger.ts';

export type RenderEgressBlockReason =
  | 'plain_http_blocked'
  | 'upgrade_blocked'
  | 'invalid_authority'
  | 'port_not_allowed'
  | 'ip_literal_blocked'
  | 'invalid_hostname'
  | 'internal_hostname_blocked'
  | 'host_not_allowlisted'
  | 'unique_host_cap_exceeded'
  | 'dns_job_cap_exceeded'
  | 'dns_rate_limited'
  | 'non_public_ip'
  | 'dns_lookup_failed'
  | 'tunnel_limit_exceeded';

export interface ResolvedDnsRecord {
  readonly address: string;
  readonly family: 4 | 6;
  readonly ttlSeconds?: number;
}

export type RenderEgressHostResolver = (
  hostname: string,
  timeoutMs: number,
) => Promise<readonly ResolvedDnsRecord[]>;

export type RenderEgressConnectFn = (options: {
  readonly host: string;
  readonly port: number;
  readonly family: 4 | 6;
}) => net.Socket;

export interface RenderEgressDnsCacheOptions {
  readonly minDnsTtlMs?: number;
  readonly maxDnsTtlMs?: number;
  readonly negativeDnsTtlMs?: number;
  readonly maxCacheEntries?: number;
  readonly maxDnsLookupsPerMinute?: number;
  readonly dnsTimeoutMs?: number;
  readonly resolveHost?: RenderEgressHostResolver;
  readonly now?: () => number;
}

export interface RenderEgressProxyOptions {
  readonly dnsCache?: RenderEgressDnsCache;
  readonly dnsCacheOptions?: RenderEgressDnsCacheOptions;
  readonly logger?: Pick<Logger, 'warn' | 'info' | 'debug'>;
  readonly jobId?: string;
  readonly allowedPorts?: readonly number[];
  readonly allowedHostSuffixes?: readonly string[];
  readonly maxUniqueHostsPerJob?: number;
  readonly maxDnsLookupsPerJob?: number;
  readonly maxConcurrentTunnels?: number;
  readonly maxConnections?: number;
  readonly connectTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly connectFn?: RenderEgressConnectFn;
}

export interface RenderEgressProxyStats {
  allowedTunnels: number;
  blockedRequests: number;
  dnsCacheHits: number;
  dnsCacheMisses: number;
  dnsNegativeHits: number;
  dnsRateLimited: number;
  uniqueHostsCount: number;
  upstreamConnectErrors: number;
  blockedByReason: Partial<Record<RenderEgressBlockReason, number>>;
}

export interface RenderEgressProxyHandle {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly dnsCache: RenderEgressDnsCache;
  getStats(): RenderEgressProxyStats;
  close(): Promise<void>;
}

export const DEFAULT_RENDER_EGRESS_PROXY_LIMITS = Object.freeze({
  minDnsTtlMs: 60_000,
  maxDnsTtlMs: 300_000,
  negativeDnsTtlMs: 60_000,
  maxCacheEntries: 2_048,
  maxDnsLookupsPerMinute: 120,
  dnsTimeoutMs: 5_000,
  maxUniqueHostsPerJob: 32,
  maxDnsLookupsPerJob: 48,
  maxConcurrentTunnels: 64,
  maxConnections: 128,
  connectTimeoutMs: 15_000,
  idleTimeoutMs: 60_000,
  allowedPorts: [443] as readonly number[],
});

const BLOCKED_HOSTNAME_SUFFIXES: readonly string[] = [
  '.localhost',
  '.local',
  '.internal',
  '.cluster.local',
  '.svc',
  '.home.arpa',
  '.arpa',
  '.lan',
  '.home',
  '.corp',
  '.intranet',
  '.invalid',
  '.test',
  '.example',
  '.onion',
  '.nip.io',
  '.sslip.io',
  '.xip.io',
  '.localtest.me',
  '.lvh.me',
  '.rbndr.us',
  '.1u.ms',
  '.rebind.network',
  '.rebind.it',
];

const BLOCKED_EXACT_HOSTNAMES: ReadonlySet<string> = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const DNS_WINDOW_MS = 60_000;
const VALID_HOSTNAME_RE = /^[a-z0-9.-]+$/;

/**
 * Strict public-IP validator layered on top of `gateway/network.ts#isPublicAddress`,
 * also blocking documentation / relay ranges (`198.51.100.0/24`, `203.0.113.0/24`, `192.88.99.0/24`)
 * and any IPv6 zone-scoped or non-global addresses.
 */
export function isRenderEgressPublicIp(rawAddress: string): boolean {
  const cleaned = rawAddress.trim().split('%')[0]?.replace(/^\[|\]$/g, '') ?? '';
  const family = net.isIP(cleaned);
  if (family === 0) return false;
  if (!isPublicAddress(cleaned)) return false;
  if (family === 4) {
    const [a, b, c] = cleaned.split('.').map(Number);
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a === 192 && b === 88 && c === 99) return false;
  }
  return true;
}

/**
 * Pre-DNS hostname validation: rejects IP literals (including decimal/octal/hex/IPv6 obfuscations),
 * single-label cluster names, and internal/reserved/DNS-rebinding suffixes BEFORE emitting any DNS query.
 */
export function isRenderEgressHostnameAllowed(
  rawHostname: string,
  allowedHostSuffixes?: readonly string[],
): { readonly allowed: true; readonly normalized: string } | { readonly allowed: false; readonly reason: RenderEgressBlockReason } {
  const trimmed = rawHostname.trim();
  if (!trimmed || trimmed.length > 253 || /[\s/\\@?#%]/.test(trimmed)) {
    return { allowed: false, reason: 'invalid_hostname' };
  }
  const strippedBrackets = trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed;
  if (net.isIP(strippedBrackets) !== 0) {
    return { allowed: false, reason: 'ip_literal_blocked' };
  }
  if (trimmed.includes(':') || trimmed.includes('[') || trimmed.includes(']')) {
    return { allowed: false, reason: 'invalid_hostname' };
  }

  let canonical: string;
  try {
    canonical = new URL(`https://${trimmed}/`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return { allowed: false, reason: 'invalid_hostname' };
  }
  if (!canonical || canonical.length > 253) {
    return { allowed: false, reason: 'invalid_hostname' };
  }
  // URL parser canonicalizes hex/octal/integer IPv4 (e.g. 0xa9fea9fe, 2852039166) into dotted IPv4.
  if (net.isIP(canonical) !== 0) {
    return { allowed: false, reason: 'ip_literal_blocked' };
  }
  if (canonical.endsWith('..')) {
    return { allowed: false, reason: 'invalid_hostname' };
  }
  const normalized = canonical.endsWith('.') ? canonical.slice(0, -1) : canonical;
  if (!normalized || !VALID_HOSTNAME_RE.test(normalized)) {
    return { allowed: false, reason: 'invalid_hostname' };
  }
  if (BLOCKED_EXACT_HOSTNAMES.has(normalized)) {
    return { allowed: false, reason: 'internal_hostname_blocked' };
  }
  const labels = normalized.split('.');
  if (labels.length < 2) {
    return { allowed: false, reason: 'internal_hostname_blocked' };
  }
  for (const label of labels) {
    if (!label || label.length > 63 || label.startsWith('-') || label.endsWith('-')) {
      return { allowed: false, reason: 'invalid_hostname' };
    }
  }
  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (normalized.endsWith(suffix)) {
      return { allowed: false, reason: 'internal_hostname_blocked' };
    }
  }
  if (allowedHostSuffixes && allowedHostSuffixes.length > 0) {
    const matched = allowedHostSuffixes.some((rawSuffix) => {
      const suffix = rawSuffix.trim().toLowerCase().replace(/^\.+/, '');
      return Boolean(suffix) && (normalized === suffix || normalized.endsWith(`.${suffix}`));
    });
    if (!matched) {
      return { allowed: false, reason: 'host_not_allowlisted' };
    }
  }
  return { allowed: true, normalized };
}

export function parseConnectAuthority(
  rawAuthority: string,
  allowedPorts: ReadonlySet<number>,
):
  | { readonly ok: true; readonly hostname: string; readonly port: number }
  | { readonly ok: false; readonly reason: RenderEgressBlockReason } {
  const authority = rawAuthority.trim();
  if (!authority || authority.length > 260 || /[\s/\\@#?]/.test(authority)) {
    return { ok: false, reason: 'invalid_authority' };
  }
  let hostname: string;
  let portStr: string;
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx < 0 || authority[closeIdx + 1] !== ':') {
      return { ok: false, reason: 'invalid_authority' };
    }
    hostname = authority.slice(0, closeIdx + 1);
    portStr = authority.slice(closeIdx + 2);
  } else {
    const colonIdx = authority.lastIndexOf(':');
    if (colonIdx <= 0 || authority.indexOf(':') !== colonIdx) {
      return { ok: false, reason: 'invalid_authority' };
    }
    hostname = authority.slice(0, colonIdx);
    portStr = authority.slice(colonIdx + 1);
  }
  if (!/^\d{1,5}$/.test(portStr)) {
    return { ok: false, reason: 'invalid_authority' };
  }
  const port = Number.parseInt(portStr, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return { ok: false, reason: 'invalid_authority' };
  }
  if (!allowedPorts.has(port)) {
    return { ok: false, reason: 'port_not_allowed' };
  }
  return { ok: true, hostname, port };
}

/**
 * Default cancellable DNS resolver returning authoritative TTLs so the cache can clamp TTLs cleanly
 * and avoid hammering CoreDNS / AWS VPC Resolver. Checks IPv4 first (`resolve4`), falling back to
 * IPv6 (`resolve6`) only when the domain has no A records (`ENODATA`).
 */
export async function defaultResolveRenderEgressHost(
  hostname: string,
  timeoutMs: number,
): Promise<readonly ResolvedDnsRecord[]> {
  const runTimed = async <T>(fn: (resolver: Resolver) => Promise<T>): Promise<T> => {
    const resolver = new Resolver();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(resolver),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            resolver.cancel();
            reject(Object.assign(new Error('DNS lookup timed out'), { code: 'ETIMEDOUT' }));
          }, timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  try {
    const v4 = await runTimed((r) => r.resolve4(hostname, { ttl: true }));
    if (v4.length > 0) {
      return v4.map((rec) => ({ address: rec.address, family: 4 as const, ttlSeconds: rec.ttl }));
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== 'ENODATA' && code !== 'NODATA') {
      throw error;
    }
  }

  const v6 = await runTimed((r) => r.resolve6(hostname, { ttl: true }));
  return v6.map((rec) => ({ address: rec.address, family: 6 as const, ttlSeconds: rec.ttl }));
}

type PositiveCacheEntry = {
  readonly ok: true;
  readonly addresses: readonly { readonly address: string; readonly family: 4 | 6 }[];
  readonly expiresAt: number;
};

type NegativeCacheEntry = {
  readonly ok: false;
  readonly reason: 'non_public_ip' | 'dns_lookup_failed';
  readonly expiresAt: number;
};

type DnsCacheEntry = PositiveCacheEntry | NegativeCacheEntry;

export type DnsCacheResolveOutcome =
  | {
      readonly ok: true;
      readonly address: string;
      readonly family: 4 | 6;
      readonly addresses: readonly { readonly address: string; readonly family: 4 | 6 }[];
      readonly cacheHit: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: 'non_public_ip' | 'dns_lookup_failed' | 'dns_job_cap_exceeded' | 'dns_rate_limited';
      readonly cacheHit: boolean;
    };

/**
 * Worker-shared bounded TTL DNS cache with:
 * - Clamped positive TTL (`[minDnsTtlMs, maxDnsTtlMs]`, default 60s–300s)
 * - Negative caching (`negativeDnsTtlMs`, default 60s) for blocked/non-public/NXDOMAIN hosts
 * - In-flight singleflight deduplication (parallel requests to one host emit only 1 DNS query)
 * - Worker-wide rolling 60s cache-miss DNS rate limiter (`maxDnsLookupsPerMinute`, default 120)
 * - LRU size bound (`maxCacheEntries`, default 2048)
 */
export class RenderEgressDnsCache {
  private readonly minDnsTtlMs: number;
  private readonly maxDnsTtlMs: number;
  private readonly negativeDnsTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly maxDnsLookupsPerMinute: number;
  private readonly dnsTimeoutMs: number;
  private readonly resolveHost: RenderEgressHostResolver;
  private readonly now: () => number;

  private readonly cache = new Map<string, DnsCacheEntry>();
  private readonly inFlight = new Map<string, Promise<DnsCacheEntry>>();
  private readonly missTimestamps: number[] = [];

  constructor(options: RenderEgressDnsCacheOptions = {}) {
    this.minDnsTtlMs = Math.max(1_000, options.minDnsTtlMs ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.minDnsTtlMs);
    this.maxDnsTtlMs = Math.max(this.minDnsTtlMs, options.maxDnsTtlMs ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.maxDnsTtlMs);
    this.negativeDnsTtlMs = Math.max(1_000, options.negativeDnsTtlMs ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.negativeDnsTtlMs);
    this.maxCacheEntries = Math.max(16, options.maxCacheEntries ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.maxCacheEntries);
    this.maxDnsLookupsPerMinute = Math.max(1, options.maxDnsLookupsPerMinute ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.maxDnsLookupsPerMinute);
    this.dnsTimeoutMs = Math.max(200, options.dnsTimeoutMs ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.dnsTimeoutMs);
    this.resolveHost = options.resolveHost ?? defaultResolveRenderEgressHost;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.cache.size;
  }

  private getValidCached(hostname: string, currentMs: number): DnsCacheEntry | null {
    const existing = this.cache.get(hostname);
    if (!existing) return null;
    if (existing.expiresAt <= currentMs) {
      this.cache.delete(hostname);
      return null;
    }
    // Refresh LRU recency.
    this.cache.delete(hostname);
    this.cache.set(hostname, existing);
    return existing;
  }

  private setCached(hostname: string, entry: DnsCacheEntry): void {
    this.cache.delete(hostname);
    while (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
    this.cache.set(hostname, entry);
  }

  private pruneRateWindow(currentMs: number): void {
    const cutoff = currentMs - DNS_WINDOW_MS;
    while (this.missTimestamps.length > 0 && this.missTimestamps[0] <= cutoff) {
      this.missTimestamps.shift();
    }
  }

  async resolve(
    hostname: string,
    jobBudget?: {
      readonly canSpendJobLookup: () => boolean;
      readonly onJobLookup: () => void;
    },
  ): Promise<DnsCacheResolveOutcome> {
    const currentMs = this.now();
    const cached = this.getValidCached(hostname, currentMs);
    if (cached) {
      if ('addresses' in cached) {
        return {
          ok: true,
          address: cached.addresses[0].address,
          family: cached.addresses[0].family,
          addresses: cached.addresses,
          cacheHit: true,
        };
      }
      return { ok: false, reason: cached.reason, cacheHit: true };
    }

    const existingFlight = this.inFlight.get(hostname);
    if (existingFlight) {
      const entry = await existingFlight;
      if ('addresses' in entry) {
        return {
          ok: true,
          address: entry.addresses[0].address,
          family: entry.addresses[0].family,
          addresses: entry.addresses,
          cacheHit: true,
        };
      }
      return { ok: false, reason: entry.reason, cacheHit: true };
    }

    if (jobBudget && !jobBudget.canSpendJobLookup()) {
      return { ok: false, reason: 'dns_job_cap_exceeded', cacheHit: false };
    }

    this.pruneRateWindow(currentMs);
    if (this.missTimestamps.length >= this.maxDnsLookupsPerMinute) {
      return { ok: false, reason: 'dns_rate_limited', cacheHit: false };
    }

    this.missTimestamps.push(currentMs);
    jobBudget?.onJobLookup();

    const flight = (async (): Promise<DnsCacheEntry> => {
      try {
        const records = await this.resolveHost(hostname, this.dnsTimeoutMs);
        const resolvedAt = this.now();
        if (!records.length) {
          const neg: NegativeCacheEntry = {
            ok: false,
            reason: 'dns_lookup_failed',
            expiresAt: resolvedAt + this.negativeDnsTtlMs,
          };
          this.setCached(hostname, neg);
          return neg;
        }
        // Fail closed if ANY returned record is non-public (blocks dual-record DNS rebinding).
        const validated: { address: string; family: 4 | 6 }[] = [];
        let minRecordTtlSec = Number.POSITIVE_INFINITY;
        for (const rec of records) {
          if (!isRenderEgressPublicIp(rec.address)) {
            const neg: NegativeCacheEntry = {
              ok: false,
              reason: 'non_public_ip',
              expiresAt: resolvedAt + this.negativeDnsTtlMs,
            };
            this.setCached(hostname, neg);
            return neg;
          }
          validated.push({ address: rec.address, family: rec.family });
          if (typeof rec.ttlSeconds === 'number' && Number.isFinite(rec.ttlSeconds) && rec.ttlSeconds >= 0) {
            minRecordTtlSec = Math.min(minRecordTtlSec, rec.ttlSeconds);
          }
        }
        const rawTtlMs = Number.isFinite(minRecordTtlSec) ? minRecordTtlSec * 1000 : this.minDnsTtlMs;
        const clampedTtlMs = Math.max(this.minDnsTtlMs, Math.min(this.maxDnsTtlMs, rawTtlMs));
        const pos: PositiveCacheEntry = {
          ok: true,
          addresses: validated,
          expiresAt: resolvedAt + clampedTtlMs,
        };
        this.setCached(hostname, pos);
        return pos;
      } catch {
        const neg: NegativeCacheEntry = {
          ok: false,
          reason: 'dns_lookup_failed',
          expiresAt: this.now() + this.negativeDnsTtlMs,
        };
        this.setCached(hostname, neg);
        return neg;
      } finally {
        this.inFlight.delete(hostname);
      }
    })();

    this.inFlight.set(hostname, flight);
    const entry = await flight;
    if ('addresses' in entry) {
      return {
        ok: true,
        address: entry.addresses[0].address,
        family: entry.addresses[0].family,
        addresses: entry.addresses,
        cacheHit: false,
      };
    }
    return { ok: false, reason: entry.reason, cacheHit: false };
  }
}

const LOG_SAFE_HOST_RE = /^[a-z0-9.-]{1,253}$/i;

/**
 * Strip paths, filenames, query strings, fragments, and credentials before logging blocked proxy targets.
 * Returns only a validated `hostname` / `hostname:port` (or `[ipv6]:port`), or `undefined` for malformed inputs.
 */
export function sanitizeBlockedLogTarget(rawTarget?: string): string | undefined {
  if (typeof rawTarget !== 'string') return undefined;
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.length > 2_048 || /[\s\x00-\x1f\x7f]/.test(trimmed)) {
    return undefined;
  }

  if (/^(?:https?|wss?):\/\//i.test(trimmed)) {
    // Reject empty-authority URLs (e.g. `http:///secret-file.png`) where WHATWG URL promotes a path segment to hostname.
    if (/^(?:https?|wss?):\/\/[/?#\\]/i.test(trimmed)) return undefined;
    if (!URL.canParse(trimmed)) return undefined;
    const parsed = new URL(trimmed);
    if (!parsed.hostname) return undefined;
    return parsed.host.toLowerCase();
  }

  if (trimmed.length > 260 || /[/\\@#?%]/.test(trimmed)) {
    return undefined;
  }

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx < 2) return undefined;
    const ipv6 = trimmed.slice(1, closeIdx);
    if (net.isIP(ipv6) !== 6) return undefined;
    if (closeIdx === trimmed.length - 1) return `[${ipv6.toLowerCase()}]`;
    if (trimmed[closeIdx + 1] !== ':') return undefined;
    const portStr = trimmed.slice(closeIdx + 2);
    if (!/^\d{1,5}$/.test(portStr)) return undefined;
    const port = Number.parseInt(portStr, 10);
    if (port < 1 || port > 65_535) return undefined;
    return `[${ipv6.toLowerCase()}]:${port}`;
  }

  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx >= 0) {
    if (colonIdx === 0 || trimmed.indexOf(':') !== colonIdx) return undefined;
    const host = trimmed.slice(0, colonIdx);
    const portStr = trimmed.slice(colonIdx + 1);
    if (!LOG_SAFE_HOST_RE.test(host) || !/^\d{1,5}$/.test(portStr)) return undefined;
    const port = Number.parseInt(portStr, 10);
    if (port < 1 || port > 65_535) return undefined;
    return `${host.toLowerCase()}:${port}`;
  }

  if (!LOG_SAFE_HOST_RE.test(trimmed)) return undefined;
  return trimmed.toLowerCase();
}

function writeRawHttpError(socket: net.Socket, statusCode: number, statusText: string): void {
  if (!socket.destroyed && socket.writable) {
    socket.end(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
}

/**
 * Starts a loopback-only HTTP CONNECT egress guard proxy for a single untrusted render job.
 * - Rejects ALL plain HTTP requests (403, zero DNS).
 * - Permits ONLY HTTPS CONNECT tunnels to port 443 for validated public hostnames.
 * - Uses `RenderEgressDnsCache` (TTL cache + negative cache + singleflight + worker-wide RPM cap)
 *   and per-job unique-hostname & DNS lookup budgets to prevent DNS flooding / upstream DNS bans.
 * - Opens TCP tunnels strictly to the validated pinned IP (zero second DNS lookup -> immune to DNS rebinding).
 */
export async function startRenderEgressProxy(
  options: RenderEgressProxyOptions = {},
): Promise<RenderEgressProxyHandle> {
  const dnsCache = options.dnsCache ?? new RenderEgressDnsCache(options.dnsCacheOptions);
  const allowedPorts = new Set(options.allowedPorts ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.allowedPorts);
  const allowedHostSuffixes = options.allowedHostSuffixes;
  const maxUniqueHostsPerJob = Math.max(1, options.maxUniqueHostsPerJob ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.maxUniqueHostsPerJob);
  const maxDnsLookupsPerJob = Math.max(1, options.maxDnsLookupsPerJob ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.maxDnsLookupsPerJob);
  const maxConcurrentTunnels = Math.max(1, options.maxConcurrentTunnels ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.maxConcurrentTunnels);
  const maxConnections = Math.max(4, options.maxConnections ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.maxConnections);
  const connectTimeoutMs = Math.max(500, options.connectTimeoutMs ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.connectTimeoutMs);
  const idleTimeoutMs = Math.max(1_000, options.idleTimeoutMs ?? DEFAULT_RENDER_EGRESS_PROXY_LIMITS.idleTimeoutMs);
  const connectFn: RenderEgressConnectFn = options.connectFn ?? ((target) => net.connect(target));

  const trackedSockets = new Set<net.Socket>();
  const uniqueHosts = new Set<string>();
  let activeTunnelSlots = 0;
  let jobDnsLookups = 0;
  let isClosed = false;

  const stats: RenderEgressProxyStats = {
    allowedTunnels: 0,
    blockedRequests: 0,
    dnsCacheHits: 0,
    dnsCacheMisses: 0,
    dnsNegativeHits: 0,
    dnsRateLimited: 0,
    uniqueHostsCount: 0,
    upstreamConnectErrors: 0,
    blockedByReason: {},
  };

  const recordBlock = (reason: RenderEgressBlockReason, target?: string) => {
    stats.blockedRequests += 1;
    stats.blockedByReason[reason] = (stats.blockedByReason[reason] ?? 0) + 1;
    if (reason === 'dns_rate_limited' || reason === 'dns_job_cap_exceeded' || reason === 'unique_host_cap_exceeded') {
      stats.dnsRateLimited += 1;
    }
    const safeTarget = sanitizeBlockedLogTarget(target);
    options.logger?.warn('Blocked render egress request', {
      ...(options.jobId ? { jobId: options.jobId } : {}),
      reason,
      ...(safeTarget ? { target: safeTarget } : {}),
    });
  };

  const trackSocket = (socket: net.Socket) => {
    trackedSockets.add(socket);
    socket.once('close', () => trackedSockets.delete(socket));
    socket.on('error', () => {
      if (!socket.destroyed) socket.destroy();
    });
  };

  const server = http.createServer((req, res) => {
    recordBlock('plain_http_blocked', req.url ?? '');
    if (!res.headersSent) {
      res.writeHead(403, { 'Cache-Control': 'no-store', Connection: 'close' });
    }
    res.end('Blocked');
  });

  server.maxConnections = maxConnections;
  server.headersTimeout = connectTimeoutMs;
  server.requestTimeout = connectTimeoutMs;
  server.keepAliveTimeout = 1_000;

  server.on('connection', (socket) => {
    trackSocket(socket);
  });

  server.on('upgrade', (req, socket) => {
    recordBlock('upgrade_blocked', req.url ?? '');
    if (!socket.destroyed) socket.destroy();
  });

  server.on('connect', (req, clientSocket, head) => {
    const client = clientSocket as net.Socket;
    if (isClosed) {
      if (!client.destroyed) client.destroy();
      return;
    }
    trackSocket(client);

    void (async () => {
      const rawTarget = req.url ?? '';
      const parsed = parseConnectAuthority(rawTarget, allowedPorts);
      if ('reason' in parsed) {
        recordBlock(parsed.reason, rawTarget);
        writeRawHttpError(client, 403, 'Forbidden');
        return;
      }

      const hostCheck = isRenderEgressHostnameAllowed(parsed.hostname, allowedHostSuffixes);
      if ('reason' in hostCheck) {
        recordBlock(hostCheck.reason, rawTarget);
        writeRawHttpError(client, 403, 'Forbidden');
        return;
      }
      const hostname = hostCheck.normalized;

      if (!uniqueHosts.has(hostname)) {
        if (uniqueHosts.size >= maxUniqueHostsPerJob) {
          recordBlock('unique_host_cap_exceeded', hostname);
          writeRawHttpError(client, 429, 'Too Many Requests');
          return;
        }
        uniqueHosts.add(hostname);
        stats.uniqueHostsCount = uniqueHosts.size;
      }

      if (activeTunnelSlots >= maxConcurrentTunnels) {
        recordBlock('tunnel_limit_exceeded', `${hostname}:${parsed.port}`);
        writeRawHttpError(client, 503, 'Service Unavailable');
        return;
      }

      // Reserve a tunnel slot synchronously BEFORE awaiting DNS so bursts cannot overshoot maxConcurrentTunnels.
      activeTunnelSlots += 1;
      let slotReleased = false;
      const releaseTunnelSlot = () => {
        if (slotReleased) return;
        slotReleased = true;
        activeTunnelSlots = Math.max(0, activeTunnelSlots - 1);
      };

      let transferredSlotToDialer = false;
      try {
        const resolved = await dnsCache.resolve(hostname, {
          canSpendJobLookup: () => jobDnsLookups < maxDnsLookupsPerJob,
          onJobLookup: () => {
            jobDnsLookups += 1;
          },
        });

        if ('reason' in resolved) {
          if (resolved.cacheHit) {
            stats.dnsNegativeHits += 1;
          } else if (resolved.reason !== 'dns_job_cap_exceeded' && resolved.reason !== 'dns_rate_limited') {
            stats.dnsCacheMisses += 1;
          }
          recordBlock(resolved.reason, `${hostname}:${parsed.port}`);
          if (resolved.reason === 'dns_job_cap_exceeded' || resolved.reason === 'dns_rate_limited') {
            writeRawHttpError(client, 429, 'Too Many Requests');
          } else if (resolved.reason === 'dns_lookup_failed') {
            writeRawHttpError(client, 502, 'Bad Gateway');
          } else {
            writeRawHttpError(client, 403, 'Forbidden');
          }
          return;
        }

        if (resolved.cacheHit) {
          stats.dnsCacheHits += 1;
        } else {
          stats.dnsCacheMisses += 1;
        }

        // Final defense-in-depth invariant right before opening any socket.
        const candidates = resolved.addresses.filter((entry) => isRenderEgressPublicIp(entry.address));
        if (candidates.length === 0 || candidates.length !== resolved.addresses.length) {
          recordBlock('non_public_ip', `${hostname}:${parsed.port}`);
          writeRawHttpError(client, 403, 'Forbidden');
          return;
        }

        if (isClosed || client.destroyed) {
          if (!client.destroyed) client.destroy();
          return;
        }

        transferredSlotToDialer = true;
        let settled = false;
        let activeUpstream: net.Socket | null = null;

        const finishWithError = (statusCode: number, statusText: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          stats.upstreamConnectErrors += 1;
          writeRawHttpError(client, statusCode, statusText);
          if (activeUpstream && !activeUpstream.destroyed) activeUpstream.destroy();
          releaseTunnelSlot();
        };

        const connectTimer = setTimeout(() => {
          finishWithError(504, 'Gateway Timeout');
        }, connectTimeoutMs);
        connectTimer.unref?.();

        client.once('close', () => {
          settled = true;
          clearTimeout(connectTimer);
          if (activeUpstream && !activeUpstream.destroyed) activeUpstream.destroy();
          releaseTunnelSlot();
        });

        const tryDialCandidate = (index: number) => {
          if (settled || isClosed || client.destroyed) {
            clearTimeout(connectTimer);
            releaseTunnelSlot();
            return;
          }
          const candidate = candidates[index];
          if (!candidate) {
            finishWithError(502, 'Bad Gateway');
            return;
          }

          let upstream: net.Socket;
          try {
            upstream = connectFn({
              host: candidate.address,
              port: parsed.port,
              family: candidate.family,
            });
          } catch {
            // fail-open: advance to next validated pinned IP or return 502 if none remain.
            if (index + 1 < candidates.length && !isClosed && !client.destroyed) {
              tryDialCandidate(index + 1);
            } else {
              finishWithError(502, 'Bad Gateway');
            }
            return;
          }
          activeUpstream = upstream;
          trackSocket(upstream);

          let connected = false;

          upstream.once('error', () => {
            if (settled || connected) {
              if (!upstream.destroyed) upstream.destroy();
              return;
            }
            if (!upstream.destroyed) upstream.destroy();
            if (index + 1 < candidates.length && !isClosed && !client.destroyed) {
              tryDialCandidate(index + 1);
            } else {
              finishWithError(502, 'Bad Gateway');
            }
          });

          upstream.once('close', () => {
            if (activeUpstream === upstream) {
              if (connected) {
                releaseTunnelSlot();
                if (!client.destroyed) client.destroy();
              } else if (!settled) {
                if (index + 1 < candidates.length && !isClosed && !client.destroyed) {
                  tryDialCandidate(index + 1);
                } else {
                  finishWithError(502, 'Bad Gateway');
                }
              }
            }
          });

          upstream.once('connect', () => {
            clearTimeout(connectTimer);
            if (settled || isClosed || client.destroyed) {
              upstream.destroy();
              releaseTunnelSlot();
              return;
            }
            connected = true;
            settled = true;
            stats.allowedTunnels += 1;
            upstream.setTimeout(idleTimeoutMs, () => upstream.destroy());
            client.setTimeout(idleTimeoutMs, () => client.destroy());
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length > 0) upstream.write(head);
            upstream.pipe(client);
            client.pipe(upstream);
          });
        };

        tryDialCandidate(0);
      } finally {
        if (!transferredSlotToDialer) {
          releaseTunnelSlot();
        }
      }
    })().catch(() => {
      writeRawHttpError(client, 502, 'Bad Gateway');
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '127.0.0.1');
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Render egress guard proxy failed to bind on 127.0.0.1');
  }
  const host = `127.0.0.1:${addr.port}`;
  const url = `http://${host}`;

  let closing: Promise<void> | null = null;

  return {
    url,
    host,
    port: addr.port,
    dnsCache,
    getStats() {
      return {
        ...stats,
        blockedByReason: { ...stats.blockedByReason },
      };
    },
    close() {
      closing ??= new Promise<void>((resolve) => {
        isClosed = true;
        server.close(() => resolve());
        server.closeAllConnections?.();
        for (const sock of trackedSockets) {
          if (!sock.destroyed) sock.destroy();
        }
      });
      return closing;
    },
  };
}
