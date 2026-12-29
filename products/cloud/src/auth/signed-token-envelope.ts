import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Shared wire format for the short-lived HMAC-SHA256 tokens OpenMotion and OpenGame hand to
 * cookie-less preview surfaces.
 *
 * `prefix + base64url(JSON payload) + '.' + base64url(HMAC-SHA256)` with exactly two segments.
 * The two-segment shape keeps these tokens structurally distinct from three-segment OIDC JWTs so
 * every unrelated endpoint rejects them immediately. Each token family keeps its own prefix and
 * key domain, and per-family claim validation stays in the owning module.
 */
export interface SignedTokenEnvelopeFormat {
  /** Token prefix, e.g. `om_pt_`. Part of the signed bytes and rejected before any HMAC work. */
  readonly prefix: string;
  /** Domain separation mixed into the derived key so raw secrets are never reused across families. */
  readonly keyDomain: string;
  /** Optional override for the maximum accepted token length in characters. */
  readonly maxLength?: number;
}

export const DEFAULT_MAX_SIGNED_TOKEN_LENGTH = 2048;

const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;

function encodeBase64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function decodeBase64UrlJson(segment: string): unknown | null {
  if (!segment || !BASE64URL_SEGMENT_RE.test(segment)) return null;
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/**
 * Derive a domain-separated HS256 signing key so a raw session secret is never used directly as an
 * HMAC key across token families.
 */
export function deriveSignedTokenKey(secret: string, format: SignedTokenEnvelopeFormat): Buffer {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error('Signed token envelope secret must not be empty');
  }
  return createHash('sha256').update(`${format.keyDomain}:${trimmed}`, 'utf8').digest();
}

/** Serialize and sign an already-validated payload into `prefix<payload>.<signature>`. */
export function signSignedTokenEnvelope(
  payload: unknown,
  secret: string,
  format: SignedTokenEnvelopeFormat,
): string {
  const payloadB64 = encodeBase64UrlJson(payload);
  const signingInput = `${format.prefix}${payloadB64}`;
  const signatureB64 = createHmac('sha256', deriveSignedTokenKey(secret, format))
    .update(signingInput, 'utf8')
    .digest('base64url');
  return `${signingInput}.${signatureB64}`;
}

/**
 * Timing-safe verification of the envelope itself: length cap, prefix, two-segment shape,
 * base64url segments, and HMAC match over the exact received bytes.
 * Returns the decoded payload object for family-specific claim validation, or `null`.
 */
export function verifySignedTokenEnvelope(
  token: string | null | undefined,
  secret: string,
  format: SignedTokenEnvelopeFormat,
): Record<string, unknown> | null {
  if (typeof token !== 'string') return null;
  const trimmed = token.trim();
  const maxLength = format.maxLength ?? DEFAULT_MAX_SIGNED_TOKEN_LENGTH;
  if (!trimmed || trimmed.length > maxLength) return null;
  if (!trimmed.startsWith(format.prefix)) return null;

  const segments = trimmed.split('.');
  if (segments.length !== 2) return null;
  const [prefixedPayload, sigB64] = segments;
  const payloadB64 = prefixedPayload.slice(format.prefix.length);
  if (
    !payloadB64 ||
    !sigB64 ||
    !BASE64URL_SEGMENT_RE.test(payloadB64) ||
    !BASE64URL_SEGMENT_RE.test(sigB64)
  ) {
    return null;
  }

  let key: Buffer;
  try {
    key = deriveSignedTokenKey(secret, format);
  } catch {
    return null;
  }

  const expectedSig = createHmac('sha256', key).update(prefixedPayload, 'utf8').digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  const rawPayload = decodeBase64UrlJson(payloadB64);
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) return null;
  return rawPayload as Record<string, unknown>;
}
