import { z } from 'zod';
import { SIGNUP_RESTRICTED, signupRestrictionMessage } from './signup-restriction.ts';
import { classifyGatewayError, GatewayError, MissingSignupOptionsError } from './model-gateway.ts';
import { readInvalidAmrVideoParams } from './amr-video-adaptation.ts';
import { readBodyRetryAfterMs } from './opendesign-media-observer.ts';

export function parseErrorBody(rawText: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(rawText);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    // fail-open: Non-JSON error pages still use HTTP status classification without exposing the raw body.
    return {};
  }
}

// AMR #2093 only exposed this diagnostic in issues. Remove once all deployments send the stable code.
const legacySignupIssue = z.object({ message: z.string().includes('not available for signup credit') });
const signupOptions = z.object({
  field: z.enum(['quality', 'size']),
  allowed: z.array(z.string().regex(/^[a-z0-9_.-]{1,32}$/i)).max(32),
  defaultValue: z.string(),
}).refine(({ allowed, defaultValue }) => allowed.includes(defaultValue));

// Estimates omit issues. The stable code takes precedence on both endpoints.
export function signupRestrictionError(status: number, body: Record<string, unknown>): GatewayError | undefined {
  if (status !== 403) return;
  if (body.error !== SIGNUP_RESTRICTED && !(body.error === 'invalid_request'
    && Array.isArray(body.issues) && body.issues.some(issue => legacySignupIssue.safeParse(issue).success))) return;

  const options = { status, retryable: false, upstreamCode: SIGNUP_RESTRICTED };
  const parsed = signupOptions.safeParse(body.details);
  if (!parsed.success) return new MissingSignupOptionsError(SIGNUP_RESTRICTED, signupRestrictionMessage(), options);
  const { field, allowed, defaultValue } = parsed.data;
  const message = signupRestrictionMessage({ [field]: { allowedValues: allowed, defaultValue } });
  return new GatewayError(SIGNUP_RESTRICTED, message, options);
}

export function readErrorDetails(body: Record<string, unknown>, headerRetryAfterMs?: number, preserveVideoParameters = false) {
  const error = body.error && typeof body.error === 'object' && !Array.isArray(body.error)
    ? body.error as Record<string, unknown>
    : undefined;
  const rawCode = [error?.code, error?.error_code, body.error_code, body.code, body.error].find(
    (code): code is string => typeof code === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(code),
  );
  const invalidParams = readInvalidAmrVideoParams(body, error, preserveVideoParameters ? 'diagnostic' : 'adaptation');
  const status = error?.status ?? body.status;
  const retryAfterMs = headerRetryAfterMs ?? readBodyRetryAfterMs(body, error);
  return {
    rawCode,
    ...(invalidParams.length > 0 ? { invalidParams } : {}),
    status: typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined,
    retryable: typeof error?.retryable === 'boolean' ? error.retryable : undefined,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

export function httpGatewayError(
  status: number, body: Record<string, unknown> = {}, headerRetryAfterMs?: number, preserveVideoParameters = false,
): GatewayError {
  const restriction = signupRestrictionError(status, body);
  if (restriction) return restriction;
  const details = readErrorDetails(body, headerRetryAfterMs, preserveVideoParameters);
  const error = classifyGatewayError({
    ...details,
    status,
    retryable: details.retryable ?? (status === 408 || status === 429 || status >= 500),
  });
  if (preserveVideoParameters && status === 400 && error.code === 'invalid_request') {
    const fields = details.invalidParams?.join(', ');
    const message = fields ? `The selected video model rejected these parameters: ${fields}. Review the settings before resubmitting.` : error.message;
    return new GatewayError(error.code, message, { ...error, status, retryable: false, invalidParams: details.invalidParams });
  }
  return new GatewayError(error.code, error.message, { ...error, status, ...(details.invalidParams ? { invalidParams: details.invalidParams } : {}) });
}
