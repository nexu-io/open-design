import { runWithRequestTimeout } from '../motion/requestTimeout';
import type { EmbeddedAuthTransport } from '../motion/EmbeddedAuthForm';
import { hostedPopupApi } from '../utils/hostedPopup';

const recoverable = new Set(['INVALID_EMAIL_OR_PASSWORD', 'INVALID_OTP', 'OTP_RATE_LIMITED', 'RATE_LIMITED',
  'TOO_MANY_ATTEMPTS', 'EMAIL_FLOW_EXPIRED', 'EMAIL_FLOW_INVALID', 'EMAIL_DOMAIN_BLOCKED',
  'EMAIL_DELIVERY_UNAVAILABLE', 'EMAIL_DELIVERY_REJECTED', 'ACCOUNT_BANNED', 'ACCOUNT_FROZEN',
  'ACCOUNT_CHANGED', 'PASSWORD_ALREADY_SET', 'TURNSTILE_FAILED']);
// Only explicit pre-send refusals or a rejected recipient rule out delivery.
// A delivery outage or an unclassified HTTP error can follow a send.
const confirmedNoSend = new Set(['TURNSTILE_REQUIRED', 'TURNSTILE_FAILED', 'TURNSTILE_UNAVAILABLE',
  'EMAIL_DOMAIN_BLOCKED', 'EMAIL_FLOW_EXPIRED', 'EMAIL_FLOW_INVALID', 'ACCOUNT_CHANGED',
  'OTP_RATE_LIMITED', 'EMAIL_DELIVERY_REJECTED']);
const unavailable = { code: 'AUTH_UNAVAILABLE' };

