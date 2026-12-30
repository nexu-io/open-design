import { testEndpoints } from './test-endpoints.ts';
import { API_ENDPOINTS, API_ENV, endpoints, isOpenDesignWebUrl } from './api-environment.ts';

export interface LinkBilling {
  code: 'insufficient_balance' | 'tier_limit_exceeded';
  resetAt?: string;
  rechargeUrl: string;
  requiredUsd?: number;
}

export type AmrProfileName = 'prod' | 'test' | 'feature-test';

export interface AmrProfileEndpoints {
  profileName: AmrProfileName;
  apiUrl: string;
  linkUrl: string;
  loginUrl: string;
}

export const AMR_PROFILE_ENDPOINTS: Record<AmrProfileName, AmrProfileEndpoints> = {
  prod: {
    profileName: 'prod',
    apiUrl: API_ENDPOINTS.prod.api,
    linkUrl: API_ENDPOINTS.prod.link,
    loginUrl: API_ENDPOINTS.prod.web + '/cloud/login',
  },
  test: {
    profileName: 'test',
    apiUrl: API_ENDPOINTS.test.api,
    linkUrl: API_ENDPOINTS.test.link,
    loginUrl: API_ENDPOINTS.test.web + '/cloud/login',
  },
  'feature-test': {
    profileName: 'feature-test',
    apiUrl: testEndpoints.featureApi,
    linkUrl: testEndpoints.featureLink,
    loginUrl: testEndpoints.featureWeb + '/login',
  },
};

export function parseAmrProfileName(raw?: string): AmrProfileName {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (normalized === 'test') return 'test';
  if (normalized === 'feature-test') return 'feature-test';
  return 'prod';
}

export function safeRechargeUrl(value: unknown, fallback = endpoints.go + '/'): string {
  if (typeof value !== 'string' || value.length > 2048) return fallback;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return fallback;
    if (isOpenDesignWebUrl(url)) return url.href;
  } catch {
    // fail-open: missing or malformed destinations use the public plans page.
  }
  return fallback;
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export function isTrustedStripeCheckoutUrl(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 4096 ||
    value !== value.trim() ||
    CONTROL_CHAR_RE.test(value)
  ) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'checkout.stripe.com' && !url.port && !url.username && !url.password;
  } catch {
    // fail-open: reject malformed or unparseable Stripe checkout URLs.
    return false;
  }
}

// Authentication intents must not carry marketing parameters or a desktop credential.
export function rechargeIntentUrl(intentId: string, loginBaseUrl?: string): string {
  const expected = AMR_PROFILE_ENDPOINTS[API_ENV].loginUrl;
  if (loginBaseUrl !== undefined && loginBaseUrl !== expected) {
    throw new Error('Recharge login environment mismatch');
  }
  const url = new URL(expected);
  url.searchParams.set('intentId', intentId);
  return url.href;
}
