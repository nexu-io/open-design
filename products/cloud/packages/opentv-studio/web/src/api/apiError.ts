/**
 * SSOT helpers for extracting human-readable error messages and machine error codes
 * from OpenTV / OpenDesign HTTP error payloads.
 *
 * Ensures structured backend errors like `{ error: "INVALID_REQUEST", message: "Node \"sfx-1\" ..." }`
 * surface their actionable `message` to users instead of bare error codes.
 */

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isLikelyHtml(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith('<!') || trimmed.startsWith('<html') || trimmed.startsWith('<HTML');
}

function isMachineErrorCode(text: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{1,63}$/.test(text);
}

/**
 * Extracts the most descriptive human-readable message from an HTTP error body.
 * Priority: `message` > `error.message` > `detail` > `error` (string) > `error.code` > `code` > plain text > `HTTP <status>`.
 */
export function extractApiErrorMessage(parsed: unknown, status: number): string {
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const rec = parsed as {
      message?: unknown;
      detail?: unknown;
      error?: unknown;
      code?: unknown;
    };
    const nestedError =
      rec.error && typeof rec.error === 'object' && !Array.isArray(rec.error)
        ? (rec.error as { message?: unknown; detail?: unknown; code?: unknown })
        : undefined;

    const candidates = [
      nonEmptyString(rec.message),
      nonEmptyString(nestedError?.message),
      nonEmptyString(rec.detail),
      nonEmptyString(nestedError?.detail),
      typeof rec.error === 'string' ? nonEmptyString(rec.error) : undefined,
      nonEmptyString(nestedError?.code),
      nonEmptyString(rec.code),
    ];
    for (const candidate of candidates) {
      if (candidate) return candidate;
    }
  } else if (typeof parsed === 'string') {
    const plain = nonEmptyString(parsed);
    if (plain && !isLikelyHtml(plain)) return plain;
  }
  return `HTTP ${status}`;
}

/**
 * Extracts a machine-readable error code (e.g. `INVALID_REQUEST`, `REVISION_CONFLICT`, `REVIEW_PENDING`)
 * from an HTTP error payload, independent of whether a human-readable `message` was also provided.
 */
export function extractApiErrorCode(parsed: unknown): string | undefined {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const rec = parsed as { code?: unknown; error?: unknown };
  const nestedError =
    rec.error && typeof rec.error === 'object' && !Array.isArray(rec.error)
      ? (rec.error as { code?: unknown })
      : undefined;

  const direct = nonEmptyString(rec.code) ?? nonEmptyString(nestedError?.code);
  if (direct) return direct;

  const errStr = typeof rec.error === 'string' ? nonEmptyString(rec.error) : undefined;
  if (errStr && isMachineErrorCode(errStr)) return errStr;
  return undefined;
}
