import { amrHeaders } from './amr-request.ts';
import { contentPolicyCategory } from '../../../../packages/opentv-shared/content-policy.ts';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { extractRequiredUsdFromError } from '../../../../packages/opentv-contracts/quote-usd.ts';
import { safeRechargeUrl, type LinkBilling } from '../../../../packages/opentv-shared/link-billing.ts';
import { readErrorBody } from './error-body.ts';

const catalog = z.object({
  data: z.array(z.object({
    id: z.string().min(1),
    name: z.string().optional(),
    context_length: z.number().int().positive().optional().catch(undefined),
    max_completion_tokens: z.number().int().positive().optional().catch(undefined),
    supports_reasoning: z.boolean().optional().catch(undefined),
    architecture: z.object({
      input_modalities: z.array(z.string()).optional().catch(undefined),
      output_modalities: z.array(z.string()).optional().catch(undefined),
    }).optional().catch(undefined),
    default: z.boolean().optional().catch(undefined),
    enabled: z.boolean().optional().catch(undefined),
    available: z.boolean().optional().catch(undefined),
    status: z.string().optional().catch(undefined),
    disabled_reason: z.string().optional().catch(undefined),
    unavailable_reason: z.string().optional().catch(undefined),
  })),
});

export type LinkCatalogEntry = z.infer<typeof catalog>['data'][number];

const UNAVAILABLE_MODEL_STATUSES = new Set([
  'disabled',
  'unavailable',
  'inactive',
  'locked',
  'restricted',
  'deprecated',
  'not_entitled',
  'plan_required',
]);

export function parseUpstreamAvailability(row: Record<string, unknown>): {
  available: boolean;
  disabledReason?: string;
} {
  const status = typeof row.status === 'string' ? row.status.trim().toLowerCase() : '';
  const available =
    row.enabled !== false &&
    row.available !== false &&
    (!status || !UNAVAILABLE_MODEL_STATUSES.has(status));

  if (available) {
    return { available: true };
  }

  const rawReason =
    (typeof row.disabled_reason === 'string' && row.disabled_reason.trim()) ||
    (typeof row.unavailable_reason === 'string' && row.unavailable_reason.trim()) ||
    (typeof row.disabledReason === 'string' && row.disabledReason.trim()) ||
    undefined;

  return {
    available: false,
    ...(rawReason ? { disabledReason: rawReason.slice(0, 160) } : {}),
  };
}

export function isLinkTextOutputModel(item: {
  architecture?: { output_modalities?: string[] };
}): boolean {
  const out = item.architecture?.output_modalities;
  if (!Array.isArray(out) || out.length === 0) return true;
  return out.some((m) => typeof m === 'string' && m.trim().toLowerCase() === 'text');
}

export function linkRoot(baseUrl: string): string {
  const url = new URL(baseUrl);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) throw new Error('Invalid Link URL');
  return url.href.replace(/\/+$/, '').replace(/\/v1$/, '');
}

const billingCode = z.enum(['insufficient_balance', 'tier_limit_exceeded']);
const resetTime = z.string().max(40).datetime({ offset: true })
  .refine(value => Number.isFinite(Date.parse(value))).optional().catch(undefined);

export const storedLinkBilling = z.object({
  code: billingCode,
  resetAt: resetTime,
  rechargeUrl: z.unknown().optional().transform(value => safeRechargeUrl(value)),
  requiredUsd: z.number().finite().positive().optional().catch(undefined),
});

const linkFailure = z.object({
  error: z.object({
    code: billingCode.optional().catch(undefined),
    details: z.object({
      reset_at: resetTime,
      recharge_url: z.unknown().optional(),
    }).optional().catch(undefined),
  }),
});

const messages: Record<number, string> = {
  401: 'Sign in to OpenDesign again. 请重新登录 OpenDesign。',
  402: 'Insufficient balance or plan allowance. Top up or upgrade your plan. 余额或套餐额度不足，请充值或升级套餐。',
  429: 'Rate limit reached. Try again later. 请求过于频繁，请稍后重试。',
  503: 'Service unavailable. Try again later. 服务暂不可用，请稍后重试。',
};

export class LinkError extends Error {
  readonly policyCategory?: string;
  readonly status?: number;
  readonly requiredUsd?: number;
  readonly billing?: LinkBilling;

