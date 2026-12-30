import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../utils/hostedPopup', () => ({ hostedPopupApi: 'https://id.example.test' }));

const email = 'visitor@example.test';
const start = { email, locale: 'en', turnstileToken: 'first', resend: false };
const password = { email, password: 'fixture-password', turnstileToken: 'next' };
const register = { kind: 'register', stage: 'verify', email, flowId: 'fixture-flow' };
const profile = { kind: 'register', stage: 'profile', email, needsName: true };
const known = { kind: 'password' };

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

async function setup() {
  const { directEmail } = await import('./directEmail');
  const controller = new AbortController();
  const attempt = { signal: controller.signal, current: vi.fn(() => true), chooseEmail: vi.fn(() => true), retirePopup: vi.fn(),
    emailAttribution: vi.fn((_attemptId?: string) => new URLSearchParams()),
    exchange: vi.fn(async (_address: string) => {}), fallback: vi.fn() };
  const fetcher = vi.fn<typeof fetch>();
  const client = directEmail(attempt, fetcher);
  return { ...client, ...attempt, fetcher, controller };
}

it('uses only the fixed credentialed endpoints and ignores the credential response body', async () => {
  const { fetcher, transport, exchange, finish, retirePopup } = await setup();
  const success = Response.json({});
  fetcher.mockResolvedValueOnce(Response.json(known)).mockResolvedValueOnce(success);
  const first = transport.start(start);
  expect(retirePopup).toHaveBeenCalledOnce();
  expect(retirePopup.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]);
  await first;
  await finish();
  expect(exchange).not.toHaveBeenCalled();
  await transport.password(password);
  await finish();
  await finish();
  expect(exchange).toHaveBeenCalledExactlyOnceWith(email);
  expect(success.bodyUsed).toBe(false);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['https://id.example.test/api/auth/email-flow/start',
    'https://id.example.test/api/auth/sign-in/email']);
  for (const [, options] of fetcher.mock.calls) {
    expect(options).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'include', redirect: 'error', referrerPolicy: 'no-referrer' });
  }
});

it('rejects duplicates, aborts requests and ignores a late successful completion', async () => {
  const { fetcher, transport, controller, exchange, finish, fallback } = await setup();
  const pending = Promise.withResolvers<Response>();
  fetcher.mockResolvedValueOnce(Response.json(register)).mockResolvedValueOnce(Response.json(profile)).mockReturnValueOnce(pending.promise);
  await transport.start(start);
  await transport.verify({ otp: '123456' });
  const done = transport.complete({ name: 'Visitor', password: password.password });
  await expect(transport.complete({ password: password.password })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  controller.abort();
  expect(fetcher.mock.calls[2][1]?.signal?.aborted).toBe(true);
  pending.resolve(Response.json({}));
  await expect(done).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  await finish();
  expect(exchange).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('limits password attempts, clears no server state and never retries on its own', async () => {
  const { fetcher, transport } = await setup();
  fetcher.mockResolvedValueOnce(Response.json(known)).mockImplementation(async () => Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 }));
  await transport.start(start);
  for (let i = 0; i < 3; i++) await expect(transport.password(password)).rejects.toMatchObject({ status: 401 });
  await expect(transport.password(password)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 10 });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(fetcher).toHaveBeenCalledTimes(4);
  await expect(transport.password(password)).rejects.toMatchObject({ status: 401 });
});

it('shares the flow limit across steps and preserves the resend cooldown across dialog resets', async () => {
  const { fetcher, transport } = await setup();
  fetcher.mockResolvedValueOnce(Response.json(register)).mockImplementation(async () => Response.json({ code: 'INVALID_OTP' }, { status: 400 }));
  await transport.start(start);
  const next = await setup();
  await expect(next.transport.start(start)).rejects.toMatchObject({ code: 'OTP_RATE_LIMITED', retryAfterSeconds: 60 });
  expect(next.fetcher).not.toHaveBeenCalled();
  for (let i = 0; i < 19; i++) await expect(transport.verify({ otp: '123456' })).rejects.toMatchObject({ code: 'INVALID_OTP' });
  await expect(transport.verify({ otp: '123456' })).rejects.toMatchObject({ status: 429, retryAfterSeconds: 60 });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetcher).toHaveBeenCalledTimes(20);
  next.fetcher.mockResolvedValueOnce(Response.json(register));
  await expect(next.transport.start(start)).resolves.toEqual({ kind: 'register' });
});

