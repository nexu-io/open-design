import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { NonPublicAddressError } from './public-address-error.ts';
import type { Modality } from '../shared/gateway.ts';
import {
  mediaGenerationInvalidParams,
  mediaGenerationInvalidReasons,
  type MediaGenerationInvalidParam,
  type MediaGenerationInvalidReason,
} from '../tracking/tool-field-enums.ts';

export type ErrorSource = 'api' | 'storage' | 'download' | 'local';
export type InvalidRequestReason = MediaGenerationInvalidReason;
export class ProviderError extends Error {
  status?: number;
  upstreamCode?: string;
  errorSource?: ErrorSource;
  retryAfterMs?: number;
  invalidParam?: MediaGenerationInvalidParam;
  invalidReason?: InvalidRequestReason;
  constructor(
    message: string,
    status?: number,
    upstreamCode?: string,
    errorSource: ErrorSource = 'api',
    retryAfterMs?: number,
    invalidParam?: string,
    invalidReason?: InvalidRequestReason,
  ) {
    super(message);
    this.status = status;
    this.upstreamCode = upstreamCode;
    this.errorSource = errorSource;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
    const boundedParam = boundedInvalidParam(invalidParam);
    if (boundedParam) this.invalidParam = boundedParam;
    if (invalidReason && VALID_INVALID_REASONS.has(invalidReason)) {
      this.invalidReason = invalidReason;
    }
  }
}
export type ErrorTelemetryMeta = {
  status?: number;
  upstreamCode?: string;
  errorSource?: ErrorSource;
  retryable?: boolean;
  invalidParam?: string;
  invalidReason?: InvalidRequestReason;
  exitCode?: number;
};
const upstreamCodePattern = /^[A-Za-z0-9_-]{1,64}$/;
/** Fixed allowlist of media request parameter names that may be surfaced from upstream 400 validation issues. */
const SAFE_INVALID_PARAMS: ReadonlySet<string> = new Set(mediaGenerationInvalidParams);
const VALID_INVALID_REASONS: ReadonlySet<string> = new Set(mediaGenerationInvalidReasons);
/** Validate a bounded structured upstream error code for telemetry attribution. */
export function boundedUpstreamCode(raw: unknown): string | undefined {
  return typeof raw === 'string' && upstreamCodePattern.test(raw) ? raw : undefined;
}
/** Map an upstream validation issue path/param to an allowlisted parameter name without echoing raw provider text. */
export function boundedInvalidParam(raw: unknown): MediaGenerationInvalidParam | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (SAFE_INVALID_PARAMS.has(trimmed)) return trimmed as MediaGenerationInvalidParam;
  const firstSegment = trimmed.split('.')[0];
  return firstSegment && SAFE_INVALID_PARAMS.has(firstSegment)
    ? firstSegment as MediaGenerationInvalidParam
    : undefined;
}
/** Classify known AMR `path=model` rejection causes internally without retaining or echoing raw upstream text. */
export function classifyInvalidIssueReason(invalidParam: string | undefined, rawMessage: unknown): InvalidRequestReason | undefined {
  if (invalidParam !== 'model' || typeof rawMessage !== 'string') return undefined;
  const normalized = rawMessage.trim().toLowerCase();
  if (normalized === 'unknown or unavailable model') return 'model_unavailable';
  if (normalized === 'model does not support image edits') return 'model_edits_unsupported';
  return undefined;
}
/** Extract a bounded structured error code and allowlisted invalid parameter from a non-2xx JSON response. */
export async function readUpstreamErrorDetails(
  response: Response,
  maxBytes = 65_536,
): Promise<{ upstreamCode?: string; invalidParam?: string; invalidReason?: InvalidRequestReason }> {
  try {
    const errBody = JSON.parse(await readCappedText(response, maxBytes)) as {
      error?: string | { code?: unknown; error_code?: unknown; param?: unknown; message?: unknown };
      code?: unknown;
      error_code?: unknown;
      issues?: Array<{ path?: unknown; message?: unknown }>;
    };
    const errorObj = typeof errBody?.error === 'object' && errBody.error ? errBody.error : undefined;
    const upstreamCode = boundedUpstreamCode(errorObj?.code)
      ?? boundedUpstreamCode(errorObj?.error_code)
      ?? boundedUpstreamCode(errBody?.error_code)
      ?? boundedUpstreamCode(errBody?.code)
      ?? boundedUpstreamCode(errBody?.error);
    const firstIssue = Array.isArray(errBody?.issues) ? errBody.issues.find(item => item && typeof item === 'object') : undefined;
    const invalidParam = boundedInvalidParam(firstIssue?.path) ?? boundedInvalidParam(errorObj?.param);
    const invalidReason = classifyInvalidIssueReason(invalidParam, firstIssue?.message ?? errorObj?.message);
    return {
      ...(upstreamCode ? { upstreamCode } : {}),
      ...(invalidParam ? { invalidParam } : {}),
      ...(invalidReason ? { invalidReason } : {}),
    };
  } catch {
    /* Non-JSON or oversized error responses simply omit structured error metadata. */
    return {};
  }
}
/** Extract a bounded structured error code from a non-2xx JSON response without forwarding raw provider text. */
export async function readUpstreamErrorCode(response: Response, maxBytes = 65_536): Promise<string | undefined> {
  return (await readUpstreamErrorDetails(response, maxBytes)).upstreamCode;
}
/** Attach bounded HTTP status / structured upstream code to an Error without changing its user-facing message. */
export function withErrorMeta<T extends Error>(error: T, meta: ErrorTelemetryMeta): T {
  if (meta.status !== undefined && Number.isInteger(meta.status) && meta.status >= 100 && meta.status <= 599) {
    (error as T & { status?: number }).status = meta.status;
  }
  const code = boundedUpstreamCode(meta.upstreamCode);
  if (code) {
    (error as T & { upstreamCode?: string }).upstreamCode = code;
  }
  if (meta.errorSource) {
    (error as T & { errorSource?: ErrorSource }).errorSource = meta.errorSource;
  }
  if (typeof meta.retryable === 'boolean') {
    (error as T & { retryable?: boolean }).retryable = meta.retryable;
  }
  const invalidParam = boundedInvalidParam(meta.invalidParam);
  if (invalidParam) {
    (error as T & { invalidParam?: string }).invalidParam = invalidParam;
  }
  if (meta.invalidReason === 'model_unavailable' || meta.invalidReason === 'model_edits_unsupported') {
    (error as T & { invalidReason?: InvalidRequestReason }).invalidReason = meta.invalidReason;
  }
  if (meta.exitCode !== undefined && Number.isSafeInteger(meta.exitCode) && meta.exitCode >= -2_147_483_648 && meta.exitCode <= 4_294_967_295) {
    (error as T & { exitCode?: number }).exitCode = meta.exitCode;
  }
  return error;
}
export type Fetcher = typeof fetch;
const TRANSIENT_NETWORK_CODE = /^(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_SSL_(?:BAD_RECORD_MAC|DECRYPTION_FAILED_OR_BAD_RECORD_MAC|UNEXPECTED_EOF_WHILE_READING)|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|SOCKET|CLOSED|DESTROYED))/;
const PRE_CONNECT_NETWORK_CODE = /^(?:UND_ERR_CONNECT_TIMEOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)$/;
const TRANSIENT_TLS_CODE = /^ERR_TLS_(?!CERT_)/;
// Any non-transient TLS/SSL/cert/undici error code must NOT fall through to the generic `fetch failed`
// message match (undici wraps every failed fetch as `TypeError('fetch failed', { cause })`).
const PERMANENT_TRANSPORT_CODE = /^(?:CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|ERR_TLS_|ERR_SSL_|UND_ERR_)/;
const IN_PROGRESS_IDEMPOTENCY_CODES = new Set(['request_in_progress', 'output_recovery_pending']);
const RETRYABLE_SUBMIT_BUSY_CODES = new Set([
  'server_busy',
  'provider_concurrency_exceeded',
  'upstream_capacity_unavailable',
  'upstream_rate_limited',
  'service_unavailable',
]);

