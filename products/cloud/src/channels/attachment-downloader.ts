import type { LookupAddress } from 'node:dns';
import { lookup as nodeDnsLookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

export type DnsLookupAddress = { address: string; family?: number };
export type SafeDownloadOptions = {
  fetchImpl?: typeof fetch;
  /**
   * Test-only opt-in allowing a mock `fetchImpl` to run without undici's pinned
   * DNS lookup dispatcher. Production downloads ignore `fetchImpl` unless this
   * flag is explicitly set to `true`.
   */
  allowUnpinnedFetch?: boolean;
  dnsLookup?: (hostname: string) => Promise<DnsLookupAddress | readonly DnsLookupAddress[]>;
  maxBytes?: number;
  timeoutMs?: number;
};

export const MAX_CHANNEL_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const DEFAULT_CHANNEL_ATTACHMENT_TIMEOUT_MS = 15_000;

function isPrivateIpv4Tuple(a: number, b: number, c: number, d: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // RFC 6598 CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay anycast
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast (224.0.0.0/4) & reserved/broadcast (240.0.0.0/4)
  return a === 255 && b === 255 && c === 255 && d === 255;
}

function parseIpv6Hextets(raw: string): number[] | null {
  let addr = raw.toLowerCase();
  const lastColon = addr.lastIndexOf(':');
  if (lastColon >= 0 && addr.slice(lastColon + 1).includes('.')) {
    const ipv4Tail = addr.slice(lastColon + 1);
    if (isIP(ipv4Tail) !== 4) return null;
    const octets = ipv4Tail.split('.').map(Number);
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const full = parsePart(halves[0]!);
    return full && full.length === 8 ? full : null;
  }

  const left = parsePart(halves[0]!);
  const right = parsePart(halves[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

function hextetsToIpv4(hi: number, lo: number): [number, number, number, number] {
  return [(hi >>> 8) & 0xff, hi & 0xff, (lo >>> 8) & 0xff, lo & 0xff];
}

export function isPrivateAddress(address: string): boolean {
  const normalized = address.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const family = isIP(normalized);
  if (family === 4) {
    const [a, b, c, d] = normalized.split('.').map(Number) as [number, number, number, number];
    return isPrivateIpv4Tuple(a, b, c, d);
  }
  if (family !== 6) {
    // Fail-closed for malformed / non-IP strings.
    return true;
  }

  const h = parseIpv6Hextets(normalized);
  if (!h) return true;

  // Unspecified :: and loopback ::1
  const zeros0to5 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  if (zeros0to5 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;

  // Deprecated IPv4-compatible ::/96
  if (zeros0to5) {
    const [a, b, c, d] = hextetsToIpv4(h[6]!, h[7]!);
    return isPrivateIpv4Tuple(a, b, c, d);
  }

  // IPv4-mapped ::ffff:0:0/96 (covers both dotted-quad and compressed hex forms like ::ffff:7f00:1)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    const [a, b, c, d] = hextetsToIpv4(h[6]!, h[7]!);
    return isPrivateIpv4Tuple(a, b, c, d);
  }

  // IPv4-translated ::ffff:0:0:0/96 (SIIT RFC 2765)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
    const [a, b, c, d] = hextetsToIpv4(h[6]!, h[7]!);
    return isPrivateIpv4Tuple(a, b, c, d);
  }

  // NAT64 well-known prefix 64:ff9b::/96 (RFC 6052) and local-use 64:ff9b:1::/48 (RFC 8215)
  if (h[0] === 0x0064 && h[1] === 0xff9b) {
    if (h[2] === 0x0001) return true;
    if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return true;
  }

  // Discard-only 100::/64
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
  // Teredo 2001:0000::/32, Benchmarking 2001:2::/48, Documentation 2001:db8::/32
  if (h[0] === 0x2001 && (h[1] === 0 || h[1] === 0x0db8 || (h[1] === 2 && h[2] === 0))) return true;
  // 6to4 2002::/16 carrying private IPv4
  if (h[0] === 0x2002) {
    const [a, b, c, d] = hextetsToIpv4(h[1]!, h[2]!);
    if (isPrivateIpv4Tuple(a, b, c, d)) return true;
  }

  // ULA fc00::/7
  if ((h[0]! & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10 and deprecated site-local fec0::/10
  if ((h[0]! & 0xffc0) === 0xfe80 || (h[0]! & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((h[0]! & 0xff00) === 0xff00) return true;

  return false;
}

type PinnedAddress = { address: string; family: 4 | 6 };

function normalizeValidatedAddresses(entries: readonly DnsLookupAddress[]): PinnedAddress[] {
  const pinned: PinnedAddress[] = [];
  for (const entry of entries) {
    const clean = entry.address.trim().replace(/^\[|\]$/g, '');
    if (isPrivateAddress(clean)) {
      throw new Error('Attachment host resolves to a private address');
    }
    const family = isIP(clean);
    if (family !== 4 && family !== 6) {
      throw new Error('Attachment host resolves to an invalid IP address');
    }
    pinned.push({ address: clean, family });
  }
  if (pinned.length === 0) {
    throw new Error('Attachment host resolves to a private address');
  }
  return pinned;
}

/**
 * Builds a connect-time Node `net.Socket` lookup callback pinned strictly to
 * previously validated IP addresses, preventing TOCTOU DNS rebinding.
 */
export function createPinnedDnsLookup(
  expectedHost: string,
  pinnedAddresses: readonly PinnedAddress[],
): LookupFunction {
  const expectedLower = expectedHost.toLowerCase();
  const validated = normalizeValidatedAddresses(pinnedAddresses);
  return ((hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? {} : options;
    if (hostname.toLowerCase() !== expectedLower) {
      const err = new Error(`Attachment host mismatch blocked (${hostname})`) as NodeJS.ErrnoException;
      err.code = 'ERR_SSRF_BLOCKED';
      cb(err, '', 4);
      return;
    }
    if (opts && typeof opts === 'object' && opts.all) {
      const all: LookupAddress[] = validated.map((a) => ({ address: a.address, family: a.family }));
      cb(null, all);
      return;
    }
    const requestedFamily = opts && typeof opts === 'object' && (opts.family === 4 || opts.family === 6)
      ? opts.family
      : undefined;
    const chosen = (requestedFamily ? validated.find((a) => a.family === requestedFamily) : undefined) ?? validated[0]!;
    cb(null, chosen.address, chosen.family);
  }) as LookupFunction;
}

export async function downloadInboundAttachment(rawUrl: string, options: SafeDownloadOptions = {}): Promise<Buffer> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:') throw new Error('Attachment URL must use HTTPS');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let pinnedAddresses: PinnedAddress[];

  const useUnpinnedFetch = Boolean(options.fetchImpl && options.allowUnpinnedFetch === true);
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('Attachment host is a private address');
    pinnedAddresses = [{ address: host, family: isIP(host) as 4 | 6 }];
  } else {
    const lookup = options.dnsLookup ?? (async (hostname: string) => nodeDnsLookup(hostname, { all: true }));
    const verifyDns = async (): Promise<PinnedAddress[]> => {
      const resolved = await lookup(host);
      const addresses = Array.isArray(resolved) ? resolved : [resolved];
      return normalizeValidatedAddresses(addresses);
    };
    pinnedAddresses = await verifyDns();
    if (useUnpinnedFetch) {
      // Explicit test-only unpinned fetchImpl cannot receive an undici pinned-lookup dispatcher; re-verify before connecting.
      pinnedAddresses = await verifyDns();
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error('Attachment download timed out')),
    options.timeoutMs ?? DEFAULT_CHANNEL_ATTACHMENT_TIMEOUT_MS,
  );
  const pinnedAgent = useUnpinnedFetch
    ? undefined
    : new Agent({
        connect: {
          lookup: createPinnedDnsLookup(host, pinnedAddresses),
        },
      });

  try {
    const response = useUnpinnedFetch
      ? await options.fetchImpl!(url, { redirect: 'error', signal: controller.signal })
      : await undiciFetch(url, {
          dispatcher: pinnedAgent,
          redirect: 'error',
          signal: controller.signal,
        });
    if (response.status >= 300 && response.status < 400) {
      throw new Error(`Attachment redirect blocked (${response.status})`);
    }
    if (!response.ok || !response.body) throw new Error(`Attachment download failed (${response.status})`);
    const chunks: Buffer[] = [];
    let size = 0;
    const maxBytes = options.maxBytes ?? MAX_CHANNEL_ATTACHMENT_BYTES;
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxBytes) {
        await response.body.cancel().catch(() => {
          // fail-open: body cancel after size limit breach is best-effort.
        });
        controller.abort(new Error('Attachment exceeds 15MB limit'));
        throw new Error('Attachment exceeds 15MB limit');
      }
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks, size);
  } finally {
    clearTimeout(timer);
    if (pinnedAgent) {
      await pinnedAgent.close().catch(() => {
        // fail-open: agent cleanup after download is best-effort.
      });
    }
  }
}
