const REDACTED = '[redacted]';

const SENSITIVE_KEY_PATTERN =
  /(?:token|secret|password|passwd|authorization|cookie|api.?key|private.?key|signature|credential|dsn|write.?key)/i;

const TOKEN_END = '(?=$|[^A-Za-z0-9_-])';
const JWE_PATTERN = new RegExp(`\\beyJ[\\w-]+\\.[\\w-]*\\.[\\w-]+\\.[\\w-]+\\.[\\w-]+${TOKEN_END}`, 'g');
const GRANT_PATTERN = new RegExp(`\\bamr-grant-[A-Za-z0-9_-]+${TOKEN_END}`, 'g');
const KNOWN_SECRET_TOKEN_PATTERN = new RegExp(
  `\\b(?:sk-[\\w-]{8,}|om_pat_[\\w-]{8,}|sntry[su]_[\\w-]{8,}|ph[cxsar]_[\\w-]{8,}|gh[pousr]_[\\w]{12,}|github_pat_[\\w]{12,}|AKIA[A-Z0-9]{16}|eyJ[\\w-]+\\.[\\w-]+\\.[\\w-]+)${TOKEN_END}`,
  'g',
);

export function firstNonEmpty(...values: ReadonlyArray<string | undefined>): string | undefined {
  for (const raw of values) {
    const trimmed = raw?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

/**
 * Redacts cloud-api specific secrets that generic SDK scrubbers may miss:
 * K8s postgres/redis connection URIs (including dotless hostnames and `@` inside passwords),
 * 5-part `alg: "dir"` JWE capability tokens, `/private/<token>` paths,
 * Pilot `amr-grant-*` bearer tokens, and AWS STS `ASIA*` keys.
 */
export function scrubCloudApiText(raw: string): string {
  return raw
    .replace(/(postgres(?:ql)?|rediss?):\/\/[^/?#\s"'<>]+@/gi, '$1://[redacted]@')
    .replace(JWE_PATTERN, '[redacted jwe]')
    .replace(/\/private\/[^\s"'<>?#]+/g, '/private/[redacted]')
    .replace(GRANT_PATTERN, '[redacted grant]')
    .replace(/\bASIA[A-Z0-9]{16}\b/g, '[redacted aws key]');
}

/**
 * Full-spectrum text sanitizer used across logs, OTLP spans, Sentry events, and Tracert payloads
 * (superset of `scrubCloudApiText`).
 */
export function sanitizeSensitiveText(raw: string): string {
  return scrubCloudApiText(raw)
    .replace(
      /-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g,
      '[redacted private key]',
    )
    .replace(/(https?):\/\/[^/?#\s"'<>]+@/gi, '$1://[redacted]@')
    .replace(
      /((?:set-cookie|cookie|authorization|proxy-authorization|x-metrics-token|x-internal-token|x-api-key)\s*:\s*)[^\r\n]+/gi,
      `$1${REDACTED}`,
    )
    .replace(/\b(?:Bearer|Basic)\s+[^\s"',;}]+/gi, '[redacted authorization]')
    .replace(
      /([\w-]*(?:token|secret|password|passwd|authorization|cookie|api.?key|write.?key|dsn)[\w-]*["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'[^']*'|[^\s,;}]+)/gi,
      `$1${REDACTED}`,
    )
    .replace(KNOWN_SECRET_TOKEN_PATTERN, '[redacted token]')
    .replace(
      /([?&][^=&\s"'<>]*?(?:token|secret|password|sig|signature|credential|code|state|key|auth)[^=&\s"'<>]*=)[^&#\s"'<>]*/gi,
      `$1${REDACTED}`,
    )
    .replace(/(?:\/Users\/|\/home\/|C:\\Users\\)[^/\\\s"')]+/gi, match => {
      if (match.toLowerCase().startsWith('c:')) return 'C:\\Users\\[redacted]';
      return match.startsWith('/Users/') ? '/Users/[redacted]' : '/home/[redacted]';
    })
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted email]');
}

/**
 * Sanitizes query strings with or without a leading `?` (e.g. Sentry's `event.request.query_string`)
 * so the first parameter (`code=...`, `state=...`, `sig=...`) is always scrubbed too.
 */
export function sanitizeQueryString(raw: string): string {
  if (!raw) return raw;
  const hasLeadingQuestion = raw.startsWith('?');
  const scrubbed = sanitizeSensitiveText(hasLeadingQuestion ? raw : `?${raw}`);
  return hasLeadingQuestion ? scrubbed : scrubbed.slice(1);
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

export function sanitizeSensitiveValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === 'string') return sanitizeSensitiveText(value);
  if (value === null || value === undefined || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'object') return '[truncated]';
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[redacted binary]';
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : '[invalid date]';
  if (value instanceof URL) return sanitizeSensitiveText(value.href);
  if (value instanceof Error) {
    return {
      name: sanitizeSensitiveText(value.name || 'Error'),
      message: sanitizeSensitiveText(value.message || ''),
    };
  }
  if (depth >= 4) return '[truncated]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.slice(0, 64).map(item => {
        const clean = sanitizeSensitiveValue(item, depth + 1, seen);
        return clean === undefined ? null : clean;
      });
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(key)) {
        out[key] = REDACTED;
      } else {
        const clean = sanitizeSensitiveValue(item, depth + 1, seen);
        if (clean !== undefined) out[key] = clean;
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function sanitizeSensitiveRecord(record: Record<string, unknown>): Record<string, unknown> {
  return sanitizeSensitiveValue(record, 0) as Record<string, unknown>;
}

export function parseHttpUrl(
  raw: string | undefined,
  options: { forbidQueryOrHash?: boolean; allowCredentials?: boolean } = {},
): URL | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (!options.allowCredentials && (parsed.username || parsed.password)) return undefined;
    if (options.forbidQueryOrHash && (parsed.search || parsed.hash)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}