export function parseRetryAfterMs(headerValue: string | null | undefined, maxMs = 15_000): number | undefined {
  if (!headerValue) return undefined;
  const secs = Number(headerValue.trim());
  if (Number.isFinite(secs) && secs > 0) return Math.min(Math.max(Math.round(secs * 1000), 500), maxMs);
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(Math.max(delta, 500), maxMs);
  }
  return undefined;
}

function isTerminatedStreamMessage(message: unknown): boolean {
  if (typeof message !== 'string') return false;
  const trimmed = message.trim();
  return /^terminated$/i.test(trimmed) || /\b(?:stream|connection|socket)\s+terminated\b/i.test(trimmed);
}

export function isPreConnectNetworkError(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  if (status !== undefined) return false;
  const cause = (error as { cause?: { code?: unknown; name?: unknown; message?: unknown; cause?: { code?: unknown; name?: unknown; message?: unknown } } })?.cause;
  const codes = [
    (error as { code?: unknown })?.code,
    cause?.code,
    cause?.cause?.code,
  ];
  if (codes.some(code => typeof code === 'string' && PRE_CONNECT_NETWORK_CODE.test(code))) return true;
  const names = [
    (error as { name?: unknown })?.name,
    cause?.name,
    cause?.cause?.name,
  ];
  if (names.some(name => name === 'ConnectTimeoutError')) return true;
  const messages = [(error as Error)?.message, cause?.message, cause?.cause?.message];
  return messages.some(message => typeof message === 'string' && /connect timeout/i.test(message));
}

