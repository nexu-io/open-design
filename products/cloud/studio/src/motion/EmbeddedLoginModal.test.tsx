// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { EmbeddedLoginModal } from './EmbeddedLoginModal';
import type { UseMotionGoogleOneTapOptions } from './googleOneTap';
import { armGuestStudioAutoSubmit, clearAuthPendingDraft, hasPendingGuestStudioAutoSubmit, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';

const stopRecording = vi.hoisted(() => vi.fn());
vi.mock('./exploreClarity', () => ({ stopExploreClarityForSignIn: stopRecording }));

const confirmed = vi.hoisted(() => vi.fn(async () => ({ state: 'signed-in' })));
vi.mock('./AccountSettings', () => ({
  probeHostedAccountAfterSignIn: confirmed,
  useAccountSummary: () => ({ account: { state: 'signed-out' }, error: false }),
  buildLoginUrl: () => '/auth/login?returnTo=%2Fexplore',
}));
const google = vi.hoisted(() => vi.fn());
vi.mock('./googleOneTap', () => ({ MotionGoogleOneTap: (props: UseMotionGoogleOneTapOptions) => { google(props); return null; } }));

let host: HTMLElement;
let root: Root;
let fetcher: ReturnType<typeof vi.fn>;
const defaultBegin = { forgotPasswordUrl: 'https://accounts.example.test/cloud/forgot-password', providers: ['email', 'github', 'apple'], turnstile: { enabled: false }, attemptId: 'fixture-attempt', embeddedEmailEnabled: true };

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/begin')) return Response.json(defaultBegin);
    if (url.endsWith('/cancel') || url.endsWith('/finish')) return new Response(null, { status: 204 });
    if (url.endsWith('/start')) return Response.json({ kind: 'password' });
    return Response.json({ authenticated: true });
  });
  vi.stubGlobal('fetch', fetcher);
  stopRecording.mockReset().mockReturnValue(true);
  confirmed.mockClear();
  google.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearAuthPendingDraft();
});

const dialogSurface = () => document.querySelector<HTMLElement>('.om-embedded-auth');
const scope = () => document.querySelector<HTMLElement>('[role="dialog"]') ?? host;