it.each(['start', 'password', 'verify', 'complete'] as const)('honors server delays at %s without exposing response text', async step => {
  const { fetcher, transport, fallback } = await setup();
  if (step !== 'start') {
    fetcher.mockResolvedValueOnce(Response.json(step === 'password' ? known : register));
    await transport.start(start);
  }
  if (step === 'complete') {
    fetcher.mockResolvedValueOnce(Response.json(profile));
    await transport.verify({ otp: '123456' });
  }
  fetcher.mockResolvedValueOnce(Response.json({ message: 'ignored', retryAfterSeconds: 7 }, { status: 429, headers: { 'retry-after': '9' } }));
  const actions = { start: () => transport.start(start), password: () => transport.password(password),
    verify: () => transport.verify({ otp: '123456' }), complete: () => transport.complete({ password: password.password }) };
  await expect(actions[step]()).rejects.toEqual({ status: 429, retryAfterSeconds: 7, code: 'RATE_LIMITED' });
  expect(fallback).not.toHaveBeenCalled();
});

it.each([{ ...register, email: 'other@example.test' }, { ...register, flowId: null }, { kind: 'unknown' }])(
  'rejects inconsistent flow metadata and never starts an exchange', async response => {
    const { fetcher, transport, exchange, finish, fallback } = await setup();
    fetcher.mockResolvedValueOnce(Response.json(response));
    await expect(transport.start(start)).rejects.toEqual({ code: 'AUTH_UNAVAILABLE' });
    await finish();
    expect(exchange).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledOnce();
  },
);

it('reduces flow responses to UI fields and never reads a successful registration body', async () => {
  const { fetcher, transport, exchange, finish } = await setup();
  const success = Response.json({ token: 'unused-response-field' });
  fetcher.mockResolvedValueOnce(Response.json({ ...register, token: 'unused-response-field' }))
    .mockResolvedValueOnce(Response.json({ ...profile, extra: 'unused-response-field' }))
    .mockResolvedValueOnce(success);
  expect(await transport.start(start)).toStrictEqual({ kind: 'register' });
  expect(await transport.verify({ otp: '123456' })).toStrictEqual({ stage: 'profile', needsName: true });
  await transport.complete({ name: 'Visitor', password: password.password });
  expect(success.bodyUsed).toBe(false);
  await finish();
  expect(exchange).toHaveBeenCalledExactlyOnceWith(email);
});

it('rejects raw transport exceptions even when their code looks like an allowed error', async () => {
  const { fetcher, transport, fallback } = await setup();
  fetcher.mockRejectedValueOnce({ code: 'INVALID_OTP', message: 'unused-response-field' });
  await expect(transport.start(start)).rejects.toStrictEqual({ code: 'NETWORK_ERROR', status: 0, retryAfterSeconds: 60 });
  await expect(transport.start(start)).rejects.toMatchObject({ code: 'OTP_RATE_LIMITED' });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fallback).not.toHaveBeenCalled();
});