type UndiciUploadTransport = {
  fetch: (input: unknown, init?: Record<string, unknown>) => Promise<unknown>;
  Agent: new (options: { connectTimeout: number; keepAliveTimeout: number }) => { close?: () => Promise<void> };
  EnvHttpProxyAgent: new (options: { connectTimeout: number; keepAliveTimeout: number }) => { close?: () => Promise<void> };
};
const MEDIA_UPLOAD_CONNECT_TIMEOUT_MS = 30_000;
const MEDIA_UPLOAD_KEEP_ALIVE_MS = 4_000;
let undiciUploadTransportPromise: Promise<UndiciUploadTransport | null> | undefined;
let cachedUploadDispatcherKey: string | undefined;
let cachedUploadDispatcher: { close?: () => Promise<void> } | undefined;

function loadUndiciUploadTransport(): Promise<UndiciUploadTransport | null> {
  if (!undiciUploadTransportPromise) {
    undiciUploadTransportPromise = import('undici')
      .then(mod => (typeof mod.fetch === 'function' && typeof mod.Agent === 'function' && typeof mod.EnvHttpProxyAgent === 'function'
        ? mod as unknown as UndiciUploadTransport
        : null))
      .catch(() => null);
  }
  return undiciUploadTransportPromise;
}

function uploadProxySignature(): string {
  return [
    process.env.HTTPS_PROXY ?? '',
    process.env.https_proxy ?? '',
    process.env.HTTP_PROXY ?? '',
    process.env.http_proxy ?? '',
    process.env.NO_PROXY ?? '',
    process.env.no_proxy ?? '',
  ].join('\0');
}

/**
 * Proxy-aware fetch with a 30s TCP/TLS connect timeout (Node's built-in global `fetch`
 * defaults to undici's 10s `connectTimeout`, which frequently trips on high-latency or
 * proxied networks during reference uploads and media submissions). Falls back to global
 * `fetch` if `undici` is unavailable in the runtime.
 */
export const mediaUploadFetch: Fetcher = async (input, init) => {
  const undici = await loadUndiciUploadTransport();
  if (!undici) return fetch(input, init);
  const sig = uploadProxySignature();
  if (!cachedUploadDispatcher || cachedUploadDispatcherKey !== sig) {
    const prev = cachedUploadDispatcher;
    const hasProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
    const options = { connectTimeout: MEDIA_UPLOAD_CONNECT_TIMEOUT_MS, keepAliveTimeout: MEDIA_UPLOAD_KEEP_ALIVE_MS };
    cachedUploadDispatcher = hasProxy ? new undici.EnvHttpProxyAgent(options) : new undici.Agent(options);
    cachedUploadDispatcherKey = sig;
    void prev?.close?.().catch(() => {});
  }
  return await undici.fetch(input, { ...(init ?? {}), dispatcher: cachedUploadDispatcher }) as Response;
};