async function render(props: Partial<ComponentProps<typeof EmbeddedLoginModal>> = {}) {
  await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="header_signin" onClose={() => {}} {...props} />));
}
async function fill(name: 'email' | 'password' | 'otp' | 'name', value: string) {
  await act(async () => {
    const selector = {
      email: 'input[autocomplete="email"]',
      password: 'input[autocomplete="current-password"], input[autocomplete="new-password"]',
      otp: 'input[autocomplete="one-time-code"]',
      name: 'input[autocomplete="nickname"]',
    }[name];
    const input = scope().querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit() {
  await act(async () => { scope().querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}

it('stops recording before showing the dialog or loading the first field', async () => {
  const fields: number[] = [];
  stopRecording.mockImplementation(() => {
    fields.push(document.querySelectorAll('input').length);
    return true;
  });
  try {
    await render({ open: false });
    expect(stopRecording).not.toHaveBeenCalled();
    await render();
    expect(fields).toEqual([0]);
    expect(stopRecording).toHaveBeenCalledBefore(fetcher);
    await fill('email', 'fixture@example.test');
    await submit();
    await fill('password', 'fixture-password');
    // The address stays visible in its field on this step, so both fields must be inside the mask.
    expect([...scope().querySelectorAll('input')].map(input => [input.type, Boolean(input.closest('[data-clarity-mask]'))]))
      .toEqual([['email', true], ['password', true]]);
    expect(dialogSurface()?.hasAttribute('data-clarity-mask')).toBe(true);
  } finally {
    stopRecording.mockReset();
  }
});

it('offers hosted sign-in without starting a form if recording could not stop', async () => {
  stopRecording.mockReturnValue(false);
  await render();
  expect(scope().querySelector('[role="alert"]')).toBeTruthy();
  expect(scope().textContent).toContain('Continue on OpenDesign');
  expect(scope().querySelector('input')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

it('excludes the dialog itself when padding or backdrop clicks target it directly', async () => {
  await render();
  const dialog = dialogSurface();
  expect(dialog?.matches('[data-studio-auth-private][data-tracert-ignore][data-tracert-mask]')).toBe(true);
});

it('confirms the server session, restores the draft, and never invokes a saved send callback', async () => {
  const onCompleted = vi.fn();
  const onAuthSuccess = vi.fn();
  const onBeforeAuthRedirect = vi.fn();
  armGuestStudioAutoSubmit('image/fixture');
  await render({ onCompleted, onAuthSuccess, onBeforeAuthRedirect, pendingRedirectDraft: { action: 'create_game', instruction: 'Draft game' } });
  expect(hasPendingGuestStudioAutoSubmit('image/fixture')).toBe(false);
  for (const provider of ['GitHub', 'Apple']) {
    const button = scope().querySelector(`[data-auth-provider="${provider.toLowerCase()}"]`);
    expect(button?.textContent).toBe(`Continue with ${provider}`);
    const describedById = button?.getAttribute('aria-describedby');
    const description = (describedById ? scope().querySelector(`#${CSS.escape(describedById)}`)?.textContent : null)
      ?? button?.getAttribute('aria-description');
    expect(description).toContain('opens hosted sign-in');
  }
  expect(scope().textContent).not.toContain("After signing in you'll return to the page you came from.");
  await fill('email', 'fixture@example.test');
  await submit();
  await fill('password', 'fixture-password');
  await submit();
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(onBeforeAuthRedirect).toHaveBeenCalledTimes(1);
  expect(onAuthSuccess).not.toHaveBeenCalled();
  expect(onCompleted).toHaveBeenCalledTimes(1);
  expect(readAuthPendingDraft()).toMatchObject({ action: 'create_game', instruction: 'Draft game' });
  expect(readAuthPendingDraft()?.autoResume).toBeFalsy();
});

it.each([
  { action: 'game_reaction', gameId: 'fixture-game', reactionValue: 1 },
  { action: 'game_favorite', gameId: 'fixture-game', favoriteValue: true },
] as const)('resumes the explicit $action click once, after account sync, without replacing an authoring draft', async pendingRedirectDraft => {
  saveAuthPendingDraft({ action: 'start_session', instruction: 'Keep my draft', autoResume: true });
  const order: string[] = [];
  const accountChanged = () => order.push('account');
  window.addEventListener('motion:account-changed', accountChanged);
  const onAuthSuccess = vi.fn(async () => { order.push('interaction'); });
  const onCompleted = vi.fn(() => { order.push('completed'); });
  try {
    await render({ pendingRedirectDraft, onAuthSuccess, onCompleted });
    await fill('email', 'fixture@example.test');
    await submit();
    await fill('password', 'fixture-password');
    await submit();
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(onAuthSuccess).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['account', 'interaction', 'completed']);
    expect(readAuthPendingDraft()).toMatchObject({ action: 'start_session', instruction: 'Keep my draft' });
    expect(readAuthPendingDraft()?.autoResume).toBeFalsy();
  } finally {
    window.removeEventListener('motion:account-changed', accountChanged);
  }
});

it.each([
  { action: 'game_reaction', gameId: 'fixture-game', reactionValue: 1 },
  { action: 'game_favorite', gameId: 'fixture-game', favoriteValue: true },
] as const)('persists only the explicit $action for a hosted redirect', async pendingRedirectDraft => {
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  const onAuthSuccess = vi.fn();
  try {
    await render({ pendingRedirectDraft, onAuthSuccess, returnTo: '/explore' });
    await act(async () => { [...scope().querySelectorAll('button')].find(button => button.textContent?.includes('GitHub'))!.click(); });
    expect(assign).toHaveBeenCalledTimes(1);
    expect(readAuthPendingDraft()).toMatchObject({ ...pendingRedirectDraft, returnTo: '/explore', autoResume: true });
    expect(onAuthSuccess).not.toHaveBeenCalled();
  } finally {
    assign.mockRestore();
  }
});

it('preserves an unrelated authoring draft over a hosted game interaction without replaying generation', async () => {
  saveAuthPendingDraft({ action: 'start_session', instruction: 'Keep my draft', autoResume: true });
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  try {
    await render({ pendingRedirectDraft: { action: 'game_favorite', gameId: 'fixture-game', favoriteValue: true } });
    await act(async () => { [...scope().querySelectorAll('button')].find(button => button.textContent?.includes('Apple'))!.click(); });
    expect(assign).toHaveBeenCalledTimes(1);
    expect(readAuthPendingDraft()).toMatchObject({ action: 'start_session', instruction: 'Keep my draft' });
    expect(readAuthPendingDraft()?.autoResume).toBeFalsy();
  } finally {
    assign.mockRestore();
  }
});

it('offers password reset with the password step and keeps the existing hosted fallback', async () => {
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  const beforeRedirect = vi.fn();
  try {
    await render({ returnTo: '/explore', onBeforeAuthRedirect: beforeRedirect,
      pendingRedirectDraft: { action: 'create_game', instruction: 'Keep my draft' } });
    await fill('email', 'fixture@example.test');
    await submit();
    const forgot = () => scope().querySelector<HTMLAnchorElement>('form a');
    const hosted = () => [...scope().querySelectorAll('button')].filter(button => button.textContent === 'Continue on OpenDesign');
    expect(forgot()?.textContent).toBe('Forgot password?');
    expect(hosted()).toHaveLength(1);
    await fill('password', 'fixture-password');
    fetcher.mockResolvedValueOnce(Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 }));
    await submit();
    expect(scope().querySelector('[role="alert"]')?.textContent).toBe('Incorrect password.');
    expect(scope().textContent).not.toContain('Try another way');
    expect(scope().querySelector<HTMLInputElement>('input[autocomplete="current-password"]')?.value).toBe('');
    expect(forgot()?.textContent).toBe('Forgot password?');
    expect(forgot()?.href).toBe(defaultBegin.forgotPasswordUrl);
    expect(forgot()?.target).toBe('_blank');
    expect(forgot()?.rel).toContain('noreferrer');
    expect(hosted()).toHaveLength(1);
    expect(scope().querySelector('[data-auth-provider]')).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/auth/embedded/begin', '/auth/embedded/start', '/auth/embedded/password']);
    await act(async () => { hosted()[0]!.click(); hosted()[0]!.click(); });
    expect(beforeRedirect).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledExactlyOnceWith('/auth/login?returnTo=%2Fexplore');
    expect(readAuthPendingDraft()).toMatchObject({ action: 'create_game', instruction: 'Keep my draft', returnTo: '/explore' });
    expect(readAuthPendingDraft()?.autoResume).toBeFalsy();
    expect(scope().querySelector('input[autocomplete="current-password"]')).toBeNull();
    expect(confirmed).not.toHaveBeenCalled();
  } finally {
    assign.mockRestore();
  }
});

it('clears a password error on edit and keeps rate limits distinct from credential errors', async () => {
  await render();
  await fill('email', 'fixture@example.test');
  await submit();
  await fill('password', 'fixture-password');
  fetcher.mockResolvedValueOnce(Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 }));
  await submit();
  const password = scope().querySelector('input[type="password"]')!;
  const alert = scope().querySelector('[role="alert"]')!;
  expect(password.getAttribute('aria-describedby')).toBe(alert.id);
  expect(password.closest('.om-auth-field')?.contains(alert)).toBe(true);
  await fill('password', 'fixture-retry');
  expect(scope().querySelector('[role="alert"]')).toBeNull();
  fetcher.mockResolvedValueOnce(Response.json({ code: 'RATE_LIMITED', retryAfterSeconds: 60 }, { status: 429 }));
  await submit();
  expect(scope().textContent).toContain('Too many attempts. Try again later.');
  expect(scope().querySelector('[aria-invalid="true"]')).toBeNull();
  expect(scope().querySelector('.om-auth-field [role="alert"]')).toBeNull();
});

it('shows a failed security check for the whole form and leaves the address valid', async () => {
  await render();
  await fill('email', 'fixture@example.test');
  fetcher.mockResolvedValueOnce(Response.json({ code: 'TURNSTILE_FAILED' }, { status: 400 }));
  await submit();
  expect(scope().querySelector('form > [role="alert"]')).not.toBeNull();
  expect(scope().querySelector('[aria-invalid="true"]')).toBeNull();
});

it('starts a new flow when the address changes on a later step', async () => {
  await render();
  const title = () => scope().querySelector('h1')?.textContent;
  const action = () => scope().querySelector('button[type="submit"]')?.textContent;
  const sent = (name: string) => fetcher.mock.calls.filter(([url]) => url.endsWith('/' + name)).map(([, init]) => JSON.parse(init.body));
  await fill('email', 'first@example.test');
  await submit();
  expect([title(), action()]).toEqual(['Welcome back', 'Log in']);
  await fill('password', 'first-password');
  await act(async () => scope().querySelector<HTMLButtonElement>('[aria-label="Show password"]')!.click());
  expect(scope().querySelector('input[autocomplete="current-password"]')?.getAttribute('type')).toBe('text');
  await fill('email', 'second@example.test');
  expect(scope().querySelector('input[autocomplete="current-password"]')).toBeNull();
  expect(scope().querySelector('input[type="password"]')).toBeNull();
  expect(action()).toBe('Continue');
  await fill('email', 'First@example.test');
  // A password typed after an address change starts hidden again.
  expect(scope().querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('');
  expect(action()).toBe('Log in');
  await fill('email', 'second@example.test');
  fetcher.mockResolvedValueOnce(Response.json({ kind: 'register' }));
  await submit();
  expect([title(), action()]).toEqual(['Verify your email', 'Verify email']);
  await fill('email', 'blocked@example.test');
  fetcher.mockResolvedValueOnce(Response.json({ code: 'EMAIL_DOMAIN_BLOCKED' }, { status: 400 }));
  await submit();
  // The previous code no longer belongs to the address on screen.
  expect(title()).toBe('Welcome to OpenDesign');
  expect(scope().querySelector('input[autocomplete="one-time-code"]')).toBeNull();
  expect(scope().querySelector('input[type="email"]')?.getAttribute('aria-invalid')).toBe('true');
  expect(sent('start').map(body => body.email)).toEqual(['first@example.test', 'second@example.test', 'blocked@example.test']);
  expect(sent('password')).toEqual([]);
  expect(sent('verify')).toEqual([]);
});

it('keeps the modal open for an invalid code, supports registration and displays rate limits', async () => {
  vi.useFakeTimers();
  let attempts = 0;
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/begin')) return Response.json(defaultBegin);
    if (url.endsWith('/cancel') || url.endsWith('/finish')) return new Response(null, { status: 204 });
    if (url.endsWith('/start')) return Response.json({ kind: 'register' });
    if (url.endsWith('/resend')) return Response.json({ code: 'OTP_RATE_LIMITED', retryAfterSeconds: 60 }, { status: 429 });
    if (url.endsWith('/verify') && ++attempts === 1) return Response.json({ code: 'INVALID_OTP' }, { status: 400 });
    if (url.endsWith('/verify')) return Response.json({ stage: 'profile', needsName: true });
    return Response.json({ authenticated: true });
  });
  const onCompleted = vi.fn();
  await render({ onCompleted });
  await fill('email', 'fixture@example.test');
  await submit();
  const resend = () => [...scope().querySelectorAll('button')].find(button => button.textContent?.startsWith('Resend'))!;
  expect(resend().disabled).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
  expect(resend().disabled).toBe(false);
  await act(async () => { resend().click(); });
  expect(scope().textContent).toContain('Too many requests. Please wait and try again.');
  expect(scope().querySelector('[aria-invalid="true"]')).toBeNull();
  expect(resend().disabled).toBe(true);
  await fill('otp', '000000');
  await submit();
  expect(scope().textContent).toContain('Incorrect verification code.');
  expect(onCompleted).not.toHaveBeenCalled();
  await fill('otp', '123456');
  await submit();
  expect(scope().querySelector<HTMLInputElement>('input[type="email"]')?.readOnly).toBe(true);
  await fill('name', 'Fixture');
  await fill('password', 'fixture-password');
  await submit();
  expect(onCompleted).toHaveBeenCalledTimes(1);
});

it.each(['Escape', 'Close'])('closes the modal and restores focus on %s', async action => {
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  const onClose = vi.fn(() => {
    opener.blur();
  });
  await render({ onClose });
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  await act(async () => {
    if (action === 'Escape') dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    else scope().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click();
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

it('cancels an uncommitted attempt on close without confirming a session', async () => {
  const onClose = vi.fn();
  await render({ onClose });
  await act(async () => { scope().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click(); });
  expect(onClose).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
  expect(fetcher.mock.calls.some(([url]) => url === '/auth/embedded/cancel')).toBe(true);
  expect(confirmed).not.toHaveBeenCalled();
  root = createRoot(host);
});

it('does not begin a closed controlled modal, and cancels the attempt when open changes to false', async () => {
  await render({ open: false });
  expect(fetcher).not.toHaveBeenCalled();
  await render({ open: true });
  expect(fetcher.mock.calls.some(([url]) => url === '/auth/embedded/begin')).toBe(true);
  await render({ open: false });
  expect(fetcher.mock.calls.some(([url]) => url === '/auth/embedded/cancel')).toBe(true);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('retains the hosted Google button until the explicit provider is ready and restores it after an error', async () => {
  vi.stubGlobal('IdentityCredential', class {});
  fetcher.mockImplementation(async (url: string) => url.endsWith('/begin')
    ? Response.json({ ...defaultBegin, providers: ['email', 'google'] })
    : new Response(null, { status: 204 }));
  await render();
  const fallback = () => scope().querySelector('[data-auth-provider="google"]');
  expect(fallback()).not.toBeNull();
  const props = google.mock.lastCall![0] as UseMotionGoogleOneTapOptions;
  expect(props.explicitButton).toBe(scope().querySelector('.om-embedded-auth-google'));
  await act(async () => { props.onButtonReady?.(); });
  expect(fallback()).toBeNull();
  await act(async () => { props.onError?.('Provider unavailable'); });
  expect(fallback()).not.toBeNull();
  expect(scope().querySelector('.om-embedded-auth-google')).toBeNull();
});

it('restarts a consumed BFF attempt after a service failure without replaying the request', async () => {
  let begins = 0;
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/begin')) return Response.json({ ...defaultBegin, attemptId: 'fixture-' + ++begins });
    if (url.endsWith('/start')) return Response.json({ code: 'EMAIL_DELIVERY_UNAVAILABLE' }, { status: 503 });
    return new Response(null, { status: 204 });
  });
  await render();
  await fill('email', 'fixture@example.test');
  await submit();
  expect(scope().textContent).toContain('Verification code delivery is temporarily unavailable');
  expect(scope().querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  await submit();
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/start'))).toHaveLength(1);
  await act(async () => { [...scope().querySelectorAll('button')].find(button => button.textContent === 'Start again')!.click(); });
  expect(begins).toBe(2);
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/cancel'))).toBe(true);
  expect(scope().querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe('');
});

it('keeps email sign-in with a missing required site key on the hosted page', async () => {
  fetcher.mockImplementation(async (url: string) => url.endsWith('/begin')
    ? Response.json({ ...defaultBegin, embeddedEmailEnabled: false, turnstile: { enabled: true } })
    : new Response(null, { status: 204 }));
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  try {
    await render();
    expect(scope().querySelector('input[type="email"]')).toBeNull();
    const notice = scope().querySelector('.om-auth-notice');
    expect(notice?.textContent).toBe('Email sign-in continues on OpenDesign.');
    expect(scope().querySelector('.om-auth-heading')?.nextElementSibling).toBe(notice);
    await act(async () => { [...scope().querySelectorAll('button')].find(button => button.textContent === 'Continue on OpenDesign')!.click(); });
    expect(assign).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/start'))).toBe(false);
  } finally {
    assign.mockRestore();
  }
});

it('requires a fresh challenge for email start and each password attempt, and ignores callbacks from removed widgets', async () => {
  type Widget = { callback: (token: string) => void; 'expired-callback': () => void; 'error-callback': () => void };
  const widgets: Widget[] = [];
  const remove = vi.fn();
  vi.stubGlobal('turnstile', {
    render: (_node: HTMLElement, options: Widget) => {
      widgets.push(options);
      return String(widgets.length);
    }, remove,
  });
  let passwords = 0;
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/begin')) return Response.json({ ...defaultBegin, turnstile: { enabled: true, siteKey: 'fixture-site' } });
    if (url.endsWith('/start')) return Response.json({ kind: 'password' });
    if (url.endsWith('/password')) return ++passwords === 1
      ? Response.json({ code: 'TURNSTILE_FAILED' }, { status: 403 })
      : Response.json({ authenticated: true });
    return new Response(null, { status: 204 });
  });
  const onCompleted = vi.fn();
  const sent = (action: string) => fetcher.mock.calls.filter(([url]) => url.endsWith('/' + action));
  await render({ onCompleted });
  expect(widgets[0]).toMatchObject({ sitekey: 'fixture-site', action: 'embedded_email', appearance: 'always' });
  await fill('email', 'fixture@example.test');
  await submit();
  expect(sent('start')).toHaveLength(0);
  await act(async () => { widgets[0].callback('fixture-expired'); widgets[0]['expired-callback'](); });
  await submit();
  expect(sent('start')).toHaveLength(0);
  await act(async () => { widgets[0].callback('fixture-start'); });
  await submit();
  expect(JSON.parse(sent('start')[0][1].body)).toMatchObject({ turnstileToken: 'fixture-start' });
  expect(remove).toHaveBeenCalledWith('1');
  expect(widgets.at(-1)).toMatchObject({ appearance: 'interaction-only' });
  await fill('password', 'fixture-password');
  await act(async () => { widgets[0].callback('fixture-stale'); });
  await submit();
  expect(sent('password')).toHaveLength(0);
  await act(async () => { widgets.at(-1)!.callback('fixture-first-password'); });
  await submit();
  expect(onCompleted).not.toHaveBeenCalled();
  expect(JSON.parse(sent('password')[0][1].body)).toMatchObject({ turnstileToken: 'fixture-first-password' });
  await submit();
  expect(sent('password')).toHaveLength(1);
  await act(async () => { widgets.at(-1)!.callback('fixture-second-password'); });
  await submit();
  expect(JSON.parse(sent('password')[1][1].body)).toMatchObject({ turnstileToken: 'fixture-second-password' });
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(onCompleted).toHaveBeenCalledTimes(1);
});

it('requires a new challenge on registration resend but not on OTP verification or completion', async () => {
  vi.useFakeTimers();
  type Widget = { callback: (token: string) => void };
  const widgets: Widget[] = [];
  vi.stubGlobal('turnstile', {
    render: (_node: HTMLElement, options: Widget) => { widgets.push(options); return String(widgets.length); },
    remove: vi.fn(),
  });
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/begin')) return Response.json({ ...defaultBegin, turnstile: { enabled: true, siteKey: 'fixture-site' } });
    if (url.endsWith('/start') || url.endsWith('/resend')) return Response.json({ kind: 'register' });
    if (url.endsWith('/verify')) return Response.json({ stage: 'profile', needsName: true });
    return Response.json({ authenticated: true });
  });
  await render();
  await fill('email', 'fixture@example.test');
  await act(async () => { widgets.at(-1)!.callback('fixture-start'); });
  await submit();
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
  const resend = () => [...scope().querySelectorAll('button')].find(button => button.textContent?.startsWith('Resend'))!;
  expect(resend().disabled).toBe(true);
  await act(async () => { widgets.at(-1)!.callback('fixture-resend'); });
  await act(async () => { resend().click(); });
  const request = fetcher.mock.calls.find(([url]) => url.endsWith('/resend'));
  expect(JSON.parse(request![1].body)).toEqual({ locale: 'en', turnstileToken: 'fixture-resend' });
  await fill('otp', '123456');
  await submit();
  await fill('name', 'Fixture');
  await fill('password', 'fixture-password');
  await submit();
  for (const action of ['verify', 'complete']) {
    const call = fetcher.mock.calls.find(([url]) => url.endsWith('/' + action));
    expect(JSON.parse(call![1].body)).not.toHaveProperty('turnstileToken');
  }
  expect(confirmed).toHaveBeenCalledTimes(1);
});

it('keeps challenge failure fail-closed and removes the widget when the modal closes', async () => {
  let widget: { 'error-callback': () => void; callback: (token: string) => void } | undefined;
  const remove = vi.fn();
  vi.stubGlobal('turnstile', { render: (_node: HTMLElement, options: typeof widget) => { widget = options; return 'fixture'; }, remove });
  fetcher.mockImplementation(async (url: string) => url.endsWith('/begin')
    ? Response.json({ ...defaultBegin, turnstile: { enabled: true, siteKey: 'fixture-site' } })
    : new Response(null, { status: 204 }));
  await render();
  await fill('email', 'fixture@example.test');
  await act(async () => { widget!.callback('fixture-invalidated'); widget!['error-callback'](); });
  expect(scope().textContent).toContain('Sign-in failed.');
  await submit();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/start'))).toBe(false);
  await render({ open: false });
  expect(remove).toHaveBeenCalledWith('fixture');
});

it('orders only configured providers as on hosted login and preserves Google hosted fallback', async () => {
  fetcher.mockImplementation(async (url: string) => url.endsWith('/begin')
    ? Response.json({ ...defaultBegin, providers: ['github', 'email', 'google'] })
    : new Response(null, { status: 204 }));
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  try {
    await render();
    const providers = [...scope().querySelectorAll<HTMLButtonElement>('[data-auth-provider]')];
    expect(providers.map(button => button.dataset.authProvider)).toEqual(['google', 'github']);
    expect(providers[0].textContent).toBe('Continue with Google');
    const describedById = providers[0].getAttribute('aria-describedby');
    const description = (describedById ? scope().querySelector(`#${CSS.escape(describedById)}`)?.textContent : null)
      ?? providers[0].getAttribute('aria-description');
    expect(description).toContain('opens hosted sign-in');
    await act(async () => { providers[0].click(); });
    expect(assign).toHaveBeenCalledOnce();
  } finally {
    assign.mockRestore();
  }
});

it('keeps the static collage and usable form if the showcase decode times out', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('960px'), addEventListener() {}, removeEventListener() {},
  }));
  const late = Promise.withResolvers<void>();
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockReturnValue(late.promise);
  try {
    await render();
    expect(scope().querySelectorAll('.om-auth-tile img[hidden]')).toHaveLength(8);
    await act(async () => { await vi.advanceTimersByTimeAsync(15001); });
    await act(async () => { late.resolve(); });
    expect(scope().querySelectorAll('.om-auth-tile img[hidden]')).toHaveLength(0);
    expect(scope().querySelectorAll('.om-auth-tile img')).toHaveLength(8);
    expect(scope().querySelector('input[type="email"]')).toBeTruthy();
  } finally {
    decode.mockRestore();
  }
});