  constructor(status?: number, body?: unknown) {
    const failure = linkFailure.safeParse(body).data?.error;
    const code = failure?.code ?? (status === 402 ? 'insufficient_balance' : undefined);
    const message = code === 'tier_limit_exceeded'
      ? 'Plan limit reached. Upgrade your plan or retry later. 已达到套餐限额，请升级套餐或稍后重试。'
      : messages[code === 'insufficient_balance' ? 402 : status ?? 0] ?? 'Request failed. Please retry. 请求失败，请重试。';
    super(`OpenDesign Link${status ? ' HTTP ' + status : ''}: ${message}`);
    this.status = status;
    const root = body as { code?: unknown; message?: unknown; error?: string | {
      code?: unknown; type?: unknown; message?: unknown;
    } } | undefined;
    const detail = root?.error;
    const fields = typeof detail === 'string' ? [detail] : [detail?.code, detail?.type, detail?.message];
    this.policyCategory = contentPolicyCategory([...fields, root?.code, root?.message].filter(v => typeof v === 'string').join(' '));
    const payloadRecord = body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
    const rawMsg = typeof detail === 'string'
      ? detail
      : typeof detail?.message === 'string'
        ? detail.message
        : typeof root?.message === 'string'
          ? root.message
          : '';
    const requiredUsd = code === 'insufficient_balance'
      ? extractRequiredUsdFromError(rawMsg, payloadRecord)
      : undefined;
    this.requiredUsd = requiredUsd;
    if (code) {
      this.billing = {
        code,
        resetAt: failure?.details?.reset_at,
        rechargeUrl: safeRechargeUrl(failure?.details?.recharge_url),
        ...(requiredUsd !== undefined ? { requiredUsd } : {}),
      };
    }
  }
}

export function createLinkCatalog() {
  let cache: { key: string; expires: number; data: z.infer<typeof catalog>['data'] } | undefined;
  return async (
    baseUrl: string,
    apiKey: string,
    options: { refresh?: boolean; signal?: AbortSignal; workspaceId?: string } = {},
  ) => {
    const { refresh, signal } = options;
    const workspaceId = options.workspaceId?.trim() || undefined;
    signal?.throwIfAborted();
    const linkBaseUrl = linkRoot(baseUrl);
    const key = createHash('sha256')
      .update(JSON.stringify([linkBaseUrl, apiKey, workspaceId ?? '']))
      .digest('hex');
    if (refresh || cache?.key !== key || cache.expires <= Date.now()) {
      const timeout = AbortSignal.timeout(10_000);
      const response = await amrFetch(linkBaseUrl + '/v1/models', {
        headers: {
          Authorization: 'Bearer ' + apiKey,
          ...(workspaceId ? { 'x-vela-workspace-id': workspaceId } : {}),
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: 'error',
      });
      if (!response.ok) throw new LinkError(response.status, await readErrorBody(response));
      const { data } = catalog.parse(await response.json());
      cache = { key, expires: Date.now() + 60_000, data };
    }
    return { linkBaseUrl, data: cache.data };
  };
}

// Only account-provider call sites may use this transport. Fetch otherwise forwards
// custom headers to the next origin, including signed media storage URLs.
export async function amrFetch(target: string, init: RequestInit) {
  const identity = amrHeaders(target);
  let request = init;
  if (identity.traceparent) {
    const headers = new Headers(init.headers);
    for (const [key, value] of Object.entries(identity)) headers.set(key, value);
    request = { ...init, headers, redirect: init.redirect === 'error' ? 'error' : 'manual' };
  }
  for (let hops = 0; ; hops++) {
    const response = await fetch(target, request);
    if (request.redirect !== 'manual' || ![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    await response.body?.cancel();
    if (hops >= 20) throw new Error('Too many gateway redirects');
    const next = new URL(location, target);
    if (next.protocol !== 'https:' && next.protocol !== 'http:') throw new Error('Unexpected gateway redirect protocol');
    if (response.status === 303 || (response.status <= 302 && request.method === 'POST')) {
      const headers = new Headers(request.headers);
      headers.delete('content-type');
      request = { ...request, headers, method: 'GET', body: undefined };
    }
    if (next.origin !== new URL(target).origin) {
      if (request.body) throw new Error('Unexpected gateway submission redirect');
      request = { signal: init.signal };
    }
    target = next.href;
  }
}