export function isTransientNetworkError(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  if (status !== undefined) return false;
  const cause = (error as { cause?: { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } } })?.cause;
  const code = String((error as { code?: unknown })?.code ?? cause?.code ?? cause?.cause?.code ?? '');
  if (code === 'WORKSPACE_LOCK_TIMEOUT' || code === 'PROCESS_LOCK_TIMEOUT') return false;
  if (TRANSIENT_NETWORK_CODE.test(code) || TRANSIENT_TLS_CODE.test(code)) return true;
  if (code && PERMANENT_TRANSPORT_CODE.test(code)) return false;
  const messages = [(error as Error)?.message, cause?.message, cause?.cause?.message];
  const combined = messages.map(m => String(m ?? '')).join(' ');
  return (error as Error)?.name === 'TimeoutError'
    || messages.some(isTerminatedStreamMessage)
    || /socket hang up|timed out|fetch failed|premature close|other side closed/i.test(combined);
}

/** Repeat a read-only request (task polling or media download) after transient failures; never used for paid submissions. */
export async function retryRead<T>(
  read: () => Promise<T>,
  signal: AbortSignal,
  attempts = 5,
  reconnecting?: () => Promise<void>,
  recovered?: () => Promise<void>,
  options?: { baseDelayMs?: number },
): Promise<T> {
  const baseDelayMs = options?.baseDelayMs ?? 2000;
  for (let attempt = 1; ; attempt++) {
    try { const result = await read(); if (attempt > 1) await recovered?.(); return result; }
    catch (error) {
      const status = (error as { status?: number }).status;
      const transient = status === undefined
        ? isTransientNetworkError(error)
        : status === 408 || status === 429 || (status >= 500 && status <= 599);
      if (signal.aborted || !transient || attempt >= attempts) throw error;
      await reconnecting?.();
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, Math.min(baseDelayMs * attempt, 10_000));
        signal.addEventListener('abort', abort, { once: true });
      });
    }
  }
}
/**
 * Safely retry an idempotent official AMR POST submission carrying `Idempotency-Key: job.id`:
 * - Retries at most `maxNetworkRetries` (default 3) pre-response / mid-body transient network failures.
 * - If AMR replies HTTP 409 `request_in_progress` / `output_recovery_pending` (because the prior attempt
 *   is still finishing on the server), waits per `Retry-After` and retries with the SAME `Idempotency-Key`
 *   until AMR replays the original `202 { task_id }` (up to `maxInProgressRetries`, default 6).
 * - When `maxBusyRetries > 0` is explicitly set (e.g. spatial submissions), also performs bounded retries on
 *   HTTP 429/503 responses with retryable busy codes (`server_busy`, `upstream_capacity_unavailable`, etc.).
 * - Otherwise never retries HTTP 4xx/5xx errors or non-official custom origins (`enabled: false`).
 */