async function keyboardFixture(touch = true) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: touch && query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {},
  }));
  await render();
  const dialog = dialogSurface()!;
  const field = dialog.querySelector('input')!;
  const submit = dialog.querySelector('button[type="submit"]')!;
  Object.defineProperty(dialog, 'scrollHeight', { value: 950, configurable: true });
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 16, 358, 700));
  vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(new DOMRect(33, 449, 320, 44));
  vi.spyOn(submit, 'getBoundingClientRect').mockReturnValue(new DOMRect(33, 598, 320, 44));
  field.focus();
  function resize(height: number) {
    viewport.height = height;
    viewport.dispatchEvent(new Event('resize'));
  }
  return { dialog, field, viewport, resize };
}

it('reveals the obscured field and submit action on a touch viewport shrink only', async () => {
  const { dialog, field, viewport, resize } = await keyboardFixture();
  const removed = vi.spyOn(viewport, 'removeEventListener');
  resize(510); // The action is hidden, but the user can still see the field.
  expect(dialog.scrollTop).toBe(0);
  resize(454);
  expect(dialog.scrollTop).toBe(188);
  expect(document.activeElement).toBe(field);
  resize(500);
  expect(dialog.scrollTop).toBe(188);
  await render({ open: false });
  expect(removed).toHaveBeenCalledWith('resize', expect.any(Function));
});

