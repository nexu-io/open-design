export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const LEVEL_RANK: Readonly<Record<LogLevel, number>> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_SEGMENTS = new Set([
  'password', 'passwords', 'passwd', 'pwd', 'secret', 'secrets', 'token', 'tokens', 'authorization',
  'cookie', 'cookies', 'pat', 'apikey', 'accesskey', 'secretkey', 'privatekey', 'credential', 'credentials',
]);
const SENSITIVE_KEY_PAIRS = new Set(['upload:url', 'api:key', 'access:key', 'secret:key', 'private:key', 'set:cookie']);

/** Segment/word-boundary-aware matcher for credential-like field names across snake/kebab/dot/camelCase. */
export function isSensitiveKey(key: string): boolean {
  const segments = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^a-zA-Z0-9]+/g, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (segments.some(segment => SENSITIVE_KEY_SEGMENTS.has(segment))) return true;
  return segments.some((segment, index) => SENSITIVE_KEY_PAIRS.has(`${segment}:${segments[index + 1] ?? ''}`));
}

// Dashboard dimensions are registered route templates. Raw paths may carry
// filenames or preview credentials and must still be redacted.
const projectIoTemplates = new Set([
  '/api/projects/:id/file-source', '/api/projects/:id/files/*',
  '/api/projects/:id/text-edits', '/api/projects/:id/text-edits/batch',
]);

const URL_CREDENTIALS_PATTERN = /([a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:)([^/\s@]+)(@)/gi;
const SAFE_REJECTED_FIELD_PATTERN = /^[a-zA-Z0-9_.[\]-]{1,64}$/;
const TOKEN_LIKE_FIELD_PATTERN = /(?:^|[_.-])(?:og_pt[tr]|om_[a-z]{2,4}|sk[-_]|vela|bearer)/i;
const CREDENTIAL_TOKEN_PATTERN =
  /(?:om_(?:pt|hr)_[\w-]+\.[\w-]+|om_(?:pl|hu)_[\w-]{43}|om_(?:pat|oat|ort|gpt|dpt|csec)_[\w.-]+|og_pt[tr]_[\w.-]+|sk-amr-[\w.-]+|sk_(?:live|test)_[\w-]+|vela_[\w.-]{8,}|Bearer\s+[A-Za-z0-9._~+/-]{8,}=*)/gi;

// One-time AMR handoff tickets (`oth_…`) and any `ticket=` query value, e.g. a handoff URL in an error.
const HANDOFF_TICKET_PATTERN = /([?&]ticket=)[^&#\s"'<>]+|\both_[\w-]{16,}/gi;

export function redactString(input: string): string {
  return input
    .replace(URL_CREDENTIALS_PATTERN, '$1[REDACTED]$3')
    .replace(CREDENTIAL_TOKEN_PATTERN, '[REDACTED]')
    .replace(HANDOFF_TICKET_PATTERN, (_match, queryPrefix?: string) => (queryPrefix ? `${queryPrefix}[REDACTED]` : '[REDACTED]'));
}

export function extractRejectedField(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const rec = error as { invalid_field?: unknown; details?: Record<string, unknown> };
  for (const raw of [rec.invalid_field, rec.details?.invalid_field, rec.details?.field, rec.details?.param]) {
    if (typeof raw !== 'string') continue;
    const field = raw.trim();
    if (
      SAFE_REJECTED_FIELD_PATTERN.test(field) &&
      !isSensitiveKey(field) &&
      !TOKEN_LIKE_FIELD_PATTERN.test(field) &&
      redactString(field) === field
    ) {
      return field;
    }
  }
  return undefined;
}

export function sanitizeLogErrorMessage(error: unknown, maxLen = 280): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
  const cleaned = redactString(raw).replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) return 'Unknown error';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}...` : cleaned;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value);
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (value instanceof Error) {
    const code = (value as unknown as { code?: unknown }).code;
    return {
      name: value.name,
      message: redactString(value.message),
      ...(typeof code === 'string' ? { code } : {}),
      ...(value.stack ? { stack: redactString(value.stack) } : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'path' && typeof entry === 'string' && projectIoTemplates.has(entry)) {
      output[key] = entry;
    } else if (key === 'path' || /(?:^|[._-])path$|[a-z0-9]Path$/.test(key) || isSensitiveKey(key)) {
      output[key] = '[REDACTED]';
    } else {
      output[key] = redactValue(entry, depth + 1);
    }
  }
  return output;
}

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

export interface CreateLoggerOptions {
  level?: LogLevel;
  bindings?: Record<string, unknown>;
  /** Optional dynamic context provider (e.g. AsyncLocalStorage trace/session IDs). Additive only; never overrides explicit bindings or fields. */
  contextProvider?: () => Record<string, unknown> | undefined;
  sink?: (level: LogLevel, line: string) => void;
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const minLevel = options.level ?? 'info';
  const baseBindings = options.bindings ?? {};
  const contextProvider = options.contextProvider;
  const sink =
    options.sink ??
    ((level: LogLevel, line: string) => {
      if (level === 'error' || level === 'warn') {
        process.stderr.write(line + '\n');
      } else {
        process.stdout.write(line + '\n');
      }
    });

  const emit = (level: LogLevel, msg: string, fields?: Record<string, unknown>) => {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;
    let dynamicContext: Record<string, unknown> | undefined;
    if (contextProvider) {
      try {
        dynamicContext = contextProvider();
      } catch {
        dynamicContext = undefined;
      }
    }
    const record = redactValue({
      ts: new Date().toISOString(),
      level,
      ...(dynamicContext ?? {}),
      ...baseBindings,
      ...(fields ?? {}),
      msg,
    });
    sink(level, JSON.stringify(record));
  };

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    child: (bindings) =>
      createLogger({
        level: minLevel,
        bindings: { ...baseBindings, ...bindings },
        contextProvider,
        sink,
      }),
  };
}
