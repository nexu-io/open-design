import { setTimeout as wait } from 'node:timers/promises';
import type { SeoReservation } from './seo-quota.ts';

export type HtmlSeoLlmConfig = {
  enabled?: boolean;
  reserve?: SeoReservation;
  pause?: (ms: number) => Promise<void>;
  beforeRequest?: (retry: boolean) => Promise<boolean>;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  providerId?: string;
  allowFallback?: boolean;
  fallbackModel?: string;
  fallbackProviderId?: string;
  format?: 'json_schema' | 'json_object' | 'off';
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  delay?: (ms: number) => Promise<void>;
};

type Failure = 'authorization' | 'budget' | 'rate_limit' | 'request' | 'upstream' |
  'network' | 'timeout' | 'invalid_output' | 'truncated' | 'quota_unavailable' | 'model_unavailable' | 'request_too_large';

type Reply = { value: unknown; model: string } | { failure: Failure } | null;

export function warnSeo(reason: Failure | 'background' | 'partial_output' | 'reduced_format') {
  console.warn('HTML SEO enrichment', { reason });
}

function failure(reason: Failure) {
  warnSeo(reason);
  return { failure: reason };
}

async function pause(config: HtmlSeoLlmConfig, reason: 'authorization' | 'budget', reset?: unknown) {
  const until = typeof reset === 'string' ? Date.parse(reset) : NaN;
  const ms = until > Date.now() ? until - Date.now() : 300_000;
  try {
    await config.pause?.(Math.max(1, ms));
  } catch {
    warnSeo('quota_unavailable');
  }
  return failure(reason);
}

const MAX_REQUEST_BYTES = 24 * 1024;

function fitRequest(excerpt: string, serialize: (text: string) => string): string | null {
  const full = serialize(excerpt);
  if (Buffer.byteLength(full) <= MAX_REQUEST_BYTES) return full;
  const empty = serialize('');
  if (Buffer.byteLength(empty) > MAX_REQUEST_BYTES) return null;

  // Measure both JSON layers after escaping and cut only at code point boundaries.
  const chars = Array.from(excerpt);
  let low = 0;
  let high = chars.length;
  let best = empty;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = serialize(chars.slice(0, mid).join(''));
    if (Buffer.byteLength(candidate) <= MAX_REQUEST_BYTES) {
      low = mid;
      best = candidate;
    } else {
      high = mid;
    }
  }
  return best;
}

export async function requestSeoDraft(
  config: HtmlSeoLlmConfig, system: string, user: { textExcerpt: string }, schema: object,
): Promise<Reply> {
  const baseUrl = config.baseUrl?.trim().replace(/\/+$/, '');
  const apiKey = config.apiKey?.trim();
  const primary = config.model?.trim();
  if (!config.enabled || !baseUrl || !apiKey || !primary || !URL.canParse(baseUrl)) return null;
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || !url.pathname.endsWith('/internal/v1')) return null;

  const format = config.format ?? 'json_schema';
  const responseFormat = format === 'json_schema'
    ? { type: format, json_schema: { name: 'seo_draft', strict: true, schema } }
    : format === 'json_object' ? { type: format } : undefined;
  const fallback = config.allowFallback ? config.fallbackModel?.trim() : undefined;
  let model = primary;
  let provider = config.providerId?.trim();
  const delay = config.delay ?? wait;
  for (let attempt = 0; attempt < 2; attempt++) {
    const requestBody = fitRequest(user.textExcerpt, textExcerpt => JSON.stringify({
      model, provider_id: provider || undefined, response_format: responseFormat, max_tokens: 4096,
      reasoning_effort: 'none',
      temperature: 0,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify({ ...user, textExcerpt }) },
      ],
    }));
    if (!requestBody) return failure('request_too_large');
    try {
      if (config.beforeRequest && !await config.beforeRequest(attempt > 0)) return null;
    } catch {
      return failure('quota_unavailable');
    }
    if (format !== 'json_schema') warnSeo('reduced_format');
    let reason: Failure;
    try {
      const res = await (config.fetchImpl ?? fetch)(baseUrl + '/chat/completions', {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
        body: requestBody,
        signal: AbortSignal.timeout(config.timeoutMs ?? 25_000),
      });
      if (res.ok) {
        const body = await res.json();
        const choice = body?.choices?.[0];
        if (choice?.finish_reason === 'length') return failure('truncated');
        const raw = choice?.message?.content;
        if (typeof raw !== 'string' || !raw.trim()) return failure('invalid_output');
        return { value: JSON.parse(raw), model };
      }
      const error = (await res.json().catch(() => { warnSeo('invalid_output'); return null; }))?.error;
      const code = error?.code;
      if (res.status === 401 || res.status === 403) return pause(config, 'authorization');
      if (res.status === 402) return pause(config, 'budget', error?.details?.reset_at);
      if (res.status === 429) {
        if (attempt) return failure('rate_limit');
        if (code === 'rate_limit_exceeded' || res.headers.has('Retry-After')) {
          const seconds = Number(res.headers.get('Retry-After') ?? 1);
          if (!Number.isFinite(seconds) || seconds > 60) return failure('rate_limit');
          await delay(Math.max(1, seconds) * 1000);
          continue;
        }
        await delay(1000);
        reason = 'rate_limit';
      } else if (res.status === 404 && code === 'model_not_found') {
        reason = 'model_unavailable';
      } else if (res.status >= 500) {
        reason = 'upstream';
      } else {
        return failure('request');
      }
    } catch (err) {
      if (err instanceof SyntaxError) return failure('invalid_output');
      reason = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network';
    }
    if (attempt || !fallback) return failure(reason);
    warnSeo(reason);
    model = fallback;
    provider = config.fallbackProviderId?.trim();
  }
  return failure('upstream');
}