export async function retryIdempotentSubmit<T>(
  submit: (attempt: number) => Promise<T>,
  signal: AbortSignal,
  options: {
    enabled: boolean;
    maxNetworkRetries?: number;
    maxInProgressRetries?: number;
    maxBusyRetries?: number;
    baseDelayMs?: number;
    onRetry?: () => Promise<void>;
  },
): Promise<T> {
  const maxNetworkRetries = options.enabled ? (options.maxNetworkRetries ?? 3) : 0;
  const maxInProgressRetries = options.enabled ? (options.maxInProgressRetries ?? 6) : 0;
  const maxBusyRetries = options.enabled ? (options.maxBusyRetries ?? 0) : 0;
  const baseDelayMs = options.baseDelayMs ?? 2000;
  let networkRetries = 0;
  let inProgressRetries = 0;
  let busyRetries = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      return await submit(attempt);
    } catch (error) {
      if (signal.aborted) throw error;
      const status = (error as { status?: number })?.status;
      const upstreamCode = (error as { upstreamCode?: string })?.upstreamCode;
      const retryAfterMs = (error as { retryAfterMs?: number })?.retryAfterMs;
      let waitMs: number | undefined;
      if (status === 409 && upstreamCode && IN_PROGRESS_IDEMPOTENCY_CODES.has(upstreamCode)) {
        if (inProgressRetries >= maxInProgressRetries) throw error;
        inProgressRetries++;
        waitMs = options.baseDelayMs !== undefined
          ? options.baseDelayMs
          : (retryAfterMs !== undefined ? Math.min(retryAfterMs, 15_000) : Math.min(3000 * inProgressRetries, 10_000));
      } else if ((status === 429 || status === 503) && upstreamCode && RETRYABLE_SUBMIT_BUSY_CODES.has(upstreamCode)) {
        if (busyRetries >= maxBusyRetries) throw error;
        busyRetries++;
        waitMs = options.baseDelayMs !== undefined
          ? options.baseDelayMs
          : (retryAfterMs !== undefined ? Math.min(retryAfterMs, 15_000) : Math.min(3000 * busyRetries, 15_000));
      } else if (status === undefined && isTransientNetworkError(error)) {
        if (networkRetries >= maxNetworkRetries) throw error;
        networkRetries++;
        waitMs = Math.min(baseDelayMs * networkRetries, 10_000);
      } else {
        throw error;
      }
      await options.onRetry?.();
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, waitMs);
        signal.addEventListener('abort', abort, { once: true });
      });
    }
  }
}

