import { isAllowedOAuthNativeAppScheme } from './oauth21.ts';
import type { Context } from 'hono';
import { sha256Hex, timingSafeStringEqual, type AuthKeyValueCache } from './store.ts';

// Browsers can enforce form-action on the redirect after a same-origin POST.
function consentFormAction(redirectUri: string): string {
  const url = new URL(redirectUri);
  // Native origins are opaque. Emit only this callback's syntax-checked scheme.
  if (isAllowedOAuthNativeAppScheme(url.protocol)) return url.protocol;
  // URL permits CSP delimiters and wildcards in hosts. Fail closed for those.
  if ((url.protocol === 'https:' || url.protocol === 'http:') &&
      (/^[a-z0-9.-]+$/.test(url.hostname) || url.hostname === '[::1]')) {
    return url.origin;
  }
  return '';
}

export interface ValidatedAuthorizeConsentInput {
  readonly client: { readonly clientId: string };
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scope: string;
  readonly state?: string | null;
  readonly resource?: string | null;
}

export function computeOAuthConsentRequestDigest(input: ValidatedAuthorizeConsentInput): string {
  return sha256Hex(
    JSON.stringify({
      clientId: input.client.clientId,
      redirectUri: input.redirectUri,
      responseType: 'code',
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: 'S256',
      scope: input.scope,
      state: input.state ?? '',
      resource: input.resource ?? '',
    }),
  );
}

export function applyOAuthConsentSecurityHeaders(c: Context, validated: ValidatedAuthorizeConsentInput): void {
  c.header('X-Frame-Options', 'DENY');
  const action = consentFormAction(validated.redirectUri);
  c.header('Content-Security-Policy', [
    "default-src 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "font-src 'self'",
    action ? `form-action 'self' ${action}` : "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; '));
  // Disable Cloudflare email obfuscation / HTML transforms on CSP-locked consent pages (OPEND-8206).
  c.header('Cache-Control', 'no-store, no-transform');
  // no-referrer can turn the native form POST Origin into null.
  c.header('Referrer-Policy', 'same-origin');
}

export function applyOAuthRedirectSecurityHeaders(c: Context): void {
  // Disable Cloudflare email obfuscation / HTML transforms on CSP-locked consent pages (OPEND-8206).
  c.header('Cache-Control', 'no-store, no-transform');
  c.header('Referrer-Policy', 'no-referrer');
}

export async function storeOAuthConsentToken(
  cache: AuthKeyValueCache,
  consentToken: string,
  userId: string,
  workspaceId: string,
  validated: ValidatedAuthorizeConsentInput,
  ttlSec: number,
): Promise<void> {
  const requestDigest = computeOAuthConsentRequestDigest(validated);
  await cache.set(
    `om:oauth:consent:${sha256Hex(consentToken)}`,
    JSON.stringify({ userId, workspaceId, clientId: validated.client.clientId, requestDigest }),
    ttlSec,
  );
}

export async function verifyAndConsumeOAuthConsentToken(
  cache: AuthKeyValueCache,
  consentToken: string | undefined,
  userId: string,
  validated: ValidatedAuthorizeConsentInput,
): Promise<{ status: 400 | 403; error: string; description: string } | null> {
  if (!consentToken) {
    return { status: 400, error: 'invalid_request', description: 'Missing consent_token' };
  }
  const key = `om:oauth:consent:${sha256Hex(consentToken)}`;
  const stored = cache.getdel
    ? await cache.getdel(key)
    : await (async () => {
        const val = await cache.get(key);
        await cache.del(key);
        return val;
      })();
  if (!stored) {
    return { status: 400, error: 'invalid_request', description: 'Consent token expired or already used' };
  }
  const parsed = JSON.parse(stored) as { userId: string; clientId: string; requestDigest?: string };
  const submittedDigest = computeOAuthConsentRequestDigest(validated);
  if (
    !timingSafeStringEqual(parsed.userId, userId)
    || parsed.clientId !== validated.client.clientId
    || !parsed.requestDigest
    || !timingSafeStringEqual(parsed.requestDigest, submittedDigest)
  ) {
    return { status: 403, error: 'access_denied', description: 'Consent token mismatch' };
  }
  return null;
}