// Only locally constructed errors can cross the transport boundary.
class FormFailure {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;
  constructor(code: string, status: number, retryAfterSeconds?: number) {
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

type Attempt = {
  signal: AbortSignal;
  current(): boolean;
  chooseEmail(): boolean;
  retirePopup(): void;
  emailAttribution(attemptId?: string): URLSearchParams;
  fallback(): void;
  exchange(email: string): Promise<void>;
};
type Endpoint = 'email-flow/start' | 'email-flow/verify' | 'email-flow/complete' | 'sign-in/email';

// Per-document backpressure only. The identity service enforces the shared limits.
function budget(limit: number, windowMs: number) {
  const starts: number[] = [];
  let blockedUntil = 0;
  return {
    reserve() {
      const now = Date.now();
      while (starts.length && starts[0] <= now - windowMs) starts.shift();
      if (starts.length >= limit) blockedUntil = Math.max(blockedUntil, starts[0] + windowMs);
      if (blockedUntil > now) throw limited(blockedUntil - now);
      starts.push(now);
    },
    defer(seconds: number) {
      blockedUntil = Math.max(blockedUntil, Date.now() + seconds * 1000);
    },
  };
}
const limited = (ms: number, code = 'RATE_LIMITED') => new FormFailure(code, 429, Math.ceil(ms / 1000));
const signIn = budget(3, 10_000);
const emailFlow = budget(20, 60_000);
// Changing address or reopening a dialog must not resend a code to the same inbox.
const sentUntil = new Map<string, number>();
function rememberSend(address: string) {
  const until = Date.now() + 60_000;
  sentUntil.set(address, until);
  const release = () => {
    if (sentUntil.get(address) === until) sentUntil.delete(address);
  };
  setTimeout(release, 60_000);
  return release;
}

export function directEmail(attempt: Attempt, fetcher: typeof fetch = fetch) {
  const { signal, current, fallback } = attempt;
  let email = '';
  let flowId: string | undefined;
  let attemptId: string | undefined;
  let busy = false;
  let stage: 'email' | 'password' | 'verify' | 'profile' | 'uncertain' | 'authenticated' = 'email';
  signal.addEventListener('abort', () => { flowId = undefined; email = ''; }, { once: true });

  async function request(path: Endpoint, body: object) {
    if (!hostedPopupApi || signal.aborted || !current()) throw unavailable;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new FormFailure('NETWORK_ERROR', 0);
    const quota = path === 'sign-in/email' ? signIn : emailFlow;
    quota.reserve();
    const terminal = path === 'sign-in/email' || path === 'email-flow/complete';
    const query = attempt.emailAttribution(attemptId);
    // Only continue a successful intermediate step. A retry after a server failure
    // must not reuse the previous result event ID.
    attemptId = undefined;
    const suffix = query.size ? '?' + query.toString() : '';
    // A rejected fetch does not prove that the server never received the request.
    const interrupted = (): never => {
      if (signal.aborted || !current()) throw unavailable;
      if (terminal) {
        stage = 'uncertain';
        flowId = undefined;
        // An existing account cannot prove that this particular submission succeeded.
        email = '';
        throw new FormFailure('RESULT_UNKNOWN', 0);
      }
      if (path === 'email-flow/start') {
        rememberSend(email);
        throw new FormFailure('NETWORK_ERROR', 0, 60);
      }
      throw new FormFailure('NETWORK_ERROR', 0);
    };
    // Expiry may abort a send after it reached the server but before any response.
    const releaseSend = path === 'email-flow/start' ? rememberSend(email) : undefined;
    // Keep the deadline active through JSON parsing. A stalled body is also an uncertain delivery.
    const { response, data } = await runWithRequestTimeout(async requestSignal => {
      const response = await fetcher(`${hostedPopupApi}/api/auth/${path}${suffix}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        credentials: 'include', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: requestSignal,
      });
      // Never consume a successful credential response, even if the request completed late.
      if (requestSignal.aborted || !current() || (response.ok && terminal)) return { response, data: null };
      const data = await response.json().catch(error => {
        // Rate limits may carry only a Retry-After header.
        if (response.status === 429) return {};
        throw error;
      });
      return { response, data };
    }, 15_000, signal).catch(interrupted);
    if (signal.aborted || !current()) throw unavailable;
    if (response.ok && terminal) {
      if (response.status !== 200) return interrupted();
      return;
    }
    if (!response.ok) {
      if (confirmedNoSend.has(data?.code)) releaseSend?.();
      if (data?.code === 'TURNSTILE_UNAVAILABLE') throw new FormFailure('CHALLENGE_UNAVAILABLE', response.status);
      const code = response.status === 429 && data?.code !== 'OTP_RATE_LIMITED' ? 'RATE_LIMITED' : data?.code;
      if (!recoverable.has(code)) throw unavailable;
      const delay = data?.retryAfterSeconds ?? Number(response.headers.get('retry-after'));
      const retryAfterSeconds = Number.isSafeInteger(delay) && delay > 0 ? delay : undefined;
      if (response.status === 429 && retryAfterSeconds && code !== 'OTP_RATE_LIMITED') quota.defer(retryAfterSeconds);
      throw new FormFailure(code, response.status, retryAfterSeconds);
    }
    if (!data || typeof data !== 'object') throw unavailable;
    if (data.kind === 'password') releaseSend?.();
    attemptId = query.get('attempt_id') ?? undefined;
    return data;
  }

  async function submit<T>(run: () => Promise<T>): Promise<T> {
    if (busy || stage === 'authenticated' || stage === 'uncertain' || signal.aborted || !current()) throw unavailable;
    busy = true;
    try {
      const result = await run();
      if (signal.aborted || !current()) throw unavailable;
      return result;
    } catch (error) {
      if (signal.aborted || !current()) throw unavailable;
      if (error instanceof FormFailure) {
        const { code, status, retryAfterSeconds } = error;
        throw { code, status, retryAfterSeconds };
      }
      fallback();
      throw unavailable;
    } finally {
      busy = false;
    }
  }

  const transport: EmbeddedAuthTransport = {
    start: ({ email: address, locale, turnstileToken, resend }) => submit(async () => {
      const normalized = address.trim().toLowerCase();
      // Another address may replace an unfinished password or code step. A verified address may not.
      const replacing = !resend && (stage === 'password' || stage === 'verify') && normalized !== email;
      if ((!replacing && stage !== (resend ? 'verify' : 'email')) || !attempt.chooseEmail() || !turnstileToken || (resend && (!flowId || normalized !== email))) throw unavailable;
      if (replacing) {
        stage = 'email';
        flowId = undefined;
        attemptId = undefined;
      }
      // Cancel a disconnected provider before starting any credential request.
      attempt.retirePopup();
      const remaining = (sentUntil.get(normalized) ?? 0) - Date.now();
      if (remaining > 0) throw limited(remaining, 'OTP_RATE_LIMITED');
      email = normalized;
      const result = await request('email-flow/start', { email, locale, turnstileToken, ...(resend && { flowId }) });
      if (result.kind === 'password') {
        flowId = undefined;
        stage = 'password';
        return { kind: 'password' as const };
      }
      if (!['register', 'set_password'].includes(result.kind) || result.stage !== 'verify' ||
          typeof result.flowId !== 'string' || !result.flowId || result.email?.toLowerCase() !== email) throw unavailable;
      stage = 'verify';
      rememberSend(email);
      flowId = result.flowId;
      return { kind: result.kind };
    }),
    verify: ({ otp }) => submit(async () => {
      if (stage !== 'verify' || !flowId) throw unavailable;
      const result = await request('email-flow/verify', { flowId, otp });
      if (result.stage !== 'profile' || result.email?.toLowerCase() !== email || typeof result.needsName !== 'boolean') throw unavailable;
      stage = 'profile';
      return { stage: 'profile' as const, needsName: result.needsName };
    }),
    complete: ({ password, name }) => submit(async () => {
      if (stage !== 'profile' || !flowId) throw unavailable;
      await request('email-flow/complete', { flowId, password, name });
      flowId = undefined;
      stage = 'authenticated';
    }),
    password: ({ email: address, password, turnstileToken }) => submit(async () => {
      if (stage !== 'password' || !turnstileToken || !email || email !== address.trim().toLowerCase() || flowId) throw unavailable;
      await request('sign-in/email', { email, password, turnstileToken });
      stage = 'authenticated';
    }),
  };
  async function finish() {
    if (stage !== 'authenticated' || !email || signal.aborted || !current()) return;
    const expected = email;
    email = '';
    try {
      await attempt.exchange(expected);
    } catch {
      if (current() && !signal.aborted) fallback();
      throw unavailable;
    }
  }
  return { transport, finish };
}