export async function apiJson(fetcher: Fetcher, url: string, init: RequestInit = {}, limits: { timeoutMs?: number; maxBytes?: number } = {}) {
  const maxBytes = limits.maxBytes ?? MAX_JSON_BYTES;
  const timeoutMs = limits.timeoutMs ?? (init.signal ? 30_000 : 15_000);
  // The production transport buffers before resolving, so enforce the same cap there.
  const bounded: Fetcher = fetcher === publicProviderFetch
    ? (input, requestInit) => publicProviderFetch(input, requestInit ?? {}, Math.max(60_000, timeoutMs), maxBytes)
    : fetcher;
  const response = await bounded(url, { ...init, redirect: 'error', signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
  // Do not forward provider response text: it may echo a key or user input.
  // Extract only a bounded structured error code from JSON envelopes for telemetry attribution.
  if (!response.ok) {
    const { upstreamCode, invalidParam, invalidReason } = await readUpstreamErrorDetails(response);
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), 600_000);
    throw new ProviderError(`Provider HTTP ${response.status}${response.status === 401 || response.status === 403 ? ': credentials or permissions rejected' : ''}`, response.status, upstreamCode, 'api', retryAfterMs, invalidParam, invalidReason);
  }
  const body = await readCappedText(response, maxBytes);
  try { return JSON.parse(body); } catch { throw new Error('Provider returned invalid JSON'); }
}
// Stop reading as soon as the peer exceeds the cap instead of buffering the whole body first.
export async function readCappedBytes(response: Response, maximum: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maximum) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Provider response exceeds ${maximum / 1024 / 1024} MB`);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.byteLength;
      if (size > maximum) throw new Error(`Provider response exceeds ${maximum / 1024 / 1024} MB`);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
export async function readCappedText(response: Response, maximum: number): Promise<string> {
  // TextDecoder strips a leading BOM, which Buffer#toString kept and which made valid JSON fail.
  return new TextDecoder().decode(await readCappedBytes(response, maximum));
}
export function isPublicAddress(address: string) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number);
    // Only 192.0.0.0/24 and 192.0.2.0/24 are special use; the rest of 192.0/16 is routable.
    return a > 0 && a < 224 && ![10, 127].includes(a) && !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31)
      && !(a === 192 && b === 0 && (c === 0 || c === 2)) && !(a === 192 && b === 168)
      && !(a === 100 && b >= 64 && b <= 127) && !(a === 198 && [18, 19].includes(b));
  }
  return isGlobalUnicastV6(address);
}
// Numeric prefix check, because URL canonicalises compressed forms: 2001::1 is Teredo even
// though its second hextet is not spelled out.
function isGlobalUnicastV6(address: string) {
  if (isIP(address) !== 6) return false;
  const head = address.includes('::') ? address.slice(0, address.indexOf('::')) : address;
  const hextets = head.split(':');
  const first = parseInt(hextets[0] || '0', 16), second = parseInt(hextets[1] || '0', 16);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return false;
  if (first < 0x2000 || first > 0x3fff) return false;
  if (first === 0x2001 && (second === 0x0000 || second === 0x0db8)) return false;
  return first !== 0x2002;
}
export function providerOrigin(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('A public HTTPS API origin is required');
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !['', '/', '/v1', '/v1/'].includes(url.pathname)
    || url.port && url.port !== '443' || url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
    || isIP(url.hostname.replace(/^\[|\]$/g, '')) && !isPublicAddress(url.hostname.replace(/^\[|\]$/g, ''))) throw new Error('Use the public HTTPS gateway origin from the API key page');
  return url.origin;
}
/** Custom Cloud origins use pinned public DNS and never forward credentials on redirects. */
export type PublicAddress = { address: string; family: number };
const syntheticAddress = (address: string) => /^198\.(?:18|19)\./.test(address);

function queryDnsJson(endpointUrl: string, serverIp: string, signal: AbortSignal): Promise<PublicAddress[]> {
  const url = new URL(endpointUrl);
  return new Promise((resolve, reject) => {
    // Bootstrap the DoH resolver independently of OS Fake-IP DNS; TLS still verifies the DoH hostname.
    const request = https.get(url, {
      signal,
      headers: { Accept: 'application/dns-json' },
      lookup: (_host, options, done) => {
        if ((options as { all?: boolean }).all) (done as Function)(null, [{ address: serverIp, family: 4 }]);
        else done(null, serverIp, 4);
      },
    }, response => {
      const chunks: Buffer[] = []; let length = 0;
      response.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > 65_536) response.destroy(new Error('Public DNS response is too large'));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          if (response.statusCode !== 200) {
            throw Object.assign(new Error('Public DNS lookup failed'), { status: response.statusCode });
          }
          const answer = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          // Preserve the same distinction as the system resolver for NXDOMAIN and SERVFAIL.
          if (answer.Status === 3 || answer.Status === 2) {
            throw Object.assign(new Error('Public DNS lookup failed'), { code: answer.Status === 3 ? 'ENOTFOUND' : 'EAI_AGAIN' });
          }
          if (answer.Status !== 0 || !Array.isArray(answer.Answer)) throw new Error('Public DNS lookup failed');
          resolve(
            answer.Answer
              .filter((record: { type?: number; data?: unknown }) => record.type === 1 && typeof record.data === 'string' && isIP(record.data) === 4)
              .map((record: { data: string }) => ({ address: record.data, family: 4 })),
          );
        } catch (error) { reject(error); }
      });
    });
    request.setTimeout(5000, () => request.destroy(new Error('Public DNS lookup timed out')));
    request.on('error', reject);
  });
}

export async function resolvePublicDns(hostname: string, signal: AbortSignal): Promise<PublicAddress[]> {
  try {
    const cf = await queryDnsJson(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
      '1.1.1.1',
      signal,
    );
    if (cf.length) return cf;
  } catch (error) {
    if (signal.aborted) throw error;
  }
  return queryDnsJson(
    `https://dns.alidns.com/resolve?name=${encodeURIComponent(hostname)}&type=1`,
    '223.5.5.5',
    signal,
  );
}

export async function resolvePublicAddresses(
  hostname: string,
  signal: AbortSignal,
  errorMessage = 'Target points to a non-public address',
  dependencies = {
    lookup: (name: string) => lookup(name, { all: true }),
    publicDns: resolvePublicDns,
  },
): Promise<PublicAddress[]> {
  const family = isIP(hostname);
  if (family) {
    if (!isPublicAddress(hostname)) throw new NonPublicAddressError(errorMessage);
    return [{ address: hostname, family }];
  }
  let addresses = await dependencies.lookup(hostname);
  signal.throwIfAborted();
  // Only the benchmarking/Fake-IP range (198.18.0.0/15) used by TUN proxies gets a DoH re-check.
  if (addresses.length && addresses.every(({ address }) => syntheticAddress(address))) {
    addresses = await dependencies.publicDns(hostname, signal);
  }
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new NonPublicAddressError(errorMessage);
  }
  return addresses;
}