it('respects the panned viewport and prioritizes the field when both controls cannot fit', async () => {
  const { dialog, viewport, resize } = await keyboardFixture();
  viewport.offsetTop = 100;
  resize(150);
  expect(dialog.scrollTop).toBe(243);
});

it('leaves a narrow desktop window alone on resize', async () => {
  const { dialog, resize } = await keyboardFixture(false);
  resize(454);
  expect(dialog.scrollTop).toBe(0);
});

it('asks the browser to pan when only the visual viewport shrinks and the dialog has no scroll range', async () => {
  const { dialog, field, resize } = await keyboardFixture();
  Object.defineProperty(dialog, 'scrollHeight', { value: dialog.clientHeight });
  const reveal = vi.spyOn(field, 'scrollIntoView');
  resize(454);
  expect(reveal).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(field);
});

it('preserves GUEST_STUDIO_AUTOSUBMIT_KEY and runs onAuthSuccess once for explicit studio_generate sign-in', async () => {
  const onCompleted = vi.fn();
  const onAuthSuccess = vi.fn();
  armGuestStudioAutoSubmit('image/fixture', 'opendesign:gpt-image-2.6-flare');
  await render({ hookId: 'studio_generate', onCompleted, onAuthSuccess });
  expect(hasPendingGuestStudioAutoSubmit('image/fixture', Date.now(), 'opendesign:gpt-image-2.6-flare')).toBe(true);
  await fill('email', 'fixture@example.test');
  await submit();
  await fill('password', 'fixture-password');
  await submit();
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(onAuthSuccess).toHaveBeenCalledTimes(1);
  expect(onCompleted).toHaveBeenCalledTimes(1);
  expect(hasPendingGuestStudioAutoSubmit('image/fixture', Date.now(), 'opendesign:gpt-image-2.6-flare')).toBe(true);
});

