/**
 * Single source of truth for redacting secrets, credentials, internal URIs, and env names
 * from upstream error messages and job diagnostics before logging or returning to clients.
 */

const DEFAULT_MAX_SAFE_TEXT_LENGTH = 240;

export function sanitizeSafeText(raw: string, maxLength = DEFAULT_MAX_SAFE_TEXT_LENGTH): string {
  return raw
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[redacted-uri]')
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, '[redacted-auth]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]')
    .replace(/\b(?:AMR_INTERNAL_TOKEN|DATABASE_URL|REDIS_URL|SESSION_SECRET|OPENTV_\w+)\b/g, '[redacted-config]')
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

// Older workers sometimes put the provider's sentence in the code field.
export function publicFailureCode(value: unknown) {
  const code = typeof value === 'string' ? value.trim() : '';
  return /^[a-zA-Z0-9_.-]{1,80}$/.test(code) ? code : 'GENERATION_FAILED';
}