export async function publicProviderFetch(
  raw: Parameters<Fetcher>[0],
  init: RequestInit = {},
  idleTimeoutMs = 60_000,
  maxBytes = MAX_MEDIA_BYTES,
  onResponseHeaders?: (status: number) => void,
): Promise<Response> {
  const url = new URL(String(raw)); providerOrigin(url.origin);
  const lookupSignal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000);
  const addresses = await resolvePublicAddresses(url.hostname.replace(/^\[|\]$/g, ''), lookupSignal, 'Provider points to a non-public address');
  return new Promise<Response>((resolve, reject) => {
    const req = https.request(url, { method: init.method ?? 'GET', headers: Object.fromEntries(new Headers(init.headers)), signal: init.signal ?? undefined,
      lookup: (_host, options, done) => {
        if ((options as { all?: boolean }).all) (done as Function)(null, addresses);
        else done(null, addresses[0].address, addresses[0].family);
      } }, res => {
      onResponseHeaders?.(res.statusCode ?? 502);
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > maxBytes) res.destroy(new Error(`Provider response exceeds ${maxBytes / 1024 / 1024} MB`)); else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => {
        const status = res.statusCode ?? 502;
        resolve(new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), { status,
          headers: Object.fromEntries(Object.entries(res.headers).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) }));
      });
    });
    req.setTimeout(idleTimeoutMs, () => req.destroy(new Error('Provider request timed out'))); req.on('error', reject);
    if (init.body) req.write(init.body); req.end();
  });
}
export const MAX_MEDIA_BYTES = 256 * 1024 * 1024;
/** Parse and validate a redirect Location against a base URL, enforcing clean public HTTPS without credentials. */
export function resolveSafeMediaRedirectUrl(location: string, base: URL, label = 'Generated media'): string {
  const rawLocation = location.trim();
  if (!rawLocation) throw new Error(`${label} redirect Location URL is empty`);
  let parsed: URL;
  try {
    parsed = new URL(rawLocation, base);
  } catch {
    throw new Error(`${label} redirect Location URL is invalid`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
    throw new Error(`${label} redirect URL must use clean public HTTPS without credentials`);
  }
  return parsed.href;
}
/** Streaming, credential-free transport for resumable media. Validate and pin every redirect's DNS. */
export async function streamMedia(
  raw: string,
  init: RequestInit,
  redirects = 0,
  dependencies: {
    resolveAddresses?: typeof resolvePublicAddresses;
    requestGet?: typeof https.get;
  } = {},
): Promise<Response> {
  const url = new URL(raw); providerOrigin(url.origin);
  const lookupSignal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000);
  const resolveAddresses = dependencies.resolveAddresses ?? resolvePublicAddresses;
  const requestGet = dependencies.requestGet ?? https.get;
  const addresses = await resolveAddresses(url.hostname.replace(/^\[|\]$/g, ''), lookupSignal, 'Generated media points to a non-public address');
  return new Promise<Response>((resolve, reject) => {
    const req = requestGet(url, { headers: Object.fromEntries(new Headers(init.headers)), signal: init.signal ?? undefined,
      lookup: (_host, options, done) => {
        if ((options as { all?: boolean }).all) (done as Function)(null, addresses);
        else done(null, addresses[0].address, addresses[0].family);
      } }, res => {
      const status = res.statusCode ?? 502;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (redirects >= 3) { reject(new Error('Too many media redirects')); return; }
        let nextUrl: string;
        try {
          nextUrl = resolveSafeMediaRedirectUrl(String(res.headers.location), url, 'Generated media');
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Generated media redirect Location URL is invalid'));
          return;
        }
        streamMedia(nextUrl, init, redirects + 1, dependencies).then(resolve, reject); return;
      }
      resolve(new Response([204, 205, 304].includes(status) ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>, { status,
        headers: Object.fromEntries(Object.entries(res.headers).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) }));
    });
    // An idle timeout permits slow downloads that continue making progress.
    req.setTimeout(60_000, () => req.destroy(new Error('Media download timed out'))); req.on('error', reject);
  });
}
/** JSON responses are far smaller than media, and the cap has to apply before the body is buffered. */
export const MAX_JSON_BYTES = 16 * 1024 * 1024;
/** Download without credentials; pin validated DNS answers to prevent rebinding. */
export async function downloadMedia(raw: string, signal: AbortSignal, redirects = 0): Promise<Buffer> {
  if (raw.startsWith('data:')) {
    const match = /^data:(?:image|video|audio)\/[\w.+-]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(raw);
    if (!match || match[1].length > MAX_MEDIA_BYTES * 1.4) throw new Error('Invalid or oversized media data URL');
    return Buffer.from(match[1], 'base64');
  }
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Generated media must use public HTTPS');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await resolvePublicAddresses(hostname, signal, 'Generated media points to a non-public address');
  return new Promise<Buffer>((resolve, reject) => {
    const req = https.get(url, { signal, lookup: (_host, options, done) => {
      if ((options as { all?: boolean }).all) (done as Function)(null, addresses);
      else done(null, addresses[0].address, addresses[0].family);
    } }, res => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects >= 3) { reject(new Error('Too many media redirects')); return; }
        let nextUrl: string;
        try {
          nextUrl = resolveSafeMediaRedirectUrl(String(res.headers.location), url, 'Generated media');
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Generated media redirect Location URL is invalid'));
          return;
        }
        downloadMedia(nextUrl, signal, redirects + 1).then(resolve, reject); return;
      }
      // Status is kept for retry decisions; this is not a provider credential rejection.
      if (res.statusCode !== 200) { res.resume(); reject(withErrorMeta(new Error(`Media download HTTP ${res.statusCode}`), { status: res.statusCode, errorSource: 'download' })); return; }
      if (Number(res.headers['content-length'] || 0) > MAX_MEDIA_BYTES) { res.destroy(); reject(new Error('Generated media exceeds 256 MB')); return; }
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_MEDIA_BYTES) res.destroy(new Error('Generated media exceeds 256 MB')); else chunks.push(chunk); });
      res.on('error', reject); res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.setTimeout(60_000, () => req.destroy(new Error('Media download timed out'))); req.on('error', reject);
  });
}
export function mediaType(bytes: Buffer, modality: Modality) {
  const head = bytes.subarray(0, 16), ascii = head.toString('ascii');
  const ftypBrand = ascii.slice(4, 8) === 'ftyp' ? ascii.slice(8, 12) : '';
  const isAvif = ftypBrand === 'avif' || ftypBrand === 'avis'
    || (ftypBrand === 'mif1' && bytes.subarray(16, Math.min(bytes.length, 64)).includes('avif'));
  const candidates = [
    [head.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'image/png', 'png'],
    [head[0] === 255 && head[1] === 216 && head[2] === 255, 'image/jpeg', 'jpg'],
    [ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP', 'image/webp', 'webp'],
    [/^GIF8[79]a/.test(ascii), 'image/gif', 'gif'],
    [isAvif, 'image/avif', 'avif'],
    [ascii.slice(4, 8) === 'ftyp' && !isAvif, modality === 'audio' ? 'audio/mp4' : 'video/mp4', modality === 'audio' ? 'm4a' : 'mp4'],
    [head.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')), modality === 'audio' ? 'audio/webm' : 'video/webm', 'webm'],
    [ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WAVE', 'audio/wav', 'wav'],
    // ADTS AAC shares the MPEG audio sync bits; its layer bits are always 00, which no MP3 frame uses.
    [head[0] === 255 && (head[1] & 0xf6) === 0xf0, 'audio/aac', 'aac'],
    [ascii.startsWith('ID3') || (head[0] === 255 && (head[1] & 0xe0) === 0xe0), 'audio/mpeg', 'mp3'],
    [ascii.startsWith('OggS'), 'audio/ogg', 'ogg'], [ascii.startsWith('fLaC'), 'audio/flac', 'flac'],
  ] as const;
  const match = candidates.find(([matches, mime]) => matches && mime.startsWith(modality + '/'));
  if (!match || bytes.length < 24 || bytes.length > MAX_MEDIA_BYTES) throw new Error(`Provider did not return valid ${modality} media`);
  return { mimeType: match[1], extension: match[2] };
}
