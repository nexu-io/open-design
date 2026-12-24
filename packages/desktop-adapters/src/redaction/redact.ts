/**
 * Band 0 (redaction): Unified PII/secret redactor + fireAndLog helper replacing ignoreVoid: false.
 */
const REDACTION_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/file:\/\/[^\s"'`]+/gi, "[REDACTED_FILE_URI]"],
  [/(?:\/private\/var|\/Users\/[^/\s"'`]+|\/home\/[^/\s"'`]+)[^\s"'`]*/g, "[REDACTED_POSIX_PATH]"],
  [
    /(?<=["'`])[A-Za-z]:\\(?:Users|ProgramData|Windows)\\[^"'`\r\n<>|*?]+(?=["'`])|^[A-Za-z]:\\(?:Users|ProgramData|Windows)\\[^"'`\r\n<>|*?]+$|[A-Za-z]:\\(?:Users|ProgramData|Windows)(?:\\[^\\:"'`\r\n<>|*?]+)*\\[^\s"'`\r\n<>|*?]+|[A-Za-z]:\\(?:Users|ProgramData|Windows)[^\s"'`]*/gi,
    "[REDACTED_WIN_PATH]",
  ],
  [/\\\\[^\s"'`\\]+\\[^\s"'`]+/g, "[REDACTED_UNC_PATH]"],
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED_TOKEN]"],
  [/\bgh[pousr]_[A-Za-z0-9_]{12,}\b/g, "[REDACTED_GH_TOKEN]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]"],
];

export function redactSensitiveText(input: string): string {
  let output = input;
  for (const [pattern, replacement] of REDACTION_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

export interface RedactedErrorRecord {
  readonly name: string;
  readonly message: string;
  readonly cause?: string | undefined;
  readonly stack?: string | undefined;
}

function redactCauseChain(cause: unknown, seen: Set<object>, depth: number): string {
  if (depth > 8) return "[TRUNCATED_CAUSE]";
  if (cause instanceof Error) {
    if (seen.has(cause)) return "[CIRCULAR_CAUSE]";
    seen.add(cause);
    const base = redactSensitiveText(cause.message);
    if (cause.cause === undefined) return base;
    return `${base} <- ${redactCauseChain(cause.cause, seen, depth + 1)}`;
  }
  return redactSensitiveText(String(cause));
}

export function redactError(error: unknown): RedactedErrorRecord {
  if (error instanceof Error) {
    const seen = new Set<object>([error]);
    const causeText =
      error.cause === undefined ? undefined : redactCauseChain(error.cause, seen, 1);
    const stackText =
      typeof error.stack === "string" ? redactSensitiveText(error.stack) : undefined;
    return {
      name: error.name,
      message: redactSensitiveText(error.message),
      ...(causeText !== undefined ? { cause: causeText } : {}),
      ...(stackText !== undefined ? { stack: stackText } : {}),
    };
  }
  return { name: "Error", message: redactSensitiveText(String(error)) };
}

/**
 * Approved async fire-and-forget helper replacing brittle `ignoreVoid: false` lint bans.
 */
export function fireAndLog(
  promise: Promise<unknown>,
  tag: string,
  sink: (redactedMessage: string) => void = (msg) => process.stderr.write(`${msg}\n`),
): void {
  promise.then(
    () => undefined,
    (err: unknown) => {
      const safe = redactError(err);
      sink(`[${tag}] ${safe.name}: ${safe.message}`);
    },
  );
}