it('preserves remix_game autoResume on hosted redirect fallback and invokes onAuthSuccess on in-place sign-in', async () => {
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  const onAuthSuccess = vi.fn();
  try {
    await render({
      hookId: 'template_use',
      pendingRedirectDraft: { action: 'remix_game', gameId: 'game-remix-1' },
      onAuthSuccess,
      returnTo: '/studios/game',
    });
    await act(async () => {
      [...scope().querySelectorAll('button')].find(button => button.textContent?.includes('GitHub'))!.click();
    });
    expect(assign).toHaveBeenCalledTimes(1);
    expect(readAuthPendingDraft()).toMatchObject({
      action: 'remix_game',
      gameId: 'game-remix-1',
      returnTo: '/studios/game',
      autoResume: true,
    });
    expect(onAuthSuccess).not.toHaveBeenCalled();
  } finally {
    assign.mockRestore();
  }
});

it('propagates auth privacy capture attributes to the modal panel and backdrop portals', async () => {
  await render();
  const panel = document.querySelector<HTMLElement>('[data-slot="modal-panel"]');
  const backdrop = document.querySelector<HTMLElement>('[data-slot="modal-backdrop"]');
  expect(panel).not.toBeNull();
  expect(backdrop).not.toBeNull();
  for (const el of [panel!, backdrop!]) {
    expect(el.hasAttribute('data-studio-auth-private')).toBe(true);
    expect(el.hasAttribute('data-tracert-ignore')).toBe(true);
    expect(el.hasAttribute('data-tracert-mask')).toBe(true);
    expect(el.hasAttribute('data-ph-no-capture')).toBe(true);
    expect(el.hasAttribute('data-sentry-block')).toBe(true);
    expect(el.hasAttribute('data-sentry-mask')).toBe(true);
    expect(el.getAttribute('data-clarity-mask')).toBe('true');
  }
});