it.each(['password', 'code'])('replaces an unfinished %s step only with another address', async step => {
  const { fetcher, transport, exchange, finish } = await setup();
  const other = 'other@example.test';
  fetcher.mockResolvedValueOnce(Response.json(step === 'password' ? known : register));
  await transport.start(start);
  await expect(transport.start({ ...start, email: ' Visitor@example.test' })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockResolvedValueOnce(Response.json(known));
  await transport.start({ ...start, email: other });
  expect(JSON.parse(fetcher.mock.calls[1][1]!.body as string)).toEqual({ email: other, locale: 'en', turnstileToken: 'first' });
  await expect(transport.verify({ otp: '527183' })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  await expect(transport.password(password)).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(Response.json({}));
  await transport.password({ ...password, email: other });
  await finish();
  expect(exchange).toHaveBeenCalledExactlyOnceWith(other);
});

it('will not replay the password after AMR success, even if exchange fails', async () => {
  const { fetcher, transport, exchange, finish } = await setup();
  fetcher.mockResolvedValueOnce(Response.json(known)).mockResolvedValueOnce(Response.json({}));
  exchange.mockRejectedValueOnce(new Error('Exchange failed'));
  await transport.start(start);
  await transport.password(password);
  await expect(finish()).rejects.toEqual({ code: 'AUTH_UNAVAILABLE' });
  await expect(transport.password(password)).rejects.toEqual({ code: 'AUTH_UNAVAILABLE' });
  await finish();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(exchange).toHaveBeenCalledOnce();
});

it('will not replace an address after its code was verified', async () => {
  const { fetcher, transport } = await setup();
  fetcher.mockResolvedValueOnce(Response.json(register)).mockResolvedValueOnce(Response.json(profile));
  await transport.start(start);
  await transport.verify({ otp: '527183' });
  await expect(transport.start({ ...start, email: 'other@example.test' })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('cannot complete an attempt or repeat credentials when the exchange returns without confirmation', async () => {
  const { fetcher, transport, finish, exchange, fallback } = await setup();
  fetcher.mockResolvedValueOnce(Response.json(known)).mockResolvedValueOnce(Response.json({}));
  await transport.start(start);
  await transport.password(password);
  await finish();
  await finish();
  await expect(transport.password(password)).rejects.toStrictEqual({ code: 'AUTH_UNAVAILABLE' });
  expect(exchange).toHaveBeenCalledExactlyOnceWith(email);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fallback).not.toHaveBeenCalled();
});

it('ends an uncertain registration without a session lookup, exchange or credential replay', async () => {
  const { fetcher, transport, finish, exchange, fallback } = await setup();
  fetcher.mockResolvedValueOnce(Response.json(register)).mockResolvedValueOnce(Response.json(profile))
    .mockRejectedValueOnce(new TypeError('unused-response-field'));
  await transport.start(start);
  await transport.verify({ otp: '123456' });
  await expect(transport.complete(password)).rejects.toMatchObject({ code: 'RESULT_UNKNOWN' });
  await finish();
  await expect(transport.complete(password)).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  expect(transport).not.toHaveProperty('recover');
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(exchange).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});

it('keeps the original cooldown across cancellation and a late start response', async () => {
  const first = await setup();
  const pending = Promise.withResolvers<Response>();
  first.fetcher.mockReturnValueOnce(pending.promise);
  const sent = first.transport.start(start);
  await vi.advanceTimersByTimeAsync(4000);
  first.controller.abort();
  const next = await setup();
  await expect(next.transport.start(start)).rejects.toMatchObject({ code: 'OTP_RATE_LIMITED', retryAfterSeconds: 56 });
  expect(next.fetcher).not.toHaveBeenCalled();
  pending.resolve(Response.json(known));
  await expect(sent).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  await expect(next.transport.start(start)).rejects.toMatchObject({ code: 'OTP_RATE_LIMITED' });
  await vi.advanceTimersByTimeAsync(56_000);
  next.fetcher.mockResolvedValueOnce(Response.json(register));
  await expect(next.transport.start(start)).resolves.toEqual({ kind: 'register' });
});

it('releases the provisional send on a rejected challenge or a password step', async () => {
  const first = await setup();
  first.fetcher.mockResolvedValueOnce(Response.json({ code: 'TURNSTILE_FAILED' }, { status: 403 }))
    .mockResolvedValueOnce(Response.json(known));
  await expect(first.transport.start(start)).rejects.toMatchObject({ code: 'TURNSTILE_FAILED' });
  await expect(first.transport.start(start)).resolves.toEqual(known);
  const next = await setup();
  next.fetcher.mockResolvedValueOnce(Response.json(known));
  await expect(next.transport.start(start)).resolves.toEqual(known);
});

it('never retries a verification code or automatically sends another email after losing a response', async () => {
  const { fetcher, transport, fallback } = await setup();
  fetcher.mockResolvedValueOnce(Response.json(register)).mockRejectedValueOnce(new TypeError())
    .mockRejectedValueOnce(new TypeError());
  await transport.start(start);
  await expect(transport.verify({ otp: '123456' })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  await vi.advanceTimersByTimeAsync(61_000);
  await expect(transport.start({ ...start, resend: true })).rejects.toMatchObject({ code: 'NETWORK_ERROR', retryAfterSeconds: 60 });
  await expect(transport.start({ ...start, resend: true })).rejects.toMatchObject({ code: 'OTP_RATE_LIMITED' });
  await vi.advanceTimersByTimeAsync(61_000);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fallback).not.toHaveBeenCalled();
});

it.each([
  ['TURNSTILE_REQUIRED', 400, false],
  ['TURNSTILE_FAILED', 400, false],
  ['TURNSTILE_UNAVAILABLE', 503, false],
  ['EMAIL_DOMAIN_BLOCKED', 403, false],
  ['EMAIL_DELIVERY_REJECTED', 400, false],
  ['OTP_RATE_LIMITED', 429, false],
  ['EMAIL_FLOW_EXPIRED', 400, true],
  ['EMAIL_FLOW_INVALID', 400, true],
  ['ACCOUNT_CHANGED', 409, true],
] as const)('releases a provisional send after a confirmed %s rejection', async (code, status, resend) => {
  const first = await setup();
  if (resend) {
    first.fetcher.mockResolvedValueOnce(Response.json(register));
    await first.transport.start(start);
    await vi.advanceTimersByTimeAsync(60_000);
  }
  first.fetcher.mockResolvedValueOnce(Response.json({ code }, { status }));
  await expect(first.transport.start({ ...start, resend })).rejects.toMatchObject({
    code: code === 'TURNSTILE_REQUIRED' ? 'AUTH_UNAVAILABLE' : code === 'TURNSTILE_UNAVAILABLE' ? 'CHALLENGE_UNAVAILABLE' : code,
  });
  expect(first.fetcher).toHaveBeenCalledTimes(resend ? 2 : 1);
  first.controller.abort();
  const next = await setup();
  next.fetcher.mockResolvedValueOnce(Response.json(register));
  await expect(next.transport.start(start)).resolves.toEqual({ kind: 'register' });
  expect(next.fetcher).toHaveBeenCalledOnce();
});

it.each(['offline', 'timeout', 'delivery unknown', 'unknown rejection', 'unclassified 429', 'sent'])(
  'keeps the same-address cooldown after a send with outcome %s', async outcome => {
    const first = await setup();
    if (outcome === 'offline') first.fetcher.mockRejectedValueOnce(new TypeError());
    if (outcome === 'timeout') first.fetcher.mockRejectedValueOnce(new DOMException('', 'TimeoutError'));
    if (outcome === 'delivery unknown') first.fetcher.mockResolvedValueOnce(Response.json({ code: 'EMAIL_DELIVERY_UNAVAILABLE' }, { status: 503 }));
    if (outcome === 'unknown rejection') first.fetcher.mockResolvedValueOnce(Response.json({ code: 'UNKNOWN' }, { status: 400 }));
    if (outcome === 'unclassified 429') first.fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }));
    if (outcome === 'sent') first.fetcher.mockResolvedValueOnce(Response.json(register));
    const sent = first.transport.start(start);
    if (outcome === 'sent') await expect(sent).resolves.toEqual({ kind: 'register' });
    else await expect(sent).rejects.toHaveProperty('code');
    expect(first.fetcher).toHaveBeenCalledOnce();
    first.controller.abort();
    const next = await setup();
    await expect(next.transport.start(start)).rejects.toMatchObject({ code: 'OTP_RATE_LIMITED' });
    expect(next.fetcher).not.toHaveBeenCalled();
  },
);

it.each([201, 202, 204, 206])('treats terminal HTTP %i as unconfirmed without reading the response', async status => {
  for (const registration of [false, true]) {
    const { fetcher, transport, exchange, finish, fallback } = await setup();
    const response = new Response(status === 204 ? null : '{}', { status });
    fetcher.mockResolvedValueOnce(Response.json(registration ? register : known));
    await transport.start(start);
    if (registration) {
      fetcher.mockResolvedValueOnce(Response.json(profile));
      await transport.verify({ otp: '123456' });
    }
    fetcher.mockResolvedValueOnce(response);
    const submit = () => registration ? transport.complete(password) : transport.password(password);
    await expect(submit()).rejects.toMatchObject({ code: 'RESULT_UNKNOWN' });
    expect(response.bodyUsed).toBe(false);
    await finish();
    await expect(submit()).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
    expect(fetcher).toHaveBeenCalledTimes(registration ? 3 : 2);
    expect(exchange).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  }
});

it.each(['start', 'resend', 'verify', 'complete', 'password'] as const)(
  'cancels a stalled %s after 15 seconds without replaying the request',
  async step => {
    const { fetcher, transport, finish, exchange, fallback } = await setup();
    if (step !== 'start') {
      fetcher.mockResolvedValueOnce(Response.json(step === 'password' ? known : register));
      await transport.start(start);
    }
    if (step === 'complete') {
      fetcher.mockResolvedValueOnce(Response.json(profile));
      await transport.verify({ otp: '123456' });
    }
    if (step === 'resend') await vi.advanceTimersByTimeAsync(60_000);
    const before = fetcher.mock.calls.length;
    const pending = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(pending.promise);
    const call = {
      start: () => transport.start(start),
      resend: () => transport.start({ ...start, resend: true }),
      verify: () => transport.verify({ otp: '123456' }),
      complete: () => transport.complete(password),
      password: () => transport.password(password),
    }[step];
    const outcome = call().catch(error => error);
    const signal = fetcher.mock.calls[before][1]?.signal;
    await vi.advanceTimersByTimeAsync(14_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    const terminal = step === 'complete' || step === 'password';
    expect(await outcome).toMatchObject({ code: terminal ? 'RESULT_UNKNOWN' : 'NETWORK_ERROR' });
    pending.resolve(Response.json(step === 'verify' ? profile : known));
    await vi.advanceTimersByTimeAsync(0);
    await finish();
    expect(exchange).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(before + 1);
    if (step === 'start' || step === 'resend') {
      await expect(call()).rejects.toMatchObject({ code: 'OTP_RATE_LIMITED', retryAfterSeconds: 60 });
      expect(fetcher).toHaveBeenCalledTimes(before + 1);
      await vi.advanceTimersByTimeAsync(60_000);
      fetcher.mockResolvedValueOnce(Response.json(register));
      await expect(call()).resolves.toEqual({ kind: 'register' });
    } else if (step === 'verify') {
      fetcher.mockResolvedValueOnce(Response.json(profile));
      await expect(call()).resolves.toMatchObject({ stage: 'profile' });
    }
  },
);

it('bounds the response body read and leaves a timed-out address on cooldown', async () => {
  const { fetcher, transport } = await setup();
  const response = Response.json(register);
  vi.spyOn(response, 'json').mockReturnValue(new Promise(() => {}));
  fetcher.mockResolvedValueOnce(response);
  const outcome = transport.start(start).catch(error => error);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(await outcome).toMatchObject({ code: 'NETWORK_ERROR', retryAfterSeconds: 60 });
});
